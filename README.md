# Familiens Læseraket

Familiens fælles læselog: Marie, Jacob, Alfred og Hugo læser mod **20.000 sider** fra 1. august 2026 til 1. august 2027. Hver læst bog skubber en raket gennem rummet mod præmieplaneten — og når familien er fremme, venter den præmie, de selv har valgt.

Appen er en statisk, installérbar webapp (PWA) med to små Netlify Functions. Den virker uden net, kræver hverken login, database eller byggeværktøjer, og alle enheder i familien deler den samme logbog.

> Appen har med vilje ingen loginbeskyttelse. Enhver med sidens adresse kan se og ændre logbogen. Brug en svært gættelig Netlify-adresse, og del den kun med familien.

## Det kan den

- **Forside** — den store sidetæller og **rumrejsen i 3D**: raketten flyver fra Jorden forbi månen (25 %), rustplaneten (50 %) og isplaneten (75 %) til præmieplaneten. Tryk på raketten for at give den fart, eller tag hele turen med "Flyv med 🚀". På en telefon viser et lille rejsekort under scenen hele ruten. Herunder familiens fire kort (rang, medaljer og den bog, hver læser er i gang med), "Ny bog læst?" og logbogen med søgning, filtre, redigering og papirkurv.
- **Boghylder** — hver læser har sin egen hylde: **Læser nu** (med et bogmærke, der flyttes, efterhånden som man læser), **Vil læse** (ønskehylden) og **Har læst** (reolen med ryggen af alle læste bøger). Når en bog på hylden er læst færdig, sendes den afsted med "Færdig! 🚀" og tæller med i familiens sider. Hver læser vælger sin egen figur.
- **Statistik** — nøgletal, sider pr. måned, kapløbet mod de personlige 5.000 sider, rangstigen (ti trin fra Rumkadet til Univers-legende), medaljetavlen og hele rejsen mod målet.
- **Data** — synkroniseringsstatus, backup (hent alt som fil, bogliste til regneark, læs en kopi ind med forhåndsvisning), valg af visning (automatisk, 3D eller enkel bane), lyd og papirkurv.
- **Fejringer** — nye medaljer, nye rangtrin, personlige mål og familiens milepæle ved 25, 50, 75 og 100 % fejres med lyd, konfetti og fyrværkeri i rummet. Ved 100 % lander raketten på præmieplaneten. En bedrift fejres, når den bliver nået — også på familiens andre enheder, næste gang de er fremme. Fortryder man bogen, forsvinder festen igen og kommer tilbage, når bedriften nås for alvor. Præmiekortet bliver stående, til familien selv lukker det (Esc lukker det først, når gaven er pakket ud) — og kommer igen, hvis siden blev genindlæst eller lukket, før nogen nåede at lukke det. Er det lukket i én fane, kommer det ikke igen i en anden.

Lyden slås til og fra med højttalerknappen øverst. Har enheden bedt om mindre bevægelse (`prefers-reduced-motion`), står rumrejsen stille som et billede, og fejringerne bliver rolige. Kan enheden ikke vise 3D — eller vælger I "Enkel bane" under Data → Visning — vises rejsen som en 2D-bane med de samme oplysninger.

## Jeres data

Intet i appen sletter data. Sådan hænger det sammen:

- **Alt gemmes først på enheden** (`localStorage`) og sendes derefter til familiens fælles lager (Netlify Blobs). Uden net virker alt som normalt; ændringerne venter i en udbakke og sendes, når nettet er tilbage.
- **Serveren gemmer hver ændring som sin egen post** og overskriver aldrig noget. Den nyeste version af en bog vinder; en sletning er et mærke på bogen ("papirkurv") og ikke en fysisk sletning, så alt kan gendannes.
- **Opgraderinger er bagudkompatible.** Data fra de tidligere udgaver læses uændret. Lige før den første ændring i en ny udgave gemmer enheden en ordret sikkerhedskopi af sine gamle data (kan hentes under Data → Backup). En enhed, der stadig kører en ældre udgave af appen, kan fortsat læse og skrive i den fælles logbog side om side med de nye — den viser bare ikke boghylderne.
- **Mangler serveren noget, som en enhed har** (fx efter en fejl på serveren), sender enheden det op igen af sig selv. Afviser serveren en ændring, bliver den liggende på enheden, forsøges igen senere og vises som en advarsel øverst, til den er kommet igennem.
- **Backup:** Data → "Hent alt som fil (JSON)" giver en komplet kopi. Den kan læses ind igen på enhver enhed; indlæsningen fletter bog for bog og kan aldrig overskrive nyere data.

Tre ting, som er gode at vide, hvis man selv roder med driften:

- **Et Deploy Preview på Netlify bruger det samme lager som den rigtige side.** Brug det til at kigge, ikke til at taste prøvedata ind — de ville havne i familiens logbog.
- **Ret aldrig en post i lageret i hånden.** Posterne under `operations/` skrives én gang og læses derefter fra en samlet kopi (`packs/operations-v1`), som serveren selv vedligeholder for at svare hurtigt. Kopien er kun en genvej: den må altid slettes, og serveren bygger den op igen af sig selv.
- **Skal siden rulles tilbage til udgaven fra før boghylderne,** går ingen data tabt, men tre ting kan se forkerte ud, indtil den nye udgave er tilbage:
  - Den gamle server læser højst 5.000 ændringer ad gangen og kan derfor vise for lidt, hvis logbogen er vokset ud over det. Med familiens tempo (et par tusinde ændringer på et læseår) er grænsen langt væk.
  - En enhed, der har en ændring på en boghylde eller en figur liggende i udbakken (lavet uden net), står som "Offline" i den gamle udgave og hverken sender eller henter, fordi den gamle server ikke kender den slags ændringer. Det, der tastes på enheden imens, gemmes på enheden og sendes op, så snart den nye udgave er tilbage.
  - En enhed, der stadig viser den nye udgave (den ligger i enhedens cache), mens serveren er rullet tilbage, opdager, at serveren mangler hyldebøger og figurer, og sender dem op igen. Den gamle server afviser dem, så enheden viser advarslen "… ændringer kunne ikke gemmes i familiens fælles logbog endnu" med dem alle talt med. Læste bøger synkroniseres som normalt imens, og resten kommer igennem af sig selv, når den nye udgave er tilbage.

## Lokal udvikling

Den indbyggede udviklingsserver har ingen afhængigheder. Den sender præcis de samme sikkerhedsheadere som produktionen (læst fra `netlify.toml`), kører de rigtige funktioner mod et lager i hukommelsen og starter med en realistisk kopi af familiens data:

```bash
npm run dev:lite
```

Åbn derefter `http://127.0.0.1:8888/`. Nyttige adresser:

| Adresse | Hvad |
| --- | --- |
| `/?still=1` | fryser al bevægelse (til skærmbilleder) |
| `/?journey=2d` og `/?journey=3d` | tvinger rumrejsens visning |
| `/#shelf/hugo`, `/#stats`, `/#admin` | direkte til en fane |
| `/dev/kit.html` | hele designsystemet på én side |
| `/dev/journey.html` | rumrejsen alene, med knapper til alle dens tilstande |
| `/dev/celebrate.html` | prøvebænk for fejringerne |

Filerne i `dev/` er kun til udvikling og kommer ikke med i den færdige app.

Vil man køre præcis som på Netlify — med de rigtige funktioner og Netlifys lokale Blob-lager — er det:

```bash
npm install
```

```bash
npm run dev
```

## Test

```bash
npm run check
```

```bash
npm test
```

```bash
npm run e2e
```

- `npm run check` er et syntakstjek af alle JavaScript-filer.
- `npm test` kører **enhedstestene** (`node --test`). De dækker datamodellen, sammenfletningen, synkroniseringen, serverens funktioner, alle afledte tal og visningernes logik. `test/compat.test.js` holder den nye kode op mod frosne kopier af den forrige udgave (`fixtures/v2-app` og `fixtures/v2-server`): gamle data skal give præcis de samme tal, og gamle klienter skal kunne tale med den nye server.
- `npm run e2e` kører **hele appen i en rigtig browser** mod udviklingsserveren: opgradering uden datatab, to enheder, offline og online, langsomt net, afviste ændringer, en server der har mistet data, gammel klient mod ny server, en ny udgave mens nogen skriver, en afbrudt hentning, et net der hænger, en udgave der er gået i stykker — og de daglige handlinger på forsiden, boghylderne, statistikken, Data-siden og i fejringerne. Hver uventet fejl i browserens konsol får et scenarie til at fejle, så et brud på sikkerhedspolitikken (CSP) bliver opdaget.
- `fixtures/family.js` er en realistisk stand-in for familiens data (samme antal bøger og sider pr. læser som i produktion).

Browser-scenarierne bruger Playwright, som ikke er en fast afhængighed. Det hentes sådan:

```bash
npm install --no-save playwright@1.63.0
```

```bash
npx playwright install chromium webkit
```

Scenarierne kører i Chromium, medmindre andet er valgt. Safari-motoren (WebKit, som iPhone og iPad bruger) vælges med en miljøvariabel:

```bash
E2E_BROWSER=webkit npm run e2e
```

På GitHub kører det hele ved hvert push (`.github/workflows/ci.yml`): syntakstjek, enhedstest og build i ét job, og browser-scenarierne i både Chromium og WebKit.

Fejler et scenarie, viser kørslen også, hvad siderne så: fejl i konsollen, fejl i siden og kald, der ikke kom igennem. Scenarierne genindlæser først en side, når den er færdig med at hente sine egne dele. Playwrights WebKit på Linux kan nemlig miste sin netværksproces, hvis en side genindlæses midt i en bølge af hentninger; så kommer siden op uden sine filer (`WebKit encountered an internal error`), og dens `localStorage` er væk. Det er en fejl i testbrowseren, ikke i appen — og kørslen siger det, hvis det sker.

## Deploy på Netlify

1. Push repository til GitHub, og vælg **Add new site → Import an existing project** i Netlify.
2. Netlify læser `netlify.toml`: build-kommandoen er `npm run build`, publiceringsmappen er `dist`, og function-mappen er `netlify/functions`.
3. Deploy. Der skal ikke oprettes miljøvariabler eller en ekstern database.

`npm run build` kopierer appen til `dist/` og stempler den med et fingeraftryk af alle appens filer — både i service workerens cachenavn (`sw.js`) og på forsiden (`<html data-build>`). Én udgave, én cache, ét navn.

### Sådan når en ny udgave frem til en enhed

1. Når appen åbnes, kommer frem på skærmen igen (højst hver halve time) eller får net igen, spørger den efter en ny udgave.
2. Den nye udgave hentes i baggrunden — alt eller intet. Hver fil skal ligne det, den er (et hotel-wi-fi, der svarer med sin loginside på alt, kommer ikke i cachen), og når den sidste fil er hentet, skal serveren stadig servere den samme udgave. Er en nyere lagt op imens, kasseres det hele, og den nyere hentes i stedet. Fejler noget, bliver den gamle udgave stående præcis som før, og enheden prøver igen efter 1 minut, så efter 5 minutter og derefter hver halve time.
3. Den nye udgave venter, til det er et godt øjeblik: ingen skriver i et felt, intet ark er åbent, ingen fejring er på skærmen, ingen er på tur med raketten, ingen har rørt skærmen de sidste fire sekunder, og siden er færdig med at hente sine egne dele. Så tager den over, den gamle cache slettes, og siden genindlæses af sig selv i den nye udgave. Er flere faner åbne, skifter hver fane, når den selv er i ro.
4. Alt, hvad familien har tastet, er gemt på enheden, før noget vises. En genindlæsning mister derfor ingenting.

Et almindeligt "genindlæs" henter altså ikke en ny udgave med det samme; den kommer af sig selv gennem tjekket ovenfor. Kan en udgave slet ikke starte, viser forsiden "Raketten kunne ikke starte" med knappen "Prøv igen", som henter en rettet udgave, så snart den findes.

En enhed, der endnu kører udgaven fra før boghylderne, får den nye udgave, næste gang den åbner appen med net. Uden net fortsætter den i den gamle udgave, til nettet er tilbage.

## Arkitektur

Ingen frameworks og intet byggetrin: browseren indlæser ES-moduler direkte. Det eneste bibliotek er three.js, som ligger i `vendor/`.

### Data

```
state = { books, shelf, profiles, prize, prizeUpdatedAt, celebrated, muted }
```

| Post | Felter |
| --- | --- |
| Læst bog (`books`) | `id`, `title`, `author`, `pages`, `reader`, `emoji`, `comment`, `date`, `createdAt`, `updatedAt`, `deletedAt` |
| Hyldebog (`shelf`) | `id`, `reader`, `status` (`reading`/`wish`), `title`, `author`, `pages` (0 = ukendt), `progress`, `note`, `createdAt`, `updatedAt`, `startedAt`, `finishedAt`, `deletedAt` |
| Profil (`profiles[læser]`) | `avatar`, `updatedAt` |

`celebrated` og `muted` hører til den enkelte enhed og synkroniseres ikke.

Alle ændringer er **idempotente operationer** med deres eget UUID: `upsert` (en læst bog), `shelf` (en hyldebog), `profile` (en læsers figur) og `settings` (præmien). Sammenfletningen er "nyeste `updatedAt` vinder" pr. post — hele posten: retter to enheder den samme bog, mens ingen af dem har net, vinder den seneste rettelse også de felter, den anden enhed rettede. Når en hyldebog læses færdig, bliver den til en læst bog **med samme id** — gør to enheder det samtidig, bliver det stadig kun til én bog, og siderne tælles én gang.

Reglerne for, hvad der er en gyldig post, findes ét sted (`src/state.js`) og bruges af både browser og server.

### Synkronisering

`src/store.js` er den eneste ejer af appens tilstand. En ændring gemmes lokalt, lægges i udbakken og sendes til `/api/operations`; derefter hentes familiens samlede tilstand fra `/api/state` og flettes ind. Kun én synkronisering kører ad gangen, og ændringer, der kommer til undervejs, kommer med i næste runde.

Serveren (`netlify/lib/handlers.mjs`) gemmer hver operation under sin egen nøgle (`operations/<id>`) plus en dateret kopi (`snapshots/<dato>/<id>`) og bygger tilstanden ved at folde alle operationer sammen. Den afviser alt, der ikke består valideringen, og requests over 16 KiB. Nye ændringer skal desuden have en versionsdato, som en rigtig enhed kan have skrevet (ISO-format, før år 2100): ellers kunne én forkert post vinde over alle senere rettelser af den samme bog. Det, der allerede ligger i lageret, læses lige så tålmodigt som før.

For at svaret ikke bliver langsommere, efterhånden som bogmærker giver mange små operationer, gemmer serveren desuden en samlet kopi af operationerne i én post (`packs/operations-v1`, se `netlify/lib/pack.mjs`). Listen over `operations/` er stadig sandheden: en kopi bruges kun, når dens etag passer med den listede post, og alt andet læses enkeltvis som før. Svaret er byte for byte det samme med og uden kopien. Headeren `x-operations-packed` på `/api/state` fortæller, hvor mange operationer der kom fra kopien (fx `31/31`).

Data fra den allerførste udgave (localStorage-nøglen `familielaeseraket-2026` og blob-store'en `familie-laeseraket`) migreres af `src/legacy.js` — skrivebeskyttet og med stabile id'er, så den samme bog aldrig bliver til en dublet.

### Brugerflade

| Fil | Ansvar |
| --- | --- |
| `index.html` | appens skal: topbjælke, faner og fire tomme visninger |
| `src/ui/main.js` | opstart: binder butikken sammen med visningerne, fordeler ændringer, synkroniserer |
| `src/ui/actions.js` | **alle** ændringer af data — ingen visning bygger selv operationer |
| `src/derive.js` | alle afledte tal: totaler, rang, medaljer, tempo, måneder, nye bedrifter |
| `src/ui/home*.js`, `shelf*.js`, `stats*.js`, `admin*.js` | de fire visninger; hentes først, når de skal bruges |
| `src/ui/celebrate*.js` | fejringernes drejebog, kø og udseende |
| `src/ui/journey.js` | rumrejsens vært: vælger 3D eller 2D-bane og har samme grænseflade til begge |
| `src/scene/` | 3D-scenen (three.js): raket, planeter, rute, stjerner, flyvetur og effekter |
| `src/ui/kit.js` + `css/kit.css` | designsystemet: knapper, kort, bøger i 3D, medaljer, ark |
| `css/` | ét stilark pr. område |

En visning er en funktion `mountX(root, ctx)`, der returnerer `{ update(state, change), show(param), hide() }`. Den får aldrig lov at regne selv: tal kommer fra `derive.js`, og ændringer går gennem `ctx.actions`.

### Uden net

`sw.js` gemmer hele appens skal på enheden — også de visninger og den 3D-scene, der ellers først hentes ved behov — og svarer altid fra sin egen cache. Appen åbner derfor med det samme, også når nettet mangler eller hænger, og en indlæsning blander aldrig filer fra to udgaver. Nettet bruges kun til data (`/api/`) og til at hente næste udgave i baggrunden (se "Sådan når en ny udgave frem til en enhed").

Cachen bruges kun, når den er hel: et segl skrives som det sidste, når alle filer ligger der. Har browseren ryddet cachen (det gør især iPhone og iPad, når pladsen bliver trang), hentes appen fra nettet, mens cachen fyldes op igen i baggrunden — efter de samme regler som en installation.

Forsiden henter ingen filer på forhånd (`<link rel="modulepreload">` og lignende): Safari genbruger forhåndshentede moduler efter en genindlæsning, så en side kunne komme til at køre filer fra to udgaver. `npm run check` fejler, hvis nogen sætter sådan et link ind.

| Fil | Ansvar |
| --- | --- |
| `sw.js` | henter en udgave alt eller intet, svarer fra udgavens hele cache, fylder en ryddet cache op igen, tager over, når siden siger til |
| `src/ui/update.js` | kigger efter nye udgaver, prøver en fejlet installation igen og lader en ny udgave tage over, når ingen er midt i noget |
| `src/boot.js` | "Raketten kunne ikke starte" med "Prøv igen", hvis appen ikke kommer op |
| `scripts/shell.mjs` | listen over skallens filer og fingeraftrykket, som build og udviklingsserver stempler med |

Listen over filer (`SHELL` i `sw.js`) holdes ved lige af et script:

```bash
node scripts/shell.mjs
```

```bash
node scripts/shell.mjs --write
```

Det første tjekker, om listen passer; det andet skriver den rigtige liste ind i `sw.js`. `test/shell.test.js` fejler, hvis listen ikke passer, eller hvis byggescriptet glemmer en mappe.

Udviklingsserveren stempler filerne på samme måde, mens den kører: gemmer man en fil, er det en ny udgave. Den svarer som værten — samme filtyper og samme caching (`must-revalidate` med ETag) som Netlify — og har nogle hjælpeadresser til at efterligne dårligt net og nye udgaver (`/__dev/fail`, `/__dev/delay`, `/__dev/release`, `/__dev/answer`, `/__dev/heal` — se toppen af `scripts/dev-server.mjs`); browser-scenarierne bruger dem. I opdaterings-scenarierne fortæller hvert modul, hvilken udgave det kom fra, så en side, der blander to udgaver, bliver opdaget.

### To regler, der skal holdes i hævd

Sidens Content Security Policy (i `netlify.toml`) tillader kun indhold fra siden selv:

- **Ingen inline-styles og ingen inline-scripts.** `style="…"` i HTML bliver afvist af browseren. Alt, der placeres eller farves fra JavaScript, sættes gennem CSSOM — hjælperen `el()` i `src/ui/dom.js` gør det automatisk for `style` og `vars`.
- **Alt er selvhostet.** Skrifterne (Fredoka og Atkinson Hyperlegible, begge OFL 1.1) ligger i `fonts/`, og three.js ligger i `vendor/three/` (MIT-licens). Et link til et CDN vil blive afvist.

Brugerdata vises altid med DOM-noder og `textContent`, aldrig som HTML.

### Mapper

```
index.html, sw.js, manifest.webmanifest   appens skal
css/            stilark
src/            datamodel, synkronisering og afledte tal
src/ui/         brugerfladen
src/scene/      3D-scenen
vendor/three/   three.js (uændret, minificeret)
fonts/, icons/  skrifter og ikon
netlify/        funktionerne bag /api/state og /api/operations
scripts/        build, syntakstjek, udviklingsserver, skal-liste
dev/            udviklingssider (kommer ikke med i dist/)
test/, e2e/     enhedstest og browser-scenarier
fixtures/       testdata og frosne kopier af den forrige udgave
```

## Historik

`Familiens Læseraket.dc.html` er den oprindelige designprototype, som den første udgave blev bygget efter. Den bruges ikke af appen, men ligger her som reference. Den oprindelige overdragelsesbeskrivelse til prototypen stod tidligere i denne fil og kan findes i git-historikken.
