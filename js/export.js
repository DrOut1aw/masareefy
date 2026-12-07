import { formatMoney, todayISO } from './defaults.js';
import { exportFullBackup } from './db.js';
import { computeMonthStats, getMonthLabel } from './analytics.js';

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportTransactionsCSV(state, filteredTx = null) {
  const list = filteredTx || state.transactions;
  const headers = ['التاريخ', 'النوع', 'التصنيف', 'المحفظة', 'إلى محفظة', 'المبلغ', 'الشخص/الجهة', 'ملاحظات'];
  const typeMap = { expense: 'مصروف', income: 'دخل', transfer: 'تحويل', debt: 'دين / سلفة' };
  const debtDirMap = {
    lend: 'أقرضت / أعطيت (لي)',
    borrow: 'استلفت / أخذت (عليّ)',
    repay_in: 'استلمت سداد دين',
    repay_out: 'سددت دين'
  };

  const escapeCSV = (val) => {
    const s = String(val ?? '').replace(/"/g, '""');
    return `"${s}"`;
  };

  const rows = list.map((t) => {
    const cat = state.categories.find((c) => c.id === t.categoryId);
    const w = state.wallets.find((x) => x.id === t.walletId);
    const toW = state.wallets.find((x) => x.id === t.toWalletId);
    return [
      t.date || '',
      typeMap[t.type] || t.type,
      cat
        ? cat.name
        : t.type === 'transfer'
          ? 'تحويل بين المحافظ'
          : t.type === 'debt'
            ? debtDirMap[t.debtDirection] || 'دين / سلفة'
            : 'أخرى',
      w ? `${w.name} (${w.currency})` : '',
      toW ? `${toW.name} (${toW.currency})` : '',
      t.amount,
      t.personName || '',
      t.note || ''
    ].map(escapeCSV).join(',');
  });

  // UTF-8 BOM ensures Arabic displays properly in Excel
  const csvContent = '\uFEFF' + [headers.map(escapeCSV).join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, `masareefy-transactions-${todayISO()}.csv`);
}

export async function downloadJSONBackup() {
  const backup = await exportFullBackup();
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  triggerDownload(blob, `masareefy-backup-${todayISO()}.json`);
}

export function printMonthlyReport(state, monthKey) {
  const stats = computeMonthStats(state, monthKey);
  const currency = state.settings.defaultCurrency || 'EGP';
  const txs = state.transactions.filter((t) => (t.date || '').startsWith(monthKey));

  const rowsHtml = txs
    .map((t) => {
      const cat = state.categories.find((c) => c.id === t.categoryId);
      const w = state.wallets.find((x) => x.id === t.walletId);
      const typeLabel =
        t.type === 'income'
          ? 'دخل'
          : t.type === 'expense'
            ? 'مصروف'
            : t.type === 'debt'
              ? 'دين / سلفة'
              : 'تحويل';
      const debtOut = t.type === 'debt' && (t.debtDirection === 'lend' || t.debtDirection === 'repay_out');
      const amtColor =
        t.type === 'income' || (t.type === 'debt' && !debtOut)
          ? '#059669'
          : t.type === 'expense' || debtOut
            ? '#e11d48'
            : '#2563eb';
      return `
        <tr>
          <td>${t.date}</td>
          <td>${typeLabel}</td>
          <td>${cat ? cat.name : t.type === 'debt' ? (t.personName || 'دين / سلفة') : 'تحويل'}</td>
          <td>${w ? w.name : '-'}</td>
          <td>${t.note || '-'}</td>
          <td style="font-weight:700;color:${amtColor}">${formatMoney(t.amount, w?.currency || currency)}</td>
        </tr>`;
    })
    .join('');

  const html = `<!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <title>تقرير مصاريفي - ${getMonthLabel(monthKey)}</title>
    <style>
      body { font-family: Tahoma, Arial, sans-serif; padding: 24px; color: #0f172a; }
      h1 { margin: 0 0 6px; color: #059669; }
      .meta { color: #475569; margin-bottom: 20px; }
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 24px; }
      .box { border: 1px solid #cbd5e1; border-radius: 10px; padding: 14px; }
      .box small { color: #64748b; display: block; }
      .box strong { font-size: 20px; }
      table { width: 100%; border-collapse: collapse; font-size: 13px; }
      th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: right; }
      th { background: #f1f5f9; }
    </style>
  </head>
  <body>
    <h1>تقرير مصاريفي المالي</h1>
    <div class="meta">الفترة: ${getMonthLabel(monthKey)} — تاريخ الطباعة: ${todayISO()}</div>
    <div class="grid">
      <div class="box"><small>إجمالي الدخل</small><strong style="color:#059669">${formatMoney(stats.income, currency)}</strong></div>
      <div class="box"><small>إجمالي المصاريف</small><strong style="color:#e11d48">${formatMoney(stats.expense, currency)}</strong></div>
      <div class="box"><small>الصافي (الادخار ${stats.savingsRate}%)</small><strong>${formatMoney(stats.net, currency)}</strong></div>
    </div>
    <table>
      <thead>
        <tr><th>التاريخ</th><th>النوع</th><th>التصنيف</th><th>المحفظة</th><th>ملاحظات</th><th>المبلغ</th></tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="6" style="text-align:center">لا توجد معاملات</td></tr>'}</tbody>
    </table>
    <script>window.onload = () => window.print();</script>
  </body>
  </html>`;

  const w = window.open('', '_blank');
  if (w) {
    w.document.write(html);
    w.document.close();
  }
}

export function compressReceiptImage(file, maxDim = 1000, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = reject;
    reader.onload = () => {
      const img = new Image();
      img.onerror = reject;
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
