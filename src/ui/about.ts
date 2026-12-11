// "O grze" / "About": credits for the original game. Required by the original author's permission
// (mention of General, its authors as listed in its help, and a link to http://akasoft.genliga.ru/).

import type { Lang } from '../i18n';

/** Who made this web version. Lines are shown only when filled in. */
export const PORT_AUTHOR = { name: 'Damian Opiola', url: 'https://opiola.dev' };
export const SOURCE_URL = 'https://github.com/DamianOpiola/commander';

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
</div>`;
}

/** Contact of the person running this server; shown in the privacy notice. */
export const CONTACT_EMAIL = 'kontakt@opiola.dev';
/** Data controller as named in the privacy notice (legal name). */
export const CONTROLLER = 'Damian Opioła';

/** Privacy notice (GDPR information clause). Describes exactly what server/main.ts stores. */
export function privacyHtml(lang: Lang): string {
  const mail = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
  const who = CONTROLLER;
  if (lang === 'en') return `
<div class="help about privacy">
<h2>Privacy</h2>
<p><b>Controller:</b> ${who}, ${mail}.</p>
<h3>What is stored</h3>
<ul>
<li>your nick and password (only as a salted scrypt hash; nobody can read the password),</li>
<li>interface settings, your games (moves, reports) and results; your nick and statistics are visible to other players in your profile,</li>
<li>one login cookie that keeps you signed in for 30 days; it is needed for the game to work and is not used for tracking,</li>
<li>in your browser: the chosen language (local storage).</li>
</ul>
<p>Your IP address is kept only in the server's memory for one minute, to limit login attempts; it is not saved.
There are no ads, no analytics and no third-party scripts.</p>
<h3>Why and for how long</h3>
<p>Data is processed to provide the account and the game (Art. 6(1)(b) GDPR) and to protect the service against
password guessing (Art. 6(1)(f) GDPR). It is kept until the account is deleted; daily backups are kept for 7 days.
The server is in Poland; the only other party with access to it is its provider, OVHcloud.</p>
<h3>Your rights</h3>
<p>You can delete your account yourself: Profile → Delete account. For access to your data, its correction, restriction
of processing, a copy of your data, or to object to processing, write to ${mail} from any address and give your nick.
You may also lodge a complaint with a data protection authority (in Poland: the President of UODO).</p>
</div>`;
  return `
<div class="help about privacy">
<h2>Prywatność</h2>
<p><b>Administrator danych:</b> ${who}, ${mail}.</p>
<h3>Co jest zapisywane</h3>
<ul>
<li>nick i hasło (wyłącznie jako skrót scrypt z solą; hasła nie da się odczytać),</li>
<li>ustawienia interfejsu, Twoje partie (ruchy, raporty) i wyniki; nick i statystyki widzą inni gracze w Twoim profilu,</li>
<li>jedno ciasteczko logowania, które utrzymuje sesję przez 30 dni; jest niezbędne do działania gry i nie służy do śledzenia,</li>
<li>w przeglądarce: wybrany język (pamięć lokalna).</li>
</ul>
<p>Adres IP jest trzymany tylko w pamięci serwera przez minutę, żeby ograniczyć próby logowania; nie jest zapisywany.
Nie ma reklam, analityki ani skryptów firm zewnętrznych.</p>
<h3>Po co i jak długo</h3>
<p>Dane są przetwarzane, żeby prowadzić konto i grę (art. 6 ust. 1 lit. b RODO) oraz chronić serwis przed
zgadywaniem haseł (art. 6 ust. 1 lit. f RODO). Przechowuję je do usunięcia konta; codzienne kopie zapasowe są
trzymane 7 dni. Serwer znajduje się w Polsce; dostęp do niego ma poza mną tylko jego dostawca, OVHcloud.</p>
<h3>Twoje prawa</h3>
<p>Konto usuniesz sam: Profil → Usuń konto. O dostęp do danych, ich poprawienie, ograniczenie przetwarzania, kopię danych
albo sprzeciw poproś, pisząc na ${mail} z dowolnego adresu i podając swój nick.
Możesz też złożyć skargę do Prezesa Urzędu Ochrony Danych Osobowych.</p>
</div>`;
}
