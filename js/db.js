import {
  DEFAULT_CATEGORIES,
  DEFAULT_SETTINGS,
  DEFAULT_WALLETS,
  todayISO,
  uid
} from './defaults.js';

const DB_NAME = 'MasareefyDB';
const DB_VERSION = 2;

const STORES = [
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

let dbInstance = null;
const dbChangeListeners = new Set();
let dbChangeSuppressed = false;

export function onDbChange(listener) {
  dbChangeListeners.add(listener);
  return () => dbChangeListeners.delete(listener);
}

export function setDbChangeSuppress(flag) {
  dbChangeSuppressed = Boolean(flag);
}

function notifyDbChange(event) {
  if (dbChangeSuppressed) return;
  for (const fn of dbChangeListeners) {
    try {
      fn(event);
    } catch {
      // ignore listener errors
    }
  }
}

export function openDB() {
  if (dbInstance) return Promise.resolve(dbInstance);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      for (const storeName of STORES) {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = (e) => {
      dbInstance = e.target.result;
      resolve(dbInstance);
    };
    req.onerror = () => reject(req.error);
  });
}

function txPromise(storeName, mode, fn) {
  return openDB().then(
    (db) =>
      new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const result = fn(store);
        if (result && typeof result.onsuccess !== 'undefined') {
          result.onsuccess = () => resolve(result.result);
          result.onerror = () => reject(result.error);
        } else {
          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error);
        }
      })
  );
}

export const db = {
  getAll(storeName) {
    return txPromise(storeName, 'readonly', (s) => s.getAll());
  },
  get(storeName, id) {
    return txPromise(storeName, 'readonly', (s) => s.get(id));
  },
  async put(storeName, item) {
    const res = await txPromise(storeName, 'readwrite', (s) => s.put(item));
    notifyDbChange({ action: 'put', storeName, item });
    return res;
  },
  async delete(storeName, id) {
    const res = await txPromise(storeName, 'readwrite', (s) => s.delete(id));
    notifyDbChange({ action: 'delete', storeName, id });
    return res;
  },
  async clear(storeName) {
    const res = await txPromise(storeName, 'readwrite', (s) => s.clear());
    notifyDbChange({ action: 'clear', storeName });
    return res;
  },
  async putMany(storeName, items) {
    const database = await openDB();
    await new Promise((resolve, reject) => {
      const tx = database.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    notifyDbChange({ action: 'putMany', storeName, items });
  }
};

export async function migrateLegacyDebtsToContacts() {
  const [contacts, debts] = await Promise.all([db.getAll('contacts'), db.getAll('debts')]);
  const contactById = new Map(contacts.map((c) => [c.id, c]));
  const contactByName = new Map(
    contacts.map((c) => [String(c.name || '').trim().toLowerCase(), c])
  );
  let migratedCount = 0;

  for (const d of debts) {
    if (d.contactId && contactById.has(d.contactId)) continue;

    const rawName = String(d.personName || 'غير مسمى').trim() || 'غير مسمى';
    const key = rawName.toLowerCase();
    let contact = contactByName.get(key);

    if (!contact) {
      contact = {
        id: uid('cnt'),
        name: rawName,
        phone: String(d.phone || '').trim(),
        note: '',
        createdAt: d.startDate ? new Date(d.startDate).toISOString() : new Date().toISOString()
      };
      await db.put('contacts', contact);
      contactById.set(contact.id, contact);
      contactByName.set(key, contact);
    } else if (!contact.phone && d.phone) {
      contact.phone = String(d.phone).trim();
      await db.put('contacts', contact);
    }

    d.contactId = contact.id;
    d.personName = contact.name;
    if (!d.phone && contact.phone) d.phone = contact.phone;
    await db.put('debts', d);
    migratedCount++;
  }

  return migratedCount;
}

export async function initDatabase() {
  await openDB();
  const [settings, categories, wallets] = await Promise.all([
    db.get('settings', 'main'),
    db.getAll('categories'),
    db.getAll('wallets')
  ]);

  if (!settings) {
    await db.put('settings', { ...DEFAULT_SETTINGS });
  }
  if (!categories.length) {
    await db.putMany('categories', DEFAULT_CATEGORIES);
  }
  if (!wallets.length) {
    await db.putMany('wallets', DEFAULT_WALLETS);
  }

  await migrateLegacyDebtsToContacts();
}

export async function loadAllState() {
  const [wallets, categories, transactions, budgets, contacts, debts, recurring, goals, settings] =
    await Promise.all([
      db.getAll('wallets'),
      db.getAll('categories'),
      db.getAll('transactions'),
      db.getAll('budgets'),
      db.getAll('contacts'),
      db.getAll('debts'),
      db.getAll('recurring'),
      db.getAll('goals'),
      db.get('settings', 'main')
    ]);

  transactions.sort((a, b) => {
    const aHas = Boolean(a.date);
    const bHas = Boolean(b.date);
    if (aHas && !bHas) return -1;
    if (!aHas && bHas) return 1;
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    const tCmp = String(b.time || '').localeCompare(String(a.time || ''));
    if (tCmp !== 0) return tCmp;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  contacts.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));

  const defaultOrderMap = new Map(DEFAULT_CATEGORIES.map((c, idx) => [c.id, idx]));
  categories.sort((a, b) => {
    const aHas = a.order !== undefined && a.order !== null && Number.isFinite(Number(a.order));
    const bHas = b.order !== undefined && b.order !== null && Number.isFinite(Number(b.order));
    const aOrd = aHas ? Number(a.order) : (defaultOrderMap.get(a.id) ?? 9999);
    const bOrd = bHas ? Number(b.order) : (defaultOrderMap.get(b.id) ?? 9999);
    if (aOrd !== bOrd) return aOrd - bOrd;
    return String(a.name || '').localeCompare(String(b.name || ''), 'ar');
  });

  return {
    wallets,
    categories,
    transactions,
    budgets,
    contacts,
    debts,
    recurring,
    goals,
    settings: {
      ...DEFAULT_SETTINGS,
      noqtFamilies: [],
      noqtCustomNote: '',
      ...(settings || {}),
      id: 'main'
    }
  };
}

export async function exportFullBackup() {
  const state = await loadAllState();
  return {
    app: 'Masareefy',
    version: 2,
    exportedAt: new Date().toISOString(),
    data: state
  };
}

export async function importFullBackup(backupObj) {
  if (!backupObj || backupObj.app !== 'Masareefy' || !backupObj.data) {
    throw new Error('ملف النسخة الاحتياطية غير صالح.');
  }
  const d = backupObj.data;
  for (const storeName of STORES) {
    await db.clear(storeName);
  }
  if (Array.isArray(d.wallets) && d.wallets.length) await db.putMany('wallets', d.wallets);
  if (Array.isArray(d.categories) && d.categories.length) await db.putMany('categories', d.categories);
  if (Array.isArray(d.transactions) && d.transactions.length) await db.putMany('transactions', d.transactions);
  if (Array.isArray(d.budgets) && d.budgets.length) await db.putMany('budgets', d.budgets);
  if (Array.isArray(d.contacts) && d.contacts.length) await db.putMany('contacts', d.contacts);
  if (Array.isArray(d.debts) && d.debts.length) await db.putMany('debts', d.debts);
  if (Array.isArray(d.recurring) && d.recurring.length) await db.putMany('recurring', d.recurring);
  if (Array.isArray(d.goals) && d.goals.length) await db.putMany('goals', d.goals);

  const rawSettings = d.settings && typeof d.settings === 'object' ? d.settings : {};
  const mergedSettings = {
    ...DEFAULT_SETTINGS,
    noqtFamilies: [],
    noqtCustomNote: '',
    ...rawSettings,
    subscriptions: Array.isArray(rawSettings.subscriptions)
      ? rawSettings.subscriptions
      : Array.isArray(d.subscriptions)
        ? d.subscriptions
        : [],
    customBalanceCards: Array.isArray(rawSettings.customBalanceCards)
      ? rawSettings.customBalanceCards
      : [],
    noqtFamilies: Array.isArray(rawSettings.noqtFamilies) ? rawSettings.noqtFamilies : [],
    noqtCustomNote: typeof rawSettings.noqtCustomNote === 'string' ? rawSettings.noqtCustomNote : '',
    id: 'main'
  };
  await db.put('settings', mergedSettings);
  await migrateLegacyDebtsToContacts();
}

export async function resetAllData() {
  for (const storeName of STORES) {
    await db.clear(storeName);
  }
  await initDatabase();
}

export async function seedDemoData() {
  await resetAllData();
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed
  const fmt = (year, monthIndex, day) => {
    const dt = new Date(year, monthIndex, day);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };
  const thisMonth = `${y}-${String(m + 1).padStart(2, '0')}`;

  const wallets = [
    { id: 'w_cash', name: 'المحفظة النقدية', type: 'cash', currency: 'EGP', initialBalance: 3500, color: '#10b981', icon: '💵', createdAt: new Date().toISOString() },
    { id: 'w_bank', name: 'الحساب البنكي', type: 'bank', currency: 'EGP', initialBalance: 18500, color: '#3b82f6', icon: '🏦', createdAt: new Date().toISOString() },
    { id: 'w_save', name: 'حساب التوفير', type: 'savings', currency: 'EGP', initialBalance: 25000, color: '#8b5cf6', icon: '💰', createdAt: new Date().toISOString() }
  ];
  await db.putMany('wallets', wallets);

  const demoTx = [
    // Previous month
    { id: uid('tx'), type: 'income', amount: 18000, walletId: 'w_bank', categoryId: 'inc_salary', date: fmt(y, m - 1, 1), note: 'الراتب الشهري', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 4500, walletId: 'w_bank', categoryId: 'exp_rent', date: fmt(y, m - 1, 3), note: 'إيجار الشقة', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 2800, walletId: 'w_cash', categoryId: 'exp_groceries', date: fmt(y, m - 1, 8), note: 'مشتريات السوبر ماركت', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 1450, walletId: 'w_cash', categoryId: 'exp_food', date: fmt(y, m - 1, 14), note: 'مطاعم وخروجات', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 1100, walletId: 'w_bank', categoryId: 'exp_bills', date: fmt(y, m - 1, 18), note: 'فاتورة الكهرباء والإنترنت', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 950, walletId: 'w_cash', categoryId: 'exp_transport', date: fmt(y, m - 1, 22), note: 'مواصلات وبنزين', createdAt: new Date().toISOString() },

    // Current month
    { id: uid('tx'), type: 'income', amount: 19500, walletId: 'w_bank', categoryId: 'inc_salary', date: fmt(y, m, 1), note: 'الراتب الشهري', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'income', amount: 4200, walletId: 'w_bank', categoryId: 'inc_freelance', date: fmt(y, m, 4), note: 'مشروع تصميم جانبي', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 4500, walletId: 'w_bank', categoryId: 'exp_rent', date: fmt(y, m, 2), note: 'إيجار الشقة الشهري', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 2150, walletId: 'w_cash', categoryId: 'exp_groceries', date: fmt(y, m, 3), note: 'طلبية السوبر ماركت', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 890, walletId: 'w_cash', categoryId: 'exp_food', date: fmt(y, m, 5), note: 'عشاء مع الأصدقاء', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 640, walletId: 'w_bank', categoryId: 'exp_bills', date: fmt(y, m, 5), note: 'كهرباء ومياه', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 420, walletId: 'w_cash', categoryId: 'exp_coffee', date: fmt(y, m, 6), note: 'قهوة ومشروبات', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'expense', amount: 1300, walletId: 'w_bank', categoryId: 'exp_shopping', date: fmt(y, m, Math.min(now.getDate(), 7)), note: 'ملابس ومستلزمات', createdAt: new Date().toISOString() },
    { id: uid('tx'), type: 'transfer', amount: 3000, walletId: 'w_bank', toWalletId: 'w_save', date: fmt(y, m, 4), note: 'تحويل شهري للادخار', createdAt: new Date().toISOString() }
  ];
  await db.putMany('transactions', demoTx);

  const budgets = [
    { id: uid('b'), categoryId: 'exp_groceries', month: thisMonth, limitAmount: 3000, alertThresholdPct: 80 },
    { id: uid('b'), categoryId: 'exp_food', month: thisMonth, limitAmount: 1000, alertThresholdPct: 80 },
    { id: uid('b'), categoryId: 'exp_shopping', month: thisMonth, limitAmount: 1200, alertThresholdPct: 80 },
    { id: uid('b'), categoryId: 'exp_bills', month: thisMonth, limitAmount: 1500, alertThresholdPct: 80 }
  ];
  await db.putMany('budgets', budgets);

  const contacts = [
    {
      id: 'cnt_demo_1',
      name: 'أحمد محمود',
      phone: '01012345678',
      note: 'صديق العمل',
      createdAt: new Date().toISOString()
    },
    {
      id: 'cnt_demo_2',
      name: 'قسط اللابتوب',
      phone: '',
      note: 'شركة التقسيط',
      createdAt: new Date().toISOString()
    }
  ];
  await db.putMany('contacts', contacts);

  const debts = [
    {
      id: uid('d'),
      contactId: 'cnt_demo_1',
      type: 'owed_to_me',
      personName: 'أحمد محمود',
      phone: '01012345678',
      totalAmount: 2500,
      paidAmount: 1000,
      currency: 'EGP',
      startDate: fmt(y, m - 1, 15),
      dueDate: fmt(y, m, 25),
      note: 'سلفة شخصية',
      payments: [{ date: fmt(y, m, 2), amount: 1000, note: 'دفعة أولى' }],
      status: 'active'
    },
    {
      id: uid('d'),
      contactId: 'cnt_demo_2',
      type: 'i_owe',
      personName: 'قسط اللابتوب',
      phone: '',
      totalAmount: 12000,
      paidAmount: 6000,
      currency: 'EGP',
      startDate: fmt(y, m - 3, 1),
      dueDate: fmt(y, m, 15),
      note: 'قسط شهري 2000 ج.م',
      payments: [{ date: fmt(y, m - 1, 15), amount: 2000, note: 'قسط الشهر الماضي' }],
      status: 'active'
    }
  ];
  await db.putMany('debts', debts);

  const goals = [
    {
      id: uid('g'),
      name: 'صندوق الطوارئ',
      targetAmount: 50000,
      currentAmount: 28000,
      currency: 'EGP',
      deadline: fmt(y + 1, 5, 1),
      icon: '🛡️',
      color: '#10b981',
      contributions: []
    },
    {
      id: uid('g'),
      name: 'رحلة سفر صيفية',
      targetAmount: 15000,
      currentAmount: 6500,
      currency: 'EGP',
      deadline: fmt(y, m + 4, 1),
      icon: '✈️',
      color: '#3b82f6',
      contributions: []
    }
  ];
  await db.putMany('goals', goals);

  const recurring = [
    {
      id: uid('r'),
      title: 'الراتب الشهري',
      type: 'income',
      amount: 19500,
      walletId: 'w_bank',
      categoryId: 'inc_salary',
      frequency: 'monthly',
      nextRunDate: fmt(y, m + 1, 1),
      lastRunDate: fmt(y, m, 1),
      active: true,
      note: 'راتب تلقائي'
    },
    {
      id: uid('r'),
      title: 'اشتراك الإنترنت المنزلي',
      type: 'expense',
      amount: 350,
      walletId: 'w_bank',
      categoryId: 'exp_internet',
      frequency: 'monthly',
      nextRunDate: fmt(y, m + 1, 5),
      lastRunDate: todayISO(),
      active: true,
      note: 'فاتورة الإنترنت'
    }
  ];
  await db.putMany('recurring', recurring);
}

export async function processDueRecurring(state) {
  const today = todayISO();
  let createdCount = 0;

  const advanceDate = (isoDate, freq) => {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    if (freq === 'daily') dt.setDate(dt.getDate() + 1);
    else if (freq === 'weekly') dt.setDate(dt.getDate() + 7);
    else if (freq === 'monthly') dt.setMonth(dt.getMonth() + 1);
    else if (freq === 'yearly') dt.setFullYear(dt.getFullYear() + 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  };

  for (const rec of state.recurring) {
    if (!rec.active || !rec.nextRunDate) continue;
    let nextDate = rec.nextRunDate;
    let guard = 0;
    let updated = false;
    while (nextDate <= today && guard < 12) {
      const tx = {
        id: uid('tx'),
        type: rec.type,
        amount: Number(rec.amount),
        walletId: rec.walletId,
        categoryId: rec.categoryId,
        date: nextDate,
        note: `${rec.title} (تلقائي)`,
        recurringId: rec.id,
        createdAt: new Date().toISOString()
      };
      await db.put('transactions', tx);
      rec.lastRunDate = nextDate;
      nextDate = advanceDate(nextDate, rec.frequency);
      rec.nextRunDate = nextDate;
      updated = true;
      createdCount++;
      guard++;
    }
    if (updated) {
      await db.put('recurring', rec);
    }
  }
  return createdCount;
}

export async function hashPin(pin) {
  const data = new TextEncoder().encode(`masareefy_salt_${pin}`);
  if (crypto && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return btoa(`masareefy_${pin}`);
}

let linkedOpActive = false;

export async function deleteTransactionWithLink(txId) {
  if (linkedOpActive || !txId) return;
  linkedOpActive = true;
  try {
    const tx = await db.get('transactions', txId);
    await db.delete('transactions', txId);
    if (tx?.linkedDebtId) {
      const linkedDebt = await db.get('debts', tx.linkedDebtId);
      if (linkedDebt) {
        await db.delete('debts', tx.linkedDebtId);
      }
    }
  } finally {
    linkedOpActive = false;
  }
}

export async function deleteDebtWithLink(debtId) {
  if (linkedOpActive || !debtId) return;
  linkedOpActive = true;
  try {
    const debt = await db.get('debts', debtId);
    await db.delete('debts', debtId);
    if (debt?.linkedTxId) {
      const linkedTx = await db.get('transactions', debt.linkedTxId);
      if (linkedTx) {
        await db.delete('transactions', debt.linkedTxId);
      }
    }
  } finally {
    linkedOpActive = false;
  }
}
