import { formatMoney, currentMonthKey } from './defaults.js';

export function computeWalletBalances(state) {
  const map = new Map();
  for (const w of state.wallets) {
    map.set(w.id, Number(w.initialBalance) || 0);
  }
  for (const tx of state.transactions) {
    if (tx.excludeFromBalance) continue;
    const amt = Number(tx.amount) || 0;
    if (tx.type === 'income') {
      if (map.has(tx.walletId)) map.set(tx.walletId, map.get(tx.walletId) + amt);
    } else if (tx.type === 'expense') {
      if (map.has(tx.walletId)) map.set(tx.walletId, map.get(tx.walletId) - amt);
    } else if (tx.type === 'transfer') {
      if (map.has(tx.walletId)) map.set(tx.walletId, map.get(tx.walletId) - amt);
      const received = Number(tx.receivedAmount) || amt;
      if (map.has(tx.toWalletId)) map.set(tx.toWalletId, map.get(tx.toWalletId) + received);
    } else if (tx.type === 'debt') {
      const dir = tx.debtDirection;
      if (dir === 'lend' || dir === 'repay_out') {
        if (map.has(tx.walletId)) map.set(tx.walletId, map.get(tx.walletId) - amt);
      } else if (dir === 'borrow' || dir === 'repay_in') {
        if (map.has(tx.walletId)) map.set(tx.walletId, map.get(tx.walletId) + amt);
      }
    }
  }
  return map;
}

export function getMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString('ar-EG', { month: 'long', year: 'numeric' });
}

export function getShortMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(y, m - 1, 1);
  return dt.toLocaleDateString('ar-EG', { month: 'short' });
}

export function shiftMonth(monthKey, delta) {
  const [y, m] = monthKey.split('-').map(Number);
  const dt = new Date(y, m - 1 + delta, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

export function computeMonthStats(state, monthKey = currentMonthKey(), opts = {}) {
  const walletFilterSet = Array.isArray(opts.walletIds) ? new Set(opts.walletIds) : null;
  const hiddenWalletIds = new Set(
    (state.wallets || []).filter((w) => w.excludeFromTotal).map((w) => w.id)
  );

  const txs = state.transactions.filter((t) => {
    if (!(t.date || '').startsWith(monthKey)) return false;
    if (t.excludeFromStats) return false;
    if (walletFilterSet) {
      return walletFilterSet.has(t.walletId);
    }
    if (t.walletId && hiddenWalletIds.has(t.walletId)) return false;
    return true;
  });

  let income = 0;
  let expense = 0;
  const byCategory = new Map();

  for (const t of txs) {
    const amt = Number(t.amount) || 0;
    if (t.type === 'income') {
      income += amt;
    } else if (t.type === 'expense') {
      expense += amt;
      const catKey = t.categoryId || (t.isNoqt ? '__noqt__' : '__other__');
      byCategory.set(catKey, (byCategory.get(catKey) || 0) + amt);
    }
  }

  const net = income - expense;
  const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 100) : 0;

  const categoryBreakdown = Array.from(byCategory.entries())
    .map(([categoryId, total]) => {
      const cat =
        categoryId === '__noqt__'
          ? { id: '__noqt__', name: 'نقوط ومجاملات', icon: '🎁', color: '#f59e0b' }
          : state.categories.find((c) => c.id === categoryId) || {
              id: categoryId,
              name: 'أخرى',
              icon: '📦',
              color: '#94a3b8'
            };
      return {
        category: cat,
        total,
        percent: expense > 0 ? Math.round((total / expense) * 100) : 0
      };
    })
    .sort((a, b) => b.total - a.total);

  return { monthKey, income, expense, net, savingsRate, count: txs.length, categoryBreakdown };
}

export function computeBudgetStatuses(state, monthKey = currentMonthKey()) {
  const monthBudgets = state.budgets.filter((b) => b.month === monthKey);
  const stats = computeMonthStats(state, monthKey);
  const spendMap = new Map(stats.categoryBreakdown.map((c) => [c.category.id, c.total]));

  return monthBudgets.map((b) => {
    const spent = spendMap.get(b.categoryId) || 0;
    const limit = Number(b.limitAmount) || 1;
    const pct = Math.round((spent / limit) * 100);
    const cat = state.categories.find((c) => c.id === b.categoryId) || {
      name: 'تصنيف محذوف',
      icon: '📦',
      color: '#94a3b8'
    };
    let status = 'ok';
    if (pct >= 100) status = 'exceeded';
    else if (pct >= (b.alertThresholdPct || 80)) status = 'warning';

    return {
      ...b,
      category: cat,
      spent,
      remaining: limit - spent,
      pct,
      status
    };
  });
}

export function computeSmartAnalytics(state, monthKey = currentMonthKey()) {
  const curr = computeMonthStats(state, monthKey);
  const prevKey = shiftMonth(monthKey, -1);
  const prev = computeMonthStats(state, prevKey);
  const currency = state.settings.defaultCurrency || 'EGP';
  const hide = !!state.settings.hideBalances;

  // Days elapsed & forecast
  const [y, m] = monthKey.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const now = new Date();
  const isCurrentMonth = monthKey === currentMonthKey();
  const daysElapsed = isCurrentMonth ? Math.max(1, now.getDate()) : daysInMonth;
  const daysRemaining = Math.max(0, daysInMonth - daysElapsed);

  const dailyAverage = curr.expense / daysElapsed;
  const projectedMonthExpense = isCurrentMonth
    ? Math.round(dailyAverage * daysInMonth)
    : curr.expense;
  const projectedNet = curr.income - projectedMonthExpense;

  // Month-over-month delta
  const expenseDeltaPct =
    prev.expense > 0 ? Math.round(((curr.expense - prev.expense) / prev.expense) * 100) : null;
  const incomeDeltaPct =
    prev.income > 0 ? Math.round(((curr.income - prev.income) / prev.income) * 100) : null;

  // Highest spending weekday in this month (excluding hidden wallets & excludeFromStats)
  const hiddenWalletIds = new Set(
    (state.wallets || []).filter((w) => w.excludeFromTotal).map((w) => w.id)
  );
  const dayNames = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const byWeekday = [0, 0, 0, 0, 0, 0, 0];
  for (const tx of state.transactions) {
    if (
      tx.type === 'expense' &&
      !tx.excludeFromStats &&
      (!tx.walletId || !hiddenWalletIds.has(tx.walletId)) &&
      tx.date &&
      /^\d{4}-\d{2}-\d{2}$/.test(tx.date) &&
      tx.date.startsWith(monthKey)
    ) {
      const [ty, tm, td] = tx.date.split('-').map(Number);
      const wd = new Date(ty, tm - 1, td).getDay();
      if (wd >= 0 && wd <= 6) byWeekday[wd] += Number(tx.amount) || 0;
    }
  }
  let topDayIndex = -1;
  let topDayTotal = 0;
  byWeekday.forEach((val, idx) => {
    if (val > topDayTotal) {
      topDayTotal = val;
      topDayIndex = idx;
    }
  });

  // 6-month trend
  const sixMonths = [];
  for (let i = 5; i >= 0; i--) {
    const mk = shiftMonth(monthKey, -i);
    const s = computeMonthStats(state, mk);
    sixMonths.push({
      monthKey: mk,
      label: getShortMonthLabel(mk),
      income: s.income,
      expense: s.expense
    });
  }

  // Generate smart Arabic insights
  const insights = [];

  if (curr.expense === 0 && curr.income === 0) {
    insights.push({
      tone: 'info',
      icon: '💡',
      title: 'ابدأ بتسجيل معاملاتك',
      text: 'أضف أول مصروف أو دخل هذا الشهر ليبدأ التحليل الذكي وتوقعات نهاية الشهر تلقائياً.'
    });
  } else {
    if (isCurrentMonth && curr.expense > 0) {
      insights.push({
        tone: projectedNet >= 0 ? 'good' : 'danger',
        icon: '🔮',
        title: 'توقع نهاية الشهر',
        text: `بمعدل إنفاق يومي ${formatMoney(dailyAverage, currency, hide)}، يُتوقع أن يصل إجمالي مصاريفك إلى ${formatMoney(projectedMonthExpense, currency, hide)} بنهاية الشهر (${daysRemaining} يوم متبقٍ).`
      });
    }

    if (expenseDeltaPct !== null) {
      if (expenseDeltaPct > 10) {
        insights.push({
          tone: 'warn',
          icon: '📈',
          title: 'ارتفاع في المصاريف مقارنة بالشهر الماضي',
          text: `مصاريفك ارتفعت بنسبة ${expenseDeltaPct}% مقارنة بشهر ${getShortMonthLabel(prevKey)} (${formatMoney(prev.expense, currency, hide)}).`
        });
      } else if (expenseDeltaPct < -5) {
        insights.push({
          tone: 'good',
          icon: '🎉',
          title: 'أداء ممتاز في تقليل الصرف',
          text: `مصاريفك أقل بنسبة ${Math.abs(expenseDeltaPct)}% مقارنة بشهر ${getShortMonthLabel(prevKey)}. استمر هكذا!`
        });
      }
    }

    if (curr.categoryBreakdown.length > 0) {
      const top = curr.categoryBreakdown[0];
      insights.push({
        tone: top.percent >= 40 ? 'warn' : 'info',
        icon: top.category.icon,
        title: `أعلى بند إنفاق: ${top.category.name}`,
        text: `استحوذ على ${top.percent}% من إجمالي مصاريف الشهر بقيمة ${formatMoney(top.total, currency, hide)}.`
      });
    }

    if (curr.income > 0) {
      insights.push({
        tone: curr.savingsRate >= 20 ? 'good' : curr.savingsRate > 0 ? 'info' : 'danger',
        icon: '💰',
        title: `معدل الادخار: ${curr.savingsRate}%`,
        text:
          curr.savingsRate >= 20
            ? 'رائع! أنت تدخر أكثر من 20% من دخلك هذا الشهر.'
            : curr.savingsRate > 0
            ? 'جيد، يمكنك محاولة رفع معدل الادخار نحو 20% بتقليل البنود غير الأساسية.'
            : 'انتبه: مصاريفك تجاوزت دخلك هذا الشهر، راجع الميزانية والبنود الأعلى.'
      });
    }

    if (topDayIndex >= 0) {
      insights.push({
        tone: 'info',
        icon: '📅',
        title: `أكثر يوم تنفق فيه: ${dayNames[topDayIndex]}`,
        text: `بلغ إجمالي إنفاقك في أيام ${dayNames[topDayIndex]} نحو ${formatMoney(topDayTotal, currency, hide)}.`
      });
    }
  }

  // Budget alerts
  const budgets = computeBudgetStatuses(state, monthKey);
  const alertBudgets = budgets.filter((b) => b.status === 'exceeded' || b.status === 'warning');
  for (const b of alertBudgets.slice(0, 2)) {
    insights.unshift({
      tone: b.status === 'exceeded' ? 'danger' : 'warn',
      icon: b.status === 'exceeded' ? '🚨' : '⚠️',
      title:
        b.status === 'exceeded'
          ? `تجاوزت ميزانية ${b.category.name}`
          : `اقتربت من حد ميزانية ${b.category.name}`,
      text: `أنفقت ${formatMoney(b.spent, currency, hide)} من أصل ${formatMoney(b.limitAmount, currency, hide)} (${b.pct}%).`
    });
  }

  return {
    curr,
    prev,
    daysInMonth,
    daysElapsed,
    daysRemaining,
    dailyAverage,
    projectedMonthExpense,
    projectedNet,
    expenseDeltaPct,
    incomeDeltaPct,
    sixMonths,
    insights,
    budgets
  };
}

export function renderDonutChartSVG(breakdown, totalExpense, currency, hide) {
  if (!breakdown.length || totalExpense <= 0) {
    return `<div class="empty-chart">لا توجد مصاريف مسجلة في هذه الفترة لعرض الرسم البياني.</div>`;
  }
  const size = 200;
  const cx = 100;
  const cy = 100;
  const r = 74;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  const slices = breakdown.slice(0, 7);
  const othersTotal = breakdown.slice(7).reduce((acc, item) => acc + item.total, 0);
  if (othersTotal > 0) {
    slices.push({
      category: { name: 'تصنيفات أخرى', icon: '📦', color: '#64748b' },
      total: othersTotal,
      percent: Math.round((othersTotal / totalExpense) * 100)
    });
  }

  const circles = slices
    .map((s) => {
      const len = (s.total / totalExpense) * circumference;
      const dash = `${len} ${circumference - len}`;
      const el = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="${s.category.color}" stroke-width="24" stroke-dasharray="${dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"><title>${s.category.name}: ${formatMoney(s.total, currency, hide)} (${s.percent}%)</title></circle>`;
      offset += len;
      return el;
    })
    .join('');

  const legend = slices
    .map(
      (s) => `
      <div class="legend-item">
        <span class="legend-dot" style="background:${s.category.color}"></span>
        <span class="legend-name">${s.category.icon} ${s.category.name}</span>
        <span class="legend-val">${formatMoney(s.total, currency, hide)} <small>(${s.percent}%)</small></span>
      </div>`
    )
    .join('');

  return `
    <div class="donut-wrap">
      <div class="donut-svg-box">
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="var(--border)" stroke-width="24" opacity="0.25"/>
          ${circles}
        </svg>
        <div class="donut-center">
          <small>إجمالي المصاريف</small>
          <strong>${formatMoney(totalExpense, currency, hide)}</strong>
        </div>
      </div>
      <div class="donut-legend">${legend}</div>
    </div>
  `;
}

export function renderMonthlyBarChartSVG(sixMonths, currency, hide) {
  const maxVal = Math.max(
    100,
    ...sixMonths.map((m) => Math.max(m.income, m.expense))
  );
  const w = 520;
  const h = 210;
  const padBottom = 32;
  const padTop = 16;
  const chartH = h - padBottom - padTop;
  const groupW = w / sixMonths.length;

  const bars = sixMonths
    .map((m, i) => {
      const xCenter = i * groupW + groupW / 2;
      const incH = Math.max(2, (m.income / maxVal) * chartH);
      const expH = Math.max(2, (m.expense / maxVal) * chartH);
      const incY = padTop + chartH - incH;
      const expY = padTop + chartH - expH;
      return `
        <g>
          <rect x="${xCenter - 22}" y="${incY}" width="18" height="${incH}" rx="5" fill="#10b981">
            <title>دخل ${m.label}: ${formatMoney(m.income, currency, hide)}</title>
          </rect>
          <rect x="${xCenter + 4}" y="${expY}" width="18" height="${expH}" rx="5" fill="#f43f5e">
            <title>مصروف ${m.label}: ${formatMoney(m.expense, currency, hide)}</title>
          </rect>
          <text x="${xCenter}" y="${h - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="12">${m.label}</text>
        </g>
      `;
    })
    .join('');

  return `
    <div class="bar-chart-wrap">
      <div class="bar-chart-legend">
        <span><i style="background:#10b981"></i> الدخل</span>
        <span><i style="background:#f43f5e"></i> المصاريف</span>
      </div>
      <svg viewBox="0 0 ${w} ${h}" class="bar-svg" preserveAspectRatio="xMidYMid meet">
        <line x1="8" y1="${padTop + chartH}" x2="${w - 8}" y2="${padTop + chartH}" stroke="var(--border)" stroke-width="1"/>
        ${bars}
      </svg>
    </div>
  `;
}
