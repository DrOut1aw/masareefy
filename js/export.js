import { formatMoney, todayISO } from './defaults.js';
import { exportFullBackup } from './db.js';
import { computeMonthStats, getMonthLabel } from './analytics.js';

function escapeHtml(val = '') {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function resolveContactName(state, tx) {
  if (tx?.contactId && Array.isArray(state?.contacts)) {
    const contact = state.contacts.find((c) => c.id === tx.contactId);
    if (contact?.name) return contact.name;
  }
  return tx?.personName || '';
}

function resolveContactLineage(state, tx) {
  if (!tx?.contactId || !Array.isArray(state?.contacts)) return '';
  const byId = new Map(state.contacts.map((c) => [c.id, c]));
  let curr = byId.get(tx.contactId);
  if (!curr) return '';
  const chain = [];
  const visited = new Set();
  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (curr.name) chain.push(curr.name);
    if (curr.parentContactId && byId.has(curr.parentContactId)) {
      curr = byId.get(curr.parentContactId);
    } else {
      if (curr.familyName) chain.push(curr.familyName);
      break;
    }
  }
  return chain.join(' ← ');
}

function formatNoqtSummary(t) {
  if (!t?.isNoqt) return '';
  const parts = [];
  const dirLabel = t.noqtDirection === 'on_us' ? 'نقوط علينا' : 'نقوط لنا';
  parts.push(dirLabel);
  if (t.noqtOccasion) parts.push(`المناسبة: ${t.noqtOccasion}`);
  const gType = t.noqtGiftType || 'cash';
  const gTypeLabel = gType === 'in_kind' ? 'عيني' : gType === 'both' ? 'نقدي + عيني' : 'نقدي';
  parts.push(`نوع النقوط: ${gTypeLabel}`);
  if ((gType === 'in_kind' || gType === 'both') && t.noqtGiftDesc) {
    parts.push(`الهدية: ${t.noqtGiftDesc}`);
  }
  if (t.noqtVia) parts.push(`بواسطة: ${t.noqtVia}`);
  return parts.join(' | ');
}

function resolveSubscriptionName(state, tx) {
  if (tx?.subscriptionId && Array.isArray(state?.settings?.subscriptions)) {
    const sub = state.settings.subscriptions.find((s) => s.id === tx.subscriptionId);
    if (sub?.name) return sub.name;
  }
  return '';
}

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
  const headers = [
    'التاريخ',
    'الوقت',
    'النوع',
    'التصنيف',
    'المحفظة',
    'إلى محفظة',
    'المبلغ',
    'الشخص/الجهة',
    'ملاحظات',
    'خيارات الاستبعاد'
  ];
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
    const personName = resolveContactName(state, t);
    const lineage = t.isNoqt ? resolveContactLineage(state, t) : '';
    const subName = resolveSubscriptionName(state, t);
    const noqtInfo = t.isNoqt ? formatNoqtSummary(t) : '';
    const baseNote = subName
      ? t.note && t.note !== subName
        ? `اشتراك: ${subName} — ${t.note}`
        : `اشتراك: ${subName}`
      : t.note || '';
    const noteWithMeta = [noqtInfo, baseNote].filter(Boolean).join(' — ');
    const exFlags = [];
    if (t.excludeFromBalance) exFlags.push('لا يؤثر على الرصيد');
    if (t.excludeFromStats) exFlags.push('مستبعد من الإحصائيات');
    const typeDisplay = t.isNoqt
      ? t.noqtDirection === 'on_us'
        ? 'نقوط علينا'
        : 'نقوط لنا'
      : typeMap[t.type] || t.type;
    const catDisplay = t.isNoqt
      ? t.noqtOccasion
        ? `نقوط (${t.noqtOccasion})`
        : 'نقوط ومجاملات'
      : cat
        ? cat.name
        : t.type === 'transfer'
          ? 'تحويل بين المحافظ'
          : t.type === 'debt'
            ? debtDirMap[t.debtDirection] || 'دين / سلفة'
            : 'أخرى';
    return [
      t.date || 'بدون تاريخ',
      t.time || '',
      typeDisplay,
      catDisplay,
      w ? `${w.name} (${w.currency})` : t.type === 'debt' || t.excludeFromBalance ? 'بدون محفظة / أرشيف' : '',
      toW ? `${toW.name} (${toW.currency})` : '',
      t.isNoqt && t.noqtGiftType === 'in_kind' ? `هدية عينية: ${t.noqtGiftDesc || 'هدية'}` : t.amount,
      lineage || personName,
      noteWithMeta,
      exFlags.join(' | ')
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
  const safeMonthLabel = escapeHtml(getMonthLabel(monthKey));
  const safeToday = escapeHtml(todayISO());

  const rowsHtml = txs
    .map((t) => {
      const cat = state.categories.find((c) => c.id === t.categoryId);
      const w = state.wallets.find((x) => x.id === t.walletId);
      const personName = resolveContactName(state, t);
      const lineage = t.isNoqt ? resolveContactLineage(state, t) : '';
      const subName = resolveSubscriptionName(state, t);
      const noqtInfo = t.isNoqt ? formatNoqtSummary(t) : '';
      const typeLabel = t.isNoqt
        ? t.noqtDirection === 'on_us'
          ? '🎁 نقوط علينا'
          : '🎁 نقوط لنا'
        : t.type === 'income'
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
      const categoryDisplay = t.isNoqt
        ? lineage || personName || t.noqtOccasion || 'نقوط ومجاملات'
        : cat
          ? cat.name
          : t.type === 'debt'
            ? personName || 'دين / سلفة'
            : 'تحويل';
      const baseNote =
        !t.isNoqt && t.type !== 'debt' && personName
          ? t.note
            ? `${t.note} (${personName})`
            : personName
          : t.note || '';
      const subNote = subName
        ? baseNote && baseNote !== subName
          ? `اشتراك: ${subName} — ${baseNote}`
          : `اشتراك: ${subName}`
        : baseNote;
      const exFlags = [];
      if (t.excludeFromBalance) exFlags.push('لا يؤثر على الرصيد');
      if (t.excludeFromStats) exFlags.push('مستبعد من الإحصائيات');
      const noteDisplay =
        [noqtInfo, subNote, exFlags.length ? `[${exFlags.join('، ')}]` : ''].filter(Boolean).join(' — ') || '-';
      const dateTimeDisplay = t.date
        ? t.time
          ? `${t.date} ${t.time}`
          : t.date
        : 'بدون تاريخ';
      const amountDisplay =
        t.isNoqt && t.noqtGiftType === 'in_kind'
          ? `هدية عينية: ${t.noqtGiftDesc || 'هدية'}`
          : t.isNoqt && t.noqtGiftType === 'both'
            ? `${formatMoney(t.amount, w?.currency || currency)} + هدية: ${t.noqtGiftDesc || 'هدية'}`
            : formatMoney(t.amount, w?.currency || currency);

      return `
        <tr>
          <td>${escapeHtml(dateTimeDisplay)}</td>
          <td>${escapeHtml(typeLabel)}</td>
          <td>${escapeHtml(categoryDisplay)}</td>
          <td>${escapeHtml(w ? w.name : t.type === 'debt' || t.excludeFromBalance ? 'بدون محفظة / أرشيف' : '-')}</td>
          <td>${escapeHtml(noteDisplay)}</td>
          <td style="font-weight:700;color:${amtColor}">${escapeHtml(amountDisplay)}</td>
        </tr>`;
    })
    .join('');

  const buildReportHtml = (autoPrintScript) => `<!DOCTYPE html>
  <html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <title>تقرير مصاريفي - ${safeMonthLabel}</title>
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
    <div class="meta">الفترة: ${safeMonthLabel} — تاريخ الطباعة: ${safeToday}</div>
    <div class="grid">
      <div class="box"><small>إجمالي الدخل</small><strong style="color:#059669">${escapeHtml(formatMoney(stats.income, currency))}</strong></div>
      <div class="box"><small>إجمالي المصاريف</small><strong style="color:#e11d48">${escapeHtml(formatMoney(stats.expense, currency))}</strong></div>
      <div class="box"><small>الصافي (الادخار ${escapeHtml(stats.savingsRate)}%)</small><strong>${escapeHtml(formatMoney(stats.net, currency))}</strong></div>
    </div>
    <table>
      <thead>
        <tr><th>التاريخ</th><th>النوع</th><th>التصنيف</th><th>المحفظة</th><th>ملاحظات</th><th>المبلغ</th></tr>
      </thead>
      <tbody>${rowsHtml || '<tr><td colspan="6" style="text-align:center">لا توجد معاملات</td></tr>'}</tbody>
    </table>
    ${autoPrintScript ? '<script>window.onload = () => window.print();</script>' : ''}
  </body>
  </html>`;

  const w = window.open('', '_blank');
  if (w) {
    w.document.open();
    w.document.write(buildReportHtml(true));
    w.document.close();
    return;
  }

  // Fallback for mobile PWA / blocked popups: print via hidden iframe
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);

  const cleanup = () => {
    if (iframe.parentNode) iframe.remove();
  };

  const doc = iframe.contentWindow?.document || iframe.contentDocument;
  if (!doc) {
    cleanup();
    return;
  }

  doc.open();
  doc.write(buildReportHtml(false));
  doc.close();

  const triggerIframePrint = () => {
    try {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      win.onafterprint = cleanup;
      win.focus();
      win.print();
    } catch {
      cleanup();
    }
    setTimeout(cleanup, 60000);
  };

  setTimeout(triggerIframePrint, 150);
}

export function downloadReceiptImage(dataUrl, dateStr = '') {
  if (!dataUrl || typeof dataUrl !== 'string') {
    throw new Error('لا توجد صورة صالحة للتحميل.');
  }
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    throw new Error('صيغة الصورة غير مدعومة للتحميل.');
  }
  const mime = match[1];
  const b64 = match[2];
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const extMap = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const ext = extMap[mime] || 'jpg';
  const safeDate =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : todayISO();
  const blob = new Blob([bytes], { type: mime });
  triggerDownload(blob, `masareefy-receipt-${safeDate}.${ext}`);
}

export function compressReceiptImage(file, maxDim = 850, initialQuality = 0.7) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('الملف المختار ليس صورة صالحة. يرجى اختيار ملف صورة.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    let revoked = false;
    const revoke = () => {
      if (!revoked) {
        revoked = true;
        URL.revokeObjectURL(objectUrl);
      }
    };

    const img = new Image();
    img.onerror = () => {
      revoke();
      reject(new Error('تعذر تحميل الصورة المختارة.'));
    };

    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (!width || !height) {
          throw new Error('أبعاد الصورة غير صالحة.');
        }

        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }

        const MAX_DATA_URL_LENGTH = 200000;
        const MIN_QUALITY = 0.38;
        const QUALITY_STEP = 0.08;
        const SCALE_FACTOR = 0.85;
        const MIN_DIM = 240;

        const canvas = document.createElement('canvas');
        const drawToCanvas = (w, h) => {
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
        };

        const compressAtCurrentSize = () => {
          let q = initialQuality;
          let url = canvas.toDataURL('image/jpeg', q);
          while (url.length > MAX_DATA_URL_LENGTH && q - QUALITY_STEP >= MIN_QUALITY - 0.001) {
            q = Math.max(MIN_QUALITY, Number((q - QUALITY_STEP).toFixed(2)));
            url = canvas.toDataURL('image/jpeg', q);
          }
          return url;
        };

        drawToCanvas(width, height);
        let dataUrl = compressAtCurrentSize();

        let scaleGuard = 0;
        while (dataUrl.length > MAX_DATA_URL_LENGTH && Math.max(width, height) > MIN_DIM && scaleGuard < 8) {
          width = Math.max(1, Math.round(width * SCALE_FACTOR));
          height = Math.max(1, Math.round(height * SCALE_FACTOR));
          drawToCanvas(width, height);
          dataUrl = compressAtCurrentSize();
          scaleGuard++;
        }

        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        revoke();
      }
    };

    img.src = objectUrl;
  });
}
