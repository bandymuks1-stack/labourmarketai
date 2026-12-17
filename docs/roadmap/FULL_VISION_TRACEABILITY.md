# Pilnos vizijos matrica

Būklė: 2026-12-17, `main` `8fcb7bf55d`. Savininko užsakymas 2026-12-17.

**Tai vaizdas, ne antras registras.** Funkcijos būseną keičia tik
[`FUNCTION_REGISTER.md`](../program/FUNCTION_REGISTER.md), viziją – tik
[`OWNER_TARGET_ARCHITECTURE_V1.md` §1.15](../OWNER_TARGET_ARCHITECTURE_V1.md). Jei kas nors skiriasi, galioja jie.
Saugos punktai čia įvardyti tik kaip „atviri“, be detalių.

## Būsenų atitikimas

| Registre | Čia |
|---|---|
| `LIVE_VERIFIED` | LIVE_VERIFIED |
| `PASS_CI_ONLY`, `NOT_VERIFIED` | DEPLOYED (yra produkcijoje, bet neįrodyta) |
| `BLOCKED` | BLOCKED |
| `FAIL` | IN_PROGRESS |
| `NOT_IMPLEMENTED` | NOT_STARTED |

Išimtis: 3.39 ir 3.43 čia DEPLOYED, nes jų kodas jau `main` šakoje (#3289), o registro eilutės dar neatnaujintos.

## Procentai

| Matas | Kaip skaičiuojama | Rezultatas |
|---|---|---|
| Kodo baigtumas | visos registro funkcijos, išskyrus NOT_STARTED | **268 / 294 = 91,2 %** |
| Patikrinta produkcijoje | tik LIVE_VERIFIED | **208 / 294 = 70,7 %** |
| Komercinis pasirengimas | savininko 12 sąlygų ([`COMMERCIAL_READINESS.md`](COMMERCIAL_READINESS.md)) | **5 / 12 = 41,7 %** |
| Visos vizijos baigtumas | LIVE_VERIFIED iš registro funkcijų ir 17 vizijos punktų be registro eilutės | **208 / 311 = 66,9 %** |

Į vardiklį neįtraukta: 7.4 (papildomas bandymas), dvi dubliuotos eilutės, taip pat P14–P15 moduliai,
kurių statyba dar nepatvirtinta ([registro skyrius „Future modules“](../program/FUNCTION_REGISTER.md)).

## Suvestinė pagal sritį

| Sritis | Iš viso | LIVE_VERIFIED | DEPLOYED | IN_PROGRESS | BLOCKED | NOT_STARTED |
|---|---|---|---|---|---|---|
| 1. Tapatybė ir organizacijos | 15 | 15 | 0 | 0 | 0 | 0 |
| 2. Profilis, darbo žurnalas, Living CV | 37 | 30 | 4 | 0 | 3 | 0 |
| 3. Įmonės darbas ir projektai | 43 | 34 | 4 | 0 | 0 | 5 |
| 4. Poreikiai ir derinimas | 26 | 23 | 1 | 0 | 1 | 1 |
| 5. Pokalbis ir pranešimai | 21 | 15 | 1 | 0 | 3 | 2 |
| 6. Prekyvietė | 22 | 15 | 0 | 0 | 1 | 6 |
| 7. Planai ir mokėjimai | 29 | 6 | 7 | 1 | 7 | 8 |
| 8. Kalbos ir rinkos | 18 | 12 | 0 | 0 | 6 | 0 |
| 9. Administravimas, privatumas, sauga | 24 | 18 | 2 | 1 | 3 | 0 |
| 10. Sąsajos ir dirbtinis intelektas | 26 | 12 | 2 | 1 | 8 | 3 |
| 11. Mokymasis | 10 | 8 | 1 | 0 | 0 | 1 |
| 12. Rinkos žinios | 6 | 6 | 0 | 0 | 0 | 0 |
| 13. Infrastruktūra | 17 | 14 | 2 | 0 | 1 | 0 |
| **Iš viso** | **294** | **208** | **24** | **3** | **33** | **26** |

## Matrica: pradėti veikiančių funkcijų pagerinimai

Šios funkcijos jau LIVE_VERIFIED, bet peržiūros rado trūkumų. Kodas paruoštas šakose, produkcijoje jo dar nėra.

| Sritis / kelionė | Savininko vizija | Dabartinė būsena | Trūkumas | Konkretus darbas | PR / priklausomybė | Atsakingas etapas | Planuojama data | Įrodymas |
|---|---|---|---|---|---|---|---|---|
| 2.26, 2.4 Asmens Living CV istorija | Istoriniai duomenys atsispindi nepriekaištingai | IN_PROGRESS | Dalis datų, darbdavių ir valandų rodoma netiksliai | Užbaigti peržiūrą, sujungti, patikrinti | šaka `fix/cc/living-cv-history-period` | Agentas | 2026-12-22 | testai ir nepriklausoma peržiūra vyksta |
| 2.5 Darbo tęstinumo pasirinkimas | Žmogus pats pasako, ar dar dirba | BLOCKED | Reikia duomenų bazės pakeitimo | Pritaikyti SQL, tada diegti | šakos `fix/cc/cv-history-stated-current-sql`, `feat/cc/cv-period-choice` | Savininkas, tada agentas | 2026-12-27 | izoliuotas duomenų bazės bandymas praėjo |
| 2.4 Žaidėjo kortelės portretas | Viena premium tapatybė | IN_PROGRESS | Portretas ir hierarchija netolygūs | Sujungti ir patikrinti | šaka `fix/cc/player-card-portrait` | Agentas | 2026-12-22 | 2897 testai žali |
| 2.7 Išsilavinimo metai | Tiksli mokymosi istorija | IN_PROGRESS | Metai prarandami arba rodomi netiksliai | Sujungti ir patikrinti | šaka `fix/cc/cv-education-years` | Agentas | 2026-12-22 | testai žali |
| 3.36 Įmonės Living CV | Projektai, komandos, rezultatai | IN_PROGRESS | Projektai nesusieti su istorija | Sujungti ir patikrinti | šaka `feat/cc/company-cv-project-links` | Agentas | 2026-12-22 | testai eilėje |
| 12.1 Pasaulio žemėlapis | Žemėlapis valdo platformos funkcijas | IN_PROGRESS | Iš žemėlapio neatidaromi projektai | Sujungti ir patikrinti | šaka `feat/cc/map-opens-projects` | Agentas | 2026-12-22 | testai eilėje |
| 8.11 Svetainė telefone | 375 px yra privalomas | IN_PROGRESS | Vienas telefono patikros žingsnis dar nepraėjo | Ištaisyti ir pakartoti patikrą | — | Agentas | 2026-12-27 | patikra 47656446779 |

## Matrica: registro funkcijos, kurios dar ne LIVE_VERIFIED (86)

„Po savininko sprendimo“ reiškia, kad darbo negalima datuoti be konkretaus savininko sprendimo, paskyros ar rakto.

| Sritis / kelionė | Savininko vizija | Dabartinė būsena | Trūkumas | Konkretus darbas | PR / priklausomybė | Atsakingas etapas | Planuojama data | Įrodymas |
|---|---|---|---|---|---|---|---|---|
| 2.10 Nuorodos į kitus profilius | Prie profilio pridedi nuorodas į savo darbus kitur. | BLOCKED | Nuorodų lentelė nepritaikyta | Įjungti ir patikrinti, kai sąlyga įvykdyta | #2471 uždarytas | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 2.10 |
| 2.17 Europos profesijų klasifikatorius | Profesijos ir įgūdžiai susiejami su Europos sąrašu. | DEPLOYED | Klasifikatorius neužbaigtas | Produkcijos bandymas su sintetine paskyra | #2463 uždarytas | Agentas | 2027-01-20 | Registro eilutė 2.17 |
| 2.27 Įmonės istorinių įrašų įkėlimas | Įmonė įkelia ankstesnius savo darbuotojų darbo įrašus. | DEPLOYED | Nėra produkcijos bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 2.27 |
| 2.28 Senų įrašų sujungimas | Seni dubliuoti darbo įrašai sujungiami į vieną. | BLOCKED | Nėra dabartinio poreikio | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 2.28 |
| 2.30 Žurnalas balsu | Darbo žurnalą pasakai balsu, o ne rašai. | BLOCKED | Nėra balso atpažinimo serverio | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 2.30 |
| 2.36 Žurnalo šablonai pagal profesiją | Gauni žurnalo formą, pritaikytą tavo profesijai. | DEPLOYED | Neaktyvuotas nė vienas šablonas | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 2.36 |
| 2.37 Įrašo atsisakymas | Žmogus gali atsisakyti apie jį įkelto įrašo. | DEPLOYED | Nėra produkcijos bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 2.37 |
| 3.34 Projekto eigos prognozė | Prognozuojama, kada projektas baigsis. | DEPLOYED | Prognozė neišsaugoma ir neperskaičiuojama | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 3.34 |
| 3.35 Persidengiančių įsipareigojimų įspėjimas | Gauni įspėjimą, kai žmogus paskirtas į du darbus vienu metu. | DEPLOYED | Neužbaigtas visas kelias | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 3.35 |
| 3.37 Team lead | Team lead | NOT_STARTED | Brigados vadovo vaidmens nėra | Sukurti, įdiegti ir patikrinti | šaka iš uždaryto #3295 | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 3.37 |
| 3.38 Roles inside a team | Roles inside a team | NOT_STARTED | Vaidmenų brigadoje nėra | Sukurti, įdiegti ir patikrinti | šaka iš uždaryto #3295 | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 3.38 |
| 3.39 Remove one member from a team | Remove one member from a team | DEPLOYED | Yra kode, registre dar pažymėta nesukurta | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 3.39 |
| 3.40 A person's role on a project | A person's role on a project | NOT_STARTED | Asmens vaidmens projekte nėra | Sukurti, įdiegti ir patikrinti | šaka iš uždaryto #3295 | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 3.40 |
| 3.41 Project-manager view | Project-manager view | NOT_STARTED | Nėra apibrėžto projekto vadovo vaizdo | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 3.41 |
| 3.42 Which company a person or team on a project belongs to | Which company a person or team on a project belongs to | NOT_STARTED | Nematyti, kuriai įmonei priklauso brigada | Sukurti, įdiegti ir patikrinti | #3275 (dalis), šaka iš uždaryto #3295 | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 3.42 |
| 3.43 Team and project structure view | Team and project structure view | DEPLOYED | Yra kode, registre dar pažymėta nesukurta | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 3.43 |
| 4.18 Duomenų atskleidimas darbdaviui | Leidi konkrečiam darbdaviui matyti papildomus savo duomenis. | BLOCKED | Laukia savininko sprendimo | Įjungti ir patikrinti, kai sąlyga įvykdyta | #2471 uždarytas | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 4.18 |
| 4.22 Trys nemokami profilių peržiūrėjimai | Įmonė kelis profilius mato nemokamai, daugiau už papildomą planą. | NOT_STARTED | Ribos ir kaina nepatvirtintos | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 4.22 |
| 4.30 Kandidatas, sprendimas, poreikio uždarymas | Nuo kandidato iki priėmimo sprendimo ir poreikio uždarymo. | DEPLOYED | Neįrodytas tiesioginio darbdavio kelias, nėra agentūros komisinių | Produkcijos bandymas su sintetine paskyra | #4064, #3980, #4065, #3353 | Agentas | 2027-01-12 | Registro eilutė 4.30 |
| 5.5 Žinučių vertimas | Žinutė išverčiama, o originalas lieka matomas. | BLOCKED | Vertimas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 5.5 |
| 5.8 Pranešimai telefone | Gauni pranešimą į telefoną. | BLOCKED | Nėra pranešimų raktų | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 5.8 |
| 5.15 Balsas kaip lygiavertis būdas | Viską gali padaryti ir balsu. | DEPLOYED | Nėra balso bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 5.15 |
| 5.16 Įspėjimai savininkui | Savininkas gauna žinią per Telegram. | BLOCKED | Nėra pranešimų roboto rakto | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 5.16 |
| 5.20 Savos automatizacijos | Pats susikuri automatinius veiksmus. | NOT_STARTED | Nesukurta | Sukurti, įdiegti ir patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Registro eilutė 5.20 |
| 5.21 SMS ir WhatsApp kanalai | Žinutes gauni per SMS ar WhatsApp. | NOT_STARTED | Reikia mokamo kanalo teikėjo | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 5.21 |
| 6.12 Tarptautiniai sandoriai | Įmonės sudaro sandorius tarp šalių. | NOT_STARTED | Neapibrėžta apimtis | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.12 |
| 6.13 Prekių užsakymai | Perki prekes per platformą. | NOT_STARTED | Priklauso nuo mokėjimų už prekes | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.13 |
| 6.14 Logistika | Susitvarkai prekių pristatymą. | NOT_STARTED | Priklauso nuo prekių užsakymų | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.14 |
| 6.21 Viešas verslo puslapis | Verslas turi viešą savo puslapį. | BLOCKED | Laukia duomenų bazės pakeitimo | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.21 |
| 6.22 Būstas | Susirandi nakvynę darbui. | NOT_STARTED | Neapibrėžta apimtis | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.22 |
| 6.23 Paslaugos įvertinimas ir ginčai | Įvertini paslaugą, atšauki užsakymą ar paduodi skundą. | NOT_STARTED | Nėra ginčų ir vertinimo taisyklių | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.23 |
| 6.24 Paslaugų srautas telefone | Naršai paslaugas braukdamas pirštu. | NOT_STARTED | Laukia savininko patvirtinimo | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 6.24 |
| 7.2 Nemokamas planas: vienas atviras poreikis | Nemokamai gali turėti vieną atvirą poreikį. | DEPLOYED | Patikrinta tik izoliuotai | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 7.2 |
| 7.6 Mokėjimų įrašų atkūrimas | Pataisomi nepavykę mokėjimų įrašai. | BLOCKED | Reikia serverio žingsnio | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.6 |
| 7.7 Rankinis bandomojo plano suteikimas | Administratorius suteikia bandomąjį planą. | BLOCKED | Nėra dabartinio poreikio | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.7 |
| 7.8 Kreditų sąskaita | Seki kreditų likutį. | BLOCKED | Kreditų modelis nepatvirtintas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.8 |
| 7.9 Kreditų papildymas ir planų pakopos | Papildai kreditus ir renkiesi planą. | NOT_STARTED | Kainos nepatvirtintos | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.9 |
| 7.11 Atidėti planai | Ateityje bus papildomi planai darbuotojams ir agentūroms. | NOT_STARTED | Kainos nepatvirtintos | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.11 |
| 7.12 Dirbtinio intelekto kaštų skaičiavimas | Skaičiuojama, kiek kainuoja dirbtinio intelekto pagalba. | BLOCKED | Dirbtinis intelektas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.12 |
| 7.13 Užsakymų riba pagal planą | Plane nustatyta, kiek užsakymų gali turėti. | DEPLOYED | Nėra bandymo ties riba | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-12 | Registro eilutė 7.13 |
| 7.14 Skelbimų vertimo teisė | Skelbimo vertimas priklauso nuo plano. | BLOCKED | Vertimas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.14 |
| 7.15 Metinė prenumerata | Įmonė užsisako mokamą planą. | BLOCKED | Viešas pardavimas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | #2685 uždarytas | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.15 |
| 7.18 Mokėjimas keičia teises | Sumokėjus atsiranda teisės, nutrūkus mokėjimui jos dingsta. | DEPLOYED | Neįrodytas teisių atėmimas pasibaigus mokėjimui | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-12 | Registro eilutė 7.18 |
| 7.19 Grąžinimai ir ginčai | Pinigų grąžinimas ar ginčo sprendimas. | BLOCKED | Nėra grąžinimo taisyklių | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.19 |
| 7.20 Sąskaitos platformoje | Sąskaitas matai pačioje platformoje. | NOT_STARTED | Nesukurta | Sukurti, įdiegti ir patikrinti | — | Agentas | 2027-01-20 | Registro eilutė 7.20 |
| 7.21 Atsiskaitymo portalas | Kiekvienas už mokėjimus atsakingas žmogus gali atidaryti portalą. | DEPLOYED | Nėra antro atsakingo asmens bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-12 | Registro eilutė 7.21 |
| 7.22 Mokamų funkcijų teisės ir ribos | Kiekviena mokama funkcija taikoma pagal plano ribas. | DEPLOYED | Ne visos mokamos ribos sukurtos | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 7.22 |
| 7.23 Kreditų pirkimas | Vienkartinis kreditų pirkimas. | NOT_STARTED | Kreditų modelis nepatvirtintas | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.23 |
| 7.24 Kreditai po vieno mokėjimo | Už vieną mokėjimą kreditai suteikiami vieną kartą. | NOT_STARTED | Priklauso nuo 7.23 | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.24 |
| 7.25 Kreditų likutis ir istorija | Matai savo kreditų likutį ir istoriją. | DEPLOYED | Atviras patikros punktas | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 7.25 |
| 7.26 Kreditų išleidimas ir grąžinimas | Išleidžiami ir grąžinami kreditai. | NOT_STARTED | Priklauso nuo 7.23 | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.26 |
| 7.28 Pardavėjas ir sąlygos | Matai, kas parduoda ir kokiomis sąlygomis. | IN_PROGRESS | Nėra patvirtintų sąlygų ir pardavėjo duomenų | Užbaigti pataisą ir patikrinti | — | Agentas | 2027-01-20 | Registro eilutė 7.28 |
| 7.29 PVM skaičiavimas | Mokėjimuose skaičiuojamas PVM. | DEPLOYED | PVM skaičiavimas išjungtas | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 7.29 |
| 7.30 Sąskaitos ir priėmimo aktai iš žurnalo | Iš darbo žurnalo parengiama sąskaita ir priėmimo aktas. | NOT_STARTED | Nėra taisyklių pagal šalis | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.30 |
| 7.31 Planai darbuotojams ir įmonėms | Planai abiem pusėms: nemokamas ir mokami. | NOT_STARTED | Planai ir kainos nepatvirtinti | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 7.31 |
| 8.3 Automatinis vertimas | Tekstas išverčiamas į tavo kalbą. | BLOCKED | Vertimas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.3 |
| 8.5 Devynios pirmosios rinkos | Platforma pritaikoma devynioms šalims. | BLOCKED | Trūksta vertimų penkioms rinkoms | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.5 |
| 8.9 Viešas įmonės profilis | Įmonė turi viešą savo profilį. | BLOCKED | Nėra sutikusios ar bandomosios įmonės | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.9 |
| 8.13 Programėlė telefonui | Atskira programėlė telefone. | BLOCKED | Nėra parduotuvių paskyrų | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.13 |
| 8.14 Nuorodos į programėlę | Nuoroda iš laiško atidaro programėlę. | BLOCKED | Nėra parduotuvių paskyrų | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.14 |
| 8.15 Programėlių parduotuvės | Programėlė pasiekiama programėlių parduotuvėse. | BLOCKED | Nėra parduotuvių paskyrų | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 8.15 |
| 9.9 Veiksmų žurnalas | Svarbūs veiksmai užrašomi. | DEPLOYED | Atviras patikros punktas | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-12 | Registro eilutė 9.9 |
| 9.16 Rekomendavimo sąsaja | Išorinė sistema siunčia rekomendacijas. | BLOCKED | Nėra partnerio rakto | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 9.16 |
| 9.17 Vidinis pasiūlos srautas | Vidinė sistema gauna pasiūlos duomenis. | DEPLOYED | Srautas nuskaitomas rečiau nei numatyta | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 9.17 |
| 9.19 Importo bandymų erdvė | Administratorius išbando importą. | BLOCKED | Išjungta | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 9.19 |
| 9.20 Stebėjimų tikrintuvas | Administratorius tikrina stebėjimus. | BLOCKED | Išjungta | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 9.20 |
| 9.25 Saugumo perspėjimai | Stebimi saugumo perspėjimai apie kodą. | IN_PROGRESS | Atviras patikros punktas | Užbaigti pataisą ir patikrinti | — | Agentas | 2027-01-12 | Registro eilutė 9.25 |
| 10.4 Dirbtinio intelekto leidimų sritys | Nustatai, ką programa gali daryti. | NOT_STARTED | Leidimų sritys nepatvirtintos | Sukurti, įdiegti ir patikrinti | #2923 uždarytas | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.4 |
| 10.5 Sąrašai dirbtinio intelekto parduotuvėse | Platforma rodoma dirbtinio intelekto programų sąrašuose. | BLOCKED | Reikia savininko paskyrų | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.5 |
| 10.6 Dirbtinio intelekto pagalba | Platforma naudoja dirbtinį intelektą pagalbai. | DEPLOYED | Nėra produkcijos bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 10.6 |
| 10.7 Pokalbio ketinimų atpažinimas | Pokalbyje atpažįstama, ko nori. | DEPLOYED | Nėra produkcijos bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 10.7 |
| 10.8 CV sutvarkymas dirbtiniu intelektu | Iš CV dirbtinis intelektas išrenka faktus. | BLOCKED | Laukia savininko sprendimo | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.8 |
| 10.9 Žurnalo siūlymai | Žurnalo įrašui siūlomi patobulinimai. | BLOCKED | Laukia savininko sprendimo | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.9 |
| 10.10 Paaiškinimai | Gauni paaiškinimą, kodėl taip pasiūlyta. | BLOCKED | Laukia savininko sprendimo | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.10 |
| 10.15 Pagalbininkų vykdymas | Pagalbininkai atlieka darbus patys. | NOT_STARTED | Principai nepatvirtinti | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.15 |
| 10.16 Pagalbininkai kaip dalyviai | Pagalbininkas yra pokalbio dalyvis. | NOT_STARTED | Principai nepatvirtinti | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.16 |
| 10.20 Senų skelbimų šalinimas | Pasenę skelbimai pašalinami. | IN_PROGRESS | Atviras patikros punktas | Užbaigti pataisą ir patikrinti | — | Agentas | 2027-01-12 | Registro eilutė 10.20 |
| 10.21 Statistikos importas | Importuojama oficiali statistika. | BLOCKED | Importas neleistas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.21 |
| 10.22 Partnerio organizacijos sąsaja | Duomenys keičiasi su partnerio organizacija. | BLOCKED | Laukia savininko | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.22 |
| 10.24 Savo serverio vertimas | Vertimas veikia mūsų serveryje. | BLOCKED | Nėra serverio | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.24 |
| 10.26 Programų konkursas | Dalyvavimas dirbtinio intelekto programų konkurse. | BLOCKED | Nėra rakto | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 10.26 |
| 11.9 Mokymosi peržiūra žmogaus akimis | Žmogus peržiūri mokymosi rekomendacijas. | DEPLOYED | Nėra produkcijos bandymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 11.9 |
| 11.10 Ankstesnio mokymosi pripažinimas | Pripažįstamas anksčiau įgytas mokymasis. | NOT_STARTED | Reikia duomenų bazės pakeitimo | Sukurti, įdiegti ir patikrinti | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 11.10 |
| 13.4 Duomenų bazės talpa | Pasirūpinama, kad duomenys tilptų. | DEPLOYED | Nėra apkrovos įrodymo | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-20 | Registro eilutė 13.4 |
| 13.9 Ryšys su kodo saugykla | Duomenų bazė susieta su kodo saugykla. | BLOCKED | Laukia savininko | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Registro eilutė 13.9 |
| 13.13 Funkcijų prieinamumo sąrašas | Aišku, kurios funkcijos jau paruoštos. | DEPLOYED | Niekur nerodoma | Produkcijos bandymas su sintetine paskyra | — | Agentas | 2027-01-05 | Registro eilutė 13.13 |

## Matrica: vizijos punktai, kurių nėra registre (17)

| Sritis / kelionė | Savininko vizija | Dabartinė būsena | Trūkumas | Konkretus darbas | PR / priklausomybė | Atsakingas etapas | Planuojama data | Įrodymas |
|---|---|---|---|---|---|---|---|---|
| III. Dviejų prisijungimų susiejimas | Vienas žmogus – viena tapatybė | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius III |
| III. Visa gyvenimo istorija, ne tik darbas | Istorija neapribota profesija | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius III |
| IV. Aukščiausi įrodymų lygiai (4–5) | Įrodymai turi kilmę ir lygį | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius IV |
| VI. Žmonių avatarai žemėlapyje | Gyvas pasaulis | NOT_STARTED | Nesukurta; reikia sutikimo taisyklės | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius VI |
| VI. Laiko sluoksnis žemėlapyje | Praeitis, dabartis, planas | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius VI |
| X. „Kas būtų, jei“ perkėlimas tarp projektų | Komandų ir pajėgumų simuliacija | IN_PROGRESS | Veikia vienam žmogui, ne komandai | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius X |
| XI. Partnerystė ir investicija kaip galimybės rūšis | Universali galimybių rinka | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XI |
| XII. Viešas mokymo programų katalogas | Mokymasis kaip vystymasis | NOT_STARTED | Yra tik projektas | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XII |
| XII. Ateities įgūdžiai | Mokymasis pagal ateities poreikį | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XII |
| XII. Nepilnamečių kelias | Ugdymas nuo jaunystės | NOT_STARTED | Reikia teisinio pagrindo | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XII |
| XIII. Investicijų grandinė | Investicija virsta realiu darbu | NOT_STARTED | Nepradėta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XIII |
| XIV. Leidimų, konkursų ir investicijų signalai | Ateities poreikio matymas | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XIV |
| XV. Ateities darbo rinkos tyrimų centras | Tyrimai ir prognozės | NOT_STARTED | Nepradėta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XV |
| XVI. EURES ryšys | Tarptautinė ekosistema | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XVI |
| XVI. Ukrainiečių ir švedų sąsaja | Daugiakalbė platforma | IN_PROGRESS | Dalinė | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XVI |
| XVII. Asmeniniai priedai (DI, CV kalbos) | Nebrangūs priedai žmogui | BLOCKED | Kode yra, pardavimas išjungtas | Įjungti ir patikrinti, kai sąlyga įvykdyta | — | Savininkas, tada agentas | po savininko sprendimo | Vizijos §1.15, skyrius XVII |
| XVIII. Projektų aikštė | Vizuali projekto erdvė | NOT_STARTED | Nesukurta | Apibrėžti apimtį, sukurti, patikrinti | — | Agentas | iki 2027-09-02 (prognozė) | Vizijos §1.15, skyrius XVIII |

## LIVE_VERIFIED funkcijos pagal sritį

Kiekvienos įrodymas (patikros numeris ir data) yra jos registro eilutėje.

**1. Tapatybė ir organizacijos** (15): 1.1 Registracija ir prisijungimas; 1.2 Prisijungimas per Google; 1.3 Slaptažodžio atkūrimas; 1.4 Pirmieji žingsniai po registracijos; 1.5 Keli vaidmenys vienoje paskyroje; 1.6 Įmonės paskyros sukūrimas; 1.7 Įmonės patikra; 1.8 Viena organizacija, keli veiklos tipai; 1.9 Nariai, kvietimai ir vaidmenys; 1.10 Darbo erdvės perjungimas; 1.11 Įmonių duomenų atskyrimas; 1.12 Kvietimai ir rekomendavimas; 1.13 Sistemos laiškai; 1.14 Pranešimas apie peržiūrą; 1.15 Įmonės praeitis ir jos perėmimas.

**2. Profilis, darbo žurnalas, Living CV** (30): 2.1 Profesinis profilis; 2.2 Darbo kortelė; 2.3 CV įkėlimas ir patvirtinimas; 2.4 Gyvasis CV; 2.5 Darbo patirtis; 2.6 Praktika ir savanorystė; 2.7 Išsilavinimas; 2.8 Pasiekimai ir pažymėjimai; 2.9 Kalbos; 2.11 Reikalavimų sąrašas; 2.12 Įgūdžių ir profesijų sąrašas; 2.13 Įgūdžių atpažinimas iš darbo žurnalo; 2.14 Įrodymų lygiai; 2.15 Savo įgūdžių pareiškimas; 2.16 Bendrieji gebėjimai; 2.18 Dokumentai ir jų galiojimas; 2.19 Darbo žurnalas; 2.20 Vadovo patvirtinimas; 2.21 Darbo patvirtinimo būsenos; 2.22 Nuotraukos ir darbo įrodymai; 2.23 Valandos ir suvestinės; 2.24 Patirties įrašai ir ginčai; 2.25 Darbas skaičiais; 2.26 Viena nuosekli profesinė istorija; 2.29 Galimi, dar neįrodyti gebėjimai; 2.31 Žurnalo įrašų apsauga nuo keitimo; 2.32 Kitos pusės atsiliepimas; 2.33 Darbų galerija; 2.34 Žurnalo ir valandų atsisiuntimas; 2.35 Sutikimas būti randamam.

**3. Įmonės darbas ir projektai** (34): 3.1 Įmonės pradžia; 3.2 Projektai; 3.3 Objektai ir vietos; 3.4 Projekto etapai; 3.5 Užduotys; 3.6 Darbuotojo skyrimas projektui; 3.7 Brigados; 3.8 Brigados skyrimas projektui; 3.9 Projekto pasirengimas; 3.10 Defektai ir taisymai; 3.11 Perdavimo dokumentas; 3.12 Projekto išlaidos ir pajamos; 3.13 Projekto operacijų lenta; 3.14 Darbų planavimas ir kalendorius; 3.15 Nebuvimai ir atostogos; 3.16 Žmonių trūkumo laiko juosta; 3.17 Žmonių rezervavimas; 3.18 Užimtumas; 3.19 Planas ir faktas; 3.20 Pamainos ir grafikai; 3.21 Darbuotojų sąrašas; 3.22 Žmonių įkėlimas; 3.23 Priėmimas ir išleidimas iš darbo; 3.24 Patvirtinimai ir procesai; 3.25 Vadovo sprendimai; 3.26 Nurodymai; 3.27 Įmonės istorija ir duomenų kokybė; 3.28 Atsakymai vadovui pokalbyje; 3.29 Įmonės dokumentų sąrašas; 3.30 Įmonės nustatymai ir pagalbos prašymas; 3.31 Ataskaitos ir atsisiuntimas; 3.32 Įrankiai ir turtas; 3.33 Valandų puslapis; 3.36 Įmonės gyvasis CV.

**4. Poreikiai ir derinimas** (23): 4.1 Poreikio įvedimas; 4.2 Poreikis ir pasiūla atskirai; 4.3 Galimybių lenta darbuotojui; 4.4 Viešoji darbo skelbimų lenta; 4.5 Žmonių ir darbų suderinimas; 4.6 Komandos paieška ir pasiūlymas; 4.7 Derybos tarp įmonių; 4.8 Anoniminis poreikio pateikimas; 4.9 Išsaugotos paieškos ir pranešimai; 4.10 Pasiūlos paieška įmonėms; 4.11 Kandidatų paieška; 4.12 Trumpasis sąrašas ir pastabos; 4.13 Automatinis kandidatų parinkimas; 4.14 Kandidatų juodraščiai; 4.15 Agentūros ir kliento ryšys; 4.16 Susisiekimas su susidomėjusiu žmogumi; 4.19 Prašymai atskleisti kontaktus; 4.20 Asmens apsauga paieškoje; 4.21 Asmens vardo slėpimas; 4.25 Derinimo valdymo skydas; 4.26 Viešas tinkamumo peržiūrėjimas; 4.28 Pasiūlos pareiškimas; 4.29 Susidomėjimas virsta laisva vieta.

**5. Pokalbis ir pranešimai** (15): 5.1 Pokalbio pradžia; 5.2 Pokalbio istorija; 5.3 Vienkartiniai patvirtinimai; 5.4 Žinutės ir gijos; 5.6 Pranešimai programoje; 5.7 Pranešimai el. paštu; 5.9 Savaitės apžvalga; 5.10 Veiklos centras; 5.11 Darbuotojo kalendorius; 5.12 Prieinamumas; 5.13 Užsakymas, sutikimas, darbas; 5.14 Greitoji paieška ir balsas; 5.17 Pagalbos pokalbiai; 5.18 Paieška skyriuje; 5.19 Gautų ataskaitų peržiūra.

**6. Prekyvietė** (15): 6.1 Paslaugos ir užklausų ratas; 6.2 Skelbimai: prekės, nuoma, ieškau; 6.3 Bendra paieška; 6.4 Pirkėjo erdvė; 6.6 Pasiūlymai ir sutartys; 6.7 Pirkimai; 6.8 Komandiruotės; 6.9 Finansų įrašai; 6.10 Projekto kainos skaičiuoklė; 6.11 Pasirengimas darbui užsienyje; 6.16 Perdavimas partnerio organizacijai; 6.17 Pardavimų eiga; 6.18 Laukiančiųjų sąrašas; 6.19 Komandos užklausos; 6.20 Vertės kanalai.

**7. Planai ir mokėjimai** (6): 7.1 Planai ir kainų puslapis; 7.3 Planų teisių nustatymas; 7.5 Mokėjimas už planą; 7.16 Mokėjimo pranešimo patikra; 7.17 Dvigubo apmokestinimo apsauga; 7.27 Nemokamas VIP patvirtintoms įmonėms.

**8. Kalbos ir rinkos** (12): 8.1 Svetainės kalbos; 8.2 Darbas suprantamas keliomis kalbomis; 8.4 Šalių darbo rinkos puslapiai; 8.6 Šalių reikalavimų lentelė; 8.7 Viešas atsakymų puslapis; 8.8 Paieškos sistemų paruošimas; 8.10 Pristatymo svetainė; 8.11 Svetainė telefone; 8.12 Įdiegimas telefone; 8.16 Pastabos apie vertimą; 8.17 Programėlė Android telefonui; 8.18 Programėlė iPhone.

**9. Administravimas, privatumas, sauga** (18): 9.1 Administratoriaus skydas; 9.2 Bandymai, rodikliai, lyga; 9.3 Naudotojo peržiūra; 9.4 Privatumo prašymai; 9.5 Duomenų atsisiuntimas; 9.6 Duomenų ištrynimas; 9.7 Darbuotojo duomenų skyrimas; 9.8 Duomenų prieigos taisyklės; 9.10 Užklausų ribojimas; 9.11 Užklausų kilmės patikra; 9.12 Teisiniai puslapiai; 9.13 Asmens vietos apsauga; 9.14 Naudojimo statistika; 9.15 Paieškos būdai; 9.18 Viešos duomenų sąsajos; 9.22 Aplinkos nustatymų patikra; 9.23 Duomenų bazės funkcijų kontrolė; 9.24 Saugumo incidentų tvarkymas.

**10. Sąsajos ir dirbtinis intelektas** (12): 10.1 Atvira sąsaja dirbtinio intelekto programoms; 10.2 Dirbtinio intelekto scenarijai; 10.3 Prisijungimas dirbtinio intelekto programoms; 10.11 Pagalbininkai be iškvietimo; 10.13 Pagalbininko puslapis; 10.14 Pagalbininkų valdymas; 10.17 Išorinių veiksmų kvitai; 10.18 Skelbimai iš Švedijos; 10.19 Skelbimai iš Norvegijos; 10.23 Agentūros pasiūlos srautas; 10.25 Debesų dirbtinis intelektas; 10.27 Žemėlapiai.

**11. Mokymasis** (8): 11.1 Mokymo įstaiga ir besimokantysis; 11.2 Programos ir srautai; 11.3 Mokymosi kompasas; 11.4 Praktikos vietos; 11.5 Besimokančiųjų rezultatai; 11.6 Mokymo įstaigos ataskaitos; 11.7 Praktika virsta gebėjimu; 11.8 Mokymų ir pažymėjimų sąrašas.

**12. Rinkos žinios** (6): 12.1 Rinkos žemėlapis; 12.2 Darbo rinkos žinios; 12.3 Žinių skydas; 12.4 Poreikio atpažinimas; 12.5 Viešieji rinkos faktai; 12.6 Administratoriaus rinkos puslapis.

**13. Infrastruktūra** (14): 13.1 Svetainės talpinimas ir atnaujinimas; 13.2 Veikimo stebėjimas; 13.3 Paruoštas patikrinimo paketas; 13.5 Atsarginės kopijos; 13.6 Reguliarūs foniniai darbai; 13.7 Duomenų bazės pakeitimų patikra; 13.8 Pakeitimų žurnalo suderinimas; 13.10 Kokybės vartai; 13.11 Automatinė naudotojo kelio patikra; 13.12 Produkto taisyklių patikra; 13.14 Išimčių valdymas; 13.15 Senų naršyklių palaikymas; 13.16 Naršyklės klaidų pranešimai; 13.17 Aplinkos suderinimas po perkėlimo.

