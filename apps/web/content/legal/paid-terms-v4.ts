import type { PaidTermsText } from "./paid-terms-text";

/**
 * Paid Services Terms, version 2026-12-10.v4: the CANDIDATE, waiting for the
 * owner's approval. Nothing imports it, so nothing publishes it; the steps that
 * do are in docs/legal/drafts/paid-b2b-services-terms-v4-open-questions.md.
 * A copy of docs/legal/paid-services-terms-v4.{lt,en}.md, held equal by
 * lib/guards/paid-terms-publication.test.ts. Edit the .md and this together.
 */
export const PAID_TERMS_V4: PaidTermsText = {
  lt: `# LabourMarket.ai mokamų paslaugų sąlygos organizacijoms

**Versija 2026-12-10.v4.** Pardavėjas – UAB „Nonstop Group“, PVM mokėtojas. Taikomos tik verslo klientams.

## 1. Šalys ir sąvokos

1.1. **Paslaugų teikėjas.** UAB „Nonstop Group“, įmonės kodas 302676973, PVM mokėtojo kodas
LT100010790613, registruota buveinė Mūšos g. 2C, Aukštikalnių k., LT-39103 Pasvalio r. sav., Lietuva
(toliau — **Teikėjas**).

1.2. **Klientas.** Juridinis asmuo arba fizinis asmuo, veikiantis savo verslo, prekybos, amato ar
profesijos tikslais, kurio organizacijos paskyra užsako Mokamą planą (toliau — **Klientas**).

1.3. **Sąvokos.**
- **Platforma** — LabourMarket.ai paslauga adresu labourmarket.ai ir jos programos, jungtys ir
  sąsajos.
- **Naudojimo sąlygos** — bendrosios platformos sąlygos, paskelbtos adresu \`/legal/terms\`.
- **Privatumo politika** — platformos privatumo politika, paskelbta adresu \`/legal/privacy\`.
- **Organizacijos paskyra** — Kliento organizacijos erdvė Platformoje.
- **Įgaliotas naudotojas** — asmuo, kuris yra aktyvus Organizacijos paskyros narys arba turi
  nepriimtą kvietimą į ją.
- **Atsiskaitymų valdytojas** — Įgaliotas naudotojas, Organizacijos paskyroje turintis teisę
  valdyti atsiskaitymus.
- **Planas** — FREE, START, BUSINESS, PREMIUM arba ENTERPRISE, kaip aprašyta A priede.
- **Mokamas planas** — START, BUSINESS arba PREMIUM (ir ENTERPRISE, jei tai numato atskira sutartis).
- **Prenumerata** — Kliento Mokamo plano užsakymas, atnaujinamas pagal 7 skyrių.
- **Atsiskaitymo laikotarpis** — vienas kalendorinis mėnuo, skaičiuojamas nuo Prenumeratos pradžios
  dienos.
- **Mokėjimų paslaugų teikėjas** — Stripe, kuris Teikėjo vardu apdoroja mokėjimus, išrašo sąskaitas
  ir kvitus ir teikia klientų atsiskaitymų portalą.
- **Kliento duomenys** — duomenys, kuriuos Klientas ar jo Įgalioti naudotojai įveda ar įkelia į
  Organizacijos paskyrą.
- **Darbo diena** — darbo diena Lietuvos Respublikoje.

1.4. **Dokumentai ir jų viršenybė.** Mokamo plano sutartį sudaro: a) atskira pasirašyta ENTERPRISE
sutartis, jei ji yra; b) šios Mokamų B2B paslaugų sąlygos su A priedu; c) Naudojimo sąlygos;
d) Privatumo politika ir 14 skyriuje nurodytos duomenų tvarkymo sąlygos. Jei jos prieštarauja,
mokamoms paslaugoms taikomas anksčiau šiame sąraše nurodytas dokumentas. Šios sąlygos nekartoja
Naudojimo sąlygų ir Privatumo politikos, kurios taip pat taikomos.

1.5. Platformos programinė įranga, prekės ženklas ir susijusi intelektinė nuosavybė priklauso
Naudojimo sąlygose nurodytam licenciarui ir yra licencijuoti Teikėjui. Licenciaras nėra sutarties su
Klientu šalis.

## 2. Taikymo sritis ir tik verslo klientai

2.1. Šios sąlygos taikomos organizacijų Mokamiems planams Platformoje. Jos netaikomos nemokamam
darbuotojų ir kitų asmenų naudojimuisi Platforma, kuris lieka nemokamas ir reglamentuojamas
Naudojimo sąlygomis.

2.2. **Mokami planai parduodami tik verslo klientams.** Platforma Mokamų planų vartotojams neparduoda.
Užsakydamas asmuo patvirtina, kad a) Klientas perka savo verslo, prekybos, amato ar profesijos
tikslais, b) Klientas nėra vartotojas ir c) užsakantis asmuo turi teisę įpareigoti Klientą.

2.3. **Vartotojų teisė.** Kadangi sutartis sudaroma tik su verslo klientu, vartotojų teisių apsaugos
teisės normos (įskaitant teisę atsisakyti nuotoliniu būdu sudarytos sutarties) netaikomos,
**kiek tai leidžia įstatymas**. Jei, nepaisant 2.2 punkte nurodyto patvirtinimo, Klientas pagal
privalomas teisės normas yra vartotojas, privalomų teisės normų suteiktos teisės nepanaikinamos;
tokiu atveju Teikėjas gali nutraukti Prenumeratą pagal 9.4 punktą.

2.4. **ENTERPRISE** internetu neužsakomas. Jo apimtis, ribos, pagalba ir kaina nustatomi atskiroje
sutartyje; šios sąlygos jam taikomos tik tiek, kiek numato ta sutartis.

## 3. Planai

3.1. Planai, jų kainos, funkcijos ir ribos nurodyti **A priede**. A priedas yra šių sąlygų dalis.
A priedo pakeitimas yra šių sąlygų pakeitimas pagal 15.7 punktą, išskyrus atvejus, kai 15.7.4
punktas leidžia jam įsigalioti iš karto.

3.2. **FREE** yra nemokamas ir nėra Prenumerata. Nemokama funkcija niekada neišjungiama dėl to, kad
Mokamas planas neužsakytas, pasibaigė ar sustabdytas.

3.3. **Ką reiškia riba.** Kiekvieną A priede nurodytą ribą Platforma tikrina tuo momentu, kai
veiksmas ją viršytų (pvz., kviečiant naudotoją, pridedant asmenį ar kuriant projektą). Toks
veiksmas atmetamas, parodant aiškų pranešimą ir nuorodą į kitą Planą. Nieko automatiškai
nenuskaičiuojama, o tai, kas jau įrašyta, dėl pasiektos ribos neslepiama, neištrinama ir
neatšaukiama.

3.4. **„Be fiksuotos ribos“ nereiškia „neribota“.** Kur A priede nurodyta „be fiksuotos ribos“,
skaitinė riba netaikoma, tačiau toliau taikomos bendrosios Platformos apsaugos nuo piktnaudžiavimo ir
perkrovos (pvz., užklausų dažnio ribos ir priėmimo ribojimai). Jos nėra plano funkcija ir
neparduodamos.

3.5. **Parduodamos tik veikiančios funkcijos.** Planas ar jo funkcija siūlomi ir už juos imamas
mokestis tik tada, kai funkcija Platformoje veikia ir jos riba užtikrinama. Dar neveikianti funkcija į kainą neįeina.

3.6. **Ką rodo plano kortelė.** Prieš apmokėjimą plano kortelėje ir mokėjimo puslapyje parodomas
Plano pavadinimas, kaina be PVM, Atsiskaitymo laikotarpis ir tai, kad Prenumerata atsinaujina. Jei
plano kortelė ir A priedas skiriasi, viršenybę turi A priedas.

## 4. Užsakymas ir sąlygų priėmimas

4.1. Mokamą planą Organizacijos paskyroje užsako Atsiskaitymų valdytojas. Asmuo, neturintis teisės
valdyti atsiskaitymų, užsakyti negali.

4.2. Prieš atidarant mokėjimo puslapį, užsakantis asmuo privalo:
a) pažymėti langelį, kuriuo priima šias sąlygas ir kuriame nurodyta sąlygų versija su nuoroda į paskelbtą tekstą; ir
b) pažymėti atskirą langelį, patvirtinantį, kad asmuo turi teisę įpareigoti organizaciją ir kad
organizacija perka verslo tikslais, o ne kaip vartotoja.
Užsakymo mygtukas neaktyvus, kol nepažymėti abu langeliai, o Platformos serveris užsakymą atmeta, jei
kurio nors patvirtinimo trūksta arba jis nurodo kitą nei galiojanti versiją.

4.3. **Priėmimo įrašas.** Prieš sukuriant bet kokį mokėjimo puslapį, Platforma įrašo: organizaciją,
priėmusį asmenį, Planą, sąlygų pavadinimą ir versiją, tos versijos viršesnio lietuviško teksto
kontrolinę sumą (SHA-256), verslo kliento patvirtinimą, puslapio kalbą ir laiką. Įrašo keisti
negalima. Jei įrašo išsaugoti nepavyksta, užsakymas nevykdomas. Kliento Atsiskaitymų valdytojai įrašą
gali peržiūrėti; Teikėjas jį saugo kaip sutarties įrodymą.

4.4. **Sutarties sudarymas.** Mokamo plano sutartis sudaroma, kai Mokėjimų paslaugų teikėjas
patvirtina pirmąjį Prenumeratos mokėjimą. Iki tol nieko nemokėtina.

4.5. Kiekviena šių sąlygų versija turi datą ir yra saugoma. Pirmąjį mokėjimą patvirtinančiame laiške
nurodoma priimta versija. Jos tekstą Klientas gali gauti paprašęs 15.10 punkte nurodytu adresu.

4.6. Plano keitimas pagal 8 skyrių yra naujo Plano užsakymas: prieš jį užsakantis asmuo priima tuo metu
galiojančią šių sąlygų versiją taip pat, kaip nurodyta 4.2 punkte, o Platforma tai įrašo kaip 4.3
punkte. Atšaukiant laukiantį plano sumažinimą (8.6 punktas) naujo priėmimo nereikia.

## 5. Kainos, sąskaitos ir mokėjimas

5.1. Kainos nurodomos **eurais (EUR)**, **per mėnesį** ir **be PVM** (A priedas). PVM taikomas pagal
6 skyrių.

5.2. Prenumerata mokama **iš anksto už kiekvieną mėnesį**. Pirmasis Atsiskaitymo laikotarpis
prasideda pirmojo mokėjimo dieną, o kiekvienas vėlesnis mokėjimas nuskaičiuojamas kito
Atsiskaitymo laikotarpio pradžioje. Bandomasis laikotarpis nesuteikiamas.

5.3. **Mokėjimas.** Mokama per saugų Mokėjimų paslaugų teikėjo mokėjimo puslapį tais mokėjimo būdais,
kuriuos jis ten siūlo (šiuo metu — kortele). Mokėjimo priemonė visada išsaugoma ir kiekvieno
atnaujinimo metu nuskaičiuojama automatiškai. Platforma kortelės duomenų nemato ir nesaugo.

5.4. **Sąskaitos ir kvitai.** Už kiekvieną mokėjimą Mokėjimų paslaugų teikėjas Teikėjo vardu išrašo
elektroninę sąskaitą faktūrą. Klientas gauna:
a) el. laišką, patvirtinantį mokėjimą, su nuoroda į Mokėjimų paslaugų teikėjo talpinamą sąskaitą ir
kvitą;
b) Atsiskaitymų valdytojams — prieigą prie Organizacijos paskyros sąskaitų atsiskaitymo skiltyje; ir
c) prieigą prie Mokėjimų paslaugų teikėjo atsiskaitymų portalo („Valdyti prenumeratą“), kuriame galima
matyti sąskaitas, mokėjimų istoriją ir keisti mokėjimo priemonę.
Atsiskaitymo laiškai siunčiami apmokant nurodytu atsiskaitymo el. pašto adresu, o jei jo nėra —
aktyviems organizacijos savininkams, jei įmanoma, savininko kalba.

5.5. Apmokėdamas Klientas nurodo įmonės pavadinimą, atsiskaitymo adresą ir, jei turi, PVM ar mokesčių
mokėtojo kodą. Klientas atsiskaitymų portale užtikrina, kad jie būtų teisingi.

5.6. Kliento mokėtinos sumos mokamos be įskaitymo. Delspinigiai neskaičiuojami; nesumokėjimo
pasekmės nurodytos 11 skyriuje.

## 6. PVM

6.1. **Kainos nurodytos be PVM.** Mokėtinas PVM pridedamas prie kainos sąskaitoje.

6.2. PVM taikymas priklauso nuo Kliento šalies ir PVM statuso mokėjimo metu:
a) **Lietuvoje įsisteigusiam Klientui** pridedamas Lietuvos PVM tuo metu galiojančiu tarifu, nepriklausomai nuo to, ar Klientas turi PVM mokėtojo kodą;
b) **kitoje ES valstybėje narėje PVM mokėtoju įregistruotam verslo Klientui**, nurodžiusiam galiojantį PVM
mokėtojo kodą, Lietuvos PVM neskaičiuojamas ir taikomas **atvirkštinis apmokestinimas**; PVM
Klientas apskaito savo šalyje;
c) **kitam Klientui** PVM taikomas pagal mokėjimo metu galiojančius teisės aktus, atsižvelgiant į
Kliento šalį ir statusą.

6.3. PVM mokėjimo metu apskaičiuoja Mokėjimų paslaugų teikėjo mokesčių paslauga (Stripe Tax) pagal
Kliento nurodytą atsiskaitymo adresą ir PVM mokėtojo kodą. Jei PVM taikymas apskaičiuotas klaidingai, Teikėjas jį ištaiso ir išrašo
patikslintą sąskaitą.

6.4. **Kliento pareiga.** Klientas privalo nurodyti teisingą ir galiojantį PVM mokėtojo kodą ir
atsiskaitymo adresą ir nedelsdamas pranešti Teikėjui, jei kuris nors iš jų pasikeičia arba PVM
mokėtojo kodas nustoja galioti. Jei atvirkštinis apmokestinimas buvo pritaikytas remiantis klaidinga
ar negaliojančia informacija, Klientas sumoka PVM, kuris turėjo būti apskaičiuotas, o Teikėjas gali
išrašyti patikslintą sąskaitą.

6.5. Kitus mokesčius kiekviena šalis moka pati. 

## 7. Terminas ir automatinis atnaujinimas

7.1. Prenumerata galioja vieną Atsiskaitymo laikotarpį ir **atsinaujina automatiškai** kitiems vieno
mėnesio Atsiskaitymo laikotarpiams tuo metu galiojančia to paties Plano kaina, nuskaičiuojant ta
pačia mokėjimo priemone, kol nutraukiama pagal 9 skyrių.

7.2. **Priminimas apie atnaujinimą.** Likus apie 7 dienoms iki atnaujinimo Teikėjas siunčia
priminimą atsiskaitymo el. pašto adresu arba aktyviems savininkams.

7.3. Metinis atsiskaitymas nesiūlomas.

## 8. Plano didinimas ir mažinimas

8.1. Atsiskaitymų valdytojas Organizacijos paskyroje gali pakeisti Prenumeratą iš vieno Mokamo plano
į kitą. Prenumerata lieka viena; Klientui niekada neskaičiuojama už du Mokamus planus vienu metu, o
organizacija, jau turinti Mokamą planą, antro užsisakyti negali.

8.2. **Plano didinimas** (į brangesnį Planą) įsigalioja **iš karto**. Skirtumą už likusią einamojo
Atsiskaitymo laikotarpio dalį Mokėjimų paslaugų teikėjas apskaičiuoja **proporcingai** ir įtraukia į
**kitą sąskaitą**; nuo kito Atsiskaitymo laikotarpio taikoma naujo Plano kaina.

8.3. **Plano mažinimas** (į pigesnį Mokamą planą) įsigalioja **einamojo Atsiskaitymo laikotarpio
pabaigoje**. Iki tol galioja esamas Planas ir jo ribos; už likusį laikotarpį nekompensuojama ir
negrąžinama.

8.4. **Perėjimas į FREE** yra nutraukimas (9 skyrius).

8.5. **Duomenys sumažinus planą.** Pakeitus Planą į mažesnį ar į FREE, niekas neištrinama,
neslepiama ir neatšaukiama. Jei organizacija viršija naujo Plano ribą, tai, kas jau yra, lieka, tačiau
toje srityje **atmetami tik nauji papildymai** (pvz., naujas naudotojas, asmuo, projektas ar
failas), kol organizacija vėl tilps į ribą arba pereis į didesnį Planą.

8.6. Planą keisti galima tik tada, kai Prenumerata aktyvi, o ne tada, kai yra nesumokėtas mokėjimas ar
dėl mokėjimo ginčo (12 skyrius) ji sustabdyta. Atsiskaitymų valdytojas laukiantį plano sumažinimą gali
atšaukti atsiskaitymo skiltyje, kol jis neįsigaliojo.

## 9. Nutraukimas

9.1. **Kliento iniciatyva.** Atsiskaitymų valdytojas gali nutraukti Prenumeratą **bet kada**
atsiskaitymo skiltyje („Valdyti prenumeratą“) arba parašęs 15.10 punkte nurodytu adresu. Priežasties
nurodyti nereikia.

9.2. Nutraukimas įsigalioja **einamojo Atsiskaitymo laikotarpio pabaigoje**. Iki tol mokamos funkcijos
lieka prieinamos, daugiau nieko nenuskaičiuojama, o po to organizacija toliau naudojasi planu FREE.

9.3. Nutraukimas ir jo įsigaliojimo data rodomi atsiskaitymo skiltyje, o patvirtinimas išsiunčiamas el.
paštu, kaip nurodyta 5.4 punkte.

9.4. **Teikėjo iniciatyva.** Teikėjas gali nedelsdamas nutraukti ar sustabdyti Mokamą planą, raštu
pranešęs ir nurodęs priežastį, jei Klientas:
a) iš esmės pažeidžia šias sąlygas ar Naudojimo sąlygas (įskaitant 15.1 punktą) ir pašalinamo
pažeidimo nepašalina per 10 dienų nuo pranešimo;
b) pateikė melagingą verslo kliento patvirtinimą (2.2, 2.3 punktai); arba
c) yra nemokus ar likviduojamas, kiek įstatymas leidžia nutraukti sutartį tokiu pagrindu.
Nemokamos funkcijos toliau veikia pagal Naudojimo sąlygas, nebent pagal jas uždaroma pati paskyra.

9.5. **Plano nutraukimas.** Teikėjas gali nustoti siūlyti Planą, pranešęs ne vėliau kaip prieš 30 dienų;
tada Prenumerata baigiasi Atsiskaitymo laikotarpio, kuriame baigiasi įspėjimo terminas, pabaigoje,
arba Klientas gali pereiti į kitą Planą.

9.6. Nutraukus sutartį dėl Kliento pažeidimo, už einamąjį Atsiskaitymo laikotarpį negrąžinama
(10 skyrius).

## 10. Grąžinimai

10.1. **Už prasidėjusį Atsiskaitymo laikotarpį negrąžinama.** Klientui nutraukus, sumažinus planą ar
nustojus naudotis Platforma, mokėjimai negrąžinami nei visi, nei proporcingai. Mokamos funkcijos lieka
prieinamos iki apmokėto laikotarpio pabaigos (9.2 punktas).

10.2. Suma, nuskaičiuota **per klaidą, dvigubai arba nutraukimui jau įsigaliojus**, visada grąžinama
visa, ta pačia mokėjimo priemone.

10.3. Grąžinama taip pat tada, kai to reikalauja **privalomos teisės normos**.

10.4. Grąžinama per 14 dienų nuo sprendimo grąžinti. Kada lėšos pasieks Klientą, priklauso nuo banko
ar kortelės išdavėjo. Grąžinimas pats savaime Prenumeratos nenutraukia ir nekeičia.

## 11. Nepavykę mokėjimai

11.1. Nepavykus mokėjimui, Mokėjimų paslaugų teikėjas automatiškai bando jį nuskaičiuoti pakartotinai,
o Teikėjas išsiunčia laišką apie nepavykusį mokėjimą su nuoroda į atsiskaitymo skiltį, kurioje galima
atnaujinti mokėjimo priemonę, ir į neapmokėtą sąskaitą.

11.2. **Malonės laikotarpis.** Kol mokėjimas neatliktas ir Mokėjimų paslaugų teikėjas dar bando jį
nuskaičiuoti, mokamos funkcijos lieka prieinamos, o atsiskaitymo skiltyje rodoma, kad reikia sumokėti.
Malonės laikotarpis trunka iki **14 dienų** nuo nepavykusio mokėjimo.

11.3. Jei pakartotiniams bandymams pasibaigus mokėjimas vis tiek nepavyksta, Prenumerata pas Mokėjimų
paslaugų teikėją baigiasi arba tampa neapmokėta, mokamos funkcijos sustabdomos, o organizacija
**grįžta į planą FREE**. Niekas neištrinama; taikomas 8.5 punktas. Klientas bet kada gali vėl
užsisakyti Mokamą planą.

11.4. Nesumokėtos sumos lieka mokėtinos už laikotarpį, kai mokamos funkcijos buvo prieinamos.

## 12. Mokėjimo ginčai (chargeback)

12.1. **Pirmiausia kreiptis į Teikėją.** Prieš inicijuodamas mokėjimo ginčą (chargeback), Klientas
kreipiasi į Teikėją 15.10 punkte nurodytu adresu, kad klausimą būtų galima išspręsti greičiau. Tai
neriboja Kliento įstatyminių teisių.

12.2. **Kol ginčas atviras**, organizacijos mokamos funkcijos **sustabdomos** ir organizacijai iki
ginčo užbaigimo taikomas planas FREE. Teikėjas į ginčą atsako per Mokėjimų paslaugų teikėją,
pateikdamas turimus mokėjimo ir naudojimo įrodymus.

12.3. Jei ginčas užbaigiamas **Teikėjo naudai** arba užbaigiamas tik įspėjimu, mokamos funkcijos
**atkuriamos** automatiškai.

12.4. Jei ginčas užbaigiamas **ne Teikėjo naudai** (ginčijama suma grąžinama Klientui), mokamos
funkcijos lieka sustabdytos, o organizacijai taikomas planas FREE, kol už Planą bus atliktas **naujas
mokėjimas**.

12.5. Sustabdymas niekada neištrina duomenų ir neišjungia nemokamų funkcijų (taikomas 8.5 punktas).
Apie ginčą, jo baigtį ir sustabdymą Klientas informuojamas el. paštu ir atsiskaitymo skiltyje.

12.6. Mokėjimo atšaukimas, inicijuotas be pagrįstos priežasties po to, kai paslauga suteikta, yra šių
sąlygų pažeidimas; Teikėjas gali išieškoti ginčytą sumą ir Mokėjimų paslaugų teikėjo nuskaičiuotą
ginčo mokestį.

## 13. Paslaugų teikimas ir prieinamumas

13.1. Teikėjas teikia Platformą kaip nuolat tobulinamą internetinę paslaugą. Jis gali keisti,
tobulinti ar pakeisti funkcijas, jei per apmokėtą Atsiskaitymo laikotarpį iš esmės nesumažinamos
Kliento Planui A priede nurodytos funkcijos.

13.2. **Prieinamumas.** Teikėjas protingai rūpinasi, kad Platforma būtų prieinama, ir nuolat ją
stebi, tačiau **neįsipareigoja dėl konkretaus prieinamumo ar veikimo laiko**.
Planiniai darbai, kai įmanoma, atliekami mažo naudojimo metu. Paslaugų lygis siūlomas tik ENTERPRISE
sutartyje.

13.3. **Pagalba** teikiama, kaip nurodyta A priede, šiais kanalais:
a) FREE: pagalbos puslapiai produkte;
b) START: pagalba el. paštu, iki 30 minučių per mėnesį;
c) BUSINESS: pagalba el. paštu ir pagalbos pokalbyje Platformoje, iki 2,5 valandos per mėnesį,
įskaitant pradinį įvedimą;
d) PREMIUM: pagalba el. paštu ir pagalbos pokalbyje Platformoje bei **paskirtas kontaktinis asmuo**, iki
3 valandų per mėnesį, **prioritetine tvarka**, t. y. PREMIUM užklausos nagrinėjamos anksčiau už
laukiančias kitų Planų užklausas. Prioritetas reiškia nagrinėjimo eilę, ne atsakymo terminą.
Užklausos nagrinėjamos Darbo dienomis. Atsakymo ar išsprendimo terminas nežadamas. Išnaudojus
mėnesiui įskaičiuotą laiką, Klientas apie tai informuojamas; tolesnė pagalba tą mėnesį teikiama
Teikėjo nuožiūra ir automatiškai neapmokestinama. Neišnaudotas laikas neperkeliamas.

13.4. Platforma padeda organizacijoms rasti, pristatyti ir koordinuoti darbo rinkos galimybes,
dalyvaujant žmogui operatoriui. Ji **negarantuoja**, kad bus surasti darbuotojai ar darbas, kad bus
sudaryta sutartis ar pasiektas koks nors verslo rezultatas, ir nesukuria darbo santykių.

## 14. Kliento duomenys

14.1. **Nuosavybė.** Kliento duomenys lieka Kliento. Teikėjas juos naudoja tik Platformai Klientui
teikti, jos saugumui užtikrinti ir teisinėms pareigoms vykdyti, kaip aprašyta Privatumo politikoje.
Kiekvieno asmens darbo istorija, darbo žurnalas, gyvenimo aprašymas (CV) ir patvirtinta patirtis
priklauso tam asmeniui, o ne Klientui, ir pasibaigus Prenumeratai ar asmens ryšiui su Klientu iš
asmens nepašalinami, o Klientas išsaugo savo įrašus. Tai neriboja duomenų ištrynimo paties asmens
prašymu ar pagal įstatymą (14.5 punktas).

14.2. **Asmens duomenys.** Asmens duomenys tvarkomi pagal BDAR ir Privatumo politiką. Kiek Klientas
pats nustato savo įvedamų asmens duomenų tvarkymo tikslus, jis yra tų duomenų valdytojas, o
Teikėjas juos tvarko tik Platformos paslaugai suteikti, pagal Kliento nurodymus Platformoje,
užtikrindamas konfidencialumą ir saugumą, ir padeda Klientui įgyvendinti asmenų teises.

14.3. Klientas atsako už tai, kad turėtų teisėtą pagrindą įvedamiems asmens duomenims, ir už savo
įrašomos informacijos tikslumą. Už darbuotojų, įmonių ir kitų naudotojų pateiktą informaciją ir jų
tarpusavio sutartis atsako jas pateikę ar sudarę asmenys; Platforma rodo, kas informaciją įrašė ir ar
ji buvo patvirtinta.

14.4. **Nutraukus Prenumeratą ar sumažinus planą** Kliento duomenys neištrinami. Organizacija plane
FREE išsaugo savo duomenis, projektus, darbo įrašus ir patvirtinimus, taikant 8.5 punktą.

14.5. **Paskyros uždarymas ir ištrynimas** vyksta pagal Naudojimo sąlygas ir Privatumo politiką.

14.6. **Eksportas.** Kol paskyra atidaryta, bet kuriame Plane Klientas gali eksportuoti savo įrašus
produkte esančiomis eksporto funkcijomis (šiuo metu: finansų, darbo žurnalo, darbo laiko žiniaraščių
ir institucijos ataskaitos eksportas bei kiekvieno asmens savo duomenų eksportas).

14.7. Mokėjimo kortelių duomenis tvarko tik Mokėjimų paslaugų teikėjas.

## 15. Bendrosios nuostatos

15.1. **Leistinas naudojimas.** Klientas ir jo Įgalioti naudotojai Platforma naudojasi pagal
Naudojimo sąlygas ir prekyvietės taisykles ir negali: naudoti jos neteisėtai ar diskriminacijai;
įvesti duomenų, kurių neturi teisės įvesti; bandyti apeiti ribų, saugumo ar plano patikrų; dalytis
paskyromis, kad išvengtų ribos; perparduoti ar sublicencijuoti prieigos, išskyrus kai Plano
agentūros įrankiai leidžia dirbti su klientų organizacijomis; ar automatinėmis priemonėmis perkrauti
Platformos, viršijant Platformos teikiamų jungčių galimybes.

15.2. **Sustabdymas.** Teikėjas gali visiškai ar iš dalies sustabdyti prieigą, nedelsdamas pranešęs ir
nurodęs priežastį, kai to reikia sustabdyti šiurkštų 15.1 punkto pažeidimą, saugumo grėsmę ar
neteisėtą naudojimą. Sustabdymas trunka tik tiek, kiek būtina. Už pagrįsto sustabdymo metu prarastą
apmokėtą laiką negrąžinama.

15.3. **Atsakomybė.**
15.3.1. Teikėjas atsako už tinkamą mokamų paslaugų teikimą. Bendra Teikėjo atsakomybė, kylanti iš
Mokamų planų ar su jais susijusi, sutartinė, deliktinė ar kitokia, ribojama sumomis, kurias Klientas
sumokėjo už Mokamus planus per **12 mėnesių** iki įvykio, dėl kurio pareikštas reikalavimas.
15.3.2. Teikėjas neatsako už netiesioginius ar šalutinius nuostolius, negautą pelną, negautas pajamas,
prarastas sutartis ar reputacijos praradimą.
15.3.3. Atsakomybė neribojama ir nešalinama, kai žala padaryta tyčia ar dėl didelio neatsargumo, kai
žalojama gyvybė ar sveikata, ir kai riboti draudžia įstatymas (CK 6.252 str.).
15.3.4. Teikėjas neatsako už trečiųjų šalių, kurių jis nekontroliuoja (pvz., Mokėjimų paslaugų
teikėjo, el. pašto ar interneto paslaugų teikėjų), sutrikimus, tačiau imasi priemonių jų pasekmėms
sumažinti ir informuoja Klientą.

15.4. **Žalos atlyginimas trečiųjų asmenų reikalavimams.** Klientas atlygina Teikėjui trečiųjų asmenų
reikalavimus, baudas ir pagrįstas išlaidas, kylančias iš Kliento duomenų, kurių Klientas neturėjo
teisės įvesti, arba iš Kliento padaryto 15.1 punkto ar duomenų apsaugos teisės pažeidimo.

15.5. **Intelektinė nuosavybė.** Platforma, jos programinė įranga, turinys ir prekės ženklas lieka jų
savininko nuosavybe (žr. 1.5 punktą). Klientas gauna neišimtinę, neperleidžiamą teisę Prenumeratos
metu naudotis Platforma savo verslui, neviršijant savo Plano. Kliento pateiktais atsiliepimais galima
laisvai naudotis Platformai tobulinti.

15.6. **Konfidencialumas.** Kiekviena šalis laiko konfidencialia pagal sutartį gautą nevieša kitos
šalies informaciją (įskaitant Kliento duomenis ir ENTERPRISE sutarties komercines sąlygas), naudoja ją
tik sutarčiai vykdyti ir atskleidžia tik tiems, kam jos reikia ir kas saistomas konfidencialumo, arba
kai to reikalauja įstatymas. Ši pareiga galioja 3 metus po sutarties pabaigos, o komercinėms
paslaptims ir asmens duomenims — tol, kol jie tokie išlieka.

15.7. **Šių sąlygų ir kainų keitimas.**
15.7.1. Apie **kainos padidinimą**, Plano funkcijų ar ribų sumažinimą ar kitą Klientui nepalankų šių
sąlygų pakeitimą Teikėjas praneša el. paštu ir Organizacijos paskyroje ne vėliau kaip prieš **30
dienų** iki jo įsigaliojimo.
15.7.2. Nauja kaina taikoma tik nuo pirmojo Atsiskaitymo laikotarpio, prasidedančio po pakeitimo
įsigaliojimo. Jau apmokėtas laikotarpis nekeičiamas.
15.7.3. Nesutinkantis Klientas gali nutraukti Prenumeratą iki pakeitimo įsigaliojimo be papildomų
išlaidų (9 skyrius). Jei nenutraukia, pakeitimas taikomas nuo kito Atsiskaitymo laikotarpio.
15.7.4. Kainos sumažinimas, didesnė riba, nauja funkcija ar įstatymo reikalaujamas pakeitimas gali
įsigalioti iš karto; apie tai pranešama kuo anksčiau.
15.7.5. Kiekviena šių sąlygų versija turi datuotą versijos identifikatorių ir viršesnio lietuviško
teksto kontrolinę sumą. Prenumeratos tęsimas po pakeitimo
įsigaliojimo reiškia naujos versijos priėmimą.

15.8. **Nenugalima jėga.** Nė viena šalis neatsako už neįvykdymą dėl aplinkybių, kurių ji negalėjo
protingai kontroliuoti, kaip apibrėžta CK 6.212 straipsnyje.

15.9. **Taikoma teisė ir ginčai.** Sutarčiai taikoma Lietuvos Respublikos teisė. Šalys pirmiausia
siekia ginčą išspręsti derybomis. Per 30 dienų neišspręstas ginčas sprendžiamas kompetentingame
Lietuvos Respublikos teisme pagal Teikėjo registruotos buveinės vietą.

15.10. **Pranešimai ir pretenzijos.** Pranešimai Klientui siunčiami atsiskaitymo el. pašto adresu
arba aktyvių organizacijos savininkų el. pašto adresais ir rodomi Organizacijos paskyroje. Pranešimai,
pretenzijos ir mokėjimų klausimai Teikėjui siunčiami raštu adresu
**info@labourmarket.ai**. Pretenzijoje nurodomas
organizacijos pavadinimas, paskyros el. paštas, kas įvyko ir ko prašoma. Gavimas patvirtinamas per 2 Darbo dienas, atsakymas pateikiamas per 14 dienų.

15.11. **Kalba.** Šios sąlygos skelbiamos lietuvių ir kitomis platformos kalbomis. Jei tekstai
skiriasi, **vadovaujamasi lietuvišku tekstu**.

15.12. **Kitos nuostatos.** Klientas negali perleisti sutarties be rašytinio Teikėjo sutikimo; Teikėjas
gali ją perleisti savo verslo perėmėjui, apie tai pranešęs. Jei kuri nors nuostata negalioja, kitos
lieka galioti, o negaliojanti pakeičiama galiojančia, artimiausia jos tikslui. Šios sąlygos kartu su
1.4 punkte nurodytais dokumentais yra visas susitarimas dėl Mokamų planų.

---

## A priedas — Planai, kainos ir ribos

Kainos per mėnesį, eurais, **be PVM**. „Naudotojai“ — aktyvūs nariai ir nepriimti kvietimai.
„Žmonės“ — aktyvūs ar pristabdyti darbuotojų ryšiai, nepriimti darbuotojų kvietimai ir organizacijos
sąraše esantys asmenys, dar nesusieti su paskyra. „Projektai“ — neužbaigti projektai.
1 GB = 10⁹ baitų.

### 1 dalis — Parduodami planai

| | FREE | START | BUSINESS | PREMIUM | ENTERPRISE |
|---|---|---|---|---|---|
| **Kaina per mėnesį be PVM** | 0 € | **95 €** | **495 €** | **995 €** | pagal sutartį |
| **Atviri darbo poreikiai vienu metu** | 1 | be fiksuotos ribos | be fiksuotos ribos | be fiksuotos ribos | pagal sutartį |
| **Naudotojai** | plano ribos nėra | 5 | 25 | 100 | pagal sutartį |
| **Valdomi žmonės** | plano ribos nėra | 50 | 500 | 2 000 | pagal sutartį |
| **Atviri projektai** | plano ribos nėra | 10 | 100 | 1 000 | pagal sutartį |
| **Failų saugykla** | Teikėjo nustatyta sąžiningo naudojimo riba | 5 GB | 50 GB | 150 GB | pagal sutartį |
| **Paieška, atranka, susisiekimas, žinutės, pasiūlymai, užsakymai, projektai, darbo žurnalas, pasirengimas** | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Ataskaitos ir CSV eksportas** | ✓ (kiek yra produkte) | ✓ | ✓ | ✓ | ✓ |
| **Agentūros įrankiai** (klientų organizacijų kvietimas, darbuotojų siūlymas klientams, klientų poreikiai) | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Pagalba** | pagalbos puslapiai | el. paštas, iki 30 min. per mėn. | 2,5 val. per mėn., įskaitant įvedimą | 3 val. per mėn., prioritetas, paskirtas kontaktinis asmuo | pagal sutartį |
| **Atsiskaitymas** | — | kas mėnesį iš anksto, automatinis atnaujinimas | kas mėnesį iš anksto, automatinis atnaujinimas | kas mėnesį iš anksto, automatinis atnaujinimas | pagal sutartį |

Pastabos:
1. FREE išsaugo viską, ką galėjo daryti iki Mokamų planų atsiradimo; naudotojams, žmonėms ir
   projektams plano ribos nėra.
2. Agentūros įrankiai yra visuose Planuose, klientų skaičius neribojamas. Tai, ką turi pačios agentūros
   organizacija, į kitas jos Plano ribas įskaičiuojama įprastai.
3. Teikėjo konkrečiai organizacijai suteikta nuolatinė lengvatinė prieiga nėra Mokamas planas ir
   šioms sąlygoms nepriklauso.

### 2 dalis — Kaip veikia ribos

- Pasiekus ribą atmetamas tik tas veiksmas, kuris ją viršytų (3.3, 8.5 punktai).
- Jei Platforma negali perskaityti esamo skaičiaus skaitinei ribai, veiksmas atmetamas, o ne
  leidžiamas; jį galima kartoti.
`,
  en: `# LabourMarket.ai Paid Services Terms for organizations

**Version 2026-12-10.v4.** The seller is UAB “Nonstop Group”, a VAT payer. For business customers only.

## 1. Parties and definitions

1.1. **Provider.** UAB “Nonstop Group”, company code 302676973, VAT payer code LT100010790613,
registered office Mūšos g. 2C, Aukštikalnių k., LT-39103 Pasvalio r. sav., Lithuania (the
**Provider**).

1.2. **Customer.** The legal person, or the natural person acting for their trade, business, craft
or profession, whose organization account orders a Paid Plan (the **Customer**).

1.3. **Definitions.**
- **Platform**: the LabourMarket.ai service at labourmarket.ai and its applications, connectors
  and interfaces.
- **Terms of Service**: the platform's general terms published at \`/legal/terms\`.
- **Privacy Policy**: the platform's privacy policy published at \`/legal/privacy\`.
- **Organization Account**: the Customer's organization space on the Platform.
- **Authorised User**: a person who is an active member of the Organization Account or holds a
  pending invitation to it.
- **Billing Manager**: an Authorised User who has billing authority in the Organization Account.
- **Plan**: FREE, START, BUSINESS, PREMIUM or ENTERPRISE, as described in Annex A.
- **Paid Plan**: START, BUSINESS or PREMIUM (and ENTERPRISE where a separate contract says so).
- **Subscription**: the Customer's order of a Paid Plan, renewed under section 7.
- **Billing Period**: one calendar month counted from the day the Subscription starts.
- **Payment Provider**: Stripe, which processes payments, issues invoices and receipts and
  hosts the customer billing portal for the Provider.
- **Customer Data**: data that the Customer or its Authorised Users enter or upload into the
  Organization Account.
- **Business Day**: a working day in the Republic of Lithuania.

1.4. **Documents and order of precedence.** The contract for a Paid Plan consists of: (a) a separate
signed ENTERPRISE contract, if any; (b) these Paid B2B Services Terms with Annex A; (c) the Terms of
Service; (d) the Privacy Policy and the data processing terms referred to in section 14. If they
conflict, the earlier one in this list prevails for the paid services. These terms do not repeat
the Terms of Service and the Privacy Policy, which also apply.

1.5. The software, brand and related intellectual property of the Platform are owned by a licensor
named in the Terms of Service and licensed to the Provider. The licensor is not a party to the
contract with the Customer.

## 2. Scope and business customers only

2.1. These terms apply to Paid Plans of organizations on the Platform. They do not apply to free use
of the Platform by workers and other individuals, which stays free and is governed by the Terms of
Service.

2.2. **Paid Plans are sold to business customers only.** The Platform does not sell Paid Plans to
consumers. By ordering, the person ordering confirms that (a) the Customer buys for its trade,
business, craft or profession, (b) the Customer is not a consumer, and (c) the person ordering is
authorised to bind the Customer.

2.3. **Consumer law.** Because the contract is concluded with a business customer only, the
provisions of consumer protection law (including the right of withdrawal from a distance contract)
do not apply, **to the extent the law allows**. If, despite the confirmation in 2.2, the Customer is
a consumer under mandatory law, the rights that mandatory law gives it are not excluded; the
Provider may then end the Subscription under 9.4.

2.4. **ENTERPRISE** is not ordered online. Its scope, limits, support and price are set in a separate
contract; these terms apply to it only where that contract says so.

## 3. Plans

3.1. The Plans, their prices, functions and limits are listed in **Annex A**. Annex A is part of
these terms. A change to Annex A is a change to these terms under 15.7, except where 15.7.4 allows
it to take effect at once.

3.2. **FREE** costs nothing and is not a Subscription. A free function is never switched off because
a Paid Plan was not ordered, has ended or is suspended.

3.3. **What a limit means.** Each limit in Annex A is checked by the Platform at the moment an
action would pass it (for example inviting a user, adding a person or creating a project). The
action is refused with a plain message and a link to the next Plan. Nothing is charged
automatically, and nothing already recorded is hidden, deleted or revoked because a limit is reached.

3.4. **“No fixed limit” is not “unlimited”.** Where Annex A says “no fixed limit”, no numeric
ceiling applies, but the Platform's general protections against abuse and overload (for example
request rate limits and intake throttles) still apply. They are not a plan feature and are not
sold.

3.5. **Only working functions are sold.** A Plan, or a function in a Plan, is offered and charged
for only once it works in the Platform and its limit is enforced. A function that does not work yet
is not part of the price.

3.6. **What the plan card shows.** Before payment the plan card and the payment page show the Plan
name, the price excluding VAT, the Billing Period and that the Subscription renews. If the plan card
and Annex A differ, Annex A prevails.

## 4. Ordering and acceptance

4.1. A Paid Plan is ordered in the Organization Account by a Billing Manager. A person without
billing authority cannot order.

4.2. Before the payment page opens, the person ordering must:
(a) tick a box accepting these terms, which names their version, with a link to the published text;
and
(b) tick a separate box confirming that the person may bind the organization and that the
organization buys as a business and not as a consumer.
The order button stays inactive until both boxes are ticked, and the Platform's server refuses the
order if either confirmation is missing or refers to a version other than the one in force.

4.3. **Record of acceptance.** Before any payment page is created, the Platform records: the
organization, the person who accepted, the Plan, the name and version of the terms, a fingerprint
(SHA-256) of the governing Lithuanian text of that version, the business confirmation, the
language of the page and the time. The record cannot be edited. If it cannot be stored, the order
does not proceed. The Customer's Billing Managers can view the record; the Provider keeps it as
evidence of the contract.

4.4. **Conclusion of the contract.** The contract for a Paid Plan is concluded when the Payment
Provider confirms the first payment of the Subscription. Before that nothing is owed.

4.5. Each version of these terms is dated and kept. The e-mail confirming the first payment names the
accepted version. The Customer can get its text by asking at the address in 15.10.

4.6. A change of Plan under section 8 is an order of the new Plan: before it, the person ordering
accepts the version of these terms in force at that time, in the same way as in 4.2, and the Platform
records it as in 4.3. Undoing a pending downgrade (8.6) needs no new acceptance.

## 5. Prices, billing and payment

5.1. Prices are stated in **euro (EUR)**, **per month** and **excluding VAT** (Annex A). VAT is dealt
with under section 6.

5.2. A Subscription is paid **monthly in advance**. The first Billing Period starts on the day of the
first payment, and each later payment is taken at the start of the next Billing Period. No trial
period is offered.

5.3. **Payment.** Payment is made through the Payment Provider's secure payment page, with the
payment methods it offers there (card at present). A payment method is always collected and is
charged automatically for each renewal. The Platform does not see or store card details.

5.4. **Invoices and receipts.** For each payment the Payment Provider issues an electronic invoice
on behalf of the Provider. The Customer receives:
(a) an e-mail confirming the payment, with a link to the invoice and receipt hosted by the Payment
Provider;
(b) access to the Organization Account's invoices in the billing section, for Billing Managers; and
(c) access to the Payment Provider's billing portal (“Manage subscription”), where invoices, payment
history and the payment method can be seen and changed.
Billing e-mails go to the billing e-mail given at payment, or, if none, to the organization's active
owners, in the owner's language where available.

5.5. At payment the Customer gives its company name, billing address and, where it has one, its VAT
or tax number. The Customer keeps them correct in the billing portal.

5.6. Amounts the Customer owes are payable without set-off. Late-payment interest is not charged;
the consequences of non-payment are those in section 11.

## 6. VAT

6.1. **Prices exclude VAT.** Any VAT due is added to the price on the invoice.

6.2. The VAT treatment depends on the Customer's country and VAT status at the time of the payment:
(a) **Customer established in Lithuania**: Lithuanian VAT at the rate then in force is added, whether
or not the Customer has a VAT number;
(b) **business Customer registered for VAT in another EU member state** that gives a valid VAT number:
no Lithuanian VAT is charged and the **reverse charge** applies; the Customer accounts for VAT in its
own country;
(c) **any other Customer**: VAT applies under the law in force at the time of the payment, according to
the Customer's country and status.

6.3. VAT is calculated at payment by the Payment Provider's tax service (Stripe Tax) from the billing
address and the VAT number the Customer gives. If VAT was calculated wrongly, the Provider corrects it
and issues a corrected invoice.

6.4. **The Customer's duty.** The Customer must give a correct and valid VAT number and billing
address and tell the Provider at once if either changes or the VAT number ceases to be valid. If
the reverse charge was applied on the basis of wrong or invalid information, the Customer pays the
VAT that should have been charged, and the Provider may issue a corrected invoice.

6.5. Each party bears its own other taxes.

## 7. Term and automatic renewal

7.1. A Subscription runs for one Billing Period and **renews automatically** for further Billing
Periods of one month at the then-current price of the same Plan, charged to the same payment method,
until it is cancelled under section 9.

7.2. **Renewal reminder.** About 7 days before a renewal the Provider sends a reminder to the billing
e-mail or the active owners.

7.3. Annual billing is not offered.

## 8. Upgrades and downgrades

8.1. A Billing Manager can move the Subscription from one Paid Plan to another in the Organization
Account. The Subscription stays one Subscription; the Customer is never billed for two Paid Plans
at the same time, and an organization that already has a Paid Plan cannot order a second one.

8.2. **Upgrade** (to a more expensive Plan) takes effect **immediately**. The difference for the rest
of the current Billing Period is calculated **pro rata** by the Payment Provider and added to the
**next invoice**; from the next Billing Period the price of the new Plan applies.

8.3. **Downgrade** (to a cheaper Paid Plan) takes effect at the **end of the current Billing
Period**. Until then the current Plan and its limits stay in force; no credit or refund is given for
the rest of the period.

8.4. **Moving to FREE** is a cancellation (section 9).

8.5. **Data on a downgrade.** Nothing is deleted, hidden or revoked when a Plan changes to a smaller
one or to FREE. If the organization is above a limit of its new Plan, what already exists stays, but
**only new additions** on that axis (for example a new user, person, project or file) are refused until it is back under the limit or on a larger Plan.

8.6. A plan change can be made only while the Subscription is active, not while a payment is
outstanding or a payment dispute (section 12) holds it. A Billing Manager can undo a pending downgrade
in the billing section before it takes effect.

## 9. Cancellation and termination

9.1. **By the Customer.** A Billing Manager can cancel the Subscription **at any time** in the billing
section (“Manage subscription”), or by writing to the address in 15.10. No reason is needed.

9.2. Cancellation takes effect at the **end of the current Billing Period**. Paid functions stay
available until then, nothing more is charged, and the organization then continues on FREE.

9.3. The cancellation and its end date are shown in the billing section, and an e-mail confirming it is
sent as stated in 5.4.

9.4. **By the Provider.** The Provider may end or suspend a Paid Plan with immediate effect by
written notice with the reason, if the Customer:
(a) materially breaches these terms or the Terms of Service (including section 15.1) and does not
remedy a remediable breach within 10 days of notice;
(b) gave a false business-customer confirmation (2.2, 2.3); or
(c) is insolvent or enters liquidation, to the extent the law allows termination on that ground.
Free functions continue under the Terms of Service unless the account itself is closed under them.

9.5. **Ending a Plan.** The Provider may stop offering a Plan with at least 30 days' notice; the
Subscription then ends at the end of the Billing Period in which the notice period expires, or the
Customer may move to another Plan.

9.6. On termination for the Customer's breach no refund is given for the current Billing Period
(section 10).

## 10. Refunds

10.1. **No refund for a started Billing Period.** Payments are not refunded, in whole or pro rata,
when the Customer cancels, downgrades or stops using the Platform. Paid functions stay available until
the end of the paid period (9.2).

10.2. An amount charged **by mistake, twice, or after the cancellation took effect** is always
refunded in full, to the payment method used.

10.3. A refund is also made where **mandatory law** requires one.

10.4. Refunds are made within 14 days of the decision to refund. When the money reaches the Customer
depends on the bank or card issuer. A refund does not by itself end or change the Subscription.

## 11. Failed payments

11.1. If a payment fails, the Payment Provider retries it automatically, and the Provider sends a
payment-failed e-mail with a link to the billing section, where the payment method can be updated,
and to the unpaid invoice.

11.2. **Grace period.** While the payment is outstanding and the Payment Provider is still retrying,
the paid functions stay available and the billing section shows that payment is due. The grace period
lasts up to **14 days** from the failed payment.

11.3. If the payment still fails when the retries end, the Subscription ends or becomes unpaid at the
Payment Provider, the paid functions stop, and the organization **returns to FREE**. Nothing is
deleted; section 8.5 applies. The Customer can order a Paid Plan again at any time.

11.4. Amounts that remain unpaid stay owed for the period in which paid functions were available.

## 12. Payment disputes and chargebacks

12.1. **Contact the Provider first.** Before opening a payment dispute (chargeback), the Customer
contacts the Provider at the address in 15.10, so that the issue can be resolved sooner. This does
not limit the Customer's statutory rights.

12.2. **While a dispute is open**, the paid functions of the organization are **suspended** and the
organization is treated as on FREE until the dispute is closed. The Provider answers the dispute
through the Payment Provider with the payment and usage evidence it holds.

12.3. If the dispute is closed **in the Provider's favour**, or closed with a warning only, the paid
functions are **restored** automatically.

12.4. If the dispute is closed **against the Provider** (the disputed amount is returned to the
Customer), the paid functions stay suspended, and the organization stays on FREE, until a **new
payment** for the Plan is made.

12.5. Suspension never deletes data and never switches off free functions (section 8.5 applies). The
Customer is told of the dispute, its outcome and the suspension by e-mail and in the billing section.

12.6. A chargeback opened without a valid reason after the service was provided is a breach of these
terms; the Provider may recover the disputed amount and the dispute fee charged by the Payment
Provider.

## 13. Service delivery and availability

13.1. The Provider provides the Platform as an online service, continuously developed. It may change,
improve or replace functions, provided that the functions listed for the Customer's Plan in Annex A
are not materially reduced during a paid Billing Period.

13.2. **Availability.** The Provider takes reasonable care to keep the Platform available and monitors
it continuously, but **does not commit to a specific availability or uptime**. Planned
maintenance is done, where possible, at times of low use. A service level is offered only in an
ENTERPRISE contract.

13.3. **Support** is given as stated in Annex A, through the channels named there:
(a) FREE: help pages in the product;
(b) START: support by e-mail, up to 30 minutes a month;
(c) BUSINESS: support by e-mail and in the in-app support conversation, up to 2.5 hours a month, onboarding included;
(d) PREMIUM: support by e-mail and in the in-app support conversation, and a **named contact**, up to 3
hours a month, with **priority**, meaning PREMIUM requests are handled before waiting requests of
other Plans. Priority is an order of handling, not a response time.
Requests are handled on Business Days. No response or resolution time is promised. When the included
time for a month is used, the Customer is told; further support that month is at the Provider's
discretion and is not charged automatically. Unused time does not carry over.

13.4. The Platform helps organizations find, present and coordinate labour-market opportunities with
a human operator involved. It does **not** guarantee that workers or work will be found, that a
contract will be concluded or that any business result will be achieved, and it does not create an
employment relationship.

## 14. Customer data

14.1. **Ownership.** Customer Data remains the Customer's. The Provider uses it only to provide the
Platform to the Customer, to keep it secure and to meet legal obligations, as described in the Privacy
Policy.
Each person's own work history, work journal, CV and confirmed experience belong to that person, not to
the Customer, and are not removed from the person when the Subscription or the person's relationship
with the Customer ends; the Customer keeps its own records. This does not limit erasure at the
person's own request or under the law (14.5).

14.2. **Personal data.** Personal data is processed under the GDPR and the Privacy Policy. To the extent
that the Customer itself decides the purposes of processing the personal data it enters, it is the
controller of that data, and the Provider processes it only to provide the Platform, on the Customer's
instructions given in the Platform, keeping it confidential and secure, and helps the Customer to
fulfil people's rights.

14.3. The Customer is responsible for having a lawful basis for the personal data it enters and for
the accuracy of the information it records. Information entered by workers, companies and other users,
and the contracts between them, are the responsibility of those who entered or concluded them; the
Platform shows who recorded the information and whether it was confirmed.

14.4. **After cancellation or downgrade**, Customer Data is not deleted. The organization keeps its
data, projects, work records and confirmations on FREE, subject to 8.5.

14.5. **Closing the account and deletion** follow the Terms of Service and the Privacy Policy.

14.6. **Export.** While the account is open, on any Plan, the Customer can export its records with the
export functions available in the product (at present: finance, work journal, timesheet and
institution report exports, and each person's own data export).

14.7. Payment card data is handled only by the Payment Provider.

## 15. General terms

15.1. **Acceptable use.** The Customer and its Authorised Users use the Platform under the Terms of
Service and the marketplace rules, and must not: use it unlawfully or to discriminate; enter data they
have no right to enter; attempt to bypass limits, security or plan checks; share accounts in order to
avoid a limit; resell or sublicense access, except where the agency tools of the Plan allow working
with client organizations; or overload the Platform by automated means beyond the connectors the
Platform provides.

15.2. **Suspension.** The Provider may suspend access in whole or in part, with prompt notice and the
reason, where needed to stop a serious breach of 15.1, a security threat or unlawful use. Suspension
lasts only as long as needed. Paid time lost through a justified suspension is not refunded.

15.3. **Liability.**
15.3.1. The Provider is liable for providing the paid services properly. The Provider's total
liability arising out of or in connection with Paid Plans, in contract, tort or otherwise, is limited
to the amounts the Customer paid for Paid Plans in the **12 months** before the event giving rise to
the claim.
15.3.2. The Provider is not liable for indirect or consequential loss, lost profit, lost revenue, lost
contracts or loss of goodwill.
15.3.3. Liability is not limited or excluded for damage caused intentionally or by gross negligence,
for harm to life or health, or where the law forbids limiting it (Civil Code Art. 6.252).
15.3.4. The Provider is not liable for failures of third parties it does not control (for example the
Payment Provider, e-mail or internet providers), but acts to reduce their effect and informs the
Customer.

15.4. **Indemnity.** The Customer indemnifies the Provider against third-party claims, fines and
reasonable costs arising from Customer Data the Customer had no right to enter, or from the Customer's
breach of 15.1 or of data protection law.

15.5. **Intellectual property.** The Platform, its software, content and brand remain the property of
their owner (see 1.5). The Customer receives a non-exclusive, non-transferable right to use the Platform
for its own business during the Subscription, within its Plan. Feedback the Customer gives may be used
freely to improve the Platform.

15.6. **Confidentiality.** Each party keeps confidential the non-public information of the other it
receives under the contract (including Customer Data and commercial terms of an ENTERPRISE contract),
uses it only for the contract, and discloses it only to those who need it and are bound by
confidentiality, or where the law requires. This lasts for 3 years after the contract ends, and for
trade secrets and personal data for as long as they remain such.

15.7. **Changes to these terms and prices.**
15.7.1. The Provider gives notice of a **price increase**, of a reduction of a Plan's functions or
limits, or of another change to these terms that is unfavourable to the Customer, by e-mail and in the
Organization Account at least **30 days** before it takes effect.
15.7.2. A new price applies only from the first Billing Period that starts after the change takes
effect. A period already paid is not changed.
15.7.3. A Customer that does not agree may cancel before the change takes effect, without extra cost
(section 9). If it does not cancel, the change applies from the next Billing Period.
15.7.4. A price reduction, a higher limit, a new function or a change required by law may take effect
at once; notice is given as early as possible.
15.7.5. Each version of these terms has a dated version identifier and a fingerprint of the governing
Lithuanian text. Continuing a Subscription after a
change has taken effect is acceptance of the new version.

15.8. **Force majeure.** Neither party is liable for failure caused by circumstances beyond its
reasonable control within the meaning of Civil Code Art. 6.212.

15.9. **Governing law and disputes.** The contract is governed by the law of the Republic of
Lithuania. The parties first try to settle a dispute by negotiation. A dispute not settled within 30
days is resolved by the competent court of the Republic of Lithuania according to the Provider's
registered office.

15.10. **Notices and complaints.** Notices to the Customer are sent to the billing e-mail or the
e-mails of the organization's active owners and shown in the Organization Account. Notices,
complaints and payment questions to the Provider are sent in writing to **info@labourmarket.ai**. A
complaint gives the organization's name, the account e-mail, what happened and what is asked. Receipt
is acknowledged within 2 Business Days and a reply is given within 14 days.

15.11. **Language.** These terms are published in Lithuanian and in other platform languages. If they
differ, the **Lithuanian text prevails**.

15.12. **Other provisions.** The Customer may not assign the contract without the Provider's written
consent; the Provider may assign it to a successor of its business with notice. If a provision is
invalid, the rest remains in force and the invalid provision is replaced by a valid one closest to its
purpose. These terms, with the documents in 1.4, are the entire agreement on Paid Plans.

---

## Annex A — Plans, prices and limits

Prices per month, in EUR, **excluding VAT**. “Users” = active members plus pending invitations.
“People” = active or paused worker links, pending worker invitations and people in the organization's
list not yet linked to an account. “Projects” = projects that are not completed. 1 GB = 10⁹ bytes.

### Part 1 — Plans on sale

| | FREE | START | BUSINESS | PREMIUM | ENTERPRISE |
|---|---|---|---|---|---|
| **Price / month, excl. VAT** | €0 | **€95** | **€495** | **€995** | by contract |
| **Open work needs at a time** | 1 | no fixed limit | no fixed limit | no fixed limit | by contract |
| **Users** | no plan limit | 5 | 25 | 100 | by contract |
| **People managed** | no plan limit | 50 | 500 | 2,000 | by contract |
| **Open projects** | no plan limit | 10 | 100 | 1,000 | by contract |
| **File storage** | fair-use limit set by the Provider | 5 GB | 50 GB | 150 GB | by contract |
| **Search, matching, contact, messaging, offers, bookings, projects, work journal, readiness** | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Reports and CSV export** | ✓ (as available in the product) | ✓ | ✓ | ✓ | ✓ |
| **Agency tools** (inviting client organizations, offering workers to clients, client needs) | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Support** | help pages | e-mail, up to 30 min / month | 2.5 h / month incl. onboarding | 3 h / month, priority, named contact | by contract |
| **Billing** | — | monthly in advance, auto-renewal | monthly in advance, auto-renewal | monthly in advance, auto-renewal | by contract |

Notes:
1. FREE keeps everything it could do before Paid Plans existed; it has no plan limit on users, people
   or projects.
2. The agency tools are in every Plan, without a limit on the number of clients. What the agency's own
   organization holds counts towards its Plan's other limits as usual.
3. A permanent courtesy arrangement granted by the Provider to a specific organization is not a Paid
   Plan and is outside these terms.

### Part 2 — How limits behave

- Reaching a limit refuses only the action that would pass it (3.3, 8.5).
- If the Platform cannot read the current count for a numeric limit, the action is refused rather than
  allowed; it can be retried.
`,
};
