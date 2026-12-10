// Country threat level (UI_PLAN.md D.1). Pure function, no DOM.
// Uses only data visible to the player: territory, population, attitude towards me,
// prevTerritory and last turn's battles. Never hidden AI data (soldiers, money, aiType, foreign generals).
import type { GameState } from '../engine/types';
import { population } from '../engine/economy';
import { t } from '../i18n';

export type ThreatLevel = 0 | 1 | 2 | 3;
/** Level names in the current language (getters, so the language can be chosen after this module loads). */
export const THREAT_LABEL: Record<ThreatLevel, string> = {
  get 0() { return t('threat.0'); }, get 1() { return t('threat.1'); }, get 2() { return t('threat.2'); }, get 3() { return t('threat.3'); },
};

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
    if (att < 20) { pts += 2; r.push(t('thr.attitude', { name: c.name, att })); }
    else if (att < 40) { pts += 1; r.push(t('thr.attitude', { name: c.name, att })); }
    // a much bigger neighbour only counts as a threat when it is not friendly (attitude < 60);
    // a friendly giant is shown as 'napięcie' at most (deviation from UI_PLAN D.1, avoids false alarms)
    if (ratio > 1.2) {
      pts += 1;
      if (ratio > 2 && att < 60) pts += 1;
      const popRatio = population(c) / mePop;
      const x = ratio.toLocaleString(t('fmt.locale'), { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false });
      r.push(t(popRatio > 1.2 ? 'thr.biggerPop' : 'thr.bigger', { name: c.name, x }));
    }
    if (attackedMe) { pts += 2; r.push(t('thr.attacked', { name: c.name })); }
    if (grew && att < 40) { pts += 1; r.push(t('thr.expansion', { name: c.name })); }
    const nt: NeighbourThreat = { id: k, level: lvl(pts), att, ratio, attackedMe, grew };
    per.set(k, nt);
    why.set(k, r);
    if (!worst || nt.level > worst.level || (nt.level === worst.level && nt.att < worst.att)) worst = nt;
  }

  let level: number = worst ? worst.level : 0;
  if (worst && worst.level > 0) reasons.push(...why.get(worst.id)!);
  // other neighbours at the same (non-zero) level are worth mentioning too
  for (const [id, nt] of per) if (worst && id !== worst.id && nt.level > 0 && nt.level === worst.level) reasons.push(...why.get(id)!);

  if (defMissing && me.soldiers > 0) { level += 1; reasons.push(t('thr.noCommander')); }
  if (me.soldiers === 0 && state.year > 5) { level += 1; reasons.push(t('thr.noSoldiers')); }
  level = Math.min(3, level);

  const start = state.settings.mapSize * state.settings.mapSize / state.settings.nCountries;
  if (me.territory < 0.5 * start) {
    if (level < 2) level = 2;
    reasons.push(t('thr.halfLost'));
  }
  return { level: lvl(level), worst, per, reasons };
}
