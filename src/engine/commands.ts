// Player commands: the single place where a player's decisions change the game state.
// The same code runs in the browser (instant feedback) and on the server (authoritative copy),
// so both stay identical. Every command acts only on the country of the given player.
import { Game } from './index';
import * as eco from './economy';
import { enc } from '../i18n';
import type { Country, GameState, General, Order } from './types';
import { rollDeathAge } from './generals';

export type Command =
  | { t: 'sow'; n: number }
  | { t: 'sell'; n: number }
  | { t: 'buy'; n: number }
  | { t: 'hire'; who: 'sci' | 'sold'; n: number }
  | { t: 'dismiss'; who: 'sci' | 'sold'; n: number }
  | { t: 'sci'; s: number; n: number }
  | { t: 'auto'; autoSow?: boolean; autoSowPct?: number; virtualMoney?: boolean }
  | { t: 'order'; gid: number; order: Order; target?: number; army?: number }
  | { t: 'hireGen'; p: { name?: string; age: number; skill: number; wit: number; speed: number } }
  | { t: 'fireGen'; gid: number }
  /** test panel: replace own country and own commanders (server allows it only in single-player games) */
  | { t: 'debug'; country: Country; generals: General[] };

export interface CmdResult { ok: boolean; error?: string }

const num = (v: unknown, lo = 0, hi = 1e12) => { const n = Math.trunc(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : lo; };
const ORDERS_OK: Order[] = ['defence', 'attack', 'rest', 'study', 'train'];

/** Apply one command for country `cid`. Never throws on bad input; returns an error instead. */
export function applyCommand(state: GameState, cid: number, cmd: Command): CmdResult {
  const g = new Game(state, cid);
  const me = g.me;
  if (!me || !me.alive || !me.human) return { ok: false, error: enc('err.notYours') };
  if (state.over) return { ok: false, error: enc('err.gameOver') };
  const res = (r: { ok: boolean; error?: string } | string | null): CmdResult =>
    typeof r === 'string' ? { ok: false, error: r } : r === null ? { ok: true } : (r.ok ? { ok: true } : { ok: false, error: r.error });
  switch (cmd?.t) {
    case 'sow': return res(eco.sow(me, num(cmd.n)));
    case 'sell': return res(eco.sellGrain(me, num(cmd.n)));
    case 'buy': return res(eco.buyGrain(me, num(cmd.n)));
    case 'hire': return cmd.who === 'sci' || cmd.who === 'sold' ? res(eco.hire(me, cmd.who, num(cmd.n))) : { ok: false, error: enc('err.badKind') };
    case 'dismiss': return cmd.who === 'sci' || cmd.who === 'sold' ? res(eco.dismiss(me, cmd.who, num(cmd.n), g.barracks())) : { ok: false, error: enc('err.badKind') };
    case 'sci': return num(cmd.s, 0, 5) === cmd.s ? res(eco.setScienceWorkers(me, cmd.s, num(cmd.n))) : { ok: false, error: enc('err.badScience') };
    case 'auto':
      if (cmd.autoSow !== undefined) me.autoSow = !!cmd.autoSow;
      if (cmd.autoSowPct !== undefined) me.autoSowPct = num(cmd.autoSowPct, 0, 100);
      if (cmd.virtualMoney !== undefined) me.virtualMoney = !!cmd.virtualMoney;
      return { ok: true };
    case 'order':
      if (!ORDERS_OK.includes(cmd.order)) return { ok: false, error: enc('err.badOrder') };
      return res(g.setOrder(num(cmd.gid), cmd.order, num(cmd.target), num(cmd.army)));
    case 'hireGen': {
      const p = cmd.p ?? ({} as any);
      return res(g.hireGeneral({ name: typeof p.name === 'string' ? p.name.slice(0, 20) : undefined, age: num(p.age), skill: num(p.skill), wit: num(p.wit), speed: num(p.speed) }));
    }
    case 'fireGen':
      if (!state.generals.some((x) => x.id === cmd.gid && x.owner === me.id)) return { ok: false, error: enc('err.noCommander') };
      g.dismissGeneral(cmd.gid); return { ok: true };
    case 'debug': {
      const c = cmd.country;
      if (!c || c.id !== me.id) return { ok: false, error: enc('err.badCountry') };
      state.countries[me.id] = { ...c, id: me.id, human: true, alive: me.alive, name: me.name, color: me.color };
      // the browser never sees a commander's death age (see view.ts): keep the server's value
      const mine = (cmd.generals ?? []).filter((x) => x && x.owner === me.id).map((x) => {
        const old = state.generals.find((o) => o.id === x.id && o.owner === me.id);
        return { ...x, deathAge: old ? old.deathAge : x.deathAge || rollDeathAge(state.rng) };
      });
      state.generals = [...state.generals.filter((x) => x.owner !== me.id), ...mine];
      return { ok: true };
    }
    default: return { ok: false, error: enc('err.unknownCmd') };
  }
}

/** Snapshot of a country used to build the yearly report (difference before/after the turn). */
export interface Snapshot { money: number; grain: number; territory: number; pop: number; soldiers: number; scientists: number; sci: number[] }
export function snapshot(c: Country): Snapshot {
  return { money: c.money, grain: c.grain, territory: c.territory, pop: eco.population(c), soldiers: c.soldiers, scientists: c.scientists, sci: c.sciences.map((s) => s.level) };
}
