// Rules written in our own words, in Polish and English. Button and order names quoted here must match the interface texts.
import type { Lang } from '../i18n';

const HELP_PL = `
<div class="help">
<h2>Zasady gry „Commander”</h2>
<p>Rządzisz jednym z państw na mapie. Pozostałymi kieruje komputer. Wygrywa ten, kto zajmie całą mapę.
Przegrywasz, gdy stracisz całe terytorium. Po 119 latach gra kończy się remisem.</p>

<h3>Przebieg roku (tury)</h3>
<ol>
<li>Wydajesz polecenia: siejesz, sprzedajesz zboże, zatrudniasz ludzi, przydzielasz naukowców, zatrudniasz dowódców i wydajesz im rozkazy.</li>
<li>Po kliknięciu <b>Koniec tury</b> ruszają państwa komputera (wszyscy działają „jednocześnie”).</li>
<li>Naukowcy robią postępy; odkryte poziomy działają od razu w tym samym roku.</li>
<li>Dowódcy wykonują rozkazy w kolejności od najszybszego. Toczą się bitwy, przesuwają granice.</li>
<li>Zbiory, przyrost ludności, wypłata pensji. Nowy rok.</li>
</ol>

<h3>Ludność i ziemia</h3>
<p>Ludność to chłopi, naukowcy i żołnierze. Na starcie są sami chłopi. Na każdym km² może mieszkać tyle osób,
ile wynosi poziom <i>gęstości zaludnienia</i> (początkowo 1 osoba/km²). Przyrost to procent ludności
(początkowo 3% + 1 osoba) – trafia zawsze do chłopów. Gdy brakuje miejsca, ludność przestaje rosnąć:
trzeba zdobyć ziemię albo rozwinąć gęstość.</p>

<h3>Zboże i pieniądze</h3>
<ul>
<li>Jeden chłop obsiewa 1 km². Na każdy km² zużywasz tyle ton zboża, ile wynosi poziom rolnictwa.</li>
<li>Zasiane zboże w następnym rozliczeniu daje dokładnie <b>dwa razy</b> więcej.</li>
<li>Zboże sprzedajesz (i w razie potrzeby kupujesz) po cenie równej poziomowi finansów (na starcie 10 zł/t).</li>
<li>Utracona przed zbiorami ziemia nie daje plonu – broń granic albo odbierz tyle samo komuś innemu.</li>
<li><b>Bilans</b> to szacunek: wartość połowy przyszłych zbiorów minus pensje.</li>
<li><b>Autosiew</b> obsiewa ustawiony procent ziemi na początku każdej tury. <b>Wirtualne pieniądze</b> same sprzedają zboże przy zakupach.</li>
</ul>

<h3>Naukowcy i żołnierze</h3>
<p>Zatrudnienie jednej osoby kosztuje 100 zł i zabiera jednego chłopa. Potem co rok płacisz pensje rosnące szybciej
niż liniowo: naukowcy kosztują łącznie około n<sup>1,6</sup>, żołnierze n<sup>1,8</sup>. Gdy zabraknie pieniędzy,
sprzedawane jest zboże (z zostawieniem zapasu na siew), a jeśli i to nie wystarczy – część ludzi umiera z głodu.
Nieprzydzielonych naukowców i żołnierzy w koszarach możesz bezpłatnie zwolnić do chłopów.</p>

<h3>Nauka (6 kierunków)</h3>
<ul>
<li><b>Gęstość zaludnienia</b> – więcej ludzi na km².</li>
<li><b>Przyrost ludności</b> – szybszy przyrost.</li>
<li><b>Rolnictwo</b> – więcej zboża z km².</li>
<li><b>Finanse</b> – wyższa cena zboża.</li>
<li><b>Wojskowość</b> – siła żołnierzy w bitwie.</li>
<li><b>Potencjał naukowy</b> – wydajność wszystkich naukowców.</li>
</ul>
<p>Każdy przydzielony naukowiec daje rocznie tyle „roboczogodzin”, ile wynosi potencjał naukowy. Gdy uzbiera się
koszt poziomu, następuje odkrycie (najwyżej jedno na kierunek w roku, nadwyżka przechodzi dalej). Każdy następny
poziom jest droższy i daje nieco większy przyrost. Przyciski „W 1 rok” / „W 2 lata” same dobiorą liczbę naukowców.</p>

<h3>Dowódcy</h3>
<p>Żołnierze walczą tylko pod dowódcą. Dowódcę zatrudniasz raz (płacisz jednorazowo, bez pensji), wybierając:</p>
<ul>
<li><b>Wiek</b> (15–60) – im starszy, tym tańszy, ale po 60. roku życia może w każdej chwili umrzeć.</li>
<li><b>Umiejętność</b> (1–30 przy zakupie) – decyduje, jakie manewry dowódca zna. Od 100 zna wszystkie, potem dostaje premię do ataku.</li>
<li><b>Inteligencja</b> (2–5) – o tyle rośnie umiejętność przy rozkazie „Nauka”; od niej zależy też doświadczenie zdobywane w bitwie.</li>
<li><b>Szybkość</b> (1–20) – kto szybszy, ten działa pierwszy; szybszy obrońca zdąży się okopać (atakujący zadaje mu o połowę mniej strat); szybkość zwiększa zdobytą ziemię. Rozkaz „Trening” dodaje +1 rocznie.</li>
</ul>
<p>Rozkazy: <b>Nauka</b>, <b>Trening</b>, <b>Odpoczynek</b> (+5 morale), <b>Obrona</b> (–3 morale rocznie)
oraz <b>Atak</b> na sąsiada z określoną liczbą żołnierzy. Atak kosztuje 10 morale, a bitwa dłuższa niż jedna runda – dodatkowe 5.
Zmęczony dowódca (niskie morale) nie wyda trudnych rozkazów. Liczba dowódców jest ograniczona (zależy od liczby państw i liczby twoich granic).</p>
<p>Wszyscy żołnierze, którzy nie idą do ataku, bronią kraju. Jeśli żaden dowódca nie ma rozkazu „Obrona”,
dowodzi nimi Kapral z łapanki – bardzo słaby dowódca. Zawsze wyznacz obrońcę!</p>

<h3>Bitwa</h3>
<p>Armia dzieli się po równo na rycerzy, łuczników i kawalerię. Strony uderzają na zmianę (zaczyna szybszy dowódca),
najwyżej 20 rund – potem remis i obie armie się wycofują. W każdym ruchu dowódca wybiera manewr
(bierna obserwacja, ostrożne natarcie, klin, wszyscy do ataku, zorganizowany atak, obrona linearna, aktywna obrona, okrążenie)
spośród tych, na które pozwala jego umiejętność, jego morale i morale armii – najlepszy przeciw ostatniemu manewrowi wroga.
Straty zależą od liczebności, manewrów, umiejętności dowódcy i poziomu wojskowości obu stron.
Jeśli dwa państwa atakują się nawzajem, najpierw dochodzi do bitwy na granicy, a zwycięzca idzie dalej.</p>
<p>Zwycięzca zabiera ziemię wzdłuż wspólnej granicy – tym więcej, im więcej żołnierzy mu zostało i im szybszy jest dowódca
(z malejącym przyrostem). Państwo bez obrońców traci ziemię bez walki. Państwo, które straci całe terytorium, znika z mapy.
Przyciski <b>Zabij</b> / <b>Minimalizuj</b> wyliczają, ilu żołnierzy potrzeba, by zająć całe państwo albo zostawić mu 1 km².</p>

<h3>Komputer</h3>
<p>Państwa komputera mają trzy charaktery: wojowniczy, naukowy i zrównoważony. Każde ma wobec innych nastawienie 0–100
(buźka w tabeli państw). Nastawienie spada, gdy ktoś je atakuje albo staje się dużo silniejszym sąsiadem. Dobre nastawienie
nie gwarantuje pokoju. Na początku gry komputer raczej nie atakuje człowieka, chyba że ten sam zacznie wojnę.</p>

<h3>Wynik</h3>
<p>Punkty = ((liczba państw + zniszczone przez ciebie)² × (150 − rok zwycięstwa) + suma poziomów nauk) / (1 + liczba zapisów w trybie Ekspert).</p>

<h3>Rady na początek</h3>
<ul>
<li>Co roku obsiewaj całą ziemię (autosiew 100%) i sprzedawaj tylko nadwyżkę.</li>
<li>Najpierw potencjał naukowy i gęstość, później rolnictwo i finanse; wojskowość przed pierwszą wojną.</li>
<li>Dowódców zatrudniaj wcześnie (inteligencja 5, młody wiek) i każ im się uczyć – doświadczeni są bezcenni.</li>
<li>Rotuj dowódców: jeden walczy, drugi odpoczywa.</li>
</ul>
</div>`;

const HELP_EN = `<div class="help">
<h2>Rules of “Commander”</h2>
<p>You rule one of the countries on the map. The computer runs the others. Whoever takes the whole map wins.
You lose when you lose all your territory. After 119 years the game ends in a draw.</p>

<h3>The year (a turn)</h3>
<ol>
<li>You give your instructions: sow, sell grain, hire people, assign scientists, hire commanders and give them orders.</li>
<li>After you click <b>End turn</b>, the computer countries move (everyone acts “at the same time”).</li>
<li>Scientists make progress; newly discovered levels take effect at once, in the same year.</li>
<li>Commanders carry out their orders, fastest first. Battles are fought and borders move.</li>
<li>Harvest, population growth, salaries. A new year begins.</li>
</ol>

<h3>Population and land</h3>
<p>The population consists of peasants, scientists and soldiers. At the start everyone is a peasant. Each km² can hold as many people
as the level of <i>population density</i> (1 person/km² at first). Growth is a percentage of the population
(3% + 1 person at first) – the newcomers are always peasants. When there is no room left, the population stops growing:
you have to conquer land or develop density.</p>

<h3>Grain and money</h3>
<ul>
<li>One peasant sows 1 km². For each km² you use as many tonnes of grain as your agriculture level.</li>
<li>Sown grain returns exactly <b>twice</b> as much at the next harvest.</li>
<li>You sell grain (and buy it when needed) at a price equal to your finance level (10 gold/t at the start).</li>
<li>Land lost before the harvest yields nothing – defend your borders or take the same amount from someone else.</li>
<li><b>Balance</b> is an estimate: the value of half of the coming harvest minus salaries.</li>
<li><b>Auto-sow</b> sows the chosen percentage of your land at the start of every turn. <b>Virtual money</b> sells grain automatically when you buy something.</li>
</ul>

<h3>Scientists and soldiers</h3>
<p>Hiring one person costs 100 gold and takes one peasant. After that you pay salaries every year, and they grow faster
than linearly: scientists cost about n<sup>1.6</sup> in total, soldiers n<sup>1.8</sup>. When money runs out,
grain is sold (keeping a reserve for sowing), and if that is still not enough, some of the people starve to death.
Unassigned scientists and soldiers in the barracks can be sent back to the peasants free of charge.</p>

<h3>Science (6 fields)</h3>
<ul>
<li><b>Population density</b> – more people per km².</li>
<li><b>Population growth</b> – faster growth.</li>
<li><b>Agriculture</b> – more grain per km².</li>
<li><b>Finance</b> – a higher grain price.</li>
<li><b>Military</b> – the strength of soldiers in battle.</li>
<li><b>Research potential</b> – the productivity of all scientists.</li>
</ul>
<p>Each assigned scientist produces as many “man-hours” a year as your research potential. When the cost of a level
has been collected, a discovery is made (at most one per field per year; the surplus carries over). Each further
level costs more and gives a slightly bigger gain. The “In 1 year” / “In 2 years” buttons pick the number of scientists for you.</p>

<h3>Commanders</h3>
<p>Soldiers fight only under a commander. You hire a commander once (a one-off payment, no salary), choosing:</p>
<ul>
<li><b>Age</b> (15–60) – the older, the cheaper, but after the age of 60 a commander may die at any moment.</li>
<li><b>Skill</b> (1–30 when hired) – decides which manoeuvres the commander knows. From 100 they know all of them, and beyond that they get an attack bonus.</li>
<li><b>Intelligence</b> (2–5) – skill grows by this much under the “Study” order; it also determines the experience gained in battle.</li>
<li><b>Speed</b> (1–20) – the faster one acts first; a faster defender has time to dig in (the attacker inflicts half the losses); speed increases the land taken. The “Training” order adds +1 a year.</li>
</ul>
<p>Orders: <b>Study</b>, <b>Training</b>, <b>Rest</b> (+5 morale), <b>Defence</b> (–3 morale a year)
and <b>Attack</b> on a neighbour with a chosen number of soldiers. An attack costs 10 morale, and a battle longer than one round another 5.
A tired commander (low morale) cannot give difficult orders. The number of commanders is limited (it depends on the number of countries and on how many borders you have).</p>
<p>All soldiers who are not sent to attack defend the country. If no commander has the “Defence” order,
they are led by the Press-ganged Corporal – a very poor commander. Always appoint a defender!</p>

<h3>Battle</h3>
<p>An army is split evenly into knights, archers and cavalry. The sides strike in turns (the faster commander goes first),
for at most 20 rounds – then it is a draw and both armies withdraw. On every move the commander picks a manoeuvre
(passive observation, cautious advance, wedge assault, all-out attack, organised attack, line defence, active defence, encirclement)
from those allowed by their skill, their morale and the army's morale – the best one against the enemy's last manoeuvre.
Losses depend on numbers, manoeuvres, the commander's skill and the military level of both sides.
If two countries attack each other, a battle is first fought on the border, and the winner marches on.</p>
<p>The winner takes land along the shared border – the more soldiers they have left and the faster the commander, the more land
(with diminishing returns). A country with no defenders loses land without a fight. A country that loses all its territory disappears from the map.
The <b>Kill</b> / <b>Minimise</b> buttons work out how many soldiers are needed to take a whole country or to leave it with 1 km².</p>

<h3>The computer</h3>
<p>Computer countries have three characters: warlike, scientific and balanced. Each has an attitude of 0–100 towards every other country
(the face in the table of countries). Attitude drops when someone attacks them or becomes a much stronger neighbour. A good attitude
does not guarantee peace. Early in the game the computer tends not to attack the human player, unless the player starts the war.</p>

<h3>Score</h3>
<p>Points = ((number of countries + countries you destroyed)² × (150 − year of victory) + sum of science levels) / (1 + number of saves in Expert mode).</p>

<h3>Tips for a start</h3>
<ul>
<li>Sow all your land every year (auto-sow 100%) and sell only the surplus.</li>
<li>Research potential and density first, then agriculture and finance; military before your first war.</li>
<li>Hire commanders early (intelligence 5, young age) and have them study – experienced ones are priceless.</li>
<li>Rotate your commanders: one fights, another rests.</li>
</ul>
</div>`;

export function helpHtml(lang: Lang): string { return lang === 'en' ? HELP_EN : HELP_PL; }
