// "O grze": credits for the original game. Required by the original author's permission
// (mention of General, its authors as listed in its help, and a link to http://akasoft.genliga.ru/).

/** Who made this web version. Lines are shown only when filled in. */
export const PORT_AUTHOR = { name: '', url: '' };
export const SOURCE_URL = '';

const ext = (href: string, text = href) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

export function aboutHtml(): string {
  const me = PORT_AUTHOR.name
    ? `<p>Wersja przeglądarkowa: ${PORT_AUTHOR.url ? ext(PORT_AUTHOR.url, PORT_AUTHOR.name) : PORT_AUTHOR.name}${SOURCE_URL ? ` · ${ext(SOURCE_URL, 'kod źródłowy')}` : ''}</p>`
    : SOURCE_URL ? `<p>${ext(SOURCE_URL, 'Kod źródłowy')}</p>` : '';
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
