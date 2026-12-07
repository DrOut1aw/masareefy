import {
  ACCENT_THEMES,
  CURRENCIES,
  FONT_OPTIONS,
  WALLET_TYPES,
  formatMoney,
  getCurrencySymbol,
  todayISO,
  uid
} from './defaults.js';
import {
  db,
  hashPin,
  importFullBackup,
  resetAllData,
  seedDemoData
} from './db.js';
import {
  computeBudgetStatuses,
  computeSmartAnalytics,
  computeWalletBalances,
  getMonthLabel,
  renderDonutChartSVG,
  renderMonthlyBarChartSVG
} from './analytics.js';
import {
  compressReceiptImage,
  downloadJSONBackup,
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

export function openLightbox(src) {
  document.getElementById('lightbox-img').src = src;
  document.getElementById('lightbox').classList.remove('hidden');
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

function renderTxRow(tx, state, currency) {
  const hide = !!state.settings.hideBalances;
  const cat = state.categories.find((c) => c.id === tx.categoryId);
  const w = state.wallets.find((x) => x.id === tx.walletId);
  const toW = state.wallets.find((x) => x.id === tx.toWalletId);
  const txCurr = w?.currency || currency;

  const isInc = tx.type === 'income';
  const isTrf = tx.type === 'transfer';
  const icon = isTrf ? '⇄' : cat?.icon || '📦';
  const bg = isTrf ? 'rgba(56, 189, 248, 0.16)' : `${cat?.color || '#64748b'}26`;
  const title = isTrf
    ? `تحويل: ${w?.name || 'محفظة'} ← ${toW?.name || 'محفظة'}`
    : cat?.name || 'معاملة';
  const sign = isInc ? '+' : isTrf ? '' : '-';
  const amtClass = isInc ? 'text-inc' : isTrf ? 'text-trf' : 'text-exp';

  return `
    <div class="tx-row">
      <div class="tx-main">
        <div class="tx-cat-icon" style="background:${bg}">${escapeHtml(icon)}</div>
        <div class="tx-info">
          <div class="tx-title">${escapeHtml(title)} ${tx.note ? `<span class="muted" style="font-weight:500">— ${escapeHtml(tx.note)}</span>` : ''}</div>
          <div class="tx-meta">
            <span>${tx.date}</span>
            ${w ? `<span>• ${w.icon} ${escapeHtml(w.name)}</span>` : ''}
            ${tx.personName ? `<span>• 👤 ${escapeHtml(tx.personName)}</span>` : ''}
            ${tx.receiptImage ? `<button class="receipt-pill" data-view-receipt="${tx.id}">📎 فاتورة</button>` : ''}
          </div>
        </div>
      </div>
      <div class="tx-right">
        <div class="tx-amount ${amtClass}">${sign}${formatMoney(tx.amount, txCurr, hide)}</div>
        <button class="icon-btn" style="width:30px;height:30px;font-size:13px" data-edit-tx="${tx.id}" title="تعديل">✏️</button>
        <button class="icon-btn" style="width:30px;height:30px;font-size:13px" data-del-tx="${tx.id}" title="حذف">🗑️</button>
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

  // Sum balances by currency
  const byCurrency = new Map();
  for (const w of state.wallets) {
    const b = balances.get(w.id) || 0;
    byCurrency.set(w.currency, (byCurrency.get(w.currency) || 0) + b);
  }
  const primaryTotal = byCurrency.get(currency) ?? 0;
  const otherCurrenciesHtml = Array.from(byCurrency.entries())
    .filter(([c]) => c !== currency)
    .map(([c, val]) => `<span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">${formatMoney(val, c, hide)}</span>`)
    .join(' ');

  const recentTx = state.transactions.slice(0, 6);
  const activeGoals = state.goals.slice(0, 3);

  return `
    <div class="stack">
      <section class="hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-label">إجمالي الرصيد (${state.wallets.length} محافظ)</div>
            <div class="hero-balance">${formatMoney(primaryTotal, currency, hide)}</div>
            ${otherCurrenciesHtml ? `<div style="margin-bottom:12px;display:flex;gap:6px;flex-wrap:wrap">${otherCurrenciesHtml}</div>` : ''}
          </div>
          ${
            state.transactions.length === 0
              ? `<button class="hero-btn" data-action="seed-demo">✨ تحميل بيانات تجريبية</button>`
              : ''
          }
        </div>
        <div class="hero-actions">
          <button class="hero-btn" data-open-tx="expense">➖ مصروف جديد</button>
          <button class="hero-btn" data-open-tx="income">➕ دخل جديد</button>
          <button class="hero-btn" data-open-tx="transfer">⇄ تحويل بين المحافظ</button>
          <button class="hero-btn" data-nav="reports">📊 التحليل الذكي</button>
        </div>
      </section>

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
            ${analytics.insights
              .slice(0, 3)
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
                      <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:700">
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
            <button class="btn btn-soft btn-sm" data-nav="goals">عرض الكل</button>
          </div>
          ${
            activeGoals.length === 0
              ? `<div class="empty-state">أضف هدف ادخار (سفر، طوارئ، شراء جهاز) لمتابعة تقدمك.<br/><button class="btn btn-primary btn-sm" style="margin-top:10px" data-action="add-goal">+ هدف جديد</button></div>`
              : activeGoals
                  .map((g) => {
                    const pct = Math.min(100, Math.round(((g.currentAmount || 0) / (g.targetAmount || 1)) * 100));
                    return `
                      <div style="margin-bottom:14px">
                        <div style="display:flex;justify-content:space-between;font-size:14px;font-weight:700">
                          <span>${escapeHtml(g.icon || '🎯')} ${escapeHtml(g.name)}</span>
                          <span>${pct}%</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${pct}%;background:${g.color || 'var(--accent)'}"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;font-size:12px" class="muted">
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

export function renderTransactions(ctx) {
  const { state, filters } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';

  const filtered = state.transactions.filter((t) => {
    if (filters.type !== 'all' && t.type !== filters.type) return false;
    if (filters.walletId !== 'all' && t.walletId !== filters.walletId && t.toWalletId !== filters.walletId) return false;
    if (filters.categoryId !== 'all' && t.categoryId !== filters.categoryId) return false;
    if (filters.monthOnly && !(t.date || '').startsWith(ctx.selectedMonth)) return false;
    if (filters.search) {
      const q = filters.search.toLowerCase();
      const cat = state.categories.find((c) => c.id === t.categoryId);
      const hay = `${t.note || ''} ${t.personName || ''} ${cat?.name || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Group by date
  const groups = new Map();
  for (const t of filtered) {
    const key = t.date || 'بدون تاريخ';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  let listHtml = '';
  for (const [dateKey, items] of groups.entries()) {
    listHtml += `<div class="tx-group-date">📅 ${dateKey}</div><div class="tx-list">${items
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
          </select>
          <select id="tx-filter-wallet" class="select" style="flex:1;min-width:140px">
            <option value="all">كل المحافظ</option>
            ${state.wallets
              .map((w) => `<option value="${w.id}" ${filters.walletId === w.id ? 'selected' : ''}>${w.icon} ${escapeHtml(w.name)}</option>`)
              .join('')}
          </select>
          <select id="tx-filter-cat" class="select" style="flex:1;min-width:140px">
            <option value="all">كل التصنيفات</option>
            ${state.categories
              .map((c) => `<option value="${c.id}" ${filters.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
              .join('')}
          </select>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
            <input type="checkbox" id="tx-filter-month" ${filters.monthOnly ? 'checked' : ''} />
            <span>الشهر المحدد فقط</span>
          </label>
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
                    <div style="font-size:18px;font-weight:800">${w.icon || '👛'} ${escapeHtml(w.name)}</div>
                  </div>
                  <span class="badge" style="background:rgba(255,255,255,0.2);color:#fff">${w.currency}</span>
                </div>
                <div class="wallet-bal">${formatMoney(bal, w.currency, hide)}</div>
                <div class="wallet-actions">
                  <button class="wallet-btn" data-edit-wallet="${w.id}">✏️ تعديل</button>
                  <button class="wallet-btn" data-del-wallet="${w.id}">🗑️ حذف</button>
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
                      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
                        <div style="font-weight:800;font-size:15px">${escapeHtml(b.category.icon)} ${escapeHtml(b.category.name)}</div>
                        <span class="badge ${b.status === 'exceeded' ? 'badge-danger' : b.status === 'warning' ? 'badge-warn' : 'badge-ok'}">
                          ${b.status === 'exceeded' ? 'تجاوز الحد!' : b.status === 'warning' ? 'قارب الحد' : 'آمن'} (${b.pct}%)
                        </span>
                      </div>
                      <div class="progress-track">
                        <div class="progress-fill ${b.status === 'exceeded' ? 'danger' : b.status === 'warning' ? 'warn' : ''}" style="width:${Math.min(100, b.pct)}%"></div>
                      </div>
                      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:10px">
                        <span class="muted">المنفق: <strong>${formatMoney(b.spent, currency, hide)}</strong></span>
                        <span class="muted">${b.remaining >= 0 ? 'المتبقي' : 'الزيادة'}: <strong class="${b.remaining < 0 ? 'text-exp' : 'text-inc'}">${formatMoney(Math.abs(b.remaining), currency, hide)}</strong></span>
                      </div>
                      <div style="display:flex;gap:8px;justify-content:flex-end">
                        <button class="btn btn-outline btn-sm" data-edit-budget="${b.id}">✏️ تعديل</button>
                        <button class="btn btn-danger btn-sm" data-del-budget="${b.id}">🗑️ حذف</button>
                      </div>
                    </div>`
                  )
                  .join('')}
              </div>`
        }
      </div>
    </div>
  `;
}

export function renderDebts(ctx) {
  const { state, debtTab } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const today = todayISO();

  const activeOwedToMe = state.debts
    .filter((d) => d.type === 'owed_to_me' && d.status !== 'settled')
    .reduce((s, d) => s + Math.max(0, (d.totalAmount || 0) - (d.paidAmount || 0)), 0);
  const activeIOwe = state.debts
    .filter((d) => d.type === 'i_owe' && d.status !== 'settled')
    .reduce((s, d) => s + Math.max(0, (d.totalAmount || 0) - (d.paidAmount || 0)), 0);

  const list = state.debts.filter((d) => {
    if (debtTab === 'owed_to_me') return d.type === 'owed_to_me' && d.status !== 'settled';
    if (debtTab === 'i_owe') return d.type === 'i_owe' && d.status !== 'settled';
    if (debtTab === 'settled') return d.status === 'settled';
    return true;
  });

  return `
    <div class="stack">
      <div class="grid-2">
        <div class="stat-card">
          <div class="stat-icon inc">🤝</div>
          <div>
            <div class="stat-label">إجمالي ما لك عند الآخرين (متبقي)</div>
            <div class="stat-value text-inc">${formatMoney(activeOwedToMe, currency, hide)}</div>
          </div>
        </div>
        <div class="stat-card">
          <div class="stat-icon exp">📑</div>
          <div>
            <div class="stat-label">إجمالي ما عليك من ديون وأقساط (متبقي)</div>
            <div class="stat-value text-exp">${formatMoney(activeIOwe, currency, hide)}</div>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">🤝 سجل الديون والأقساط</h3>
          <button class="btn btn-primary btn-sm" data-action="add-debt">+ دين / قسط جديد</button>
        </div>

        <div class="tabs-row">
          <button class="tab-pill ${debtTab === 'all' ? 'active' : ''}" data-debt-tab="all">الكل</button>
          <button class="tab-pill ${debtTab === 'owed_to_me' ? 'active' : ''}" data-debt-tab="owed_to_me">لي (مستحقات)</button>
          <button class="tab-pill ${debtTab === 'i_owe' ? 'active' : ''}" data-debt-tab="i_owe">عليّ (ديون/أقساط)</button>
          <button class="tab-pill ${debtTab === 'settled' ? 'active' : ''}" data-debt-tab="settled">مسددة</button>
        </div>

        ${
          list.length === 0
            ? `<div class="empty-state">لا توجد سجلات في هذا القسم.</div>`
            : `<div class="grid-2">
                ${list
                  .map((d) => {
                    const rem = Math.max(0, (d.totalAmount || 0) - (d.paidAmount || 0));
                    const pct = Math.min(100, Math.round(((d.paidAmount || 0) / (d.totalAmount || 1)) * 100));
                    const isOverdue = d.status !== 'settled' && d.dueDate && d.dueDate < today;
                    const curr = d.currency || currency;
                    return `
                      <div class="card" style="background:var(--bg-elev);box-shadow:none">
                        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
                          <div>
                            <div style="font-weight:800;font-size:15px">👤 ${escapeHtml(d.personName)}</div>
                            <div class="muted" style="font-size:12px">${d.note ? escapeHtml(d.note) : ''} ${d.phone ? `• 📞 ${escapeHtml(d.phone)}` : ''}</div>
                          </div>
                          <span class="badge ${d.status === 'settled' ? 'badge-ok' : d.type === 'owed_to_me' ? 'badge-info' : 'badge-danger'}">
                            ${d.status === 'settled' ? 'مسدد بالكامل' : d.type === 'owed_to_me' ? 'لك' : 'عليك'}
                          </span>
                        </div>

                        <div class="progress-track">
                          <div class="progress-fill" style="width:${pct}%"></div>
                        </div>

                        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:8px">
                          <span>المدفوع: <strong>${formatMoney(d.paidAmount, curr, hide)}</strong></span>
                          <span>المتبقي: <strong class="${d.type === 'i_owe' ? 'text-exp' : 'text-inc'}">${formatMoney(rem, curr, hide)}</strong></span>
                        </div>

                        <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;margin-bottom:10px">
                          <span class="muted">الاستحقاق: ${d.dueDate || 'غير محدد'}</span>
                          ${isOverdue ? `<span class="badge badge-danger">متأخر!</span>` : ''}
                        </div>

                        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap">
                          ${d.status !== 'settled' ? `<button class="btn btn-primary btn-sm" data-pay-debt="${d.id}">💵 تسجيل دفعة</button>` : ''}
                          <button class="btn btn-danger btn-sm" data-del-debt="${d.id}">🗑️</button>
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

export function renderGoalsAndRecurring(ctx) {
  const { state } = ctx;
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;
  const freqLabel = { daily: 'يومي', weekly: 'أسبوعي', monthly: 'شهري', yearly: 'سنوي' };

  return `
    <div class="stack">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🚀 أهداف الادخار</h3>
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
                        <div style="display:flex;justify-content:space-between;align-items:center">
                          <div style="font-weight:800;font-size:16px">${escapeHtml(g.icon || '🎯')} ${escapeHtml(g.name)}</div>
                          <span class="badge badge-ok">${pct}%</span>
                        </div>
                        <div class="progress-track">
                          <div class="progress-fill" style="width:${pct}%;background:${g.color || 'var(--accent)'}"></div>
                        </div>
                        <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px">
                          <span>المدخر: <strong>${formatMoney(g.currentAmount, curr, hide)}</strong></span>
                          <span>الهدف: <strong>${formatMoney(g.targetAmount, curr, hide)}</strong></span>
                        </div>
                        <div class="muted" style="font-size:12px;margin-bottom:10px">
                          المتبقي: ${formatMoney(rem, curr, hide)} ${g.deadline ? `• الموعد المستهدف: ${g.deadline}` : ''}
                        </div>
                        <div style="display:flex;gap:8px;justify-content:flex-end">
                          <button class="btn btn-primary btn-sm" data-fund-goal="${g.id}">➕ إيداع مبلغ</button>
                          <button class="btn btn-danger btn-sm" data-del-goal="${g.id}">🗑️</button>
                        </div>
                      </div>`;
                  })
                  .join('')}
              </div>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">🔄 المعاملات المتكررة التلقائية</h3>
            <small class="muted">الراتب، الإيجار، الفواتير، والاشتراكات — تُضاف تلقائياً في موعدها</small>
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
                          <div class="tx-cat-icon" style="background:${cat?.color || '#64748b'}26">${escapeHtml(cat?.icon || '🔄')}</div>
                          <div class="tx-info">
                            <div class="tx-title">${escapeHtml(r.title)} <span class="badge ${r.active ? 'badge-ok' : 'badge-warn'}">${r.active ? 'مفعّلة' : 'متوقفة'}</span></div>
                            <div class="tx-meta">
                              <span>${freqLabel[r.frequency] || r.frequency}</span>
                              <span>• التنفيذ القادم: ${r.nextRunDate || '-'}</span>
                              ${w ? `<span>• ${w.icon} ${escapeHtml(w.name)}</span>` : ''}
                            </div>
                          </div>
                        </div>
                        <div class="tx-right">
                          <div class="tx-amount ${r.type === 'income' ? 'text-inc' : 'text-exp'}">${formatMoney(r.amount, w?.currency || currency, hide)}</div>
                          <button class="btn btn-soft btn-sm" data-run-rec="${r.id}" title="تسجيل الآن">▶️</button>
                          <button class="btn btn-outline btn-sm" data-toggle-rec="${r.id}">${r.active ? 'إيقاف' : 'تفعيل'}</button>
                          <button class="btn btn-danger btn-sm" data-del-rec="${r.id}">🗑️</button>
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
          <h3 class="card-title">🏷️ التصنيفات (${state.categories.length})</h3>
          <button class="btn btn-primary btn-sm" data-action="add-category">+ تصنيف مخصص</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${state.categories
            .map(
              (c) => `
              <span class="badge" style="background:${c.color}22;color:var(--text);border:1px solid ${c.color}55;padding:6px 10px;font-size:13px;gap:6px">
                ${escapeHtml(c.icon)} ${escapeHtml(c.name)}
                <small class="muted">(${c.type === 'income' ? 'دخل' : 'مصروف'})</small>
                ${!c.id.startsWith('exp_') && !c.id.startsWith('inc_') ? `<button style="border:none;background:none;cursor:pointer;color:var(--danger);padding:0 2px" data-del-cat="${c.id}">✕</button>` : ''}
              </span>`
            )
            .join('')}
        </div>
      </div>
    </div>
  `;
}

/* ==================== MODALS ==================== */

export function openTransactionModal(ctx, initialType = 'expense', editTx = null) {
  const { state, refresh } = ctx;
  let currentType = editTx ? editTx.type : initialType;
  let receiptDataUrl = editTx?.receiptImage || '';

  const buildCategoryOptions = (type) =>
    state.categories
      .filter((c) => c.type === type)
      .map((c) => `<option value="${c.id}" ${editTx?.categoryId === c.id ? 'selected' : ''}>${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
      .join('');

  const walletOptions = (selectedId) =>
    state.wallets
      .map((w) => `<option value="${w.id}" ${selectedId === w.id ? 'selected' : ''}>${w.icon} ${escapeHtml(w.name)} (${w.currency})</option>`)
      .join('');

  const html = `
    <form id="tx-form">
      <div class="segmented" id="tx-type-seg">
        <button type="button" data-t="expense" class="${currentType === 'expense' ? 'active exp' : ''}">مصروف</button>
        <button type="button" data-t="income" class="${currentType === 'income' ? 'active inc' : ''}">دخل</button>
        <button type="button" data-t="transfer" class="${currentType === 'transfer' ? 'active trf' : ''}">تحويل</button>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">المبلغ *</label>
          <input type="number" step="any" min="0.01" required class="input" id="tx-amount" placeholder="0.00" value="${editTx?.amount ?? ''}" />
        </div>
        <div class="form-group">
          <label class="form-label">التاريخ *</label>
          <input type="date" required class="input" id="tx-date" value="${editTx?.date || todayISO()}" />
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label" id="tx-wallet-label">${currentType === 'transfer' ? 'من محفظة' : 'المحفظة'}</label>
          <select class="select" id="tx-wallet">${walletOptions(editTx?.walletId || state.wallets[0]?.id)}</select>
        </div>
        <div class="form-group ${currentType === 'transfer' ? '' : 'hidden'}" id="tx-towallet-group">
          <label class="form-label">إلى محفظة</label>
          <select class="select" id="tx-towallet">${walletOptions(editTx?.toWalletId || state.wallets[1]?.id || state.wallets[0]?.id)}</select>
        </div>
        <div class="form-group ${currentType === 'transfer' ? 'hidden' : ''}" id="tx-cat-group">
          <label class="form-label">التصنيف</label>
          <select class="select" id="tx-category">${buildCategoryOptions(currentType === 'income' ? 'income' : 'expense')}</select>
        </div>
      </div>

      <div class="form-row">
        <div class="form-group">
          <label class="form-label">ملاحظة</label>
          <input type="text" class="input" id="tx-note" placeholder="مثلاً: غداء، فاتورة كهرباء..." value="${escapeHtml(editTx?.note || '')}" />
        </div>
        <div class="form-group">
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

      <button type="submit" class="btn btn-primary btn-full">${editTx ? 'حفظ التعديلات' : 'حفظ المعاملة'}</button>
    </form>
  `;

  openModal(editTx ? 'تعديل معاملة' : 'إضافة معاملة جديدة', html, (body) => {
    const seg = body.querySelector('#tx-type-seg');
    const catGroup = body.querySelector('#tx-cat-group');
    const toWGroup = body.querySelector('#tx-towallet-group');
    const walletLabel = body.querySelector('#tx-wallet-label');
    const catSelect = body.querySelector('#tx-category');

    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-t]');
      if (!btn) return;
      currentType = btn.dataset.t;
      seg.querySelectorAll('button').forEach((b) => (b.className = ''));
      btn.className = `active ${currentType === 'expense' ? 'exp' : currentType === 'income' ? 'inc' : 'trf'}`;
      if (currentType === 'transfer') {
        catGroup.classList.add('hidden');
        toWGroup.classList.remove('hidden');
        walletLabel.textContent = 'من محفظة';
      } else {
        catGroup.classList.remove('hidden');
        toWGroup.classList.add('hidden');
        walletLabel.textContent = 'المحفظة';
        catSelect.innerHTML = buildCategoryOptions(currentType);
      }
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
      const walletId = body.querySelector('#tx-wallet').value;
      const toWalletId = body.querySelector('#tx-towallet').value;
      const categoryId = body.querySelector('#tx-category').value;
      const note = body.querySelector('#tx-note').value.trim();
      const personName = body.querySelector('#tx-person').value.trim();

      if (currentType === 'transfer' && walletId === toWalletId) {
        showToast('اختر محفظة مختلفة للتحويل إليها');
        return;
      }

      const item = {
        id: editTx ? editTx.id : uid('tx'),
        type: currentType,
        amount,
        date,
        walletId,
        toWalletId: currentType === 'transfer' ? toWalletId : null,
        categoryId: currentType === 'transfer' ? null : categoryId,
        note,
        personName,
        receiptImage: receiptDataUrl || '',
        createdAt: editTx?.createdAt || new Date().toISOString()
      };

      await db.put('transactions', item);
      closeModal();
      showToast(editTx ? 'تم تحديث المعاملة' : 'تمت إضافة المعاملة بنجاح');
      await refresh();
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

export function openDebtModal(ctx) {
  const { state, refresh } = ctx;
  const html = `
    <form id="debt-form">
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع</label>
          <select class="select" id="d-type">
            <option value="owed_to_me">لي (مستحقات عند شخص)</option>
            <option value="i_owe">عليّ (دين أو قسط)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">اسم الشخص أو الجهة *</label>
          <input required class="input" id="d-person" placeholder="مثلاً: محمد، قسط السيارة" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">إجمالي المبلغ *</label>
          <input type="number" step="any" min="1" required class="input" id="d-total" />
        </div>
        <div class="form-group">
          <label class="form-label">المدفوع حتى الآن</label>
          <input type="number" step="any" min="0" class="input" id="d-paid" value="0" />
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">تاريخ الاستحقاق</label>
          <input type="date" class="input" id="d-due" />
        </div>
        <div class="form-group">
          <label class="form-label">رقم الهاتف (اختياري)</label>
          <input type="tel" class="input" id="d-phone" placeholder="01xxxxxxxxx" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">ملاحظات</label>
        <input class="input" id="d-note" placeholder="تفاصيل الدين أو القسط" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">حفظ</button>
    </form>
  `;
  openModal('إضافة دين أو قسط', html, (body) => {
    body.querySelector('#debt-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const totalAmount = Number(body.querySelector('#d-total').value);
      const paidAmount = Number(body.querySelector('#d-paid').value) || 0;
      const item = {
        id: uid('d'),
        type: body.querySelector('#d-type').value,
        personName: body.querySelector('#d-person').value.trim(),
        phone: body.querySelector('#d-phone').value.trim(),
        totalAmount,
        paidAmount,
        currency: state.settings.defaultCurrency,
        startDate: todayISO(),
        dueDate: body.querySelector('#d-due').value,
        note: body.querySelector('#d-note').value.trim(),
        payments: [],
        status: paidAmount >= totalAmount ? 'settled' : 'active'
      };
      await db.put('debts', item);
      closeModal();
      showToast('تمت الإضافة بنجاح');
      await refresh();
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
            ${state.wallets.map((w) => `<option value="${w.id}">${w.icon} ${escapeHtml(w.name)}</option>`).join('')}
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

export function openCategoryModal(ctx) {
  const { refresh } = ctx;
  const html = `
    <form id="cat-form">
      <div class="form-group">
        <label class="form-label">اسم التصنيف *</label>
        <input required class="input" id="c-name" placeholder="مثلاً: حيوانات أليفة، كتب..." />
      </div>
      <div class="form-row">
        <div class="form-group">
          <label class="form-label">النوع</label>
          <select class="select" id="c-type">
            <option value="expense">مصروف</option>
            <option value="income">دخل</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">الأيقونة (إيموجي)</label>
          <input class="input" id="c-icon" value="🏷️" />
        </div>
      </div>
      <div class="form-group">
        <label class="form-label">اللون</label>
        <input type="color" class="input" style="height:42px;padding:4px" id="c-color" value="#6366f1" />
      </div>
      <button type="submit" class="btn btn-primary btn-full">إضافة التصنيف</button>
    </form>
  `;
  openModal('تصنيف مخصص جديد', html, (body) => {
    body.querySelector('#cat-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await db.put('categories', {
        id: uid('cat'),
        name: body.querySelector('#c-name').value.trim(),
        type: body.querySelector('#c-type').value,
        icon: body.querySelector('#c-icon').value.trim() || '🏷️',
        color: body.querySelector('#c-color').value
      });
      closeModal();
      showToast('تمت إضافة التصنيف');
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

export function openMobileMoreModal(navigate) {
  const html = `
    <div class="stack" style="gap:10px">
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="budgets">🎯 الميزانيات الذكية</button>
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="debts">🤝 الديون والأقساط</button>
      <button class="btn btn-outline btn-full" style="justify-content:flex-start" data-go="goals">🚀 أهداف الادخار والمعاملات المتكررة</button>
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

export { downloadJSONBackup, exportTransactionsCSV, printMonthlyReport, resetAllData, seedDemoData };