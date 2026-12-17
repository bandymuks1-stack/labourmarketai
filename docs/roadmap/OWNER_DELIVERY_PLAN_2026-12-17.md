# LabourMarket.ai užbaigimo planas

Būklė: 2026-12-17, `main` `8fcb7bf55d`. Savininko užsakymas 2026-12-17.
Atnaujinamas kas 7 dienas; kitas atnaujinimas 2026-12-24.

- Matrica ir procentai: [`FULL_VISION_TRACEABILITY.md`](FULL_VISION_TRACEABILITY.md)
- Komercinio pasirengimo sąlygos: [`COMMERCIAL_READINESS.md`](COMMERCIAL_READINESS.md)
- Funkcijų būseną keičia tik [`FUNCTION_REGISTER.md`](../program/FUNCTION_REGISTER.md)

## Trys datos

| Kas | Data | Pasitikėjimas | Nuo ko priklauso |
|---|---|---|---|
| Pirmas aiškiai matomas pagerėjimas | **2026-12-22** | vidutinis | registro įrašas ir PR patvirtinimai iki 2026-12-19 |
| COMMERCIAL_READY | **2027-01-12** | vidutinis arba žemas | teisinės sąlygos ir keturi duomenų bazės PR iki 2026-12-29 |
| FULL_VISION_COMPLETE | **2027-09-02** | žemas | 45 ir daugiau punktų laukia savininko sprendimų, paskyrų ar raktų |

Jei savininko veiksmas vėluoja, pirmos dvi datos slenka tiek pat dienų.

### Kodėl ne 2027-01-31

Preliminaraus grafiko pilnos vizijos data nepagrįsta faktais:

- Produkcijoje neįrodytos 86 iš 294 registro funkcijų. Dar 17 vizijos punktų registro eilutės neturi.
- Nuo 2026-11-03 iki 2026-12-06 patikrintų funkcijų padaugėjo nuo 197 iki 208, t. y. apie 2,3 per savaitę.
- Tokiu greičiu 86 funkcijoms reikia apie 37 savaičių. Tai ir yra 2027-09-02.
- 17 papildomų vizijos punktų į šį skaičiavimą neįeina, todėl data gali būti ir vėlesnė.
- Data ankstėja dviem būdais: dirbant greičiau už išmatuotą greitį arba savininkui pripažinus dalį punktų SUPERSEDED.

## Kritinis kelias iki COMMERCIAL_READY

1. Savininkas išsaugo darbų registro tekstą (#3265). Be jo PR negali praeiti privalomos patikros.
2. Sujungiamos paruoštos Living CV, kortelės, įmonės CV ir žemėlapio šakos.
3. Savininkas patvirtina #4064, tada #3980, #4065, #3353 ir jų duomenų bazės pakeitimus.
4. Produkcijoje patikrinamas tiesioginis darbdavio kelias: poreikis, kandidatas, sprendimas, darbo pradžia.
5. Užbaigiami atviri P0 ir P1 punktai, telefonas ir kalbos.
6. Savininkas patvirtina pardavėjo duomenis ir pratęsimo, atšaukimo bei grąžinimo sąlygas.
7. Galutinė produkcijos patikra.

Viešas mokamų planų pardavimas lieka išjungtas, kol neįvykdytas 6 žingsnis.

## Grafikas

| Etapas | Numatyta data | Būsena | Darbų apimtis | Rizika |
|---|---|---|---|---|
| Faktinė būsena, matrica, datos | 2026-12-17–18 | PR_READY | šie trys dokumentai | — |
| Istorijos, prieigų ir valandų klaidos | 2026-12-19–22 | IN_PROGRESS | istorijos, žemėlapio, įmonės CV, išsilavinimo šakos | laukia registro įrašo |
| Premium dizaino sistema ir pirmi paviršiai | 2026-12-23–27 | NOT_STARTED | Living CV, žaidėjo kortelė, „Mano erdvė“ | šventinis laikotarpis |
| Pagrindinių ekranų suvienodinimas, 375 px, kalbos | 2026-12-28–2027-01-05 | NOT_STARTED | darbuotojo ir įmonės ekranai, matricos produkcijos bandymai | vertimų apimtis |
| Komercinės kelionės ir teisiniai vartai | 2027-01-06–12 | NOT_STARTED | tiesioginis darbdavio kelias, mokamos ribos | teisinis sprendimas |
| Pagrįstos likusios spragos | 2027-01-13–20 | NOT_STARTED | prognozė, sąskaitos, brigadų vaidmenys | savininko sprendimai |
| Visa produkcijos patikra | 2027-01-21–27 | NOT_STARTED | sauga, našumas, telefonas, kalbos | — |
| Priėmimas ir tolesnis vizijos grafikas | 2027-01-28–31 | NOT_STARTED | komercinio pasirengimo priėmimas | vizija tuo metu dar nebus pilna |

## Artimiausios 7 dienos

| Diena | Darbas | Ką matys savininkas |
|---|---|---|
| 12-17 | Matrica, įrankių sprendimai, istorijos klaidų taisymas | juodraštiniai PR |
| 12-18 | Šakų testai ir peržiūros, vieno paviršiaus peržiūra „prieš / po“ | ekranai 375, 768 ir 1440 px |
| 12-19 | PR patikros ir vienas bendras patvirtinimo pranešimas | tikslūs PR numeriai ir seka |
| 12-20–21 | Sujungimas po patvirtinimo, produkcijos patikra | — |
| 12-22 | Living CV istorija, kortelė, įmonės CV, žemėlapis | **pirmas pagerėjimas produkcijoje** |
| 12-23 | Dizaino sistemos taikymas „Mano erdvei“ | kitas „prieš / po“ |

## Rizikos

| Rizika | Poveikis | Kaip mažinama |
|---|---|---|
| Savininko patvirtinimai vėluoja | datos slenka diena už dieną | vienas bendras pranešimas, o kiti darbai tęsiami |
| Nėra teisinių sąlygų | COMMERCIAL_READY neįmanomas | tekstai rengiami iš anksto |
| Vizija plečiasi greičiau nei baigiama | pilna data tolsta | naujos funkcijos tik vizijos spragoms |
| Testai kompiuteryje lėti | peržiūros eilėje | pilnos patikros vykdomos GitHub |

## Dizaino kryptis

- Naudojama esama dizaino sistema (`DESIGN.md`, `docs/DESIGN_TOKENS.md`). Antra nekuriama.
- Pradinė tema šviesi: savininko sprendimai 2026-10-28 ir 2026-11-15. Tamsi juodos ir aukso tema lieka pasirinkimas.
- Sporto principai taikomi struktūrai ir progresui. Žaidimų žodžiai naudotojui nerodomi (2026-09-30 sprendimas), bendro žmogaus balo nėra.
- Įrankių sprendimai teikiami atskiru PR.
