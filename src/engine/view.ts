// What one player is allowed to see of a running game. The server sends this instead of the full
// state, so the browser never receives data the player's intelligence would not have:
//   - own country and own commanders in full (except a commander's hidden death age),
//   - other countries: name, colour, territory and the "destroyed" counter; neighbours (or every
//     country on the training difficulty) also show population and their attitude towards you,
//   - only the report lines, battles and statistics that concern you,
//   - no random generator state, so the next turn cannot be computed in advance.
// A finished game has no secrets left and is returned unchanged.
import { MapEngine } from './map';
import type { Country, GameState, Science } from './types';

const blankScience = (s: Science): Science => ({ ...s, level: 0, value: 0, acc: 0, cost: 0, workers: 0 });

function foreignCountry(c: Country, viewer: number, known: boolean, showAll: boolean): Country {
  const pop = c.peasants + c.scientists + c.soldiers;
  const attitude = c.attitude.map(() => 100);
  if (known && viewer > 0) attitude[viewer] = c.attitude[viewer] ?? 100;
  return {
    ...c,
    aiType: showAll ? c.aiType : 3,
    prevPop: known ? c.prevPop : 0,
    money: 0, grain: 0, sown: 0,
    // population is shown as a single number; its split (and so the army size) stays secret
    peasants: known ? pop : 0, scientists: 0, soldiers: 0, freeSci: 0,
    sciences: c.sciences.map(blankScience),
    attitude,
    grudge: c.grudge.map(() => 0),
    captured: 0,
    autoSow: false, autoSowPct: 0, virtualMoney: false,
    aiMem: {},
  };
}

/** The game as seen by country `viewer` (0 = someone choosing a country to join). */
export function playerView(state: GameState, viewer: number): GameState {
  if (state.over) return state;
  const st = JSON.parse(JSON.stringify(state)) as GameState;
  const showAll = st.settings.difficulty === 0;
  const map = MapEngine.fromData(st.map);
  const nbs = new Set(viewer > 0 ? map.neighbourList(viewer).filter((k) => st.countries[k]?.alive) : []);

  st.countries = st.countries.map((c) => (!c || c.id === viewer ? c : foreignCountry(c, viewer, showAll || nbs.has(c.id), showAll)));
  st.generals = st.generals.filter((g) => g.owner === viewer).map((g) => ({ ...g, deathAge: 0 }));
  st.messages = st.messages.filter((m) => m.country === viewer || m.country === 0);
  st.battles = st.battles.filter((b) => b.attacker === viewer || b.defender === viewer);
  st.stats = st.stats.map((rows, i) => (i === viewer ? rows : []));
  if (st.chronicle) {
    const blank = { ...st.chronicle.countries[0] };
    st.chronicle = {
      countries: st.chronicle.countries.map((r, i) => (i === viewer ? r : { ...blank, destroyedYear: r.destroyedYear, destroyedBy: r.destroyedBy })),
      events: st.chronicle.events.filter((e) => e.kind === 'destroyed' || e.a === viewer || e.b === viewer),
    };
  }
  st.rng = { seed: 0 };
  return st;
}
