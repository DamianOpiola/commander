// Translations (Polish + English). Shared by the browser, the game engine and the server.
//
//   t('ui.endTurn')                  → text in the current language
//   t('msg.harvest', { t: 120 })     → "{t}" placeholders are filled in; an entry can also be a function of params
//   enc('err.noMoney', { n: 5 })     → an encoded message for code that runs on the server/engine (no language there);
//   tx(text)                         → the browser decodes it in the viewer's language (plain text is returned as is)
//
// Dictionaries: one Polish file per area (the source of truth) and an English twin typed as Translation<typeof pl>,
// so TypeScript reports every missing or extra English key.
// Country names and other proper names stored in the game state stay Polish in the state; string params that
// are known proper names are translated automatically when the text is rendered (see names.ts).
import { uiPl } from './ui.pl';
import { uiEn } from './ui.en';
import { gamePl } from './game.pl';
import { gameEn } from './game.en';
import { NAMES_EN } from './names';

export type Lang = 'pl' | 'en';
export const LANGS: readonly Lang[] = ['pl', 'en'];
export type Params = Record<string, string | number>;
export type Entry = string | ((p: Params) => string);
export type Dict = Record<string, Entry>;
/** An English dictionary must have exactly the keys of its Polish source. */
export type Translation<T> = { [K in keyof T]: Entry };

const DICTS: Record<Lang, Dict> = {
  pl: { ...uiPl, ...gamePl },
  en: { ...uiEn, ...gameEn },
};

const STORE_KEY = 'commander.lang';
let current: Lang = 'pl';

/** Saved choice, otherwise the browser language (Polish browsers get Polish, everyone else English). */
export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved === 'pl' || saved === 'en') return saved;
  } catch { /* storage blocked */ }
  const langs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
  return langs.some((l) => /^pl\b/i.test(l || '')) ? 'pl' : 'en';
}
export function getLang(): Lang { return current; }
export function setLang(lang: Lang, remember = true): void {
  current = lang;
  if (remember) { try { localStorage.setItem(STORE_KEY, lang); } catch { /* storage blocked */ } }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
}
/** Normalise any value (header, query) to a supported language. */
export function asLang(v: unknown): Lang | null {
  const s = String(v ?? '').toLowerCase();
  return s.startsWith('pl') ? 'pl' : s.startsWith('en') ? 'en' : null;
}

/** A proper name (country, default commander) in the given language. Unknown names are returned unchanged. */
export function properName(name: string, lang: Lang = current): string {
  return lang === 'en' ? NAMES_EN[name] ?? name : name;
}

/** Params that are typed by players (never translated, even if a nick happens to be "Polska"). */
const VERBATIM = new Set(['nick']);

function render(entry: Entry, p: Params, lang: Lang): string {
  const q: Params = {};
  for (const [k, v] of Object.entries(p)) q[k] = typeof v === 'string' && !VERBATIM.has(k) ? properName(v, lang) : v;
  return typeof entry === 'function' ? entry(q) : entry.replace(/\{(\w+)\}/g, (m, k) => (k in q ? String(q[k]) : m));
}

/** Translate a key. Falls back to Polish, then to the key itself (so a missing entry is visible, not blank). */
export function t(key: string, p: Params = {}, lang: Lang = current): string {
  const entry = DICTS[lang][key] ?? DICTS.pl[key];
  return entry === undefined ? key : render(entry, p, lang);
}
export function has(key: string): boolean { return key in DICTS.pl; }

// ---- encoded messages: produced where the reader's language is unknown (engine, shared commands)
const SEP = '␞';   // "record separator" symbol, never typed by players
/** Encode a key + params as one string, e.g. an engine error. Decoded with tx() in the browser. */
export function enc(key: string, p?: Params): string { return p ? `${SEP}${key}${SEP}${JSON.stringify(p)}` : `${SEP}${key}`; }
/** Decode text produced by enc() into the current language; anything else is returned unchanged. */
export function tx(text: string | null | undefined, lang: Lang = current): string {
  if (!text || !text.startsWith(SEP)) return text ?? '';
  const [, key, json] = text.split(SEP);
  let p: Params = {};
  if (json) { try { p = JSON.parse(json); } catch { /* ignore */ } }
  return t(key, p, lang);
}

export { plPlural, enPlural } from './plural';
