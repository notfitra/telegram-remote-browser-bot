/**
 * i18n types — contract for all locales.
 * English (en) is the source of truth and the final fallback.
 */

export type Lang =
  | 'id'
  | 'en'
  | 'it'
  | 'zh'
  | 'zht'
  | 'ms'
  | 'es'
  | 'ru'
  | 'de'
  | 'hi'
  | 'ml'
  | 'ko'
  | 'ja'
  | 'tr'
  | 'fr'
  | 'ro'
  | 'uz'
  | 'uk'
  | 'pt'
  | 'pt_pt'
  | 'kk'
  | 'ar'
  | 'fa';

export interface Dictionary {
  common: Record<string, string>;
  errors: Record<string, string>;
  status: Record<string, string>;
  start: Record<string, string>;
  watch: Record<string, string>;
  token: Record<string, string>;
  cookie: Record<string, string>;
  open: Record<string, string>;
  statusCommand: Record<string, string>;
  usage: Record<string, string>;
  stop: Record<string, string>;
  logout: Record<string, string>;
  lang: Record<string, string>;
  notifications: Record<string, string>;
  mini: Record<string, string>;
  plans: Record<string, string>;
  revenue: Record<string, string>;
}

export type TranslationKey = {
  [K in keyof Dictionary]: `${K & string}.${keyof Dictionary[K] & string}`;
}[keyof Dictionary];

export type TParams = Record<string, string | number>;

export function normalizeLang(code?: string | null): Lang {
  if (!code) return 'en';
  const c = code.toLowerCase();
  if (c.startsWith('en')) return 'en';
  if (c.startsWith('id') || c === 'in') return 'id';
  if (c.startsWith('it')) return 'it';
  if (c === 'zh' || c.startsWith('zh-hans') || c.startsWith('zh-cn')) return 'zh';
  if (c === 'zht' || c.startsWith('zh-hant') || c.startsWith('zh-tw') || c.startsWith('zh-hk')) return 'zht';
  if (c.startsWith('ms')) return 'ms';
  if (c.startsWith('es')) return 'es';
  if (c.startsWith('ru')) return 'ru';
  if (c.startsWith('de')) return 'de';
  if (c.startsWith('hi')) return 'hi';
  if (c.startsWith('ml')) return 'ml';
  if (c.startsWith('ko')) return 'ko';
  if (c.startsWith('ja')) return 'ja';
  if (c.startsWith('tr')) return 'tr';
  if (c.startsWith('fr')) return 'fr';
  if (c.startsWith('ro')) return 'ro';
  if (c.startsWith('uz')) return 'uz';
  if (c.startsWith('uk')) return 'uk';
  if (c === 'pt_pt' || c.startsWith('pt-pt') || c.startsWith('pt_pt')) return 'pt_pt';
  if (c.startsWith('pt')) return 'pt';
  if (c.startsWith('kk')) return 'kk';
  if (c.startsWith('ar')) return 'ar';
  if (c.startsWith('fa')) return 'fa';
  return 'en';
}

export const DEFAULT_LANG: Lang = 'en';