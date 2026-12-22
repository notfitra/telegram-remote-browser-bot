import type { Lang } from './types';

export interface LanguageOption {
  code: Lang;
  label: string;
  flag: string;
  callback: string;
}

export const LANG_OPTIONS: LanguageOption[] = [
  { code: 'id', label: 'Bahasa Indonesia', flag: '🇮🇩', callback: 'lang_id' },
  { code: 'en', label: 'English', flag: '🇬🇧', callback: 'lang_en' },
  { code: 'ms', label: 'Bahasa Melayu', flag: '🇲🇾', callback: 'lang_ms' },
  { code: 'zh', label: '简体中文 (Simplified Chinese)', flag: '🇨🇳', callback: 'lang_zh' },
  { code: 'zht', label: '繁體中文 (Traditional Chinese)', flag: '🇹🇼', callback: 'lang_zht' },
  { code: 'ja', label: '日本語 (Japanese)', flag: '🇯🇵', callback: 'lang_ja' },
  { code: 'ko', label: '한국어 (Korean)', flag: '🇰🇷', callback: 'lang_ko' },
  { code: 'ru', label: 'Русский (Russian)', flag: '🇷🇺', callback: 'lang_ru' },
  { code: 'uk', label: 'Українська (Ukrainian)', flag: '🇺🇦', callback: 'lang_uk' },
  { code: 'es', label: 'Español (Spanish)', flag: '🇪🇸', callback: 'lang_es' },
  { code: 'pt', label: 'Português (Brazil)', flag: '🇧🇷', callback: 'lang_pt' },
  { code: 'pt_pt', label: 'Português (Portugal)', flag: '🇵🇹', callback: 'lang_pt_pt' },
  { code: 'fr', label: 'Français (French)', flag: '🇫🇷', callback: 'lang_fr' },
  { code: 'de', label: 'Deutsch (German)', flag: '🇩🇪', callback: 'lang_de' },
  { code: 'it', label: 'Italiano (Italian)', flag: '🇮🇹', callback: 'lang_it' },
  { code: 'tr', label: 'Türkçe (Turkish)', flag: '🇹🇷', callback: 'lang_tr' },
  { code: 'ro', label: 'Română (Romanian)', flag: '🇷🇴', callback: 'lang_ro' },
  { code: 'ar', label: 'العربية (Arabic)', flag: '🇸🇦', callback: 'lang_ar' },
  { code: 'fa', label: 'فارسی (Persian)', flag: '🇮🇷', callback: 'lang_fa' },
  { code: 'hi', label: 'हिन्दी (Hindi)', flag: '🇮🇳', callback: 'lang_hi' },
  { code: 'ml', label: 'മലയാളം (Malayalam)', flag: '🇮🇳', callback: 'lang_ml' },
  { code: 'kk', label: 'Қазақша (Kazakh)', flag: '🇰🇿', callback: 'lang_kk' },
  { code: 'uz', label: 'Oʻzbekcha (Uzbek)', flag: '🇺🇿', callback: 'lang_uz' },
];

export function languageByCallback(callback: string): LanguageOption | undefined {
  return LANG_OPTIONS.find((option) => option.callback === callback);
}

export function languageLabel(lang: Lang): string {
  return LANG_OPTIONS.find((option) => option.code === lang)?.label ?? lang;
}