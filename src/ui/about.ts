// "O grze" / "About": credits for the original game. Required by the original author's permission
// (mention of General, its authors as listed in its help, and a link to http://akasoft.genliga.ru/).

import type { Lang } from '../i18n';

/** Who made this web version. Lines are shown only when filled in. */
export const PORT_AUTHOR = { name: 'Damian Opiola', url: 'https://opiola.dev' };
export const SOURCE_URL = '';

const ext = (href: string, text = href) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

export function aboutHtml(lang: Lang): string {
  const en = lang === 'en';
  const me = PORT_AUTHOR.name
    ? `<p>${en ? 'Browser version' : 'Wersja przeglądarkowa'}: ${PORT_AUTHOR.name}${PORT_AUTHOR.url ? ` · ${ext(PORT_AUTHOR.url, PORT_AUTHOR.url.replace(/^https?:\/\//, ''))}` : ''}${SOURCE_URL ? ` · ${ext(SOURCE_URL, en ? 'source code' : 'kod źródłowy')}` : ''}</p>`
    : SOURCE_URL ? `<p>${ext(SOURCE_URL, en ? 'Source code' : 'Kod źródłowy')}</p>` : '';
  if (en) return `
<div class="help about">
<h2>About</h2>
<p><b>Commander</b> is a fan-made browser version of the game <b>“General” (General 4.6)</b>.
The rules, formulas and algorithms come from the original game. The browser version was made with the author's permission.
The project is non-commercial and contains no ads.</p>

<h3>The original game “General”</h3>
<p>The authors of the original, the studio NewGame Software, as listed in the game's help:</p>
<ul>
<li>Dmitry Gusarov: idea and first versions</li>
<li>Anton Chivchalov: texts</li>
<li>Natalia Beletskaya: English translation</li>
<li>Alexander Kozlov: versions up to 4.5h</li>
<li>Maxim Shalumov: General Online server</li>
<li>Dmitry M. aka Soub: version 4.6</li>
</ul>
<p>Game website: ${ext('http://akasoft.genliga.ru/', 'akasoft.genliga.ru')}<br>
Download the original (Windows): ${ext('https://soub.itch.io/general-46', 'soub.itch.io/general-46')}</p>

<h3>This version</h3>
${me}
<p>Written from scratch in TypeScript. It contains no files, graphics or texts of the original.
A few parts that could not be reproduced exactly are filled in with assumptions,
and the computer difficulty levels are an addition of this version.</p>
</div>`;
  return `
<div class="help about">
<h2>O grze</h2>
<p><b>Commander</b> to fanowska, przeglądarkowa wersja gry <b>„Generał” (General 4.6)</b>.
Reguły, wzory i algorytmy pochodzą z oryginalnej gry. Wersja przeglądarkowa powstała za zgodą autora.
Projekt jest niekomercyjny i nie ma w nim reklam.</p>

<h3>Oryginalna gra „Generał”</h3>
<p>Autorzy oryginału, studio NewGame Software, według pomocy gry:</p>
<ul>
<li>Dmitry Gusarov: pomysł i pierwsze wersje</li>
<li>Anton Chivchalov: teksty</li>
<li>Natalia Beletskaya: tłumaczenie na angielski</li>
<li>Alexander Kozlov: wersje do 4.5h</li>
<li>Maxim Shalumov: serwer General Online</li>
<li>Dmitry M. aka Soub: wersja 4.6</li>
</ul>
<p>Strona gry: ${ext('http://akasoft.genliga.ru/', 'akasoft.genliga.ru')}<br>
Oryginał do pobrania (Windows): ${ext('https://soub.itch.io/general-46', 'soub.itch.io/general-46')}</p>

<h3>Ta wersja</h3>
${me}
<p>Napisana od nowa w TypeScripcie. Nie zawiera plików, grafiki ani tekstów oryginału.
Kilka elementów, których nie udało się dokładnie odtworzyć, jest uzupełnionych założeniami,
a poziomy trudności komputera są dodatkiem tej wersji.</p>
</div>`;
}
