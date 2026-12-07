import { db, loadAllState, setDbChangeSuppress } from './db.js';
import { DEFAULT_SETTINGS } from './defaults.js';
import { DEFAULT_FIREBASE_CONFIG } from './firebase-config.js';

const FIREBASE_SDK_VERSION = '10.14.1';
const APP_CHECK_SITE_KEY = '6LdVaUEuAAAAAKsG0G7mt6BKemFP3QCn9Vrkrret';
const CONFIG_STORAGE_KEY = 'masareefy_firebase_config';
const DEVICE_ID_KEY = 'masareefy_device_id';
const LAST_SYNC_KEY = 'masareefy_last_sync';
const PENDING_SYNC_KEY = 'masareefy_pending_sync';

const SYNC_STORES = [
  'wallets',
  'categories',
  'transactions',
  'budgets',
  'contacts',
  'debts',
  'recurring',
  'goals',
  'settings'
];

function getDeviceId() {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
}

export const DEVICE_ID = getDeviceId();

// Internal state
let fbModules = null;
let fbApp = null;
let fbAuth = null;
let fbDb = null;
let currentUser = null;
let unsubscribers = [];
let statusListeners = new Set();
let onRemoteDataCallback = null;
let isSyncing = false;
let lastError = '';
let syncState = 'unconfigured'; // unconfigured | signed_out | syncing | synced | offline | error

function emitStatus() {
  const snapshot = getCloudStatus();
  for (const fn of statusListeners) {
    try {
      fn(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

export function onCloudStatusChange(fn) {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

export function setRemoteDataHandler(fn) {
  onRemoteDataCallback = fn;
}

export function getSavedFirebaseConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore corrupted storage
  }
  return DEFAULT_FIREBASE_CONFIG || null;
}

/**
- Parses either strict JSON or a JavaScript object literal copied directly
- from Firebase Console (e.g. `const firebaseConfig = { apiKey: "..." };`).
 */
export function parseFirebaseConfigInput(rawText) {
  if (!rawText || !rawText.trim()) {
    throw new Error('يرجى لصق كود إعدادات Firebase أولاً.');
  }
  const text = rawText.trim();
  let parsed = null;

  // 1) Try strict JSON first
  try {
    const candidate = JSON.parse(text);
    if (candidate && typeof candidate === 'object') parsed = candidate;
  } catch {
    // fallback below
  }

  // 2) Extract firebaseConfig fields directly (handles full Firebase Console snippet with imports, comments, single/double quotes)
  if (!parsed || !parsed.apiKey) {
    const keys = [
      'apiKey',
      'authDomain',
      'projectId',
      'storageBucket',
      'messagingSenderId',
      'appId',
      'measurementId'
    ];
    const extracted = {};
    for (const key of keys) {
      const m = text.match(new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`));
      if (m && m[1]) extracted[key] = m[1].trim();
    }
    if (Object.keys(extracted).length > 0) {
      parsed = extracted;
    }
  }

  if (!parsed) {
    throw new Error('لم يتم العثور على بيانات firebaseConfig في النص الملصق. انسخ الكود كما هو من لوحة Firebase.');
  }

  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  const missing = required.filter((k) => !parsed[k] || typeof parsed[k] !== 'string' || !parsed[k].trim());
  if (missing.length) {
    throw new Error(`الحقول التالية ناقصة في الإعدادات: ${missing.join(', ')}`);
  }

  return {
    apiKey: parsed.apiKey.trim(),
    authDomain: parsed.authDomain.trim(),
    projectId: parsed.projectId.trim(),
    storageBucket: parsed.storageBucket ? String(parsed.storageBucket).trim() : '',
    messagingSenderId: parsed.messagingSenderId ? String(parsed.messagingSenderId).trim() : '',
    appId: parsed.appId.trim()
  };
}

export function getCloudStatus() {
  const config = getSavedFirebaseConfig();
  return {
    configured: Boolean(config),
    isBuiltInConfig: Boolean(DEFAULT_FIREBASE_CONFIG),
    projectId: config?.projectId || '',
    signedIn: Boolean(currentUser),
    user: currentUser
      ? {
          uid: currentUser.uid,
          email: currentUser.email || '',
          displayName: currentUser.displayName || '',
          photoURL: currentUser.photoURL || ''
        }
      : null,
    state: !config ? 'unconfigured' : !navigator.onLine ? 'offline' : syncState,
    lastSyncAt: localStorage.getItem(LAST_SYNC_KEY) || '',
    hasPendingSync: localStorage.getItem(PENDING_SYNC_KEY) === '1',
    lastError,
    online: navigator.onLine
  };
}

async function loadFirebaseSDK() {
  if (fbModules) return fbModules;
  const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
  const [appMod, authMod, fsMod, appCheckMod] = await Promise.all([
    import(`${base}/firebase-app.js`),
    import(`${base}/firebase-auth.js`),
    import(`${base}/firebase-firestore.js`),
    import(`${base}/firebase-app-check.js`)
  ]);
  fbModules = { appMod, authMod, fsMod, appCheckMod };
  return fbModules;
}

function stopRealtimeListeners() {
  for (const unsub of unsubscribers) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  unsubscribers = [];
}

function sanitizeForFirestore(obj) {
  // Strip undefined values which Firestore rejects
  return JSON.parse(JSON.stringify(obj));
}

function stripSyncMeta(docData) {
  const copy = { ...docData };
  delete copy._syncDevice;
  delete copy._syncUpdatedAt;
  return copy;
}

function markSyncedNow() {
  localStorage.setItem(LAST_SYNC_KEY, new Date().toISOString());
  localStorage.removeItem(PENDING_SYNC_KEY);
  lastError = '';
  syncState = 'synced';
  emitStatus();
}

export async function initCloudSync() {
  const config = getSavedFirebaseConfig();
  if (!config) {
    syncState = 'unconfigured';
    emitStatus();
    return false;
  }

  if (!navigator.onLine) {
    syncState = 'offline';
    emitStatus();
    return false;
  }

  try {
    const { appMod, authMod, fsMod, appCheckMod } = await loadFirebaseSDK();

    const existingApps = appMod.getApps();
    if (existingApps.length > 0) {
      await Promise.all(existingApps.map((a) => appMod.deleteApp(a)));
    }

    fbApp = appMod.initializeApp(config);

    if (APP_CHECK_SITE_KEY) {
      appCheckMod.initializeAppCheck(fbApp, {
        provider: new appCheckMod.ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
        isTokenAutoRefreshEnabled: true
      });
    }

    fbAuth = authMod.getAuth(fbApp);
    fbDb = fsMod.getFirestore(fbApp);

    authMod.onAuthStateChanged(fbAuth, async (user) => {
      stopRealtimeListeners();
      currentUser = user || null;
      if (!user) {
        syncState = 'signed_out';
        emitStatus();
        return;
      }

      syncState = 'syncing';
      emitStatus();
      try {
        await performInitialSync();
        startRealtimeListeners();
        markSyncedNow();
      } catch (err) {
        lastError = translateFirebaseError(err);
        syncState = 'error';
        emitStatus();
      }
    });

    return true;
  } catch (err) {
    lastError = translateFirebaseError(err);
    syncState = 'error';
    emitStatus();
    return false;
  }
}

export async function saveFirebaseConfig(rawText) {
  const config = parseFirebaseConfigInput(rawText);
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
  lastError = '';
  await initCloudSync();
  return config;
}

export async function clearFirebaseConfig() {
  stopRealtimeListeners();
  if (fbAuth && fbModules) {
    try {
      await fbModules.authMod.signOut(fbAuth);
    } catch {
      // ignore
    }
  }
  currentUser = null;
  fbApp = null;
  fbAuth = null;
  fbDb = null;
  localStorage.removeItem(CONFIG_STORAGE_KEY);
  localStorage.removeItem(LAST_SYNC_KEY);
  localStorage.removeItem(PENDING_SYNC_KEY);
  lastError = '';
  syncState = 'unconfigured';
  emitStatus();
}

export async function signInWithEmail(email, password) {
  if (!fbAuth || !fbModules) await initCloudSync();
  if (!fbAuth) throw new Error('يرجى إعداد ربط Firebase أولاً.');
  try {
    const cred = await fbModules.authMod.signInWithEmailAndPassword(fbAuth, email.trim(), password);
    return cred.user;
  } catch (err) {
    throw new Error(translateFirebaseError(err));
  }
}

export async function registerWithEmail(email, password) {
  if (!fbAuth || !fbModules) await initCloudSync();
  if (!fbAuth) throw new Error('يرجى إعداد ربط Firebase أولاً.');
  try {
    const cred = await fbModules.authMod.createUserWithEmailAndPassword(fbAuth, email.trim(), password);
    return cred.user;
  } catch (err) {
    throw new Error(translateFirebaseError(err));
  }
}

export async function signInWithGoogle() {
  if (!fbAuth || !fbModules) await initCloudSync();
  if (!fbAuth) throw new Error('يرجى إعداد ربط Firebase أولاً.');
  try {
    const provider = new fbModules.authMod.GoogleAuthProvider();
    const cred = await fbModules.authMod.signInWithPopup(fbAuth, provider);
    return cred.user;
  } catch (err) {
    throw new Error(translateFirebaseError(err));
  }
}

export async function signOutCloud() {
  stopRealtimeListeners();
  if (fbAuth && fbModules) {
    await fbModules.authMod.signOut(fbAuth);
  }
  currentUser = null;
  syncState = getSavedFirebaseConfig() ? 'signed_out' : 'unconfigured';
  emitStatus();
}

export async function resetCloudPassword(email) {
  if (!fbAuth || !fbModules) await initCloudSync();
  if (!fbAuth) throw new Error('خدمة المزامنة غير متصلة حالياً.');
  if (!email || !email.trim()) throw new Error('أدخل بريدك الإلكتروني أولاً.');
  try {
    await fbModules.authMod.sendPasswordResetEmail(fbAuth, email.trim());
  } catch (err) {
    throw new Error(translateFirebaseError(err));
  }
}

function storeCollectionRef(uid, storeName) {
  return fbModules.fsMod.collection(fbDb, 'users', uid, storeName);
}

function storeDocRef(uid, storeName, itemId) {
  return fbModules.fsMod.doc(fbDb, 'users', uid, storeName, String(itemId));
}

async function performInitialSync() {
  if (!currentUser || !fbDb) return;
  const uid = currentUser.uid;
  const { getDocs, doc, getDoc } = fbModules.fsMod;

  const metaRef = doc(fbDb, 'users', uid, 'meta', 'sync');
  const metaSnap = await getDoc(metaRef);

  if (!metaSnap.exists()) {
    // Cloud is empty for this account: push local data up as initial backup
    await pushAllToCloud();
    return;
  }

  // Cloud has data: check if local has any real user data (transactions/debts/goals) or pending offline edits
  const localState = await loadAllState();
  const hasPending = localStorage.getItem(PENDING_SYNC_KEY) === '1';
  const localHasTransactions = localState.transactions.length > 0 || localState.debts.length > 0 || localState.goals.length > 0;

  if (!localHasTransactions && !hasPending) {
    // Fresh device: pull everything from cloud
    await pullAllFromCloud();
    return;
  }

  // Both sides have data: merge cleanly by item id (cloud wins for same id unless local has pending edits)
  setDbChangeSuppress(true);
  try {
    for (const storeName of SYNC_STORES) {
      const snap = await getDocs(storeCollectionRef(uid, storeName));
      const remoteMap = new Map();
      snap.forEach((d) => {
        const data = stripSyncMeta(d.data());
        remoteMap.set(d.id, { ...data, id: data.id || d.id });
      });

      const localItems = storeName === 'settings' ? [localState.settings] : localState[storeName] || [];
      const localMap = new Map(localItems.map((it) => [String(it.id), it]));

      const merged = new Map();
      // Start with remote items
      for (const [id, item] of remoteMap.entries()) {
        merged.set(id, item);
      }
      // Add any local items not in remote (or override if pending offline edits)
      const toUpload = [];
      for (const [id, item] of localMap.entries()) {
        if (!remoteMap.has(id)) {
          merged.set(id, item);
          toUpload.push(item);
        } else if (hasPending) {
          merged.set(id, item);
          toUpload.push(item);
        }
      }

      if (merged.size > 0) {
        if (storeName === 'settings') {
          const mergedSettings = { ...DEFAULT_SETTINGS, ...merged.get('main'), id: 'main' };
          await db.put('settings', mergedSettings);
        } else {
          await db.putMany(storeName, Array.from(merged.values()));
        }
      }

      for (const item of toUpload) {
        await writeDocToCloud(storeName, item);
      }
    }
  } finally {
    setDbChangeSuppress(false);
  }

  await updateCloudMeta();
  if (onRemoteDataCallback) await onRemoteDataCallback();
}

async function writeDocToCloud(storeName, item) {
  if (!currentUser || !fbDb || !item || !item.id) return;
  const { setDoc } = fbModules.fsMod;
  const payload = sanitizeForFirestore({
    ...item,
    _syncDevice: DEVICE_ID,
    _syncUpdatedAt: Date.now()
  });
  await setDoc(storeDocRef(currentUser.uid, storeName, item.id), payload);
}

async function deleteDocFromCloud(storeName, itemId) {
  if (!currentUser || !fbDb || !itemId) return;
  const { deleteDoc } = fbModules.fsMod;
  await deleteDoc(storeDocRef(currentUser.uid, storeName, itemId));
}

async function updateCloudMeta() {
  if (!currentUser || !fbDb) return;
  const { doc, setDoc } = fbModules.fsMod;
  await setDoc(
    doc(fbDb, 'users', currentUser.uid, 'meta', 'sync'),
    {
      lastSyncAt: new Date().toISOString(),
      lastDeviceId: DEVICE_ID,
      version: 1
    },
    { merge: true }
  );
}

export async function pushAllToCloud() {
  if (!currentUser || !fbDb) throw new Error('يجب تسجيل الدخول أولاً.');
  if (!navigator.onLine) {
    localStorage.setItem(PENDING_SYNC_KEY, '1');
    syncState = 'offline';
    emitStatus();
    throw new Error('أنت غير متصل بالإنترنت. ستتم المزامنة تلقائياً فور عودة الاتصال.');
  }

  isSyncing = true;
  syncState = 'syncing';
  emitStatus();

  try {
    const state = await loadAllState();
    const uid = currentUser.uid;
    const { getDocs, writeBatch } = fbModules.fsMod;

    for (const storeName of SYNC_STORES) {
      const items = storeName === 'settings' ? [state.settings] : state[storeName] || [];
      const localIds = new Set(items.map((it) => String(it.id)));

      // Fetch existing remote IDs so deleted local items are also removed from cloud
      const existingSnap = await getDocs(storeCollectionRef(uid, storeName));
      const toDeleteIds = [];
      existingSnap.forEach((d) => {
        if (!localIds.has(d.id)) toDeleteIds.push(d.id);
      });

      // Firestore batch limit is 500 ops; chunk safely at 400
      const ops = [
        ...items.map((item) => ({ type: 'set', item })),
        ...toDeleteIds.map((id) => ({ type: 'del', id }))
      ];

      for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(fbDb);
        const slice = ops.slice(i, i + 400);
        for (const op of slice) {
          if (op.type === 'set') {
            batch.set(
              storeDocRef(uid, storeName, op.item.id),
              sanitizeForFirestore({
                ...op.item,
                _syncDevice: DEVICE_ID,
                _syncUpdatedAt: Date.now()
              })
            );
          } else {
            batch.delete(storeDocRef(uid, storeName, op.id));
          }
        }
        await batch.commit();
      }
    }

    await updateCloudMeta();
    markSyncedNow();
  } catch (err) {
    lastError = translateFirebaseError(err);
    syncState = 'error';
    emitStatus();
    throw new Error(lastError);
  } finally {
    isSyncing = false;
  }
}

export async function pullAllFromCloud() {
  if (!currentUser || !fbDb) throw new Error('يجب تسجيل الدخول أولاً.');
  if (!navigator.onLine) throw new Error('لا يوجد اتصال بالإنترنت.');

  isSyncing = true;
  syncState = 'syncing';
  emitStatus();

  try {
    const uid = currentUser.uid;
    const { getDocs } = fbModules.fsMod;

    setDbChangeSuppress(true);
    try {
      for (const storeName of SYNC_STORES) {
        const snap = await getDocs(storeCollectionRef(uid, storeName));
        const items = [];
        snap.forEach((d) => {
          const clean = stripSyncMeta(d.data());
          items.push({ ...clean, id: clean.id || d.id });
        });

        await db.clear(storeName);
        if (storeName === 'settings') {
          const remoteSettings = items.find((i) => i.id === 'main') || items[0] || {};
          await db.put('settings', { ...DEFAULT_SETTINGS, ...remoteSettings, id: 'main' });
        } else if (items.length > 0) {
          await db.putMany(storeName, items);
        }
      }
    } finally {
      setDbChangeSuppress(false);
    }

    markSyncedNow();
    if (onRemoteDataCallback) await onRemoteDataCallback();
  } catch (err) {
    lastError = translateFirebaseError(err);
    syncState = 'error';
    emitStatus();
    throw new Error(lastError);
  } finally {
    isSyncing = false;
  }
}

export async function syncNow() {
  if (!currentUser || !fbDb) throw new Error('يجب تسجيل الدخول أولاً.');
  if (localStorage.getItem(PENDING_SYNC_KEY) === '1') {
    await pushAllToCloud();
  } else {
    await performInitialSync();
    markSyncedNow();
  }
}

function startRealtimeListeners() {
  if (!currentUser || !fbDb || !fbModules) return;
  stopRealtimeListeners();
  const uid = currentUser.uid;
  const { onSnapshot } = fbModules.fsMod;

  for (const storeName of SYNC_STORES) {
    let isFirstSnapshot = true;
    const unsub = onSnapshot(
      storeCollectionRef(uid, storeName),
      async (snapshot) => {
        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          return;
        }
        if (snapshot.metadata.hasPendingWrites || isSyncing) return;

        const changes = snapshot.docChanges();
        if (!changes.length) return;

        let changedFromOtherDevice = false;
        setDbChangeSuppress(true);
        try {
          for (const ch of changes) {
            const raw = ch.doc.data();
            if (ch.type === 'removed') {
              await db.delete(storeName, ch.doc.id);
              changedFromOtherDevice = true;
            } else {
              if (raw && raw._syncDevice === DEVICE_ID) continue;
              const clean = stripSyncMeta(raw);
              if (storeName === 'settings') {
                await db.put('settings', { ...DEFAULT_SETTINGS, ...clean, id: 'main' });
              } else {
                await db.put(storeName, { ...clean, id: clean.id || ch.doc.id });
              }
              changedFromOtherDevice = true;
            }
          }
        } finally {
          setDbChangeSuppress(false);
        }

        if (changedFromOtherDevice) {
          markSyncedNow();
          if (onRemoteDataCallback) await onRemoteDataCallback(true);
        }
      },
      (err) => {
        lastError = translateFirebaseError(err);
        syncState = 'error';
        emitStatus();
      }
    );
    unsubscribers.push(unsub);
  }
}

/**
- Called automatically whenever local IndexedDB changes.
 */
export async function handleLocalDbChange(event) {
  if (!currentUser || !fbDb) {
    if (getSavedFirebaseConfig() && currentUser) {
      localStorage.setItem(PENDING_SYNC_KEY, '1');
    }
    return;
  }

  if (!navigator.onLine) {
    localStorage.setItem(PENDING_SYNC_KEY, '1');
    syncState = 'offline';
    emitStatus();
    return;
  }

  try {
    syncState = 'syncing';
    emitStatus();

    if (event.action === 'put' && event.item) {
      await writeDocToCloud(event.storeName, event.item);
    } else if (event.action === 'putMany' && Array.isArray(event.items)) {
      for (const item of event.items) {
        await writeDocToCloud(event.storeName, item);
      }
    } else if (event.action === 'delete' && event.id) {
      await deleteDocFromCloud(event.storeName, event.id);
    } else if (event.action === 'clear') {
      // Full clear (e.g. restore/reset) is handled by syncing all or deleting remote store
      const { getDocs, writeBatch } = fbModules.fsMod;
      const snap = await getDocs(storeCollectionRef(currentUser.uid, event.storeName));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(fbDb);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
    }

    await updateCloudMeta();
    markSyncedNow();
  } catch (err) {
    localStorage.setItem(PENDING_SYNC_KEY, '1');
    lastError = translateFirebaseError(err);
    syncState = 'error';
    emitStatus();
  }
}

// Auto-sync when device comes back online
window.addEventListener('online', async () => {
  if (!getSavedFirebaseConfig()) return;
  if (!fbAuth) {
    await initCloudSync();
    return;
  }
  if (currentUser && localStorage.getItem(PENDING_SYNC_KEY) === '1') {
    try {
      await pushAllToCloud();
    } catch {
      // handled in pushAllToCloud
    }
  } else if (currentUser) {
    syncState = 'synced';
    emitStatus();
  }
});

window.addEventListener('offline', () => {
  if (getSavedFirebaseConfig()) {
    syncState = 'offline';
    emitStatus();
  }
});

export function translateFirebaseError(err) {
  const code = err?.code || '';
  if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) {
    return 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';
  }
  if (code.includes('email-already-in-use')) {
    return 'هذا البريد الإلكتروني مسجّل بالفعل. جرّب تسجيل الدخول.';
  }
  if (code.includes('weak-password')) {
    return 'كلمة المرور ضعيفة، يجب أن تكون 6 أحرف على الأقل.';
  }
  if (code.includes('invalid-email')) {
    return 'صيغة البريد الإلكتروني غير صحيحة.';
  }
  if (code.includes('permission-denied')) {
    return 'تم رفض الصلاحية في Firestore. تأكد من لصق قواعد الأمان (Rules) في لوحة Firebase.';
  }
  if (code.includes('unauthorized-domain')) {
    return 'النطاق الحالي غير مصرح به لتسجيل الدخول بـ Google. أضف النطاق في Firebase Authentication > Authorized domains أو استخدم البريد وكلمة المرور.';
  }
  if (code.includes('popup-closed-by-user')) {
    return 'تم إغلاق نافذة تسجيل الدخول.';
  }
  if (code.includes('network-request-failed') || code.includes('unavailable')) {
    return 'تعذر الاتصال بالإنترنت أو بخوادم Firebase.';
  }
  return err?.message || 'حدث خطأ أثناء المزامنة.';
}