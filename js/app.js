import { currentMonthKey, todayISO, uid } from './defaults.js';
import {
  db,
  deleteDebtWithLink,
  deleteTransactionWithLink,
  hashPin,
  initDatabase,
  loadAllState,
  migrateLegacyDebtsToContacts,
  onDbChange,
  processDueRecurring
} from './db.js';
import { getMonthLabel, shiftMonth } from './analytics.js';
import {
  clearFirebaseConfig,
  getCloudStatus,
  handleLocalDbChange,
  initCloudSync,
  onCloudStatusChange,
  pullAllFromCloud,
  pushAllToCloud,
  setRemoteDataHandler,
  signOutCloud,
  syncNow
} from './cloudSync.js';
import {
  bindContactsEvents,
  bindNoqtEvents,
  openNoqtModal,
  renderContactsTab,
  renderNoqtTab
} from './noqt.js';
import {
  applyVisualSettings,
  closeModal,
  computeContactLedger,
  downloadJSONBackup,
  downloadReceiptImage,
  exportTransactionsCSV,
  getFilteredTransactions,
  handleSettingsRestore,
  openBalanceCardModal,
  openBudgetModal,
  openCategoryModal,
  openCloudAuthModal,
  openContactModal,
  openContactStatementModal,
  openDebtCsvImportModal,
  openDebtModal,
  openDebtPaymentModal,
  openFirebaseConfigModal,
  openFirebaseGuideModal,
  openFundGoalModal,
  openGoalModal,
  openLightbox,
  openMobileMoreModal,
  openPinSetupModal,
  openRecurringModal,
  openSubscriptionDetailsModal,
  openSubscriptionModal,
  openTransactionModal,
  openWalletModal,
  openWhatsAppStatement,
  printMonthlyReport,
  renderBudgets,
  renderDashboard,
  renderDebts,
  renderGoalsAndRecurring,
  renderReports,
  renderSettings,
  renderSubscriptions,
  renderTransactions,
  renderWallets,
  resetAllData,
  seedDemoData,
  showToast
} from './ui.js';

const PAGE_TITLES = {
  dashboard: 'الرئيسية',
  transactions: 'المعاملات',
  wallets: 'المحافظ',
  budgets: 'الميزانيات والأهداف',
  debts: 'الديون والنقوط',
  subscriptions: 'الاشتراكات والمتكررة',
  reports: 'التقارير والذكاء',
  settings: 'الإعدادات'
};

const ctx = {
  state: null,
  activeTab: 'dashboard',
  selectedMonth: currentMonthKey(),
  debtsSection: 'debts',
  debtTab: 'all',
  debtSearch: '',
  noqtView: 'tree',
  noqtExpandedFamilies: new Set(),
  noqtFilters: {
    search: '',
    direction: 'all',
    giftType: 'all',
    occasion: 'all',
    family: 'all'
  },
  contactsFilter: 'all',
  contactsSearch: '',
  subTab: 'all',
  settingsCatTab: 'expense',
  filters: {
    search: '',
    type: 'all',
    walletIds: [],
    categoryId: 'all',
    dateFrom: '',
    dateTo: '',
    monthOnly: false
  },
  refresh: null
};

let deferredInstallPrompt = null;

async function refresh() {
  ctx.state = await loadAllState();
  applyVisualSettings(ctx.state.settings);
  renderCurrentTab();
}
ctx.refresh = refresh;

function navigate(tab) {
  if (tab === 'more') {
    openMobileMoreModal(navigate);
    return;
  }
  const targetTab = tab === 'goals' ? 'budgets' : tab;
  ctx.activeTab = targetTab;
  document.getElementById('page-title').textContent = PAGE_TITLES[targetTab] || 'مصاريفي';
  document.querySelectorAll('#side-nav .nav-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === targetTab);
  });
  document.querySelectorAll('#bottom-nav .bnav-item').forEach((b) => {
    const isMoreTarget = ['reports', 'budgets', 'subscriptions', 'settings'].includes(targetTab);
    b.classList.toggle('active', b.dataset.tab === targetTab || (isMoreTarget && b.dataset.tab === 'more'));
  });
  renderCurrentTab();
}

function renderCurrentTab() {
  document.getElementById('month-label').textContent = getMonthLabel(ctx.selectedMonth);
  const root = document.getElementById('app-content');

  switch (ctx.activeTab) {
    case 'dashboard':
      root.innerHTML = renderDashboard(ctx);
      break;
    case 'transactions':
      root.innerHTML = renderTransactions(ctx);
      break;
    case 'wallets':
      root.innerHTML = renderWallets(ctx);
      break;
    case 'budgets':
      root.innerHTML = renderBudgets(ctx);
      break;
    case 'debts':
      root.innerHTML =
        ctx.debtsSection === 'noqt'
          ? renderNoqtTab(ctx)
          : ctx.debtsSection === 'contacts'
            ? renderContactsTab(ctx)
            : renderDebts(ctx);
      break;
    case 'subscriptions':
      root.innerHTML = renderSubscriptions(ctx);
      break;
    case 'goals':
      root.innerHTML = renderGoalsAndRecurring(ctx);
      break;
    case 'reports':
      root.innerHTML = renderReports(ctx);
      break;
    case 'settings':
      root.innerHTML = renderSettings(ctx);
      break;
    default:
      root.innerHTML = renderDashboard(ctx);
  }
  bindDynamicEvents(root);
}

function bindDynamicEvents(root) {
  // Navigation shortcuts inside views
  root.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => navigate(el.dataset.nav));
  });

  // Open add transaction modal
  root.querySelectorAll('[data-open-tx]').forEach((el) => {
    el.addEventListener('click', () => openTransactionModal(ctx, el.dataset.openTx));
  });

  // Sub-tabs inside Debts & Noqt screen (Debts / Noqt / Contacts)
  root.querySelectorAll('[data-debts-section]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.debtsSection = el.dataset.debtsSection;
      renderCurrentTab();
    });
  });

  if (ctx.activeTab === 'debts' && ctx.debtsSection === 'noqt') {
    bindNoqtEvents(root, ctx, renderCurrentTab);
  } else if (ctx.activeTab === 'debts' && ctx.debtsSection === 'contacts') {
    bindContactsEvents(root, ctx, renderCurrentTab);
  }

  // Edit / delete transaction & receipt view
  root.querySelectorAll('[data-edit-tx]').forEach((el) => {
    el.addEventListener('click', () => {
      const tx = ctx.state.transactions.find((t) => t.id === el.dataset.editTx);
      if (!tx) return;
      if (tx.isNoqt) openNoqtModal(ctx, tx);
      else openTransactionModal(ctx, tx.type, tx);
    });
  });

  root.querySelectorAll('[data-del-tx]').forEach((el) => {
    el.addEventListener('click', async () => {
      const tx = ctx.state.transactions.find((t) => t.id === el.dataset.delTx);
      const msg = tx?.linkedDebtId
        ? 'هل تريد حذف هذه المعاملة وسجل الدين المرتبط بها في كشف الحساب؟'
        : 'هل تريد حذف هذه المعاملة؟';
      if (!confirm(msg)) return;
      await deleteTransactionWithLink(el.dataset.delTx);
      showToast('تم حذف المعاملة');
      await refresh();
    });
  });

  root.querySelectorAll('[data-view-receipt]').forEach((el) => {
    el.addEventListener('click', () => {
      const tx = ctx.state.transactions.find((t) => t.id === el.dataset.viewReceipt);
      if (tx?.receiptImage) openLightbox(tx.receiptImage, tx.date || '');
    });
  });

  // Transaction filters
  const searchInput = root.querySelector('#tx-search');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      ctx.filters.search = e.target.value;
      renderCurrentTab();
      const el = document.getElementById('tx-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }
  const fType = root.querySelector('#tx-filter-type');
  if (fType) fType.addEventListener('change', (e) => { ctx.filters.type = e.target.value; renderCurrentTab(); });
  const fCat = root.querySelector('#tx-filter-cat');
  if (fCat) fCat.addEventListener('change', (e) => { ctx.filters.categoryId = e.target.value; renderCurrentTab(); });
  const fMonth = root.querySelector('#tx-filter-month');
  if (fMonth) fMonth.addEventListener('change', (e) => { ctx.filters.monthOnly = e.target.checked; renderCurrentTab(); });

  // Multi-select wallet filter chips
  root.querySelectorAll('[data-filter-wallet-chip]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = el.dataset.filterWalletChip;
      const list = Array.isArray(ctx.filters.walletIds) ? [...ctx.filters.walletIds] : [];
      const idx = list.indexOf(id);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(id);
      ctx.filters.walletIds = list;
      renderCurrentTab();
    });
  });
  root.querySelectorAll('[data-filter-wallet-clear]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.filters.walletIds = [];
      renderCurrentTab();
    });
  });

  // Date range filter (From / To)
  const fDateFrom = root.querySelector('#tx-date-from');
  if (fDateFrom) {
    fDateFrom.addEventListener('change', (e) => {
      ctx.filters.dateFrom = e.target.value || '';
      renderCurrentTab();
    });
  }
  const fDateTo = root.querySelector('#tx-date-to');
  if (fDateTo) {
    fDateTo.addEventListener('change', (e) => {
      ctx.filters.dateTo = e.target.value || '';
      renderCurrentTab();
    });
  }
  const clearDatesBtn = root.querySelector('#tx-clear-dates');
  if (clearDatesBtn) {
    clearDatesBtn.addEventListener('click', () => {
      ctx.filters.dateFrom = '';
      ctx.filters.dateTo = '';
      renderCurrentTab();
    });
  }

  // Wallets
  root.querySelectorAll('[data-toggle-wallet-total]').forEach((el) => {
    el.addEventListener('click', async () => {
      const w = ctx.state.wallets.find((x) => x.id === el.dataset.toggleWalletTotal);
      if (!w) return;
      w.excludeFromTotal = !w.excludeFromTotal;
      await db.put('wallets', w);
      showToast(
        w.excludeFromTotal
          ? `تم إخفاء رصيد «${w.name}» من إجمالي الرئيسية 🙈`
          : `تم ضم رصيد «${w.name}» إلى إجمالي الرئيسية 👁️`
      );
      await refresh();
    });
  });
  root.querySelectorAll('[data-edit-wallet]').forEach((el) => {
    el.addEventListener('click', () => {
      const w = ctx.state.wallets.find((x) => x.id === el.dataset.editWallet);
      if (w) openWalletModal(ctx, w);
    });
  });
  root.querySelectorAll('[data-del-wallet]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (ctx.state.wallets.length <= 1) {
        showToast('يجب أن تبقى محفظة واحدة على الأقل');
        return;
      }
      if (!confirm('هل تريد حذف هذه المحفظة؟')) return;
      await db.delete('wallets', el.dataset.delWallet);
      showToast('تم حذف المحفظة');
      await refresh();
    });
  });

  // Budgets
  root.querySelectorAll('[data-edit-budget]').forEach((el) => {
    el.addEventListener('click', () => {
      const b = ctx.state.budgets.find((x) => x.id === el.dataset.editBudget);
      if (b) openBudgetModal(ctx, b);
    });
  });
  root.querySelectorAll('[data-del-budget]').forEach((el) => {
    el.addEventListener('click', async () => {
      await db.delete('budgets', el.dataset.delBudget);
      showToast('تم حذف الميزانية');
      await refresh();
    });
  });

  // Debts & Contacts Ledger
  const debtSearchInput = root.querySelector('#debt-contact-search');
  if (debtSearchInput) {
    debtSearchInput.addEventListener('input', (e) => {
      ctx.debtSearch = e.target.value;
      renderCurrentTab();
      const el = document.getElementById('debt-contact-search');
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    });
  }
  root.querySelectorAll('[data-debt-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.debtTab = el.dataset.debtTab;
      renderCurrentTab();
    });
  });
  root.querySelectorAll('[data-open-contact]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-wa-contact], [data-toggle-contact-debt-total]')) return;
      openContactStatementModal(ctx, el.dataset.openContact);
    });
  });
  root.querySelectorAll('[data-toggle-contact-debt-total]').forEach((el) => {
    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      const contact = (ctx.state.contacts || []).find(
        (c) => c.id === el.dataset.toggleContactDebtTotal
      );
      if (!contact) return;
      contact.excludeFromDebtTotals = !contact.excludeFromDebtTotals;
      await db.put('contacts', contact);
      showToast(
        contact.excludeFromDebtTotals
          ? `تم إخفاء «${contact.name}» من صافي الديون 🙈`
          : `تم ضمّ «${contact.name}» إلى صافي الديون 👁️`
      );
      await refresh();
    });
  });
  root.querySelectorAll('[data-open-contact-btn]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openContactStatementModal(ctx, el.dataset.openContactBtn);
    });
  });
  root.querySelectorAll('[data-wa-contact]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const contact = (ctx.state.contacts || []).find((c) => c.id === el.dataset.waContact);
      if (!contact) return;
      const ledger = computeContactLedger(contact, ctx.state);
      openWhatsAppStatement(contact, ledger, ctx.state.settings.defaultCurrency || 'EGP');
    });
  });
  root.querySelectorAll('[data-pay-debt]').forEach((el) => {
    el.addEventListener('click', () => {
      const d = ctx.state.debts.find((x) => x.id === el.dataset.payDebt);
      if (d) openDebtPaymentModal(ctx, d);
    });
  });
  root.querySelectorAll('[data-del-debt]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!confirm('حذف هذا السجل (والمعاملة المرتبطة به إن وجدت)؟')) return;
      await deleteDebtWithLink(el.dataset.delDebt);
      showToast('تم الحذف');
      await refresh();
    });
  });

  // Goals & Recurring
  root.querySelectorAll('[data-fund-goal]').forEach((el) => {
    el.addEventListener('click', () => {
      const g = ctx.state.goals.find((x) => x.id === el.dataset.fundGoal);
      if (g) openFundGoalModal(ctx, g);
    });
  });
  root.querySelectorAll('[data-del-goal]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!confirm('حذف هذا الهدف؟')) return;
      await db.delete('goals', el.dataset.delGoal);
      showToast('تم حذف الهدف');
      await refresh();
    });
  });
  root.querySelectorAll('[data-toggle-rec]').forEach((el) => {
    el.addEventListener('click', async () => {
      const r = ctx.state.recurring.find((x) => x.id === el.dataset.toggleRec);
      if (!r) return;
      r.active = !r.active;
      await db.put('recurring', r);
      showToast(r.active ? 'تم تفعيل المعاملة المتكررة' : 'تم إيقافها مؤقتاً');
      await refresh();
    });
  });
  root.querySelectorAll('[data-run-rec]').forEach((el) => {
    el.addEventListener('click', async () => {
      const r = ctx.state.recurring.find((x) => x.id === el.dataset.runRec);
      if (!r) return;
      await db.put('transactions', {
        id: uid('tx'),
        type: r.type,
        amount: Number(r.amount),
        walletId: r.walletId,
        categoryId: r.categoryId,
        date: todayISO(),
        note: `${r.title} (يدوي)`,
        createdAt: new Date().toISOString()
      });
      showToast('تم تسجيل المعاملة الآن');
      await refresh();
    });
  });
  root.querySelectorAll('[data-del-rec]').forEach((el) => {
    el.addEventListener('click', async () => {
      await db.delete('recurring', el.dataset.delRec);
      showToast('تم حذف المعاملة المتكررة');
      await refresh();
    });
  });

  // Settings
  root.querySelectorAll('[data-set-theme]').forEach((el) => {
    el.addEventListener('click', async () => {
      ctx.state.settings.theme = el.dataset.setTheme;
      await db.put('settings', ctx.state.settings);
      await refresh();
    });
  });
  root.querySelectorAll('[data-set-accent]').forEach((el) => {
    el.addEventListener('click', async () => {
      ctx.state.settings.accentColor = el.dataset.setAccent;
      await db.put('settings', ctx.state.settings);
      await refresh();
    });
  });
  const fontSel = root.querySelector('#setting-font');
  if (fontSel) {
    fontSel.addEventListener('change', async (e) => {
      ctx.state.settings.fontFamily = e.target.value;
      await db.put('settings', ctx.state.settings);
      await refresh();
    });
  }
  const currSel = root.querySelector('#setting-currency');
  if (currSel) {
    currSel.addEventListener('change', async (e) => {
      ctx.state.settings.defaultCurrency = e.target.value;
      await db.put('settings', ctx.state.settings);
      showToast('تم تحديث العملة الافتراضية');
      await refresh();
    });
  }
  const defWalletSel = root.querySelector('#setting-default-wallet');
  if (defWalletSel) {
    defWalletSel.addEventListener('change', async (e) => {
      ctx.state.settings.defaultWalletId = e.target.value;
      await db.put('settings', ctx.state.settings);
      showToast('تم تحديث المحفظة الافتراضية 👛');
      await refresh();
    });
  }
  const noqtNoteInput = root.querySelector('#setting-noqt-note');
  const saveNoqtNoteBtn = root.querySelector('#save-noqt-note-btn');
  if (noqtNoteInput) {
    const saveNoqtNote = async (notify) => {
      ctx.state.settings.noqtCustomNote = noqtNoteInput.value;
      await db.put('settings', ctx.state.settings);
      if (notify) showToast('تم حفظ ملاحظة قسم النقوط ✓');
    };
    noqtNoteInput.addEventListener('change', () => saveNoqtNote(false));
    if (saveNoqtNoteBtn) {
      saveNoqtNoteBtn.addEventListener('click', () => saveNoqtNote(true));
    }
  }
  const restoreInput = root.querySelector('#restore-json-input');
  if (restoreInput) {
    restoreInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (file) await handleSettingsRestore(file, refresh);
    });
  }
  root.querySelectorAll('[data-cat-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.settingsCatTab = el.dataset.catTab;
      renderCurrentTab();
    });
  });

  // Custom Balance Cards in Settings
  root.querySelectorAll('[data-toggle-bcard]').forEach((el) => {
    el.addEventListener('click', async () => {
      const cards = [...(ctx.state.settings.customBalanceCards || [])];
      const target = cards.find((c) => c.id === el.dataset.toggleBcard);
      if (!target) return;
      target.enabled = target.enabled === false;
      ctx.state.settings.customBalanceCards = cards;
      await db.put('settings', ctx.state.settings);
      showToast(target.enabled ? 'تم إظهار البطاقة بالرئيسية 👁️' : 'تم إخفاء البطاقة مؤقتاً 🙈');
      await refresh();
    });
  });
  root.querySelectorAll('[data-edit-bcard]').forEach((el) => {
    el.addEventListener('click', () => {
      const card = (ctx.state.settings.customBalanceCards || []).find(
        (c) => c.id === el.dataset.editBcard
      );
      if (card) openBalanceCardModal(ctx, card);
    });
  });
  root.querySelectorAll('[data-del-bcard]').forEach((el) => {
    el.addEventListener('click', async () => {
      if (!confirm('هل تريد حذف هذه البطاقة المخصصة؟')) return;
      ctx.state.settings.customBalanceCards = (ctx.state.settings.customBalanceCards || []).filter(
        (c) => c.id !== el.dataset.delBcard
      );
      await db.put('settings', ctx.state.settings);
      showToast('تم حذف البطاقة المخصصة');
      await refresh();
    });
  });

  // Subscriptions
  root.querySelectorAll('[data-sub-tab]').forEach((el) => {
    el.addEventListener('click', () => {
      ctx.subTab = el.dataset.subTab;
      renderCurrentTab();
    });
  });
  root.querySelectorAll('[data-open-sub]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-pay-sub]')) return;
      openSubscriptionDetailsModal(ctx, el.dataset.openSub);
    });
  });
  root.querySelectorAll('[data-open-sub-btn]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openSubscriptionDetailsModal(ctx, el.dataset.openSubBtn);
    });
  });
  root.querySelectorAll('[data-pay-sub]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const sub = (ctx.state.settings.subscriptions || []).find((s) => s.id === el.dataset.paySub);
      if (!sub) return;
      openTransactionModal(ctx, 'expense', null, { subscription: sub });
    });
  });

  // Reorder categories (Up / Down) synced via `order` field on existing `categories` store
  const moveCategory = async (catId, delta) => {
    const target = ctx.state.categories.find((c) => c.id === catId);
    if (!target) return;
    const isIncome = target.type === 'income';
    const sameType = ctx.state.categories.filter((c) => (c.type === 'income') === isIncome);
    const idx = sameType.findIndex((c) => c.id === catId);
    const nextIdx = idx + delta;
    if (idx < 0 || nextIdx < 0 || nextIdx >= sameType.length) return;

    const reordered = [...sameType];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, moved);

    const updated = reordered.map((c, i) => ({ ...c, order: i }));
    await db.putMany('categories', updated);
    await refresh();
  };

  root.querySelectorAll('[data-move-cat-up]').forEach((el) => {
    el.addEventListener('click', () => moveCategory(el.dataset.moveCatUp, -1));
  });
  root.querySelectorAll('[data-move-cat-down]').forEach((el) => {
    el.addEventListener('click', () => moveCategory(el.dataset.moveCatDown, 1));
  });

  root.querySelectorAll('[data-edit-cat]').forEach((el) => {
    el.addEventListener('click', () => {
      const cat = ctx.state.categories.find((c) => c.id === el.dataset.editCat);
      if (cat) openCategoryModal(ctx, cat);
    });
  });
  root.querySelectorAll('[data-del-cat]').forEach((el) => {
    el.addEventListener('click', async () => {
      const cat = ctx.state.categories.find((c) => c.id === el.dataset.delCat);
      if (!cat) return;
      const sameTypeCount = ctx.state.categories.filter((c) => c.type === cat.type).length;
      if (sameTypeCount <= 1) {
        showToast('يجب أن يبقى تصنيف واحد على الأقل من هذا النوع');
        return;
      }
      if (!confirm(`هل تريد حذف التصنيف «${cat.name}»؟`)) return;
      await db.delete('categories', cat.id);
      showToast('تم حذف التصنيف');
      await refresh();
    });
  });

  // General action buttons
  root.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', async () => {
      const act = el.dataset.action;
      if (act === 'add-wallet') openWalletModal(ctx);
      else if (act === 'add-budget') openBudgetModal(ctx);
      else if (act === 'add-contact') openContactModal(ctx);
      else if (act === 'add-debt') openTransactionModal(ctx, 'debt');
      else if (act === 'import-debts-csv') openDebtCsvImportModal(ctx);
      else if (act === 'add-subscription') openSubscriptionModal(ctx);
      else if (act === 'add-balance-card') openBalanceCardModal(ctx);
      else if (act === 'add-goal') openGoalModal(ctx);
      else if (act === 'add-recurring') openRecurringModal(ctx);
      else if (act === 'add-category') openCategoryModal(ctx);
      else if (act === 'setup-pin') openPinSetupModal(ctx);
      else if (act === 'disable-pin') {
        ctx.state.settings.pinEnabled = false;
        ctx.state.settings.pinHash = '';
        await db.put('settings', ctx.state.settings);
        showToast('تم إلغاء قفل التطبيق');
        await refresh();
      } else if (act === 'export-csv') {
        const listToExport =
          ctx.activeTab === 'transactions' ? getFilteredTransactions(ctx) : ctx.state.transactions;
        exportTransactionsCSV(ctx.state, listToExport);
        showToast(`تم تصدير ${listToExport.length} معاملة إلى Excel بنجاح`);
      } else if (act === 'print-report') {
        printMonthlyReport(ctx.state, ctx.selectedMonth);
      } else if (act === 'backup-json') {
        await downloadJSONBackup();
        showToast('تم تنزيل النسخة الاحتياطية');
      } else if (act === 'seed-demo') {
        if (ctx.state.transactions.length > 0 && !confirm('سيتم استبدال البيانات الحالية ببيانات تجريبية. متابعة؟')) return;
        await seedDemoData();
        showToast('تم تحميل البيانات التجريبية بنجاح ✨');
        await refresh();
      } else if (act === 'reset-all') {
        if (!confirm('تحذير: سيتم مسح جميع بياناتك نهائياً. هل أنت متأكد؟')) return;
        await resetAllData();
        showToast('تمت إعادة ضبط التطبيق');
        await refresh();
      } else if (act === 'cloud-config') {
        openFirebaseConfigModal(ctx);
      } else if (act === 'cloud-auth') {
        openCloudAuthModal(ctx);
      } else if (act === 'cloud-guide') {
        openFirebaseGuideModal();
      } else if (act === 'cloud-sync-now') {
        try {
          showToast('جاري المزامنة السحابية...');
          await syncNow();
          showToast('تمت المزامنة بنجاح ☁️');
          await refresh();
        } catch (err) {
          showToast(err.message || 'تعذرت المزامنة');
        }
      } else if (act === 'cloud-push') {
        if (!confirm('هل تريد استبدال النسخة السحابية بكل البيانات الحالية على هذا الجهاز؟')) return;
        try {
          showToast('جاري رفع جميع البيانات للسحابة...');
          await pushAllToCloud();
          showToast('تم رفع النسخة الكاملة للسحابة ☁️');
          await refresh();
        } catch (err) {
          showToast(err.message || 'فشل الرفع للسحابة');
        }
      } else if (act === 'cloud-pull') {
        if (!confirm('هل تريد استبدال البيانات الحالية على هذا الجهاز بالنسخة المحفوظة في السحابة؟')) return;
        try {
          showToast('جاري استعادة البيانات من السحابة...');
          await pullAllFromCloud();
          showToast('تمت الاستعادة من السحابة بنجاح ☁️');
          await refresh();
        } catch (err) {
          showToast(err.message || 'فشلت الاستعادة من السحابة');
        }
      } else if (act === 'cloud-signout') {
        await signOutCloud();
        showToast('تم تسجيل الخروج من المزامنة السحابية');
        await refresh();
      } else if (act === 'cloud-disconnect') {
        if (!confirm('هل تريد إلغاء ربط مشروع Firebase من هذا الجهاز؟ (بياناتك المحلية لن تُمسح)')) return;
        await clearFirebaseConfig();
        showToast('تم إلغاء ربط Firebase');
        await refresh();
      }
    });
  });
}

function setupPinLockGate(settings) {
  if (!settings.pinEnabled || !settings.pinHash) return;
  const overlay = document.getElementById('pin-lock-screen');
  const dots = overlay.querySelectorAll('#pin-dots span');
  const errEl = document.getElementById('pin-error');
  overlay.classList.remove('hidden');
  let entered = '';

  const updateDots = () => {
    dots.forEach((d, i) => d.classList.toggle('filled', i < entered.length));
  };

  document.getElementById('pin-pad').addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    errEl.textContent = '';

    if (btn.dataset.action === 'clear') {
      entered = '';
    } else if (btn.dataset.action === 'back') {
      entered = entered.slice(0, -1);
    } else if (btn.dataset.digit && entered.length < 4) {
      entered += btn.dataset.digit;
    }
    updateDots();

    if (entered.length === 4) {
      const h = await hashPin(entered);
      if (h === settings.pinHash) {
        overlay.classList.add('hidden');
      } else {
        errEl.textContent = 'الرمز غير صحيح، حاول مجدداً';
        entered = '';
        updateDots();
      }
    }
  });
}

function bindShellEvents() {
  document.querySelectorAll('#side-nav .nav-item, #bottom-nav .bnav-item').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.tab));
  });

  document.getElementById('month-prev').addEventListener('click', () => {
    ctx.selectedMonth = shiftMonth(ctx.selectedMonth, -1);
    renderCurrentTab();
  });
  document.getElementById('month-next').addEventListener('click', () => {
    ctx.selectedMonth = shiftMonth(ctx.selectedMonth, 1);
    renderCurrentTab();
  });

  document.getElementById('toggle-theme-btn').addEventListener('click', async () => {
    ctx.state.settings.theme = ctx.state.settings.theme === 'dark' ? 'light' : 'dark';
    await db.put('settings', ctx.state.settings);
    await refresh();
  });

  const syncBtn = document.getElementById('topbar-sync-btn');
  if (syncBtn) {
    syncBtn.addEventListener('click', async () => {
      const status = getCloudStatus();
      if (!status.configured) {
        navigate('settings');
        openFirebaseConfigModal(ctx);
      } else if (!status.signedIn) {
        openCloudAuthModal(ctx);
      } else {
        try {
          showToast('جاري المزامنة...');
          await syncNow();
          showToast('تمت المزامنة بنجاح ☁️');
          await refresh();
        } catch (err) {
          showToast(err.message || 'تعذرت المزامنة');
        }
      }
    });
  }

  document.getElementById('toggle-hide-btn').addEventListener('click', async () => {
    ctx.state.settings.hideBalances = !ctx.state.settings.hideBalances;
    await db.put('settings', ctx.state.settings);
    await refresh();
  });

  const openQuickAdd = () => openTransactionModal(ctx, 'expense');
  document.getElementById('sidebar-quick-add').addEventListener('click', openQuickAdd);
  document.getElementById('topbar-add-btn').addEventListener('click', openQuickAdd);
  document.getElementById('mobile-fab').addEventListener('click', openQuickAdd);

  document.getElementById('modal-close').addEventListener('click', closeModal);
  document.getElementById('modal-root').addEventListener('click', (e) => {
    if (e.target.id === 'modal-root') closeModal();
  });
  document.getElementById('lightbox-close').addEventListener('click', () => {
    document.getElementById('lightbox').classList.add('hidden');
  });
  const lbDownloadBtn = document.getElementById('lightbox-download');
  if (lbDownloadBtn) {
    lbDownloadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const lb = document.getElementById('lightbox');
      const img = document.getElementById('lightbox-img');
      try {
        downloadReceiptImage(img.src, lb.dataset.receiptDate || '');
        showToast('جاري تحميل صورة الفاتورة ⬇️');
      } catch (err) {
        showToast(err.message || 'تعذر تحميل الصورة');
      }
    });
  }
  document.getElementById('lightbox').addEventListener('click', (e) => {
    if (e.target.id === 'lightbox') document.getElementById('lightbox').classList.add('hidden');
  });

  // PWA Install button
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('install-pwa-btn').classList.remove('hidden');
  });

  document.getElementById('install-pwa-btn').addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById('install-pwa-btn').classList.add('hidden');
  });
}

async function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    try {
      await navigator.serviceWorker.register('./sw.js');
    } catch {
      // Non-fatal in local preview
    }
  }
}

function updateSyncPill(status) {
  const pill = document.getElementById('topbar-sync-btn');
  const txt = document.getElementById('topbar-sync-text');
  if (!pill || !txt) return;
  pill.dataset.state = status.state;
  const labels = {
    unconfigured: 'مزامنة',
    signed_out: 'تسجيل دخول',
    syncing: 'مزامنة...',
    synced: 'متزامن',
    offline: 'محلي',
    error: 'خطأ مزامنة'
  };
  txt.textContent = labels[status.state] || 'سحابة';
  pill.title = status.signedIn
    ? `متزامن (${status.user?.email || ''}) — اضغط للمزامنة الآن`
    : 'إعداد المزامنة السحابية والنسخ التلقائي (Firebase)';
}

async function boot() {
  await initDatabase();
  ctx.state = await loadAllState();
  applyVisualSettings(ctx.state.settings);
  setupPinLockGate(ctx.state.settings);

  const autoCreated = await processDueRecurring(ctx.state);
  if (autoCreated > 0) {
    ctx.state = await loadAllState();
    showToast(`تم تسجيل ${autoCreated} معاملة متكررة تلقائياً 🔄`);
  }

  bindShellEvents();
  renderCurrentTab();
  registerServiceWorker();

  // Handle PWA Home Screen App Shortcuts (?action=expense|income|debt)
  const shortcutAction = new URLSearchParams(window.location.search).get('action');
  if (['expense', 'income', 'debt'].includes(shortcutAction)) {
    const cleanUrl = window.location.pathname + window.location.hash;
    window.history.replaceState({}, document.title, cleanUrl);
    openTransactionModal(ctx, shortcutAction);
  }

  // Connect Firebase Cloud Sync (non-blocking, offline-safe)
  onDbChange(handleLocalDbChange);
  setRemoteDataHandler(async (fromRealtime = false) => {
    await migrateLegacyDebtsToContacts();
    await refresh();
    if (fromRealtime) {
      showToast('تمت مزامنة تحديثات جديدة ☁️');
    }
  });
  onCloudStatusChange((status) => {
    updateSyncPill(status);
    if (ctx.activeTab === 'settings') {
      renderCurrentTab();
    }
  });
  updateSyncPill(getCloudStatus());
  initCloudSync();
}

boot();
