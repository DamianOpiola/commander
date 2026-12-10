import { describe, it, expect } from 'vitest';
import { t, enc, tx, properName, plPlural, enPlural, asLang, LANGS, type Entry, type Params } from '../src/i18n';
import { gamePl } from '../src/i18n/game.pl';
import { gameEn } from '../src/i18n/game.en';
import { uiPl } from '../src/i18n/ui.pl';
import { uiEn } from '../src/i18n/ui.en';
import { createGame, defaultSettings } from '../src/engine';
import { endTurn } from '../src/engine/turn';
import { applyCommand } from '../src/engine/commands';
import { helpHtml } from '../src/ui/help';
import { aboutHtml } from '../src/ui/about';

const dicts: Record<string, Record<string, Entry>> = { pl: { ...uiPl, ...gamePl }, en: { ...uiEn, ...gameEn } };
/** Sample params: a plausible value for every placeholder / every property a function entry reads. */
const SAMPLE: Params = { n: 5, s: 2, level: 3, t: 120, v: 1200, km: 7, army: 40, a: 'Polska', b: 'Niemcy', name: 'Adam Wrzos 1', nick: 'tester', country: 'Polska' };
const anyParams = () => new Proxy({ ...SAMPLE }, { get: (o, k) => (typeof k === 'string' && !(k in o) ? 3 : (o as any)[k]), has: () => true }) as Params;

describe('i18n dictionaries', () => {
  it('Polish and English have the same keys', () => {
    expect(Object.keys(dicts.en).sort()).toEqual(Object.keys(dicts.pl).sort());
  });
  for (const lang of LANGS) {
    it(`every key renders in ${lang} without leftover placeholders`, () => {
      for (const [key, entry] of Object.entries(dicts[lang])) {
        let text: string;
        if (typeof entry === 'function') text = entry(anyParams());
        else {
          const p: Params = {};
          for (const m of entry.matchAll(/\{(\w+)\}/g)) p[m[1]] = SAMPLE[m[1]] ?? 3;
          text = t(key, p, lang);
        }
        expect(text, `${lang}:${key}`).toBeTruthy();
        expect(text, `${lang}:${key}`).not.toMatch(/\{\w+\}|undefined|NaN|\[object/);
      }
    });
  }
  it('string entries use the same placeholders in both languages', () => {
    for (const key of Object.keys(dicts.pl)) {
      const pl = dicts.pl[key], en = dicts.en[key];
      if (typeof pl !== 'string' || typeof en !== 'string') continue;
      const names = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
      expect(names(en), key).toEqual(names(pl));
    }
  });
});

describe('i18n helpers', () => {
  it('enc → tx round trip in both languages', () => {
    const e = enc('err.maxCommanders', { n: 4 });
    expect(tx(e, 'pl')).toBe('Maksymalna liczba dowódców: 4.');
    expect(tx(e, 'en')).toBe('Maximum number of commanders: 4.');
    expect(tx(enc('err.noMoney'), 'pl')).toBe('Za mało pieniędzy.');
    expect(tx(enc('err.noMoney'), 'en')).toBe('Not enough money.');
    expect(tx('zwykły tekst', 'en')).toBe('zwykły tekst');
    expect(tx(null, 'en')).toBe('');
    const m = enc('msg.landNoFight', { a: 'Polska', b: 'Niemcy', km: 12 });
    expect(tx(m, 'pl')).toBe('Polska zajmuje bez walki 12 km² państwa Niemcy.');
    expect(tx(m, 'en')).toBe('Poland takes 12 km² of Germany without a fight.');
  });
  it('properName', () => {
    expect(properName('Polska', 'en')).toBe('Poland');
    expect(properName('Polska', 'pl')).toBe('Polska');
    expect(properName('Kapral z łapanki', 'en')).toBe('Press-ganged Corporal');
    expect(properName('Adam Wrzos 1', 'en')).toBe('Adam Wrzos 1');
  });
  it('Polish and English plural forms', () => {
    const f = (n: number) => plPlural(n, 'osoba', 'osoby', 'osób');
    expect([1, 2, 5, 12, 22].map(f)).toEqual(['osoba', 'osoby', 'osób', 'osób', 'osoby']);
    expect([0, 4, 11, 14, 21, 104, 112].map(f)).toEqual(['osób', 'osoby', 'osób', 'osób', 'osób', 'osoby', 'osób']);
    expect([1, 2, 0].map((n) => enPlural(n, 'point', 'points'))).toEqual(['point', 'points', 'points']);
  });
  it('asLang', () => {
    expect(asLang('pl-PL')).toBe('pl');
    expect(asLang('EN')).toBe('en');
    expect(asLang('de')).toBeNull();
    expect(asLang(undefined)).toBeNull();
  });
  it('science names: Polish genitive, English nominative', () => {
    expect(t('msg.discovery', { level: 3, s: 0 }, 'pl')).toBe('Odkryto 3. poziom gęstości zaludnienia.');
    expect(t('msg.discovery', { level: 3, s: 0 }, 'en')).toBe('Population density reached level 3.');
    expect(t('msg.harvest', { t: 10, v: 100 }, 'en')).toBe('Your peasants harvested 10 t of grain worth 100 gold.');
  });
});

describe('engine texts', () => {
  it('report messages carry key + params and the Polish text', () => {
    const st = createGame({ ...defaultSettings(), humanCountry: 1 }, 7);
    for (let i = 0; i < 5; i++) endTurn(st);
    expect(st.messages.length).toBeGreaterThan(0);
    for (const m of st.messages) {
      expect(m.key, m.text).toBeTruthy();
      expect(m.text).toBe(t(m.key!, m.params, 'pl'));
      expect(t(m.key!, m.params, 'en')).not.toMatch(/\{\w+\}|undefined/);
    }
    expect(st.messages.some((m) => /^Ludność wzrosła o \d+ osób\.$/.test(m.text))).toBe(true);
  });
  it('command errors are encoded and decode in both languages', () => {
    const st = createGame({ ...defaultSettings(), humanCountry: 1 }, 7);
    const r = applyCommand(st, 1, { t: 'buy', n: 1e9 });
    expect(r.ok).toBe(false);
    expect(tx(r.error, 'pl')).toBe('Za mało pieniędzy.');
    expect(tx(r.error, 'en')).toBe('Not enough money.');
  });
});

describe('rules and about screens', () => {
  it('exist in both languages with the same structure', () => {
    const tags = (s: string) => (s.match(/<\/?[a-z0-9]+/g) ?? []).join(' ');
    expect(tags(helpHtml('en'))).toBe(tags(helpHtml('pl')));
    expect(tags(aboutHtml('en'))).toBe(tags(aboutHtml('pl')));
    expect(helpHtml('pl')).toContain('Zasady gry „Commander”');
    expect(helpHtml('en')).not.toMatch(/[ąćęłńóśźż]/i);
    for (const lang of LANGS) {
      expect(aboutHtml(lang)).toContain('http://akasoft.genliga.ru/');
      expect(aboutHtml(lang)).toContain('https://soub.itch.io/general-46');
      expect(aboutHtml(lang)).toContain('Dmitry Gusarov');
    }
  });
});
