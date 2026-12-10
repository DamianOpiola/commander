// New game initialisation.
import { dRound, f32, trunc } from './numeric';
import { generateMap, MapEngine } from './map';
import { makeRng, randInt } from './rng';
import { UI_PALETTE, COUNTRY_NAMES } from './data';
import { generalLimits } from './generals';
import { AiType, Country, GameSettings, GameState, SCIENCE_BASE, Science } from './types';

export const SAVE_VERSION = 1;

export function defaultSettings(): GameSettings {
  return {
    nCountries: 5, mapSize: 50, cylinder: false, difficulty: 1, aiLevel: 1,
    deadAfterMove: true, humanCountry: 1, playerName: 'Gracz',
  };
}

export function createGame(settings: GameSettings, seed?: number): GameState {
  const rng = makeRng(seed);
  const n = settings.nCountries;
  const S = settings.mapSize;
  if (n < 2 || n > 80) throw new Error('Liczba państw musi być w zakresie 2..80');
  if (S < 50 || S > 200) throw new Error('Rozmiar mapy musi być w zakresie 50..200');
  const map = generateMap(rng, S, n, settings.cylinder);
  const eng = MapEngine.fromData(map);
  const base = dRound(S * S / n / 1.1);
  let cost = trunc(S * S / n / 5);
  if (cost > 100) cost = trunc(cost / 3 + 100);
  const sciCostStep = f32(cost / 5);
  const countries: Country[] = [null as unknown as Country];
  let prevType: AiType = (randInt(rng, 3) + 1) as AiType;
  for (let i = 1; i <= n; i++) {
    const aiType: AiType = i === 1 ? prevType : (prevType < 3 ? prevType + 1 : 1) as AiType;
    prevType = aiType;
    const sciences: Science[] = SCIENCE_BASE.map(([v, inc]) => ({
      level: 0, value: f32(v), inc: f32(inc), acc: 0, cost, workers: 0,
    }));
    countries.push({
      id: i, name: COUNTRY_NAMES[i - 1], color: UI_PALETTE[i - 1], human: i === settings.humanCountry,
      alive: true, aiType, territory: eng.area[i], prevTerritory: eng.area[i], prevPop: base,
      money: 0, grain: 2 * base, sown: 0, peasants: base, scientists: 0, soldiers: 0, freeSci: 0,
      sciences, attitude: new Array(n + 1).fill(100), grudge: new Array(n + 1).fill(0),
      destroyed: 0, captured: 0, autoSow: false, autoSowPct: 100, virtualMoney: false, aiMem: { attacked: 0 },
    });
  }
  const [maxGenerals, genBorderBonus] = generalLimits(n);
  const state: GameState = {
    version: SAVE_VERSION, settings: { ...settings }, year: 1, rng, map, countries, generals: [],
    nextGeneralId: 1, maxGenerals, genBorderBonus, sciCostStep, messages: [], battles: [],
    stats: countries.map(() => []), over: false, winner: 0, saves: 0,
  };
  if (settings.humanCountry < 1 || settings.humanCountry > n) state.settings.humanCountry = 0;
  for (let i = 1; i <= n; i++) state.countries[i].human = i === state.settings.humanCountry;
  return state;
}
