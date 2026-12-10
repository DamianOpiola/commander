// Battle resolution and the conflict phase of a turn.
// Battles: order choice, move resolution,
// territory taken + map transfer, conflict phase.
import { dRound, trunc, f32 } from './numeric';
import { COEF, ORDERS } from './dimdata';
import { MapEngine } from './map';
import { BattleReport, BattleRound, Country, GameState, General, Message, SCI_MIL } from './types';
import { generalOrder, NITWIT } from './generals';

export const MAX_ROUNDS = 20;

export interface Side {
  troops: number[];       // [knights, archers, cavalry]
  morale: number;         // army morale 0..100
  gen: General;
  mil: number;            // military level (science value, 100 + 10/level)
  lastOrder: number;      // 1..8; 1 before first move
}

export const sum3 = (t: number[]) => t[0] + t[1] + t[2];

/** Split soldiers evenly into the three troop types (original help: "evenly divided"). */
export function splitTroops(n: number): number[] {
  const b = Math.floor(n / 3), r = n - 3 * b;
  return [b + (r > 0 ? 1 : 0), b + (r > 1 ? 1 : 0), b];
}

/** Choose the order for a move. Deterministic. */
export function chooseOrder(skill: number, genMorale: number, armyMorale: number, enemyPrev: number,
  own: number[], enemy: number[]): number {
  let best = 1, bestScore = 0;
  const outnumbered = sum3(own) < sum3(enemy) / 3;
  for (let i = 1; i <= ORDERS.length; i++) {
    const o = ORDERS[i - 1];
    if (o.minSkill > skill || o.minGenMorale > genMorale || o.minArmyMorale > armyMorale) continue;
    let score = 0;
    for (let t = 0; t < 3; t++) score += own[t] * COEF[i - 1][enemyPrev - 1][t][0] + 1;
    if (outnumbered && (i === 6 || i === 7)) score *= 1000;
    if (score >= bestScore) { bestScore = score; best = i; }
  }
  return best;
}

/**
 * One move of the acting side. Mutates opp troops and both morales.
 * Returns number of enemy units removed and whether the opponent was wiped out.
 */
export function resolveMove(act: Side, opp: Side, order: number, halve: boolean): { kills: number; wiped: boolean } {
  const skill = act.gen.skill;
  let L = 1 + skill / 100;
  let lvl = 0;
  if (skill > 100) { lvl = dRound((skill - 100) / 10); L += 0.1 * lvl; }
  const S = act.mil > opp.mil ? 1 + 0.15 * act.mil / opp.mil : 1.0;
  let dmg = 0, gain = 0, loss = 0;
  const c = COEF[order - 1][opp.lastOrder - 1];
  for (let t = 0; t < 3; t++) {
    dmg += act.troops[t] * c[t][0] * L * S * act.mil / 100 / (halve ? 2 : 1);
    gain += dRound(act.troops[t] * c[t][1]);
    loss += dRound(act.troops[t] * c[t][2]);
  }
  let kills = dRound(dmg / opp.mil);
  if (kills === 0) kills = 1;
  const oppTotal0 = sum3(opp.troops);
  if (kills >= oppTotal0) {
    opp.troops = [0, 0, 0];
    return { kills: oppTotal0, wiped: true };
  }
  let removed = 0;
  // remove one unit at a time cyclically over troop types
  const per = Math.floor(kills / 3);
  if (per > 0) {
    // fast path keeps the cyclic semantics when all types have enough units
    if (opp.troops.every((x) => x > per)) { for (let t = 0; t < 3; t++) opp.troops[t] -= per; removed = per * 3; }
  }
  while (removed < kills) {
    for (let t = 0; t < 3 && removed < kills; t++) if (opp.troops[t] > 0) { opp.troops[t]--; removed++; }
  }
  const ownTotal = sum3(act.troops), oppTotal = sum3(opp.troops);
  if (ownTotal > 0) act.morale = Math.min(100, dRound((act.morale * ownTotal + gain) / ownTotal) + lvl);
  if (oppTotal > 0) opp.morale = Math.max(0, dRound((opp.morale * oppTotal - loss) / oppTotal));
  return { kills, wiped: false };
}

export interface FightResult { winner: 'att' | 'def' | 'draw'; rounds: number; log: BattleRound[] }

/**
 * A full engagement. `first` acts first in each round (the faster general).
 * Defender fortification: if the defender is faster, the attacker's damage is halved (original texts: 150% bonus).
 */
export function fight(att: Side, def: Side, first: 'att' | 'def', fortified: boolean): FightResult {
  const log: BattleRound[] = [];
  att.morale = att.gen.morale; def.morale = def.gen.morale;
  att.lastOrder = 1; def.lastOrder = 1;
  for (let r = 1; r <= MAX_ROUNDS; r++) {
    for (const who of first === 'att' ? ['att', 'def'] as const : ['def', 'att'] as const) {
      const a = who === 'att' ? att : def;
      const o = who === 'att' ? def : att;
      if (sum3(a.troops) === 0 || sum3(o.troops) === 0) continue;
      const order = chooseOrder(a.gen.skill, a.gen.morale, a.morale, o.lastOrder, a.troops, o.troops);
      const res = resolveMove(a, o, order, who === 'att' && fortified);
      a.lastOrder = order;
      log.push({ round: r, actor: who, order, att: sum3(att.troops), def: sum3(def.troops), attMorale: att.morale, defMorale: def.morale });
      if (res.wiped) return { winner: who, rounds: r, log };
    }
  }
  return { winner: 'draw', rounds: MAX_ROUNDS, log };
}

/** Territory taken by a winning general, single precision like the original. */
export function landGain(speed: number, soldiers: number): number {
  let s = f32(f32(speed * 5 / 166) + 0.7);
  let sum = 0;
  const k = f32(0.9995);
  for (let i = 0; i < soldiers; i++) { s = f32(s * k); sum = f32(sum + s); }
  return trunc(sum);
}

/** Soldiers needed so that landGain >= km (or > km when strict). Inverse of landGain. */
export function soldiersForLand(speed: number, km: number, strict = false): number {
  if (km <= 0) return 0;
  let s = f32(f32(speed * 5 / 166) + 0.7), sum = 0;
  const k = f32(0.9995);
  for (let i = 1; i <= 40000; i++) {
    s = f32(s * k); sum = f32(sum + s);
    if (strict ? trunc(sum) > km : trunc(sum) >= km) return i;
  }
  return 40000;
}

// ------------------------------------------------------------------ conflict phase helpers

export function milLevel(c: Country): number { return c.sciences[SCI_MIL].value; }

export function attackArmies(state: GameState, cid: number): number {
  let s = 0;
  for (const g of state.generals) if (g.owner === cid && g.order === 'attack') s += g.army;
  return s;
}

export function defencePool(state: GameState, c: Country): number {
  return Math.max(0, c.soldiers - attackArmies(state, c.id));
}

export function defenceGeneral(state: GameState, cid: number): General | null {
  const d = state.generals.filter((g) => g.owner === cid && g.order === 'defence').sort(generalOrder);
  return d[0] ?? null;
}

interface Ctx {
  state: GameState;
  map: MapEngine;
  out: Message[];
  defLeft: Map<number, number>;    // remaining defence soldiers per country this turn
  defUsed: Map<number, General>;   // nitwit instances per country
  done: Set<number>;               // general ids that already acted
}

function mkSide(state: GameState, c: Country, g: General, n: number): Side {
  return { troops: splitTroops(n), morale: g.morale, gen: g, mil: milLevel(c), lastOrder: 1 };
}

function moraleAfter(g: General, rounds: number, attacker: boolean) {
  if (g.id === 0) return;
  if (rounds > 1) g.morale = Math.max(0, g.morale - 5);
  void attacker;
}

function skillGain(ctx: Ctx, g: General, rounds: number) {
  if (g.id === 0) return;
  const gain = trunc(g.wit * rounds / 7);
  if (gain > 0 && g.skill < 1000) {
    g.skill = Math.min(1000, g.skill + gain);
    ctx.out.push({ country: g.owner, text: `Dowódca ${g.name} zyskał ${gain} pkt umiejętności w bitwie.`, kind: 'good' });
  }
}

function report(ctx: Ctx, base: Partial<BattleReport>): BattleReport {
  const r = { year: ctx.state.year, land: 0, rounds: 0, log: [], border: false, ...base } as BattleReport;
  ctx.state.battles.push(r);
  return r;
}

function loseSoldiers(c: Country, n: number) { c.soldiers = Math.max(0, c.soldiers - n); }

function takeLand(ctx: Ctx, winner: Country, loser: Country, g: General, soldiers: number): number {
  const want = landGain(g.speed, soldiers);
  const a0 = ctx.map.area[loser.id];
  ctx.map.transfer(loser.id, winner.id, want);
  const got = a0 - ctx.map.area[loser.id];
  winner.territory = ctx.map.area[winner.id];
  loser.territory = ctx.map.area[loser.id];
  winner.captured += got;
  // attitude penalty of the loser towards the winner
  winner.attitude[loser.id] = Math.max(0, winner.attitude[loser.id] - 5);    // zwycięzca -5
  const r = dRound(a0 / (got + 1));
  const pen = r < 4 ? 100 : r <= 5 ? 35 : r <= 7 ? 20 : r <= 10 ? 7 : 1;
  loser.attitude[winner.id] = Math.max(0, loser.attitude[winner.id] - pen);
  if (loser.territory === 0) destroyCountry(ctx, loser, winner);
  return got;
}

export function destroyCountry(ctx: { state: GameState; out: Message[] }, loser: Country, winner: Country | null) {
  loser.alive = false;
  loser.peasants = 0; loser.scientists = 0; loser.soldiers = 0; loser.freeSci = 0;
  for (const s of loser.sciences) s.workers = 0;
  ctx.state.generals = ctx.state.generals.filter((g) => g.owner !== loser.id);
  if (winner) {
    winner.destroyed++;
    // other computer countries react to the destruction
    for (const c of ctx.state.countries) {
      if (!c || !c.alive || c.human || c.id === winner.id) continue;
      // same type -> Round(a/1.5); types 1 vs 3 -> Round(a*1.05), capped at 100 [cap is an assumption]
      if (c.aiType === loser.aiType) c.attitude[winner.id] = dRound(c.attitude[winner.id] / 1.5);
      else if (Math.abs(c.aiType - loser.aiType) === 2) c.attitude[winner.id] = Math.min(100, dRound(c.attitude[winner.id] * 1.05));
    }
  }
  ctx.out.push({ country: 0, text: `Państwo ${loser.name} zostało zniszczone!`, kind: 'battle' });
}

/** Counter (border) battle between two attack armies. Returns the winner side or null on draw. */
function borderBattle(ctx: Ctx, ga: General, gb: General): General | null {
  const A = ctx.state.countries[ga.owner], B = ctx.state.countries[gb.owner];
  let first: 'att' | 'def' = generalOrder(ga, gb) <= 0 ? 'att' : 'def';
  A.attitude[B.id] = Math.max(0, A.attitude[B.id] - 4);
  B.attitude[A.id] = Math.max(0, B.attitude[A.id] - 4);
  for (let attempt = 0; attempt < 2; attempt++) {
    const sa = mkSide(ctx.state, A, ga, ga.army), sb = mkSide(ctx.state, B, gb, gb.army);
    const aB = ga.army, bB = gb.army;
    const res = fight(sa, sb, first, false);
    ga.army = sum3(sa.troops); gb.army = sum3(sb.troops);
    loseSoldiers(A, aB - ga.army); loseSoldiers(B, bB - gb.army);
    moraleAfter(ga, res.rounds, true); moraleAfter(gb, res.rounds, true);
    skillGain(ctx, ga, res.rounds); skillGain(ctx, gb, res.rounds);
    report(ctx, {
      attacker: A.id, defender: B.id, attGeneral: ga.name, defGeneral: gb.name, attSkill: ga.skill, defSkill: gb.skill,
      attMil: sa.mil, defMil: sb.mil, border: true, result: res.winner === 'att' ? 1 : res.winner === 'def' ? 0 : 0.5,
      attBefore: aB, attAfter: ga.army, defBefore: bB, defAfter: gb.army, rounds: res.rounds, log: res.log,
    });
    if (res.winner === 'att') { fleeLoser(gb); return ga; }
    if (res.winner === 'def') { fleeLoser(ga); return gb; }
    first = first === 'att' ? 'def' : 'att';   // original help: after a draw the other general goes first
  }
  return null;
}

function fleeLoser(g: General) {
  if (g.id === 0) return;
  g.order = 'rest'; g.target = 0; g.army = 0;
}

/** Attack of general g on its target's defence. */
function attackDefence(ctx: Ctx, g: General): void {
  const { state } = ctx;
  const A = state.countries[g.owner], B = state.countries[g.target];
  if (!B.alive || g.army <= 0) return;
  // attitude/grudge of victim: grudge += 2, counter of attacks
  B.grudge[A.id] = Math.min(255, B.grudge[A.id] + 2);
  B.attitude[A.id] = Math.max(0, B.attitude[A.id] - 3);
  B.aiMem.attacked = (B.aiMem.attacked ?? 0) + 1;
  g.morale = Math.max(0, g.morale - 10);   // front without its own general: flat -10, no extra -5
  if (!ctx.defLeft.has(B.id)) ctx.defLeft.set(B.id, defencePool(state, B));
  const pool = ctx.defLeft.get(B.id)!;
  if (pool <= 0) {
    const got = takeLand(ctx, A, B, g, g.army);
    report(ctx, {
      attacker: A.id, defender: B.id, attGeneral: g.name, defGeneral: '—', attSkill: g.skill, defSkill: 0,
      attMil: milLevel(A), defMil: milLevel(B), result: 1, attBefore: g.army, attAfter: g.army, defBefore: 0, defAfter: 0,
      rounds: 0, land: got, destroyed: !B.alive,
    });
    ctx.out.push({ country: A.id, text: got > 0 ? `${A.name} zajmuje bez walki ${got} km² państwa ${B.name}.`
      : `${A.name} wkracza bez walki do państwa ${B.name}, ale za mała armia (${g.army}) nie zajmuje ziemi.`, kind: 'battle' });
    return;
  }
  let dg = defenceGeneral(state, B.id);
  if (!dg) {
    dg = ctx.defUsed.get(B.id) ?? NITWIT(B.id);
    ctx.defUsed.set(B.id, dg);
  }
  const sa = mkSide(state, A, g, g.army);
  const sd = mkSide(state, B, dg, pool);
  // fortification only for a real defence general that is faster
  const fortified = dg.id !== 0 && dg.order === 'defence' && dg.speed > g.speed;
  const first: 'att' | 'def' = 'att';   // attacker always strikes first in each round
  const aB = g.army;
  const res = fight(sa, sd, first, fortified);
  g.army = sum3(sa.troops);
  const poolAfter = sum3(sd.troops);
  ctx.defLeft.set(B.id, poolAfter);
  loseSoldiers(A, aB - g.army); loseSoldiers(B, pool - poolAfter);
  moraleAfter(dg, res.rounds, false);
  skillGain(ctx, g, res.rounds); skillGain(ctx, dg, res.rounds);
  let land = 0;
  if (res.winner === 'att') land = takeLand(ctx, A, B, g, g.army);
  else if (res.winner === 'def') fleeLoser(g);
  report(ctx, {
    attacker: A.id, defender: B.id, attGeneral: g.name, defGeneral: dg.name, attSkill: g.skill, defSkill: dg.skill,
    attMil: sa.mil, defMil: sd.mil, result: res.winner === 'att' ? 1 : res.winner === 'def' ? 0 : 0.5,
    attBefore: aB, attAfter: g.army, defBefore: pool, defAfter: poolAfter, rounds: res.rounds, land, destroyed: !B.alive, log: res.log,
  });
}

/** Conflict phase: attack generals in speed order. */
export function conflictPhase(state: GameState, map: MapEngine, attackers: General[], out: Message[]): void {
  const ctx: Ctx = { state, map, out, defLeft: new Map(), defUsed: new Map(), done: new Set() };
  for (const g of attackers) {
    if (ctx.done.has(g.id)) continue;
    ctx.done.add(g.id);
    if (!state.generals.includes(g) || g.order !== 'attack') continue;
    const A = state.countries[g.owner];
    const B = state.countries[g.target];
    if (!A.alive) continue;
    if (!B || !B.alive || !map.neighbours(A.id, B.id) || g.army <= 0) {
      if (B && B.alive && !map.neighbours(A.id, B.id))
        out.push({ country: A.id, text: `Z powodu zmiany granic dowódca ${g.name} nie mógł zaatakować i odpoczywa.`, kind: 'info' });
      g.order = 'rest'; g.target = 0; g.army = 0;
      continue;
    }
    // counter attack: an attack general of B targeting A that has not acted yet
    const counter = state.generals.filter((h) => h.owner === B.id && h.order === 'attack' && h.target === A.id && !ctx.done.has(h.id) && h.army > 0)
      .sort(generalOrder)[0];
    if (counter) {
      ctx.done.add(counter.id);
      const w = borderBattle(ctx, g, counter);
      if (w) attackDefence(ctx, w);
      continue;
    }
    attackDefence(ctx, g);
  }
}
