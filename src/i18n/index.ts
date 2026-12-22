/**
 * i18n — centralized dictionaries and lookup.
 *
 * Usage:
 *   import { t, getUserLang } from './i18n/index.js';
 *   t(lang, 'watch.opening', { channel: 'shroud' })
 *
 * Fallback: missing key in target -> English -> raw key.
 * Placeholders support both {channel} and __CHANNEL__ (Google-translate safe).
 */

import type { Lang, Dictionary, TParams } from './types.js';
import { normalizeLang, DEFAULT_LANG } from './types.js';
import { en } from './locales/en.js';
import { id } from './locales/id.js';
import { it } from './locales/it.js';
import { zh } from './locales/zh.js';
import { zht } from './locales/zht.js';
import { ms } from './locales/ms.js';
import { es } from './locales/es.js';
import { ru } from './locales/ru.js';
import { de } from './locales/de.js';
import { hi } from './locales/hi.js';
import { ml } from './locales/ml.js';
import { ko } from './locales/ko.js';
import { ja } from './locales/ja.js';
import { tr } from './locales/tr.js';
import { fr } from './locales/fr.js';
import { ro } from './locales/ro.js';
import { uz } from './locales/uz.js';
import { uk } from './locales/uk.js';
import { pt } from './locales/pt.js';
import { pt_pt } from './locales/pt_pt.js';
import { kk } from './locales/kk.js';
import { ar } from './locales/ar.js';
import { fa } from './locales/fa.js';

const DICTS: Record<Lang, Partial<Dictionary>> = {
  id,
  en,
  it,
  zh,
  zht,
  ms,
  es,
  ru,
  de,
  hi,
  ml,
  ko,
  ja,
  tr,
  fr,
  ro,
  uz,
  uk,
  pt,
  pt_pt,
  kk,
  ar,
  fa,
};

function lookup(lang: Lang, key: string): string | undefined {
  const [cat, sub] = key.split('.');
  const dict = DICTS[lang] as any;
  return dict?.[cat]?.[sub];
}

export function t(lang: Lang, key: string, params?: TParams): string {
  let out = lookup(lang, key) ?? lookup('en', key) ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      const value = String(v);
      out = out.replaceAll(`{${k}}`, value);
      out = out.replaceAll(`__${k.toUpperCase()}__`, value);
    }
  }
  return out;
}

/** Explicit English fallback, for sensitive messages that must never be Indonesian. */
export function tEn(lang: Lang, key: string, params?: TParams): string {
  let out = lookup(lang, key) ?? lookup('en', key) ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      const value = String(v);
      out = out.replaceAll(`{${k}}`, value);
      out = out.replaceAll(`__${k.toUpperCase()}__`, value);
    }
  }
  return out;
}

export function langFromTelegram(code?: string | null): Lang {
  return normalizeLang(code);
}

export function dictionary(lang: Lang): Partial<Dictionary> {
  return DICTS[lang] ?? DICTS.en;
}

export { normalizeLang, DEFAULT_LANG };
export type { Lang, Dictionary, TParams } from './types';