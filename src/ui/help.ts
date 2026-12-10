// Rules written in our own words (Polish).
export const HELP_HTML = `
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
