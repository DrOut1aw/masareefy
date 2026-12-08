import {
  ACCENT_THEMES,
  CURRENCIES,
  FONT_OPTIONS,
  WALLET_TYPES,
  currentTimeHHMM,
  formatMoney,
  getCurrencySymbol,
  getDefaultWalletId,
  todayISO,
  uid
} from './defaults.js';
import {
  db,
  deleteDebtWithLink,
  deleteTransactionWithLink,
  hashPin,
  importFullBackup,
  resetAllData,
  seedDemoData
} from './db.js';
import {
  computeBudgetStatuses,
  computeMonthStats,
  computeSmartAnalytics,
  computeWalletBalances,
  getMonthLabel,
  renderDonutChartSVG,
  renderMonthlyBarChartSVG
} from './analytics.js';
import {
  compressReceiptImage,
  downloadJSONBackup,
  downloadReceiptImage,
  exportTransactionsCSV,
  printMonthlyReport
} from './export.js';
import {
  getCloudStatus,
  getSavedFirebaseConfig,
  registerWithEmail,
  resetCloudPassword,
  saveFirebaseConfig,
  signInWithEmail,
  signInWithGoogle
} from './cloudSync.js';

export function escapeHtml(str = '') {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function showToast(message) {
  const container = document.getElementById('toast-container');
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

export function openModal(title, html, onMount) {
  document.getElementById('modal-title').textContent = title;
  const body = document.getElementById('modal-body');
  body.innerHTML = html;
  document.getElementById('modal-root').classList.remove('hidden');
  if (onMount) onMount(body);
}

export function closeModal() {
  document.getElementById('modal-root').classList.add('hidden');
  document.getElementById('modal-body').innerHTML = '';
}

export function openLightbox(src, dateStr = '') {
  const lb = document.getElementById('lightbox');
  const img = document.getElementById('lightbox-img');
  img.src = src;
  lb.dataset.receiptDate = dateStr || '';
  lb.classList.remove('hidden');
}

export function applyVisualSettings(settings) {
  document.documentElement.setAttribute('data-theme', settings.theme || 'dark');
  const accent = ACCENT_THEMES.find((a) => a.id === settings.accentColor) || ACCENT_THEMES[0];
  document.documentElement.style.setProperty('--accent', accent.primary);
  document.documentElement.style.setProperty('--accent-dark', accent.dark);
  document.documentElement.style.setProperty('--accent-soft', accent.soft);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute('content', accent.primary);

  const font = settings.fontFamily || 'Cairo';
  const fontStack =
    font === 'system'
      ? `system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif`
      : `'${font}', 'Cairo', 'Tajawal', Tahoma, sans-serif`;
  document.documentElement.style.setProperty('--font-family', fontStack);

  const themeBtn = document.getElementById('toggle-theme-btn');
  if (themeBtn) themeBtn.textContent = settings.theme === 'light' ? '🌙' : '☀️';
  const hideBtn = document.getElementById('toggle-hide-btn');
  if (hideBtn) hideBtn.textContent = settings.hideBalances ? '🙈' : '👁️';
}

/* ==================== RENDERERS ==================== */

const DEBT_DIR_META = {
  lend: { label: 'أقرضت / أعطيت', short: 'لي عنده', walletOut: true },
  borrow: { label: 'استلفت / أخذت', short: 'عليّ له', walletOut: false },
  repay_in: { label: 'استلمت سداد دين', short: 'سداد منه', walletOut: false },
  repay_out: { label: 'سددت دين', short: 'سداد له', walletOut: true }
};

export const SUB_CYCLE_LABELS = {
  weekly: 'أسبوعي',
  monthly: 'شهري',
  quarterly: 'ربع سنوي',
  yearly: 'سنوي'
};

export function advanceSubscriptionDate(isoDate, cycle = 'monthly') {
  const base = isoDate && /^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? isoDate : todayISO();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (cycle === 'weekly') dt.setDate(dt.getDate() + 7);
  else if (cycle === 'quarterly') dt.setMonth(dt.getMonth() + 3);
  else if (cycle === 'yearly') dt.setFullYear(dt.getFullYear() + 1);
  else dt.setMonth(dt.getMonth() + 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function computeSubscriptionStatus(sub, state) {
  const linkedTxs = (state.transactions || [])
    .filter((t) => t.subscriptionId === sub.id)
    .sort((a, b) => {
      const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
      if (dCmp !== 0) return dCmp;
      const tCmp = String(b.time || '').localeCompare(String(a.time || ''));
      if (tCmp !== 0) return tCmp;
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });
  const lastPaidDate = linkedTxs[0]?.date || '';
  const totalPaid = linkedTxs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

  const todayStr = todayISO();
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const todayDt = new Date(ty, tm - 1, td);

  let daysUntil = null;
  if (sub.nextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(sub.nextDueDate)) {
    const [dy, dm, dd] = sub.nextDueDate.split('-').map(Number);
    const dueDt = new Date(dy, dm - 1, dd);
    daysUntil = Math.round((dueDt - todayDt) / 86400000);
  }

  const reminderDays = Number.isFinite(Number(sub.reminderDays)) ? Number(sub.reminderDays) : 3;
  let status = 'upcoming';
  let badgeText = 'نشط';
  let badgeCls = 'badge-ok';
  let tone = 'info';
  let isAlert = false;

  if (sub.active === false) {
    status = 'paused';
    badgeText = 'متوقف';
    badgeCls = 'badge-warn';
  } else if (daysUntil !== null) {
    if (daysUntil < 0) {
      status = 'overdue';
      badgeText = `متأخر ${Math.abs(daysUntil)} يوم`;
      badgeCls = 'badge-danger';
      tone = 'danger';
      isAlert = true;
    } else if (daysUntil === 0) {
      status = 'due_today';
      badgeText = 'مستحق اليوم';
      badgeCls = 'badge-warn';
      tone = 'warn';
      isAlert = true;
    } else if (daysUntil <= reminderDays) {
      status = 'due_soon';
      badgeText = `متبقي ${daysUntil} يوم`;
      badgeCls = 'badge-warn';
      tone = 'warn';
      isAlert = true;
    } else {
      status = 'upcoming';
      badgeText = `بعد ${daysUntil} يوم`;
      badgeCls = 'badge-ok';
    }
  }

  return {
    linkedTxs,
    lastPaidDate,
    totalPaid,
    daysUntil,
    status,
    badgeText,
    badgeCls,
    tone,
    isAlert
  };
}

function renderTxRow(tx, state, currency) {
  const hide = !!state.settings.hideBalances;
  const cat = state.categories.find((c) => c.id === tx.categoryId);
  const w = state.wallets.find((x) => x.id === tx.walletId);
  const toW = state.wallets.find((x) => x.id === tx.toWalletId);
  const txCurr = w?.currency || currency;

  const isInc = tx.type === 'income';
  const isTrf = tx.type === 'transfer';
  const isDebt = tx.type === 'debt';
  const isNoqt = Boolean(tx.isNoqt);
  const debtMeta = isDebt ? DEBT_DIR_META[tx.debtDirection] || DEBT_DIR_META.lend : null;
  const contact =
    isDebt || isNoqt ? (state.contacts || []).find((c) => c.id === tx.contactId) : null;
  const contactName = contact?.name || tx.personName || 'جهة اتصال';
  const linkedSub = tx.subscriptionId
    ? (state.settings?.subscriptions || []).find((s) => s.id === tx.subscriptionId)
    : null;

  const icon = isNoqt
    ? '🎁'
    : isDebt
      ? '🤝'
      : isTrf
        ? '⇄'
        : linkedSub
          ? linkedSub.icon || '🔄'
          : cat?.icon || '📦';
  const bg = isNoqt
    ? tx.noqtDirection === 'on_us'
      ? 'rgba(244, 63, 94, 0.16)'
      : 'rgba(16, 185, 129, 0.16)'
    : isDebt
      ? 'rgba(245, 158, 11, 0.16)'
      : isTrf
        ? 'rgba(56, 189, 248, 0.16)'
        : `${cat?.color || '#64748b'}26`;
  const title = isNoqt
    ? contactName
    : isDebt
      ? `🤝 دين: ${contactName}`
      : isTrf
        ? `تحويل: ${w?.name || 'محفظة'} ← ${toW?.name || 'محفظة'}`
        : cat?.name || 'معاملة';
  const sign = isDebt ? (debtMeta.walletOut ? '-' : '+') : isInc ? '+' : isTrf ? '' : '-';
  const amtClass = isNoqt
    ? tx.noqtDirection === 'on_us'
      ? 'text-exp'
      : 'text-inc'
    : isDebt
      ? debtMeta.walletOut
        ? 'text-exp'
        : 'text-inc'
      : isInc
        ? 'text-inc'
        : isTrf
          ? 'text-trf'
          : 'text-exp';

  const gType = tx.noqtGiftType || 'cash';
  const noqtGiftBadge = isNoqt
    ? `<span class="badge ${tx.noqtDirection === 'on_us' ? 'badge-danger' : 'badge-ok'}">📦 ${escapeHtml(tx.noqtGiftDesc || 'هدية')}</span>`
    : '';
  const amountHtml = isNoqt
    ? gType === 'in_kind'
      ? noqtGiftBadge
      : gType === 'both'
        ? `<span style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap"><span>💵 ${formatMoney(tx.amount, txCurr, hide)}</span>${noqtGiftBadge}</span>`
        : `${sign}${formatMoney(tx.amount, txCurr, hide)}`
    : `${sign}${formatMoney(tx.amount, txCurr, hide)}`;

  return `
    <div class="tx-row">
      <div class="tx-main">
        <div class="tx-cat-icon" style="background:${bg}">${escapeHtml(icon)}</div>
        <div class="tx-info">
          <div class="tx-title">
            ${isNoqt ? `<span class="badge ${tx.noqtDirection === 'on_us' ? 'badge-danger' : 'badge-ok'}" style="margin-left:6px">${tx.noqtDirection === 'on_us' ? '🎁 نقوط علينا' : '🎁 نقوط لنا'}</span>` : ''}
            ${isNoqt && tx.noqtOccasion ? `<span class="badge badge-info" style="margin-left:6px">${escapeHtml(tx.noqtOccasion)}</span>` : ''}
            ${isDebt ? `<span class="badge badge-warn" style="margin-left:6px">${escapeHtml(debtMeta.label)}</span>` : ''}
            ${tx.subscriptionId ? `<span class="badge badge-info" style="margin-left:6px">🔄 اشتراك: ${escapeHtml(linkedSub ? linkedSub.name : 'اشتراك')}</span>` : ''}
            ${escapeHtml(title)} ${tx.note ? `<span class="muted" style="font-weight:500">— ${escapeHtml(tx.note)}</span>` : ''}
          </div>
          <div class="tx-meta">
            ${tx.date ? `<span>${escapeHtml(tx.date)}${tx.time ? ` • 🕐 ${escapeHtml(tx.time)}` : ''}</span>` : `<span class="badge badge-warn">بدون تاريخ</span>`}
            ${w ? `<span>• ${escapeHtml(w.icon)} ${escapeHtml(w.name)}</span>` : isDebt || tx.excludeFromBalance ? `<span>• 📁 بدون محفظة / أرشيف</span>` : ''}
            ${!isDebt && !isNoqt && tx.personName ? `<span>• 👤 ${escapeHtml(tx.personName)}</span>` : ''}
            ${isNoqt && tx.noqtVia ? `<span>• بواسطة: ${escapeHtml(tx.noqtVia)}</span>` : ''}
            ${tx.excludeFromBalance ? `<span class="badge badge-warn">🚫 لا يؤثر على الرصيد</span>` : ''}
            ${tx.excludeFromStats ? `<span class="badge badge-info">📊 مستبعد من الإحصائيات</span>` : ''}
            ${tx.receiptImage ? `<button class="receipt-pill" data-view-receipt="${escapeHtml(tx.id)}">📎 فاتورة</button>` : ''}
          </div>
        </div>
      </div>
      <div class="tx-right">
        <div class="tx-amount ${amtClass}">${amountHtml}</div>
        <button class="icon-btn" style="width:30px;height:30px;font-size:13px" data-edit-tx="${escapeHtml(tx.id)}" title="تعديل">✏️</button>
        <button class="icon-btn" style="width:30px;height:30px;font-size:13px" data-del-tx="${escapeHtml(tx.id)}" title="حذف">🗑️</button>
      </div>
    </div>
  `;
}

export function renderDashboard(ctx) {
  const { state, selectedMonth } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const balances = computeWalletBalances(state);
  const analytics = computeSmartAnalytics(state, selectedMonth);

  // Sum balances by currency (excluding wallets marked excludeFromTotal)
  const includedWallets = state.wallets.filter((w) => !w.excludeFromTotal);
  const byCurrency = new Map();
  for (const w of includedWallets) {
    const b = balances.get(w.id) || 0;
    byCurrency.set(w.currency, (byCurrency.get(w.currency) || 0) + b);
  }
  const primaryTotal = byCurrency.get(currency) ?? 0;
  const otherCurrenciesHtml = Array.from(byCurrency.entries())
    .filter(([c]) => c !== currency)
    .map(([c, val]) => `<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">${formatMoney(val, c, hide)}</span>`)
    .join(' ');
  const walletCountLabel =
    includedWallets.length === state.wallets.length
      ? `${state.wallets.length} محافظ`
      : `${includedWallets.length} من ${state.wallets.length} محافظ`;

  const recentTx = state.transactions.slice(0, 6);
  const activeGoals = state.goals.slice(0, 3);
  const customCards = (state.settings.customBalanceCards || []).filter((c) => c.enabled !== false);
  const subs = state.settings.subscriptions || [];
  const subAlerts = subs
    .map((sub) => ({ sub, info: computeSubscriptionStatus(sub, state) }))
    .filter((x) => x.info.isAlert)
    .sort((a, b) => (a.info.daysUntil ?? 999) - (b.info.daysUntil ?? 999));

  const customCardsHtml =
    customCards.length > 0
      ? `<section class="custom-cards-grid">
          ${customCards
            .map((card) => {
              const selectedWallets = state.wallets.filter((w) => (card.walletIds || []).includes(w.id));
              const cardByCurr = new Map();
              for (const w of selectedWallets) {
                const b = balances.get(w.id) || 0;
                cardByCurr.set(w.currency, (cardByCurr.get(w.currency) || 0) + b);
              }
              const cardPrimary = cardByCurr.has(currency)
                ? cardByCurr.get(currency)
                : selectedWallets.length > 0
                  ? cardByCurr.get(selectedWallets[0].currency) || 0
                  : 0;
              const cardPrimaryCurr = cardByCurr.has(currency)
                ? currency
                : selectedWallets[0]?.currency || currency;
              const extraCurrs = Array.from(cardByCurr.entries())
                .filter(([c]) => c !== cardPrimaryCurr)
                .map(([c, v]) => `<span class="badge badge-info">${formatMoney(v, c, hide)}</span>`)
                .join(' ');
              const walletNames = selectedWallets.map((w) => w.name).join('، ');
              const cardStats = computeMonthStats(state, selectedMonth, {
                walletIds: card.walletIds || []
              });
              return `
                <div class="card custom-balance-card">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                    <div style="font-weight:800;font-size:15px;display:flex;align-items:center;gap:6px;min-width:0">
                      <span>${escapeHtml(card.icon || '📊')}</span>
                      <span style="overflow-wrap:anywhere">${escapeHtml(card.title)}</span>
                    </div>
                    <span class="badge badge-ok">${selectedWallets.length} محافظ</span>
                  </div>
                  <div class="stat-value" style="margin:4px 0 6px">${formatMoney(cardPrimary, cardPrimaryCurr, hide)}</div>
                  ${extraCurrs ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${extraCurrs}</div>` : ''}
                  <div class="muted" style="font-size:12px;overflow-wrap:anywhere">${selectedWallets.length ? escapeHtml(walletNames) : 'لم يتم اختيار محافظ'}</div>
                  ${card.note ? `<div class="muted" style="font-size:12px;margin-top:4px;overflow-wrap:anywhere">📝 ${escapeHtml(card.note)}</div>` : ''}
                  <div class="custom-card-stats">
                    <div>
                      <small class="muted">دخل الشهر</small>
                      <strong class="text-inc">${formatMoney(cardStats.income, cardPrimaryCurr, hide)}</strong>
                    </div>
                    <div>
                      <small class="muted">مصاريف الشهر</small>
                      <strong class="text-exp">${formatMoney(cardStats.expense, cardPrimaryCurr, hide)}</strong>
                    </div>
                    <div>
                      <small class="muted">الصافي</small>
                      <strong>${formatMoney(cardStats.net, cardPrimaryCurr, hide)}</strong>
                    </div>
                    <div>
                      <small class="muted">الادخار</small>
                      <strong>${cardStats.savingsRate}%</strong>
                    </div>
                  </div>
                </div>`;
            })
            .join('')}
        </section>`
      : '';

  return `
    <div class="stack">
      <section class="hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-label">إجمالي الرصيد (${walletCountLabel})</div>
            <div class="hero-balance">${formatMoney(primaryTotal, currency, hide)}</div>
            ${otherCurrenciesHtml ? `<div style="margin-bottom:12px;display:flex;gap:6px;flex-wrap:wrap">${otherCurrenciesHtml}</div>` : ''}
          </div>
        </div>
        <div class="hero-actions">
          <button class="hero-btn" data-open-tx="expense">➖ مصروف جديد</button>
          <button class="hero-btn" data-open-tx="income">➕ دخل جديد</button>
          <button class="hero-btn" data-open-tx="transfer">⇄ تحويل بين المحافظ</button>
          <button class="hero-btn" data-nav="subscriptions">🔄 الاشتراكات والمتكررة${subAlerts.length ? ` (${subAlerts.length})` : ''}</button>
          <button class="hero-btn" data-nav="reports">📊 التحليل الذكي</button>
        </div>
      </section>

      ${customCardsHtml}

      <section class="grid-4">
        <div class="stat-card">
          <div class="stat-icon inc">⬇️</div>
          <div>
            <div class="stat-label">دخل الشهر</div>
            <div class="stat-value text-inc">${formatMoney(analytics.curr.income, currency, hide)}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon exp">⬆️</div>
          <div>
            <div class="stat-label">مصاريف الشهر</div>
            <div class="stat-value text-exp">${formatMoney(analytics.curr.expense, currency, hide)}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon net">⚖️</div>
          <div>
            <div class="stat-label">صافي الشهر</div>
            <div class="stat-value">${formatMoney(analytics.curr.net, currency, hide)}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon sav">🎯</div>
          <div>
            <div class="stat-label">معدل الادخار</div>
            <div class="stat-value">${analytics.curr.savingsRate}%</div>
          </div>
        </div>
      </section>

      <section class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🧠 تنبيهات وتحليل ذكي</h3>
            <button class="btn btn-soft btn-sm" data-nav="reports">التفاصيل</button>
          </div>
          <div class="insight-list">
            ${subAlerts
              .map(
                ({ sub, info }) => `
                <div class="insight-item ${info.tone} sub-alert-item">
                  <div class="insight-ic">${escapeHtml(sub.icon || '🔄')}</div>
                  <div style="flex:1;min-width:0">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;margin-bottom:4px">
                      <div class="insight-title" style="margin:0">اشتراك: ${escapeHtml(sub.name)}</div>
                      <span class="badge ${info.badgeCls}">${escapeHtml(info.badgeText)}</span>
                    </div>
                    <div class="insight-text" style="margin-bottom:8px">
                      المبلغ: <strong>${formatMoney(sub.amount, sub.currency || currency, hide)}</strong> • الاستحقاق: ${escapeHtml(sub.nextDueDate || '-')}
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button type="button" class="btn btn-primary btn-sm" data-pay-sub="${escapeHtml(sub.id)}">💵 دفع الآن</button>
                      <button type="button" class="btn btn-outline btn-sm" data-open-sub="${escapeHtml(sub.id)}">التفاصيل</button>
                    </div>
                  </div>
                </div>`
              )
              .join('')}
            ${analytics.insights
              .slice(0, 3)
              .map(
                (ins) => `
                <div class="insight-item ${ins.tone}">
                  <div class="insight-ic">${escapeHtml(ins.icon)}</div>
                  <div>
                    <div class="insight-title">${escapeHtml(ins.title)}</div>
                    <div class="insight-text">${escapeHtml(ins.text)}</div>
                  </div>
                </div>`
              )
              .join('')}
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🎯 حالة الميزانيات (${getMonthLabel(selectedMonth)})</h3>
            <button class="btn btn-soft btn-sm" data-nav="budgets">إدارة</button>
          </div>
          ${
            analytics.budgets.length === 0
              ? `<div class="empty-state">لم تحدد ميزانيات لهذا الشهر بعد.<br/><button class="btn btn-primary btn-sm" style="margin-top:10px" data-action="add-budget">+ إضافة ميزانية</button></div>`
              : analytics.budgets
                  .slice(0, 4)
                  .map(
                    (b) => `
                    <div style="margin-bottom:12px">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px;font-weight:700">
                        <span>${escapeHtml(b.category.icon)} ${escapeHtml(b.category.name)}</span>
                        <span>${formatMoney(b.spent, currency, hide)} / ${formatMoney(b.limitAmount, currency, hide)} (${b.pct}%)</span>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill ${b.status === 'exceeded' ? 'danger' : b.status === 'warning' ? 'warn' : ''}" style="width:${Math.min(100, b.pct)}%"></div>
                      </div>
                    </div>`
                  )
                  .join('')
          }
        </div>
      </section>

      <section class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🧾 أحدث المعاملات</h3>
            <button class="btn btn-soft btn-sm" data-nav="transactions">عرض الكل</button>
          </div>
          ${
            recentTx.length === 0
              ? `<div class="empty-state">لا توجد معاملات بعد. اضغط على «مصروف جديد» أو «دخل جديد» للبدء.</div>`
              : `<div class="tx-list">${recentTx.map((t) => renderTxRow(t, state, currency)).join('')}</div>`
          }
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🚀 أهداف الادخار</h3>
            <button class="btn btn-soft btn-sm" data-nav="budgets">عرض الكل</button>
          </div>
          ${
            activeGoals.length === 0
              ? `<div class="empty-state">أضف هدف ادخار (سفر، طوارئ، شراء جهاز) لمتابعة تقدمك.<br/><button class="btn btn-primary btn-sm" style="margin-top:10px" data-action="add-goal">+ هدف جديد</button></div>`
              : activeGoals
                  .map((g) => {
                    const pct = Math.min(100, Math.round(((g.currentAmount || 0) / (g.targetAmount || 1)) * 100));
                    return `
                      <div style="margin-bottom:14px">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:14px;font-weight:700">
                          <span>${escapeHtml(g.icon || '🎯')} ${escapeHtml(g.name)}</span>
                          <span>${pct}%</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${pct}%;background:${g.color || 'var(--accent)'}"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:12px" class="muted">
                          <span>المدخر: ${formatMoney(g.currentAmount, g.currency || currency, hide)}</span>
                          <span>الهدف: ${formatMoney(g.targetAmount, g.currency || currency, hide)}</span>
                        </div>
                      </div>`;
                  })
                  .join('')
          }
        </div>
      </section>
    </div>
  `;
}

export function getFilteredTransactions(ctx) {
  const { state, filters } = ctx;
  const walletIds = Array.isArray(filters.walletIds) ? filters.walletIds : [];
  const hasDateRange = Boolean(filters.dateFrom || filters.dateTo);

  return state.transactions.filter((t) => {
    if (filters.type !== 'all' && t.type !== filters.type) return false;
    if (walletIds.length > 0) {
      const matchFrom = walletIds.includes(t.walletId);
      const matchTo = t.toWalletId && walletIds.includes(t.toWalletId);
      if (!matchFrom && !matchTo) return false;
    }
    if (filters.categoryId !== 'all' && t.categoryId !== filters.categoryId) return false;

    if (hasDateRange) {
      const d = t.date || '';
      if (filters.dateFrom && d < filters.dateFrom) return false;
      if (filters.dateTo && d > filters.dateTo) return false;
    } else if (filters.monthOnly && !(t.date || '').startsWith(ctx.selectedMonth)) {
      return false;
    }

    if (filters.search) {
      const q = filters.search.toLowerCase();
      const cat = state.categories.find((c) => c.id === t.categoryId);
      const contact = t.contactId ? (state.contacts || []).find((c) => c.id === t.contactId) : null;
      const sub = t.subscriptionId
        ? (state.settings?.subscriptions || []).find((s) => s.id === t.subscriptionId)
        : null;
      const hay = `${t.note || ''} ${t.personName || ''} ${contact?.name || ''} ${contact?.familyName || ''} ${cat?.name || ''} ${sub?.name || ''} ${t.noqtOccasion || ''} ${t.noqtGiftDesc || ''} ${t.noqtVia || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function renderTransactions(ctx) {
  const { state, filters } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const selectedWalletIds = Array.isArray(filters.walletIds) ? filters.walletIds : [];
  const hasDateRange = Boolean(filters.dateFrom || filters.dateTo);
  const filtered = getFilteredTransactions(ctx);

  // Group by date
  const groups = new Map();
  for (const t of filtered) {
    const key = t.date || 'بدون تاريخ';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  let listHtml = '';
  for (const [dateKey, items] of groups.entries()) {
    listHtml += `<div class="tx-group-date">📅 ${escapeHtml(dateKey)}</div><div class="tx-list">${items
      .map((t) => renderTxRow(t, state, currency))
      .join('')}</div>`;
  }

  return `
    <div class="stack">
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">🧾 سجل المعاملات (${filtered.length})</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-outline btn-sm" data-action="export-csv">📥 تصدير Excel</button>
            <button class="btn btn-primary btn-sm" data-open-tx="expense">+ معاملة جديدة</button>
          </div>
        </div>

        <div class="filter-bar">
          <input id="tx-search" class="input" style="flex:2;min-width:180px" placeholder="🔍 ابحث بالملاحظة، التصنيف، أو اسم الشخص..." value="${escapeHtml(filters.search)}" />
          <select id="tx-filter-type" class="select" style="flex:1;min-width:130px">
            <option value="all" ${filters.type === 'all' ? 'selected' : ''}>كل الأنواع</option>
            <option value="expense" ${filters.type === 'expense' ? 'selected' : ''}>مصاريف</option>
            <option value="income" ${filters.type === 'income' ? 'selected' : ''}>دخل</option>
            <option value="transfer" ${filters.type === 'transfer' ? 'selected' : ''}>تحويلات</option>
            <option value="debt" ${filters.type === 'debt' ? 'selected' : ''}>ديون وسلف</option>
          </select>
          <select id="tx-filter-cat" class="select" style="flex:1;min-width:140px">
            <option value="all">كل التصنيفات</option>
            ${state.categories
              .map((c) => `<option value="${escapeHtml(c.id)}" ${filters.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
              .join('')}
          </select>
        </div>

        <div class="wallet-filter-bar">
          <span class="muted" style="font-size:12px;font-weight:700">المحافظ:</span>
          <button type="button" class="tab-pill ${selectedWalletIds.length === 0 ? 'active' : ''}" data-filter-wallet-clear>الكل</button>
          ${state.wallets
            .map((w) => {
              const isSel = selectedWalletIds.includes(w.id);
              return `<button type="button" class="tab-pill ${isSel ? 'active' : ''}" data-filter-wallet-chip="${escapeHtml(w.id)}">${isSel ? '✓ ' : ''}${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)}</button>`;
            })
            .join('')}
          ${selectedWalletIds.length > 0 ? `<button type="button" class="btn btn-outline btn-sm" style="padding:4px 10px;font-size:12px" data-filter-wallet-clear>مسح (${selectedWalletIds.length})</button>` : ''}
        </div>

        <div class="date-filter-bar">
          <label class="date-filter-field">
            <span class="muted">من تاريخ:</span>
            <input type="date" id="tx-date-from" class="input" value="${escapeHtml(filters.dateFrom || '')}" />
          </label>
          <label class="date-filter-field">
            <span class="muted">إلى تاريخ:</span>
            <input type="date" id="tx-date-to" class="input" value="${escapeHtml(filters.dateTo || '')}" />
          </label>
          ${
            hasDateRange
              ? `<button type="button" class="btn btn-outline btn-sm" id="tx-clear-dates">✕ مسح المدة</button>`
              : `<label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
                  <input type="checkbox" id="tx-filter-month" ${filters.monthOnly ? 'checked' : ''} />
                  <span>الشهر المحدد فقط</span>
                </label>`
          }
        </div>

        ${listHtml || `<div class="empty-state">لا توجد معاملات مطابقة للبحث.</div>`}
      </div>
    </div>
  `;
}

export function renderWallets(ctx) {
  const { state } = ctx;
  const hide = !!state.settings.hideBalances;
  const balances = computeWalletBalances(state);

  return `
    <div class="stack">
      <div class="card-header" style="margin-bottom:0">
        <h3 class="card-title">👛 محافظك وحساباتك (${state.wallets.length})</h3>
        <div style="display:flex;gap:8px">
          <button class="btn btn-soft btn-sm" data-open-tx="transfer">⇄ تحويل أموال</button>
          <button class="btn btn-primary btn-sm" data-action="add-wallet">+ محفظة جديدة</button>
        </div>
      </div>

      <div class="grid-3">
        ${state.wallets
          .map((w) => {
            const bal = balances.get(w.id) || 0;
            const typeName = WALLET_TYPES.find((t) => t.id === w.type)?.name || w.type;
            return `
              <div class="wallet-card" style="background:linear-gradient(135deg, ${w.color || '#10b981'}, #0f172a)">
                <div class="wallet-card-top">
                  <div>
                    <div style="font-size:13px;opacity:0.85">${typeName}</div>
                    <div style="font-size:18px;font-weight:800">${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)}</div>
                  </div>
                  <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px">
                    <span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">${escapeHtml(w.currency)}</span>
                    ${w.excludeFromTotal ? `<span class="badge" style="background:rgba(15,23,42,0.55);color:#fde68a">🙈 مستبعدة من الإجمالي</span>` : ''}
                  </div>
                </div>
                <div class="wallet-bal">${formatMoney(bal, w.currency, hide)}</div>
                <div class="wallet-actions" style="flex-wrap:wrap">
                  <button class="wallet-btn" data-toggle-wallet-total="${escapeHtml(w.id)}" title="${w.excludeFromTotal ? 'إظهار رصيدها في إجمالي الرئيسية' : 'إخفاء رصيدها من إجمالي الرئيسية'}">${w.excludeFromTotal ? '👁️ ضمّ للإجمالي' : '🙈 إخفاء من الإجمالي'}</button>
                  <button class="wallet-btn" data-edit-wallet="${escapeHtml(w.id)}">✏️ تعديل</button>
                  <button class="wallet-btn" data-del-wallet="${escapeHtml(w.id)}">🗑️ حذف</button>
                </div>
              </div>`;
          })
          .join('')}
      </div>
    </div>
  `;
}

export function renderBudgets(ctx) {
  const { state, selectedMonth } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const budgets = computeBudgetStatuses(state, selectedMonth);

  const totalLimit = budgets.reduce((s, b) => s + Number(b.limitAmount || 0), 0);
  const totalSpent = budgets.reduce((s, b) => s + Number(b.spent || 0), 0);
  const totalPct = totalLimit > 0 ? Math.round((totalSpent / totalLimit) * 100) : 0;

  return `
    <div class="stack">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🎯 الميزانيات الذكية — ${getMonthLabel(selectedMonth)}</h3>
            <small class="muted">حدد سقف إنفاق لكل تصنيف واحصل على تنبيه فوري عند الاقتراب منه</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-budget">+ إضافة ميزانية</button>
        </div>

        ${
          budgets.length > 0
            ? `
            <div style="background:var(--bg-elev);padding:14px;border-radius:14px;border:1px solid var(--border);margin-bottom:16px">
              <div style="display:flex;justify-content:space-between;font-weight:700;font-size:14px">
                <span>إجمالي الميزانيات المحددة</span>
                <span>${formatMoney(totalSpent, currency, hide)} / ${formatMoney(totalLimit, currency, hide)} (${totalPct}%)</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill ${totalPct >= 100 ? 'danger' : totalPct >= 80 ? 'warn' : ''}" style="width:${Math.min(100, totalPct)}%"></div>
              </div>
            </div>`
            : ''
        }

        ${
          budgets.length === 0
            ? `<div class="empty-state">لا توجد ميزانيات مسجلة لشهر ${getMonthLabel(selectedMonth)}.</div>`
            : `<div class="grid-2">
                ${budgets
                  .map(
                    (b) => `
                    <div class="card" style="background:var(--bg-elev);box-shadow:none">
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                        <div style="font-weight:800;font-size:15px">${escapeHtml(b.category.icon)} ${escapeHtml(b.category.name)}</div>
                        <span class="badge ${b.status === 'exceeded' ? 'badge-danger' : b.status === 'warning' ? 'badge-warn' : 'badge-ok'}">
                          ${b.status === 'exceeded' ? 'تجاوز الحد!' : b.status === 'warning' ? 'قارب الحد' : 'آمن'} (${b.pct}%)
                        </span>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill ${b.status === 'exceeded' ? 'danger' : b.status === 'warning' ? 'warn' : ''}" style="width:${Math.min(100, b.pct)}%"></div>
                      </div>
                      <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:13px;margin-bottom:10px">
                        <span class="muted">المنفق: <strong>${formatMoney(b.spent, currency, hide)}</strong></span>
                        <span class="muted">${b.remaining >= 0 ? 'المتبقي' : 'الزيادة'}: <strong class="${b.remaining < 0 ? 'text-exp' : 'text-inc'}">${formatMoney(Math.abs(b.remaining), currency, hide)}</strong></span>
                      </div>
                      <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
                        <button class="btn btn-outline btn-sm" data-edit-budget="${escapeHtml(b.id)}">✏️ تعديل</button>
                        <button class="btn btn-danger btn-sm" data-del-budget="${escapeHtml(b.id)}">🗑️ حذف</button>
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🚀 أهداف الادخار (${state.goals.length})</h3>
            <small class="muted">خطط لأهدافك المالية وتابع نسبة الإنجاز خطوة بخطوة</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-goal">+ هدف جديد</button>
        </div>

        ${
          state.goals.length === 0
            ? `<div class="empty-state">لم تضف أي أهداف ادخار بعد.</div>`
            : `<div class="grid-2">
                ${state.goals
                  .map((g) => {
                    const pct = Math.min(100, Math.round(((g.currentAmount || 0) / (g.targetAmount || 1)) * 100));
                    const rem = Math.max(0, (g.targetAmount || 0) - (g.currentAmount || 0));
                    const curr = g.currency || currency;
                    return `
                      <div class="card" style="background:var(--bg-elev);box-shadow:none">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
                          <div style="font-weight:800;font-size:16px">${escapeHtml(g.icon || '🎯')} ${escapeHtml(g.name)}</div>
                          <span class="badge badge-ok">${pct}%</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${pct}%;background:${g.color || 'var(--accent)'}"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;gap:6px;flex-wrap:wrap;font-size:13px;margin-bottom:6px">
                          <span>المدخر: <strong>${formatMoney(g.currentAmount, curr, hide)}</strong></span>
                          <span>الهدف: <strong>${formatMoney(g.targetAmount, curr, hide)}</strong></span>
                        </div>
                        <div class="muted" style="font-size:12px;margin-bottom:10px">
                          المتبقي: ${formatMoney(rem, curr, hide)} ${g.deadline ? `• الموعد المستهدف: ${escapeHtml(g.deadline)}` : ''}
                        </div>
                        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
                          <button class="btn btn-primary btn-sm" data-fund-goal="${escapeHtml(g.id)}">➕ إيداع مبلغ</button>
                          <button class="btn btn-danger btn-sm" data-del-goal="${escapeHtml(g.id)}">🗑️</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;
}

export function computeContactLedger(contact, state) {
  const debts = (state.debts || []).filter((d) => d.contactId === contact.id);
  const today = todayISO();

  let owedToMeTotal = 0;
  let owedToMeNet = 0;
  let iOweTotal = 0;
  let iOweNet = 0;
  let overdueCount = 0;
  const entries = [];

  for (const d of debts) {
    const total = Number(d.totalAmount) || 0;
    const paid = Number(d.paidAmount) || 0;
    const rem = Math.max(0, total - paid);
    const linkedTx = d.linkedTxId
      ? (state.transactions || []).find((t) => t.id === d.linkedTxId)
      : null;
    const entryTime = d.startTime || linkedTx?.time || '';
    const linkedWallet = linkedTx?.walletId
      ? (state.wallets || []).find((w) => w.id === linkedTx.walletId)
      : null;
    const walletLabel = linkedWallet ? `${linkedWallet.icon || '👛'} ${linkedWallet.name}` : '';
    const isArchive = Boolean(
      linkedTx ? linkedTx.excludeFromBalance || !linkedTx.walletId : !d.linkedTxId
    );

    if (d.debtDirection === 'repay_in') {
      owedToMeNet -= total;
      entries.push({
        date: d.startDate || today,
        time: entryTime,
        kind: 'received_payment',
        label: 'سداد مستلم منه',
        amount: total,
        note: d.note || '',
        dueDate: '',
        walletLabel,
        isArchive,
        debtId: d.id,
        linkedTxId: d.linkedTxId || '',
        canDelete: true
      });
      continue;
    }

    if (d.debtDirection === 'repay_out') {
      iOweNet -= total;
      entries.push({
        date: d.startDate || today,
        time: entryTime,
        kind: 'paid_payment',
        label: 'سداد مدفوع له',
        amount: total,
        note: d.note || '',
        dueDate: '',
        walletLabel,
        isArchive,
        debtId: d.id,
        linkedTxId: d.linkedTxId || '',
        canDelete: true
      });
      continue;
    }

    if (d.type === 'owed_to_me') {
      owedToMeTotal += total;
      owedToMeNet += rem;
    } else {
      iOweTotal += total;
      iOweNet += rem;
    }

    if (d.status !== 'settled' && rem > 0 && d.dueDate && d.dueDate < today) {
      overdueCount++;
    }

    entries.push({
      date: d.startDate || today,
      time: entryTime,
      kind: d.type === 'owed_to_me' ? 'gave' : 'took',
      label: d.type === 'owed_to_me' ? 'أعطيته (لي)' : 'أخذت منه (عليّ)',
      amount: total,
      remaining: rem,
      note: d.note || '',
      dueDate: d.dueDate || '',
      walletLabel,
      isArchive,
      debtId: d.id,
      linkedTxId: d.linkedTxId || '',
      canDelete: true
    });

    const payments = Array.isArray(d.payments) ? d.payments : [];
    let paymentsSum = 0;
    for (const p of payments) {
      const pAmt = Number(p.amount) || 0;
      if (pAmt <= 0) continue;
      paymentsSum += pAmt;
      entries.push({
        date: p.date || d.startDate || today,
        time: p.time || '',
        kind: d.type === 'owed_to_me' ? 'received_payment' : 'paid_payment',
        label: d.type === 'owed_to_me' ? 'سداد مستلم منه' : 'سداد مدفوع له',
        amount: pAmt,
        note: p.note || '',
        debtId: d.id,
        canDelete: false
      });
    }

    if (paid > paymentsSum + 0.001) {
      entries.push({
        date: d.startDate || today,
        time: '',
        kind: d.type === 'owed_to_me' ? 'received_payment' : 'paid_payment',
        label: d.type === 'owed_to_me' ? 'سداد مسبق منه' : 'سداد مسبق له',
        amount: paid - paymentsSum,
        note: 'مدفوع عند التسجيل',
        debtId: d.id,
        canDelete: false
      });
    }
  }

  entries.sort((a, b) => {
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    return String(b.time || '').localeCompare(String(a.time || ''));
  });
  const net = owedToMeNet - iOweNet;
  const owedToMeRemaining = Math.max(0, owedToMeNet);
  const iOweRemaining = Math.max(0, iOweNet);

  return {
    debts,
    entries,
    owedToMeTotal,
    owedToMeRemaining,
    iOweTotal,
    iOweRemaining,
    net,
    overdueCount
  };
}

export function formatPhoneForWhatsApp(rawPhone) {
  if (!rawPhone) return '';
  let digits = String(rawPhone).replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('01') && digits.length === 11) {
    digits = '20' + digits.slice(1);
  }
  return digits;
}

export function buildWhatsAppStatementText(contact, ledger, currency) {
  const lines = [];
  lines.push(`*ملخص الحساب مع ${contact.name}*`);
  lines.push(`📅 التاريخ: ${todayISO()}`);
  lines.push('');

  if (ledger.entries.length === 0) {
    lines.push('لا توجد عمليات مسجلة حتى الآن.');
  } else {
    lines.push('📋 العمليات:');
    const chronological = [...ledger.entries].reverse();
    for (const e of chronological) {
      const notePart = e.note ? ` — ${e.note}` : '';
      lines.push(`• ${e.date} | ${e.label} | ${formatMoney(e.amount, currency)}${notePart}`);
    }
  }

  lines.push('');
  lines.push('📊 الإجماليات:');
  lines.push(`• إجمالي «لي» المتبقي: ${formatMoney(ledger.owedToMeRemaining, currency)}`);
  lines.push(`• إجمالي «عليّ» المتبقي: ${formatMoney(ledger.iOweRemaining, currency)}`);

  if (ledger.net > 0) {
    lines.push(`✅ الصافي المتبقي: لك عنده ${formatMoney(ledger.net, currency)}`);
  } else if (ledger.net < 0) {
    lines.push(`📌 الصافي المتبقي: عليك له ${formatMoney(Math.abs(ledger.net), currency)}`);
  } else {
    lines.push('✅ الصافي المتبقي: الحساب خالص / مسدد');
  }

  lines.push('');
  lines.push('— تطبيق مصاريفي');
  return lines.join('\n');
}

export function openWhatsAppStatement(contact, ledger, currency) {
  const text = buildWhatsAppStatementText(contact, ledger, currency);
  const cleanPhone = formatPhoneForWhatsApp(contact.phone);
  const url = cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
  window.open(url, '_blank', 'noopener,noreferrer');
}

export function renderDebts(ctx) {
  const { state, debtTab } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const search = (ctx.debtSearch || '').trim().toLowerCase();

  // Strictly show only contacts with actual debt transactions (visual isolation from Noqt & Directory)
  const contactsWithDebts = new Set((state.debts || []).map((d) => d.contactId).filter(Boolean));
  const contacts = (state.contacts || []).filter((c) => contactsWithDebts.has(c.id));

  const ledgers = contacts.map((contact) => ({
    contact,
    ledger: computeContactLedger(contact, state)
  }));

  const includedLedgers = ledgers.filter((x) => !x.contact.excludeFromDebtTotals);
  const excludedCount = ledgers.length - includedLedgers.length;
  const excludedOwedCount = ledgers.filter(
    (x) => x.contact.excludeFromDebtTotals && x.ledger.net > 0
  ).length;
  const excludedIOweCount = ledgers.filter(
    (x) => x.contact.excludeFromDebtTotals && x.ledger.net < 0
  ).length;

  const totalOwedToMe = includedLedgers.reduce((sum, x) => sum + (x.ledger.net > 0 ? x.ledger.net : 0), 0);
  const totalIOwe = includedLedgers.reduce((sum, x) => sum + (x.ledger.net < 0 ? Math.abs(x.ledger.net) : 0), 0);

  const filtered = ledgers.filter(({ contact, ledger }) => {
    if (search) {
      const hay = `${contact.name || ''} ${contact.phone || ''} ${contact.note || ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    if (debtTab === 'owed_to_me') return ledger.net > 0;
    if (debtTab === 'i_owe') return ledger.net < 0;
    if (debtTab === 'settled') return ledger.net === 0;
    if (debtTab === 'excluded') return Boolean(contact.excludeFromDebtTotals);
    return true;
  });

  // Sort: open balances first (largest absolute net), settled last
  filtered.sort((a, b) => Math.abs(b.ledger.net) - Math.abs(a.ledger.net));

  return `
    <div class="stack">
      <div class="subtab-bar subtab-bar-3">
        <button type="button" class="subtab-btn active" data-debts-section="debts">🤝 الديون والسلف</button>
        <button type="button" class="subtab-btn" data-debts-section="noqt">🎁 النقوط والمجاملات</button>
        <button type="button" class="subtab-btn" data-debts-section="contacts">👥 جهات الاتصال</button>
      </div>

      <div class="grid-2">
        <div class="stat-card">
          <div class="stat-icon inc">🤝</div>
          <div>
            <div class="stat-label">صافي ما لك عند الآخرين</div>
            <div class="stat-value text-inc">${formatMoney(totalOwedToMe, currency, hide)}</div>
            ${excludedOwedCount > 0 ? `<small class="muted">🙈 مستبعد ${excludedOwedCount} من الصافي</small>` : ''}
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon exp">📑</div>
          <div>
            <div class="stat-label">صافي ما عليك للآخرين</div>
            <div class="stat-value text-exp">${formatMoney(totalIOwe, currency, hide)}</div>
            ${excludedIOweCount > 0 ? `<small class="muted">🙈 مستبعد ${excludedIOweCount} من الصافي</small>` : ''}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">👥 جهات الاتصال وكشوف الحساب (${contacts.length})</h3>
            <small class="muted">اضغط على أي شخص لعرض كشف حسابه التفصيلي أو مشاركته عبر واتساب</small>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-outline btn-sm" data-action="import-debts-csv">📥 استيراد من CSV</button>
            <button class="btn btn-soft btn-sm" data-action="add-contact">+ جهة اتصال</button>
            <button class="btn btn-primary btn-sm" data-action="add-debt">+ عملية / دين جديد</button>
          </div>
        </div>

        <div class="filter-bar" style="margin-bottom:12px">
          <input type="search" id="debt-contact-search" class="input" placeholder="🔍 ابحث بالاسم أو رقم الهاتف..." value="${escapeHtml(ctx.debtSearch || '')}" />
        </div>

        <div class="tabs-row">
          <button class="tab-pill ${debtTab === 'all' ? 'active' : ''}" data-debt-tab="all">الكل (${ledgers.length})</button>
          <button class="tab-pill ${debtTab === 'owed_to_me' ? 'active' : ''}" data-debt-tab="owed_to_me">لك عندهم (${ledgers.filter((x) => x.ledger.net > 0).length})</button>
          <button class="tab-pill ${debtTab === 'i_owe' ? 'active' : ''}" data-debt-tab="i_owe">عليك لهم (${ledgers.filter((x) => x.ledger.net < 0).length})</button>
          <button class="tab-pill ${debtTab === 'settled' ? 'active' : ''}" data-debt-tab="settled">الحساب خالص (${ledgers.filter((x) => x.ledger.net === 0).length})</button>
          ${excludedCount > 0 ? `<button class="tab-pill ${debtTab === 'excluded' ? 'active' : ''}" data-debt-tab="excluded">🙈 مستبعدة (${excludedCount})</button>` : ''}
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-state">لا توجد جهات اتصال في هذا القسم. اضغط «+ جهة اتصال» أو «+ عملية / دين جديد» للبدء.</div>`
            : `<div class="grid-2">
                ${filtered
                  .map(({ contact, ledger }) => {
                    const netStatusHtml =
                      ledger.net > 0
                        ? `<span class="badge badge-ok">لك عنده ${formatMoney(ledger.net, currency, hide)}</span>`
                        : ledger.net < 0
                          ? `<span class="badge badge-danger">عليك له ${formatMoney(Math.abs(ledger.net), currency, hide)}</span>`
                          : `<span class="badge badge-info">الحساب خالص / مسدد</span>`;

                    return `
                      <div class="card ledger-card" data-open-contact="${escapeHtml(contact.id)}">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-bottom:10px">
                          <div style="min-width:0;flex:1">
                            <div style="font-weight:800;font-size:16px">👤 ${escapeHtml(contact.name)}</div>
                            <div class="muted" style="font-size:12px">
                              ${contact.phone ? `📞 ${escapeHtml(contact.phone)}` : 'بدون رقم هاتف'}
                              ${contact.note ? ` • ${escapeHtml(contact.note)}` : ''}
                            </div>
                          </div>
                          <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end">
                            ${contact.excludeFromDebtTotals ? `<span class="badge badge-warn">🙈 مستبعد من الصافي</span>` : ''}
                            ${ledger.overdueCount > 0 ? `<span class="badge badge-danger">متأخر (${ledger.overdueCount})</span>` : ''}
                          </div>
                        </div>

                        <div class="ledger-totals">
                          <div>
                            <small class="muted">إجمالي «لي»</small>
                            <strong class="text-inc">${formatMoney(ledger.owedToMeRemaining, currency, hide)}</strong>
                          </div>
                          <div>
                            <small class="muted">إجمالي «عليّ»</small>
                            <strong class="text-exp">${formatMoney(ledger.iOweRemaining, currency, hide)}</strong>
                          </div>
                        </div>

                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px">
                          ${netStatusHtml}
                          <div style="display:flex;gap:6px;flex-wrap:wrap">
                            <button type="button" class="btn ${contact.excludeFromDebtTotals ? 'btn-primary' : 'btn-outline'} btn-sm" data-toggle-contact-debt-total="${escapeHtml(contact.id)}" title="${contact.excludeFromDebtTotals ? 'إظهار رصيده في صافي الديون' : 'إخفاء رصيده من صافي الديون'}">${contact.excludeFromDebtTotals ? '👁️ ضمّ للصافي' : '🙈 إخفاء من الصافي'}</button>
                            <button type="button" class="btn btn-soft btn-sm" data-open-contact-btn="${escapeHtml(contact.id)}">📄 كشف الحساب</button>
                            <button type="button" class="btn btn-whatsapp btn-sm" data-wa-contact="${escapeHtml(contact.id)}" title="مشاركة كشف الحساب عبر واتساب">📲 واتساب</button>
                          </div>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;
}

export function renderSubscriptions(ctx) {
  const { state } = ctx;
  const subTab = ctx.subTab || 'all';
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const subs = state.settings.subscriptions || [];

  const enriched = subs.map((sub) => ({
    sub,
    info: computeSubscriptionStatus(sub, state)
  }));

  const activeItems = enriched.filter((x) => x.sub.active !== false);
  const alertItems = enriched.filter((x) => x.info.isAlert);

  // Estimate monthly cost across active subscriptions
  const monthlyEstimate = activeItems.reduce((sum, { sub }) => {
    const amt = Number(sub.amount) || 0;
    if (sub.cycle === 'weekly') return sum + amt * 4.33;
    if (sub.cycle === 'quarterly') return sum + amt / 3;
    if (sub.cycle === 'yearly') return sum + amt / 12;
    return sum + amt;
  }, 0);

  const filtered = enriched
    .filter(({ sub, info }) => {
      if (subTab === 'active') return sub.active !== false;
      if (subTab === 'due') return info.isAlert;
      if (subTab === 'paused') return sub.active === false;
      return true;
    })
    .sort((a, b) => {
      if (a.sub.active === false && b.sub.active !== false) return 1;
      if (a.sub.active !== false && b.sub.active === false) return -1;
      return (a.info.daysUntil ?? 9999) - (b.info.daysUntil ?? 9999);
    });

  return `
    <div class="stack">
      <div class="grid-2">
        <div class="stat-card">
          <div class="stat-icon exp">🔄</div>
          <div>
            <div class="stat-label">التكلفة الشهرية التقديرية (${activeItems.length} نشط)</div>
            <div class="stat-value text-exp">${formatMoney(monthlyEstimate, currency, hide)}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon sav">⏰</div>
          <div>
            <div class="stat-label">اشتراكات مستحقة قريباً أو متأخرة</div>
            <div class="stat-value">${alertItems.length}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🔄 الاشتراكات (${subs.length})</h3>
            <small class="muted">اضغط على أي اشتراك لعرض سجل دفعاته وتفاصيله أو تسجيل دفعة جديدة</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-subscription">+ اشتراك جديد</button>
        </div>

        <div class="tabs-row">
          <button class="tab-pill ${subTab === 'all' ? 'active' : ''}" data-sub-tab="all">الكل (${enriched.length})</button>
          <button class="tab-pill ${subTab === 'active' ? 'active' : ''}" data-sub-tab="active">نشطة (${activeItems.length})</button>
          <button class="tab-pill ${subTab === 'due' ? 'active' : ''}" data-sub-tab="due">مستحقة / متأخرة (${alertItems.length})</button>
          <button class="tab-pill ${subTab === 'paused' ? 'active' : ''}" data-sub-tab="paused">متوقفة (${enriched.length - activeItems.length})</button>
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-state">لا توجد اشتراكات في هذا القسم. اضغط «+ اشتراك جديد» لإضافة اشتراك (إنترنت، نتفليكس، جيم، خدمات...).</div>`
            : `<div class="grid-2">
                ${filtered
                  .map(({ sub, info }) => {
                    const curr = sub.currency || currency;
                    const cycleLabel = SUB_CYCLE_LABELS[sub.cycle] || 'شهري';
                    return `
                      <div class="card ledger-card" data-open-sub="${escapeHtml(sub.id)}">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px;flex-wrap:wrap">
                          <div style="min-width:0">
                            <div style="font-weight:800;font-size:16px">${escapeHtml(sub.icon || '🔄')} ${escapeHtml(sub.name)}</div>
                            <div class="muted" style="font-size:12px">
                              ${escapeHtml(cycleLabel)}${sub.note ? ` • ${escapeHtml(sub.note)}` : ''}
                            </div>
                          </div>
                          <span class="badge ${info.badgeCls}">${escapeHtml(info.badgeText)}</span>
                        </div>

                        <div class="ledger-totals">
                          <div>
                            <small class="muted">قيمة الاشتراك</small>
                            <strong class="text-exp">${formatMoney(sub.amount, curr, hide)}</strong>
                          </div>
                          <div>
                            <small class="muted">موعد الدفع القادم</small>
                            <strong>${escapeHtml(sub.nextDueDate || 'غير محدد')}</strong>
                          </div>
                        </div>

                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px">
                          <small class="muted">آخر دفعة: ${info.lastPaidDate ? escapeHtml(info.lastPaidDate) : 'لم يُدفع بعد'}</small>
                          <div style="display:flex;gap:6px;flex-wrap:wrap">
                            <button type="button" class="btn btn-primary btn-sm" data-pay-sub="${escapeHtml(sub.id)}">💵 دفع الآن</button>
                            <button type="button" class="btn btn-soft btn-sm" data-open-sub-btn="${escapeHtml(sub.id)}">التفاصيل</button>
                          </div>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>

      ${(() => {
        const freqLabel = { daily: 'يومي', weekly: 'أسبوعي', monthly: 'شهري', yearly: 'سنوي' };
        return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🔁 المعاملات المتكررة التلقائية (${state.recurring.length})</h3>
            <small class="muted">الراتب، الإيجار، والفواتير الثابتة — تُضاف تلقائياً في موعدها</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-recurring">+ معاملة متكررة</button>
        </div>

        ${
          state.recurring.length === 0
            ? `<div class="empty-state">لا توجد معاملات متكررة مجدولة.</div>`
            : `<div class="tx-list">
                ${state.recurring
                  .map((r) => {
                    const cat = state.categories.find((c) => c.id === r.categoryId);
                    const w = state.wallets.find((x) => x.id === r.walletId);
                    return `
                      <div class="tx-row">
                        <div class="tx-main">
                          <div class="tx-cat-icon" style="background:${cat?.color || '#64748b'}26">${escapeHtml(cat?.icon || '🔁')}</div>
                          <div class="tx-info">
                            <div class="tx-title">${escapeHtml(r.title)} <span class="badge ${r.active ? 'badge-ok' : 'badge-warn'}">${r.active ? 'مفعّلة' : 'متوقفة'}</span></div>
                            <div class="tx-meta">
                              <span>${escapeHtml(freqLabel[r.frequency] || r.frequency)}</span>
                              <span>• التنفيذ القادم: ${escapeHtml(r.nextRunDate || '-')}</span>
                              ${w ? `<span>• ${escapeHtml(w.icon)} ${escapeHtml(w.name)}</span>` : ''}
                            </div>
                          </div>
                        </div>
                        <div class="tx-right">
                          <div class="tx-amount ${r.type === 'income' ? 'text-inc' : 'text-exp'}">${formatMoney(r.amount, w?.currency || currency, hide)}</div>
                          <button class="btn btn-soft btn-sm" data-run-rec="${escapeHtml(r.id)}" title="تسجيل الآن">▶️</button>
                          <button class="btn btn-outline btn-sm" data-toggle-rec="${escapeHtml(r.id)}">${r.active ? 'إيقاف' : 'تفعيل'}</button>
                          <button class="btn btn-danger btn-sm" data-del-rec="${escapeHtml(r.id)}">🗑️</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>`;
      })()}
    </div>
  `;
}

export function renderGoalsAndRecurring(ctx) {
  return renderBudgets(ctx);
}

export function renderReports(ctx) {
  const { state, selectedMonth } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const analytics = computeSmartAnalytics(state, selectedMonth);

  const deltaBadge = (pct, invertGood = false) => {
    if (pct === null) return `<span class="badge badge-info">لا توجد بيانات للشهر السابق</span>`;
    const isGood = invertGood ? pct <= 0 : pct >= 0;
    const sign = pct > 0 ? '+' : '';
    return `<span class="badge ${isGood ? 'badge-ok' : 'badge-danger'}">${sign}${pct}% عن الشهر السابق</span>`;
  };

  return `
    <div class="stack">
      <div class="card-header" style="margin-bottom:0;flex-wrap:wrap">
        <div>
          <h3 class="card-title">📊 التقارير والتحليل المالي الذكي — ${getMonthLabel(selectedMonth)}</h3>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-outline btn-sm" data-action="export-csv">📥 تصدير Excel (CSV)</button>
          <button class="btn btn-primary btn-sm" data-action="print-report">🖨️ طباعة / PDF</button>
        </div>
      </div>

      <div class="grid-3">
        <div class="card">
          <div class="stat-label">مقارنة المصاريف الشهرية</div>
          <div class="stat-value text-exp" style="margin:6px 0">${formatMoney(analytics.curr.expense, currency, hide)}</div>
          ${deltaBadge(analytics.expenseDeltaPct, true)}
        </div>
        <div class="card">
          <div class="stat-label">متوسط الإنفاق اليومي</div>
          <div class="stat-value" style="margin:6px 0">${formatMoney(analytics.dailyAverage, currency, hide)}</div>
          <small class="muted">خلال ${analytics.daysElapsed} يوم من الشهر</small>
        </div>
        <div class="card">
          <div class="stat-label">🔮 توقع مصاريف نهاية الشهر</div>
          <div class="stat-value" style="margin:6px 0">${formatMoney(analytics.projectedMonthExpense, currency, hide)}</div>
          <small class="${analytics.projectedNet >= 0 ? 'text-inc' : 'text-exp'}">
            الصافي المتوقع: ${formatMoney(analytics.projectedNet, currency, hide)}
          </small>
        </div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-header">
            <h3 class="card-title">🍩 توزيع المصاريف حسب التصنيف</h3>
          </div>
          ${renderDonutChartSVG(analytics.curr.categoryBreakdown, analytics.curr.expense, currency, hide)}
        </div>

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">📈 مقارنة الدخل والمصاريف (آخر 6 أشهر)</h3>
          </div>
          ${renderMonthlyBarChartSVG(analytics.sixMonths, currency, hide)}
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">🧠 رؤى وتحليلات أنماط الصرف</h3>
        </div>
        <div class="insight-list">
          ${analytics.insights
            .map(
              (ins) => `
              <div class="insight-item ${ins.tone}">
                <div class="insight-ic">${ins.icon}</div>
                <div>
                  <div class="insight-title">${escapeHtml(ins.title)}</div>
                  <div class="insight-text">${escapeHtml(ins.text)}</div>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

export function renderSettings(ctx) {
  const { state } = ctx;
  const s = state.settings;
  const cloud = getCloudStatus();

  const statusMeta = {
    unconfigured: { label: 'غير مُعد بعد', cls: 'badge-warn' },
    signed_out: { label: 'بانتظار تسجيل الدخول', cls: 'badge-warn' },
    syncing: { label: 'جاري المزامنة...', cls: 'badge-warn' },
    synced: { label: 'متصل ومتزامن ☁️', cls: 'badge-ok' },
    offline: { label: 'بدون إنترنت (حفظ محلي)', cls: 'badge-warn' },
    error: { label: 'خطأ في المزامنة', cls: 'badge-danger' }
  }[cloud.state] || { label: 'غير معروف', cls: 'badge-warn' };

  const lastSyncFormatted = cloud.lastSyncAt
    ? new Date(cloud.lastSyncAt).toLocaleString('ar-EG', {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    : 'لم تتم بعد';

  return `
    <div class="stack">
      <div class="card cloud-card">
        <div class="card-header" style="margin-bottom:10px">
          <div>
            <h3 class="card-title">${cloud.isBuiltInConfig ? '☁️ المزامنة السحابية والنسخ التلقائي' : '☁️ المزامنة السحابية والنسخ التلقائي (Firebase)'}</h3>
            <p class="muted" style="font-size:12px;margin:4px 0 0">زامِن بياناتك تلقائياً بين الهاتف واللابتوب واحفظ نسخة احتياطية دائمة ومحمية على حسابك.</p>
          </div>
          <span class="badge ${statusMeta.cls}">${statusMeta.label}</span>
        </div>

        ${
          !cloud.configured
            ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
                <button class="btn btn-primary btn-sm" data-action="cloud-config">⚙️ ربط مشروع Firebase</button>
                <button class="btn btn-outline btn-sm" data-action="cloud-guide">📖 دليل التفعيل خطوة بخطوة (3 دقائق)</button>
              </div>
            `
            : !cloud.signedIn
              ? `
                <div class="cloud-user-box">
                  <div>
                    <div style="font-weight:700;font-size:14px">${cloud.isBuiltInConfig ? 'سجّل الدخول لتفعيل المزامنة السحابية' : `مشروع Firebase مرتبط: <code>${escapeHtml(cloud.projectId)}</code>`}</div>
                    <div class="muted" style="font-size:12px">سجّل الدخول بنفس الحساب على الهاتف واللابتوب لتتزامن مصاريفك تلقائياً وتُحفظ كنسخة احتياطية.</div>
                  </div>
                </div>
                ${cloud.lastError ? `<div class="muted" style="color:var(--danger);font-size:12px;margin-bottom:10px">⚠️ ${escapeHtml(cloud.lastError)}</div>` : ''}
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button class="btn btn-primary btn-sm" data-action="cloud-auth">🔐 تسجيل الدخول / إنشاء حساب</button>
                  ${
                    cloud.isBuiltInConfig
                      ? ''
                      : `
                        <button class="btn btn-soft btn-sm" data-action="cloud-config">⚙️ تعديل الإعدادات</button>
                        <button class="btn btn-outline btn-sm" data-action="cloud-guide">📖 دليل التفعيل</button>
                        <button class="btn btn-danger btn-sm" data-action="cloud-disconnect">إلغاء الربط</button>
                      `
                  }
                </div>
              `
              : `
                <div class="cloud-user-box">
                  <div>
                    <div style="font-weight:700;font-size:14px">👤 ${escapeHtml(cloud.user.displayName || cloud.user.email)}</div>
                    <div class="muted" style="font-size:12px">
                      ${escapeHtml(cloud.user.email)}${cloud.isBuiltInConfig ? '' : ` • مشروع: <code>${escapeHtml(cloud.projectId)}</code>`} • آخر مزامنة: ${escapeHtml(lastSyncFormatted)}
                    </div>
                  </div>
                  <button class="btn btn-outline btn-sm" data-action="cloud-signout">تسجيل الخروج</button>
                </div>
                ${cloud.lastError ? `<div class="muted" style="color:var(--danger);font-size:12px;margin-bottom:10px">⚠️ ${escapeHtml(cloud.lastError)}</div>` : ''}
                <div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button class="btn btn-primary btn-sm" data-action="cloud-sync-now">🔄 مزامنة الآن</button>
                  <button class="btn btn-soft btn-sm" data-action="cloud-push">⬆️ رفع كامل للسحابة</button>
                  <button class="btn btn-outline btn-sm" data-action="cloud-pull">⬇️ استعادة من السحابة</button>
                  ${
                    cloud.isBuiltInConfig
                      ? ''
                      : `
                        <button class="btn btn-outline btn-sm" data-action="cloud-config">⚙️ الإعدادات</button>
                        <button class="btn btn-outline btn-sm" data-action="cloud-guide">📖 القواعد والدليل</button>
                      `
                  }
                </div>
              `
        }
      </div>

      <div class="grid-2">
        <div class="card">
          <h3 class="card-title" style="margin-bottom:14px">🎨 المظهر والتخصيص</h3>

          <div class="form-group">
            <label class="form-label">الوضع اللوني</label>
            <div style="display:flex;gap:10px">
              <button class="btn ${s.theme === 'dark' ? 'btn-primary' : 'btn-outline'} btn-sm" data-set-theme="dark">🌙 الوضع الليلي</button>
              <button class="btn ${s.theme === 'light' ? 'btn-primary' : 'btn-outline'} btn-sm" data-set-theme="light">☀️ الوضع النهاري</button>
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">اللون الأساسي للتطبيق</label>
            <div class="swatch-row">
              ${ACCENT_THEMES.map(
                (a) => `<button class="swatch ${s.accentColor === a.id ? 'active' : ''}" style="background:${a.primary}" title="${a.name}" data-set-accent="${a.id}"></button>`
              ).join('')}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">الخط العربي</label>
            <select id="setting-font" class="select">
              ${FONT_OPTIONS.map((f) => `<option value="${f.id}" ${s.fontFamily === f.id ? 'selected' : ''}>${f.name}</option>`).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">العملة الافتراضية</label>
            <select id="setting-currency" class="select">
              ${CURRENCIES.map((c) => `<option value="${c.code}" ${s.defaultCurrency === c.code ? 'selected' : ''}>${c.name} (${c.symbol})</option>`).join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">المحفظة الافتراضية</label>
            <select id="setting-default-wallet" class="select">
              ${state.wallets
                .map((w) => {
                  const defId = getDefaultWalletId(state);
                  return `<option value="${escapeHtml(w.id)}" ${defId === w.id ? 'selected' : ''}>${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)} (${escapeHtml(w.currency)})</option>`;
                })
                .join('')}
            </select>
          </div>

          <div class="form-group">
            <label class="form-label">📝 ملاحظة خاصة في قسم النقوط</label>
            <textarea id="setting-noqt-note" class="input" rows="3" placeholder="اكتب أي ملاحظة أو تذكير شخصي ليظهر أعلى قسم النقوط...">${escapeHtml(s.noqtCustomNote || '')}</textarea>
            <div style="display:flex;justify-content:flex-end;margin-top:6px">
              <button type="button" class="btn btn-soft btn-sm" id="save-noqt-note-btn">💾 حفظ الملاحظة</button>
            </div>
          </div>
        </div>

        <div class="card">
          <h3 class="card-title" style="margin-bottom:14px">🔐 الخصوصية والنسخ الاحتياطي</h3>

          <div class="form-group" style="padding:12px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
              <strong>قفل التطبيق برمز سري (PIN)</strong>
              <span class="badge ${s.pinEnabled ? 'badge-ok' : 'badge-warn'}">${s.pinEnabled ? 'مفعّل' : 'غير مفعّل'}</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-soft btn-sm" data-action="setup-pin">${s.pinEnabled ? 'تغيير الرمز السري' : 'تفعيل رمز PIN'}</button>
              ${s.pinEnabled ? `<button class="btn btn-danger btn-sm" data-action="disable-pin">إلغاء القفل</button>` : ''}
            </div>
          </div>

          <div class="form-group" style="padding:12px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
            <strong style="display:block;margin-bottom:6px">النسخ الاحتياطي والاستعادة</strong>
            <p class="muted" style="font-size:12px;margin:0 0 10px">احفظ نسخة احتياطية كاملة (بما فيها صور الفواتير) على جهازك أو Google Drive واستعدها في أي وقت.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-primary btn-sm" data-action="backup-json">💾 تنزيل نسخة احتياطية</button>
              <label class="btn btn-outline btn-sm" style="cursor:pointer">
                📂 استعادة نسخة
                <input type="file" id="restore-json-input" accept=".json" class="hidden" />
              </label>
            </div>
          </div>

          <div class="form-group" style="padding:12px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
            <strong style="display:block;margin-bottom:8px">إدارة البيانات</strong>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button class="btn btn-soft btn-sm" data-action="seed-demo">✨ تحميل بيانات تجريبية</button>
              <button class="btn btn-danger btn-sm" data-action="reset-all">🗑️ مسح جميع البيانات</button>
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">📊 بطاقات المحافظ المخصصة بالرئيسية (${(s.customBalanceCards || []).length})</h3>
            <small class="muted">أنشئ بطاقات مخصصة تعرض مجموع رصيد محافظ معينة وإحصائياتها على الشاشة الرئيسية</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-balance-card">+ بطاقة مخصصة</button>
        </div>
        ${(() => {
          const cardsList = s.customBalanceCards || [];
          if (cardsList.length === 0) {
            return `<div class="empty-state" style="padding:18px">لم تنشئ بطاقات مخصصة بعد. يمكنك مثلاً إنشاء بطاقة «السيولة الفورية» أو «مدخرات البنك».</div>`;
          }
          const walletBalances = computeWalletBalances(state);
          const defCurr = s.defaultCurrency || 'EGP';
          const hideBal = !!s.hideBalances;
          return `<div class="grid-2">
                ${cardsList
                  .map((card) => {
                    const selectedWallets = state.wallets.filter((w) => (card.walletIds || []).includes(w.id));
                    const selectedNames = selectedWallets.map((w) => w.name).join('، ');
                    const cardByCurr = new Map();
                    for (const w of selectedWallets) {
                      const b = walletBalances.get(w.id) || 0;
                      cardByCurr.set(w.currency, (cardByCurr.get(w.currency) || 0) + b);
                    }
                    const primaryCurr = cardByCurr.has(defCurr)
                      ? defCurr
                      : selectedWallets[0]?.currency || defCurr;
                    const primarySum = cardByCurr.get(primaryCurr) || 0;
                    const extraCurrs = Array.from(cardByCurr.entries())
                      .filter(([c]) => c !== primaryCurr)
                      .map(([c, v]) => `<span class="badge badge-info">${formatMoney(v, c, hideBal)}</span>`)
                      .join(' ');
                    const isEnabled = card.enabled !== false;
                    return `
                      <div class="card" style="background:var(--bg-elev);box-shadow:none;padding:14px">
                        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
                          <div style="font-weight:800;font-size:15px">${escapeHtml(card.icon || '📊')} ${escapeHtml(card.title)}</div>
                          <span class="badge ${isEnabled ? 'badge-ok' : 'badge-warn'}">${isEnabled ? 'ظاهرة' : 'مخفية'}</span>
                        </div>
                        <div style="font-weight:800;font-size:17px;color:var(--accent);margin-bottom:4px">
                          ${formatMoney(primarySum, primaryCurr, hideBal)}
                        </div>
                        ${extraCurrs ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px">${extraCurrs}</div>` : ''}
                        <div class="muted" style="font-size:12px;margin-bottom:4px;overflow-wrap:anywhere">
                          المحافظ: ${selectedNames ? escapeHtml(selectedNames) : 'لا توجد محافظ مختارة'}
                        </div>
                        ${card.note ? `<div class="muted" style="font-size:12px;margin-bottom:10px;overflow-wrap:anywhere">📝 ${escapeHtml(card.note)}</div>` : `<div style="margin-bottom:10px"></div>`}
                        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
                          <button type="button" class="btn btn-outline btn-sm" data-toggle-bcard="${escapeHtml(card.id)}">${isEnabled ? '🙈 إخفاء' : '👁️ إظهار'}</button>
                          <button type="button" class="btn btn-soft btn-sm" data-edit-bcard="${escapeHtml(card.id)}">✏️ تعديل</button>
                          <button type="button" class="btn btn-danger btn-sm" data-del-bcard="${escapeHtml(card.id)}">🗑️</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`;
        })()}
      </div>

      ${(() => {
        const activeCatTab = ctx.settingsCatTab === 'income' ? 'income' : 'expense';
        const expenseCats = state.categories.filter((c) => c.type !== 'income');
        const incomeCats = state.categories.filter((c) => c.type === 'income');
        const shownCats = activeCatTab === 'income' ? incomeCats : expenseCats;
        return `
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🏷️ التصنيفات (${state.categories.length})</h3>
            <small class="muted">استخدم أزرار ⬆️ / ⬇️ لترتيب التصنيفات كما تريد في كامل التطبيق</small>
          </div>
          <button class="btn btn-primary btn-sm" data-action="add-category">+ تصنيف مخصص</button>
        </div>

        <div class="tabs-row">
          <button type="button" class="tab-pill ${activeCatTab === 'expense' ? 'active' : ''}" data-cat-tab="expense">💸 تصنيفات المصروفات (${expenseCats.length})</button>
          <button type="button" class="tab-pill ${activeCatTab === 'income' ? 'active' : ''}" data-cat-tab="income">💰 تصنيفات الدخل (${incomeCats.length})</button>
        </div>

        <div class="cat-order-list">
          ${shownCats
            .map(
              (c, idx) => `
              <div class="cat-order-row" style="border-right:4px solid ${escapeHtml(c.color || '#6366f1')}">
                <div style="display:flex;align-items:center;gap:8px;min-width:0;flex:1">
                  <span style="font-size:18px">${escapeHtml(c.icon)}</span>
                  <span style="font-weight:700;font-size:14px;overflow-wrap:anywhere">${escapeHtml(c.name)}</span>
                </div>
                <div style="display:flex;align-items:center;gap:4px;flex-shrink:0">
                  <button type="button" class="icon-btn cat-act-btn" data-move-cat-up="${escapeHtml(c.id)}" ${idx === 0 ? 'disabled' : ''} title="نقل لأعلى">⬆️</button>
                  <button type="button" class="icon-btn cat-act-btn" data-move-cat-down="${escapeHtml(c.id)}" ${idx === shownCats.length - 1 ? 'disabled' : ''} title="نقل لأسفل">⬇️</button>
                  <button type="button" class="icon-btn cat-act-btn" data-edit-cat="${escapeHtml(c.id)}" title="تعديل التصنيف">✏️</button>
                  <button type="button" class="icon-btn cat-act-btn" style="color:var(--danger)" data-del-cat="${escapeHtml(c.id)}" title="حذف التصنيف">✕</button>
                </div>
              </div>`
            )
            .join('')}
        </div>
      </div>`;
      })()}
    </div>
  `;
}

/* ==================== MODALS ==================== */

export function openTransactionModal(ctx, initialType = 'expense', editTx = null, opts = {}) {
  const { state, refresh } = ctx;
  const linkedSubObj =
    opts.subscription ||
    (editTx?.subscriptionId
      ? (state.settings?.subscriptions || []).find((s) => s.id === editTx.subscriptionId)
      : null);
  const linkedSubId = editTx?.subscriptionId || opts.subscription?.id || '';
  let currentType = editTx ? editTx.type : linkedSubObj ? 'expense' : initialType;
  let receiptDataUrl = editTx?.receiptImage || '';
  const contacts = state.contacts || [];
  const defaultDebtDir = editTx?.debtDirection || opts.debtDirection || 'lend';
  const defaultContactId = editTx?.contactId || opts.contactId || contacts[0]?.id || '';
  const defaultAmount = editTx?.amount ?? (linkedSubObj ? linkedSubObj.amount : '');
  const fallbackDefaultWallet = getDefaultWalletId(state);
  const defaultWalletId = editTx
    ? (editTx.walletId ?? '')
    : linkedSubObj?.walletId || fallbackDefaultWallet;
  const defaultToWalletId =
    editTx?.toWalletId ||
    state.wallets.find((w) => w.id !== defaultWalletId)?.id ||
    fallbackDefaultWallet;
  const defaultCategoryId =
    editTx?.categoryId || linkedSubObj?.categoryId || 'exp_subscriptions';
  const defaultNote = editTx?.note ?? (linkedSubObj ? linkedSubObj.name : '');
  const defaultTime = editTx ? editTx.time || '' : currentTimeHHMM();

  const buildCategoryOptions = (type) =>
    state.categories
      .filter((c) => c.type === type)
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${defaultCategoryId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`
      )
      .join('');

  const walletOptions = (selectedId, allowEmpty = false) =>
    `${allowEmpty ? `<option value="" ${!selectedId ? 'selected' : ''}>📁 بدون محفظة / أرشيف سابق</option>` : ''}` +
    state.wallets
      .map((w) => `<option value="${escapeHtml(w.id)}" ${selectedId === w.id ? 'selected' : ''}>${escapeHtml(w.icon)} ${escapeHtml(w.name)} (${escapeHtml(w.currency)})</option>`)
      .join('');

  const buildContactOptions = (list, selectedId) => {
    if (!list.length) return `<option value="">-- أضف جهة اتصال أولاً --</option>`;
    return list
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${selectedId === c.id ? 'selected' : ''}>👤 ${escapeHtml(c.name)}${c.phone ? ` (${escapeHtml(c.phone)})` : ''}</option>`
      )
      .join('');
  };

  const html = `
    <form id="tx-form">
      <div class="segmented" id="tx-type-seg">
        <button type="button" data-t="expense" class="${currentType === 'expense' ? 'active exp' : ''}">مصروف</button>
        <button type="button" data-t="income" class="${currentType === 'income' ? 'active inc' : ''}">دخل</button>
        <button type="button" data-t="transfer" class="${currentType === 'transfer' ? 'active trf' : ''}">تحويل</button>
        <button type="button" data-t="debt" class="${currentType === 'debt' ? 'active dbt' : ''}">🤝 دين / سلفة</button>
      </div>

      ${
        linkedSubObj
          ? `
          <div style="padding:10px 12px;border-radius:12px;background:var(--accent-soft);border:1px solid var(--border);margin-bottom:14px">
            <div style="font-weight:700;font-size:13px;margin-bottom:${!editTx && opts.subscription ? '8px' : '0'}">
              ${escapeHtml(linkedSubObj.icon || '🔄')} دفعة مرتبطة باشتراك: <strong>${escapeHtml(linkedSubObj.name)}</strong>
            </div>
            ${
              !editTx && opts.subscription
                ? `<label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px">
                    <input type="checkbox" id="tx-sub-advance" checked />
                    <span>تقديم موعد الدفع القادم تلقائياً لدورة جديدة (${escapeHtml(SUB_CYCLE_LABELS[linkedSubObj.cycle] || 'شهري')})</span>
                  </label>
                  <div id="tx-sub-advance-options" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;flex-direction:column;gap:6px">
                    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px">
                      <input type="radio" name="tx-sub-basis" value="due" checked />
                      <span>على أساس الموعد الأصلي للاشتراك (${escapeHtml(linkedSubObj.nextDueDate || todayISO())})</span>
                    </label>
                    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:12px">
                      <input type="radio" name="tx-sub-basis" value="payment" />
                      <span>على أساس تاريخ الدفع الفعلي</span>
                    </label>
                    <div id="tx-sub-next-preview" class="muted" style="font-size:12px;font-weight:700;color:var(--accent);margin-top:2px"></div>
                  </div>`
                : ''
            }
          </div>`
          : ''
      }

      <div id="tx-debt-group" class="${currentType === 'debt' ? '' : 'hidden'}">
        <div class="form-group">
          <label class="form-label">اتجاه الدين *</label>
          <select class="select" id="tx-debt-dir">
            <option value="lend" ${defaultDebtDir === 'lend' ? 'selected' : ''}>أقرضت / أعطيت مبلغ (لي عنده — يخصم من المحفظة)</option>
            <option value="borrow" ${defaultDebtDir === 'borrow' ? 'selected' : ''}>استلفت / أخذت مبلغ (عليّ له — يضاف للمحفظة)</option>
            <option value="repay_in" ${defaultDebtDir === 'repay_in' ? 'selected' : ''}>استلمت سداد دين (منه — يضاف للمحفظة)</option>
            <option value="repay_out" ${defaultDebtDir === 'repay_out' ? 'selected' : ''}>سددت دين (له — يخصم من المحفظة)</option>
          </select>
        </div>

        <div class="form-group">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <label class="form-label" style="margin:0">جهة الاتصال *</label>
            <button type="button" class="btn btn-soft btn-sm" id="tx-toggle-quick-contact">+ جهة اتصال جديدة</button>
          </div>
          <input type="search" class="input" id="tx-debt-contact-search" placeholder="🔍 بحث سريع في جهات الاتصال..." style="margin-bottom:6px" />
          <select class="select" id="tx-debt-contact">
            ${buildContactOptions(contacts, defaultContactId)}
          </select>
        </div>

        <div id="tx-quick-contact-box" class="hidden" style="padding:12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;margin-bottom:14px">
          <div style="font-weight:700;font-size:13px;margin-bottom:8px">إضافة جهة اتصال سريعة</div>
          <div class="form-row">
            <div class="form-group" style="margin-bottom:8px">
              <input class="input" id="tx-qc-name" placeholder="الاسم *" />
            </div>
            <div class="form-group" style="margin-bottom:8px">
              <input type="tel" class="input" id="tx-qc-phone" placeholder="الهاتف (اختياري)" />
            </div>
          </div>
          <div style="display:flex;gap:8px;justify-content:flex-end">
            <button type="button" class="btn btn-outline btn-sm" id="tx-qc-cancel">إلغاء</button>
            <button type="button" class="btn btn-primary btn-sm" id="tx-qc-save">حفظ واختيار</button>
          </div>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" required class="input" id="tx-amount" placeholder="0.00" value="${defaultAmount}" />
        </div>
        <div class="form-group">
          <label class="form-label">التاريخ *</label>
          <input type="date" required class="input" id="tx-date" value="${editTx?.date || todayISO()}" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">الوقت (اختياري)</label>
          <input type="time" class="input" id="tx-time" value="${escapeHtml(defaultTime)}" />
        </div>
        <div class="form-group">
          <label class="form-label" id="tx-wallet-label">${currentType === 'transfer' ? 'من محفظة' : 'المحفظة'}</label>
          <select class="select" id="tx-wallet">${walletOptions(defaultWalletId, currentType === 'debt')}</select>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group ${currentType === 'transfer' ? '' : 'hidden'}" id="tx-towallet-group">
          <label class="form-label">إلى محفظة</label>
          <select class="select" id="tx-towallet">${walletOptions(defaultToWalletId)}</select>
        </div>
        <div class="form-group ${currentType === 'transfer' || currentType === 'debt' ? 'hidden' : ''}" id="tx-cat-group">
          <label class="form-label">التصنيف</label>
          <select class="select" id="tx-category">${buildCategoryOptions(currentType === 'income' ? 'income' : 'expense')}</select>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">ملاحظة</label>
          <input type="text" class="input" id="tx-note" placeholder="مثلاً: غداء، سلفة، فاتورة كهرباء..." value="${escapeHtml(defaultNote)}" />
        </div>
        <div class="form-group ${currentType === 'debt' ? 'hidden' : ''}" id="tx-person-group">
          <label class="form-label">الشخص / الجهة (اختياري)</label>
          <input type="text" class="input" id="tx-person" placeholder="اسم الشخص أو المتجر" value="${escapeHtml(editTx?.personName || '')}" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">📎 إرفاق صورة الفاتورة (اختياري)</label>
        <input type="file" accept="image/*" capture="environment" class="input" id="tx-receipt-file" />
        <div id="tx-receipt-preview-wrap">
          ${
            receiptDataUrl
              ? `<img src="${escapeHtml(receiptDataUrl)}" class="receipt-preview" /><br/><button type="button" class="btn btn-danger btn-sm" style="margin-top:6px" id="remove-receipt-btn">حذف الصورة</button>`
              : ''
          }
        </div>
      </div>

      <div class="form-group" style="padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <div style="font-weight:700;font-size:12px;margin-bottom:8px" class="muted">خيارات متقدمة (مستقلة عن بعضها)</div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;margin-bottom:6px">
          <input type="checkbox" id="tx-ex-bal" ${editTx?.excludeFromBalance ? 'checked' : ''} />
          <span>🚫 عدم التأثير على رصيد المحفظة</span>
        </label>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="tx-ex-stats" ${editTx?.excludeFromStats ? 'checked' : ''} />
          <span>📊 عدم التأثير على إحصائيات الشهر</span>
        </label>
      </div>

      <button type="submit" class="btn btn-primary btn-full">${editTx ? 'حفظ التعديلات' : 'حفظ المعاملة'}</button>
    </form>
  `;

  openModal(editTx ? 'تعديل معاملة' : 'إضافة معاملة جديدة', html, (body) => {
    let localContacts = [...contacts];
    const seg = body.querySelector('#tx-type-seg');
    const catGroup = body.querySelector('#tx-cat-group');
    const toWGroup = body.querySelector('#tx-towallet-group');
    const debtGroup = body.querySelector('#tx-debt-group');
    const personGroup = body.querySelector('#tx-person-group');
    const walletLabel = body.querySelector('#tx-wallet-label');
    const walletSelect = body.querySelector('#tx-wallet');
    const exBalChk = body.querySelector('#tx-ex-bal');
    const catSelect = body.querySelector('#tx-category');
    const debtContactSelect = body.querySelector('#tx-debt-contact');
    const debtContactSearch = body.querySelector('#tx-debt-contact-search');
    const qcBox = body.querySelector('#tx-quick-contact-box');

    if (walletSelect && exBalChk) {
      walletSelect.addEventListener('change', () => {
        if (currentType === 'debt' && !walletSelect.value) {
          exBalChk.checked = true;
        }
      });
      exBalChk.addEventListener('change', () => {
        if (currentType === 'debt' && !exBalChk.checked && !walletSelect.value) {
          walletSelect.value = fallbackDefaultWallet;
        }
      });
    }

    if (debtContactSearch) {
      debtContactSearch.addEventListener('input', () => {
        const q = debtContactSearch.value.trim().toLowerCase();
        const matches = q
          ? localContacts.filter((c) =>
              `${c.name || ''} ${c.familyName || ''} ${c.phone || ''} ${c.relationDesc || ''}`
                .toLowerCase()
                .includes(q)
            )
          : localContacts;
        debtContactSelect.innerHTML = buildContactOptions(matches, debtContactSelect.value);
      });
    }

    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-t]');
      if (!btn) return;
      currentType = btn.dataset.t;
      seg.querySelectorAll('button').forEach((b) => (b.className = ''));
      const cls =
        currentType === 'expense'
          ? 'exp'
          : currentType === 'income'
            ? 'inc'
            : currentType === 'debt'
              ? 'dbt'
              : 'trf';
      btn.className = `active ${cls}`;

      if (currentType === 'transfer') {
        catGroup.classList.add('hidden');
        debtGroup.classList.add('hidden');
        toWGroup.classList.remove('hidden');
        personGroup.classList.remove('hidden');
        walletLabel.textContent = 'من محفظة';
        walletSelect.innerHTML = walletOptions(walletSelect.value || fallbackDefaultWallet, false);
      } else if (currentType === 'debt') {
        catGroup.classList.add('hidden');
        toWGroup.classList.add('hidden');
        personGroup.classList.add('hidden');
        debtGroup.classList.remove('hidden');
        walletLabel.textContent = 'المحفظة';
        walletSelect.innerHTML = walletOptions(
          exBalChk.checked && !walletSelect.value ? '' : walletSelect.value || fallbackDefaultWallet,
          true
        );
      } else {
        debtGroup.classList.add('hidden');
        toWGroup.classList.add('hidden');
        catGroup.classList.remove('hidden');
        personGroup.classList.remove('hidden');
        walletLabel.textContent = 'المحفظة';
        walletSelect.innerHTML = walletOptions(walletSelect.value || fallbackDefaultWallet, false);
        catSelect.innerHTML = buildCategoryOptions(currentType);
      }
    });

    body.querySelector('#tx-toggle-quick-contact').addEventListener('click', () => {
      qcBox.classList.toggle('hidden');
      if (!qcBox.classList.contains('hidden')) {
        body.querySelector('#tx-qc-name').focus();
      }
    });
    body.querySelector('#tx-qc-cancel').addEventListener('click', () => {
      qcBox.classList.add('hidden');
    });
    body.querySelector('#tx-qc-save').addEventListener('click', async () => {
      const name = body.querySelector('#tx-qc-name').value.trim();
      const phone = body.querySelector('#tx-qc-phone').value.trim();
      if (!name) {
        showToast('أدخل اسم جهة الاتصال');
        return;
      }
      const newContact = {
        id: uid('cnt'),
        name,
        phone,
        note: '',
        createdAt: new Date().toISOString()
      };
      await db.put('contacts', newContact);
      localContacts.push(newContact);
      localContacts.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
      debtContactSelect.innerHTML = buildContactOptions(localContacts, newContact.id);
      body.querySelector('#tx-qc-name').value = '';
      body.querySelector('#tx-qc-phone').value = '';
      qcBox.classList.add('hidden');
      showToast('تمت إضافة جهة الاتصال ✓');
    });

    const previewWrap = body.querySelector('#tx-receipt-preview-wrap');
    const bindRemove = () => {
      const rmBtn = previewWrap.querySelector('#remove-receipt-btn');
      if (rmBtn) {
        rmBtn.onclick = () => {
          receiptDataUrl = '';
          previewWrap.innerHTML = '';
        };
      }
    };
    bindRemove();

    // Live subscription next-due-date preview & toggle
    const subAdvChk = body.querySelector('#tx-sub-advance');
    const subAdvOptions = body.querySelector('#tx-sub-advance-options');
    const subNextPreview = body.querySelector('#tx-sub-next-preview');
    const txDateInput = body.querySelector('#tx-date');
    if (subAdvChk && subAdvOptions && subNextPreview && opts.subscription) {
      const updateSubPreview = () => {
        subAdvOptions.classList.toggle('hidden', !subAdvChk.checked);
        if (!subAdvChk.checked) return;
        const basis = body.querySelector('input[name="tx-sub-basis"]:checked')?.value || 'due';
        const payDate = txDateInput?.value || todayISO();
        const baseDate = basis === 'payment' ? payDate : (opts.subscription.nextDueDate || payDate);
        const computedNext = advanceSubscriptionDate(baseDate, opts.subscription.cycle);
        subNextPreview.textContent = `الموعد القادم سيصبح: ${computedNext}`;
      };
      subAdvChk.addEventListener('change', updateSubPreview);
      body.querySelectorAll('input[name="tx-sub-basis"]').forEach((r) => {
        r.addEventListener('change', updateSubPreview);
      });
      if (txDateInput) txDateInput.addEventListener('change', updateSubPreview);
      updateSubPreview();
    }

    body.querySelector('#tx-receipt-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        receiptDataUrl = await compressReceiptImage(file);
        previewWrap.innerHTML = `<img src="${escapeHtml(receiptDataUrl)}" class="receipt-preview" /><br/><button type="button" class="btn btn-danger btn-sm" style="margin-top:6px" id="remove-receipt-btn">حذف الصورة</button>`;
        bindRemove();
      } catch {
        showToast('تعذر قراءة الصورة');
      }
    });

    body.querySelector('#tx-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amount = Number(body.querySelector('#tx-amount').value);
      const date = body.querySelector('#tx-date').value;
      const time = body.querySelector('#tx-time').value || '';
      const walletId = body.querySelector('#tx-wallet').value;
      const toWalletId = body.querySelector('#tx-towallet').value;
      const categoryId = body.querySelector('#tx-category').value;
      const note = body.querySelector('#tx-note').value.trim();
      const personName = body.querySelector('#tx-person').value.trim();
      const excludeFromBalance = body.querySelector('#tx-ex-bal').checked;
      const excludeFromStats = body.querySelector('#tx-ex-stats').checked;

      if (currentType === 'transfer' && walletId === toWalletId) {
        showToast('اختر محفظة مختلفة للتحويل إليها');
        return;
      }

      const txId = editTx ? editTx.id : uid('tx');

      if (currentType === 'debt') {
        const contactId = debtContactSelect.value;
        const contact = localContacts.find((c) => c.id === contactId);
        if (!contact) {
          showToast('اختر جهة اتصال أو أضف جهة اتصال جديدة أولاً');
          return;
        }
        const finalWalletId = walletId ? walletId : null;
        if (!finalWalletId && !excludeFromBalance) {
          showToast('اختر محفظة أو فعّل خيار «عدم التأثير على رصيد المحفظة» للأرشيف');
          return;
        }
        const debtDirection = body.querySelector('#tx-debt-dir').value;
        const debtId = editTx?.linkedDebtId || uid('d');
        const existingDebt = editTx?.linkedDebtId ? await db.get('debts', editTx.linkedDebtId) : null;
        const walletObj = finalWalletId ? state.wallets.find((w) => w.id === finalWalletId) : null;

        const txItem = {
          id: txId,
          type: 'debt',
          debtDirection,
          contactId: contact.id,
          linkedDebtId: debtId,
          amount,
          date,
          time,
          walletId: finalWalletId,
          toWalletId: null,
          categoryId: null,
          note,
          personName: contact.name,
          excludeFromBalance,
          excludeFromStats,
          receiptImage: receiptDataUrl || '',
          createdAt: editTx?.createdAt || new Date().toISOString()
        };

        const debtItem = {
          id: debtId,
          contactId: contact.id,
          linkedTxId: txId,
          debtDirection,
          type: debtDirection === 'lend' || debtDirection === 'repay_out' ? 'owed_to_me' : 'i_owe',
          personName: contact.name,
          phone: contact.phone || '',
          totalAmount: amount,
          paidAmount: 0,
          currency: walletObj?.currency || state.settings.defaultCurrency,
          startDate: date,
          startTime: time,
          dueDate: existingDebt?.dueDate || '',
          note,
          payments: existingDebt?.payments || [],
          status: 'active'
        };

        await db.put('transactions', txItem);
        await db.put('debts', debtItem);
        closeModal();
        showToast(editTx ? 'تم تحديث معاملة الدين والدفتر بنجاح 🤝' : 'تم تسجيل الدين وربطه بكشف الحساب 🤝');
        await refresh();
        if (opts.onAfterSave) opts.onAfterSave(contact.id);
        return;
      }

      // If previously a linked debt transaction and changed to expense/income/transfer, clean up linked debt
      if (editTx?.linkedDebtId) {
        await db.delete('debts', editTx.linkedDebtId);
      }

      const item = {
        id: txId,
        type: currentType,
        amount,
        date,
        time,
        walletId,
        toWalletId: currentType === 'transfer' ? toWalletId : null,
        categoryId: currentType === 'transfer' ? null : categoryId,
        note,
        personName,
        excludeFromBalance,
        excludeFromStats,
        receiptImage: receiptDataUrl || '',
        createdAt: editTx?.createdAt || new Date().toISOString()
      };
      if (linkedSubId && currentType === 'expense') {
        item.subscriptionId = linkedSubId;
      }

      await db.put('transactions', item);

      // Advance subscription nextDueDate if paying a subscription and checkbox is checked
      const advanceChk = body.querySelector('#tx-sub-advance');
      if (!editTx && opts.subscription && advanceChk?.checked) {
        const subsList = Array.isArray(state.settings.subscriptions)
          ? [...state.settings.subscriptions]
          : [];
        const targetSub = subsList.find((s) => s.id === opts.subscription.id);
        if (targetSub) {
          const basis = body.querySelector('input[name="tx-sub-basis"]:checked')?.value || 'due';
          const baseDate = basis === 'payment' ? date : (targetSub.nextDueDate || date);
          targetSub.nextDueDate = advanceSubscriptionDate(baseDate, targetSub.cycle);
          state.settings.subscriptions = subsList;
          await db.put('settings', state.settings);
        }
      }

      closeModal();
      showToast(
        !editTx && opts.subscription
          ? 'تم تسجيل دفعة الاشتراك وتحديث الموعد القادم 🔄'
          : editTx
            ? 'تم تحديث المعاملة'
            : 'تمت إضافة المعاملة بنجاح'
      );
      await refresh();
      if (opts.onAfterSave) opts.onAfterSave(linkedSubId || txId);
    });
  });
}

export function openWalletModal(ctx, editWallet = null) {
  const { state, refresh } = ctx;
  const html = `
    <form id="wallet-form">
      <div class="form-group">
        <label class="form-label">اسم المحفظة *</label>
        <input required class="input" id="w-name" placeholder="مثلاً: محفظتي، بنك CIB، فودافون كاش" value="${escapeHtml(editWallet?.name || '')}" />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع</label>
          <select class="select" id="w-type">
            ${WALLET_TYPES.map((t) => `<option value="${t.id}" ${editWallet?.type === t.id ? 'selected' : ''}>${t.icon} ${t.name}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">العملة</label>
          <select class="select" id="w-currency">
            ${CURRENCIES.map((c) => `<option value="${c.code}" ${(editWallet?.currency || state.settings.defaultCurrency) === c.code ? 'selected' : ''}>${c.name} (${c.symbol})</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">الرصيد الافتتاحي</label>
          <input type="number" step="any" class="input" id="w-bal" value="${editWallet?.initialBalance ?? 0}" />
        </div>
        <div class="form-group">
          <label class="form-label">لون البطاقة</label>
          <input type="color" class="input" style="height:42px;padding:4px" id="w-color" value="${editWallet?.color || '#10b981'}" />
        </div>
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="w-exclude-total" ${editWallet?.excludeFromTotal ? 'checked' : ''} />
          <span>🙈 استبعاد رصيد هذه المحفظة من «إجمالي الرصيد» في الشاشة الرئيسية</span>
        </label>
      </div>
      <button type="submit" class="btn btn-primary btn-full">${editWallet ? 'حفظ التعديلات' : 'إضافة المحفظة'}</button>
    </form>
  `;
  openModal(editWallet ? 'تعديل محفظة' : 'إضافة محفظة جديدة', html, (body) => {
    body.querySelector('#wallet-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const type = body.querySelector('#w-type').value;
      const icon = WALLET_TYPES.find((t) => t.id === type)?.icon || '👛';
      const item = {
        id: editWallet ? editWallet.id : uid('w'),
        name: body.querySelector('#w-name').value.trim(),
        type,
        icon,
        currency: body.querySelector('#w-currency').value,
        initialBalance: Number(body.querySelector('#w-bal').value) || 0,
        color: body.querySelector('#w-color').value,
        excludeFromTotal: body.querySelector('#w-exclude-total').checked,
        createdAt: editWallet?.createdAt || new Date().toISOString()
      };
      await db.put('wallets', item);
      closeModal();
      showToast('تم حفظ المحفظة');
      await refresh();
    });
  });
}

export function openBudgetModal(ctx, editBudget = null) {
  const { state, selectedMonth, refresh } = ctx;
  const expCats = state.categories.filter((c) => c.type === 'expense');
  const html = `
    <form id="budget-form">
      <div class="form-group">
        <label class="form-label">التصنيف *</label>
        <select class="select" id="b-cat">
          ${expCats.map((c) => `<option value="${c.id}" ${editBudget?.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">الحد الشهري (${getCurrencySymbol(state.settings.defaultCurrency)}) *</label>
          <input type="number" step="any" min="1" required class="input" id="b-limit" value="${editBudget?.limitAmount ?? ''}" />
        </div>
        <div class="form-group">
          <label class="form-label">نسبة التنبيه (%)</label>
          <input type="number" min="50" max="100" class="input" id="b-alert" value="${editBudget?.alertThresholdPct ?? 80}" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-full">حفظ الميزانية</button>
    </form>
  `;
  openModal(editBudget ? 'تعديل ميزانية' : `إضافة ميزانية (${getMonthLabel(selectedMonth)})`, html, (body) => {
    body.querySelector('#budget-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const item = {
        id: editBudget ? editBudget.id : uid('b'),
        categoryId: body.querySelector('#b-cat').value,
        month: editBudget ? editBudget.month : selectedMonth,
        limitAmount: Number(body.querySelector('#b-limit').value),
        alertThresholdPct: Number(body.querySelector('#b-alert').value) || 80
      };
      await db.put('budgets', item);
      closeModal();
      showToast('تم حفظ الميزانية');
      await refresh();
    });
  });
}

export function openContactModal(ctx, editContact = null, onSaved = null) {
  const { refresh } = ctx;
  const html = `
    <form id="contact-form">
      <div class="form-group">
        <label class="form-label">الاسم *</label>
        <input required class="input" id="cnt-name" placeholder="مثلاً: أحمد محمود، شركة التقسيط" value="${escapeHtml(editContact?.name || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label">رقم الهاتف (اختياري — لمشاركة واتساب)</label>
        <input type="tel" class="input" id="cnt-phone" placeholder="01xxxxxxxxx" value="${escapeHtml(editContact?.phone || '')}" />
      </div>
      <div class="form-group">
        <label class="form-label">ملاحظة (اختياري)</label>
        <input class="input" id="cnt-note" placeholder="صديق، عمل، مورد..." value="${escapeHtml(editContact?.note || '')}" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">${editContact ? 'حفظ التعديلات' : 'إضافة جهة الاتصال'}</button>
    </form>
  `;
  openModal(editContact ? 'تعديل جهة اتصال' : 'إضافة جهة اتصال جديدة', html, (body) => {
    body.querySelector('#contact-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const item = {
        ...(editContact || {}),
        id: editContact ? editContact.id : uid('cnt'),
        name: body.querySelector('#cnt-name').value.trim(),
        phone: body.querySelector('#cnt-phone').value.trim(),
        note: body.querySelector('#cnt-note').value.trim(),
        createdAt: editContact?.createdAt || new Date().toISOString()
      };
      if (!item.name) return;
      await db.put('contacts', item);

      // Keep personName / phone in sync on linked debts
      if (editContact) {
        const linked = (ctx.state.debts || []).filter((d) => d.contactId === item.id);
        for (const d of linked) {
          d.personName = item.name;
          d.phone = item.phone;
          await db.put('debts', d);
        }
      }

      closeModal();
      showToast(editContact ? 'تم تحديث جهة الاتصال' : 'تمت إضافة جهة الاتصال');
      await refresh();
      if (onSaved) onSaved(item);
    });
  });
}

export function openDebtModal(ctx, preselectedContactId = '', preselectedType = 'owed_to_me', onAfterSave = null) {
  const { state, refresh } = ctx;
  const contacts = state.contacts || [];
  const defaultWalletSync = Boolean(preselectedContactId);

  const buildContactOptions = (list, selectedId) => {
    if (!list.length) return `<option value="">-- أضف جهة اتصال أولاً --</option>`;
    return list
      .map(
        (c) =>
          `<option value="${escapeHtml(c.id)}" ${selectedId === c.id ? 'selected' : ''}>👤 ${escapeHtml(c.name)}${c.phone ? ` (${escapeHtml(c.phone)})` : ''}</option>`
      )
      .join('');
  };

  const html = `
    <form id="debt-form">
      <div class="form-group">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
          <label class="form-label" style="margin:0">جهة الاتصال *</label>
          <button type="button" class="btn btn-soft btn-sm" id="toggle-quick-contact">+ جهة اتصال جديدة</button>
        </div>
        <input type="search" class="input" id="d-contact-filter" placeholder="🔍 بحث سريع في جهات الاتصال..." style="margin-bottom:6px" />
        <select required class="select" id="d-contact">
          ${buildContactOptions(contacts, preselectedContactId || contacts[0]?.id || '')}
        </select>
      </div>

      <div id="quick-contact-box" class="hidden" style="padding:12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;margin-bottom:14px">
        <div style="font-weight:700;font-size:13px;margin-bottom:8px">إضافة جهة اتصال سريعة</div>
        <div class="form-row">
          <div class="form-group" style="margin-bottom:8px">
            <input class="input" id="qc-name" placeholder="الاسم *" />
          </div>
          <div class="form-group" style="margin-bottom:8px">
            <input type="tel" class="input" id="qc-phone" placeholder="الهاتف (اختياري)" />
          </div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-outline btn-sm" id="qc-cancel">إلغاء</button>
          <button type="button" class="btn btn-primary btn-sm" id="qc-save">حفظ واختيار</button>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع *</label>
          <select class="select" id="d-type">
            <option value="owed_to_me" ${preselectedType === 'owed_to_me' ? 'selected' : ''}>أعطيته / لي (مستحقات)</option>
            <option value="i_owe" ${preselectedType === 'i_owe' ? 'selected' : ''}>أخذت منه / عليّ (دين أو قسط)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" required class="input" id="d-total" placeholder="0.00" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">التاريخ *</label>
          <input type="date" required class="input" id="d-start" value="${todayISO()}" />
        </div>
        <div class="form-group">
          <label class="form-label">تاريخ الاستحقاق (اختياري)</label>
          <input type="date" class="input" id="d-due" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المدفوع مسبقاً (اختياري)</label>
          <input type="number" step="any" min="0" class="input" id="d-paid" value="0" />
        </div>
        <div class="form-group">
          <label class="form-label">ملاحظة</label>
          <input class="input" id="d-note" placeholder="سبب العملية أو تفاصيل القسط" />
        </div>
      </div>

      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="d-wallet-sync" ${defaultWalletSync ? 'checked' : ''} />
          <span>تسجيلها أيضاً كمعاملة في المحفظة</span>
        </label>
      </div>
      <div class="form-group ${defaultWalletSync ? '' : 'hidden'}" id="d-wallet-group">
        <label class="form-label">المحفظة</label>
        <select class="select" id="d-wallet">
          ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.icon)} ${escapeHtml(w.name)}</option>`).join('')}
        </select>
      </div>

      <button type="submit" class="btn btn-primary btn-full">حفظ العملية</button>
    </form>
  `;

  openModal('إضافة عملية / دين جديد', html, (body) => {
    let localContacts = [...contacts];
    const contactSelect = body.querySelector('#d-contact');
    const filterInput = body.querySelector('#d-contact-filter');
    const qcBox = body.querySelector('#quick-contact-box');
    const walletSyncChk = body.querySelector('#d-wallet-sync');
    const walletGroup = body.querySelector('#d-wallet-group');

    walletSyncChk.addEventListener('change', () => {
      walletGroup.classList.toggle('hidden', !walletSyncChk.checked);
    });

    filterInput.addEventListener('input', () => {
      const q = filterInput.value.trim().toLowerCase();
      const filteredList = q
        ? localContacts.filter(
            (c) =>
              (c.name || '').toLowerCase().includes(q) ||
              (c.phone || '').toLowerCase().includes(q)
          )
        : localContacts;
      const prev = contactSelect.value;
      contactSelect.innerHTML = buildContactOptions(filteredList, prev);
    });

    body.querySelector('#toggle-quick-contact').addEventListener('click', () => {
      qcBox.classList.toggle('hidden');
      if (!qcBox.classList.contains('hidden')) {
        body.querySelector('#qc-name').focus();
      }
    });

    body.querySelector('#qc-cancel').addEventListener('click', () => {
      qcBox.classList.add('hidden');
    });

    body.querySelector('#qc-save').addEventListener('click', async () => {
      const name = body.querySelector('#qc-name').value.trim();
      const phone = body.querySelector('#qc-phone').value.trim();
      if (!name) {
        showToast('أدخل اسم جهة الاتصال');
        return;
      }
      const newContact = {
        id: uid('cnt'),
        name,
        phone,
        note: '',
        createdAt: new Date().toISOString()
      };
      await db.put('contacts', newContact);
      localContacts.push(newContact);
      localContacts.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ar'));
      filterInput.value = '';
      contactSelect.innerHTML = buildContactOptions(localContacts, newContact.id);
      body.querySelector('#qc-name').value = '';
      body.querySelector('#qc-phone').value = '';
      qcBox.classList.add('hidden');
      showToast('تمت إضافة جهة الاتصال ✓');
    });

    body.querySelector('#debt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const contactId = contactSelect.value;
      const contact = localContacts.find((c) => c.id === contactId);
      if (!contact) {
        showToast('اختر جهة اتصال أو أضف جهة اتصال جديدة أولاً');
        return;
      }

      const type = body.querySelector('#d-type').value;
      const totalAmount = Number(body.querySelector('#d-total').value);
      const paidAmount = Math.min(totalAmount, Math.max(0, Number(body.querySelector('#d-paid').value) || 0));
      const startDate = body.querySelector('#d-start').value || todayISO();
      const dueDate = body.querySelector('#d-due').value;
      const note = body.querySelector('#d-note').value.trim();

      const debtId = uid('d');
      const debtDirection = type === 'owed_to_me' ? 'lend' : 'borrow';
      const walletId = walletSyncChk.checked ? body.querySelector('#d-wallet').value : '';
      const linkedTxId = walletSyncChk.checked && walletId ? uid('tx') : '';

      const item = {
        id: debtId,
        contactId: contact.id,
        linkedTxId,
        debtDirection,
        type,
        personName: contact.name,
        phone: contact.phone || '',
        totalAmount,
        paidAmount,
        currency: state.settings.defaultCurrency,
        startDate,
        dueDate,
        note,
        payments: [],
        status: paidAmount >= totalAmount ? 'settled' : 'active'
      };
      await db.put('debts', item);

      if (linkedTxId && walletId) {
        await db.put('transactions', {
          id: linkedTxId,
          type: 'debt',
          debtDirection,
          contactId: contact.id,
          linkedDebtId: debtId,
          amount: totalAmount,
          walletId,
          toWalletId: null,
          categoryId: null,
          date: startDate,
          personName: contact.name,
          note:
            note ||
            (type === 'owed_to_me'
              ? `مبلغ أُعطي لـ ${contact.name}`
              : `مبلغ أُخذ من ${contact.name}`),
          createdAt: new Date().toISOString()
        });
      }

      closeModal();
      showToast('تمت إضافة العملية بنجاح');
      await refresh();
      if (onAfterSave) onAfterSave(contact.id);
    });
  });
}

export function openContactPaymentModal(ctx, contactId, onAfterSave = null) {
  const { state, refresh } = ctx;
  const contact = (state.contacts || []).find((c) => c.id === contactId);
  if (!contact) return;

  const ledger = computeContactLedger(contact, state);
  const currency = state.settings.defaultCurrency || 'EGP';
  const defaultDir = ledger.net < 0 ? 'paid' : 'received';
  const defaultAmt = Math.abs(ledger.net) > 0 ? Math.abs(ledger.net) : '';

  const html = `
    <form id="contact-pay-form">
      <p class="muted" style="margin-top:0">
        تسجيل دفعة سداد مع <strong>${escapeHtml(contact.name)}</strong>
      </p>
      <div class="form-group">
        <label class="form-label">اتجاه السداد *</label>
        <select class="select" id="cp-dir">
          <option value="received" ${defaultDir === 'received' ? 'selected' : ''}>استلمت منه سداد (يخصم من «لي»)</option>
          <option value="paid" ${defaultDir === 'paid' ? 'selected' : ''}>دفعت له سداد (يخصم من «عليّ»)</option>
        </select>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">مبلغ السداد (${getCurrencySymbol(currency)}) *</label>
          <input type="number" step="any" min="0.01" required class="input" id="cp-amount" value="${defaultAmt}" />
        </div>
        <div class="form-group">
          <label class="form-label">التاريخ *</label>
          <input type="date" required class="input" id="cp-date" value="${todayISO()}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">ملاحظة (اختياري)</label>
        <input class="input" id="cp-note" placeholder="مثلاً: دفعة نقدية، تحويل إنستاباي..." />
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="cp-sync" checked />
          <span>تسجيلها أيضاً كمعاملة في المحفظة</span>
        </label>
      </div>
      <div class="form-group" id="cp-wallet-group">
        <label class="form-label">المحفظة</label>
        <select class="select" id="cp-wallet">
          ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.icon)} ${escapeHtml(w.name)}</option>`).join('')}
        </select>
      </div>
      <button type="submit" class="btn btn-primary btn-full">تأكيد السداد</button>
    </form>
  `;

  openModal('تسجيل سداد', html, (body) => {
    const syncChk = body.querySelector('#cp-sync');
    const wGroup = body.querySelector('#cp-wallet-group');
    syncChk.addEventListener('change', () => {
      wGroup.classList.toggle('hidden', !syncChk.checked);
    });

    body.querySelector('#contact-pay-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const dir = body.querySelector('#cp-dir').value; // received | paid
      const amt = Number(body.querySelector('#cp-amount').value);
      const date = body.querySelector('#cp-date').value || todayISO();
      const note = body.querySelector('#cp-note').value.trim();
      const syncWallet = syncChk.checked;
      const walletId = body.querySelector('#cp-wallet').value;

      const debtDirection = dir === 'received' ? 'repay_in' : 'repay_out';
      const debtId = uid('d');
      const linkedTxId = syncWallet && walletId ? uid('tx') : '';

      await db.put('debts', {
        id: debtId,
        contactId: contact.id,
        linkedTxId,
        debtDirection,
        type: dir === 'received' ? 'i_owe' : 'owed_to_me',
        personName: contact.name,
        phone: contact.phone || '',
        totalAmount: amt,
        paidAmount: 0,
        currency,
        startDate: date,
        dueDate: '',
        note: note || (dir === 'received' ? 'سداد مستلم' : 'سداد مدفوع'),
        payments: [],
        status: 'active'
      });

      if (linkedTxId && walletId) {
        await db.put('transactions', {
          id: linkedTxId,
          type: 'debt',
          debtDirection,
          contactId: contact.id,
          linkedDebtId: debtId,
          amount: amt,
          walletId,
          toWalletId: null,
          categoryId: null,
          date,
          personName: contact.name,
          note:
            note ||
            (dir === 'received'
              ? `سداد مستلم من ${contact.name}`
              : `سداد مدفوع لـ ${contact.name}`),
          createdAt: new Date().toISOString()
        });
      }

      closeModal();
      showToast('تم تسجيل السداد بنجاح 💵');
      await refresh();
      if (onAfterSave) onAfterSave(contact.id);
    });
  });
}

export function openContactStatementModal(ctx, contactId) {
  const { state, refresh } = ctx;
  const contact = (state.contacts || []).find((c) => c.id === contactId);
  if (!contact) return;

  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const ledger = computeContactLedger(contact, state);

  const netText =
    ledger.net > 0
      ? `لك عنده ${formatMoney(ledger.net, currency, hide)}`
      : ledger.net < 0
        ? `عليك له ${formatMoney(Math.abs(ledger.net), currency, hide)}`
        : 'الحساب خالص / مسدد ✅';
  const netCls = ledger.net > 0 ? 'text-inc' : ledger.net < 0 ? 'text-exp' : '';

  const html = `
    <div class="stack" style="gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:12px;background:var(--bg-elev);border-radius:14px;border:1px solid var(--border)">
        <div>
          <div style="font-weight:800;font-size:17px">👤 ${escapeHtml(contact.name)}</div>
          <div class="muted" style="font-size:12px">
            ${contact.phone ? `📞 ${escapeHtml(contact.phone)}` : 'بدون رقم هاتف'}
            ${contact.note ? ` • ${escapeHtml(contact.note)}` : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px">
          <button type="button" class="btn btn-outline btn-sm" id="stmt-edit-contact">✏️ تعديل</button>
          <button type="button" class="btn btn-danger btn-sm" id="stmt-del-contact">🗑️</button>
        </div>
      </div>

      <div class="ledger-summary-box">
        <div>
          <small class="muted">إجمالي «لي»</small>
          <strong class="text-inc">${formatMoney(ledger.owedToMeRemaining, currency, hide)}</strong>
        </div>
        <div>
          <small class="muted">إجمالي «عليّ»</small>
          <strong class="text-exp">${formatMoney(ledger.iOweRemaining, currency, hide)}</strong>
        </div>
        <div>
          <small class="muted">الصافي النهائي</small>
          <strong class="${netCls}">${netText}</strong>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:8px">
        <button type="button" class="btn btn-primary btn-sm" id="stmt-add-lend">➖ أقرضت / أعطيت (لي)</button>
        <button type="button" class="btn btn-danger btn-sm" id="stmt-add-borrow">➕ استلفت / أخذت (عليّ)</button>
        <button type="button" class="btn btn-soft btn-sm" id="stmt-add-repay-in">💵 استلمت سداد منه</button>
        <button type="button" class="btn btn-outline btn-sm" id="stmt-add-repay-out">💸 سددت له دين</button>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-whatsapp btn-sm" id="stmt-wa-share" style="flex:1">📲 مشاركة عبر واتساب</button>
        <button type="button" class="btn btn-outline btn-sm" id="stmt-copy-text">📋 نسخ النص</button>
      </div>

      <div>
        <div style="font-weight:700;font-size:14px;margin-bottom:8px">📋 سجل العمليات (${ledger.entries.length})</div>
        ${
          ledger.entries.length === 0
            ? `<div class="empty-state" style="padding:18px">لا توجد عمليات مسجلة لهذا الشخص بعد.</div>`
            : `<div class="tx-list">
                ${ledger.entries
                  .map((e) => {
                    const isPositive = e.kind === 'gave' || e.kind === 'paid_payment';
                    const badgeCls =
                      e.kind === 'gave'
                        ? 'badge-info'
                        : e.kind === 'took'
                          ? 'badge-danger'
                          : 'badge-ok';
                    return `
                      <div class="tx-item" style="padding:10px 12px">
                        <div class="tx-info">
                          <div class="tx-title" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                            <span class="badge ${badgeCls}" style="font-size:11px">${e.label}</span>
                            ${e.note ? `<span>${escapeHtml(e.note)}</span>` : ''}
                          </div>
                          <div class="tx-meta">
                            <span>📅 ${escapeHtml(e.date)}${e.time ? ` • 🕐 ${escapeHtml(e.time)}` : ''}</span>
                            ${e.walletLabel ? `<span>• ${escapeHtml(e.walletLabel)}</span>` : e.isArchive ? `<span class="badge badge-warn">📁 بدون محفظة / أرشيف</span>` : ''}
                            ${e.dueDate ? `<span>• استحقاق: ${escapeHtml(e.dueDate)}</span>` : ''}
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px">
                          <div class="tx-amount ${isPositive ? 'text-inc' : 'text-exp'}" style="font-size:14px">
                            ${formatMoney(e.amount, currency, hide)}
                          </div>
                          ${
                            e.linkedTxId
                              ? `<button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-stmt-edit-tx="${escapeHtml(e.linkedTxId)}" title="تعديل العملية">✏️</button>`
                              : ''
                          }
                          ${
                            e.canDelete
                              ? `<button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-stmt-del-debt="${escapeHtml(e.debtId)}" title="حذف العملية">🗑️</button>`
                              : ''
                          }
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;

  openModal(`كشف حساب — ${contact.name}`, html, (body) => {
    const reopen = (id) => openContactStatementModal(ctx, id || contact.id);

    body.querySelector('#stmt-edit-contact').addEventListener('click', () => {
      openContactModal(ctx, contact, (updated) => reopen(updated.id));
    });

    body.querySelector('#stmt-del-contact').addEventListener('click', async () => {
      const msg =
        ledger.debts.length > 0
          ? `سيتم حذف جهة الاتصال «${contact.name}» مع جميع عملياتها (${ledger.debts.length}). هل أنت متأكد؟`
          : `هل تريد حذف جهة الاتصال «${contact.name}»؟`;
      if (!confirm(msg)) return;
      for (const d of ledger.debts) {
        await deleteDebtWithLink(d.id);
      }
      await db.delete('contacts', contact.id);
      closeModal();
      showToast('تم حذف جهة الاتصال');
      await refresh();
    });

    body.querySelector('#stmt-add-lend').addEventListener('click', () => {
      openTransactionModal(ctx, 'debt', null, {
        contactId: contact.id,
        debtDirection: 'lend',
        onAfterSave: reopen
      });
    });

    body.querySelector('#stmt-add-borrow').addEventListener('click', () => {
      openTransactionModal(ctx, 'debt', null, {
        contactId: contact.id,
        debtDirection: 'borrow',
        onAfterSave: reopen
      });
    });

    body.querySelector('#stmt-add-repay-in').addEventListener('click', () => {
      openTransactionModal(ctx, 'debt', null, {
        contactId: contact.id,
        debtDirection: 'repay_in',
        onAfterSave: reopen
      });
    });

    body.querySelector('#stmt-add-repay-out').addEventListener('click', () => {
      openTransactionModal(ctx, 'debt', null, {
        contactId: contact.id,
        debtDirection: 'repay_out',
        onAfterSave: reopen
      });
    });

    body.querySelector('#stmt-wa-share').addEventListener('click', () => {
      openWhatsAppStatement(contact, ledger, currency);
    });

    body.querySelector('#stmt-copy-text').addEventListener('click', async () => {
      const text = buildWhatsAppStatementText(contact, ledger, currency);
      try {
        await navigator.clipboard.writeText(text);
        showToast('تم نسخ نص كشف الحساب 📋');
      } catch {
        showToast('تعذر النسخ التلقائي');
      }
    });

    body.querySelectorAll('[data-stmt-edit-tx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tx = (ctx.state.transactions || []).find((t) => t.id === btn.dataset.stmtEditTx);
        if (tx) openTransactionModal(ctx, 'debt', tx, { onAfterSave: reopen });
      });
    });

    body.querySelectorAll('[data-stmt-del-debt]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذه العملية من كشف الحساب (والمعاملة المرتبطة بها إن وجدت)؟')) return;
        await deleteDebtWithLink(btn.dataset.stmtDelDebt);
        showToast('تم حذف العملية');
        await refresh();
        reopen(contact.id);
      });
    });
  });
}

export function openDebtPaymentModal(ctx, debt) {
  const { state, refresh } = ctx;
  const remaining = Math.max(0, debt.totalAmount - (debt.paidAmount || 0));
  const html = `
    <form id="pay-debt-form">
      <p class="muted" style="margin-top:0">المتبقي لـ <strong>${escapeHtml(debt.personName)}</strong>: ${formatMoney(remaining, debt.currency || state.settings.defaultCurrency)}</p>
      <div class="form-group">
        <label class="form-label">مبلغ الدفعة *</label>
        <input type="number" step="any" min="0.01" max="${remaining}" required class="input" id="pd-amount" value="${remaining}" />
      </div>
      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="pd-sync" checked />
          <span>تسجيلها أيضاً كمعاملة في المحفظة</span>
        </label>
      </div>
      <div class="form-group" id="pd-wallet-group">
        <label class="form-label">المحفظة</label>
        <select class="select" id="pd-wallet">
          ${state.wallets.map((w) => `<option value="${w.id}">${w.icon} ${escapeHtml(w.name)}</option>`).join('')}
        </select>
      </div>
      <button type="submit" class="btn btn-primary btn-full">تأكيد الدفعة</button>
    </form>
  `;
  openModal('تسجيل دفعة سداد', html, (body) => {
    body.querySelector('#pay-debt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amt = Number(body.querySelector('#pd-amount').value);
      const sync = body.querySelector('#pd-sync').checked;
      const walletId = body.querySelector('#pd-wallet').value;

      debt.paidAmount = (debt.paidAmount || 0) + amt;
      debt.payments = debt.payments || [];
      debt.payments.push({ date: todayISO(), amount: amt });
      if (debt.paidAmount >= debt.totalAmount) debt.status = 'settled';
      await db.put('debts', debt);

      if (sync && walletId) {
        await db.put('transactions', {
          id: uid('tx'),
          type: debt.type === 'owed_to_me' ? 'income' : 'expense',
          amount: amt,
          walletId,
          categoryId: debt.type === 'owed_to_me' ? 'inc_refund' : 'exp_installments',
          date: todayISO(),
          personName: debt.personName,
          note: debt.type === 'owed_to_me' ? `استرداد مستحق من ${debt.personName}` : `سداد دفعة لـ ${debt.personName}`,
          createdAt: new Date().toISOString()
        });
      }

      closeModal();
      showToast('تم تسجيل الدفعة بنجاح');
      await refresh();
    });
  });
}

export function openGoalModal(ctx) {
  const { state, refresh } = ctx;
  const html = `
    <form id="goal-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">اسم الهدف *</label>
          <input required class="input" id="g-name" placeholder="مثلاً: شراء سيارة، صندوق طوارئ" />
        </div>
        <div class="form-group">
          <label class="form-label">الأيقونة</label>
          <input class="input" id="g-icon" value="🎯" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المبلغ المستهدف *</label>
          <input type="number" step="any" min="1" required class="input" id="g-target" />
        </div>
        <div class="form-group">
          <label class="form-label">المدخر حالياً</label>
          <input type="number" step="any" min="0" class="input" id="g-current" value="0" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">الموعد المستهدف</label>
          <input type="date" class="input" id="g-deadline" />
        </div>
        <div class="form-group">
          <label class="form-label">اللون</label>
          <input type="color" class="input" style="height:42px;padding:4px" id="g-color" value="#10b981" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-full">إنشاء الهدف</button>
    </form>
  `;
  openModal('إضافة هدف ادخار جديد', html, (body) => {
    body.querySelector('#goal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await db.put('goals', {
        id: uid('g'),
        name: body.querySelector('#g-name').value.trim(),
        icon: body.querySelector('#g-icon').value.trim() || '🎯',
        targetAmount: Number(body.querySelector('#g-target').value),
        currentAmount: Number(body.querySelector('#g-current').value) || 0,
        currency: state.settings.defaultCurrency,
        deadline: body.querySelector('#g-deadline').value,
        color: body.querySelector('#g-color').value,
        contributions: []
      });
      closeModal();
      showToast('تم إنشاء هدف الادخار');
      await refresh();
    });
  });
}

export function openFundGoalModal(ctx, goal) {
  const { refresh } = ctx;
  const html = `
    <form id="fund-goal-form">
      <div class="form-group">
        <label class="form-label">مبلغ الإيداع في «${escapeHtml(goal.name)}» *</label>
        <input type="number" step="any" min="0.01" required class="input" id="fg-amount" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">إضافة للمدخرات</button>
    </form>
  `;
  openModal('إيداع في هدف الادخار', html, (body) => {
    body.querySelector('#fund-goal-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amt = Number(body.querySelector('#fg-amount').value);
      goal.currentAmount = (goal.currentAmount || 0) + amt;
      await db.put('goals', goal);
      closeModal();
      showToast('تم تحديث رصيد الهدف 🎉');
      await refresh();
    });
  });
}

export function openRecurringModal(ctx) {
  const { state, refresh } = ctx;
  const html = `
    <form id="rec-form">
      <div class="form-group">
        <label class="form-label">العنوان *</label>
        <input required class="input" id="r-title" placeholder="مثلاً: الراتب، إيجار، اشتراك نتفليكس" />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع</label>
          <select class="select" id="r-type">
            <option value="expense">مصروف</option>
            <option value="income">دخل</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" required class="input" id="r-amount" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">التصنيف</label>
          <select class="select" id="r-cat">
            ${state.categories.map((c) => `<option value="${c.id}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">المحفظة</label>
          <select class="select" id="r-wallet">
            ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}" ${getDefaultWalletId(state) === w.id ? 'selected' : ''}>${escapeHtml(w.icon)} ${escapeHtml(w.name)}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">التكرار</label>
          <select class="select" id="r-freq">
            <option value="monthly">شهري</option>
            <option value="weekly">أسبوعي</option>
            <option value="daily">يومي</option>
            <option value="yearly">سنوي</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">تاريخ التنفيذ القادم *</label>
          <input type="date" required class="input" id="r-date" value="${todayISO()}" />
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-full">حفظ المعاملة المتكررة</button>
    </form>
  `;
  openModal('إضافة معاملة متكررة', html, (body) => {
    body.querySelector('#rec-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await db.put('recurring', {
        id: uid('r'),
        title: body.querySelector('#r-title').value.trim(),
        type: body.querySelector('#r-type').value,
        amount: Number(body.querySelector('#r-amount').value),
        categoryId: body.querySelector('#r-cat').value,
        walletId: body.querySelector('#r-wallet').value,
        frequency: body.querySelector('#r-freq').value,
        nextRunDate: body.querySelector('#r-date').value,
        active: true
      });
      closeModal();
      showToast('تمت جدولة المعاملة المتكررة');
      await refresh();
    });
  });
}

export function openCategoryModal(ctx, editCat = null) {
  const { refresh } = ctx;
  const html = `
    <form id="cat-form">
      <div class="form-group">
        <label class="form-label">اسم التصنيف *</label>
        <input required class="input" id="c-name" placeholder="مثلاً: حيوانات أليفة، كتب..." value="${escapeHtml(editCat?.name || '')}" />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع</label>
          <select class="select" id="c-type">
            <option value="expense" ${(editCat?.type || 'expense') === 'expense' ? 'selected' : ''}>مصروف</option>
            <option value="income" ${editCat?.type === 'income' ? 'selected' : ''}>دخل</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">الأيقونة (إيموجي)</label>
          <input class="input" id="c-icon" value="${escapeHtml(editCat?.icon || '🏷️')}" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">اللون</label>
        <input type="color" class="input" style="height:42px;padding:4px" id="c-color" value="${escapeHtml(editCat?.color || '#6366f1')}" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">${editCat ? 'حفظ التعديلات' : 'إضافة التصنيف'}</button>
    </form>
  `;
  openModal(editCat ? 'تعديل التصنيف' : 'تصنيف مخصص جديد', html, (body) => {
    body.querySelector('#cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const catType = body.querySelector('#c-type').value;
      const sameTypeCats = (ctx.state.categories || []).filter((c) => c.type === catType);
      const nextOrder =
        editCat && editCat.order !== undefined && editCat.order !== null
          ? Number(editCat.order)
          : sameTypeCats.length;
      await db.put('categories', {
        id: editCat ? editCat.id : uid('cat'),
        name: body.querySelector('#c-name').value.trim(),
        type: catType,
        icon: body.querySelector('#c-icon').value.trim() || '🏷️',
        color: body.querySelector('#c-color').value,
        order: nextOrder
      });
      closeModal();
      showToast(editCat ? 'تم تحديث التصنيف' : 'تمت إضافة التصنيف');
      await refresh();
    });
  });
}

export function openPinSetupModal(ctx) {
  const { state, refresh } = ctx;
  const html = `
    <form id="pin-setup-form">
      <div class="form-group">
        <label class="form-label">أدخل رمزاً سرياً جديداً من 4 أرقام *</label>
        <input type="password" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" required class="input" id="new-pin" placeholder="••••" style="text-align:center;font-size:22px;letter-spacing:8px" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">حفظ وتفعيل القفل</button>
    </form>
  `;
  openModal('إعداد رمز القفل (PIN)', html, (body) => {
    body.querySelector('#pin-setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = body.querySelector('#new-pin').value.trim();
      if (!/^\d{4}$/.test(pin)) {
        showToast('أدخل 4 أرقام فقط');
        return;
      }
      state.settings.pinHash = await hashPin(pin);
      state.settings.pinEnabled = true;
      await db.put('settings', state.settings);
      closeModal();
      showToast('تم تفعيل قفل التطبيق بنجاح 🔐');
      await refresh();
    });
  });
}

export function openBalanceCardModal(ctx, editCard = null) {
  const { state, refresh } = ctx;
  const selectedIds = new Set(editCard?.walletIds || []);
  const html = `
    <form id="bcard-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">اسم البطاقة *</label>
          <input required class="input" id="bc-title" placeholder="مثلاً: السيولة الفورية، مدخرات البنك" value="${escapeHtml(editCard?.title || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">الأيقونة (إيموجي)</label>
          <input class="input" id="bc-icon" value="${escapeHtml(editCard?.icon || '📊')}" />
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">اختر المحافظ المشمولة في هذه البطاقة *</label>
        <div class="checkbox-list">
          ${state.wallets
            .map(
              (w) => `
              <label class="checkbox-row">
                <input type="checkbox" name="bc-wallet" value="${escapeHtml(w.id)}" ${selectedIds.has(w.id) ? 'checked' : ''} />
                <span>${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)} (${escapeHtml(w.currency)})</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      <div class="form-group">
        <label class="form-label">ملاحظة اختيارية</label>
        <input class="input" id="bc-note" placeholder="مثلاً: مخصصة لمصاريف البيت، حسابات التوفير..." value="${escapeHtml(editCard?.note || '')}" />
      </div>

      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="bc-enabled" ${editCard ? (editCard.enabled !== false ? 'checked' : '') : 'checked'} />
          <span>إظهار البطاقة على الشاشة الرئيسية</span>
        </label>
      </div>

      <button type="submit" class="btn btn-primary btn-full">${editCard ? 'حفظ التعديلات' : 'إضافة البطاقة'}</button>
    </form>
  `;

  openModal(editCard ? 'تعديل بطاقة المحافظ المخصصة' : 'إضافة بطاقة محافظ مخصصة', html, (body) => {
    body.querySelector('#bcard-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = body.querySelector('#bc-title').value.trim();
      const icon = body.querySelector('#bc-icon').value.trim() || '📊';
      const note = body.querySelector('#bc-note').value.trim();
      const walletIds = Array.from(body.querySelectorAll('input[name="bc-wallet"]:checked')).map(
        (el) => el.value
      );
      const enabled = body.querySelector('#bc-enabled').checked;

      if (!title) return;
      if (walletIds.length === 0) {
        showToast('اختر محفظة واحدة على الأقل');
        return;
      }

      const cards = Array.isArray(state.settings.customBalanceCards)
        ? [...state.settings.customBalanceCards]
        : [];
      const cardObj = {
        id: editCard ? editCard.id : uid('bc'),
        title,
        icon,
        note,
        walletIds,
        enabled
      };
      const idx = cards.findIndex((c) => c.id === cardObj.id);
      if (idx >= 0) cards[idx] = cardObj;
      else cards.push(cardObj);

      state.settings.customBalanceCards = cards;
      await db.put('settings', state.settings);
      closeModal();
      showToast(editCard ? 'تم تحديث البطاقة المخصصة' : 'تمت إضافة البطاقة المخصصة 📊');
      await refresh();
    });
  });
}

export function openSubscriptionModal(ctx, editSub = null, onSaved = null) {
  const { state, refresh } = ctx;
  const expCats = state.categories.filter((c) => c.type !== 'income');
  const defaultCatId =
    editSub?.categoryId ||
    (expCats.find((c) => c.id === 'exp_subscriptions')?.id || expCats[0]?.id || '');

  const html = `
    <form id="sub-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">اسم الاشتراك *</label>
          <input required class="input" id="s-name" placeholder="مثلاً: إنترنت منزلي، نتفليكس، جيم" value="${escapeHtml(editSub?.name || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">الأيقونة (إيموجي)</label>
          <input class="input" id="s-icon" value="${escapeHtml(editSub?.icon || '🔄')}" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" required class="input" id="s-amount" value="${editSub?.amount ?? ''}" />
        </div>
        <div class="form-group">
          <label class="form-label">العملة</label>
          <select class="select" id="s-currency">
            ${CURRENCIES.map((c) => `<option value="${escapeHtml(c.code)}" ${(editSub?.currency || state.settings.defaultCurrency) === c.code ? 'selected' : ''}>${escapeHtml(c.name)} (${escapeHtml(c.symbol)})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">دورة الدفع</label>
          <select class="select" id="s-cycle">
            <option value="monthly" ${(editSub?.cycle || 'monthly') === 'monthly' ? 'selected' : ''}>شهري</option>
            <option value="quarterly" ${editSub?.cycle === 'quarterly' ? 'selected' : ''}>ربع سنوي (كل 3 أشهر)</option>
            <option value="yearly" ${editSub?.cycle === 'yearly' ? 'selected' : ''}>سنوي</option>
            <option value="weekly" ${editSub?.cycle === 'weekly' ? 'selected' : ''}>أسبوعي</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">موعد الدفع القادم *</label>
          <input type="date" required class="input" id="s-due" value="${escapeHtml(editSub?.nextDueDate || todayISO())}" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المحفظة الافتراضية</label>
          <select class="select" id="s-wallet">
            ${state.wallets.map((w) => `<option value="${escapeHtml(w.id)}" ${(editSub?.walletId || getDefaultWalletId(state)) === w.id ? 'selected' : ''}>${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">التصنيف</label>
          <select class="select" id="s-cat">
            ${expCats.map((c) => `<option value="${escapeHtml(c.id)}" ${defaultCatId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">التنبيه قبل الموعد بـ (أيام)</label>
          <input type="number" min="0" max="30" class="input" id="s-rem" value="${editSub?.reminderDays ?? 3}" />
        </div>
        <div class="form-group">
          <label class="form-label">ملاحظة (اختياري)</label>
          <input class="input" id="s-note" placeholder="رقم الخط، اسم الباقة..." value="${escapeHtml(editSub?.note || '')}" />
        </div>
      </div>

      <div class="form-group">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="s-active" ${editSub ? (editSub.active !== false ? 'checked' : '') : 'checked'} />
          <span>اشتراك نشط (تفعيل التنبيهات)</span>
        </label>
      </div>

      <button type="submit" class="btn btn-primary btn-full">${editSub ? 'حفظ التعديلات' : 'إضافة الاشتراك'}</button>
    </form>
  `;

  openModal(editSub ? 'تعديل اشتراك' : 'إضافة اشتراك جديد', html, (body) => {
    body.querySelector('#sub-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const subObj = {
        id: editSub ? editSub.id : uid('sub'),
        name: body.querySelector('#s-name').value.trim(),
        icon: body.querySelector('#s-icon').value.trim() || '🔄',
        amount: Number(body.querySelector('#s-amount').value),
        currency: body.querySelector('#s-currency').value,
        cycle: body.querySelector('#s-cycle').value,
        nextDueDate: body.querySelector('#s-due').value,
        walletId: body.querySelector('#s-wallet').value,
        categoryId: body.querySelector('#s-cat').value,
        reminderDays: Math.max(0, Number(body.querySelector('#s-rem').value) || 0),
        active: body.querySelector('#s-active').checked,
        note: body.querySelector('#s-note').value.trim()
      };
      if (!subObj.name) return;

      const subs = Array.isArray(state.settings.subscriptions)
        ? [...state.settings.subscriptions]
        : [];
      const idx = subs.findIndex((s) => s.id === subObj.id);
      if (idx >= 0) subs[idx] = subObj;
      else subs.push(subObj);

      state.settings.subscriptions = subs;
      await db.put('settings', state.settings);
      closeModal();
      showToast(editSub ? 'تم تحديث الاشتراك' : 'تمت إضافة الاشتراك بنجاح 🔄');
      await refresh();
      if (onSaved) onSaved(subObj.id);
    });
  });
}

export function openSubscriptionDetailsModal(ctx, subId) {
  const { state, refresh } = ctx;
  const sub = (state.settings.subscriptions || []).find((s) => s.id === subId);
  if (!sub) return;

  const currency = sub.currency || state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const info = computeSubscriptionStatus(sub, state);
  const wallet = state.wallets.find((w) => w.id === sub.walletId);
  const cat = state.categories.find((c) => c.id === sub.categoryId);
  const cycleLabel = SUB_CYCLE_LABELS[sub.cycle] || 'شهري';

  const html = `
    <div class="stack" style="gap:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;padding:12px;background:var(--bg-elev);border-radius:14px;border:1px solid var(--border)">
        <div style="min-width:0">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span style="font-weight:800;font-size:17px">${escapeHtml(sub.icon || '🔄')} ${escapeHtml(sub.name)}</span>
            <span class="badge ${info.badgeCls}">${escapeHtml(info.badgeText)}</span>
          </div>
          <div class="muted" style="font-size:12px;margin-top:4px">
            ${escapeHtml(cycleLabel)}
            ${wallet ? ` • ${escapeHtml(wallet.icon || '👛')} ${escapeHtml(wallet.name)}` : ''}
            ${cat ? ` • ${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}` : ''}
          </div>
          ${sub.note ? `<div class="muted" style="font-size:12px;margin-top:4px">📝 ${escapeHtml(sub.note)}</div>` : ''}
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" id="sub-det-edit">✏️ تعديل</button>
          <button type="button" class="btn btn-soft btn-sm" id="sub-det-toggle">${sub.active !== false ? '⏸️ إيقاف' : '▶️ تفعيل'}</button>
          <button type="button" class="btn btn-danger btn-sm" id="sub-det-del">🗑️</button>
        </div>
      </div>

      <div class="ledger-summary-box">
        <div>
          <small class="muted">قيمة الدورة (${escapeHtml(cycleLabel)})</small>
          <strong class="text-exp">${formatMoney(sub.amount, currency, hide)}</strong>
        </div>
        <div>
          <small class="muted">موعد الدفع القادم</small>
          <strong>${escapeHtml(sub.nextDueDate || 'غير محدد')}</strong>
        </div>
        <div>
          <small class="muted">تاريخ آخر دفعة</small>
          <strong>${info.lastPaidDate ? escapeHtml(info.lastPaidDate) : 'لم يُدفع بعد'}</strong>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;background:var(--bg-elev);border-radius:12px;border:1px solid var(--border)">
        <span class="muted" style="font-size:13px">إجمالي ما تم دفعه حتى الآن (${info.linkedTxs.length} دفعة)</span>
        <strong class="text-exp" style="font-size:15px">${formatMoney(info.totalPaid, currency, hide)}</strong>
      </div>

      <button type="button" class="btn btn-primary btn-full" id="sub-det-pay">💵 + تسجيل دفعة / دفع الآن</button>

      <div>
        <div style="font-weight:700;font-size:14px;margin-bottom:8px">🧾 سجل الدفعات السابقة (${info.linkedTxs.length})</div>
        ${
          info.linkedTxs.length === 0
            ? `<div class="empty-state" style="padding:18px">لم تُسجّل أي دفعات لهذا الاشتراك بعد.</div>`
            : `<div class="tx-list">
                ${info.linkedTxs
                  .map((tx) => {
                    const tw = state.wallets.find((x) => x.id === tx.walletId);
                    return `
                      <div class="tx-item" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
                        <div style="min-width:0;flex:1">
                          <div style="font-weight:700;font-size:13px">${escapeHtml(tx.note || sub.name)}</div>
                          <div class="muted" style="font-size:12px">
                            📅 ${escapeHtml(tx.date)}${tx.time ? ` • 🕐 ${escapeHtml(tx.time)}` : ''}${tw ? ` • ${escapeHtml(tw.icon || '👛')} ${escapeHtml(tw.name)}` : ''}
                          </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:6px">
                          <strong class="text-exp" style="font-size:14px">-${formatMoney(tx.amount, tw?.currency || currency, hide)}</strong>
                          <button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-sub-edit-tx="${escapeHtml(tx.id)}" title="تعديل الدفعة">✏️</button>
                          <button type="button" class="icon-btn" style="width:28px;height:28px;font-size:12px" data-sub-del-tx="${escapeHtml(tx.id)}" title="حذف الدفعة">🗑️</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;

  openModal(`تفاصيل الاشتراك — ${sub.name}`, html, (body) => {
    const reopen = () => openSubscriptionDetailsModal(ctx, sub.id);

    body.querySelector('#sub-det-pay').addEventListener('click', () => {
      openTransactionModal(ctx, 'expense', null, {
        subscription: sub,
        onAfterSave: reopen
      });
    });

    body.querySelector('#sub-det-edit').addEventListener('click', () => {
      openSubscriptionModal(ctx, sub, reopen);
    });

    body.querySelector('#sub-det-toggle').addEventListener('click', async () => {
      const subs = [...(ctx.state.settings.subscriptions || [])];
      const target = subs.find((s) => s.id === sub.id);
      if (!target) return;
      target.active = target.active === false;
      ctx.state.settings.subscriptions = subs;
      await db.put('settings', ctx.state.settings);
      showToast(target.active ? 'تم تفعيل الاشتراك' : 'تم إيقاف الاشتراك مؤقتاً');
      await refresh();
      reopen();
    });

    body.querySelector('#sub-det-del').addEventListener('click', async () => {
      if (!confirm(`هل تريد حذف الاشتراك «${sub.name}»؟ (ستبقى معاملاته السابقة محفوظة في سجل المعاملات)`)) return;
      ctx.state.settings.subscriptions = (ctx.state.settings.subscriptions || []).filter(
        (s) => s.id !== sub.id
      );
      await db.put('settings', ctx.state.settings);
      closeModal();
      showToast('تم حذف الاشتراك');
      await refresh();
    });

    body.querySelectorAll('[data-sub-edit-tx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tx = (ctx.state.transactions || []).find((t) => t.id === btn.dataset.subEditTx);
        if (tx) openTransactionModal(ctx, tx.type, tx, { onAfterSave: reopen });
      });
    });

    body.querySelectorAll('[data-sub-del-tx]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('هل تريد حذف هذه الدفعة من المعاملات وسجل الاشتراك؟')) return;
        await deleteTransactionWithLink(btn.dataset.subDelTx);
        showToast('تم حذف الدفعة');
        await refresh();
        reopen();
      });
    });
  });
}

export function openMobileMoreModal(navigate) {
  const html = `
    <div class="stack" style="gap:10px">
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="reports">📊 التقارير والذكاء</button>
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="budgets">🎯 الميزانيات والأهداف</button>
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="subscriptions">🔄 الاشتراكات والمتكررة</button>
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="settings">⚙️ الإعدادات والنسخ الاحتياطي</button>
    </div>
  `;
  openModal('المزيد من الأقسام', html, (body) => {
    body.querySelectorAll('[data-go]').forEach((btn) => {
      btn.addEventListener('click', () => {
        closeModal();
        navigate(btn.dataset.go);
      });
    });
  });
}

export async function handleSettingsRestore(file, refresh) {
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    await importFullBackup(parsed);
    showToast('تمت استعادة النسخة الاحتياطية بنجاح');
    await refresh();
  } catch (err) {
    showToast(err.message || 'فشل استيراد الملف');
  }
}

export function openFirebaseConfigModal(ctx) {
  const existing = getSavedFirebaseConfig();
  const initialVal = existing ? JSON.stringify(existing, null, 2) : '';
  const html = `
    <form id="fb-config-form">
      <p class="muted" style="font-size:13px;margin-top:0">
        الصق كائن <code>firebaseConfig</code> الذي نسخته من لوحة تحكم Firebase (يقبل صيغة JavaScript أو JSON مباشرة).
      </p>
      <div class="form-group">
        <label class="form-label">كود إعدادات Firebase (firebaseConfig) *</label>
        <textarea id="fb-config-input" class="input" rows="8" required style="direction:ltr;text-align:left;font-family:monospace;font-size:12px" placeholder='{
  "apiKey": "AIzaSy...",
  "authDomain": "your-app.firebaseapp.com",
  "projectId": "your-app",
  "storageBucket": "your-app.firebasestorage.app",
  "messagingSenderId": "1234567890",
  "appId": "1:1234567890:web:abcdef"
}'>${escapeHtml(initialVal)}</textarea>
      </div>
      <div id="fb-config-err" class="muted" style="color:var(--danger);font-size:12px;margin-bottom:10px"></div>
      <button type="submit" class="btn btn-primary btn-full" id="fb-config-submit">حفظ والاتصال بـ Firebase</button>
    </form>
  `;

  openModal('ربط مشروع Firebase', html, (body) => {
    body.querySelector('#fb-config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = body.querySelector('#fb-config-err');
      const btn = body.querySelector('#fb-config-submit');
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'جاري التحقق والاتصال...';
      try {
        await saveFirebaseConfig(body.querySelector('#fb-config-input').value);
        closeModal();
        showToast('تم ربط مشروع Firebase بنجاح ☁️');
        await ctx.refresh();
      } catch (err) {
        errEl.textContent = err.message || 'تعذر حفظ الإعدادات';
        btn.disabled = false;
        btn.textContent = 'حفظ والاتصال بـ Firebase';
      }
    });
  });
}

export function openCloudAuthModal(ctx) {
  let mode = 'login';
  const html = `
    <div class="stack" style="gap:12px">
      <div class="segmented" id="auth-mode-seg">
        <button type="button" data-m="login" class="active inc">تسجيل الدخول</button>
        <button type="button" data-m="register">إنشاء حساب جديد</button>
      </div>

      <form id="cloud-auth-form">
        <div class="form-group">
          <label class="form-label">البريد الإلكتروني *</label>
          <input type="email" required class="input" id="auth-email" placeholder="name@example.com" style="direction:ltr;text-align:left" />
        </div>
        <div class="form-group">
          <label class="form-label">كلمة المرور *</label>
          <input type="password" required minlength="6" class="input" id="auth-pass" placeholder="6 أحرف على الأقل" style="direction:ltr;text-align:left" />
        </div>
        <div id="auth-err" class="muted" style="color:var(--danger);font-size:12px;margin-bottom:10px"></div>
        <button type="submit" class="btn btn-primary btn-full" id="auth-submit-btn">تسجيل الدخول</button>
        <div style="text-align:center;margin-top:8px" id="auth-reset-wrap">
          <button type="button" id="auth-reset-btn" style="background:none;border:none;color:var(--accent);font-size:12px;cursor:pointer;font-weight:600">نسيت كلمة المرور؟</button>
        </div>
      </form>

      <div style="text-align:center;font-size:12px" class="muted">أو</div>

      <button type="button" class="btn btn-outline btn-full" id="auth-google-btn">🔵 المتابعة بحساب Google</button>
    </div>
  `;

  openModal('حساب المزامنة السحابية', html, (body) => {
    const seg = body.querySelector('#auth-mode-seg');
    const submitBtn = body.querySelector('#auth-submit-btn');
    const errEl = body.querySelector('#auth-err');

    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-m]');
      if (!btn) return;
      mode = btn.dataset.m;
      seg.querySelectorAll('button').forEach((b) => (b.className = ''));
      btn.className = 'active inc';
      submitBtn.textContent = mode === 'login' ? 'تسجيل الدخول' : 'إنشاء الحساب والبدء';
      errEl.textContent = '';
    });

    body.querySelector('#cloud-auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      submitBtn.disabled = true;
      const email = body.querySelector('#auth-email').value;
      const pass = body.querySelector('#auth-pass').value;
      try {
        if (mode === 'login') {
          await signInWithEmail(email, pass);
          showToast('تم تسجيل الدخول بنجاح، جاري المزامنة ☁️');
        } else {
          await registerWithEmail(email, pass);
          showToast('تم إنشاء الحساب بنجاح، جاري رفع بياناتك ☁️');
        }
        closeModal();
        await ctx.refresh();
      } catch (err) {
        errEl.textContent = err.message;
        submitBtn.disabled = false;
      }
    });

    body.querySelector('#auth-reset-btn').addEventListener('click', async () => {
      errEl.textContent = '';
      const email = body.querySelector('#auth-email').value.trim();
      if (!email) {
        errEl.textContent = 'اكتب بريدك الإلكتروني في الحقل بالأعلى أولاً.';
        return;
      }
      try {
        await resetCloudPassword(email);
        showToast('تم إرسال رابط إعادة تعيين كلمة المرور إلى بريدك الإلكتروني 📧');
      } catch (err) {
        errEl.textContent = err.message;
      }
    });

    body.querySelector('#auth-google-btn').addEventListener('click', async () => {
      errEl.textContent = '';
      try {
        await signInWithGoogle();
        closeModal();
        showToast('تم تسجيل الدخول بحساب Google بنجاح ☁️');
        await ctx.refresh();
      } catch (err) {
        errEl.textContent = err.message;
      }
    });
  });
}

const FIRESTORE_RULES_SNIPPET = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
  }
}`;

export function openFirebaseGuideModal() {
  const html = `
    <div class="stack" style="gap:12px">
      <ol class="guide-steps">
        <li>افتح <a href="https://console.firebase.google.com" target="_blank" rel="noopener" style="color:var(--accent);font-weight:700">console.firebase.google.com</a> وسجّل بحساب Google ثم اضغط <strong>Add project</strong> لإنشاء مشروع مجاني.</li>
        <li>من القائمة الجانبية اختر <strong>Build → Authentication → Get started</strong> وفعّل <strong>Email/Password</strong> (ويمكنك تفعيل <strong>Google</strong> أيضاً).</li>
        <li>من القائمة الجانبية اختر <strong>Build → Firestore Database → Create database</strong> (اختر أي موقع قريب ثم <strong>Start in production mode</strong>).</li>
        <li>داخل Firestore افتح تبويب <strong>Rules</strong> واستبدل القواعد بهذا الكود ثم اضغط <strong>Publish</strong> (يضمن أن لا أحد يرى بياناتك غيرك):
          <pre class="code-block" id="fb-rules-pre">${escapeHtml(FIRESTORE_RULES_SNIPPET)}</pre>
          <button type="button" class="btn btn-soft btn-sm" id="copy-fb-rules-btn">📋 نسخ قواعد الأمان</button>
        </li>
        <li>اضغط على أيقونة الترس <strong>Project settings</strong> ← أسفل الصفحة اضغط أيقونة الويب <code>&lt;/&gt;</code> لتسجيل تطبيق ويب، ثم انسخ كائن <code>firebaseConfig</code> والصقه في زر <strong>«ربط مشروع Firebase»</strong> هنا.</li>
      </ol>
      <p class="muted" style="font-size:12px;margin:0">
        💡 نصيحة: إذا أردت نشر التطبيق على الإنترنت بدون لصق الإعدادات في كل جهاز، يمكنك وضع نفس الإعدادات مرة واحدة داخل الملف <code>js/firebase-config.js</code>.
      </p>
    </div>
  `;

  openModal('دليل تفعيل المزامنة السحابية (Firebase)', html, (body) => {
    body.querySelector('#copy-fb-rules-btn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(FIRESTORE_RULES_SNIPPET);
        showToast('تم نسخ قواعد الأمان بنجاح 📋');
      } catch {
        showToast('حدّد النص وانسخه يدوياً');
      }
    });
  });
}

/* ==================== DEBTS CSV IMPORTER ==================== */

function toAsciiDigits(val) {
  return String(val ?? '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

function parseDebtCsvText(rawText) {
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

function normalizeDebtCsvDirection(rawVal) {
  const s = String(rawVal || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (!s) return null;

  if (
    s === 'repay_in' ||
    s === 'received' ||
    s.includes('استلمت سداد') ||
    s.includes('سداد مستلم') ||
    s.includes('استلمت') ||
    s.includes('سدد لي') ||
    s.includes('دفع لي')
  ) {
    return 'repay_in';
  }
  if (
    s === 'repay_out' ||
    s === 'paid' ||
    s.includes('سددت دين') ||
    s.includes('سددت') ||
    s.includes('سداد مدفوع') ||
    s.includes('دفعت دين') ||
    s.includes('دفعت له')
  ) {
    return 'repay_out';
  }
  if (
    s === 'borrow' ||
    s === 'i_owe' ||
    s.includes('استلفت') ||
    s.includes('أخذت') ||
    s.includes('اخذت') ||
    s.includes('اقترضت') ||
    s.includes('عليّ') ||
    s.includes('علي له')
  ) {
    return 'borrow';
  }
  if (
    s === 'lend' ||
    s === 'owed_to_me' ||
    s.includes('أقرضت') ||
    s.includes('اقرضت') ||
    s.includes('أعطيت') ||
    s.includes('اعطيت') ||
    s.includes('سلّفت') ||
    s.includes('سلفت') ||
    s.includes('لي عنده')
  ) {
    return 'lend';
  }
  return null;
}

function normalizeDebtCsvDate(rawVal) {
  const s = toAsciiDigits(rawVal).trim();
  if (!s) return '';
  let y = 0;
  let m = 0;
  let d = 0;
  const isoMatch = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else {
    const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (dmyMatch) {
      d = Number(dmyMatch[1]);
      m = Number(dmyMatch[2]);
      y = Number(dmyMatch[3]);
    }
  }
  if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return '';
}

function resolveDebtDirection(d) {
  if (d?.debtDirection) return d.debtDirection;
  return d?.type === 'i_owe' ? 'borrow' : 'lend';
}

function buildDebtDedupKey(contactId, date, debtDirection, amount, note) {
  return [
    String(contactId || '').trim(),
    String(date || '').trim(),
    String(debtDirection || '').trim(),
    Number(amount) || 0,
    String(note || '').trim().toLowerCase()
  ].join('|');
}

export function openDebtCsvImportModal(ctx) {
  const { state, refresh } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const contacts = [...(state.contacts || [])].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'ar')
  );
  const defaultWalletId = getDefaultWalletId(state);

  let parsedRawRows = [];
  let skippedInvalidCount = 0;
  let fileLoaded = false;

  const buildLinkContactOpts = (list, selectedId) => {
    const base = `<option value="" ${!selectedId ? 'selected' : ''}>🤖 تلقائي — مطابقة/إنشاء حسب عمود «الشخص»</option>`;
    return (
      base +
      list
        .map((c) => {
          const extra = [c.familyName, c.phone].filter(Boolean).join(' • ');
          return `<option value="${escapeHtml(c.id)}" ${selectedId === c.id ? 'selected' : ''}>👤 ${escapeHtml(c.name)}${extra ? ` (${escapeHtml(extra)})` : ''}</option>`;
        })
        .join('')
    );
  };

  const html = `
    <div class="stack" style="gap:12px">
      <p class="muted" style="font-size:13px;margin:0;line-height:1.6">
        اختر ملف CSV بترميز UTF-8 يحتوي على الأعمدة القياسية:
        <code>التاريخ، الشخص، اتجاه الدين، المبلغ، ملاحظات</code>.
        (مثال للشخص: «أحمد علي»، والتاريخ: <code>YYYY-MM-DD</code> أو <code>DD/MM/YYYY</code>).
      </p>

      <div class="form-group" style="margin-bottom:0">
        <input type="file" accept=".csv,text/csv" class="input" id="dcsv-file" />
      </div>

      <div class="form-group" style="margin-bottom:0;padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <label class="form-label" style="margin-bottom:6px">ربط ذكي بـ «👥 جهات الاتصال» (اختياري)</label>
        <input type="search" class="input" id="dcsv-contact-search" placeholder="🔍 ابحث في جهات الاتصال لربط كل الصفوف بشخص محدد..." style="margin-bottom:6px" />
        <select class="select" id="dcsv-link-contact">
          ${buildLinkContactOpts(contacts, '')}
        </select>
        <small class="muted" style="display:block;margin-top:4px;font-size:11px">
          اتركه على الوضع التلقائي لمطابقة الأسماء الموجودة أو إنشاء جهات اتصال جديدة دون تكرار.
        </small>
      </div>

      <div id="dcsv-preview" class="hidden stack" style="gap:10px"></div>

      <div style="padding:10px 12px;background:var(--bg-elev);border:1px solid var(--border);border-radius:12px">
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px;margin-bottom:6px">
          <input type="checkbox" id="dcsv-archive" checked />
          <span>تفعيل عدم التأثير على رصيد المحافظ والإحصائيات للسجلات المستوردة (أرشيف سابق — بدون محفظة)</span>
        </label>
        <div id="dcsv-wallet-wrap" class="hidden" style="margin:8px 0 8px 0">
          <label class="form-label" style="font-size:12px">المحفظة التي ستتأثر بالمعاملات المستوردة</label>
          <select class="select" id="dcsv-wallet">
            ${state.wallets
              .map(
                (w) =>
                  `<option value="${escapeHtml(w.id)}" ${defaultWalletId === w.id ? 'selected' : ''}>${escapeHtml(w.icon || '👛')} ${escapeHtml(w.name)} (${escapeHtml(w.currency)})</option>`
              )
              .join('')}
          </select>
        </div>
        <label style="display:flex;align-items:center;gap:8px;cursor:pointer;font-size:13px">
          <input type="checkbox" id="dcsv-dedup" checked />
          <span>تخطي السجلات المكررة المطابقة تماماً (نفس الشخص، التاريخ، الاتجاه، المبلغ، والملاحظة)</span>
        </label>
      </div>

      <button type="button" class="btn btn-primary btn-full hidden" id="dcsv-confirm">تأكيد الاستيراد وحفظ الديون 📥</button>
    </div>
  `;

  openModal('استيراد ديون وسلف من CSV', html, (body) => {
    const fileInput = body.querySelector('#dcsv-file');
    const contactSearch = body.querySelector('#dcsv-contact-search');
    const linkSelect = body.querySelector('#dcsv-link-contact');
    const archiveChk = body.querySelector('#dcsv-archive');
    const walletWrap = body.querySelector('#dcsv-wallet-wrap');
    const dedupChk = body.querySelector('#dcsv-dedup');
    const previewEl = body.querySelector('#dcsv-preview');
    const confirmBtn = body.querySelector('#dcsv-confirm');

    const computePlan = () => {
      const forcedContactId = linkSelect.value;
      const forcedContact = forcedContactId
        ? contacts.find((c) => c.id === forcedContactId) || null
        : null;
      const skipDups = dedupChk.checked;

      const existingKeys = new Set(
        (state.debts || []).map((d) =>
          buildDebtDedupKey(
            d.contactId,
            d.startDate || '',
            resolveDebtDirection(d),
            Number(d.totalAmount) || 0,
            d.note || ''
          )
        )
      );
      const seenKeys = new Set();
      const simContacts = [...contacts];
      const findSimContact = (name) => {
        const key = String(name || '').trim().toLowerCase();
        return simContacts.find((c) => String(c.name || '').trim().toLowerCase() === key) || null;
      };

      const totals = { lend: 0, borrow: 0, repay_in: 0, repay_out: 0 };
      let dupCount = 0;
      let missingPersonCount = 0;
      let newContactsCount = 0;
      const readyRows = [];

      for (const rec of parsedRawRows) {
        let targetContact = forcedContact;
        let resolvedName = forcedContact ? forcedContact.name : rec.personName;
        let simId = forcedContact ? forcedContact.id : '';

        if (!targetContact) {
          if (!resolvedName) {
            missingPersonCount++;
            continue;
          }
          let found = findSimContact(resolvedName);
          if (!found) {
            found = { id: `__new_${resolvedName.toLowerCase()}`, name: resolvedName };
            simContacts.push(found);
            newContactsCount++;
          }
          simId = found.id;
          resolvedName = found.name;
        }

        const key = buildDebtDedupKey(simId, rec.date, rec.debtDirection, rec.amount, rec.note);
        const isDup = existingKeys.has(key) || seenKeys.has(key);
        if (isDup) dupCount++;
        seenKeys.add(key);

        if (skipDups && isDup) continue;

        totals[rec.debtDirection] += rec.amount;
        readyRows.push({ ...rec, resolvedName, isDup });
      }

      const netResult = (totals.lend - totals.repay_in) - (totals.borrow - totals.repay_out);
      return {
        readyRows,
        totals,
        netResult,
        dupCount,
        missingPersonCount,
        newContactsCount,
        forcedContact
      };
    };

    const renderPreview = () => {
      if (!fileLoaded) return;
      const plan = computePlan();
      const netLabel =
        plan.netResult > 0
          ? `لك عندهم ${formatMoney(plan.netResult, currency, hide)}`
          : plan.netResult < 0
            ? `عليك لهم ${formatMoney(Math.abs(plan.netResult), currency, hide)}`
            : 'متعادل 0';
      const netCls =
        plan.netResult > 0 ? 'text-inc' : plan.netResult < 0 ? 'text-exp' : '';

      const sampleHtml = plan.readyRows
        .slice(0, 5)
        .map((r) => {
          const dirMeta = DEBT_DIR_META[r.debtDirection] || DEBT_DIR_META.lend;
          return `
            <div style="font-size:12px;padding:7px 9px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
              <div style="min-width:0;flex:1">
                <strong>${escapeHtml(r.resolvedName)}</strong>
                <span class="badge badge-warn" style="margin-right:4px">${escapeHtml(dirMeta.label)}</span>
                <div class="muted" style="font-size:11px;margin-top:2px">
                  📅 ${escapeHtml(r.date)}${r.note ? ` • ${escapeHtml(r.note)}` : ''}
                </div>
              </div>
              <strong class="${dirMeta.walletOut ? 'text-exp' : 'text-inc'}">${formatMoney(r.amount, currency, hide)}</strong>
            </div>`;
        })
        .join('');

      previewEl.innerHTML = `
        <div class="debt-csv-summary-grid">
          <div class="debt-csv-stat">
            <small class="muted">العمليات الجاهزة للاستيراد</small>
            <strong>${plan.readyRows.length}${plan.dupCount ? ` <span class="muted" style="font-size:11px">(${plan.dupCount} مكرر)</span>` : ''}</strong>
          </div>
          <div class="debt-csv-stat">
            <small class="muted">الصافي الناتج</small>
            <strong class="${netCls}">${netLabel}</strong>
          </div>
          <div class="debt-csv-stat">
            <small class="muted">أقرضت (لي)</small>
            <strong class="text-inc">${formatMoney(plan.totals.lend, currency, hide)}</strong>
          </div>
          <div class="debt-csv-stat">
            <small class="muted">استلفت (عليّ)</small>
            <strong class="text-exp">${formatMoney(plan.totals.borrow, currency, hide)}</strong>
          </div>
          <div class="debt-csv-stat">
            <small class="muted">استلمت سداد</small>
            <strong class="text-inc">${formatMoney(plan.totals.repay_in, currency, hide)}</strong>
          </div>
          <div class="debt-csv-stat">
            <small class="muted">سددت دين</small>
            <strong class="text-exp">${formatMoney(plan.totals.repay_out, currency, hide)}</strong>
          </div>
        </div>
        ${
          plan.newContactsCount > 0 || skippedInvalidCount > 0 || plan.missingPersonCount > 0
            ? `<div class="muted" style="font-size:12px;display:flex;gap:8px;flex-wrap:wrap">
                ${plan.newContactsCount > 0 ? `<span class="badge badge-info">جهات اتصال جديدة: ${plan.newContactsCount}</span>` : ''}
                ${skippedInvalidCount > 0 ? `<span class="badge badge-warn">صفوف غير صالحة تم تخطيها: ${skippedInvalidCount}</span>` : ''}
                ${plan.missingPersonCount > 0 ? `<span class="badge badge-danger">صفوف بدون اسم شخص: ${plan.missingPersonCount} (اختر جهة اتصال أعلاه لربطها)</span>` : ''}
              </div>`
            : ''
        }
        ${
          plan.readyRows.length > 0
            ? `<div style="background:var(--bg-elev);border:1px solid var(--border);border-radius:12px;overflow:hidden">
                <div style="padding:6px 9px;font-size:12px;font-weight:700;border-bottom:1px solid var(--border)" class="muted">معاينة أول ${Math.min(5, plan.readyRows.length)} عمليات:</div>
                ${sampleHtml}
              </div>`
            : `<div class="empty-state" style="padding:14px">لا توجد عمليات جديدة للاستيراد وفق الخيارات الحالية.</div>`
        }
      `;
      previewEl.classList.remove('hidden');
      confirmBtn.classList.toggle('hidden', plan.readyRows.length === 0);
    };

    contactSearch.addEventListener('input', () => {
      const q = contactSearch.value.trim().toLowerCase();
      const filtered = q
        ? contacts.filter((c) =>
            `${c.name || ''} ${c.familyName || ''} ${c.phone || ''} ${c.relationDesc || ''}`
              .toLowerCase()
              .includes(q)
          )
        : contacts;
      linkSelect.innerHTML = buildLinkContactOpts(filtered, linkSelect.value);
    });

    linkSelect.addEventListener('change', renderPreview);
    dedupChk.addEventListener('change', renderPreview);
    archiveChk.addEventListener('change', () => {
      walletWrap.classList.toggle('hidden', archiveChk.checked);
    });

    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const rows = parseDebtCsvText(text);
        if (rows.length < 2) {
          showToast('الملف فارغ أو لا يحتوي على صفوف بيانات');
          return;
        }

        const headers = rows[0].map((h) => h.trim().toLowerCase());
        const colIdx = (names) =>
          headers.findIndex((h) => names.some((n) => h === n.toLowerCase()));

        const idx = {
          date: colIdx(['التاريخ', 'تاريخ', 'date']),
          person: colIdx(['الشخص', 'الاسم', 'جهة الاتصال', 'person', 'name', 'contact']),
          dir: colIdx(['اتجاه الدين', 'الاتجاه', 'النوع', 'direction', 'debtdirection', 'type']),
          amount: colIdx(['المبلغ', 'القيمة', 'amount']),
          note: colIdx(['ملاحظات', 'ملاحظة', 'البيان', 'note', 'notes'])
        };

        if (idx.dir === -1 || idx.amount === -1) {
          showToast('تأكد من وجود عمودي «اتجاه الدين» و«المبلغ» في ملف CSV');
          return;
        }

        const getCell = (r, i) => (i >= 0 && i < r.length ? r[i].trim() : '');
        parsedRawRows = [];
        skippedInvalidCount = 0;

        for (let rIdx = 1; rIdx < rows.length; rIdx++) {
          const r = rows[rIdx];
          const debtDirection = normalizeDebtCsvDirection(getCell(r, idx.dir));
          const cleanedAmt = toAsciiDigits(getCell(r, idx.amount)).replace(/[^\d.-]/g, '');
          const amount = Number(cleanedAmt);
          if (!debtDirection || !Number.isFinite(amount) || amount <= 0) {
            skippedInvalidCount++;
            continue;
          }
          const rawDate = getCell(r, idx.date);
          const date = normalizeDebtCsvDate(rawDate) || todayISO();
          const personName = getCell(r, idx.person);
          const note = getCell(r, idx.note);

          parsedRawRows.push({ date, personName, debtDirection, amount, note });
        }

        fileLoaded = true;
        renderPreview();
      } catch (err) {
        showToast(err.message || 'تعذر قراءة ملف CSV');
      }
    });

    confirmBtn.addEventListener('click', async () => {
      if (!fileLoaded || parsedRawRows.length === 0) return;
      confirmBtn.disabled = true;
      confirmBtn.textContent = 'جاري الاستيراد...';

      const forcedContactId = linkSelect.value;
      const forcedContact = forcedContactId
        ? contacts.find((c) => c.id === forcedContactId) || null
        : null;
      const archiveMode = archiveChk.checked;
      const skipDups = dedupChk.checked;
      const chosenWalletId = archiveMode
        ? null
        : body.querySelector('#dcsv-wallet')?.value || defaultWalletId || null;
      const chosenWallet = chosenWalletId
        ? state.wallets.find((w) => w.id === chosenWalletId) || null
        : null;

      const workingContacts = [...(state.contacts || [])];
      const contactsToSave = [];
      const findContact = (name) => {
        const key = String(name || '').trim().toLowerCase();
        return workingContacts.find((c) => String(c.name || '').trim().toLowerCase() === key) || null;
      };

      const existingKeys = new Set(
        (state.debts || []).map((d) =>
          buildDebtDedupKey(
            d.contactId,
            d.startDate || '',
            resolveDebtDirection(d),
            Number(d.totalAmount) || 0,
            d.note || ''
          )
        )
      );

      const debtsToSave = [];
      const txsToSave = [];
      let skippedDupCount = 0;

      for (const rec of parsedRawRows) {
        let contactObj = forcedContact;
        if (!contactObj) {
          if (!rec.personName) continue;
          contactObj = findContact(rec.personName);
          if (!contactObj) {
            contactObj = {
              id: uid('cnt'),
              name: rec.personName,
              phone: '',
              note: '',
              createdAt: new Date().toISOString()
            };
            workingContacts.push(contactObj);
            contactsToSave.push(contactObj);
          }
        }

        const key = buildDebtDedupKey(
          contactObj.id,
          rec.date,
          rec.debtDirection,
          rec.amount,
          rec.note
        );
        if (skipDups && existingKeys.has(key)) {
          skippedDupCount++;
          continue;
        }
        existingKeys.add(key);

        const debtId = uid('d');
        const txId = uid('tx');

        debtsToSave.push({
          id: debtId,
          contactId: contactObj.id,
          linkedTxId: txId,
          debtDirection: rec.debtDirection,
          type:
            rec.debtDirection === 'lend' || rec.debtDirection === 'repay_out'
              ? 'owed_to_me'
              : 'i_owe',
          personName: contactObj.name,
          phone: contactObj.phone || '',
          totalAmount: rec.amount,
          paidAmount: 0,
          currency: chosenWallet?.currency || currency,
          startDate: rec.date,
          startTime: '',
          dueDate: '',
          note: rec.note,
          payments: [],
          status: 'active'
        });

        txsToSave.push({
          id: txId,
          type: 'debt',
          debtDirection: rec.debtDirection,
          contactId: contactObj.id,
          linkedDebtId: debtId,
          amount: rec.amount,
          date: rec.date,
          time: '',
          walletId: chosenWalletId,
          toWalletId: null,
          categoryId: null,
          note: rec.note,
          personName: contactObj.name,
          excludeFromBalance: archiveMode,
          excludeFromStats: archiveMode,
          receiptImage: '',
          createdAt: new Date().toISOString()
        });
      }

      if (contactsToSave.length > 0) await db.putMany('contacts', contactsToSave);
      if (debtsToSave.length > 0) await db.putMany('debts', debtsToSave);
      if (txsToSave.length > 0) await db.putMany('transactions', txsToSave);

      closeModal();
      showToast(
        `تم استيراد ${debtsToSave.length} عملية دين بنجاح${skippedDupCount ? ` (وتخطي ${skippedDupCount} مكرر)` : ''} 📥`
      );
      await refresh();
    });
  });
}

export { downloadJSONBackup, downloadReceiptImage, exportTransactionsCSV, printMonthlyReport, resetAllData, seedDemoData };