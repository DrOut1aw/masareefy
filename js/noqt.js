import {
  currentTimeHHMM,
  formatMoney,
  getDefaultWalletId,
  todayISO,
  uid
} from './defaults.js';
import { db } from './db.js';

export const NOQT_OCCASIONS = [
  'فرح',
  'حنة',
  'خطوبة',
  'سبوع / مولود',
  'عيادة مريض',
  'حج / عمرة',
  'نجاح / تخرج',
  'منزل جديد',
  'عزاء / واجب',
  'أخرى'
];

export const NOQT_CONTACT_GROUPS = [
  'عائلة',
  'جيران / بلديات',
  'أصدقاء',
  'زملاء عمل',
  'نَسَب'
];

function escapeHtml(str = '') {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.3s';
    setTimeout(() => el.remove(), 300);
  }, 2800);
}

function openModal(title, html, onMount) {
  document.getElementById('modal-title').textContent = title;
  const body = document.getElementById('modal-body');
  body.innerHTML = html;
  document.getElementById('modal-root').classList.remove('hidden');
  if (onMount) onMount(body);
}

function closeModal() {
  document.getElementById('modal-root').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

export function getAllNoqtFamilies(state) {
  const set = new Set();
  for (const f of state.settings?.noqtFamilies || []) {
    const clean = String(f || '').trim();
    if (clean) set.add(clean);
  }
  for (const c of state.contacts || []) {
    const clean = String(c.familyName || '').trim();
    if (clean) set.add(clean);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'ar'));
}

export function getContactLineage(contact, contactsById) {
  if (!contact) return '';
  const chain = [];
  const visited = new Set();
  let curr = contact;
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (curr.name) chain.push(curr.name);
    if (curr.parentContactId && contactsById.has(curr.parentContactId)) {
      curr = contactsById.get(curr.parentContactId);
    } else {
      if (curr.familyName) chain.push(curr.familyName);
      break;
    }
  }
  return chain.join(' ← ');
}

function getDescendantIds(contactId, allContacts) {
  const result = new Set([contactId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of allContacts) {
      if (c.parentContactId && result.has(c.parentContactId) && !result.has(c.id)) {
        result.add(c.id);
        changed = true;
      }
    }
  }
  return result;
}

export function formatNoqtValueHtml(tx, currency, hide) {
  const gType = tx.noqtGiftType || 'cash';
  const isOnUs = tx.noqtDirection === 'on_us';
  const giftBadge = `<span class="badge ${isOnUs ? 'badge-danger' : 'badge-ok'}">📦 ${escapeHtml(tx.noqtGiftDesc || 'هدية')}</span>`;
  if (gType === 'in_kind') {
    return giftBadge;
  }
  if (gType === 'both') {
    return `<span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap"><span>💵 ${formatMoney(tx.amount, currency, hide)}</span>${giftBadge}</span>`;
  }
  return formatMoney(tx.amount, currency, hide);
}

export function computeNoqtStats(txList) {
  let forUsCash = 0;
  let onUsCash = 0;
  const forUsInKind = [];
  const onUsInKind = [];

  for (const tx of txList) {
    if (!tx.isNoqt) continue;
    const gType = tx.noqtGiftType || 'cash';
    const hasCash = gType === 'cash' || gType === 'both';
    const hasInKind = gType === 'in_kind' || gType === 'both';
    const amt = hasCash ? Number(tx.amount) || 0 : 0;

    if (tx.noqtDirection === 'on_us') {
      onUsCash += amt;
      if (hasInKind) onUsInKind.push(tx.noqtGiftDesc || 'هدية');
    } else {
      forUsCash += amt;
      if (hasInKind) forUsInKind.push(tx.noqtGiftDesc || 'هدية');
    }
  }

  const netCash = forUsCash - onUsCash;
  const hasCashActivity = forUsCash > 0 || onUsCash > 0;
  const totalCashVolume = forUsCash + onUsCash;
  const totalInKindCount = forUsInKind.length + onUsInKind.length;

  return {
    forUsCash,
    onUsCash,
    netCash,
    hasCashActivity,
    forUsInKind,
    onUsInKind,
    totalCashVolume,
    totalInKindCount,
    totalCount: txList.length
  };
}

function renderCashTripleBadges(stats, currency, hide) {
  const badges = [];
  if (stats.forUsCash > 0) {
    badges.push(`<span class="badge badge-ok">لنا ${formatMoney(stats.forUsCash, currency, hide)}</span>`);
  }
  if (stats.onUsCash > 0) {
    badges.push(`<span class="badge badge-danger">علينا ${formatMoney(stats.onUsCash, currency, hide)}</span>`);
  }
  if (stats.hasCashActivity) {
    if (stats.netCash > 0) {
      badges.push(`<span class="badge badge-net-ok">صافي: لنا ${formatMoney(stats.netCash, currency, hide)}</span>`);
    } else if (stats.netCash < 0) {
      badges.push(`<span class="badge badge-net-danger">صافي: علينا ${formatMoney(Math.abs(stats.netCash), currency, hide)}</span>`);
    } else {
      badges.push(`<span class="badge badge-net-neutral">متعادل 0</span>`);
    }
  }
  return badges.join('');
}

function renderInKindColoredBadges(stats) {
  const badges = [];
  for (const desc of stats.forUsInKind) {
    badges.push(`<span class="badge badge-ok">📦 ${escapeHtml(desc)}</span>`);
  }
  for (const desc of stats.onUsInKind) {
    badges.push(`<span class="badge badge-danger">📦 ${escapeHtml(desc)}</span>`);
  }
  return badges.join('');
}

function filterNoqtTransactions(ctx, allNoqtTxs, contactsById) {
  const nf = ctx.noqtFilters || {};
  const q = (nf.search || '').trim().toLowerCase();

  return allNoqtTxs.filter((tx) => {
    if (nf.direction && nf.direction !== 'all' && tx.noqtDirection !== nf.direction) return false;
    const gType = tx.noqtGiftType || 'cash';
    if (nf.giftType && nf.giftType !== 'all' && gType !== nf.giftType) return false;
    if (nf.occasion && nf.occasion !== 'all' && tx.noqtOccasion !== nf.occasion) return false;

    const contact = tx.contactId ? contactsById.get(tx.contactId) : null;
    const fam = (contact?.familyName || '').trim();
    if (nf.family && nf.family !== 'all') {
      if (nf.family === '__none__' && fam) return false;
      if (nf.family !== '__none__' && fam !== nf.family) return false;
    }

    if (q) {
      const lineage = contact ? getContactLineage(contact, contactsById) : '';
      const hay = [
        contact?.name || tx.personName || '',
        lineage,
        fam,
        contact?.relationDesc || '',
        contact?.contactGroup || '',
        contact?.note || '',
        tx.noqtGiftDesc || '',
        tx.noqtOccasion || '',
        tx.noqtVia || '',
        tx.note || ''
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function sortNoqtChronological(list) {
  return [...list].sort((a, b) => {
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
}

export function renderDebtsSubTabs(activeSection) {
  const sec = activeSection === 'noqt' ? 'noqt' : activeSection === 'contacts' ? 'contacts' : 'debts';
  return `
    <div class="subtab-bar subtab-bar-3">
      <button type="button" class="subtab-btn ${sec === 'debts' ? 'active' : ''}" data-debts-section="debts">🤝 الديون والسلف</button>
      <button type="button" class="subtab-btn ${sec === 'noqt' ? 'active' : ''}" data-debts-section="noqt">🎁 النقوط والمجاملات</button>
      <button type="button" class="subtab-btn ${sec === 'contacts' ? 'active' : ''}" data-debts-section="contacts">👥 جهات الاتصال</button>
    </div>
  `;
}

export function renderNoqtTab(ctx) {
  const { state } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const view = ctx.noqtView === 'timeline' ? 'timeline' : 'tree';
  const nf = ctx.noqtFilters || {
    search: '',
    direction: 'all',
    giftType: 'all',
    occasion: 'all',
    family: 'all'
  };
  const expanded = ctx.noqtExpandedFamilies instanceof Set ? ctx.noqtExpandedFamilies : new Set();
  const customNote = String(state.settings?.noqtCustomNote || '').trim();

  const contacts = state.contacts || [];
  const contactsById = new Map(contacts.map((c) => [c.id, c]));
  const allNoqtTxs = (state.transactions || []).filter((t) => t.isNoqt);
  const allStats = computeNoqtStats(allNoqtTxs);
  const families = getAllNoqtFamilies(state);

  // Group Noqt txs by contactId for per-person net calculation
  const noqtByContact = new Map();
  for (const tx of allNoqtTxs) {
    const cid = tx.contactId || `__unassigned_${tx.id}`;
    if (!noqtByContact.has(cid)) noqtByContact.set(cid, []);
    noqtByContact.get(cid).push(tx);
  }

  // Compute top summary cards based on per-person netCash
  let totalNetForUs = 0;
  let totalNetOnUs = 0;
  for (const txs of noqtByContact.values()) {
    const pStats = computeNoqtStats(txs);
    if (pStats.netCash > 0) totalNetForUs += pStats.netCash;
    else if (pStats.netCash < 0) totalNetOnUs += Math.abs(pStats.netCash);
  }
  const overallNet = totalNetForUs - totalNetOnUs;
  const overallNetLabel =
    overallNet > 0
      ? `لنا صافي ${formatMoney(overallNet, currency, hide)}`
      : overallNet < 0
        ? `علينا صافي ${formatMoney(Math.abs(overallNet), currency, hide)}`
        : 'متعادل 0';
  const overallNetCls =
    overallNet > 0 ? 'text-inc' : overallNet < 0 ? 'text-exp' : '';

  const q = (nf.search || '').trim().toLowerCase();

  const renderMemberNode = (member, level, familyMembersMap, visited) => {
    if (!member || visited.has(member.id)) return '';
    visited.add(member.id);

    const memberTxs = noqtByContact.get(member.id) || [];
    const mStats = computeNoqtStats(memberTxs);
    const children = (familyMembersMap.get(member.id) || []).sort((a, b) =>
      String(a.name || '').localeCompare(String(b.name || ''), 'ar')
    );

    const childrenHtml = children
      .map((child) => renderMemberNode(child, level + 1, familyMembersMap, visited))
      .join('');

    const indentPx = Math.min(level, 5) * 14;

    return `
      <div class="tree-node-wrap" style="margin-right:${indentPx}px">
        <div class="tree-node">
          <div class="tree-node-main">
            <button type="button" class="tree-member-name" data-noqt-profile="${escapeHtml(member.id)}">
              👤 ${escapeHtml(member.name)}
            </button>
            <div class="tree-member-meta">
              ${member.relationDesc ? `<span class="badge badge-info">${escapeHtml(member.relationDesc)}</span>` : ''}
              ${member.contactGroup ? `<span class="badge" style="background:var(--border);color:var(--text-muted)">${escapeHtml(member.contactGroup)}</span>` : ''}
              ${renderCashTripleBadges(mStats, currency, hide)}
              ${renderInKindColoredBadges(mStats)}
            </div>
          </div>
          <div class="tree-node-actions">
            <button type="button" class="btn btn-primary btn-sm" data-noqt-add-for="${escapeHtml(member.id)}">🎁 نقوط</button>
            <button type="button" class="btn btn-soft btn-sm" data-noqt-add-child="${escapeHtml(member.id)}">+ ابن / فرع</button>
          </div>
        </div>
        ${childrenHtml}
      </div>
    `;
  };

  let bodyContentHtml = '';
  let allVisibleFamiliesExpanded = false;
  let visibleFamilyCount = 0;

  if (view === 'tree') {
    const filteredFamilies = families.filter((fam) => {
      if (nf.family && nf.family !== 'all' && nf.family !== fam) return false;
      if (!q) return true;
      if (fam.toLowerCase().includes(q)) return true;
      const members = contacts.filter((c) => (c.familyName || '').trim() === fam);
      return members.some((m) => {
        const txs = noqtByContact.get(m.id) || [];
        const hay = [
          m.name,
          m.relationDesc,
          m.contactGroup,
          m.note,
          ...txs.map((t) => `${t.noqtOccasion || ''} ${t.noqtGiftDesc || ''} ${t.noqtVia || ''} ${t.note || ''}`)
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      });
    });

    visibleFamilyCount = filteredFamilies.length;
    allVisibleFamiliesExpanded =
      visibleFamilyCount > 0 && filteredFamilies.every((fam) => Boolean(q) || expanded.has(fam));

    const familyCardsHtml = filteredFamilies
      .map((fam) => {
        const famMembers = contacts
          .filter((c) => (c.familyName || '').trim() === fam)
          .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
        const famMemberIds = new Set(famMembers.map((m) => m.id));
        const famTxs = allNoqtTxs.filter((t) => famMemberIds.has(t.contactId));
        const fStats = computeNoqtStats(famTxs);
        const isExpanded = Boolean(q) || expanded.has(fam);
        const isCollapsed = !isExpanded;

        const childrenMap = new Map();
        const roots = [];
        for (const m of famMembers) {
          if (m.parentContactId && famMemberIds.has(m.parentContactId) && m.parentContactId !== m.id) {
            if (!childrenMap.has(m.parentContactId)) childrenMap.set(m.parentContactId, []);
            childrenMap.get(m.parentContactId).push(m);
          } else {
            roots.push(m);
          }
        }

        const visited = new Set();
        let treeNodesHtml = roots.map((r) => renderMemberNode(r, 0, childrenMap, visited)).join('');
        for (const m of famMembers) {
          if (!visited.has(m.id)) {
            treeNodesHtml += renderMemberNode(m, 0, childrenMap, visited);
          }
        }

        return `
          <div class="card family-tree-card">
            <div class="family-tree-head" data-toggle-family="${escapeHtml(fam)}">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;flex:1">
                <span class="family-chevron">${isCollapsed ? '◂' : '▾'}</span>
                <strong style="font-size:16px">🌳 ${escapeHtml(fam)}</strong>
                <span class="badge badge-info">${famMembers.length} أفراد</span>
                ${renderCashTripleBadges(fStats, currency, hide)}
                ${renderInKindColoredBadges(fStats)}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0">
                <button type="button" class="btn btn-soft btn-sm" data-noqt-add-root-member="${escapeHtml(fam)}">+ إضافة فرد</button>
                <button type="button" class="btn btn-danger btn-sm" data-noqt-del-family="${escapeHtml(fam)}" title="حذف العائلة">🗑️ حذف</button>
              </div>
            </div>
            ${
              isCollapsed
                ? ''
                : `<div class="family-tree-body">
                    ${
                      famMembers.length === 0
                        ? `<div class="muted" style="font-size:13px;padding:8px 4px">لا يوجد أفراد في هذه العائلة بعد. اضغط «+ إضافة فرد» للبدء.</div>`
                        : treeNodesHtml
                    }
                  </div>`
            }
          </div>
        `;
      })
      .join('');

    const unattached = contacts
      .filter((c) => {
        if ((c.familyName || '').trim()) return false;
        const hasNoqt = (noqtByContact.get(c.id) || []).length > 0;
        const hasMeta = Boolean(c.contactGroup || c.relationDesc || c.isNoqtMember);
        if (!hasNoqt && !hasMeta) return false;
        if (nf.family && nf.family !== 'all' && nf.family !== '__none__') return false;
        if (!q) return true;
        const txs = noqtByContact.get(c.id) || [];
        const hay = [
          c.name,
          c.relationDesc,
          c.contactGroup,
          c.note,
          ...txs.map((t) => `${t.noqtOccasion || ''} ${t.noqtGiftDesc || ''} ${t.noqtVia || ''} ${t.note || ''}`)
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));

    const unattachedHtml =
      unattached.length > 0 || nf.family === '__none__'
        ? `
          <div class="card family-tree-card">
            <div class="family-tree-head" style="cursor:default">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <strong style="font-size:15px">👤 أفراد بدون عائلة</strong>
                <span class="badge badge-info">${unattached.length}</span>
              </div>
              <button type="button" class="btn btn-soft btn-sm" data-noqt-add-root-member="">+ إضافة فرد</button>
            </div>
            <div class="family-tree-body">
              ${
                unattached.length === 0
                  ? `<div class="muted" style="font-size:13px;padding:8px 4px">لا يوجد أفراد بدون عائلة.</div>`
                  : unattached.map((m) => renderMemberNode(m, 0, new Map(), new Set())).join('')
              }
            </div>
          </div>
        `
        : '';

    bodyContentHtml =
      familyCardsHtml || unattachedHtml
        ? `<div class="stack" style="gap:12px">${familyCardsHtml}${unattachedHtml}</div>`
        : `<div class="empty-state">لم تُضف عائلات أو مجاملات بعد. اضغط <strong>«🌳 + إضافة عيلة جديدة»</strong> أو <strong>«🎁 + تسجيل نقوط»</strong> أو استورد ملف CSV للبدء.</div>`;
  } else {
    const filteredTxs = sortNoqtChronological(filterNoqtTransactions(ctx, allNoqtTxs, contactsById));
    bodyContentHtml =
      filteredTxs.length === 0
        ? `<div class="empty-state">لا توجد سجلات نقوط مطابقة للفلاتر الحالية.</div>`
        : `<div class="tx-list">
            ${filteredTxs
              .map((tx) => {
                const contact = tx.contactId ? contactsById.get(tx.contactId) : null;
                const lineage = contact
                  ? getContactLineage(contact, contactsById)
                  : tx.personName || 'غير محدد';
                const w = tx.walletId ? state.wallets.find((x) => x.id === tx.walletId) : null;
                const txCurr = w?.currency || currency;
                const isOnUs = tx.noqtDirection === 'on_us';
                const valueHtml = formatNoqtValueHtml(tx, txCurr, hide);

                return `
                  <div class="tx-row noqt-timeline-row">
                    <div class="tx-main" style="flex:1;min-width:0">
                      <div class="tx-cat-icon" style="background:${isOnUs ? 'rgba(244,63,94,0.16)' : 'rgba(16,185,129,0.16)'}">🎁</div>
                      <div class="tx-info">
                        <div class="tx-title" style="white-space:normal;word-break:break-word;display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                          <span class="badge ${isOnUs ? 'badge-danger' : 'badge-ok'}">${isOnUs ? '🔴 علينا' : '🟢 لنا'}</span>
                          ${
                            contact
                              ? `<button type="button" class="link-btn" data-noqt-profile="${escapeHtml(contact.id)}">${escapeHtml(lineage)}</button>`
                              : `<strong>${escapeHtml(lineage)}</strong>`
                          }
                          ${tx.noqtOccasion ? `<span class="badge badge-info">${escapeHtml(tx.noqtOccasion)}</span>` : ''}
                        </div>
                        <div class="tx-meta" style="margin-top:4px">
                          ${tx.date ? `<span>📅 ${escapeHtml(tx.date)}${tx.time ? ` • 🕐 ${escapeHtml(tx.time)}` : ''}</span>` : `<span class="badge badge-warn">بدون تاريخ</span>`}
                          ${w ? `<span>• ${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)}</span>` : ''}
                          ${tx.noqtVia ? `<span>• بواسطة: ${escapeHtml(tx.noqtVia)}</span>` : ''}
                          ${tx.note ? `<span>• 📝 ${escapeHtml(tx.note)}</span>` : ''}
                        </div>
                      </div>
                    </div>
                    <div class="noqt-row-side">
                      <div class="tx-amount ${isOnUs ? 'text-exp' : 'text-inc'}" style="font-size:14px">${valueHtml}</div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                        <button type="button" class="btn btn-primary btn-sm" data-noqt-reply="${escapeHtml(tx.id)}">🤝 رد المجاملة الآن</button>
                        <button type="button" class="icon-btn" style="width:30px;height:30px;font-size:13px" data-noqt-edit="${escapeHtml(tx.id)}" title="تعديل">✏️</button>
                        <button type="button" class="icon-btn" style="width:30px;height:30px;font-size:13px" data-noqt-del="${escapeHtml(tx.id)}" title="حذف">🗑️</button>
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`;
  }

  return `
    <div class="stack">
      ${renderDebtsSubTabs('noqt')}

      <div class="grid-4">
        <div class="stat-card">
          <div class="stat-icon inc">🟢</div>
          <div>
            <div class="stat-label">لنا (صافي عند الناس)</div>
            <div class="stat-value text-inc">${formatMoney(totalNetForUs, currency, hide)}</div>
            ${allStats.forUsInKind.length > 0 ? `<small class="text-inc" style="font-weight:700">📦 ${allStats.forUsInKind.length} عيني لنا</small>` : ''}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon exp">🔴</div>
          <div>
            <div class="stat-label">علينا (صافي للناس)</div>
            <div class="stat-value text-exp">${formatMoney(totalNetOnUs, currency, hide)}</div>
            ${allStats.onUsInKind.length > 0 ? `<small class="text-exp" style="font-weight:700">📦 ${allStats.onUsInKind.length} عيني علينا</small>` : ''}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon net">⚖️</div>
          <div>
            <div class="stat-label">الصافي العام</div>
            <div class="stat-value ${overallNetCls}" style="font-size:16px">${overallNetLabel}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon sav">📊</div>
          <div>
            <div class="stat-label">إجمالي الحركة</div>
            <div class="stat-value">${formatMoney(allStats.totalCashVolume, currency, hide)}</div>
            ${allStats.totalInKindCount > 0 ? `<small class="muted">📦 ${allStats.totalInKindCount} هدايا عينية</small>` : `<small class="muted">${allStats.totalCount} سجل</small>`}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div style="min-width:0;flex:1">
            <h3 class="card-title">🎁 النقوط والمجاملات وشجرة العائلات</h3>
            <small class="muted">إدارة المجاملات النقدية والعينية بربط شجري هرمي كامل</small>
            ${customNote ? `<div class="noqt-custom-note-box">${escapeHtml(customNote)}</div>` : ''}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-soft btn-sm" data-noqt-action="add-family">🌳 + إضافة عيلة جديدة</button>
            <button type="button" class="btn btn-primary btn-sm" data-noqt-action="add-noqt">🎁 + تسجيل نقوط</button>
            <button type="button" class="btn btn-outline btn-sm" data-noqt-action="import-csv">📥 استيراد من CSV</button>
          </div>
        </div>

        <div class="tabs-row" style="justify-content:space-between;align-items:center">
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="tab-pill ${view === 'tree' ? 'active' : ''}" data-noqt-view="tree">🌳 شجرة العائلات (${families.length})</button>
            <button type="button" class="tab-pill ${view === 'timeline' ? 'active' : ''}" data-noqt-view="timeline">📋 السجل الزمني (${allNoqtTxs.length})</button>
          </div>
          ${
            view === 'tree' && visibleFamilyCount > 0
              ? `<button type="button" class="btn btn-soft btn-sm" data-noqt-toggle-all="${allVisibleFamiliesExpanded ? 'collapse' : 'expand'}">${allVisibleFamiliesExpanded ? '⬆️ طي الكل' : '⬇️ توسيع الكل'}</button>`
              : ''
          }
        </div>

        <div class="filter-bar" style="margin-bottom:12px">
          <input type="search" id="noqt-search" class="input" style="flex:2;min-width:180px" placeholder="🔍 ابحث بالاسم، النسب، العائلة، القرابة، الهدية، المناسبة، الوسيط..." value="${escapeHtml(nf.search || '')}" />
          <select id="noqt-filter-family" class="select" style="flex:1;min-width:130px">
            <option value="all" ${nf.family === 'all' ? 'selected' : ''}>كل العائلات</option>
            ${families.map((f) => `<option value="${escapeHtml(f)}" ${nf.family === f ? 'selected' : ''}>🌳 ${escapeHtml(f)}</option>`).join('')}
            <option value="__none__" ${nf.family === '__none__' ? 'selected' : ''}>👤 بدون عائلة</option>
          </select>
        </div>

        ${
          view === 'timeline'
            ? `
            <div class="filter-bar" style="margin-bottom:14px">
              <select id="noqt-filter-dir" class="select" style="flex:1;min-width:110px">
                <option value="all" ${nf.direction === 'all' ? 'selected' : ''}>كل الاتجاهات</option>
                <option value="for_us" ${nf.direction === 'for_us' ? 'selected' : ''}>🟢 لنا</option>
                <option value="on_us" ${nf.direction === 'on_us' ? 'selected' : ''}>🔴 علينا</option>
              </select>
              <select id="noqt-filter-gtype" class="select" style="flex:1;min-width:110px">
                <option value="all" ${nf.giftType === 'all' ? 'selected' : ''}>نقدي وعيني</option>
                <option value="cash" ${nf.giftType === 'cash' ? 'selected' : ''}>💵 نقدي</option>
                <option value="in_kind" ${nf.giftType === 'in_kind' ? 'selected' : ''}>📦 عيني</option>
                <option value="both" ${nf.giftType === 'both' ? 'selected' : ''}>🎁 نقدي + عيني</option>
              </select>
              <select id="noqt-filter-occ" class="select" style="flex:1;min-width:120px">
                <option value="all" ${nf.occasion === 'all' ? 'selected' : ''}>كل المناسبات</option>
                ${NOQT_OCCASIONS.map((o) => `<option value="${escapeHtml(o)}" ${nf.occasion === o ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('')}
              </select>
            </div>`
            : ''
        }

        ${bodyContentHtml}
      </div>
    </div>
  `;
}

/* ==================== NOQT MODALS ==================== */

export function openAddFamilyModal(ctx) {
  const { state, refresh } = ctx;
  const html = `
    <form id="noqt-family-form">
      <div class="form-group">
        <label class="form-label">اسم العائلة الجذر *</label>
        <input required class="input" id="nf-name" placeholder="مثلاً: عائلة حسن" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">إنشاء العائلة 🌳</button>
    </form>
  `;
  openModal('إضافة عائلة جديدة', html, (body) => {
    body.querySelector('#noqt-family-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = body.querySelector('#nf-name').value.trim();
      if (!name) return;
      const existing = getAllNoqtFamilies(state);
      if (existing.some((f) => f.toLowerCase() === name.toLowerCase())) {
        showToast('هذه العائلة موجودة بالفعل');
        return;
      }
      const list = Array.isArray(state.settings.noqtFamilies)
        ? [...state.settings.noqtFamilies]
        : [];
      list.push(name);
      state.settings.noqtFamilies = list;
      await db.put('settings', state.settings);
      closeModal();
      showToast(`تمت إضافة «${name}» بنجاح 🌳`);
      await refresh();
    });
  });
}

export function openNoqtMemberModal(ctx, opts = {}) {
  const { state, refresh } = ctx;
  const editMember = opts.editMember || null;
  const initialFamily = editMember ? editMember.familyName || '' : opts.familyName || '';
  const initialParentId = editMember ? editMember.parentContactId || '' : opts.parentContactId || '';
  const families = getAllNoqtFamilies(state);
  const allContacts = state.contacts || [];
  const excludedIds = editMember ? getDescendantIds(editMember.id, allContacts) : new Set();

  const buildParentOptions = (fam, selectedPid) => {
    const cleanFam = (fam || '').trim();
    const candidates = allContacts
      .filter((c) => !excludedIds.has(c.id) && (c.familyName || '').trim() === cleanFam && cleanFam !== '')
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
    const byId = new Map(allContacts.map((c) => [c.id, c]));
    return [
      `<option value="">— المستوى الأول (مباشرة تحت العائلة) —</option>`,
      ...candidates.map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${selectedPid === c.id ? 'selected' : ''}>${escapeHtml(getContactLineage(c, byId))}</option>`
      )
    ].join('');
  };

  const html = `
    <form id="noqt-member-form">
      <div class="form-group">
        <label class="form-label">اسم الشخص *</label>
        <input required class="input" id="nm-name" placeholder="مثلاً: علي حسن" value="${escapeHtml(editMember?.name || '')}" />
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">العائلة (اختياري)</label>
          <input class="input" id="nm-family" list="nm-family-list" placeholder="اختر عائلة أو اكتب اسم عائلة..." value="${escapeHtml(initialFamily)}" />
          <datalist id="nm-family-list">
            ${families.map((f) => `<option value="${escapeHtml(f)}"></option>`).join('')}
          </datalist>
        </div>
        <div class="form-group">
          <label class="form-label">الدائرة</label>
          <select class="select" id="nm-group">
            <option value="">— اختياري —</option>
            ${NOQT_CONTACT_GROUPS.map((g) => `<option value="${escapeHtml(g)}" ${(editMember?.contactGroup || (initialFamily ? 'عائلة' : '')) === g ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">الأب المباشر في الشجرة (اختياري)</label>
        <select class="select" id="nm-parent">
          ${buildParentOptions(initialFamily, initialParentId)}
        </select>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">وصف القرابة (اختياري)</label>
          <input class="input" id="nm-rel" placeholder="مثلاً: ابن عم، جار..." value="${escapeHtml(editMember?.relationDesc || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">رقم الهاتف (اختياري)</label>
          <input type="tel" class="input" id="nm-phone" placeholder="01xxxxxxxxx" value="${escapeHtml(editMember?.phone || '')}" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">ملاحظة (اختياري)</label>
        <input class="input" id="nm-note" placeholder="أي تفاصيل إضافية..." value="${escapeHtml(editMember?.note || '')}" />
      </div>

      <button type="submit" class="btn btn-primary btn-full">${editMember ? 'حفظ التعديلات' : 'إضافة الفرد'}</button>
    </form>
  `;

  const modalTitle = editMember
    ? opts.fromDirectory
      ? 'تعديل جهة الاتصال'
      : 'تعديل بيانات الفرد'
    : opts.fromDirectory
      ? 'إضافة جهة اتصال جديدة'
      : 'إضافة فرد في الشجرة';

  openModal(modalTitle, html, (body) => {
    const famSel = body.querySelector('#nm-family');
    const parentSel = body.querySelector('#nm-parent');

    const syncParents = () => {
      const currentVal = parentSel.value;
      parentSel.innerHTML = buildParentOptions(famSel.value, currentVal);
    };
    famSel.addEventListener('change', syncParents);
    famSel.addEventListener('input', syncParents);

    body.querySelector('#noqt-member-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = body.querySelector('#nm-name').value.trim();
      if (!name) return;
      const familyName = famSel.value.trim();
      const rawParentId = familyName ? parentSel.value || null : null;
      const parentContactId = rawParentId && !excludedIds.has(rawParentId) ? rawParentId : null;
      const contactGroup = body.querySelector('#nm-group').value.trim();
      const relationDesc = body.querySelector('#nm-rel').value.trim();
      const phone = body.querySelector('#nm-phone').value.trim();
      const note = body.querySelector('#nm-note').value.trim();

      const item = {
        ...(editMember || {}),
        id: editMember ? editMember.id : uid('cnt'),
        name,
        phone,
        note,
        familyName,
        parentContactId,
        relationDesc,
        contactGroup,
        isNoqtMember: opts.fromDirectory
          ? Boolean(editMember?.isNoqtMember || familyName || parentContactId)
          : true,
        createdAt: editMember?.createdAt || new Date().toISOString()
      };

      await db.put('contacts', item);

      // Propagate edited name/phone immediately to linked debts and transactions
      if (editMember && (editMember.name !== name || (editMember.phone || '') !== phone)) {
        const linkedDebts = (state.debts || [])
          .filter((d) => d.contactId === item.id)
          .map((d) => ({ ...d, personName: name, phone }));
        if (linkedDebts.length > 0) await db.putMany('debts', linkedDebts);

        const linkedTxs = (state.transactions || [])
          .filter((t) => t.contactId === item.id)
          .map((t) => ({ ...t, personName: name }));
        if (linkedTxs.length > 0) await db.putMany('transactions', linkedTxs);
      }

      if (familyName) {
        const existingFams = Array.isArray(state.settings.noqtFamilies)
          ? [...state.settings.noqtFamilies]
          : [];
        if (!existingFams.includes(familyName)) {
          existingFams.push(familyName);
          state.settings.noqtFamilies = existingFams;
          await db.put('settings', state.settings);
        }
      }

      closeModal();
      showToast(editMember ? 'تم تحديث البيانات بنجاح ✓' : 'تمت الإضافة بنجاح 👤');
      await refresh();
      if (opts.onSaved) opts.onSaved(item);
    });
  });
}

export function openNoqtModal(ctx, editTx = null, opts = {}) {
  const { state, refresh } = ctx;
  const replyToTx = opts.replyToTx || null;
  const contacts = state.contacts || [];
  const families = getAllNoqtFamilies(state);

  let direction = editTx
    ? editTx.noqtDirection || 'for_us'
    : replyToTx
      ? replyToTx.noqtDirection === 'for_us'
        ? 'on_us'
        : 'for_us'
      : opts.direction || 'for_us';
  let giftType = editTx ? editTx.noqtGiftType || 'cash' : opts.giftType || 'cash';

  const defaultContactId =
    editTx?.contactId || replyToTx?.contactId || opts.contactId || contacts[0]?.id || '';
  const defaultWalletId = editTx?.walletId || getDefaultWalletId(state);
  const defaultDate = editTx ? editTx.date || '' : todayISO();
  const defaultTime = editTx ? editTx.time || '' : currentTimeHHMM();
  const defaultOccasion = editTx?.noqtOccasion || 'فرح';

  const buildContactOpts = (list, selId) => {
    const map = new Map(list.map((c) => [c.id, c]));
    if (!list.length) return `<option value="">-- أضف فرداً أولاً --</option>`;
    return [...list]
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'))
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${selId === c.id ? 'selected' : ''}>👤 ${escapeHtml(getContactLineage(c, map))}</option>`
      )
      .join('');
  };

  const html = `
    <form id="noqt-tx-form">
      ${
        replyToTx
          ? `<div style="padding:10px 12px;border-radius:12px;background:var(--accent-soft);border:1px solid var(--border);margin-bottom:12px;font-size:13px;font-weight:700">
              🤝 تسجيل رد مجاملة جديدة بالاتجاه المعاكس (مع بقاء السجل القديم كما هو)
            </div>`
          : ''
      }

      <div class="segmented" id="nq-dir-seg" style="margin-bottom:10px">
        <button type="button" data-d="for_us" class="${direction === 'for_us' ? 'active inc' : ''}">🟢 لنا (أعطيناهم)</button>
        <button type="button" data-d="on_us" class="${direction === 'on_us' ? 'active exp' : ''}">🔴 علينا (أعطونا)</button>
      </div>

      <div class="segmented" id="nq-gtype-seg" style="margin-bottom:14px">
        <button type="button" data-gt="cash" class="${giftType === 'cash' ? 'active trf' : ''}">💵 نقدي</button>
        <button type="button" data-gt="in_kind" class="${giftType === 'in_kind' ? 'active dbt' : ''}">📦 عيني (هدية)</button>
        <button type="button" data-gt="both" class="${giftType === 'both' ? 'active inc' : ''}">🎁 نقدي + عيني</button>
      </div>

      <div class="form-group">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <label class="form-label" style="margin:0">الشخص *</label>
          <button type="button" class="btn btn-soft btn-sm" id="nq-toggle-quick-member">+ فرد جديد</button>
        </div>
        <input type="search" class="input" id="nq-contact-search" placeholder="🔍 ابحث بسرعة في جهات الاتصال بالاسم أو العائلة..." style="margin-bottom:6px" />
        <select required class="select" id="nq-contact">
          ${buildContactOpts(contacts, defaultContactId)}
        </select>
      </div>

      <div id="nq-quick-member-box" class="hidden" style="padding:12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;margin-bottom:14px">
        <div style="font-weight:700;font-size:13px;margin-bottom:8px">إضافة فرد سريع</div>
        <div class="form-row">
          <div class="form-group" style="margin-bottom:8px">
            <input class="input" id="nq-qm-name" placeholder="مثلاً: علي حسن *" />
          </div>
          <div class="form-group" style="margin-bottom:8px">
            <select class="select" id="nq-qm-family">
              <option value="">— بدون عائلة —</option>
              ${families.map((f) => `<option value="${escapeHtml(f)}">🌳 ${escapeHtml(f)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-outline btn-sm" id="nq-qm-cancel">إلغاء</button>
          <button type="button" class="btn btn-primary btn-sm" id="nq-qm-save">حفظ واختيار</button>
        </div>
      </div>

      <div class="form-row ${giftType === 'in_kind' ? 'hidden' : ''}" id="nq-cash-row">
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" class="input" id="nq-amount" placeholder="0.00" value="${editTx?.amount && editTx.noqtGiftType !== 'in_kind' ? editTx.amount : ''}" ${giftType === 'in_kind' ? '' : 'required'} />
        </div>
        <div class="form-group">
          <label class="form-label">المحفظة</label>
          <select class="select" id="nq-wallet">
            ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}" ${defaultWalletId === w.id ? 'selected' : ''}>${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)} (${escapeHtml(w.currency)})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-group ${giftType === 'cash' ? 'hidden' : ''}" id="nq-gift-desc-group">
        <label class="form-label">وصف الهدية العينية *</label>
        <input class="input" id="nq-gift-desc" placeholder="مثلاً: طقم عشاء، ذهب، جهاز منزلي..." value="${escapeHtml(editTx?.noqtGiftDesc || '')}" ${giftType === 'cash' ? '' : 'required'} />
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المناسبة</label>
          <select class="select" id="nq-occasion">
            ${NOQT_OCCASIONS.map((o) => `<option value="${escapeHtml(o)}" ${defaultOccasion === o ? 'selected' : ''}>${escapeHtml(o)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">بواسطة / مع مين (اختياري)</label>
          <input class="input" id="nq-via" placeholder="اسم الوسيط إن وُجد" value="${escapeHtml(editTx?.noqtVia || '')}" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">التاريخ (اختياري للأرشيف القديم)</label>
          <input type="date" class="input" id="nq-date" value="${escapeHtml(defaultDate)}" />
        </div>
        <div class="form-group">
          <label class="form-label">الوقت (اختياري)</label>
          <input type="time" class="input" id="nq-time" value="${escapeHtml(defaultTime)}" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">ملاحظات (اختياري)</label>
        <input class="input" id="nq-note" placeholder="أي تفاصيل إضافية..." value="${escapeHtml(editTx?.note || '')}" />
      </div>

      <div id="nq-ex-wrap" class="form-group ${giftType === 'in_kind' ? 'hidden' : ''}" style="padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;margin-bottom:6px">
          <input type="checkbox" id="nq-ex-bal" ${editTx?.excludeFromBalance ? 'checked' : ''} />
          <span>🚫 عدم التأثير على رصيد المحفظة (أرشيف قديم)</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="nq-ex-stats" ${editTx?.excludeFromStats ? 'checked' : ''} />
          <span>📊 عدم التأثير على إحصائيات الشهر</span>
        </label>
      </div>

      <button type="submit" class="btn btn-primary btn-full">${editTx ? 'حفظ التعديلات' : 'حفظ المجاملة 🎁'}</button>
    </form>
  `;

  openModal(editTx ? 'تعديل سجل نقوط' : replyToTx ? 'رد المجاملة' : 'تسجيل نقوط / مجاملة', html, (body) => {
    let localContacts = [...contacts];
    const dirSeg = body.querySelector('#nq-dir-seg');
    const gTypeSeg = body.querySelector('#nq-gtype-seg');
    const cashRow = body.querySelector('#nq-cash-row');
    const amountInput = body.querySelector('#nq-amount');
    const giftGroup = body.querySelector('#nq-gift-desc-group');
    const giftInput = body.querySelector('#nq-gift-desc');
    const exWrap = body.querySelector('#nq-ex-wrap');
    const contactSel = body.querySelector('#nq-contact');
    const contactSearchInput = body.querySelector('#nq-contact-search');
    const qmBox = body.querySelector('#nq-quick-member-box');

    const refreshContactSelect = (preferredId) => {
      const qVal = (contactSearchInput?.value || '').trim().toLowerCase();
      const map = new Map(localContacts.map((c) => [c.id, c]));
      const filteredList = qVal
        ? localContacts.filter((c) => {
            const hay = `${c.name || ''} ${getContactLineage(c, map)} ${c.familyName || ''} ${c.relationDesc || ''} ${c.phone || ''}`.toLowerCase();
            return hay.includes(qVal);
          })
        : localContacts;
      const keepId =
        preferredId && filteredList.some((c) => c.id === preferredId)
          ? preferredId
          : filteredList[0]?.id || '';
      contactSel.innerHTML = filteredList.length
        ? buildContactOpts(filteredList, keepId)
        : `<option value="">-- لا توجد نتائج مطابقة --</option>`;
    };

    if (contactSearchInput) {
      contactSearchInput.addEventListener('input', () => {
        refreshContactSelect(contactSel.value);
      });
    }

    dirSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-d]');
      if (!btn) return;
      direction = btn.dataset.d;
      dirSeg.querySelectorAll('button').forEach((b) => (b.className = ''));
      btn.className = `active ${direction === 'for_us' ? 'inc' : 'exp'}`;
    });

    gTypeSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-gt]');
      if (!btn) return;
      giftType = btn.dataset.gt;
      gTypeSeg.querySelectorAll('button').forEach((b) => (b.className = ''));
      btn.className = `active ${giftType === 'cash' ? 'trf' : giftType === 'in_kind' ? 'dbt' : 'inc'}`;

      const isInKindOnly = giftType === 'in_kind';
      const isCashOnly = giftType === 'cash';
      cashRow.classList.toggle('hidden', isInKindOnly);
      exWrap.classList.toggle('hidden', isInKindOnly);
      giftGroup.classList.toggle('hidden', isCashOnly);
      amountInput.required = !isInKindOnly;
      giftInput.required = !isCashOnly;
    });

    body.querySelector('#nq-toggle-quick-member').addEventListener('click', () => {
      qmBox.classList.toggle('hidden');
      if (!qmBox.classList.contains('hidden')) body.querySelector('#nq-qm-name').focus();
    });
    body.querySelector('#nq-qm-cancel').addEventListener('click', () => qmBox.classList.add('hidden'));
    body.querySelector('#nq-qm-save').addEventListener('click', async () => {
      const name = body.querySelector('#nq-qm-name').value.trim();
      const familyName = body.querySelector('#nq-qm-family').value.trim();
      if (!name) {
        showToast('أدخل اسم الشخص');
        return;
      }
      const newContact = {
        id: uid('cnt'),
        name,
        phone: '',
        note: '',
        familyName,
        parentContactId: null,
        relationDesc: '',
        contactGroup: familyName ? 'عائلة' : '',
        isNoqtMember: true,
        createdAt: new Date().toISOString()
      };
      await db.put('contacts', newContact);
      localContacts.push(newContact);
      if (contactSearchInput) contactSearchInput.value = '';
      contactSel.innerHTML = buildContactOpts(localContacts, newContact.id);
      body.querySelector('#nq-qm-name').value = '';
      qmBox.classList.add('hidden');
      showToast('تمت إضافة الفرد ✓');
    });

    body.querySelector('#noqt-tx-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const contactId = contactSel.value;
      const contact = localContacts.find((c) => c.id === contactId);
      if (!contact) {
        showToast('اختر شخصاً أو أضف فرداً جديداً أولاً');
        return;
      }

      const isInKindOnly = giftType === 'in_kind';
      const amount = isInKindOnly ? 0 : Number(amountInput.value) || 0;
      if (!isInKindOnly && amount <= 0) {
        showToast('أدخل مبلغاً صحيحاً');
        return;
      }
      const noqtGiftDesc = giftType === 'cash' ? '' : giftInput.value.trim();
      if (giftType !== 'cash' && !noqtGiftDesc) {
        showToast('أدخل وصف الهدية العينية');
        return;
      }

      const date = body.querySelector('#nq-date').value || '';
      const time = date ? body.querySelector('#nq-time').value || '' : '';
      const excludeFromBalance = isInKindOnly ? true : body.querySelector('#nq-ex-bal').checked;
      const excludeFromStats = isInKindOnly ? true : body.querySelector('#nq-ex-stats').checked;

      const txItem = {
        id: editTx ? editTx.id : uid('tx'),
        type: direction === 'on_us' ? 'income' : 'expense',
        amount,
        date,
        time,
        walletId: isInKindOnly ? null : body.querySelector('#nq-wallet').value || null,
        toWalletId: null,
        categoryId: null,
        contactId: contact.id,
        personName: contact.name,
        note: body.querySelector('#nq-note').value.trim(),
        excludeFromBalance,
        excludeFromStats,
        isNoqt: true,
        noqtDirection: direction,
        noqtGiftType: giftType,
        noqtGiftDesc,
        noqtOccasion: body.querySelector('#nq-occasion').value,
        noqtVia: body.querySelector('#nq-via').value.trim(),
        receiptImage: editTx?.receiptImage || '',
        createdAt: editTx?.createdAt || new Date().toISOString()
      };

      await db.put('transactions', txItem);

      closeModal();
      showToast(editTx ? 'تم تحديث سجل النقوط ✓' : replyToTx ? 'تم تسجيل رد المجاملة بنجاح 🤝' : 'تم تسجيل النقوط بنجاح 🎁');
      await refresh();
      if (opts.onAfterSave) opts.onAfterSave(contact.id);
    });
  });
}

export function openMemberProfileModal(ctx, contactId) {
  const { state, refresh } = ctx;
  const contacts = state.contacts || [];
  const contactsById = new Map(contacts.map((c) => [c.id, c]));
  const member = contactsById.get(contactId);
  if (!member) return;

  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const lineage = getContactLineage(member, contactsById);
  const memberTxs = sortNoqtChronological(
    (state.transactions || []).filter((t) => t.isNoqt && t.contactId === member.id)
  );
  const mStats = computeNoqtStats(memberTxs);
  const children = contacts.filter((c) => c.parentContactId === member.id);

  const netText = !mStats.hasCashActivity
    ? '—'
    : mStats.netCash > 0
      ? `صافي: لنا ${formatMoney(mStats.netCash, currency, hide)}`
      : mStats.netCash < 0
        ? `صافي: علينا ${formatMoney(Math.abs(mStats.netCash), currency, hide)}`
        : 'متعادل 0';
  const netCls = mStats.netCash > 0 ? 'text-inc' : mStats.netCash < 0 ? 'text-exp' : '';

  const html = `
    <div class="stack" style="gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:12px;background:var(--bg-elev);border-radius:14px;border:1px solid var(--border)">
        <div style="min-width:0;flex:1">
          <div style="font-weight:800;font-size:17px">👤 ${escapeHtml(member.name)}</div>
          <div class="muted" style="font-size:12px;margin-top:2px;overflow-wrap:anywhere">🌳 ${escapeHtml(lineage)}</div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
            ${member.contactGroup ? `<span class="badge badge-info">${escapeHtml(member.contactGroup)}</span>` : ''}
            ${member.relationDesc ? `<span class="badge badge-ok">${escapeHtml(member.relationDesc)}</span>` : ''}
            ${member.phone ? `<span class="badge" style="background:var(--border);color:var(--text)">📞 ${escapeHtml(member.phone)}</span>` : ''}
          </div>
          ${member.note ? `<div class="muted" style="font-size:12px;margin-top:6px">📝 ${escapeHtml(member.note)}</div>` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" id="mp-edit">✏️ تعديل / نقل</button>
          <button type="button" class="btn btn-danger btn-sm" id="mp-del">🗑️</button>
        </div>
      </div>

      <div class="ledger-summary-box">
        <div>
          <small class="muted">إجمالي لنا</small>
          <strong class="text-inc">${formatMoney(mStats.forUsCash, currency, hide)}</strong>
        </div>
        <div>
          <small class="muted">إجمالي علينا</small>
          <strong class="text-exp">${formatMoney(mStats.onUsCash, currency, hide)}</strong>
        </div>
        <div>
          <small class="muted">الصافي النقدي</small>
          <strong class="${netCls}">${netText}</strong>
        </div>
      </div>

      ${
        mStats.totalInKindCount > 0
          ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;padding:10px 12px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
              <small class="muted" style="font-weight:700">الهدايا العينية:</small>
              ${renderInKindColoredBadges(mStats)}
            </div>`
          : ''
      }

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" id="mp-add-noqt">🎁 + تسجيل نقوط</button>
        ${member.familyName ? `<button type="button" class="btn btn-soft btn-sm" id="mp-add-child">+ إضافة ابن / فرع تحته</button>` : ''}
      </div>

      ${
        children.length > 0
          ? `<div style="padding:10px 12px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
              <div style="font-weight:700;font-size:12px;margin-bottom:6px" class="muted">الأبناء / الفروع المباشرة (${children.length})</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap">
                ${children.map((ch) => `<button type="button" class="btn btn-outline btn-sm" data-mp-open-child="${escapeHtml(ch.id)}">👤 ${escapeHtml(ch.name)}</button>`).join('')}
              </div>
            </div>`
          : ''
      }

      <div>
        <div style="font-weight:700;font-size:14px;margin-bottom:8px">🎁 سجل المجاملات (${memberTxs.length})</div>
        ${
          memberTxs.length === 0
            ? `<div class="empty-state" style="padding:18px">لا توجد مجاملات مسجلة لهذا الشخص بعد.</div>`
            : `<div class="tx-list">
                ${memberTxs
                  .map((tx) => {
                    const isOnUs = tx.noqtDirection === 'on_us';
                    const w = tx.walletId ? state.wallets.find((x) => x.id === tx.walletId) : null;
                    const valueHtml = formatNoqtValueHtml(tx, w?.currency || currency, hide);
                    return `
                      <div class="tx-item" style="padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;display:flex;flex-direction:column;gap:8px">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap">
                          <div style="min-width:0;flex:1">
                            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                              <span class="badge ${isOnUs ? 'badge-danger' : 'badge-ok'}">${isOnUs ? '🔴 علينا' : '🟢 لنا'}</span>
                              ${tx.noqtOccasion ? `<span class="badge badge-info">${escapeHtml(tx.noqtOccasion)}</span>` : ''}
                            </div>
                            <div class="muted" style="font-size:12px;margin-top:4px">
                              ${tx.date ? `📅 ${escapeHtml(tx.date)}${tx.time ? ` • 🕐 ${escapeHtml(tx.time)}` : ''}` : '📅 بدون تاريخ'}
                              ${tx.noqtVia ? ` • بواسطة: ${escapeHtml(tx.noqtVia)}` : ''}
                              ${tx.note ? ` • ${escapeHtml(tx.note)}` : ''}
                            </div>
                          </div>
                          <strong class="${isOnUs ? 'text-exp' : 'text-inc'}" style="font-size:14px">${valueHtml}</strong>
                        </div>
                        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                          <button type="button" class="btn btn-primary btn-sm" data-mp-reply="${escapeHtml(tx.id)}">🤝 رد المجاملة الآن</button>
                          <button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-mp-edit-tx="${escapeHtml(tx.id)}">✏️</button>
                          <button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-mp-del-tx="${escapeHtml(tx.id)}">🗑️</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;

  openModal(`ملف — ${member.name}`, html, (body) => {
    const reopen = () => openMemberProfileModal(ctx, member.id);

    body.querySelector('#mp-edit').addEventListener('click', () => {
      openNoqtMemberModal(ctx, { editMember: member, onSaved: reopen });
    });

    body.querySelector('#mp-del').addEventListener('click', () => {
      openSafeDeleteContactModal(ctx, member.id);
    });

    body.querySelector('#mp-add-noqt').addEventListener('click', () => {
      openNoqtModal(ctx, null, { contactId: member.id, onAfterSave: reopen });
    });

    const addChildBtn = body.querySelector('#mp-add-child');
    if (addChildBtn) {
      addChildBtn.addEventListener('click', () => {
        openNoqtMemberModal(ctx, {
          familyName: member.familyName,
          parentContactId: member.id,
          onSaved: reopen
        });
      });
    }

    body.querySelectorAll('[data-mp-open-child]').forEach((btn) => {
      btn.addEventListener('click', () => openMemberProfileModal(ctx, btn.dataset.mpOpenChild));
    });

    body.querySelectorAll('[data-mp-reply]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const orig = (ctx.state.transactions || []).find((t) => t.id === btn.dataset.mpReply);
        if (orig) openNoqtModal(ctx, null, { replyToTx: orig, onAfterSave: reopen });
      });
    });

    body.querySelectorAll('[data-mp-edit-tx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tx = (ctx.state.transactions || []).find((t) => t.id === btn.dataset.mpEditTx);
        if (tx) openNoqtModal(ctx, tx, { onAfterSave: reopen });
      });
    });

    body.querySelectorAll('[data-mp-del-tx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذا السجل؟')) return;
        await db.delete('transactions', btn.dataset.mpDelTx);
        showToast('تم حذف السجل');
        await refresh();
        reopen();
      });
    });
  });
}

/* ==================== SMART CSV IMPORTER ==================== */

function parseCsvText(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

function normalizeGiftType(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('+') || s.includes('كلا') || s === 'both' || (s.includes('نقد') && s.includes('عين'))) {
    return 'both';
  }
  if (s.includes('عين') || s.includes('هدي') || s === 'in_kind' || s === 'inkind') {
    return 'in_kind';
  }
  return 'cash';
}

function normalizeDirection(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s.includes('علين') || s.includes('وارد') || s === 'on_us' || s === 'income') {
    return 'on_us';
  }
  return 'for_us';
}

function normalizeDateInput(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
}

function buildNoqtDedupKey(contactId, rec) {
  return [
    contactId || '',
    rec.noqtDirection || 'for_us',
    rec.noqtGiftType || 'cash',
    Number(rec.amount) || 0,
    String(rec.noqtGiftDesc || '').trim().toLowerCase(),
    String(rec.noqtOccasion || '').trim().toLowerCase(),
    String(rec.date || '').trim(),
    String(rec.noqtVia || '').trim().toLowerCase(),
    String(rec.note || '').trim().toLowerCase()
  ].join('|');
}

export function openNoqtCsvImportModal(ctx) {
  const { state, refresh } = ctx;
  let preparedPlan = null;

  const html = `
    <div class="stack" style="gap:12px">
      <p class="muted" style="font-size:13px;margin:0">
        اختر ملف CSV بصيغة UTF-8 يحتوي على الأعمدة:
        <code>العائلة، الأب في الشجرة، الشخص، وصف القرابة، الدائرة، المناسبة، نوع النقوط، المبلغ، وصف الهدية، النوع، التاريخ، الوسيط، ملاحظات</code>.
      </p>

      <div class="form-group" style="margin-bottom:0">
        <input type="file" accept=".csv,text/csv" class="input" id="nq-csv-file" />
      </div>

      <div id="nq-csv-preview" class="hidden stack" style="gap:10px"></div>

      <div style="padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;margin-bottom:6px">
          <input type="checkbox" id="nq-csv-archive" checked />
          <span>تفعيل عدم التأثير على الرصيد والإحصائيات للسجلات المستوردة (أرشيف سابق)</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="nq-csv-dedup" checked />
          <span>تخطي السجلات المكررة المطابقة تماماً</span>
        </label>
      </div>

      <button type="button" class="btn btn-primary btn-full hidden" id="nq-csv-confirm">تأكيد الاستيراد وحفظ البيانات 📥</button>
    </div>
  `;

  openModal('استيراد النقوط وشجرة العائلات من CSV', html, (body) => {
    const fileInput = body.querySelector('#nq-csv-file');
    const previewEl = body.querySelector('#nq-csv-preview');
    const confirmBtn = body.querySelector('#nq-csv-confirm');

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const rows = parseCsvText(text);
        if (rows.length < 2) {
          showToast('الملف فارغ أو لا يحتوي على صفوف بيانات');
          return;
        }

        const headers = rows[0].map((h) => h.trim());
        const colIdx = (names) => headers.findIndex((h) => names.includes(h));

        const idx = {
          family: colIdx(['العائلة', 'العيلة', 'familyName']),
          parent: colIdx(['الأب في الشجرة', 'الأب', 'parent']),
          person: colIdx(['الشخص', 'الاسم', 'person']),
          rel: colIdx(['وصف القرابة', 'القرابة', 'relationDesc']),
          group: colIdx(['الدائرة', 'المجموعة', 'contactGroup']),
          occasion: colIdx(['المناسبة', 'occasion']),
          giftType: colIdx(['نوع النقوط', 'giftType']),
          amount: colIdx(['المبلغ', 'amount']),
          giftDesc: colIdx(['وصف الهدية', 'الهدية', 'giftDesc']),
          dir: colIdx(['النوع', 'الاتجاه', 'direction']),
          date: colIdx(['التاريخ', 'date']),
          via: colIdx(['الوسيط', 'بواسطة', 'via']),
          note: colIdx(['ملاحظات', 'ملاحظة', 'note'])
        };

        if (idx.person === -1) {
          showToast('عمود «الشخص» غير موجود في ملف CSV');
          return;
        }

        const getCell = (r, i) => (i >= 0 && i < r.length ? r[i].trim() : '');

        const existingFamilies = new Set(getAllNoqtFamilies(state).map((f) => f.toLowerCase()));
        const existingContacts = [...(state.contacts || [])];
        const existingTxKeys = new Set(
          (state.transactions || [])
            .filter((t) => t.isNoqt)
            .map((t) => buildNoqtDedupKey(t.contactId, t))
        );

        const parsedRows = [];
        const newFamiliesSet = new Set();
        const simulatedContacts = [...existingContacts];
        let newContactsCount = 0;
        let dupCount = 0;

        const findOrSimContact = (name, familyName, parentId) => {
          const nKey = name.trim().toLowerCase();
          const fKey = familyName.trim().toLowerCase();
          return simulatedContacts.find(
            (c) =>
              String(c.name || '').trim().toLowerCase() === nKey &&
              String(c.familyName || '').trim().toLowerCase() === fKey &&
              (parentId === undefined || (c.parentContactId || null) === (parentId || null))
          );
        };

        const seenImportKeys = new Set();

        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const r = rows[rIdx];
          const personName = getCell(r, idx.person);
          if (!personName) continue;

          const familyName = getCell(r, idx.family);
          const parentName = getCell(r, idx.parent);
          const relationDesc = getCell(r, idx.rel);
          const contactGroup = getCell(r, idx.group) || (familyName ? 'عائلة' : '');
          const occasion = getCell(r, idx.occasion) || 'أخرى';
          const giftType = normalizeGiftType(getCell(r, idx.giftType));
          const rawAmt = Number(String(getCell(r, idx.amount)).replace(/[^\d.-]/g, '')) || 0;
          const amount = giftType === 'in_kind' ? 0 : rawAmt;
          const giftDesc = getCell(r, idx.giftDesc);
          const direction = normalizeDirection(getCell(r, idx.dir));
          const date = normalizeDateInput(getCell(r, idx.date));
          const via = getCell(r, idx.via);
          const note = getCell(r, idx.note);

          if (familyName && !existingFamilies.has(familyName.toLowerCase())) {
            newFamiliesSet.add(familyName);
          }

          let parentId = null;
          if (parentName && familyName) {
            let pContact = findOrSimContact(parentName, familyName, undefined);
            if (!pContact) {
              pContact = {
                id: `sim_p_${rIdx}`,
                name: parentName,
                familyName,
                parentContactId: null
              };
              simulatedContacts.push(pContact);
              newContactsCount++;
            }
            parentId = pContact.id;
          }

          let cObj = findOrSimContact(personName, familyName, parentId);
          if (!cObj) {
            cObj = {
              id: `sim_c_${rIdx}`,
              name: personName,
              familyName,
              parentContactId: parentId
            };
            simulatedContacts.push(cObj);
            newContactsCount++;
          }

          const rec = {
            familyName,
            parentName,
            personName,
            relationDesc,
            contactGroup,
            noqtOccasion: occasion,
            noqtGiftType: giftType,
            amount,
            noqtGiftDesc: giftDesc,
            noqtDirection: direction,
            date,
            noqtVia: via,
            note
          };

          const dedupKey = buildNoqtDedupKey(cObj.id, rec);
          const isDup = existingTxKeys.has(dedupKey) || seenImportKeys.has(dedupKey);
          if (isDup) dupCount++;
          seenImportKeys.add(dedupKey);
          parsedRows.push({ rec, isDup });
        }

        preparedPlan = { parsedRows, newFamiliesCount: newFamiliesSet.size, newContactsCount, dupCount };

        const sampleHtml = parsedRows
          .slice(0, 5)
          .map(
            ({ rec }) => `
            <div style="font-size:12px;padding:6px 8px;border-bottom:1px solid var(--border)">
              <strong>${escapeHtml(rec.personName)}</strong>
              ${rec.familyName ? ` (${escapeHtml(rec.familyName)})` : ''} —
              ${rec.noqtDirection === 'on_us' ? '🔴 علينا' : '🟢 لنا'} •
              ${rec.noqtGiftType === 'in_kind' ? `📦 ${escapeHtml(rec.noqtGiftDesc || 'هدية')}` : escapeHtml(String(rec.amount))} •
              ${escapeHtml(rec.noqtOccasion)}
            </div>`
          )
          .join('');

        previewEl.innerHTML = `
          <div class="ledger-summary-box">
            <div><small class="muted">عائلات جديدة</small><strong>${newFamiliesSet.size}</strong></div>
            <div><small class="muted">أشخاص جدد</small><strong>${newContactsCount}</strong></div>
            <div><small class="muted">سجلات نقوط</small><strong>${parsedRows.length} (${dupCount} مكرر)</strong></div>
          </div>
          <div style="background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;overflow:hidden">
            <div style="padding:6px 8px;font-size:12px;font-weight:700" class="muted">معاينة أول ${Math.min(5, parsedRows.length)} سجلات:</div>
            ${sampleHtml}
          </div>
        `;
        previewEl.classList.remove('hidden');
        confirmBtn.classList.remove('hidden');
      } catch (err) {
        showToast(err.message || 'تعذر قراءة ملف CSV');
      }
    });

    confirmBtn.addEventListener('click', async () => {
      if (!preparedPlan) return;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'جاري الاستيراد...';

      const archiveMode = body.querySelector('#nq-csv-archive').checked;
      const skipDups = body.querySelector('#nq-csv-dedup').checked;

      const familiesList = Array.isArray(state.settings.noqtFamilies)
        ? [...state.settings.noqtFamilies]
        : [];
      const famLower = new Set(getAllNoqtFamilies(state).map((f) => f.toLowerCase()));

      const workingContacts = [...(state.contacts || [])];
      const contactsToSave = [];

      const findContact = (name, familyName, parentId) => {
        const nKey = name.trim().toLowerCase();
        const fKey = familyName.trim().toLowerCase();
        return workingContacts.find(
          (c) =>
            String(c.name || '').trim().toLowerCase() === nKey &&
            String(c.familyName || '').trim().toLowerCase() === fKey &&
            (parentId === undefined || (c.parentContactId || null) === (parentId || null))
        );
      };

      const existingTxKeys = new Set(
        (state.transactions || [])
          .filter((t) => t.isNoqt)
          .map((t) => buildNoqtDedupKey(t.contactId, t))
      );

      const txsToSave = [];
      let skippedCount = 0;

      for (const { rec } of preparedPlan.parsedRows) {
        if (rec.familyName && !famLower.has(rec.familyName.toLowerCase())) {
          familiesList.push(rec.familyName);
          famLower.add(rec.familyName.toLowerCase());
        }

        let parentId = null;
        if (rec.parentName && rec.familyName) {
          let parentObj = findContact(rec.parentName, rec.familyName, undefined);
          if (!parentObj) {
            parentObj = {
              id: uid('cnt'),
              name: rec.parentName,
              phone: '',
              note: '',
              familyName: rec.familyName,
              parentContactId: null,
              relationDesc: '',
              contactGroup: 'عائلة',
              isNoqtMember: true,
              createdAt: new Date().toISOString()
            };
            workingContacts.push(parentObj);
            contactsToSave.push(parentObj);
          }
          parentId = parentObj.id;
        }

        let contactObj = findContact(rec.personName, rec.familyName, parentId);
        if (!contactObj) {
          contactObj = {
            id: uid('cnt'),
            name: rec.personName,
            phone: '',
            note: '',
            familyName: rec.familyName,
            parentContactId: parentId,
            relationDesc: rec.relationDesc,
            contactGroup: rec.contactGroup,
            isNoqtMember: true,
            createdAt: new Date().toISOString()
          };
          workingContacts.push(contactObj);
          contactsToSave.push(contactObj);
        } else {
          let changed = false;
          if (!contactObj.relationDesc && rec.relationDesc) {
            contactObj.relationDesc = rec.relationDesc;
            changed = true;
          }
          if (!contactObj.contactGroup && rec.contactGroup) {
            contactObj.contactGroup = rec.contactGroup;
            changed = true;
          }
          if (changed && !contactsToSave.includes(contactObj)) {
            contactsToSave.push(contactObj);
          }
        }

        const key = buildNoqtDedupKey(contactObj.id, rec);
        if (skipDups && existingTxKeys.has(key)) {
          skippedCount++;
          continue;
        }
        existingTxKeys.add(key);

        const isInKindOnly = rec.noqtGiftType === 'in_kind';
        txsToSave.push({
          id: uid('tx'),
          type: rec.noqtDirection === 'on_us' ? 'income' : 'expense',
          amount: isInKindOnly ? 0 : rec.amount,
          date: rec.date || '',
          time: '',
          walletId: isInKindOnly || archiveMode ? null : getDefaultWalletId(state) || null,
          toWalletId: null,
          categoryId: null,
          contactId: contactObj.id,
          personName: contactObj.name,
          note: rec.note || '',
          excludeFromBalance: isInKindOnly || archiveMode,
          excludeFromStats: isInKindOnly || archiveMode,
          isNoqt: true,
          noqtDirection: rec.noqtDirection,
          noqtGiftType: rec.noqtGiftType,
          noqtGiftDesc: rec.noqtGiftDesc || '',
          noqtOccasion: rec.noqtOccasion || 'أخرى',
          noqtVia: rec.noqtVia || '',
          receiptImage: '',
          createdAt: new Date().toISOString()
        });
      }

      state.settings.noqtFamilies = familiesList;
      await db.put('settings', state.settings);
      if (contactsToSave.length > 0) await db.putMany('contacts', contactsToSave);
      if (txsToSave.length > 0) await db.putMany('transactions', txsToSave);

      closeModal();
      showToast(`تم استيراد ${txsToSave.length} سجل${skippedCount ? ` (وتخطي ${skippedCount} مكرر)` : ''} 📥`);
      await refresh();
    });
  });
}

/* ==================== NOQT EVENT BINDING ==================== */

export function bindNoqtEvents(root, ctx, renderCurrentTab) {
  root.querySelectorAll('[data-noqt-view]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.noqtView = el.dataset.noqtView;
      renderCurrentTab();
    });
  });

  const searchInput = root.querySelector('#noqt-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ctx.noqtFilters.search = e.target.value;
      renderCurrentTab();
      const el = document.getElementById('noqt-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  const fFam = root.querySelector('#noqt-filter-family');
  if (fFam) fFam.addEventListener('change', (e) => { ctx.noqtFilters.family = e.target.value; renderCurrentTab(); });
  const fDir = root.querySelector('#noqt-filter-dir');
  if (fDir) fDir.addEventListener('change', (e) => { ctx.noqtFilters.direction = e.target.value; renderCurrentTab(); });
  const fGtype = root.querySelector('#noqt-filter-gtype');
  if (fGtype) fGtype.addEventListener('change', (e) => { ctx.noqtFilters.giftType = e.target.value; renderCurrentTab(); });
  const fOcc = root.querySelector('#noqt-filter-occ');
  if (fOcc) fOcc.addEventListener('change', (e) => { ctx.noqtFilters.occasion = e.target.value; renderCurrentTab(); });

  root.querySelectorAll('[data-noqt-toggle-all]').forEach((el) => {
    el.addEventListener('click', () => {
      if (!(ctx.noqtExpandedFamilies instanceof Set)) {
        ctx.noqtExpandedFamilies = new Set();
      }
      if (el.dataset.noqtToggleAll === 'expand') {
        for (const f of getAllNoqtFamilies(ctx.state)) {
          ctx.noqtExpandedFamilies.add(f);
        }
      } else {
        ctx.noqtExpandedFamilies.clear();
      }
      renderCurrentTab();
    });
  });

  root.querySelectorAll('[data-toggle-family]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      if (!(ctx.noqtExpandedFamilies instanceof Set)) {
        ctx.noqtExpandedFamilies = new Set();
      }
      const fam = el.dataset.toggleFamily;
      if (ctx.noqtExpandedFamilies.has(fam)) ctx.noqtExpandedFamilies.delete(fam);
      else ctx.noqtExpandedFamilies.add(fam);
      renderCurrentTab();
    });
  });

  root.querySelectorAll('[data-noqt-del-family]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const fam = el.dataset.noqtDelFamily;
      if (!fam) return;
      const members = (ctx.state.contacts || []).filter(
        (c) => (c.familyName || '').trim() === fam
      );

      const confirmMsg =
        members.length === 0
          ? `هل تريد حذف «${fam}»؟`
          : `تحتوي «${fam}» على ${members.length} فرد.\nسيتم حذف العائلة ونقل جميع أفرادها إلى قسم «👤 أفراد بدون عائلة» دون حذف أي شخص أو أي سجل نقوط.\nهل تريد المتابعة؟`;

      if (!confirm(confirmMsg)) return;

      // Remove family name from settings.noqtFamilies
      ctx.state.settings.noqtFamilies = (ctx.state.settings.noqtFamilies || []).filter(
        (f) => String(f || '').trim() !== fam
      );
      await db.put('settings', ctx.state.settings);

      // Move all family members safely to unattached section without losing any data
      if (members.length > 0) {
        const moved = members.map((m) => ({
          ...m,
          familyName: '',
          parentContactId: null,
          isNoqtMember: true
        }));
        await db.putMany('contacts', moved);
      }

      if (ctx.noqtExpandedFamilies instanceof Set) {
        ctx.noqtExpandedFamilies.delete(fam);
      }
      if (ctx.noqtFilters.family === fam) ctx.noqtFilters.family = 'all';
      showToast(
        members.length > 0
          ? `تم حذف «${fam}» ونقل ${members.length} فرد إلى «أفراد بدون عائلة»`
          : `تم حذف «${fam}»`
      );
      await ctx.refresh();
    });
  });

  root.querySelectorAll('[data-noqt-action]').forEach((el) => {
    el.addEventListener('click', () => {
      const act = el.dataset.noqtAction;
      if (act === 'add-family') openAddFamilyModal(ctx);
      else if (act === 'add-noqt') openNoqtModal(ctx);
      else if (act === 'import-csv') openNoqtCsvImportModal(ctx);
    });
  });

  root.querySelectorAll('[data-noqt-add-root-member]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openNoqtMemberModal(ctx, { familyName: el.dataset.noqtAddRootMember || '' });
    });
  });

  root.querySelectorAll('[data-noqt-add-child]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const parent = (ctx.state.contacts || []).find((c) => c.id === el.dataset.noqtAddChild);
      if (!parent) return;
      openNoqtMemberModal(ctx, {
        familyName: parent.familyName || '',
        parentContactId: parent.id
      });
    });
  });

  root.querySelectorAll('[data-noqt-add-for]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openNoqtModal(ctx, null, { contactId: el.dataset.noqtAddFor });
    });
  });

  root.querySelectorAll('[data-noqt-profile]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openMemberProfileModal(ctx, el.dataset.noqtProfile);
    });
  });

  root.querySelectorAll('[data-noqt-reply]').forEach((el) => {
    el.addEventListener('click', () => {
      const orig = (ctx.state.transactions || []).find((t) => t.id === el.dataset.noqtReply);
      if (orig) openNoqtModal(ctx, null, { replyToTx: orig });
    });
  });

  root.querySelectorAll('[data-noqt-edit]').forEach((el) => {
    el.addEventListener('click', () => {
      const tx = (ctx.state.transactions || []).find((t) => t.id === el.dataset.noqtEdit);
      if (tx) openNoqtModal(ctx, tx);
    });
  });

  root.querySelectorAll('[data-noqt-del]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذا السجل؟')) return;
      await db.delete('transactions', el.dataset.noqtDel);
      showToast('تم حذف السجل');
      await ctx.refresh();
    });
  });
}

/* ==================== UNIFIED CONTACTS DIRECTORY ==================== */

function computeContactDebtSummary(contactId, state) {
  const debts = (state.debts || []).filter((d) => d.contactId === contactId);
  let owedToMeNet = 0;
  let iOweNet = 0;

  for (const d of debts) {
    const total = Number(d.totalAmount) || 0;
    const paid = Number(d.paidAmount) || 0;
    const rem = Math.max(0, total - paid);

    if (d.debtDirection === 'repay_in') {
      owedToMeNet -= total;
      continue;
    }
    if (d.debtDirection === 'repay_out') {
      iOweNet -= total;
      continue;
    }
    if (d.type === 'owed_to_me') owedToMeNet += rem;
    else iOweNet += rem;
  }

  return {
    count: debts.length,
    net: owedToMeNet - iOweNet,
    owedToMeRemaining: Math.max(0, owedToMeNet),
    iOweRemaining: Math.max(0, iOweNet)
  };
}

export function renderContactsTab(ctx) {
  const { state } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const filter = ctx.contactsFilter || 'all';
  const q = (ctx.contactsSearch || '').trim().toLowerCase();

  const contacts = [...(state.contacts || [])].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'ar')
  );
  const contactsById = new Map(contacts.map((c) => [c.id, c]));

  const noqtByContact = new Map();
  for (const tx of state.transactions || []) {
    if (!tx.isNoqt || !tx.contactId) continue;
    if (!noqtByContact.has(tx.contactId)) noqtByContact.set(tx.contactId, []);
    noqtByContact.get(tx.contactId).push(tx);
  }

  const enriched = contacts.map((contact) => {
    const debtStats = computeContactDebtSummary(contact.id, state);
    const noqtTxs = noqtByContact.get(contact.id) || [];
    const noqtStats = computeNoqtStats(noqtTxs);
    const lineage = getContactLineage(contact, contactsById);
    return {
      contact,
      lineage,
      debtStats,
      noqtStats
    };
  });

  const countAll = enriched.length;
  const countNoqt = enriched.filter((x) => x.noqtStats.totalCount > 0).length;
  const countDebts = enriched.filter((x) => x.debtStats.count > 0).length;
  const countBoth = enriched.filter(
    (x) => x.noqtStats.totalCount > 0 && x.debtStats.count > 0
  ).length;
  const countEmpty = enriched.filter(
    (x) => x.noqtStats.totalCount === 0 && x.debtStats.count === 0
  ).length;

  const filtered = enriched.filter(({ contact, lineage, debtStats, noqtStats }) => {
    if (filter === 'noqt' && noqtStats.totalCount === 0) return false;
    if (filter === 'debts' && debtStats.count === 0) return false;
    if (filter === 'both' && !(noqtStats.totalCount > 0 && debtStats.count > 0)) return false;
    if (filter === 'empty' && (noqtStats.totalCount > 0 || debtStats.count > 0)) return false;

    if (q) {
      const hay = [
        contact.name || '',
        lineage,
        contact.familyName || '',
        contact.relationDesc || '',
        contact.contactGroup || '',
        contact.note || '',
        contact.phone || ''
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return `
    <div class="stack">
      ${renderDebtsSubTabs('contacts')}

      <div class="card">
        <div class="card-header">
          <div style="min-width:0;flex:1">
            <h3 class="card-title">👥 دليل جهات الاتصال الموحد (${countAll})</h3>
            <small class="muted">إدارة مركزية شاملة للأشخاص عبر الديون والنقوط — تعديل، دمج المكررات، وحذف آمن</small>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" class="btn btn-primary btn-sm" data-contacts-action="add">+ إضافة جهة اتصال</button>
          </div>
        </div>

        <div class="filter-bar" style="margin-bottom:12px">
          <input type="search" id="contacts-dir-search" class="input" placeholder="🔍 ابحث بالاسم، العائلة، النسب، القرابة، الهاتف، أو الملاحظات..." value="${escapeHtml(ctx.contactsSearch || '')}" />
        </div>

        <div class="tabs-row">
          <button type="button" class="tab-pill ${filter === 'all' ? 'active' : ''}" data-contacts-filter="all">الكل (${countAll})</button>
          <button type="button" class="tab-pill ${filter === 'noqt' ? 'active' : ''}" data-contacts-filter="noqt">لهم نقوط (${countNoqt})</button>
          <button type="button" class="tab-pill ${filter === 'debts' ? 'active' : ''}" data-contacts-filter="debts">لهم ديون (${countDebts})</button>
          <button type="button" class="tab-pill ${filter === 'both' ? 'active' : ''}" data-contacts-filter="both">مشتركين في الاثنين (${countBoth})</button>
          <button type="button" class="tab-pill ${filter === 'empty' ? 'active' : ''}" data-contacts-filter="empty">بدون معاملات (${countEmpty})</button>
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-state">لا توجد جهات اتصال مطابقة للبحث أو الفلتر الحالي.</div>`
            : `<div class="grid-2">
                ${filtered
                  .map(({ contact, lineage, debtStats, noqtStats }) => {
                    const hasFamilyOrParent = Boolean(contact.familyName || contact.parentContactId);
                    const debtBadgeHtml =
                      debtStats.count === 0
                        ? `<span class="muted" style="font-size:12px">لا توجد ديون</span>`
                        : debtStats.net > 0
                          ? `<span class="badge badge-ok">لك عنده ${formatMoney(debtStats.net, currency, hide)}</span>`
                          : debtStats.net < 0
                            ? `<span class="badge badge-danger">عليك له ${formatMoney(Math.abs(debtStats.net), currency, hide)}</span>`
                            : `<span class="badge badge-info">الحساب خالص</span>`;

                    const noqtBadgesHtml =
                      noqtStats.totalCount === 0
                        ? `<span class="muted" style="font-size:12px">لا توجد مجاملات</span>`
                        : `${renderCashTripleBadges(noqtStats, currency, hide)}${renderInKindColoredBadges(noqtStats)}`;

                    return `
                      <div class="card contact-dir-card">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-bottom:8px">
                          <div style="min-width:0;flex:1">
                            <button type="button" class="tree-member-name" data-contact-dir-profile="${escapeHtml(contact.id)}" style="font-size:16px">
                              👤 ${escapeHtml(contact.name)}
                            </button>
                            ${
                              hasFamilyOrParent
                                ? `<div class="muted" style="font-size:12px;margin-top:2px;overflow-wrap:anywhere">🌳 ${escapeHtml(lineage)}</div>`
                                : ''
                            }
                            <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:6px">
                              ${contact.contactGroup ? `<span class="badge badge-info">${escapeHtml(contact.contactGroup)}</span>` : ''}
                              ${contact.relationDesc ? `<span class="badge badge-ok">${escapeHtml(contact.relationDesc)}</span>` : ''}
                              ${contact.phone ? `<span class="badge" style="background:var(--border);color:var(--text)">📞 ${escapeHtml(contact.phone)}</span>` : ''}
                            </div>
                            ${contact.note ? `<div class="muted" style="font-size:12px;margin-top:5px;overflow-wrap:anywhere">📝 ${escapeHtml(contact.note)}</div>` : ''}
                          </div>
                        </div>

                        <div class="contact-dir-summaries">
                          <div class="contact-dir-summary-box">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
                              <small class="muted" style="font-weight:700">🤝 الديون</small>
                              <span class="badge" style="background:var(--border);color:var(--text-muted)">${debtStats.count}</span>
                            </div>
                            <div style="display:flex;gap:5px;flex-wrap:wrap">${debtBadgeHtml}</div>
                          </div>

                          <div class="contact-dir-summary-box">
                            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px">
                              <small class="muted" style="font-weight:700">🎁 النقوط</small>
                              <span class="badge" style="background:var(--border);color:var(--text-muted)">${noqtStats.totalCount}</span>
                            </div>
                            <div style="display:flex;gap:5px;flex-wrap:wrap">${noqtBadgesHtml}</div>
                          </div>
                        </div>

                        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px">
                          <button type="button" class="btn btn-soft btn-sm" data-contact-dir-edit="${escapeHtml(contact.id)}">✏️ تعديل</button>
                          <button type="button" class="btn btn-outline btn-sm" data-contact-dir-merge="${escapeHtml(contact.id)}">🔗 دمج</button>
                          <button type="button" class="btn btn-danger btn-sm" data-contact-dir-del="${escapeHtml(contact.id)}">🗑️ حذف</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;
}

export function openMergeContactModal(ctx, sourceContactId) {
  const { state, refresh } = ctx;
  const contacts = state.contacts || [];
  const contactsById = new Map(contacts.map((c) => [c.id, c]));
  const source = contactsById.get(sourceContactId);
  if (!source) return;

  const candidates = contacts
    .filter((c) => c.id !== source.id)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));

  if (candidates.length === 0) {
    showToast('لا توجد جهة اتصال أخرى للدمج معها');
    return;
  }

  const linkedDebts = (state.debts || []).filter((d) => d.contactId === source.id);
  const linkedTxs = (state.transactions || []).filter((t) => t.contactId === source.id);
  const linkedNoqtCount = linkedTxs.filter((t) => t.isNoqt).length;
  const linkedChildren = contacts.filter((c) => c.parentContactId === source.id);

  const buildTargetOpts = (list, selectedId) => {
    if (!list.length) return `<option value="">-- لا توجد نتائج مطابقة --</option>`;
    return list
      .map((c) => {
        const lineage = getContactLineage(c, contactsById);
        const phonePart = c.phone ? ` (${c.phone})` : '';
        return `<option value="${escapeHtml(c.id)}" ${selectedId === c.id ? 'selected' : ''}>👤 ${escapeHtml(lineage)}${escapeHtml(phonePart)}</option>`;
      })
      .join('');
  };

  const html = `
    <form id="merge-contact-form" class="stack" style="gap:12px">
      <div style="padding:12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <div style="font-weight:800;font-size:14px;margin-bottom:4px">جهة الاتصال المكررة (سيتم نقل بياناتها ثم حذفها):</div>
        <div style="font-size:15px;font-weight:700">👤 ${escapeHtml(getContactLineage(source, contactsById))}</div>
        <div class="muted" style="font-size:12px;margin-top:6px">
          سيتم نقل: <strong>${linkedDebts.length}</strong> دين • <strong>${linkedNoqtCount}</strong> سجل نقوط • <strong>${linkedTxs.length}</strong> معاملة إجمالاً • <strong>${linkedChildren.length}</strong> فرع/ابن في الشجرة.
        </div>
      </div>

      <div class="form-group" style="margin-bottom:0">
        <label class="form-label">اختر جهة الاتصال الأساسية التي سيتم الدمج إليها *</label>
        <input type="search" class="input" id="merge-target-search" placeholder="🔍 ابحث بالاسم أو العائلة أو الهاتف..." style="margin-bottom:6px" />
        <select required class="select" id="merge-target-select">
          ${buildTargetOpts(candidates, candidates[0]?.id || '')}
        </select>
      </div>

      <div style="padding:10px 12px;background:var(--accent-soft);border:1px solid var(--border);border-radius:12px;font-size:12px">
        سيتم الحفاظ على البيانات غير الموجودة في الشخص الأساسي (مثل الهاتف أو العائلة أو القرابة أو الملاحظات)، ومنع أي حلقات دائرية في شجرة العائلات تلقائياً.
      </div>

      <button type="submit" class="btn btn-primary btn-full">🔗 تأكيد الدمج ونقل جميع السجلات</button>
    </form>
  `;

  openModal(`دمج — ${source.name}`, html, (body) => {
    const searchEl = body.querySelector('#merge-target-search');
    const selectEl = body.querySelector('#merge-target-select');

    searchEl.addEventListener('input', () => {
      const q = searchEl.value.trim().toLowerCase();
      const filtered = q
        ? candidates.filter((c) => {
            const hay = `${c.name || ''} ${getContactLineage(c, contactsById)} ${c.familyName || ''} ${c.phone || ''} ${c.relationDesc || ''}`.toLowerCase();
            return hay.includes(q);
          })
        : candidates;
      const keep = filtered.some((c) => c.id === selectEl.value)
        ? selectEl.value
        : filtered[0]?.id || '';
      selectEl.innerHTML = buildTargetOpts(filtered, keep);
    });

    body.querySelector('#merge-contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetId = selectEl.value;
      const target = contactsById.get(targetId);
      if (!target || target.id === source.id) {
        showToast('اختر جهة اتصال أساسية صالحة');
        return;
      }

      // 1. Move all debts from source to target
      const updatedDebts = linkedDebts.map((d) => ({
        ...d,
        contactId: target.id,
        personName: target.name,
        phone: target.phone || source.phone || d.phone || ''
      }));
      if (updatedDebts.length > 0) await db.putMany('debts', updatedDebts);

      // 2. Move all transactions (Noqt & debt-linked) from source to target
      const updatedTxs = linkedTxs.map((t) => ({
        ...t,
        contactId: target.id,
        personName: target.name
      }));
      if (updatedTxs.length > 0) await db.putMany('transactions', updatedTxs);

      // 3. Merge missing metadata onto target & prevent cycles / self-links in tree
      const sourceDescendants = getDescendantIds(source.id, contacts);
      let nextTargetParentId = target.parentContactId || null;
      if (nextTargetParentId === source.id || sourceDescendants.has(target.id)) {
        nextTargetParentId =
          source.parentContactId && source.parentContactId !== target.id
            ? source.parentContactId
            : null;
      }
      if (nextTargetParentId === target.id) nextTargetParentId = null;

      const mergedNote =
        target.note && source.note && target.note.trim() !== source.note.trim()
          ? `${target.note.trim()} | ${source.note.trim()}`
          : target.note || source.note || '';

      const mergedFamily = (target.familyName || source.familyName || '').trim();
      const updatedTarget = {
        ...target,
        phone: target.phone || source.phone || '',
        familyName: mergedFamily,
        parentContactId: mergedFamily ? nextTargetParentId : null,
        relationDesc: target.relationDesc || source.relationDesc || '',
        contactGroup: target.contactGroup || source.contactGroup || '',
        note: mergedNote,
        isNoqtMember: Boolean(
          target.isNoqtMember || source.isNoqtMember || mergedFamily || nextTargetParentId
        )
      };

      const contactsToSave = [updatedTarget];

      // 4. Reparent all children of source to target (excluding target itself to prevent self-loop)
      for (const ch of linkedChildren) {
        if (ch.id === target.id) continue;
        contactsToSave.push({
          ...ch,
          parentContactId: target.id,
          familyName: mergedFamily || ch.familyName || ''
        });
      }

      await db.putMany('contacts', contactsToSave);

      // 5. Delete duplicate source contact
      await db.delete('contacts', source.id);

      closeModal();
      showToast(`تم دمج «${source.name}» داخل «${target.name}» بنجاح 🔗`);
      await refresh();
    });
  });
}

export function openSafeDeleteContactModal(ctx, contactId) {
  const { state, refresh } = ctx;
  const contacts = state.contacts || [];
  const contact = contacts.find((c) => c.id === contactId);
  if (!contact) return;

  const linkedDebts = (state.debts || []).filter((d) => d.contactId === contact.id);
  const linkedTxs = (state.transactions || []).filter((t) => t.contactId === contact.id);
  const linkedNoqt = linkedTxs.filter((t) => t.isNoqt);
  const children = contacts.filter((c) => c.parentContactId === contact.id);

  const hasLinkedRecords = linkedDebts.length > 0 || linkedNoqt.length > 0;
  const otherContactsCount = contacts.filter((c) => c.id !== contact.id).length;

  const performDelete = async () => {
    // 1. Unlink children cleanly (parentContactId = null)
    if (children.length > 0) {
      const unlinkedChildren = children.map((ch) => ({
        ...ch,
        parentContactId: null
      }));
      await db.putMany('contacts', unlinkedChildren);
    }

    // 2. Preserve personName cleanly on old debts & transactions so no record shows undefined
    if (linkedDebts.length > 0) {
      const detachedDebts = linkedDebts.map((d) => ({
        ...d,
        contactId: '',
        personName: d.personName || contact.name
      }));
      await db.putMany('debts', detachedDebts);
    }

    if (linkedTxs.length > 0) {
      const detachedTxs = linkedTxs.map((t) => ({
        ...t,
        contactId: '',
        personName: t.personName || contact.name
      }));
      await db.putMany('transactions', detachedTxs);
    }

    // 3. Delete contact
    await db.delete('contacts', contact.id);
    closeModal();
    showToast(`تم حذف «${contact.name}» بأمان`);
    await refresh();
  };

  const html = hasLinkedRecords
    ? `
      <div class="stack" style="gap:12px">
        <div style="padding:12px;border-radius:12px;background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.35)">
          <div style="font-weight:800;font-size:14px;margin-bottom:6px;color:var(--danger)">⚠️ تنبيه: جهة الاتصال مرتبطة بسجلات قائمة</div>
          <div style="font-size:13px;line-height:1.7">
            الشخص <strong>«${escapeHtml(contact.name)}»</strong> مرتبط حالياً بـ:
            <ul style="margin:6px 0 0;padding-right:18px">
              ${linkedDebts.length > 0 ? `<li><strong>${linkedDebts.length}</strong> معاملة في الديون والسلف</li>` : ''}
              ${linkedNoqt.length > 0 ? `<li><strong>${linkedNoqt.length}</strong> سجل في النقوط والمجاملات</li>` : ''}
              ${children.length > 0 ? `<li><strong>${children.length}</strong> فرد/ابن مرتبط تحته في الشجرة (سيتم فك ربطهم ليصبحوا مستقلين)</li>` : ''}
            </ul>
          </div>
        </div>

        <div style="padding:10px 12px;border-radius:12px;background:var(--bg-elev);border:1px solid var(--border);font-size:13px;line-height:1.6">
          💡 <strong>التوصية:</strong> إذا كان هذا الاسم مكرراً، يُنصح بـ <strong>«دمجه مع جهة اتصال أخرى»</strong> للحفاظ على جميع الديون والنقوط مجمّعة تحت شخص واحد.
          أما عند الحذف الصريح فستبقى المعاملات القديمة محفوظة باسم الشخص دون أن تُمسح أو تظهر كـ <code>undefined</code>.
        </div>

        <div style="display:flex;flex-direction:column;gap:8px">
          ${
            otherContactsCount > 0
              ? `<button type="button" class="btn btn-primary btn-full" id="sd-merge-btn">🔗 دمجه مع جهة اتصال أخرى (مُوصى به)</button>`
              : ''
          }
          <button type="button" class="btn btn-danger btn-full" id="sd-confirm-del">🗑️ تأكيد الحذف الصريح لجهة الاتصال</button>
          <button type="button" class="btn btn-outline btn-full" id="sd-cancel">إلغاء</button>
        </div>
      </div>
    `
    : `
      <div class="stack" style="gap:12px">
        <div style="padding:12px;border-radius:12px;background:var(--bg-elev);border:1px solid var(--border);font-size:14px;line-height:1.6">
          هل تريد حذف جهة الاتصال <strong>«${escapeHtml(contact.name)}»</strong>؟
          <div class="muted" style="font-size:12px;margin-top:4px">
            لا توجد أي ديون أو سجلات نقوط مرتبطة بها${children.length > 0 ? `، وسيتم فك ربط ${children.length} فرع/ابن في الشجرة بأمان` : ''}.
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
          <button type="button" class="btn btn-outline" id="sd-cancel">إلغاء</button>
          <button type="button" class="btn btn-danger" id="sd-confirm-del">🗑️ تأكيد الحذف</button>
        </div>
      </div>
    `;

  openModal(`حذف — ${contact.name}`, html, (body) => {
    const mergeBtn = body.querySelector('#sd-merge-btn');
    if (mergeBtn) {
      mergeBtn.addEventListener('click', () => {
        openMergeContactModal(ctx, contact.id);
      });
    }
    body.querySelector('#sd-confirm-del').addEventListener('click', performDelete);
    body.querySelector('#sd-cancel').addEventListener('click', closeModal);
  });
}

export function bindContactsEvents(root, ctx, renderCurrentTab) {
  const searchInput = root.querySelector('#contacts-dir-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ctx.contactsSearch = e.target.value;
      renderCurrentTab();
      const el = document.getElementById('contacts-dir-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }

  root.querySelectorAll('[data-contacts-filter]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.contactsFilter = el.dataset.contactsFilter;
      renderCurrentTab();
    });
  });

  root.querySelectorAll('[data-contacts-action="add"]').forEach((el) => {
    el.addEventListener('click', () => {
      openNoqtMemberModal(ctx, { fromDirectory: true });
    });
  });

  root.querySelectorAll('[data-contact-dir-profile]').forEach((el) => {
    el.addEventListener('click', () => {
      openMemberProfileModal(ctx, el.dataset.contactDirProfile);
    });
  });

  root.querySelectorAll('[data-contact-dir-edit]').forEach((el) => {
    el.addEventListener('click', () => {
      const contact = (ctx.state.contacts || []).find((c) => c.id === el.dataset.contactDirEdit);
      if (contact) openNoqtMemberModal(ctx, { editMember: contact, fromDirectory: true });
    });
  });

  root.querySelectorAll('[data-contact-dir-merge]').forEach((el) => {
    el.addEventListener('click', () => {
      openMergeContactModal(ctx, el.dataset.contactDirMerge);
    });
  });

  root.querySelectorAll('[data-contact-dir-del]').forEach((el) => {
    el.addEventListener('click', () => {
      openSafeDeleteContactModal(ctx, el.dataset.contactDirDel);
    });
  });
}
