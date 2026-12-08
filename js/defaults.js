export const CURRENCIES = [
  { code: 'EGP', symbol: 'ج.م', name: 'جنيه مصري' },
  { code: 'SAR', symbol: 'ر.س', name: 'ريال سعودي' },
  { code: 'AED', symbol: 'د.إ', name: 'درهم إماراتي' },
  { code: 'KWD', symbol: 'د.ك', name: 'دينار كويتي' },
  { code: 'QAR', symbol: 'ر.ق', name: 'ريال قطري' },
  { code: 'JOD', symbol: 'د.أ', name: 'دينار أردني' },
  { code: 'BHD', symbol: 'د.ب', name: 'دينار بحريني' },
  { code: 'OMR', symbol: 'ر.ع', name: 'ريال عماني' },
  { code: 'MAD', symbol: 'د.م', name: 'درهم مغربي' },
  { code: 'DZD', symbol: 'د.ج', name: 'دينار جزائري' },
  { code: 'TND', symbol: 'د.ت', name: 'دينار تونسي' },
  { code: 'IQD', symbol: 'د.ع', name: 'دينار عراقي' },
  { code: 'USD', symbol: '$', name: 'دولار أمريكي' },
  { code: 'EUR', symbol: '€', name: 'يورو' },
  { code: 'GBP', symbol: '£', name: 'جنيه إسترليني' }
];

export const ACCENT_THEMES = [
  { id: 'emerald', name: 'زمردي', primary: '#10b981', dark: '#059669', soft: 'rgba(16, 185, 129, 0.14)' },
  { id: 'indigo', name: 'نيلي', primary: '#6366f1', dark: '#4f46e5', soft: 'rgba(99, 102, 241, 0.14)' },
  { id: 'blue', name: 'أزرق ملكي', primary: '#3b82f6', dark: '#2563eb', soft: 'rgba(59, 130, 246, 0.14)' },
  { id: 'rose', name: 'وردي', primary: '#f43f5e', dark: '#e11d48', soft: 'rgba(244, 63, 94, 0.14)' },
  { id: 'amber', name: 'ذهبي', primary: '#f59e0b', dark: '#d97706', soft: 'rgba(245, 158, 11, 0.14)' },
  { id: 'teal', name: 'فيروزي', primary: '#14b8a6', dark: '#0d9488', soft: 'rgba(20, 184, 166, 0.14)' }
];

export const FONT_OPTIONS = [
  { id: 'Cairo', name: 'Cairo — عصري وواضح' },
  { id: 'Tajawal', name: 'Tajawal — ناعم ومريح' },
  { id: 'IBM Plex Sans Arabic', name: 'IBM Plex Arabic — احترافي' },
  { id: 'system', name: 'خط النظام الافتراضي (بدون إنترنت)' }
];

export const WALLET_TYPES = [
  { id: 'cash', name: 'نقدي (كاش)', icon: '💵' },
  { id: 'bank', name: 'حساب بنكي', icon: '🏦' },
  { id: 'savings', name: 'محفظة توفير', icon: '💰' },
  { id: 'ewallet', name: 'محفظة إلكترونية', icon: '📱' },
  { id: 'credit', name: 'بطاقة ائتمان', icon: '💳' }
];

export const DEFAULT_CATEGORIES = [
  // Expense categories
  { id: 'exp_food', name: 'طعام ومطاعم', type: 'expense', icon: '🍔', color: '#f97316' },
  { id: 'exp_groceries', name: 'سوبر ماركت وبقالة', type: 'expense', icon: '🛒', color: '#84cc16' },
  { id: 'exp_coffee', name: 'قهوة ومشروبات', type: 'expense', icon: '☕', color: '#a16207' },
  { id: 'exp_transport', name: 'مواصلات وأوبر', type: 'expense', icon: '🚕', color: '#eab308' },
  { id: 'exp_fuel', name: 'بنزين وسيارة', type: 'expense', icon: '⛽', color: '#ef4444' },
  { id: 'exp_rent', name: 'إيجار وسكن', type: 'expense', icon: '🏠', color: '#8b5cf6' },
  { id: 'exp_bills', name: 'فواتير (كهرباء/مياه/غاز)', type: 'expense', icon: '💡', color: '#06b6d4' },
  { id: 'exp_internet', name: 'إنترنت واتصالات', type: 'expense', icon: '📶', color: '#3b82f6' },
  { id: 'exp_health', name: 'صحة وأدوية', type: 'expense', icon: '💊', color: '#ec4899' },
  { id: 'exp_shopping', name: 'تسوق وملابس', type: 'expense', icon: '🛍️', color: '#d946ef' },
  { id: 'exp_education', name: 'تعليم ودورات', type: 'expense', icon: '📚', color: '#6366f1' },
  { id: 'exp_family', name: 'عائلة ومصروف البيت', type: 'expense', icon: '👨‍👩‍👧‍👦', color: '#14b8a6' },
  { id: 'exp_entertainment', name: 'ترفيه وخروجات', type: 'expense', icon: '🎬', color: '#f43f5e' },
  { id: 'exp_subscriptions', name: 'اشتراكات وتطبيقات', type: 'expense', icon: '🔄', color: '#0ea5e9' },
  { id: 'exp_travel', name: 'سفر ورحلات', type: 'expense', icon: '✈️', color: '#0284c7' },
  { id: 'exp_gifts', name: 'هدايا ومناسبات', type: 'expense', icon: '🎁', color: '#e11d48' },
  { id: 'exp_charity', name: 'صدقة وزكاة', type: 'expense', icon: '🤲', color: '#10b981' },
  { id: 'exp_sport', name: 'رياضة وجيم', type: 'expense', icon: '🏋️', color: '#22c55e' },
  { id: 'exp_beauty', name: 'عناية شخصية', type: 'expense', icon: '💈', color: '#f472b6' },
  { id: 'exp_maintenance', name: 'صيانة وإصلاحات', type: 'expense', icon: '🔧', color: '#64748b' },
  { id: 'exp_installments', name: 'أقساط وديون', type: 'expense', icon: '📑', color: '#b91c1c' },
  { id: 'exp_other', name: 'مصروفات أخرى', type: 'expense', icon: '📦', color: '#94a3b8' },

  // Income categories
  { id: 'inc_salary', name: 'راتب شهري', type: 'income', icon: '💼', color: '#10b981' },
  { id: 'inc_freelance', name: 'عمل حر / إضافي', type: 'income', icon: '💻', color: '#06b6d4' },
  { id: 'inc_business', name: 'أرباح تجارة / مشروع', type: 'income', icon: '📈', color: '#22c55e' },
  { id: 'inc_bonus', name: 'مكافأة وحوافز', type: 'income', icon: '🏆', color: '#f59e0b' },
  { id: 'inc_invest', name: 'عوائد استثمار', type: 'income', icon: '🏦', color: '#6366f1' },
  { id: 'inc_rent', name: 'عائد إيجار', type: 'income', icon: '🏢', color: '#8b5cf6' },
  { id: 'inc_gift', name: 'هدية / عيدية', type: 'income', icon: '🎉', color: '#ec4899' },
  { id: 'inc_refund', name: 'استرداد مبلغ', type: 'income', icon: '↩️', color: '#14b8a6' },
  { id: 'inc_other', name: 'دخل آخر', type: 'income', icon: '✨', color: '#64748b' }
];

export const DEFAULT_SETTINGS = {
  id: 'main',
  theme: 'dark',
  accentColor: 'emerald',
  fontFamily: 'Cairo',
  defaultCurrency: 'EGP',
  defaultWalletId: '',
  userName: 'أهلاً بك',
  hideBalances: false,
  pinEnabled: false,
  pinHash: '',
  customBalanceCards: [],
  subscriptions: []
};

export const DEFAULT_WALLETS = [
  {
    id: 'w_cash',
    name: 'المحفظة النقدية',
    type: 'cash',
    currency: 'EGP',
    initialBalance: 0,
    color: '#10b981',
    icon: '💵',
    createdAt: new Date().toISOString()
  },
  {
    id: 'w_bank',
    name: 'الحساب البنكي',
    type: 'bank',
    currency: 'EGP',
    initialBalance: 0,
    color: '#3b82f6',
    icon: '🏦',
    createdAt: new Date().toISOString()
  }
];

export function getCurrencySymbol(code) {
  return CURRENCIES.find((c) => c.code === code)?.symbol || code;
}

export function formatMoney(amount, currencyCode = 'EGP', hide = false) {
  if (hide) return '•••••';
  const num = Number(amount) || 0;
  const formatted = num.toLocaleString('ar-EG', {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  });
  return `${formatted} ${getCurrencySymbol(currencyCode)}`;
}

export function todayISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function currentTimeHHMM() {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function getDefaultWalletId(state) {
  const wallets = state?.wallets || [];
  const preferred = state?.settings?.defaultWalletId;
  if (preferred && wallets.some((w) => w.id === preferred)) {
    return preferred;
  }
  return wallets[0]?.id || '';
}

export function currentMonthKey() {
  return todayISO().slice(0, 7);
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
