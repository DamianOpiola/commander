// Public facade for the UI: player actions with validation, save/load.
import { MapEngine } from './map';
import { GameState } from './types';
import { enc } from '../i18n';
import * as eco from './economy';
import { canHireGeneral, dismissGeneral, generalCost, generalsOf, hireGeneral } from './generals';
import { attackArmies, defencePool, landGain, soldiersForLand } from './battle';
import { beginHumanTurn, endTurn, score } from './turn';
import { createGame, defaultSettings, SAVE_VERSION } from './setup';
import { attackForecaster, type AttackForecast } from './forecast';

export * from './types';
export { chronicleOf, type Chronicle, type CountryChronicle, type ChronicleEvent } from './chronicle';
export type { AttackForecast };
export { eco, generalCost, generalsOf, landGain, soldiersForLand, score, createGame, defaultSettings, beginHumanTurn };

export class Game {
  state: GameState;
  private _map: MapEngine | null = null;
  /** meId: the country this facade acts for (multiplayer); defaults to settings.humanCountry. */
  constructor(state: GameState, public meId = 0) { this.state = state; }

  static newGame(settings = defaultSettings(), seed?: number): Game {
    const g = new Game(createGame(settings, seed));
    beginHumanTurn(g.state);
    return g;
  }

  get map(): MapEngine {
    if (!this._map) this._map = MapEngine.fromData(this.state.map);
    return this._map;
  }
  invalidate() { this._map = null; }

  get me() { return this.state.countries[this.meId || this.state.settings.humanCountry]; }
  neighbours(cid: number): number[] { return this.map.neighbourList(cid).filter((k) => this.state.countries[k].alive); }
  barracks(): number { return defencePool(this.state, this.me); }
  attackTotal(): number { return attackArmies(this.state, this.me.id); }

  canHire(): string | null { return canHireGeneral(this.state, this.me, this.neighbours(this.me.id).length); }
  hireGeneral(p: { name?: string; age: number; skill: number; wit: number; speed: number }) {
    return hireGeneral(this.state, this.me, this.neighbours(this.me.id).length, p);
  }
  dismissGeneral(id: number) { dismissGeneral(this.state, id); }

  /** Set an order; for 'attack' also target and army (taken from barracks). */
  setOrder(gid: number, order: 'defence' | 'attack' | 'rest' | 'study' | 'train', target = 0, army = 0): string | null {
    const g = this.state.generals.find((x) => x.id === gid && x.owner === this.me.id);
    if (!g) return enc('err.noCommander');
    if (order === 'attack') {
      if (!this.neighbours(this.me.id).includes(target)) return enc('err.neighboursOnly');
      const free = this.barracks() + (g.order === 'attack' ? g.army : 0);
      g.order = 'attack'; g.target = target; g.army = Math.max(0, Math.min(Math.trunc(army), free));
      return null;
    }
    if (order === 'defence') {
      for (const o of generalsOf(this.state, this.me.id)) if (o.id !== gid && o.order === 'defence') o.order = 'rest';
    }
    g.order = order; g.target = 0; g.army = 0;
    return null;
  }

  /** "Kill": land > territory*1.05; "Minimize": leave 1 km². */
  soldiersToTake(gid: number, target: number, leave = 0): number {
    const g = this.state.generals.find((x) => x.id === gid)!;
    const T = this.state.countries[target].territory;
    return leave ? soldiersForLand(g.speed, T - leave) : soldiersForLand(g.speed, Math.floor(T * 1.05), true);
  }

  /** Battle forecast for an attack order (simulated turns on copies of the state; real state untouched). */
  forecastAttack(gid: number, army: number) { return attackForecaster(this.state, gid, army); }

  endTurn() {
    endTurn(this.state);
    this.invalidate();
  }

  serialize(): string { return JSON.stringify(this.state); }
  static load(json: string, meId = 0): Game {
    const st = JSON.parse(json) as GameState;
    if (st.version !== SAVE_VERSION) throw new Error(enc('err.saveVersion'));
    return new Game(st, meId);
  }
}
