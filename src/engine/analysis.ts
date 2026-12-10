// Analysis export: one text table with every living country (economy, commanders, sciences).
// A developer tool for engine work – printed by the server admin CLI (`node server.mjs export <gameId>`),
// not available in the web app. Polish on purpose, not translated.
import type { GameState } from './types';
import * as eco from './economy';

export function analysisText(st: GameState): string {
  const r = (n: number) => Math.round(n * 100) / 100;
  const lines = [`COMMANDER rok ${st.year} | ${st.settings.nCountries} państw, mapa ${st.map.w}x${st.map.h}, trudność ${st.settings.difficulty}, poziom AI ${st.settings.aiLevel}`,
    'kraj|typ|km2|ludn|limit|chłopi|obsiane|nauk|wolni|żołn|zł|zboże|bilans|dowódcy|nauki poz/val/prac (gęst,przyr,roln,fin,wojsk,pot)|zniszczył'];
  for (const c of st.countries) {
    if (!c || !c.alive) continue;
    const gens = st.generals.filter((g) => g.owner === c.id).map((g) => `${g.order}${g.order === 'attack' ? '>' + g.target + ':' + g.army : ''} u${g.skill} s${g.speed} i${g.wit} m${g.morale} w${g.age}`).join('; ');
    const sci = c.sciences.map((x) => `${x.level}/${r(x.value)}/${x.workers}`).join(',');
    lines.push([`${c.name}${c.human ? '*' : ''}`, c.human ? 'gracz' : `AI${c.aiType}`, c.territory, eco.population(c), eco.maxPopulation(c), c.peasants, c.sown,
      c.scientists, c.freeSci, c.soldiers, c.money, c.grain, eco.balance(c), gens || '-', sci, c.destroyed].join('|'));
  }
  lines.push('uwaga: komputer sieje i sprzedaje zboże w swojej turze – u AI „obsiane” i „bilans” to stan przed jego ruchem; * = gracz');
  const dead = st.countries.filter((c) => c && !c.alive).map((c) => c!.name);
  if (dead.length) lines.push(`zniszczone: ${dead.join(', ')}`);
  return lines.join('\n');
}
