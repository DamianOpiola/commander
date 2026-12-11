// Game state model. Serialisable (plain JSON) so it can be stored in localStorage.
import type { MapData } from './map';
import type { RngState } from './rng';

export const SCI_DENSITY = 0, SCI_GROWTH = 1, SCI_AGRI = 2, SCI_FIN = 3, SCI_MIL = 4, SCI_RES = 5;
export const SCIENCE_KEYS = ['density', 'growth', 'agri', 'finance', 'military', 'research'] as const;

/** Base value and increment per science. */
export const SCIENCE_BASE: [number, number][] = [
  [1.0, 0.07], [3.0, 0.2], [1.0, 0.05], [10.0, 0.5], [100.0, 10.0], [1.0, 0.1],
];

export interface Science {
  level: number;
  value: number;   // effect (f32)
  inc: number;     // base increment (f32)
  acc: number;     // accumulated man-years
  cost: number;    // cost of next level
  workers: number; // assigned scientists
}

export type Order = 'defence' | 'attack' | 'rest' | 'study' | 'train';

export interface General {
  id: number;
  owner: number;        // country id
  name: string;
  age: number;
  deathAge: number;     // hidden
  skill: number;
  speed: number;
  morale: number;       // 0..100
  wit: number;          // grade 2..5
  hireYear: number;
  order: Order;
  target: number;       // country id when attacking
  army: number;         // soldiers assigned (attack)
  dying?: boolean;      // DeadAfterMove: dies after this turn's battles
}

export type AiType = 1 | 2 | 3; // 1 military, 2 scientist, 3 balanced (original help)

export interface Country {
  id: number;
  name: string;
  color: string;
  human: boolean;
  alive: boolean;
  aiType: AiType;
  territory: number;
  prevTerritory: number;
  prevPop: number;
  money: number;
  grain: number;
  sown: number;
  peasants: number;
  scientists: number;
  soldiers: number;
  freeSci: number;      // scientists not assigned to any science
  sciences: Science[];
  attitude: number[];   // index = other country id, 0..100
  grudge: number[];
  destroyed: number;    // countries destroyed by this one
  captured: number;     // territory captured this turn (stats)
  autoSow: boolean;
  autoSowPct: number;
  virtualMoney: boolean;
  aiMem: Record<string, number>;   // free-form AI memory
}

/** A report line. `key`/`params` (i18n, see src/i18n) are rendered in the reader's language; `text` is the Polish
 *  rendering kept for older saved games that have no key. */
export interface Message { country: number; text: string; kind?: 'good' | 'bad' | 'info' | 'battle'; key?: string; params?: Record<string, string | number> }

export interface BattleRound { round: number; actor: 'att' | 'def'; order: number; att: number; def: number; attMorale: number; defMorale: number }

export interface BattleReport {
  year: number;
  attacker: number; defender: number;
  attGeneral: string; defGeneral: string;
  attSkill: number; defSkill: number;
  attMil: number; defMil: number;
  border: boolean;          // border (counter) battle
  result: 1 | 0 | 0.5;      // from attacker's perspective
  attBefore: number; attAfter: number; defBefore: number; defAfter: number;
  rounds: number;
  land: number;
  destroyed?: boolean;
  log: BattleRound[];
}

export interface StatPoint {
  year: number; territory: number; pop: number; peasants: number; scientists: number; soldiers: number;
  grain: number; sci: number[];
  money?: number; harvest?: number;   // absent in old saves
}

export interface GameSettings {
  nCountries: number;
  mapSize: number;
  cylinder: boolean;
  difficulty: 0 | 1 | 2;         // training / normal / expert
  aiLevel: 0 | 1 | 2;            // 0 easy, 1 normal, 2 hard
  deadAfterMove: boolean;
  humanCountry: number;
  playerName: string;
}

export interface GameState {
  version: number;
  settings: GameSettings;
  year: number;
  rng: RngState;
  map: MapData;
  countries: Country[];          // index 0 unused (null-like placeholder)
  generals: General[];
  nextGeneralId: number;
  maxGenerals: number;           // commanders a country may have
  genBorderBonus: number;        // commanders allowed beyond the number of borders
  sciCostStep: number;           // growth of a science level's cost
  messages: Message[];           // messages of the last processed turn
  battles: BattleReport[];       // battles of the last processed turn
  stats: StatPoint[][];          // per country
  chronicle?: import('./chronicle').Chronicle;   // cumulative statistics for the end-of-game summary (absent in old saves)
  over: boolean;
  winner: number;                // 0 none, -1 draw
  saves: number;
}
