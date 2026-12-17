# Mokamų paslaugų sąlygos — JUODRAŠTIS v3

> **JUODRAŠTIS BUHALTERIO IR TEISININKO PERŽIŪRAI. NEPUBLIKUOTI.**
> Svetainėje nerodomas, į `messages/*.json` neįtrauktas, jokio kodo nekeičia
> ir jokio mokėjimo neįjungia. Tiesioginiai (LIVE) mokėjimai įjungiami tik
> atskiru savininko leidimu.
> v1 — 2026-10-27 (QA matrica 7.28, 7.19). v2 — 2026-11-03. v3 — 2026-11-29:
> planų struktūra pagal sprendimo įrašą
> `docs/commercial/paid-tiers-proposal-2026-11-23.md` (#3752) ir savininko
> sprendimus 2026-11-29. v3.1 — 2026-12-09 (OI-193): pataisyta pagal veikiantį
> produktą — pašalintas piloto leidimas (3.6), plano didinimo proporcinga suma
> įtraukiama į kitą sąskaitą (5.4), nurodytos planų ribos, saugykla ir pagalba
> (2.2, 3.1–3.3), pašalintas BUSINESS pažadas dėl DI veiksmų ir integracijų
> (3.2); skaičiai pagal `lib/commercial/plan-catalogue.ts`.
>
> - PVM skaičiavimą turi patikrinti buhalteris, galutinį teisinį tekstą —
>   teisininkas.
> - Kiekvienas dar atviras sprendimas pažymėtas **[SPRENDIMAS: …]**.
> - Teisės aktų nuorodos yra orientacinės; straipsnius turi patikrinti
>   teisininkas.
> - Kainos šiame tekste nekeičia jokios kainos produkte. Kaina produkte
>   keičiama tik atskiru patvirtintu pakeitimu (`plans.price_eur_monthly`).
> - Vertimas į anglų kalbą: `paid-services-terms-draft-v1.en.md`.
>   Ko reikia produkte prieš viešą pardavimą:
>   `paid-services-checkout-implementation-checklist.md`.

## Atviri sprendimai

1. **PVM taikymas** (buhalteriui). Pardavėjas turi PVM kodą. Reikia
   patvirtinti: Lietuvos pirkėjui taikomas Lietuvos PVM; kitos ES valstybės
   PVM mokėtojui, nurodžiusiam galiojantį PVM kodą, taikomas atvirkštinis
   apmokestinimas; ne ES pirkėjui taikomos atitinkamos taisyklės. Taip pat
   reikia patvirtinti Stripe Tax nustatymus ir i.SAF ataskaitas (4.1, 4.4).
2. **Piloto leidimas** — uždaryta. Kaip pasiūlymas panaikintas ir
   neparduodamas (3.6).
3. Kiti atviri sprendimai — dokumento pabaigoje esančioje lentelėje.

**Išspręsta 2026-11-29** (žymės pašalintos):

- **Pirkėjai** — tik verslo klientai (B2B). Vartotojams paslaugos
  neparduodamos. Paliktas tik teisės aktų privalomas vartotojų tekstas
  (8 skyrius).
- **Proporcingas grąžinimas nutraukus** — negrąžinama. Mokamos funkcijos
  veikia iki apmokėto laikotarpio pabaigos. Proporcingai grąžinama tik tada,
  kai to reikalauja įstatymas arba mokėjimas atliktas per klaidą (7.2, 9.1).
- **Bandomasis laikotarpis** — viešai nesiūlomas. Nemokamas naudojimasis jau
  galimas be plano pirkimo.
- **Sąskaitos** — išrašo Stripe; jos suderinamos su Pardavėjo apskaita (4.4).
- **Kainos** — FREE 0 EUR / START 95 EUR / BUSINESS 495 EUR / PREMIUM
  995 EUR / ENTERPRISE pagal sutartį (be PVM, per mėnesį).

Šios sąlygos papildo platformos Naudojimo sąlygas ir taikomos tik mokamoms
paslaugoms. Kas yra pardavėjas ir kokia teisė taikoma, nustatyta Naudojimo
sąlygose ir čia nekeičiama.

## 1. Pardavėjas

1.1. Mokamas paslaugas parduoda ir mokėjimus gauna UAB „Nonstop Group“,
įmonės kodas 302676973, PVM kodas LT100010790613, registruota buveinė
Mūšos g. 2C, Aukštikalnių k., LT-39103 Pasvalio r. sav., Lietuva (toliau —
**Pardavėjas**).

1.2. Kontaktai mokėjimų ir pretenzijų klausimais: info@labourmarket.ai.
**[SPRENDIMAS: ar naudoti šį adresą, ar atskirą, pvz., billing@ / pretenzijos@; ar nurodyti telefoną]**

1.3. Mokėjimus apdoroja Stripe. Platforma kortelės duomenų nesaugo.

## 2. Kas nemokama

2.1. Registracija ir naudojimasis platforma nemokami darbuotojams ir kitiems
asmenims. Darbo žurnalas, Gyvas CV, įgūdžiai, dokumentai, darbų lenta,
užsakymai ir darbo kortelė lieka nemokami.

2.2. **FREE — 0 EUR.** Organizacija nemokamai sukuria savo erdvę, ieško
darbuotojų, juos susisiekia, kuria projektus ir patvirtina darbą. Vienu metu
organizacija gali turėti **1 atvirą darbo poreikį**. Planas FREE neturi
plano ribos naudotojams, valdomiems žmonėms ir projektams; failų saugyklai
taikoma Pardavėjo nustatyta sąžiningo naudojimo riba. Pagalba — produkto
pagalbos puslapiai.
**[SPRENDIMAS: jei bus patvirtintas RED #2474 — įrašyti „3 unikalių darbuotojų profilių atidarymai organizacijai, pakartotiniai atidarymai nemokami“]**

2.3. Nemokamos funkcijos neišjungiamos dėl to, kad mokama paslauga
nenupirkta, pasibaigė ar buvo sustabdyta.

## 3. Mokami planai

Visos kainos nurodytos **per mėnesį, be PVM**.

3.1. **START — 95 EUR per mėnesį be PVM (parduodamas dabar).** Apima viską,
kas nurodyta 2.2 punkte, darbo mastu: atvirų darbo poreikių skaičius
fiksuotai neribojamas, projektų valdymas, pasirengimas, ataskaitos, CSV
eksportas, darbo žurnalo peržiūra. Ribos: iki **5 naudotojų**, **50 valdomų
žmonių** ir **10 atvirų projektų**; **5 GB** failų saugyklos. Pagalba el.
paštu — iki **30 minučių per mėnesį**. Taikomos techninės ribos, kurios saugo
nuo piktnaudžiavimo (pvz., dirbtinio intelekto veiksmų skaičius per dieną
organizacijai). Tekstuose sakoma „be fiksuotos ribos“, niekada
„neribota“.
**[SPRENDIMAS: ar esamos užklausų ribos ir DI dienos riba laikomos sąžiningo naudojimo riba (FIN-1 c), ar reikia skaičiumi įvardyti sąžiningo naudojimo ribą]**

3.2. **BUSINESS — 495 EUR per mėnesį be PVM.** Siūlomas tik tada, kai
funkcija veikia. Augančioms įmonėms ir agentūroms: viskas, kas yra START,
su iki **25 naudotojų**, **500 valdomų žmonių** ir **100 atvirų projektų**;
**50 GB** failų saugyklos; agentūros įrankiai (klientų organizacijų
kvietimas ir darbuotojų siūlymas joms). Pagalba — iki **2,5 valandos per
mėnesį**, įskaitant pradinį įvedimą.

3.3. **PREMIUM — 995 EUR per mėnesį be PVM.** Siūlomas tik tada, kai
funkcija veikia. Didelėms įmonėms ir agentūroms, kurios platformą naudoja
kasdien: viskas, kas yra BUSINESS, su iki **100 naudotojų**, **2 000
valdomų žmonių** ir **1 000 atvirų projektų**; **150 GB** failų saugyklos.
Pagalba — iki **3 valandų per mėnesį**, su prioritetu ir paskirtu
kontaktiniu asmeniu. Prioritetas reiškia aptarnavimo eilę, o ne atsakymo
terminą.

3.4. **ENTERPRISE — pagal sutartį.** Siūlomas tik tada, kai funkcija veikia.
Apimtis, leidimai, pagalbos lygis ir kaina nustatomi atskiroje sutartyje.

2.2 ir 3.1–3.3 punktuose „naudotojai“ — aktyvūs nariai ir laukiantys
kvietimai, „atviri projektai“ — neužbaigti projektai, 1 GB —
1 000 000 000 baitų. Pasiekus ribą atsisakoma tik naujo papildymo, kuris ją
viršytų; tai, kas jau yra, neištrinama.

3.5. Planas ar jo funkcija parduodami tik tada, kai funkcija iš tikrųjų
veikia (#3752 §4 pardavimo sąlyga). Konkretūs kiekvieno plano leidimai
nurodomi plano kortelėje prieš apmokėjimą. Funkcija, kuri dar neveikia,
kortelėje pažymima „netrukus“ arba nerodoma ir už ją nemokama.

3.6. **Piloto leidimas** — nesiūlomas. Vienkartinis piloto leidimas
panaikintas ir jo įsigyti negalima; mokamas naudojimasis galimas tik
prenumerata (5 skyrius).

## 4. Kainos, PVM ir sąskaitos

4.1. Kainos nurodomos **be PVM**. PVM apskaičiuojamas ir pridedamas mokant
pagal pirkėjo šalį ir statusą: Lietuvos pirkėjui — Lietuvos PVM tarifu;
kitos ES valstybės narės PVM mokėtojui, nurodžiusiam galiojantį PVM kodą, —
taikomas atvirkštinis apmokestinimas; kitais atvejais — pagal taikomas
taisykles. PVM apskaičiuoja Stripe Tax.
**[SPRENDIMAS: buhalteriui — Pardavėjas turi PVM kodą; patvirtinti PVM taikymą (LT PVM, ES atvirkštinis apmokestinimas, ne ES), Stripe Tax nustatymus ir i.SAF; susiję su RED #2685 ir #2701]**

4.2. Apmokant renkami pirkėjo įmonės pavadinimas, adresas ir įmonės PVM ar
mokesčių mokėtojo kodas (jei jį turi).

4.3. Prieš apmokėjimą visada parodoma: plano pavadinimas, kaina, kad kaina
nurodyta be PVM, pridedamo PVM suma, atsiskaitymo laikotarpis, kad mokėjimas
atsinaujina, ir pirmojo mokėjimo data.

4.4. Sąskaitas faktūras už kiekvieną mokėjimą **išrašo Stripe**. Jos
pateikiamos elektroniniu būdu (el. paštu ir paskyros atsiskaitymo skiltyje)
ir suderinamos su Pardavėjo buhalterine apskaita.

## 5. Atsiskaitymo laikotarpis ir automatinis atnaujinimas

5.1. Prenumerata mokama **iš anksto už kiekvieną mėnesį**. Laikotarpis
prasideda apmokėjimo dieną. Bandomasis laikotarpis nesuteikiamas.

5.2. Prenumerata **atsinaujina automatiškai** kiekvieno laikotarpio
pabaigoje ir tuo pačiu mokėjimo būdu nuskaičiuojama to paties plano kaina,
kol prenumerata nenutraukta (7 skyrius).
**[SPRENDIMAS: ar siūlyti metinį mokėjimą (šiuo metu atidėtas)]**

5.3. **Nepavykęs mokėjimas.** Jei mokėjimas nepavyksta, Stripe bandys jį
nuskaičiuoti pakartotinai, o Pardavėjas informuos el. paštu. Jei mokėjimas
nepavyksta per **[N] dienų**
**[VIETOS ŽYMĖ — UŽPILDO SAVININKAS: N — Stripe paskyroje nustatyto
pakartotinių bandymų grafiko dienų skaičius; jie turi sutapti]**, mokamos
funkcijos sustabdomos ir organizacija grįžta į planą FREE (10 skyrius).

5.4. **Plano keitimas.** Perėjimas į brangesnį planą įsigalioja iš karto.
Skirtumas už likusią einamojo laikotarpio dalį apskaičiuojamas proporcingai,
bet nenuskaičiuojamas iš karto: jis įtraukiamas į **kitą sąskaitą**.
Pereinant į pigesnį planą, pakeitimas įsigalioja nuo kito laikotarpio.
**[SPRENDIMAS: palikti taip, kaip produktas veikia dabar, ar keisti kodą; skirtumo nuskaičiavimui iš karto reikėtų kodo pakeitimo]**

## 6. Kas yra pirkėjas

6.1. Mokami planai parduodami **tik verslo klientams** — juridiniams
asmenims ir fiziniams asmenims, perkantiems savo verslo, prekybos, amato ar
profesijos tikslais. Vartotojams mokami planai neparduodami. Perkant asmuo
patvirtina, kad perka organizacijos vardu ir turi teisę ją įpareigoti.

6.2. Jei pirkėjas vis dėlto pagal privalomas teisės normas laikomas
vartotoju, taikomas 8 skyrius.

## 7. Kaip nutraukti prenumeratą ir kada tai įsigalioja

7.1. Prenumeratą galima nutraukti **bet kada** paskyros atsiskaitymo
skiltyje („Valdyti prenumeratą“, Stripe klientų portalas) arba parašius
1.2 punkte nurodytu adresu. Nutraukimui nereikia nurodyti priežasties.

7.2. Mokamos funkcijos lieka aktyvios iki apmokėto laikotarpio pabaigos.
Proporcingas grąžinimas netaikomas, išskyrus atvejus, kai to reikalauja
įstatymas arba mokėjimas atliktas per klaidą. Po laikotarpio pabaigos nieko
nenuskaičiuojama.

7.3. Nutraukimas patvirtinamas el. paštu ir rodomas atsiskaitymo skiltyje
su data, kada mokamos funkcijos baigsis.

7.4. Kas lieka po nutraukimo: organizacijos duomenys, projektai, darbo
įrašai ir patvirtinimai **neištrinami**. Jau paskelbti darbo poreikiai
automatiškai neuždaromi, tačiau naujo poreikio sukurti ar uždaryto
atnaujinti negalima, kol atvirų poreikių daugiau nei leidžia planas FREE.

7.5. Pardavėjas gali nutraukti mokamą paslaugą, jei pirkėjas iš esmės
pažeidžia sąlygas (pvz., piktnaudžiavimas, neteisėtas naudojimas), apie tai
pranešęs el. paštu ir nurodęs priežastį. Už neišnaudotą apmokėtą laikotarpį
taikomas 7.2 punktas.

## 8. Vartotojai (tik privalomas minimumas)

> Paslaugos vartotojams neparduodamos (6.1). Šis skyrius paliktas tik todėl,
> kad jo reikalauja privalomos teisės normos: vartotojo teisių sutartimi
> apriboti negalima.

8.1. Jei pirkėjas pagal privalomas teisės normas laikomas vartotoju, jis
išsaugo visas vartotojo teises, net jei šiose sąlygose nurodyta kitaip,
įskaitant teisę per **14 dienų** atsisakyti nuotoliniu būdu sudarytos
sutarties (Direktyva 2011/83/ES 9 str., 14 str. 3 d.), teisę gauti atsakymą
į pretenziją per **14 dienų** ir kreiptis į Valstybinę vartotojų teisių
apsaugos tarnybą (VVTAT, www.vvtat.lt).
**[SPRENDIMAS: teisininkui — patvirtinti, kad B2B pardavimui pakanka šio privalomo minimumo; tikslūs CK straipsniai ir VVTAT duomenys publikavimo dieną]**

## 9. Grąžinimai

9.1. Mokėjimai negrąžinami, o nutraukimas veikia pagal 7 skyrių.
Proporcingai grąžinama tik tada, kai to reikalauja įstatymas arba mokėjimas
atliktas per klaidą.

9.2. Klaidingai, dvigubai ar po nutraukimo nuskaičiuota suma **grąžinama
visada**, ta pačia mokėjimo priemone.

9.3. Grąžinimas atliekamas per **14 dienų** nuo sprendimo grąžinti; lėšų
įskaitymo laikas priklauso nuo banko ar kortelės išdavėjo.

## 10. Mokėjimo ginčai (chargeback) ir sustabdymas

10.1. Prieš inicijuojant mokėjimo ginčą banke prašome susisiekti 1.2
punkte nurodytu adresu — dauguma klausimų išsprendžiami greičiau.

10.2. Inicijavus mokėjimo ginčą, Pardavėjas atsako per Stripe ir pateikia
turimus mokėjimo bei naudojimo įrodymus. Iki ginčo išsprendimo **mokamos
funkcijos gali būti sustabdytos**.

10.3. Sustabdymas niekada neištrina duomenų ir neišjungia nemokamų
funkcijų. Išsprendus ginčą pirkėjo naudai, mokamos funkcijos atkuriamos.

10.4. Mokamos funkcijos taip pat gali būti sustabdytos nepavykus
mokėjimui (5.3) ar esant pagrįstam įtarimui dėl sukčiavimo; apie
sustabdymą ir jo priežastį pranešama el. paštu.

## 11. Pretenzijos

11.1. Pretenzijas galima pateikti raštu 1.2 punkte nurodytu adresu.
Nurodykite organizacijos pavadinimą, paskyros el. paštą, kas įvyko ir ko
prašote.

11.2. Gavimas patvirtinamas per **[SPRENDIMAS: 2 darbo dienas]**.
Pretenzija išnagrinėjama ir atsakymas pateikiamas per
**[SPRENDIMAS: 14 / 30 dienų]**.

## 12. Atsakomybė

12.1. Platforma padeda rasti, pristatyti ir koordinuoti darbo rinkos
galimybes. Ji **negarantuoja**, kad bus surasti darbuotojai ar darbas,
kad bus sudaryta sutartis ar pasiektas konkretus verslo rezultatas.

12.2. Pardavėjas atsako už tinkamą mokamų paslaugų teikimą. Pardavėjo bendra
atsakomybė pagal mokamą paslaugą ribojama suma, kurią organizacija sumokėjo
už tą paslaugą per **12 mėnesių** iki žalos atsiradimo, o netiesioginiai
nuostoliai (negautas pelnas, prarastos sutartys) neatlyginami.
**[SPRENDIMAS: patvirtinti ribą (12 mėn. mokėjimų) ir netiesioginių nuostolių išimtį]**

12.3. Atsakomybė **neribojama**, kai žala padaryta tyčia ar dėl didelio
neatsargumo, kai žalojama gyvybė ar sveikata, ir kitais atvejais, kai
riboti draudžia įstatymas (CK 6.252 str.).

12.4. Pardavėjas neatsako už trečiųjų šalių (pvz., Stripe, el. pašto ar
interneto paslaugų teikėjų) sutrikimus, kurių jis negalėjo kontroliuoti,
tačiau imasi priemonių jų pasekmėms sumažinti ir apie juos informuoja.

12.5. Už darbuotojų, įmonių ir kitų naudotojų pateiktą informaciją ir jų
tarpusavio sutartis atsako jas pateikę ar sudarę asmenys. Platforma rodo,
kas informaciją įrašė ir ar ji buvo patvirtinta.

## 13. Sąlygų ir kainų keitimas

13.1. Apie **kainos padidinimą** ar esminį mokamos paslaugos sąlygų
pakeitimą Pardavėjas praneša el. paštu ir paskyroje ne vėliau kaip prieš
**30 dienų** iki pakeitimo įsigaliojimo.
**[SPRENDIMAS: 30 dienų ar ilgesnis terminas]**

13.2. Nauja kaina taikoma tik nuo **kito atsiskaitymo laikotarpio**,
prasidedančio po pakeitimo įsigaliojimo. Jau apmokėtas laikotarpis
nekeičiamas.

13.3. Nesutinkantis su pakeitimu pirkėjas gali **nutraukti prenumeratą**
iki pakeitimo įsigaliojimo be jokių papildomų mokesčių (7 skyrius). Jei
nenutraukia, laikoma, kad sutinka nuo kito laikotarpio.

13.4. Kainos sumažinimas ar naujas pasirinkimas pirkėjui gali būti
taikomas iš karto.

13.5. Pakeitimai, kurių reikalauja įstatymas, gali įsigalioti greičiau;
apie juos pranešama kuo anksčiau.

## 14. Baigiamosios nuostatos

14.1. Pardavėjas, taikoma teisė ir ginčų teismingumas nustatyti
Naudojimo sąlygose.

14.2. Asmens duomenys tvarkomi pagal Privatumo politiką.

14.3. Sąlygos skelbiamos visomis aktyviomis platformos kalbomis; esant
neatitikimui, vadovaujamasi lietuvišku tekstu.
**[SPRENDIMAS: teisininkui — patvirtinti lietuviško teksto viršenybę]**

14.4. Kiekviena sąlygų versija turi datą; pirkėjui el. paštu siunčiama ta
versija, kuri galiojo pirkimo metu.

## Kas pašalinama iš viešų puslapių publikavimo metu

- Frazė, kad teisinė informacija „rengiama“, ir „teisinė peržiūra
  laukiama“ juostos, kai mokamas planas jau parduodamas (QA 7.28).

---

## Visi atviri sprendimai [SPRENDIMAS]

| # | Kur | Sprendimas | Kas |
|---|---|---|---|
| 1 | 4.1 | PVM taikymas: Pardavėjas turi PVM kodą — patvirtinti LT PVM, ES atvirkštinį apmokestinimą, ne ES taisykles; Stripe Tax nustatymai; i.SAF; #2685, #2701 | buhalteris |
| 2 | 3.6 | Uždaryta: piloto leidimas panaikintas ir neparduodamas | — |
| 3 | 1.2 | Kontaktinis adresas mokėjimams ir pretenzijoms; telefonas | savininkas |
| 4 | 2.2 | Įrašyti 3 nemokamus profilių atidarymus, jei patvirtinamas RED #2474 | savininkas |
| 5 | 3.1 | Ar esamos ribos laikomos sąžiningo naudojimo riba (FIN-1 c) | savininkas |
| 6 | 5.2 | Metinis mokėjimas | savininkas |
| 7 | 5.3 | Įrašyti [N] dienų nepavykus mokėjimui — lygu Stripe pakartotinių bandymų nustatymui | savininkas |
| 8 | 5.4 | Plano keitimas: palikti veikiančią taisyklę (didinimas iš karto, proporcinga suma kitoje sąskaitoje; mažinimas nuo kito laikotarpio) ar keisti kodą | savininkas |
| 9 | 8.1 | Ar B2B pardavimui pakanka privalomo vartotojų minimumo; CK straipsniai; VVTAT duomenys | teisininkas |
| 10 | 11.2 | Gavimo patvirtinimo terminas; pretenzijų nagrinėjimo terminas | savininkas |
| 11 | 12.2 | Atsakomybės riba ir netiesioginių nuostolių išimtis | savininkas + teisininkas |
| 12 | 13.1 | Įspėjimo apie pakeitimus terminas (30 d. ar ilgesnis) | savininkas |
| 13 | 14.3 | Lietuviško teksto viršenybė | teisininkas |

Išspręsta 2026-11-29 ir iš sąrašo pašalinta: pirkėjai (tik B2B), grąžinimas
nutraukus (proporcingai negrąžinama, išskyrus įstatymo reikalavimą ar
klaidingą mokėjimą), bandomasis laikotarpis (viešai nesiūlomas), sąskaitas
išrašo Stripe, kainos (FREE / START / BUSINESS / PREMIUM / ENTERPRISE),
antrasis mokamas planas (pakeistas BUSINESS, PREMIUM ir ENTERPRISE pagal
#3752).

Po sprendimų: buhalterio ir teisininko patvirtinimas → vertimas į visas
aktyvias kalbas → publikavimas atskiru PR kartu su kodo pakeitimais iš
kontrolinio sąrašo. Tiesioginiai (LIVE) mokėjimai — tik atskiru savininko
leidimu.
