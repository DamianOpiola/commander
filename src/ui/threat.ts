// Country threat level (UI_PLAN.md D.1). Pure function, no DOM.
// Uses only data visible to the player: territory, population, attitude towards me,
// prevTerritory and last turn's battles. Never hidden AI data (soldiers, money, aiType, foreign generals).
import type { GameState } from '../engine/types';
import { population } from '../engine/economy';

export type ThreatLevel = 0 | 1 | 2 | 3;
export const THREAT_LABEL: Record<ThreatLevel, string> = { 0: 'SPOKÓJ', 1: 'NAPIĘCIE', 2: 'ZAGROŻENIE', 3: 'ALARM' };

export interface NeighbourThreat { id: number; level: ThreatLevel; att: number; ratio: number; attackedMe: boolean; grew: boolean; }
export interface Threat { level: ThreatLevel; worst: NeighbourThreat | null; per: Map<number, NeighbourThreat>; reasons: string[]; }

const lvl = (n: number): ThreatLevel => Math.max(0, Math.min(3, n)) as ThreatLevel;

export function threatLevel(state: GameState, meId: number, neighbours: number[], defMissing: boolean): Threat {
  const me = state.countries[meId];
  const per = new Map<number, NeighbourThreat>();
  const reasons: string[] = [];
  if (!me) return { level: 0, worst: null, per, reasons };

  const meTerr = Math.max(1, me.territory);
  const mePop = Math.max(1, population(me));
  let worst: NeighbourThreat | null = null;
  const why = new Map<number, string[]>();

  for (const k of neighbours) {
    const c = state.countries[k];
    if (!c || !c.alive || k === meId) continue;
    const att = c.attitude[meId] ?? 100;
    const ratio = c.territory / meTerr;
    const attackedMe = state.battles.some((b) => b.attacker === k && b.defender === meId);
    const grew = c.territory - c.prevTerritory > 0;
    const r: string[] = [];
    let pts = 0;
    if (att < 20) { pts += 2; r.push(`${c.name}: nastawienie ${att}`); }
    else if (att < 40) { pts += 1; r.push(`${c.name}: nastawienie ${att}`); }
    // a much bigger neighbour only counts as a threat when it is not friendly (attitude < 60);
    // a friendly giant is shown as 'napięcie' at most (deviation from UI_PLAN D.1, avoids false alarms)
    if (ratio > 1.2) {
      pts += 1;
      if (ratio > 2 && att < 60) pts += 1;
      const popRatio = population(c) / mePop;
      r.push(`${c.name}: terytorium ${ratio.toFixed(1).replace('.', ',')}× większe${popRatio > 1.2 ? ', więcej ludności' : ''}`);
    }
    if (attackedMe) { pts += 2; r.push(`${c.name}: atak na ciebie w zeszłym roku`); }
    if (grew && att < 40) { pts += 1; r.push(`${c.name}: ekspansja terytorialna`); }
    const nt: NeighbourThreat = { id: k, level: lvl(pts), att, ratio, attackedMe, grew };
    per.set(k, nt);
    why.set(k, r);
    if (!worst || nt.level > worst.level || (nt.level === worst.level && nt.att < worst.att)) worst = nt;
  }

  let level: number = worst ? worst.level : 0;
  if (worst && worst.level > 0) reasons.push(...why.get(worst.id)!);
  // other neighbours at the same (non-zero) level are worth mentioning too
  for (const [id, nt] of per) if (worst && id !== worst.id && nt.level > 0 && nt.level === worst.level) reasons.push(...why.get(id)!);

  if (defMissing && me.soldiers > 0) { level += 1; reasons.push('obrona bez dowódcy'); }
  if (me.soldiers === 0 && state.year > 5) { level += 1; reasons.push('brak żołnierzy'); }
  level = Math.min(3, level);

  const start = state.settings.mapSize * state.settings.mapSize / state.settings.nCountries;
  if (me.territory < 0.5 * start) {
    if (level < 2) level = 2;
    reasons.push('utracono połowę ziemi');
  }
  return { level: lvl(level), worst, per, reasons };
}
