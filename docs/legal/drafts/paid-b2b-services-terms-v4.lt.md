# LabourMarket.ai mokamų B2B paslaugų sąlygos — 4 versija (JUODRAŠTIS)

> **JUODRAŠTIS TEISININKO IR BUHALTERIO PERŽIŪRAI. NEPUBLIKUOTI.**
> Svetainėje nerodomas, į `messages/*.json` neįtrauktas, jokio kodo nekeičia ir jokio mokėjimo
> neįjungia. Darbo įrašas OI-192. Siūlomas versijos identifikatorius publikavimo metu:
> `2026-12-09.v4` (užsakymo metu vis dar įrašoma pataisyta v3 juodraščio versija `2026-12-09.v3.1-draft` (OI-193),
> nurodyta `apps/web/lib/billing/paid-terms-core.ts`; v4 versija ten įrašoma tik publikuojant
> teisininko patvirtintą tekstą).
>
> - **Lietuviškas tekstas yra viršesnis.** Angliškas tekstas (`paid-b2b-services-terms-v4.en.md`)
>   sako tą patį, numeracija sutampa.
> - Pakeičia v3 juodraštį (`paid-services-terms-draft-v1.lt.md` / `.en.md`). Kas pakeista — dokumento
>   pabaigoje.
> - Parašyta pagal produktą **tokį, koks sukurtas**: `main` @ `0135baac5a` ir atviri PR #4042
>   (piloto leidimas panaikintas), #4043 (ribos), #4044 (BUSINESS / PREMIUM ir plano keitimas),
>   #4045 (atsiskaitymo laiškai, ginčo sustabdymas), #4046 (sąlygų priėmimas), #4047 (agentūros
>   įrankiai, saugykla, prioritetinė pagalba) ir #2704 (sąskaitos paskyroje). Jei kuris nors iš jų
>   nebus sujungtas publikavimo metu, atitikties lentelė
>   (`paid-b2b-services-terms-v4-consistency.md`) parodo, kuris punktas būtų netikslus.
> - Žymės: **[TEISININKAS: …]** reikia teisinio vertinimo; **[TEISININKAS/BUHALTERIS: …]** mokesčių
>   ar apskaitos vertinimo; **[SAVININKO SPRENDIMAS: …]** dar nepriimtas verslo sprendimas.
> - Teisės aktų nuorodos orientacinės; jas turi patikrinti teisininkas.

---

## 1. Šalys ir sąvokos

1.1. **Paslaugų teikėjas.** UAB „Nonstop Group“, įmonės kodas 302676973, PVM mokėtojo kodas
LT100010790613, registruota buveinė Mūšos g. 2C, Aukštikalnių k., LT-39103 Pasvalio r. sav., Lietuva
(toliau — **Teikėjas**). Šie duomenys sutampa su nurodytais platformos Naudojimo sąlygose.
**[TEISININKAS: publikavimo dieną patikrinti duomenis Juridinių asmenų registre.]**

1.2. **Klientas.** Juridinis asmuo arba fizinis asmuo, veikiantis savo verslo, prekybos, amato ar
profesijos tikslais, kurio organizacijos paskyra užsako Mokamą planą (toliau — **Klientas**).

1.3. **Sąvokos.**
- **Platforma** — LabourMarket.ai paslauga adresu labourmarket.ai ir jos programos, jungtys ir
  sąsajos.
- **Naudojimo sąlygos** — bendrosios platformos sąlygos, paskelbtos adresu `/legal/terms`.
- **Privatumo politika** — platformos privatumo politika, paskelbta adresu `/legal/privacy`.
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
**[TEISININKAS: patvirtinti, kad vartotojų teisės netaikymas galioja tik B2B skirtam pasiūlymui
pagal Civilinio kodekso nuostatas dėl vartojimo ir nuotolinių sutarčių, ir kad melagingas B2B
patvirtinimas leidžia Teikėjui nutraukti sutartį; nuspręsti, ar vis dar reikia rodyti kokį nors
vartotojams skirtą tekstą.]**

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
mokestis tik tada, kai funkcija Platformoje veikia ir jos riba užtikrinama. Suplanuota, bet dar
neveikianti funkcija plano kortelėje pažymima kaip „netrukus“ arba nerodoma ir į kainą neįeina
(A priedo 3 dalis).

3.6. **Ką rodo plano kortelė.** Prieš apmokėjimą plano kortelėje ir mokėjimo puslapyje parodomas
Plano pavadinimas, kaina be PVM, Atsiskaitymo laikotarpis ir tai, kad Prenumerata atsinaujina. Jei
plano kortelė ir A priedas skiriasi, viršenybę turi A priedas.

## 4. Užsakymas ir sąlygų priėmimas

4.1. Mokamą planą Organizacijos paskyroje užsako Atsiskaitymų valdytojas. Asmuo, neturintis teisės
valdyti atsiskaitymų, užsakyti negali.

4.2. Prieš atidarant mokėjimo puslapį, užsakantis asmuo privalo:
a) pažymėti langelį, kuriuo priima šias sąlygas ir kuriame nurodyta sąlygų versija (pvz., „Sutinku su
Mokamų paslaugų sąlygomis (versija 2026-12-09.v4)“), su nuoroda į paskelbtą tekstą; ir
b) pažymėti atskirą langelį, patvirtinantį, kad perkama verslo tikslais, o ne kaip vartotojui.
Užsakymo mygtukas neaktyvus, kol nepažymėti abu langeliai, o Platformos serveris užsakymą atmeta, jei
kurio nors patvirtinimo trūksta arba jis nurodo kitą nei galiojanti versiją.

4.3. **Priėmimo įrašas.** Prieš sukuriant bet kokį mokėjimo puslapį, Platforma įrašo: organizaciją,
priėmusį asmenį, Planą, sąlygų pavadinimą ir versiją, tos versijos viršesnio lietuviško teksto
kontrolinę sumą (SHA-256), verslo kliento patvirtinimą, puslapio kalbą ir laiką. Įrašo keisti
negalima. Jei įrašo išsaugoti nepavyksta, užsakymas nevykdomas. Kliento Įgalioti naudotojai įrašą
gali peržiūrėti; Teikėjas jį saugo kaip sutarties įrodymą.

4.4. **Sutarties sudarymas.** Mokamo plano sutartis sudaroma, kai Mokėjimų paslaugų teikėjas
patvirtina pirmąjį Prenumeratos mokėjimą. Iki tol nieko nemokėtina.
**[TEISININKAS: patvirtinti sutarties sudarymo momentą (akceptas apmokant) ir kad pažymėtas
langelis kartu su išsaugotu įrašu atitinka B2B elektroninės sutarties formos reikalavimus.]**

4.5. Kiekviena šių sąlygų versija turi datą ir yra saugoma. Kliento priimta versija lieka jam
prieinama paskelbtame versijų archyve.
**[SAVININKO SPRENDIMAS: v3 žadėjo pirkėjui el. paštu išsiųsti priimtą versiją; tai nesukurta.
Arba sukurti, arba palikti šį punktą (tik archyvas).]**

4.6. Plano keitimas pagal 8 skyrių atliekamas pagal keitimo metu galiojančią šių sąlygų versiją.
**[SAVININKO SPRENDIMAS: plano keitimo maršrutas (#4044) neprašo ir neįrašo naujo sąlygų
priėmimo; nuspręsti, ar turi; žr. atitikties lentelę.]**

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
**[TEISININKAS/BUHALTERIS: patvirtinti, kad Mokėjimų paslaugų teikėjo sąskaita su Teikėjo PVM
mokėtojo kodu atitinka Lietuvos sąskaitų faktūrų reikalavimus ir i.SAF ataskaitas.]**

5.5. Apmokėdamas Klientas nurodo įmonės pavadinimą, atsiskaitymo adresą ir, jei turi, PVM ar mokesčių
mokėtojo kodą. Klientas atsiskaitymų portale užtikrina, kad jie būtų teisingi.

5.6. Kliento mokėtinos sumos mokamos be įskaitymo. Delspinigiai neskaičiuojami; nesumokėjimo
pasekmės nurodytos 11 skyriuje.
**[TEISININKAS: patvirtinti, ar vietoj to turėtų būti pasiliekama teisė į įstatyminius palūkanas
už pavėluotus mokėjimus komerciniuose sandoriuose.]**

## 6. PVM

6.1. **Kainos nurodytos be PVM.** Mokėtinas PVM pridedamas prie kainos sąskaitoje.

6.2. PVM taikymas priklauso nuo Kliento šalies ir PVM statuso mokėjimo metu:
a) **Lietuvoje įsisteigusiam Klientui** pridedamas Lietuvos PVM taikomu tarifu (šio juodraščio dieną
21 %), nepriklausomai nuo to, ar Klientas turi PVM mokėtojo kodą;
b) **kitoje ES valstybėje narėje PVM mokėtoju įregistruotam Klientui**, nurodžiusiam galiojantį PVM
mokėtojo kodą, Lietuvos PVM neskaičiuojamas ir taikomas **atvirkštinis apmokestinimas**; PVM
Klientas apskaito savo šalyje;
c) **bet kuriam kitam Klientui** (ES verslui be galiojančio PVM mokėtojo kodo ar verslui už ES ribų):
**[TEISININKAS/BUHALTERIS: PVM sprendimo dokumentas šį klausimą palieka atvirą; nurodyti PVM
taikymą ES verslui be PVM mokėtojo kodo ir ne ES klientams.]**

6.3. PVM mokėjimo metu apskaičiuoja Mokėjimų paslaugų teikėjo mokesčių paslauga (Stripe Tax) pagal
Kliento nurodytą atsiskaitymo adresą ir PVM mokėtojo kodą. Jei mokesčių paslauga negali patikimai
nustatyti taikymo arba PVM mokėtojo kodas dar nepatikrintas, vien tuo pagrindu lengvata netaikoma:
sandorį peržiūri Teikėjas.
**[TEISININKAS/BUHALTERIS: pagal 2026-10-23 savininko PVM sprendimą (A variantas, sąlyginis) ir
2026-11-30 savininko sprendimą Nr. 4 mokesčių paslauga lieka išjungta, kol buhalteris patvirtins
modelį ir Teikėjo Lietuvos PVM registracija bus įvesta Stripe. Šį skyrių galima publikuoti tik po to,
kai tikras (LIVE) mokėjimas bus įvykdytas su teisinga PVM eilute; iki tol jokiame viešame
puslapyje negalima nurodyti, kaip skaičiuojamas PVM.]**

6.4. **Kliento pareiga.** Klientas privalo nurodyti teisingą ir galiojantį PVM mokėtojo kodą ir
atsiskaitymo adresą ir nedelsdamas pranešti Teikėjui, jei kuris nors iš jų pasikeičia arba PVM
mokėtojo kodas nustoja galioti. Jei atvirkštinis apmokestinimas buvo pritaikytas remiantis klaidinga
ar negaliojančia informacija, Klientas sumoka PVM, kuris turėjo būti apskaičiuotas, o Teikėjas gali
išrašyti patikslintą sąskaitą.
**[TEISININKAS/BUHALTERIS: patvirtinti patikslintos sąskaitos mechanizmą ir jo terminą.]**

6.5. Kitus mokesčius kiekviena šalis moka pati. Į kainas neįskaičiuotas joks prie šaltinio
išskaičiuojamas mokestis; jei Klientas pagal įstatymą privalo jį išskaičiuoti, jis sumoka tiek, kad
Teikėjas gautų visą kainą. **[TEISININKAS/BUHALTERIS: patvirtinti, ar ne ES klientams reikia tokios
padidinimo (gross-up) sąlygos.]**

## 7. Terminas ir automatinis atnaujinimas

7.1. Prenumerata galioja vieną Atsiskaitymo laikotarpį ir **atsinaujina automatiškai** kitiems vieno
mėnesio Atsiskaitymo laikotarpiams tuo metu galiojančia to paties Plano kaina, nuskaičiuojant ta
pačia mokėjimo priemone, kol nutraukiama pagal 9 skyrių.

7.2. **Priminimas apie atnaujinimą.** Prieš atnaujinimą Teikėjas siunčia priminimo laišką
atsiskaitymo el. pašto adresu arba aktyviems savininkams. **[SAVININKO SPRENDIMAS: priminimas
siunčiamas tik tada, kai Stripe paskyroje įjungti artėjančio atnaujinimo įvykiai; pasirinkti, kiek
dienų prieš atnaujinimą, ir tai įrašyti čia.]**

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
toje srityje **atmetami tik nauji papildymai** (pvz., naujas naudotojas, asmuo ar projektas, naujas
agentūros veiksmas ar naujas failas), kol organizacija vėl tilps į ribą arba pereis į didesnį Planą.

8.6. Planą keisti galima tik tada, kai Prenumerata aktyvi (ne tada, kai yra nesumokėtas mokėjimas).
Laukiantį plano sumažinimą galima atšaukti, kreipusis į Teikėją, kol jis neįsigaliojo.
**[SAVININKO SPRENDIMAS: produkte nėra savitarnos būdo atšaukti laukiantį plano sumažinimą (#4044,
žinomas apribojimas); nuspręsti, ar jį sukurti.]**

## 9. Nutraukimas

9.1. **Kliento iniciatyva.** Atsiskaitymų valdytojas gali nutraukti Prenumeratą **bet kada**
atsiskaitymo skiltyje („Valdyti prenumeratą“) arba parašęs 15.10 punkte nurodytu adresu. Priežasties
nurodyti nereikia.

9.2. Nutraukimas įsigalioja **einamojo Atsiskaitymo laikotarpio pabaigoje**. Iki tol mokamos funkcijos
lieka prieinamos, daugiau nieko nenuskaičiuojama, o po to organizacija toliau naudojasi planu FREE.
**[SAVININKO SPRENDIMAS: nutraukimo būdas (laikotarpio pabaigoje, ne iš karto) nustatomas Stripe
klientų portalo nustatymuose, ne kode; patvirtinti, kad nustatyta „atsiskaitymo laikotarpio
pabaigoje“.]**

9.3. Nutraukimas ir jo įsigaliojimo data rodomi atsiskaitymo skiltyje.
**[SAVININKO SPRENDIMAS: v3 žadėjo nutraukimo patvirtinimą el. paštu; Platforma tokio laiško
nesiunčia. Arba įjungti Mokėjimų paslaugų teikėjo nutraukimo laišką, arba jį sukurti, arba palikti šį
punktą tokį, koks yra.]**

9.4. **Teikėjo iniciatyva.** Teikėjas gali nedelsdamas nutraukti ar sustabdyti Mokamą planą, raštu
pranešęs ir nurodęs priežastį, jei Klientas:
a) iš esmės pažeidžia šias sąlygas ar Naudojimo sąlygas (įskaitant 15.1 punktą) ir pašalinamo
pažeidimo nepašalina per 10 dienų nuo pranešimo;
b) pateikė melagingą verslo kliento patvirtinimą (2.2, 2.3 punktai); arba
c) yra nemokus ar likviduojamas, kiek įstatymas leidžia nutraukti sutartį tokiu pagrindu.
Nemokamos funkcijos toliau veikia pagal Naudojimo sąlygas, nebent pagal jas uždaroma pati paskyra.
**[TEISININKAS: patvirtinti pagrindus, pažeidimo pašalinimo terminą ir nemokumo pagrindą.]**

9.5. **Plano nutraukimas.** Teikėjas gali nustoti siūlyti Planą, pranešęs ne vėliau kaip prieš 30 dienų;
tada Prenumerata baigiasi Atsiskaitymo laikotarpio, kuriame baigiasi įspėjimo terminas, pabaigoje,
arba Klientas gali pereiti į kitą Planą. **[SAVININKO SPRENDIMAS: patvirtinti 30 dienų terminą.]**

9.6. Nutraukus sutartį dėl Kliento pažeidimo, už einamąjį Atsiskaitymo laikotarpį negrąžinama
(10 skyrius).

## 10. Grąžinimai

10.1. **Už prasidėjusį Atsiskaitymo laikotarpį negrąžinama.** Klientui nutraukus, sumažinus planą ar
nustojus naudotis Platforma, mokėjimai negrąžinami nei visi, nei proporcingai. Mokamos funkcijos lieka
prieinamos iki apmokėto laikotarpio pabaigos (9.2 punktas).

10.2. Suma, nuskaičiuota **per klaidą, dvigubai arba nutraukimui jau įsigaliojus**, visada grąžinama
visa, ta pačia mokėjimo priemone.

10.3. Grąžinama taip pat tada, kai to reikalauja **privalomos teisės normos**.

10.4. **Teikėjo kaltė.** Jei dėl Teikėjo kaltės mokamos funkcijos nebuvo prieinamos didelę
Atsiskaitymo laikotarpio dalį, Teikėjas grąžina ar įskaito atitinkamą kainos dalį.
**[SAVININKO SPRENDIMAS: v3 nustatė „negrąžinama, išskyrus įstatymą ar mokėjimo klaidą“; šis
grąžinimas dėl Teikėjo kaltės yra siūlomas papildymas. Nuspręsti, ar jį palikti, ir jei taip — ribą
(pvz., daugiau nei 3 dienos iš eilės).]**

10.5. Grąžinama per 14 dienų nuo sprendimo grąžinti. Kada lėšos pasieks Klientą, priklauso nuo banko
ar kortelės išdavėjo. Grąžinimas pats savaime Prenumeratos nenutraukia ir nekeičia.

## 11. Nepavykę mokėjimai

11.1. Nepavykus mokėjimui, Mokėjimų paslaugų teikėjas automatiškai bando jį nuskaičiuoti pakartotinai,
o Teikėjas išsiunčia laišką apie nepavykusį mokėjimą su nuoroda į atsiskaitymo skiltį, kurioje galima
atnaujinti mokėjimo priemonę, ir į neapmokėtą sąskaitą.

11.2. **Malonės laikotarpis.** Kol mokėjimas neatliktas ir Mokėjimų paslaugų teikėjas dar bando jį
nuskaičiuoti, mokamos funkcijos lieka prieinamos, o atsiskaitymo skiltyje rodoma, kad reikia sumokėti.
Malonės laikotarpis trunka iki **[N] dienų** nuo nepavykusio mokėjimo.
**[SAVININKO SPRENDIMAS — VIETOS ŽYMĖ, UŽPILDYTI PRIEŠ PUBLIKAVIMĄ: [N] pakeisti Stripe paskyroje
nustatyto pakartotinių bandymų grafiko dienų skaičiumi. Platforma šios trukmės nenustato; mokamos
funkcijos lieka tol, kol Stripe dar bando nuskaičiuoti. [N] turi sutapti su Stripe nustatymu.]**

11.3. Jei pakartotiniams bandymams pasibaigus mokėjimas vis tiek nepavyksta, Prenumerata pas Mokėjimų
paslaugų teikėją baigiasi arba tampa neapmokėta, mokamos funkcijos sustabdomos, o organizacija
**grįžta į planą FREE**. Niekas neištrinama; taikomas 8.5 punktas. Klientas bet kada gali vėl
užsisakyti Mokamą planą.

11.4. Nesumokėtos sumos lieka mokėtinos už laikotarpį, kai mokamos funkcijos buvo prieinamos.
**[TEISININKAS: patvirtinti, ar reikalauti nesumokėtos sumos už malonės laikotarpį, ar jos atsisakyti;
priklausomai nuo nustatymų Mokėjimų paslaugų teikėjas neapmokėtą sąskaitą gali anuliuoti.]**

## 12. Mokėjimo ginčai (chargeback)

12.1. **Pirmiausia kreiptis į Teikėją.** Prieš inicijuodamas mokėjimo ginčą ar mokėjimo atšaukimą
(chargeback) savo banke ar pas kortelės išdavėją, Klientas privalo kreiptis į Teikėją 15.10 punkte
nurodytu adresu ir suteikti jam protingą galimybę (ne mažiau kaip 10 Darbo dienų) išspręsti klausimą.
**[TEISININKAS: patvirtinti, kad ši pareiga verslo klientui vykdytina, ir kokios pasekmės ją
ignoravus.]**

12.2. **Kol ginčas atviras**, organizacijos mokamos funkcijos **sustabdomos** ir organizacijai iki
ginčo užbaigimo taikomas planas FREE. Teikėjas į ginčą atsako per Mokėjimų paslaugų teikėją,
pateikdamas turimus mokėjimo ir naudojimo įrodymus.

12.3. Jei ginčas užbaigiamas **Teikėjo naudai** arba užbaigiamas tik įspėjimu, mokamos funkcijos
**atkuriamos** automatiškai.

12.4. Jei ginčas užbaigiamas **ne Teikėjo naudai** (ginčijama suma grąžinama Klientui), mokamos
funkcijos lieka sustabdytos, o organizacijai taikomas planas FREE, kol už Planą bus atliktas **naujas
mokėjimas**. **[TEISININKAS: patvirtinti šią taisyklę; ji keičia v3 10.3 punktą, kuriame buvo
nurodyta, kad funkcijos atkuriamos ginčą išsprendus pirkėjo naudai.]**

12.5. Sustabdymas niekada neištrina duomenų ir neišjungia nemokamų funkcijų (taikomas 8.5 punktas).
Apie ginčą, jo baigtį ir sustabdymą Klientas informuojamas el. paštu ir atsiskaitymo skiltyje.

12.6. Mokėjimo atšaukimas, inicijuotas be pagrįstos priežasties po to, kai paslauga suteikta, yra šių
sąlygų pažeidimas; Teikėjas gali išieškoti ginčytą sumą ir Mokėjimų paslaugų teikėjo nuskaičiuotą
ginčo mokestį. **[TEISININKAS: patvirtinti.]**

## 13. Paslaugų teikimas ir prieinamumas

13.1. Teikėjas teikia Platformą kaip nuolat tobulinamą internetinę paslaugą. Jis gali keisti,
tobulinti ar pakeisti funkcijas, jei per apmokėtą Atsiskaitymo laikotarpį iš esmės nesumažinamos
Kliento Planui A priede nurodytos funkcijos.

13.2. **Prieinamumas.** Teikėjas protingai rūpinasi, kad Platforma būtų prieinama, ir nuolat ją
stebi, tačiau **neprisiima jokio prieinamumo ar veikimo laiko įsipareigojimo** ir paslaugų lygio.
Planiniai darbai, kai įmanoma, atliekami mažo naudojimo metu. Paslaugų lygis siūlomas tik ENTERPRISE
sutartyje.

13.3. **Pagalba** teikiama, kaip nurodyta A priede, šiais kanalais:
a) FREE: pagalbos puslapiai produkte;
b) START: el. laiškas pagalbos pašto dėžutei, iki 30 minučių per mėnesį;
c) BUSINESS: pagalbos pašto dėžutė ir pagalbos pokalbis produkte, iki 2,5 valandos per mėnesį,
įskaitant pradinį įvedimą;
d) PREMIUM: pagalbos pašto dėžutė, pagalbos pokalbis produkte ir **paskirtas kontaktinis asmuo**, iki
3 valandų per mėnesį, **prioritetine tvarka**, t. y. PREMIUM užklausos nagrinėjamos anksčiau už
laukiančias kitų Planų užklausas. Prioritetas reiškia nagrinėjimo eilę, ne atsakymo terminą.
Užklausos nagrinėjamos Darbo dienomis. Atsakymo ar išsprendimo terminas nežadamas. Išnaudojus
mėnesiui įskaičiuotą laiką, Klientas apie tai informuojamas; tolesnė pagalba tą mėnesį teikiama
Teikėjo nuožiūra ir automatiškai neapmokestinama. Neišnaudotas laikas neperkeliamas.
**[SAVININKO SPRENDIMAS: pagalbos pašto dėžutės adresas; ar neišnaudotas laikas perkeliamas
(siūloma: ne).]**

13.4. Platforma padeda organizacijoms rasti, pristatyti ir koordinuoti darbo rinkos galimybes,
dalyvaujant žmogui operatoriui. Ji **negarantuoja**, kad bus surasti darbuotojai ar darbas, kad bus
sudaryta sutartis ar pasiektas koks nors verslo rezultatas, ir nesukuria darbo santykių.

## 14. Kliento duomenys

14.1. **Nuosavybė.** Kliento duomenys lieka Kliento. Teikėjas juos naudoja tik Platformai Klientui
teikti, jos saugumui užtikrinti ir teisinėms pareigoms vykdyti, kaip aprašyta Privatumo politikoje.

14.2. **Asmens duomenys.** Kai Klientas įveda kitų asmenų (pvz., savo darbuotojų, brigados narių ar
kandidatų) asmens duomenis, šalių vaidmenys ir pareigos nustatomi duomenų tvarkymo sąlygose.
**[TEISININKAS: `main` šakoje klientams skirta duomenų tvarkymo sutartis (BDAR 28 str.)
nepaskelbta; subjektų vaidmenų matricoje UAB „Nonstop Group“ nurodyta kaip platformos profilių
duomenų valdytoja. Nustatyti kiekvienos šalies vaidmenį organizacijos įvedamiems Kliento duomenims
(valdytojas / tvarkytojas ar bendri valdytojai), parengti DTS ir šį punktą pakeisti nuoroda į ją.]**
Iki tol taikoma Privatumo politika.

14.3. Klientas atsako už tai, kad turėtų teisėtą pagrindą įvedamiems asmens duomenims, ir už savo
įrašomos informacijos tikslumą. Už darbuotojų, įmonių ir kitų naudotojų pateiktą informaciją ir jų
tarpusavio sutartis atsako jas pateikę ar sudarę asmenys; Platforma rodo, kas informaciją įrašė ir ar
ji buvo patvirtinta.

14.4. **Nutraukus Prenumeratą ar sumažinus planą** Kliento duomenys neištrinami. Organizacija plane
FREE išsaugo savo duomenis, projektus, darbo įrašus ir patvirtinimus, taikant 8.5 punktą.

14.5. **Paskyros uždarymas ir ištrynimas** vyksta pagal Naudojimo sąlygas, Privatumo politiką ir
platformos duomenų ištrynimo puslapį. **[TEISININKAS: saugojimo matrica dar yra juodraštis; nurodyti,
kiek laiko saugomi uždarytos organizacijos paskyros duomenys, ir ištrynimo tvarką.]**

14.6. **Eksportas.** Kol paskyra atidaryta, bet kuriame Plane Klientas gali eksportuoti savo įrašus
produkte esančiomis eksporto funkcijomis (šiuo metu: finansų, darbo žurnalo, darbo laiko žiniaraščių
ir institucijos ataskaitos eksportas bei kiekvieno asmens savo duomenų eksportas). **[SAVININKO
SPRENDIMAS: vieno pilno organizacijos duomenų eksporto nėra; nuspręsti, ar jis žadamas.]**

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
**[TEISININKAS: patvirtinti ribą, išimtis ir jų galiojimą pagal Lietuvos teisę.]**

15.4. **Žalos atlyginimas trečiųjų asmenų reikalavimams.** Klientas atlygina Teikėjui trečiųjų asmenų
reikalavimus, baudas ir pagrįstas išlaidas, kylančias iš Kliento duomenų, kurių Klientas neturėjo
teisės įvesti, arba iš Kliento padaryto 15.1 punkto ar duomenų apsaugos teisės pažeidimo.
**[TEISININKAS: patvirtinti apimtį ir tvarką (pranešimas, gynybos kontrolė).]**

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
dienų** iki jo įsigaliojimo. **[SAVININKO SPRENDIMAS: 30 dienų ar ilgesnis terminas.]**
15.7.2. Nauja kaina taikoma tik nuo pirmojo Atsiskaitymo laikotarpio, prasidedančio po pakeitimo
įsigaliojimo. Jau apmokėtas laikotarpis nekeičiamas.
15.7.3. Nesutinkantis Klientas gali nutraukti Prenumeratą iki pakeitimo įsigaliojimo be papildomų
išlaidų (9 skyrius). Jei nenutraukia, pakeitimas taikomas nuo kito Atsiskaitymo laikotarpio.
15.7.4. Kainos sumažinimas, didesnė riba, nauja funkcija ar įstatymo reikalaujamas pakeitimas gali
įsigalioti iš karto; apie tai pranešama kuo anksčiau.
15.7.5. Kiekviena šių sąlygų versija turi datuotą versijos identifikatorių ir viršesnio lietuviško
teksto kontrolinę sumą; ankstesnės versijos lieka prieinamos archyve. Prenumeratos tęsimas po pakeitimo
įsigaliojimo reiškia naujos versijos priėmimą. **[TEISININKAS: patvirtinti, ar pakanka tylaus
sutikimo tęsiant naudojimą, ar nauja versija turi būti priimta pažymint langelį kito atnaujinimo
metu.]**

15.8. **Nenugalima jėga.** Nė viena šalis neatsako už neįvykdymą dėl aplinkybių, kurių ji negalėjo
protingai kontroliuoti, kaip apibrėžta CK 6.212 straipsnyje.

15.9. **Taikoma teisė ir ginčai.** Sutarčiai taikoma Lietuvos Respublikos teisė. Šalys pirmiausia
siekia ginčą išspręsti derybomis. Per 30 dienų neišspręstas ginčas sprendžiamas kompetentingame
Lietuvos Respublikos teisme pagal Teikėjo registruotos buveinės vietą. **[TEISININKAS: patvirtinti
teismingumo sąlygą (Naudojimo sąlygose nurodyta „kompetentingi Lietuvos teismai“; nuspręsti, ar
nurodyti konkretų teismą, pvz., pagal Teikėjo buveinę, ar Vilniaus).]**

15.10. **Pranešimai ir pretenzijos.** Pranešimai Klientui siunčiami atsiskaitymo el. pašto adresu
arba aktyvių organizacijos savininkų el. pašto adresais ir rodomi Organizacijos paskyroje. Pranešimai,
pretenzijos ir mokėjimų klausimai Teikėjui siunčiami raštu adresu **[SAVININKO SPRENDIMAS:
atsiskaitymų pašto dėžutė; v3 naudojo bendrą platformos pašto dėžutę]**. Pretenzijoje nurodomas
organizacijos pavadinimas, paskyros el. paštas, kas įvyko ir ko prašoma. Gavimas patvirtinamas per
**[SAVININKO SPRENDIMAS: 2 Darbo dienas]**, atsakymas pateikiamas per **[SAVININKO SPRENDIMAS:
14 / 30 dienų]**.

15.11. **Kalba.** Šios sąlygos skelbiamos lietuvių ir kitomis platformos kalbomis. Jei tekstai
skiriasi, **vadovaujamasi lietuvišku tekstu**. **[TEISININKAS: patvirtinti.]**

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
| **Agentūros įrankiai** (klientų organizacijų kvietimas, darbuotojų siūlymas klientams, klientų poreikiai) | — | — | ✓ | ✓ | ✓ |
| **Pagalba** | pagalbos puslapiai | el. paštas, iki 30 min. per mėn. | 2,5 val. per mėn., įskaitant įvedimą | 3 val. per mėn., prioritetas, paskirtas kontaktinis asmuo | pagal sutartį |
| **Atsiskaitymas** | — | kas mėnesį iš anksto, automatinis atnaujinimas | kas mėnesį iš anksto, automatinis atnaujinimas | kas mėnesį iš anksto, automatinis atnaujinimas | pagal sutartį |

Pastabos:
1. FREE išsaugo viską, ką galėjo daryti iki Mokamų planų atsiradimo; naudotojams, žmonėms ir
   projektams plano ribos nėra. **[SAVININKO SPRENDIMAS: pasiūlymo nuostata „1 GB naujoms FREE
   organizacijoms“ netaikoma; taikoma esama sąžiningo naudojimo riba (numatytoji 2 GiB, keičiama).
   Nuspręsti skaičių ir taikymo pradžios datą arba palikti „sąžiningo naudojimo riba“.]**
2. FREE ir START planuose jau esamas agentūros darbas išsaugomas; atmetami tik nauji agentūros
   veiksmai (8.5 punktas). Kliento pusės agentūros darbas (pasiūlymo priėmimas, atmetimas,
   atsakymas) prieinamas visuose Planuose.
3. Teikėjo konkrečiai organizacijai suteikta nuolatinė lengvatinė prieiga nėra Mokamas planas ir
   šioms sąlygoms nepriklauso.

### 2 dalis — Kaip veikia ribos

- Pasiekus ribą atmetamas tik tas veiksmas, kuris ją viršytų (3.3, 8.5 punktai).
- Jei Platforma negali perskaityti esamo skaičiaus skaitinei ribai, veiksmas atmetamas, o ne
  leidžiamas; jį galima kartoti.

### 3 dalis — Neparduodama, į jokią kainą neįeina

Šiuo metu toliau išvardyta **neįeina** į jokį Planą ir už tai nemokama. Į A priedą tai bus įtraukta
tik tada, kai veiks ir jų riba bus užtikrinama (3.5 punktas):
- **DI veiksmai** (mėnesio kvota): sukurti, bet išjungti; neparduodami.
- **Integracijos** (MCP jungtis ir kitos jungtys) kaip skaičiuojamas plano skirtumas: jungtis yra,
  tačiau jų skaičius pagal planą neribojamas; kaip plano skirtumas neparduodama.
- **Kalendoriaus srautai, webhook'ai, automatizacijos**: nesukurta.
- **Keli objektai / keli klientai kaip plano skirtumas**: pagal planą neribojama.
- **Metinis atsiskaitymas**: nesiūlomas.

---

## Pakeitimai, palyginti su v3 (2026-11-29)

- Perrašyta kaip išsami sutartis (šalys, sąvokos, viršenybė, leistinas naudojimas, žalos atlyginimas,
  IN, konfidencialumas, nenugalima jėga, pranešimai); planų skaičiai perkelti į A priedą.
- Vartotojų skyrius pakeistas tik B2B taisykle ir vartotojų teisės netaikymu, kiek leidžia įstatymas
  (2.2–2.3).
- Piloto leidimas pašalintas (kaip pasiūlymas panaikintas #4042).
- BUSINESS ir PREMIUM funkcijos ir ribos nurodytos taip, kaip sukurta (#4043, #4044, #4047).
- Užsakymas: du langeliai ir priėmimo įrašas (#4046).
- Plano didinimo proporcingas perskaičiavimas pataisytas pagal sukurtą elgseną: įtraukiamas į kitą
  sąskaitą, o ne nuskaičiuojamas iš karto (8.2).
- Nepavykę mokėjimai: malonės laikotarpis yra Stripe pakartotinių bandymų laikotarpis (11.2); ginčo
  sustabdymas, atkūrimas ir pralaimėto ginčo taisyklė — kaip sukurta (#4045).
- Atsiskaitymo laiškai ir sąskaitos paskyroje (#4045, #2704).
- Pagalbos kanalai pagal vaidmenį ir „prioriteto“ reikšmė (#4047 procesas).
- Jokio prieinamumo įsipareigojimo (nė vienas nedokumentuotas).

---

## Atviri sprendimai savininkui

1. **Malonės laikotarpis** nepavykus mokėjimui: nustatyti Stripe pakartotinių bandymų grafiką ir tą
   patį skaičių įrašyti vietoje žymės **[N] dienų** 11.2 punkte.
2. **Priminimas apie atnaujinimą**: įjungti Stripe artėjančio atnaujinimo įvykius ir pasirinkti dienų
   skaičių (7.2).
3. **Nutraukimo būdas portale**: patvirtinti, kad Stripe klientų portalas nutraukia laikotarpio
   pabaigoje (9.2).
4. **Nutraukimo laiškas**: įjungti Stripe laišką, sukurti savą arba atsisakyti pažado (9.3).
5. **Grąžinimas dėl Teikėjo kaltės**: palikti 10.4 punktą ar ne; riba.
6. **Plano keitimas ir sąlygų priėmimas**: ar plano keitimas turi įrašyti naują priėmimą (4.6)?
7. **Priimtos versijos siuntimas el. paštu** pirkėjui (4.5).
8. **Įspėjimo terminas** apie kainos ir nepalankius pakeitimus: 30 dienų ar ilgesnis (15.7.1);
   įspėjimas apie Plano nutraukimą (9.5).
9. **Atsiskaitymų / pretenzijų pašto dėžutė**, gavimo patvirtinimo ir atsakymo terminai (15.10, 13.3).
10. **FREE saugyklos** skaičius ir taikymo pradžios data (A priedo 1 pastaba).
11. **Pilnas organizacijos duomenų eksportas**: žadėti ar ne (14.6).
12. **Neišnaudotas pagalbos laikas**: neperkeliamas (13.3).
13. Prieš publikavimą: buhalterio patvirtintas PVM modelis, įjungtas Stripe Tax ir vienas tikras
    mokėjimas su teisinga PVM eilute (6.3); tada viešas puslapis `/legal/paid-terms` ir nauja versija
    bei kontrolinė suma `paid-terms-core.ts` (atskiras PR).
14. **Laukiančio plano sumažinimo atšaukimas**: sukurti savitarną ar palikti „kreipusis“ (8.6).
