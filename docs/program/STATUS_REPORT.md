# LabourMarket.ai — 12 valandų būklės ataskaita

<!-- generated-at: 2026-11-29T07:42:08.634Z -->

Sugeneruota 2026-11-29 09:42 (Lietuvos laiku). Laikotarpis: nuo 2026-11-24 21:39.

**Ataskaitos būsena: COMPLETE** — visos užklausos pavyko, registras ir migracijų žurnalas perskaityti, prieštaravimų nėra.

Privalomos CI patikros: quality, migration-safety (šaltinis: repository policy (CLAUDE.md); branch protection is not readable with this token). Peržiūra galioja tik su pilnu dabartinės versijos SHA, patikimo autoriaus ir ne senesnė už tą versiją.

Kanoninis dokumentas (savininko nurodymas 2026-11-14, P0). Kiekviena ataskaita perrašo šį failą; ankstesnės ataskaitos — šio failo git istorijoje. Funkcijų būsenos imamos tik iš [`FUNCTION_REGISTER.md`](FUNCTION_REGISTER.md) eilučių: funkcija laikoma veikiančia tik tada, kai jos eilutė turi produkcijos įrodymą (`LIVE_VERIFIED`). Kodas ar žalias CI veikimo neįrodo. Generatorius: `.github/scripts/status-report.mjs`.

**Produkcija:** versija `89717642`, sveikata gera, patikrinta 2026-11-29 09:42.

**Funkcijos:** 287 privalomos apimties funkcijų; veikia produkcijoje (įrodyta) 200 (69.7 %).

Ką matuoja šis skaičius: kiek registro funkcijų turi produkcijos įrodymą (`LIVE_VERIFIED` — paleidimo ar patikros ID produkcijoje). Tai nėra užbaigimo procentas ir nereiškia, kad likusios 87 neveikia. Jos skirstomos taip: TIK KODE 14, TIK CI PATIKRINTA 4, NEPATIKRINTA 0, NEVEIKIA 7, NEĮGYVENDINTA 21, BLOKUOTA 41. Neveikiančiomis laikomos tik NEVEIKIA eilutės; NEPATIKRINTA, TIK KODE ir TIK CI PATIKRINTA reiškia „neįrodyta produkcijoje“, ne „sugedę“.

**Migracijos produkcijoje:** 504 pritaikyta, 7 repozitorijos failų nepritaikyta (gyvas žurnalo patikrinimas, quality run 46207527017, main 89717642).
**Neatitikimai:** nerasta.

## Patvirtinta naujausia būsena

Paskutinis užbaigtas produkcijos bandymas kiekvienam scenarijui ir ekranui, nepriklausomai nuo 12 valandų laikotarpio. Senesnis paleidimas niekada nepakeičia naujesnio. Šaltinis: [`STATUS_EVIDENCE.json`](STATUS_EVIDENCE.json), papildomas iš GitHub kiekvienos ataskaitos metu.

| Bandymas | Ekranas | Rezultatas | Versija | Laikas | Run |
|---|---|---|---|---|---|
| admin-console | telefonas 390 px | sėkmingas | `ba27f1f3` | 2026-11-29 02:17 | [46205371181](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46205371181) |
| agency-chain | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 01:13 | [45507268730](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45507268730) |
| agency-chain | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 01:22 | [45508473265](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45508473265) |
| agency-chain | telefonas 375 px | sėkmingas | `9351c8f2` | 2026-11-25 01:30 | [45509792010](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45509792010) |
| ai-off-honesty | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 05:20 | [45747654933](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45747654933) |
| brigade-formation | kompiuteris | sėkmingas | `ca03976a` | 2026-11-26 15:19 | [45826631016](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45826631016) |
| buyer-workspace | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 05:13 | [45538119070](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45538119070) |
| calendar-planning | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 04:06 | [45530125520](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45530125520) |
| calendar-planning | telefonas 390 px | sėkmingas | `89717642` | 2026-11-29 02:45 | [46207551562](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46207551562) |
| chat-confirm-once | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 05:19 | [45538764036](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45538764036) |
| chat-continuity | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 03:00 | [45521939136](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45521939136) |
| company-chain | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 00:36 | [45501303710](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45501303710) |
| company-chain | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 00:44 | [45502819504](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45502819504) |
| company-chain | telefonas 375 px | sėkmingas | `9351c8f2` | 2026-11-25 00:52 | [45503995400](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45503995400) |
| company-governance | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-24 23:37 | [45491824828](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45491824828) |
| company-governance | telefonas 390 px | sėkmingas | `62903b2d` | 2026-11-18 07:26 | [44243678287](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/44243678287) |
| company-talent-history | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 04:33 | [45742162302](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45742162302) |
| cv-import-duplicates | kompiuteris | sėkmingas | `9e2f2d0d` | 2026-11-27 23:06 | [46067486489](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46067486489) |
| cv-readonly | kompiuteris | sėkmingas | `a8dfb015` | 2026-11-16 10:46 | [43833613507](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/43833613507) |
| documents-approvals | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 06:07 | [45543638118](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45543638118) |
| experience-dispute-prepare | kompiuteris | sėkmingas | `5f87fcde` | 2026-11-28 18:05 | [46162581020](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46162581020) |
| experience-dispute-verify | kompiuteris | sėkmingas | `1a883d70` | 2026-11-28 20:03 | [46172892805](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46172892805) |
| fresh-activation | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 02:31 | [45518118789](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45518118789) |
| invited-worker | telefonas 390 px | nepavyko | `397710f1` | 2026-11-22 10:14 | [45001807853](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45001807853) |
| jobs-search | kompiuteris | sėkmingas | `8758a581` | 2026-11-28 08:55 | [46118634337](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46118634337) |
| jobs-search | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 02:41 | [45519709774](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45519709774) |
| journal-confirm | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 02:47 | [45520355524](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45520355524) |
| journal-confirm | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 02:53 | [45521176371](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45521176371) |
| learning-practice | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 01:37 | [45510927904](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45510927904) |
| learning-practice | telefonas 390 px | sėkmingas | `7fe307e8` | 2026-11-28 23:01 | [46188862722](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46188862722) |
| learning-practice | telefonas 375 px | sėkmingas | `9351c8f2` | 2026-11-25 01:57 | [45513709123](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45513709123) |
| living-cv-screens | kompiuteris | nepavyko | `c5f9e3b1` | 2026-11-24 15:26 | [45401396990](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45401396990) |
| manager-chat | kompiuteris | sėkmingas | `9827480a` | 2026-11-27 14:31 | [45997912827](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45997912827) |
| manager-chat | telefonas 390 px | sėkmingas | `67fa9b09` | 2026-11-25 15:57 | [45627773744](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45627773744) |
| manager-chat | telefonas 375 px | sėkmingas | `c3963d83` | 2026-11-25 16:06 | [45629398837](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45629398837) |
| marketplace | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 05:07 | [45537444854](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45537444854) |
| marketplace-goods-services | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 04:21 | [45531679246](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45531679246) |
| marketplace-goods-services | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 04:29 | [45532726069](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45532726069) |
| mcp-agents | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 05:47 | [45542014095](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45542014095) |
| mcp-chain | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 05:40 | [45541251144](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45541251144) |
| mobile-surfaces | telefonas 390 px | sėkmingas | `a2f146a7` | 2026-11-29 00:26 | [46195336038](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46195336038) |
| need-intake | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 00:57 | [45505329056](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45505329056) |
| need-intake | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 01:01 | [45505865228](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45505865228) |
| need-intake | telefonas 375 px | sėkmingas | `9351c8f2` | 2026-11-25 01:05 | [45506567771](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45506567771) |
| notifications-inapp | telefonas 390 px | sėkmingas | `d909afd7` | 2026-11-26 04:53 | [45744852320](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45744852320) |
| orders-bookings | kompiuteris | sėkmingas | `39c6563d` | 2026-11-28 12:45 | [46135163159](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46135163159) |
| orders-bookings | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 05:02 | [45535535067](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45535535067) |
| org-roster | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 03:17 | [45524151968](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45524151968) |
| org-roster | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 03:23 | [45524956787](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45524956787) |
| profile-cv-history | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-24 23:51 | [45493286279](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45493286279) |
| profile-cv-history | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 00:09 | [45495693706](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45495693706) |
| profile-cv-history | telefonas 375 px | sėkmingas | `9351c8f2` | 2026-11-25 00:27 | [45498621415](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45498621415) |
| project-context | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 03:54 | [45528500098](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45528500098) |
| project-execution | kompiuteris | sėkmingas | `bb753c56` | 2026-11-27 21:20 | [46053808125](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46053808125) |
| public-org-locales | telefonas 390 px | sėkmingas | `d909afd7` | 2026-11-26 04:11 | [45740082641](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45740082641) |
| register-gaps | telefonas 390 px | sėkmingas | `62903b2d` | 2026-11-18 07:05 | [44241539906](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/44241539906) |
| role-routes | kompiuteris | sėkmingas | `fe5cf751` | 2026-11-28 17:54 | [46161084029](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46161084029) |
| role-routes | telefonas 390 px | sėkmingas | `9351c8f2` | 2026-11-25 02:24 | [45516263167](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45516263167) |
| rota-repeat | kompiuteris | sėkmingas | `9351c8f2` | 2026-11-25 04:12 | [45530906637](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45530906637) |
| search-support-privacy | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 04:20 | [45741064892](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45741064892) |
| service-request-proposal | kompiuteris 1440 px | sėkmingas | `32a4e78e` | 2026-11-28 14:54 | [46145748625](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46145748625) |
| staff-review-notice | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 04:45 | [45744184535](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45744184535) |
| timesheet-schedule | kompiuteris | sėkmingas | `bb753c56` | 2026-11-27 21:10 | [46053302501](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46053302501) |
| timesheet-schedule | telefonas 390 px | sėkmingas | `ba27f1f3` | 2026-11-29 02:12 | [46204765495](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46204765495) |
| worker-identity-split | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 04:38 | [45743513557](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45743513557) |
| worker-records-exports | kompiuteris | sėkmingas | `d909afd7` | 2026-11-26 05:00 | [45745709335](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45745709335) |
| worker-records-exports | telefonas 390 px | sėkmingas | `7fe307e8` | 2026-11-28 22:54 | [46188492326](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46188492326) |

## Pokyčiai nuo ankstesnės ataskaitos

Ankstesnė ataskaita sugeneruota tuo pačiu metu (2026-11-29 09:42) — palyginimo nėra.

## B. Trumpa vadovo suvestinė

**Praleistos ataskaitos: 2026-11-25 09:38, 2026-11-25 21:38, 2026-11-26 09:38, 2026-11-26 21:38, 2026-11-27 09:38, 2026-11-27 21:38, 2026-11-28 09:38, 2026-11-28 21:38.** Priežastis: suplanuoti paleidimai šią sesiją pasiekė tik 2026-11-29 09:39 (visi 8 kartu). Ši ataskaita apima visą laikotarpį nuo 2026-11-24 21:42 (108 val.).

**Suvestinė ataskaita, 2026-11-29 09:38.**

- **Produkcija ir main:** produkcijoje `89717642` = `main` HEAD, sveikata gera. Quality Gates ir diegimas `89717642` sėkmingi. Per laikotarpį 62 sėkmingi diegimai, 1 nepavykęs (`2ebdd2d9`, vėlesni diegimai sėkmingi). Neįdiegtų commit'ų nėra. Atvirų diegimų įšaldymo problemų nėra. Migracijų patikra sėkminga (`46207527017`): visi 504 failai produkcijos žurnale.
- **Pokyčiai:** sujungti 77 PR. Svarbiausi:
  - savininko patvirtinti RED pakeitimai, migracijos produkcijos žurnale: #3818 (vieša asmeninių paslaugų paieška tik su sutikimu), #3111 (vienas CV teiginys vieną kartą), #2795 (patvirtinta užsakymų sankirta įrašoma), #3722 (priimtas užsakymas atveria darbo santykį), #2946 (paslaugos užklausa susiejama su pasiūlymu);
  - Living CV: #3782, #3807, #3821, #3822, #3823, #3824, #3826, #3841 – tapatybės kortelė, faktų juosta, šeši skirtukai, šaltinių grafikai, telefono etiketės;
  - #3775 – organizacijos Living CV (savininko P0);
  - istorija: #3732, #3729, #3730, #3731 neįtrauktas; #3817 – brigadų archyvas;
  - darbo laiko ataskaitos: #3833, #3835, #3836, #3837;
  - žurnalas: #3798, #3830, #3834; pokalbis: #3809, #3710, #3702;
  - navigacija ir ekranai: #3734, #3843, #3845, #3846, #3848, #3849, #3850, #3852, #3819 ir sprendimų 0032/0034 pataisos;
  - diegimas ir bandymai: #3813, #3803, #3777, #3794, #3811, #3853.
- **Užbaigta su produkcijos įrodymu:** visi pasirengimo plano bandymai sėkmingi versijoje `9351c8f2` (2026-11-24–25) visais trimis pločiais (lentelė žemiau). Taip pat sėkmingi:
  - RED pakeitimų patikros: service-request-proposal 1440 px `46145748625` ir telefonu `46147057929` (`32a4e78e`), cv-import-duplicates `46067486489` (`9e2f2d0d`), orders-bookings kompiuteriu `46135163159` (`39c6563d`);
  - experience-dispute `46162581020`, `46172892805`; timesheet-schedule kompiuteriu ir telefonu; admin-console telefonu `46205371181`; calendar-planning telefonu `46207551562` (`89717642`);
  - tamsios temos bandymai: journal-confirm, mcp-agents, org-roster, profile-cv-history;
  - learning-practice ir fresh-activation kompiuteriu – vėl sėkmingi (`45510927904`, `45518118789`), company-governance kompiuteriu – sėkmingas `45491824828`.
- **Nepavyko (paskutinis rezultatas, vėlesnio bandymo nėra):**
  - living-cv-screens kompiuteriu – `45401396990` (`c5f9e3b1`, 2026-11-24);
  - invited-worker telefonu – `45001807853` (`397710f1`, 2026-11-22), nėra sintetinės paskyros.
- **Nepatikrinta:**
  - invited-worker – nėra sintetinės paskyros (savininko užduotis);
  - dalis bandymų – tik viename ekrane (žr. „Patvirtinta naujausia būsena“).
- **Kiti neveikiantys dalykai:**
  - 7.28 (mokėjimai);
  - Telegram pranešimai VPS (5.16) – išjungti;
  - programėlių parduotuvės: 8.15 blokuota.
- **Blokuoja (atviri PR, visi juodraščiai):**
  - #3232 – švediški sutikimų tekstai, laukia savininko patvirtinimo;
  - #3320 – RED;
  - #3292 – nejungti;
  - #3252 – atviras.
- **Artimiausi darbai:**
  - pakartoti plano bandymus naujausioje versijoje `89717642`;
  - pakartoti living-cv-screens kompiuteriu;
  - invited-worker paskyra (savininkas);
  - bandymų langas baigiasi 2026-11-30.
- **#3354:** naujų komentarų nėra. Living CV ir organizacijos Living CV pataisos įdiegtos; profile-cv-history sėkmingas visais pločiais ir tamsia tema. Galutinio įrodymo su tikru profiliu dar nėra.
- **#3345:** naujų komentarų nėra. Telefonu 390 ir 375 px sėkmingi visi plano scenarijai.

## A1. Būsenos pagal registro grupes

| Sritis | Iš viso | VEIKIA PRODUKCIJOJE | TIK KODE | TIK CI PATIKRINTA | NEPATIKRINTA | NEVEIKIA | NEĮGYVENDINTA | BLOKUOTA |
|---|---|---|---|---|---|---|---|---|
| 1. Paskyra, registracija ir organizacijos | 15 | 14 | 0 | 0 | 0 | 0 | 0 | 1 |
| 2. Darbuotojo profilis, darbo žurnalas ir gyvas CV | 37 | 29 | 2 | 0 | 0 | 1 | 0 | 5 |
| 3. Įmonės darbai ir projektai | 36 | 34 | 2 | 0 | 0 | 0 | 0 | 0 |
| 4. Poreikiai, darbo skelbimai ir atranka | 26 | 23 | 1 | 0 | 0 | 0 | 1 | 1 |
| 5. Pokalbiai ir pranešimai | 21 | 15 | 1 | 0 | 0 | 0 | 2 | 3 |
| 6. Prekyvietė | 22 | 15 | 0 | 0 | 0 | 0 | 6 | 1 |
| 7. Planai ir mokėjimai | 29 | 5 | 6 | 1 | 0 | 2 | 8 | 7 |
| 8. Kalbos ir rinkos | 18 | 12 | 0 | 0 | 0 | 0 | 0 | 6 |
| 9. Administravimas, privatumas ir saugumas | 24 | 18 | 0 | 2 | 0 | 1 | 0 | 3 |
| 10. Pagalbininkai ir dirbtinis intelektas | 26 | 11 | 0 | 0 | 0 | 1 | 3 | 11 |
| 11. Mokymasis | 10 | 7 | 0 | 0 | 0 | 0 | 1 | 2 |
| 12. Rinkos žinios | 6 | 6 | 0 | 0 | 0 | 0 | 0 | 0 |
| 13. Infrastruktūra ir veikimas | 17 | 11 | 2 | 1 | 0 | 2 | 0 | 1 |
| **Iš viso** | 287 | 200 | 14 | 4 | 0 | 7 | 21 | 41 |

## A2. Penkios naudotojų grupės

Pasirengimo plano bandymai, naujausias rezultatas:

| Grupė | Scenarijus | Kompiuteris | Telefonas 390 px | Telefonas 375 px |
|---|---|---|---|---|
| Darbuotojas | profile-cv-history | sėkmingas `45493286279` (`9351c8f2`) | sėkmingas `45495693706` (`9351c8f2`) | sėkmingas `45498621415` (`9351c8f2`) |
| Darbdavys | company-chain | sėkmingas `45501303710` (`9351c8f2`) | sėkmingas `45502819504` (`9351c8f2`) | sėkmingas `45503995400` (`9351c8f2`) |
| Įmonė be paskyros | need-intake | sėkmingas `45505329056` (`9351c8f2`) | sėkmingas `45505865228` (`9351c8f2`) | sėkmingas `45506567771` (`9351c8f2`) |
| Agentūra | agency-chain | sėkmingas `45507268730` (`9351c8f2`) | sėkmingas `45508473265` (`9351c8f2`) | sėkmingas `45509792010` (`9351c8f2`) |
| Studentas / mokymo įstaiga | learning-practice | sėkmingas `45510927904` (`9351c8f2`) | sėkmingas `46188862722` (`7fe307e8`) | sėkmingas `45513709123` (`9351c8f2`) |

Kiti bandymai: žr. „Patvirtinta naujausia būsena“. Per laikotarpį visi užbaigti bandymai sėkmingi, bet living-cv-screens kompiuteriu paskutinis rezultatas lieka nesėkmingas (`45401396990`), nes vėliau nebuvo pakartotas.

Nepatikrinta:
- invited-worker telefonu;
- plano bandymai versijoje `89717642` (paskutiniai – `9351c8f2` ir `7fe307e8`).

| Sritis | Iš viso | VEIKIA PRODUKCIJOJE | TIK KODE | TIK CI PATIKRINTA | NEPATIKRINTA | NEVEIKIA | NEĮGYVENDINTA | BLOKUOTA |
|---|---|---|---|---|---|---|---|---|
| Darbuotojas | 130 | 100 | 2 | 0 | 0 | 2 | 9 | 17 |
| Darbdavys | 173 | 124 | 10 | 1 | 0 | 3 | 18 | 17 |
| Personalo atrankos / įdarbinimo agentūra | 25 | 22 | 1 | 0 | 0 | 0 | 2 | 0 |
| Studentas / praktikantas | 10 | 7 | 0 | 0 | 0 | 0 | 1 | 2 |
| Mokymo įstaiga | 8 | 6 | 0 | 0 | 0 | 0 | 0 | 2 |

Funkcija priskiriama grupei pagal registro stulpelį „Kam“; viena funkcija gali tarnauti kelioms grupėms. Grupės funkcijos, kurios dar neveikia produkcijoje:

- **Darbuotojas** (30): 2.10 Nuorodos į kitus profilius — BLOKUOTA; 2.24 Patirties įrašai ir ginčai — NEVEIKIA; 2.30 Žurnalas balsu — BLOKUOTA; 2.36 Žurnalo šablonai pagal profesiją — TIK KODE; 2.37 Įrašo atsisakymas — BLOKUOTA; 4.18 Duomenų atskleidimas darbdaviui — BLOKUOTA; 5.5 Žinučių vertimas — BLOKUOTA; 5.8 Pranešimai telefone — BLOKUOTA; 5.15 Balsas kaip lygiavertis būdas — TIK KODE; 5.21 SMS ir WhatsApp kanalai — NEĮGYVENDINTA; 6.21 Viešas verslo puslapis — BLOKUOTA; 6.22 Būstas — NEĮGYVENDINTA; 6.23 Paslaugos įvertinimas ir ginčai — NEĮGYVENDINTA; 7.11 Atidėti planai — NEĮGYVENDINTA; 7.30 Sąskaitos ir priėmimo aktai iš žurnalo — NEĮGYVENDINTA; 7.31 Planai darbuotojams ir įmonėms — NEĮGYVENDINTA; 8.3 Automatinis vertimas — BLOKUOTA; 8.13 Programėlė telefonui — BLOKUOTA; 8.14 Nuorodos į programėlę — BLOKUOTA; 8.15 Programėlių parduotuvės — BLOKUOTA; 10.4 Dirbtinio intelekto leidimų sritys — NEĮGYVENDINTA; 10.6 Dirbtinio intelekto pagalba — BLOKUOTA; 10.7 Pokalbio ketinimų atpažinimas — BLOKUOTA; 10.8 CV sutvarkymas dirbtiniu intelektu — BLOKUOTA; 10.9 Žurnalo siūlymai — BLOKUOTA; 10.10 Paaiškinimai — BLOKUOTA; 10.16 Pagalbininkai kaip dalyviai — NEĮGYVENDINTA; 10.20 Senų skelbimų šalinimas — NEVEIKIA; 11.8 Mokymų ir pažymėjimų sąrašas — BLOKUOTA; 11.10 Ankstesnio mokymosi pripažinimas — NEĮGYVENDINTA
- **Darbdavys** (49): 1.8 Viena organizacija, keli veiklos tipai — BLOKUOTA; 2.24 Patirties įrašai ir ginčai — NEVEIKIA; 2.27 Įmonės istorinių įrašų įkėlimas — BLOKUOTA; 3.34 Projekto eigos prognozė — TIK KODE; 3.35 Persidengiančių įsipareigojimų įspėjimas — TIK KODE; 4.22 Trys nemokami profilių peržiūrėjimai — NEĮGYVENDINTA; 4.30 Kandidatas, sprendimas, poreikio uždarymas — TIK KODE; 5.5 Žinučių vertimas — BLOKUOTA; 5.8 Pranešimai telefone — BLOKUOTA; 5.15 Balsas kaip lygiavertis būdas — TIK KODE; 5.20 Savos automatizacijos — NEĮGYVENDINTA; 5.21 SMS ir WhatsApp kanalai — NEĮGYVENDINTA; 6.12 Tarptautiniai sandoriai — NEĮGYVENDINTA; 6.13 Prekių užsakymai — NEĮGYVENDINTA; 6.14 Logistika — NEĮGYVENDINTA; 6.21 Viešas verslo puslapis — BLOKUOTA; 6.22 Būstas — NEĮGYVENDINTA; 6.23 Paslaugos įvertinimas ir ginčai — NEĮGYVENDINTA; 6.24 Paslaugų srautas telefone — NEĮGYVENDINTA; 7.2 Nemokamas planas: vienas atviras poreikis — TIK CI PATIKRINTA; 7.8 Kreditų sąskaita — BLOKUOTA; 7.9 Kreditų papildymas ir planų pakopos — NEĮGYVENDINTA; 7.13 Užsakymų riba pagal planą — TIK KODE; 7.14 Skelbimų vertimo teisė — BLOKUOTA; 7.15 Metinė prenumerata — BLOKUOTA; 7.18 Mokėjimas keičia teises — TIK KODE; 7.19 Grąžinimai ir ginčai — BLOKUOTA; 7.20 Sąskaitos platformoje — NEĮGYVENDINTA; 7.21 Atsiskaitymo portalas — TIK KODE; 7.22 Mokamų funkcijų teisės ir ribos — TIK KODE; 7.23 Kreditų pirkimas — NEĮGYVENDINTA; 7.24 Kreditai po vieno mokėjimo — NEĮGYVENDINTA; 7.25 Kreditų likutis ir istorija — TIK KODE; 7.26 Kreditų išleidimas ir grąžinimas — NEĮGYVENDINTA; 7.27 Nemokamas VIP patvirtintoms įmonėms — NEVEIKIA; 7.28 Pardavėjas ir sąlygos — NEVEIKIA; 7.29 PVM skaičiavimas — TIK KODE; 7.30 Sąskaitos ir priėmimo aktai iš žurnalo — NEĮGYVENDINTA; 7.31 Planai darbuotojams ir įmonėms — NEĮGYVENDINTA; 8.3 Automatinis vertimas — BLOKUOTA; 8.9 Viešas įmonės profilis — BLOKUOTA; 8.13 Programėlė telefonui — BLOKUOTA; 8.14 Nuorodos į programėlę — BLOKUOTA; 8.15 Programėlių parduotuvės — BLOKUOTA; 10.4 Dirbtinio intelekto leidimų sritys — NEĮGYVENDINTA; 10.6 Dirbtinio intelekto pagalba — BLOKUOTA; 10.7 Pokalbio ketinimų atpažinimas — BLOKUOTA; 10.10 Paaiškinimai — BLOKUOTA; 10.16 Pagalbininkai kaip dalyviai — NEĮGYVENDINTA
- **Personalo atrankos / įdarbinimo agentūra** (3): 4.30 Kandidatas, sprendimas, poreikio uždarymas — TIK KODE; 7.9 Kreditų papildymas ir planų pakopos — NEĮGYVENDINTA; 7.11 Atidėti planai — NEĮGYVENDINTA
- **Studentas / praktikantas** (3): 11.8 Mokymų ir pažymėjimų sąrašas — BLOKUOTA; 11.9 Mokymosi peržiūra žmogaus akimis — BLOKUOTA; 11.10 Ankstesnio mokymosi pripažinimas — NEĮGYVENDINTA
- **Mokymo įstaiga** (2): 11.8 Mokymų ir pažymėjimų sąrašas — BLOKUOTA; 11.9 Mokymosi peržiūra žmogaus akimis — BLOKUOTA

### Naudotojų scenarijai (visi žingsniai)

| Scenarijus | Žingsnių | Veikia produkcijoje | Neveikiantys žingsniai |
|---|---|---|---|
| J-1 Darbuotojas prisijungia, pradeda ir mato gyvą CV | 4 | taip | — |
| J-2 Vadovas patvirtina žurnalo įrašą, ir jis atsiranda CV | 3 | taip | — |
| J-3 Darbuotojas randa poreikį ir susisiekia su įmone | 3 | taip | — |
| J-4 Viešoji darbo paieška | 2 | taip | — |
| J-5 Įmonė prisijungia ir randa kandidatus | 5 | taip | — |
| J-6 Įmonė pakviečia žmogų | 2 | taip | — |
| J-7 Projektas, valandos ir ataskaita | 5 | taip | — |
| J-8 Poreikis, datos ir darbuotojo sutikimas | 1 | taip | — |
| J-9 Agentūra pasiūlo žmones klientui | 2 | taip | — |
| J-10 Brigada siūloma kaip vienas vienetas | 3 | taip | — |
| J-11 Prekė ar paslauga: paskelbta, rasta, užsakyta | 3 | taip | — |
| J-12 Mokymo įstaiga, grupė, praktika, kompetencija | 7 | taip | — |
| J-13 Pirkėjas ir paslaugos teikėjas | 2 | taip | — |
| J-14 Įmonė perka planą be pagalbos | 4 | ne | 7.15 (BLOKUOTA), 7.28 (NEVEIKIA) |
| J-15 Pranešimas apie tinkamą darbą be prisijungimo | 3 | taip | — |
| J-16 Pamiršai slaptažodį | 1 | taip | — |
| J-17 Programėlės įdiegimas iš parduotuvės | 3 | ne | 8.15 (BLOKUOTA) |
| J-18 Tavo duomenų eksportas ir ištrynimas | 3 | taip | — |
| J-19 Augimas: galimi įgūdžiai ir mokymosi kryptis | 2 | taip | — |

## A3. Vientisa CV sistema (#3354)

#3354 (P0). Nuo 2026-11-15 11:13 naujų komentarų nėra.

**Šio laikotarpio darbai:**
- Living CV: tapatybės kortelė, faktų juosta, šeši skirtukai, šaltinių ir verslo istorijos grafikai (#3782, #3807, #3821–#3826, #3841);
- organizacijos Living CV (#3775);
- vienas CV teiginys vieną kartą DB lygiu (#3111, savininko patvirtintas RED); patikra cv-import-duplicates sėkminga `46067486489`;
- profile-cv-history sėkmingas visais pločiais (`9351c8f2`) ir tamsia tema `45971371178`.

**Laukia:**
- istorinių darbuotojų priskyrimas (RED);
- #3292 – nejungti;
- galutinis įrodymas su tikru profiliu.

Registro eilutės, kurios sudaro CV sistemą:

| ID | Funkcija | Būsena | Trūkumai |
|---|---|---|---|
| 1.15 | Įmonės praeitis ir jos perėmimas | VEIKIA PRODUKCIJOJE | — |
| 2.1 | Profesinis profilis | VEIKIA PRODUKCIJOJE | — |
| 2.2 | Darbo kortelė | VEIKIA PRODUKCIJOJE | **2026-11-06: Save on a page the browser translates killed the screen, with the row stored (real report 11-05); #3113 and #3114, walk availability-save 42207699886 on ae2cf083a, 20/20, translator DOM swap emulated in real Chrome, plus 5 other languages and the education and certificate forms. Real sign-out and new sign-in not walked; Chrome's own translator not run** |
| 2.3 | CV įkėlimas ir patvirtinimas | VEIKIA PRODUKCIJOJE | New imported education/certificate duplication fixed and production-verified by #3111. Historical duplicates remain unchanged. |
| 2.4 | Gyvasis CV | VEIKIA PRODUKCIJOJE | [Final person/company design standard](../design/living-cv-reference-2026-11-24/README.md); premium redesign deferred for core functions |
| 2.5 | Darbo patirtis | VEIKIA PRODUKCIJOJE | — |
| 2.6 | Praktika ir savanorystė | VEIKIA PRODUKCIJOJE | — |
| 2.7 | Išsilavinimas | VEIKIA PRODUKCIJOJE | fixed by #3089 and proven in prod walk profile-cv-history 41994411748 2026-11-05 on a6dd80110 (24/24, the runner's Chrome, headless, scripted): education, achievements and experience each show a failed save with no row and the typed text kept, a saved row in under 1 s, one row after a reload and after a repeat save, and a removal in under 1 s. No person in real Chrome yet. Before #3089 a saved row took 6 to 30 s under load and a repeat save stored it twice. Repeat/concurrent CV import duplication closed by #3111 and production walk 46067486489; in the earlier run 41994411748 the summary restore was stored (HTTP 200) but "saved" did not show within 30 s, cause unknown, seen once; open: UF-5 suggestion (first real user 2026-11-04) |
| 2.8 | Pasiekimai ir pažymėjimai | VEIKIA PRODUKCIJOJE | — |
| 2.9 | Kalbos | VEIKIA PRODUKCIJOJE | — |
| 2.10 | Nuorodos į kitus profilius | BLOKUOTA | Nėra produkcijos įrodymo |
| 2.11 | Reikalavimų sąrašas | VEIKIA PRODUKCIJOJE | — |
| 2.12 | Įgūdžių ir profesijų sąrašas | VEIKIA PRODUKCIJOJE | — |
| 2.13 | Įgūdžių atpažinimas iš darbo žurnalo | VEIKIA PRODUKCIJOJE | — |
| 2.14 | Įrodymų lygiai | VEIKIA PRODUKCIJOJE | — |
| 2.15 | Savo įgūdžių pareiškimas | VEIKIA PRODUKCIJOJE | — |
| 2.16 | Bendrieji gebėjimai | VEIKIA PRODUKCIJOJE | — |
| 2.17 | Europos profesijų klasifikatorius | TIK KODE | Nėra produkcijos įrodymo |
| 2.18 | Dokumentai ir jų galiojimas | VEIKIA PRODUKCIJOJE | — |
| 2.19 | Darbo žurnalas | VEIKIA PRODUKCIJOJE | AI suggestions stay BLOCKED in 10.9 (owner AI keys); the honest off-state is proven |
| 2.20 | Vadovo patvirtinimas | VEIKIA PRODUKCIJOJE | — |
| 2.21 | Darbo patvirtinimo būsenos | VEIKIA PRODUKCIJOJE | — |
| 2.22 | Nuotraukos ir darbo įrodymai | VEIKIA PRODUKCIJOJE | — |
| 2.23 | Valandos ir suvestinės | VEIKIA PRODUKCIJOJE | — |
| 2.24 | Patirties įrašai ir ginčai | NEVEIKIA | Nėra produkcijos įrodymo |
| 2.25 | Darbas skaičiais | VEIKIA PRODUKCIJOJE | — |
| 2.26 | Viena nuosekli profesinė istorija | VEIKIA PRODUKCIJOJE | — |
| 2.27 | Įmonės istorinių įrašų įkėlimas | BLOKUOTA | Nėra produkcijos įrodymo |
| 2.28 | Senų įrašų sujungimas | BLOKUOTA | Nėra produkcijos įrodymo |
| 2.29 | Galimi, dar neįrodyti gebėjimai | VEIKIA PRODUKCIJOJE | — |
| 2.30 | Žurnalas balsu | BLOKUOTA | Nėra produkcijos įrodymo |
| 2.31 | Žurnalo įrašų apsauga nuo keitimo | VEIKIA PRODUKCIJOJE | — |
| 2.32 | Kitos pusės atsiliepimas | VEIKIA PRODUKCIJOJE | — |
| 2.33 | Darbų galerija | VEIKIA PRODUKCIJOJE | — |
| 2.34 | Žurnalo ir valandų atsisiuntimas | VEIKIA PRODUKCIJOJE | — |
| 2.35 | Sutikimas būti randamam | VEIKIA PRODUKCIJOJE | — |
| 2.36 | Žurnalo šablonai pagal profesiją | TIK KODE | owner decision: activate one profession template for the synthetic worker (production data change) |
| 2.37 | Įrašo atsisakymas | BLOKUOTA | a person WITHOUT an account: owner decision ARCH-5; production walk step for the linked person |
| 3.27 | Įmonės istorija ir duomenų kokybė | VEIKIA PRODUKCIJOJE | — |
| 3.36 | Įmonės gyvasis CV | VEIKIA PRODUKCIJOJE | public company-profile block (k≥5 aggregates) is #3464, RED, not merged — member view only until then |
| 7.25 | Kreditų likutis ir istorija | TIK KODE | open security/permission item — details kept out of the public repository (owner rule) |
| 7.30 | Sąskaitos ir priėmimo aktai iš žurnalo | NEĮGYVENDINTA | owner: invoicing rules per country, then build |
| 10.8 | CV sutvarkymas dirbtiniu intelektu | BLOKUOTA | Nėra produkcijos įrodymo |
| 10.9 | Žurnalo siūlymai | BLOKUOTA | Nėra produkcijos įrodymo |

## A4. PR ir diegimai

### Produkcijos diegimai per laikotarpį

| Versija | Rezultatas | Laikas | Įrašas |
|---|---|---|---|
| `89717642` | success | 2026-11-29 03:10 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46208632034) |
| `ba27f1f3` | success | 2026-11-29 02:00 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46203005010) |
| `809713cb` | success | 2026-11-29 01:33 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46200779435) |
| `a2f146a7` | success | 2026-11-29 00:04 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46193072667) |
| `a2f146a7` | success | 2026-11-28 23:49 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46191934371) |
| `ecd6e837` | success | 2026-11-28 23:33 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46190800041) |
| `7fe307e8` | success | 2026-11-28 22:44 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46186380974) |
| `2ebdd2d9` | failure | 2026-11-28 20:31 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46175139699) |
| `1a883d70` | success | 2026-11-28 19:55 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46171633270) |
| `58c4907b` | success | 2026-11-28 18:46 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46166912085) |
| `5f87fcde` | success | 2026-11-28 18:23 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46163508358) |
| `fe5cf751` | success | 2026-11-28 17:57 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46161222951) |
| `f69d32fd` | success | 2026-11-28 17:33 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46159119073) |
| `32a4e78e` | success | 2026-11-28 14:47 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46144951687) |
| `32a4e78e` | success | 2026-11-28 14:32 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46143948512) |
| `783bd434` | success | 2026-11-28 13:16 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46137774792) |
| `39c6563d` | success | 2026-11-28 11:50 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46131170360) |
| `8758a581` | success | 2026-11-28 08:46 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46116910780) |
| `384f999f` | success | 2026-11-28 00:15 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46073832911) |
| `05639046` | success | 2026-11-27 23:34 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46069365600) |
| `9e2f2d0d` | success | 2026-11-27 22:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46064992978) |
| `9e2f2d0d` | success | 2026-11-27 22:39 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46063337170) |
| `bb753c56` | success | 2026-11-27 21:00 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46051851825) |
| `a9d4ec6e` | success | 2026-11-27 20:38 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46049130484) |
| `c4b6b1ba` | success | 2026-11-27 20:03 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46044551629) |
| `fd490b08` | success | 2026-11-27 19:25 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46038896323) |
| `fd490b08` | success | 2026-11-27 19:09 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46037522736) |
| `c92d377f` | success | 2026-11-27 15:59 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46008455849) |
| `c92d377f` | success | 2026-11-27 15:43 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46006419427) |
| `6cf8ed93` | success | 2026-11-27 15:27 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46004859281) |
| `28a442e1` | success | 2026-11-27 15:01 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46001342931) |
| `9827480a` | success | 2026-11-27 14:19 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45994120738) |
| `9827480a` | success | 2026-11-27 14:03 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45992921627) |
| `946b85bd` | success | 2026-11-27 13:47 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45990551058) |
| `946b85bd` | success | 2026-11-27 13:32 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45989282824) |
| `f504be85` | success | 2026-11-27 12:33 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45980995377) |
| `28ccf535` | success | 2026-11-27 10:58 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45967842790) |
| `17e4e831` | success | 2026-11-27 10:41 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45965592958) |
| `17e4e831` | success | 2026-11-27 10:25 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45963697610) |
| `b999cc17` | success | 2026-11-27 09:32 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45957313987) |
| `e979bd42` | success | 2026-11-27 09:00 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45953716202) |
| `e979bd42` | success | 2026-11-27 08:45 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45952200110) |
| `24b4e3b4` | success | 2026-11-27 07:57 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45947314373) |
| `029de3eb` | success | 2026-11-27 07:24 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45944016841) |
| `1cffe4e5` | success | 2026-11-26 22:00 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45885218270) |
| `a110cd0d` | success | 2026-11-26 21:44 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45883448352) |
| `a110cd0d` | success | 2026-11-26 21:29 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45881948979) |
| `ca03976a` | success | 2026-11-26 15:38 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45828493094) |
| `5aa74697` | success | 2026-11-26 14:15 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45815593094) |
| `ed5a2503` | success | 2026-11-26 11:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45793711995) |
| `d909afd7` | cancelled | 2026-11-26 00:16 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45711318071) |
| `5a59637f` | success | 2026-11-25 22:07 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45689243495) |
| `4824699f` | success | 2026-11-25 21:25 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45682334410) |
| `c7ba84c7` | success | 2026-11-25 19:31 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45662786841) |
| `27616b18` | success | 2026-11-25 16:51 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45634288409) |
| `c3963d83` | success | 2026-11-25 16:35 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45631897357) |
| `c3963d83` | success | 2026-11-25 16:19 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45629862628) |
| `0b1f7126` | success | 2026-11-25 15:26 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45620462953) |
| `0b1f7126` | success | 2026-11-25 15:10 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45618256211) |
| `9351c8f2` | success | 2026-11-24 23:24 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45486397706) |
| `9351c8f2` | success | 2026-11-24 23:08 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45483840884) |
| `9351c8f2` | cancelled | 2026-11-24 22:44 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45483127618) |
| `8282df6b` | success | 2026-11-24 22:53 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45481822573) |
| `c01cd917` | success | 2026-11-24 22:35 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45477912214) |
| `c01cd917` | success | 2026-11-24 22:21 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45476098055) |
| `c01cd917` | cancelled | 2026-11-24 22:00 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475769965) |
| `a97f7f80` | cancelled | 2026-11-24 21:58 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475185048) |
| `a97f7f80` | cancelled | 2026-11-24 21:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475175947) |
| `a97f7f80` | cancelled | 2026-11-24 21:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475167093) |
| `59fcbb72` | cancelled | 2026-11-24 21:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475154303) |
| `07f39afd` | cancelled | 2026-11-24 21:54 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474881764) |
| `07f39afd` | cancelled | 2026-11-24 21:52 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474873380) |
| `9066624e` | cancelled | 2026-11-24 21:52 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474831435) |
| `9066624e` | cancelled | 2026-11-24 21:52 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474829534) |
| `9066624e` | cancelled | 2026-11-24 21:52 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474817068) |
| `83c24800` | cancelled | 2026-11-24 21:52 | [run](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474470275) |

Nepavykę diegimai: 2ebdd2d9.

### Produkcijos bandymai (walks) per laikotarpį

| Bandymas | Ekranas | Versija | Rezultatas | Laikas |
|---|---|---|---|---|
| [prod-qa-walk calendar-planning phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46207551562) | telefonas 390 px | `89717642` | success | 2026-11-29 02:45 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46207526975) | kompiuteris | `89717642` | success | 2026-11-29 04:53 |
| [prod-qa-walk admin-console phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46205371181) | telefonas 390 px | `ba27f1f3` | success | 2026-11-29 02:17 |
| [prod-qa-walk timesheet-schedule phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46204765495) | telefonas 390 px | `ba27f1f3` | success | 2026-11-29 02:12 |
| [prod-qa-walk calendar-planning phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46202624149) | telefonas 390 px | `ba27f1f3` | failure | 2026-11-29 01:42 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46202172239) | kompiuteris | `ba27f1f3` | cancelled | 2026-11-29 02:40 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46199424344) | kompiuteris | `809713cb` | cancelled | 2026-11-29 01:33 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46195336038) | telefonas 390 px | `a2f146a7` | success | 2026-11-29 00:26 |
| [prod-qa-walk calendar-planning phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46195209077) | telefonas 390 px | `a2f146a7` | failure | 2026-11-29 00:12 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46191461414) | kompiuteris | `a2f146a7` | cancelled | 2026-11-29 01:00 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46190813064) | kompiuteris | `d58f0057` | cancelled | 2026-11-28 23:25 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46189381898) | kompiuteris | `ecd6e837` | cancelled | 2026-11-28 23:17 |
| [prod-qa-walk learning-practice phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46188862722) | telefonas 390 px | `7fe307e8` | success | 2026-11-28 23:01 |
| [prod-qa-walk worker-records-exports phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46188492326) | telefonas 390 px | `7fe307e8` | success | 2026-11-28 22:54 |
| [prod-qa-walk worker-records-exports phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46186991547) | telefonas 390 px | `7fe307e8` | cancelled | 2026-11-28 22:53 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46185079512) | kompiuteris | `7fe307e8` | cancelled | 2026-11-28 23:01 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46177799064) | telefonas 390 px | `2ebdd2d9` | success | 2026-11-28 20:59 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46174208905) | kompiuteris | `2ebdd2d9` | success | 2026-11-28 22:25 |
| [prod-qa-walk experience-dispute-verify desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46172892805) | kompiuteris | `1a883d70` | success | 2026-11-28 20:03 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46170729212) | kompiuteris | `1a883d70` | cancelled | 2026-11-28 20:08 |
| [prod-qa-walk experience-dispute-prepare desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46162581020) | kompiuteris | `5f87fcde` | success | 2026-11-28 18:05 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46162431411) | kompiuteris | `5f87fcde` | cancelled | 2026-11-28 19:29 |
| [prod-qa-walk role-routes desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46161084029) | kompiuteris | `fe5cf751` | success | 2026-11-28 17:54 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46160157579) | kompiuteris | `fe5cf751` | cancelled | 2026-11-28 17:56 |
| [prod-qa-walk role-routes desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46159593945) | kompiuteris | `f69d32fd` | cancelled | 2026-11-28 17:43 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46157804813) | kompiuteris | `f69d32fd` | cancelled | 2026-11-28 17:30 |
| [prod-qa-walk service-request-proposal phone dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46147057929) | telefonas 390 px | `32a4e78e` | success | 2026-11-28 14:59 |
| [prod-qa-walk service-request-proposal desktop-1440](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46145748625) | kompiuteris 1440 px | `32a4e78e` | success | 2026-11-28 14:54 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46143589659) | kompiuteris | `32a4e78e` | success | 2026-11-28 16:27 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46143079104) | kompiuteris | `c9dc19a9` | cancelled | 2026-11-28 14:13 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46136701606) | kompiuteris | `783bd434` | cancelled | 2026-11-28 14:07 |
| [prod-qa-walk orders-bookings desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46135163159) | kompiuteris | `39c6563d` | success | 2026-11-28 12:45 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46130047353) | kompiuteris | `39c6563d` | cancelled | 2026-11-28 12:46 |
| [prod-qa-walk jobs-search desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46118634337) | kompiuteris | `8758a581` | success | 2026-11-28 08:55 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46115865301) | kompiuteris | `8758a581` | success | 2026-11-28 10:30 |
| [prod-qa-walk orders-bookings desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46112666336) | kompiuteris | `384f999f` | success | 2026-11-28 07:51 |
| [prod-qa-walk jobs-search desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46105772295) | kompiuteris | `384f999f` | failure | 2026-11-28 06:07 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46072639542) | kompiuteris | `384f999f` | success | 2026-11-28 02:00 |
| [prod-qa-walk jobs-search desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46071894952) | kompiuteris | `05639046` | failure | 2026-11-27 23:44 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46068213810) | kompiuteris | `05639046` | cancelled | 2026-11-27 23:48 |
| [prod-qa-walk cv-import-duplicates desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46067486489) | kompiuteris | `9e2f2d0d` | success | 2026-11-27 23:06 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46063228630) | kompiuteris | `9e2f2d0d` | cancelled | 2026-11-27 23:07 |
| [prod-qa-walk project-execution desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46053808125) | kompiuteris | `bb753c56` | success | 2026-11-27 21:20 |
| [prod-qa-walk timesheet-schedule desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46053302501) | kompiuteris | `bb753c56` | success | 2026-11-27 21:10 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46050453819) | kompiuteris | `bb753c56` | cancelled | 2026-11-27 22:23 |
| [prod-qa-walk timesheet-schedule desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46047375191) | kompiuteris | `a9d4ec6e` | failure | 2026-11-27 20:15 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46047216678) | kompiuteris | `a9d4ec6e` | cancelled | 2026-11-27 20:34 |
| [prod-qa-walk timesheet-schedule desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46046641341) | kompiuteris | `18f85ece` | failure | 2026-11-27 20:08 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46042969578) | kompiuteris | `c4b6b1ba` | cancelled | 2026-11-27 20:08 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46035676295) | kompiuteris | `fd490b08` | cancelled | 2026-11-27 19:35 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46035627336) | kompiuteris | `92a4a911` | cancelled | 2026-11-27 18:41 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46005143449) | kompiuteris | `c92d377f` | success | 2026-11-27 17:25 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46003564753) | kompiuteris | `6cf8ed93` | cancelled | 2026-11-27 15:13 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/46002857348) | kompiuteris | `1531986b` | cancelled | 2026-11-27 15:02 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45999935290) | kompiuteris | `28a442e1` | cancelled | 2026-11-27 14:56 |
| [prod-qa-walk manager-chat desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45997912827) | kompiuteris | `9827480a` | success | 2026-11-27 14:31 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45991870184) | kompiuteris | `9827480a` | cancelled | 2026-11-27 14:35 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45990985527) | kompiuteris | `d4f8cfbd` | cancelled | 2026-11-27 13:36 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45988655039) | kompiuteris | `946b85bd` | cancelled | 2026-11-27 13:30 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45987128983) | kompiuteris | `ae37e7b7` | cancelled | 2026-11-27 13:13 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45979506949) | kompiuteris | `f504be85` | cancelled | 2026-11-27 13:02 |
| [prod-qa-walk org-roster desktop dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45973325347) | kompiuteris | `28ccf535` | success | 2026-11-27 11:27 |
| [prod-qa-walk profile-cv-history desktop dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45971371178) | kompiuteris | `28ccf535` | success | 2026-11-27 11:21 |
| [prod-qa-walk mcp-agents desktop dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45969241666) | kompiuteris | `28ccf535` | success | 2026-11-27 11:08 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45966346325) | kompiuteris | `28ccf535` | cancelled | 2026-11-27 12:08 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45962762928) | kompiuteris | `17e4e831` | cancelled | 2026-11-27 10:31 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45962186755) | kompiuteris | `d88fe816` | cancelled | 2026-11-27 10:03 |
| [prod-qa-walk journal-confirm desktop dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45958858485) | kompiuteris | `b999cc17` | success | 2026-11-27 09:40 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45956088660) | kompiuteris | `b999cc17` | cancelled | 2026-11-27 09:59 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45950724533) | kompiuteris | `e979bd42` | cancelled | 2026-11-27 09:05 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45950704351) | kompiuteris | `40460de8` | cancelled | 2026-11-27 08:15 |
| [prod-qa-walk profile-cv-history desktop dark](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45948061769) | kompiuteris | `24b4e3b4` | success | 2026-11-27 08:13 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45946137251) | kompiuteris | `24b4e3b4` | cancelled | 2026-11-27 08:15 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45943063334) | kompiuteris | `029de3eb` | cancelled | 2026-11-27 07:30 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45883724688) | kompiuteris | `1cffe4e5` | success | 2026-11-26 23:40 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45880169617) | kompiuteris | `a110cd0d` | cancelled | 2026-11-26 21:27 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45880090088) | kompiuteris | `b72840cc` | cancelled | 2026-11-26 20:59 |
| [prod-qa-walk brigade-formation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45826631016) | kompiuteris | `ca03976a` | success | 2026-11-26 15:19 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45826525363) | kompiuteris | `ca03976a` | success | 2026-11-26 17:23 |
| [prod-qa-walk brigade-formation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45822436530) | kompiuteris | `d166ea5c` | failure | 2026-11-26 14:44 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45813398398) | kompiuteris | `5aa74697` | cancelled | 2026-11-26 15:10 |
| [prod-qa-walk brigade-formation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45808107800) | kompiuteris | `ed5a2503` | failure | 2026-11-26 13:18 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45792164842) | kompiuteris | `ed5a2503` | success | 2026-11-26 13:40 |
| [prod-qa-walk ai-off-honesty desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45747654933) | kompiuteris | `d909afd7` | success | 2026-11-26 05:20 |
| [prod-qa-walk brigade-formation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45746482952) | kompiuteris | `d909afd7` | failure | 2026-11-26 05:11 |
| [prod-qa-walk worker-records-exports desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45745709335) | kompiuteris | `d909afd7` | success | 2026-11-26 05:00 |
| [prod-qa-walk notifications-inapp phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45744852320) | telefonas 390 px | `d909afd7` | success | 2026-11-26 04:53 |
| [prod-qa-walk staff-review-notice desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45744184535) | kompiuteris | `d909afd7` | success | 2026-11-26 04:45 |
| [prod-qa-walk worker-identity-split desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45743513557) | kompiuteris | `d909afd7` | success | 2026-11-26 04:38 |
| [prod-qa-walk company-talent-history desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45742162302) | kompiuteris | `d909afd7` | success | 2026-11-26 04:33 |
| [prod-qa-walk search-support-privacy desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45741064892) | kompiuteris | `d909afd7` | success | 2026-11-26 04:20 |
| [prod-qa-walk public-org-locales phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45740082641) | telefonas 390 px | `d909afd7` | success | 2026-11-26 04:11 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45738760903) | telefonas 390 px | `d909afd7` | success | 2026-11-26 04:03 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45709316028) | kompiuteris | `d909afd7` | success | 2026-11-26 02:12 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45686923152) | kompiuteris | `5a59637f` | success | 2026-11-25 23:49 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45679990532) | kompiuteris | `4824699f` | cancelled | 2026-11-25 21:37 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45665108955) | telefonas 390 px | `c7ba84c7` | failure | 2026-11-25 19:37 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45660670131) | kompiuteris | `c7ba84c7` | cancelled | 2026-11-25 20:55 |
| [prod-qa-walk public-org-locales phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45640471270) | telefonas 390 px | `27616b18` | failure | 2026-11-25 17:02 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45639659124) | telefonas 390 px | `27616b18` | failure | 2026-11-25 16:57 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45632458589) | kompiuteris | `27616b18` | cancelled | 2026-11-25 18:24 |
| [prod-qa-walk mobile-surfaces phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45631091250) | telefonas 390 px | `c3963d83` | cancelled | 2026-11-25 16:30 |
| [prod-qa-walk manager-chat phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45629398837) | telefonas 375 px | `c3963d83` | success | 2026-11-25 16:06 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45628286676) | kompiuteris | `c3963d83` | cancelled | 2026-11-25 16:17 |
| [prod-qa-walk manager-chat phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45627773744) | telefonas 390 px | `67fa9b09` | success | 2026-11-25 15:57 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45627444825) | kompiuteris | `67fa9b09` | cancelled | 2026-11-25 15:54 |
| [prod-qa-walk manager-chat phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45616932894) | telefonas 390 px | `0b1f7126` | failure | 2026-11-25 14:46 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45616920663) | kompiuteris | `0b1f7126` | cancelled | 2026-11-25 15:49 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45616548078) | kompiuteris | `077dd6c3` | cancelled | 2026-11-25 14:46 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45616033436) | kompiuteris | `880dd76f` | cancelled | 2026-11-25 14:44 |
| [prod-qa-walk search-support-privacy desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45554463982) | kompiuteris | `9351c8f2` | failure | 2026-11-25 07:34 |
| [prod-qa-walk search-support-privacy desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45545042832) | kompiuteris | `9351c8f2` | failure | 2026-11-25 06:11 |
| [prod-qa-walk documents-approvals desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45543638118) | kompiuteris | `9351c8f2` | success | 2026-11-25 06:07 |
| [prod-qa-walk ai-off-honesty desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45542788192) | kompiuteris | `9351c8f2` | failure | 2026-11-25 05:56 |
| [prod-qa-walk mcp-agents desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45542014095) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:47 |
| [prod-qa-walk mcp-chain desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45541251144) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:40 |
| [prod-qa-walk manager-chat desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45540267054) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:34 |
| [prod-qa-walk manager-chat desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45539428174) | kompiuteris | `9351c8f2` | cancelled | 2026-11-25 05:28 |
| [prod-qa-walk chat-confirm-once desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45538764036) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:19 |
| [prod-qa-walk buyer-workspace desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45538119070) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:13 |
| [prod-qa-walk marketplace desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45537444854) | kompiuteris | `9351c8f2` | success | 2026-11-25 05:07 |
| [prod-qa-walk orders-bookings phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45535535067) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 05:02 |
| [prod-qa-walk orders-bookings desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45533612284) | kompiuteris | `9351c8f2` | success | 2026-11-25 04:45 |
| [prod-qa-walk marketplace-goods-services phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45532726069) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 04:29 |
| [prod-qa-walk marketplace-goods-services desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45531679246) | kompiuteris | `9351c8f2` | success | 2026-11-25 04:21 |
| [prod-qa-walk rota-repeat desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45530906637) | kompiuteris | `9351c8f2` | success | 2026-11-25 04:12 |
| [prod-qa-walk calendar-planning desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45530125520) | kompiuteris | `9351c8f2` | success | 2026-11-25 04:06 |
| [prod-qa-walk calendar-planning desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45529364582) | kompiuteris | `9351c8f2` | success | 2026-11-25 04:00 |
| [prod-qa-walk project-context desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45528500098) | kompiuteris | `9351c8f2` | success | 2026-11-25 03:54 |
| [prod-qa-walk project-execution desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45527187134) | kompiuteris | `9351c8f2` | success | 2026-11-25 03:45 |
| [prod-qa-walk project-execution desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45526418979) | kompiuteris | `9351c8f2` | cancelled | 2026-11-25 03:37 |
| [prod-qa-walk brigade-formation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45525671126) | kompiuteris | `9351c8f2` | failure | 2026-11-25 03:29 |
| [prod-qa-walk org-roster phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45524956787) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 03:23 |
| [prod-qa-walk org-roster desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45524151968) | kompiuteris | `9351c8f2` | success | 2026-11-25 03:17 |
| [prod-qa-walk notifications-inapp phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45523390092) | telefonas 390 px | `9351c8f2` | failure | 2026-11-25 03:11 |
| [prod-qa-walk worker-records-exports desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45522721334) | kompiuteris | `9351c8f2` | failure | 2026-11-25 03:05 |
| [prod-qa-walk chat-continuity phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45521939136) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 03:00 |
| [prod-qa-walk journal-confirm phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45521176371) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 02:53 |
| [prod-qa-walk journal-confirm desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45520355524) | kompiuteris | `9351c8f2` | success | 2026-11-25 02:47 |
| [prod-qa-walk jobs-search phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45519709774) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 02:41 |
| [prod-qa-walk jobs-search desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45519045516) | kompiuteris | `9351c8f2` | success | 2026-11-25 02:36 |
| [prod-qa-walk fresh-activation desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45518118789) | kompiuteris | `9351c8f2` | success | 2026-11-25 02:31 |
| [prod-qa-walk role-routes phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45516263167) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 02:24 |
| [prod-qa-walk role-routes desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45514480821) | kompiuteris | `9351c8f2` | success | 2026-11-25 02:10 |
| [prod-qa-walk learning-practice phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45513709123) | telefonas 375 px | `9351c8f2` | success | 2026-11-25 01:57 |
| [prod-qa-walk learning-practice phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45512766534) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 01:50 |
| [prod-qa-walk learning-practice phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45511762517) | telefonas 390 px | `9351c8f2` | cancelled | 2026-11-25 01:46 |
| [prod-qa-walk learning-practice desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45510927904) | kompiuteris | `9351c8f2` | success | 2026-11-25 01:37 |
| [prod-qa-walk agency-chain phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45509792010) | telefonas 375 px | `9351c8f2` | success | 2026-11-25 01:30 |
| [prod-qa-walk agency-chain phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45508473265) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 01:22 |
| [prod-qa-walk agency-chain desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45507268730) | kompiuteris | `9351c8f2` | success | 2026-11-25 01:13 |
| [prod-qa-walk need-intake phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45506567771) | telefonas 375 px | `9351c8f2` | success | 2026-11-25 01:05 |
| [prod-qa-walk need-intake phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45505865228) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 01:01 |
| [prod-qa-walk need-intake desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45505329056) | kompiuteris | `9351c8f2` | success | 2026-11-25 00:57 |
| [prod-qa-walk company-chain phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45503995400) | telefonas 375 px | `9351c8f2` | success | 2026-11-25 00:52 |
| [prod-qa-walk company-chain phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45502819504) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 00:44 |
| [prod-qa-walk company-chain desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45501303710) | kompiuteris | `9351c8f2` | success | 2026-11-25 00:36 |
| [prod-qa-walk profile-cv-history phone-375](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45498621415) | telefonas 375 px | `9351c8f2` | success | 2026-11-25 00:27 |
| [prod-qa-walk profile-cv-history phone](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45495693706) | telefonas 390 px | `9351c8f2` | success | 2026-11-25 00:09 |
| [prod-qa-walk profile-cv-history desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45493286279) | kompiuteris | `9351c8f2` | success | 2026-11-24 23:51 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45491824828) | kompiuteris | `9351c8f2` | success | 2026-11-24 23:37 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45490744872) | kompiuteris | `9351c8f2` | cancelled | 2026-11-24 23:30 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45489419989) | kompiuteris | `9351c8f2` | cancelled | 2026-11-24 23:22 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45483129787) | kompiuteris | `9351c8f2` | cancelled | 2026-11-24 22:45 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45483107962) | kompiuteris | `9351c8f2` | cancelled | 2026-11-25 00:45 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45482241619) | kompiuteris | `e15d1a68` | cancelled | 2026-11-24 22:39 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45481833789) | kompiuteris | `8282df6b` | cancelled | 2026-11-24 22:38 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45479747248) | kompiuteris | `8282df6b` | cancelled | 2026-11-24 22:34 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45479277660) | kompiuteris | `12c6d8e9` | cancelled | 2026-11-24 22:20 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475753692) | kompiuteris | `c01cd917` | cancelled | 2026-11-24 22:17 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475154538) | kompiuteris | `59fcbb72` | cancelled | 2026-11-24 21:58 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475147011) | kompiuteris | `d61ac3a3` | cancelled | 2026-11-24 21:54 |
| [prod-qa-walk company-governance desktop](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475145690) | kompiuteris | `0e0f55c9` | cancelled | 2026-11-24 22:00 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45475140384) | kompiuteris | `0e0f55c9` | cancelled | 2026-11-24 21:54 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474865216) | kompiuteris | `07f39afd` | cancelled | 2026-11-24 21:54 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474854864) | kompiuteris | `3f721e70` | cancelled | 2026-11-24 21:52 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474817874) | kompiuteris | `9066624e` | cancelled | 2026-11-24 21:52 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474808602) | kompiuteris | `71f6079b` | cancelled | 2026-11-24 21:52 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474794953) | kompiuteris | `94fa31a7` | cancelled | 2026-11-24 21:52 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474449822) | kompiuteris | `83c24800` | cancelled | 2026-11-24 21:52 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474303436) | kompiuteris | `3b0128bb` | cancelled | 2026-11-24 21:50 |
| [prod-qa-walk push](https://github.com/bandymuks1-stack/labourmarketai/actions/runs/45474295646) | kompiuteris | `f0bf2d8f` | cancelled | 2026-11-24 21:49 |

### Sujungti per laikotarpį (77)

- #3853 Verify calendar isolation with an independent test account
- #3852 Make buyer functions and the worker job search directly reachable
- #3850 Restore dashboard Back and open administration and work reports as separate screens
- #3849 Separate the People directory from its authorized functions
- #3848 Keep the calendar agenda open when changing the date or source
- #3846 Open reports and education functions on dedicated screens
- #3845 Give workplace actions and company people views clear navigation
- #3843 fix(navigation): expose moderation queues as visible function cards
- #3842 docs: record the approved reply moderation migration
- #3841 fix(cv): keep mobile career journey labels readable
- #3840 test(prod-qa): target the public job count directly
- #3839 docs(agents): require continuity across project sessions
- #3838 test(timesheets): open the existing report fold in production walk
- #3837 feat(timesheets): schedule journal reports using personal settings
- #3836 fix(timesheets): preserve approval context in read-only AI reports
- #3835 fix(timesheets): newer drafts no longer hide a published approval template
- #3834 fix(journal): retain activity with a trailing duration
- #3833 fix(timesheets): default to the displayed organization
- #3832 fix(instructions): align the personal list with its conversation scope
- #3831 fix(cv): use the existing education save for confirmed imports
- #3830 fix(journal): exclude reference codes from stated work time
- #3829 docs(services): record approved public search SQL apply
- #3828 fix(search): explain request limits and retry the query
- #3827 test(brigade): follow exact need and offer receipts
- #3826 fix(cv): restore professional journey entry and save final standard
- #3824 fix(cv): retain leadership history in Experience
- #3823 fix(cv): show work relationships in coherent themes
- #3822 fix(cv): preserve identity text contrast in light mode
- #3821 feat(cv): show sourced skill, evidence and business history graphics
- #3820 fix(marketing): explain the patent-backed platform in seven locales
- #3819 fix(navigation): keep translated goal labels whole on phones
- #3818 feat(services): explicit opt-in public personal-service search
- #3817 fix(brigades): preserve archived history without slowing the page
- #3815 fix(prod-qa): notifications-inapp posts this run's own need
- #3813 fix(ci): the production check queue keeps moving through deploys (owner P0)
- #3811 fix(brakes): preserve quiet periods across skipped runs and deployment retries
- #3810 docs(program): 12h status report 2026-11-24 21:45
- #3809 fix(chat): the task or stage state question can be answered (#3783 follow-up)
- #3808 fix(listings): browse and my listings as two tabs (0034)
- #3807 fix(profile): one block per screen — six tabs with their own address (0034)
- #3805 test(prod-qa): manager-chat proves the three chat fixes on desktop, 390 and 375
- #3803 fix(deploy): only the deploy-freeze label freezes, never a title alone
- #3800 fix(home): the e-mail check on the home says one thing (0032/0034)
- #3799 fix(buyer): the buyer workspace is four blocks, not one long page (0034)
- #3798 fix(journal): retain cooking skills alongside other work
- #3797 fix(public): role pages keep the explanation behind one fold
- #3795 fix(public): work chain shows the chosen stage, not six "not yet" rows
- #3794 fix(walks): the re-walk chain retries a brake refusal itself
- #3792 fix(org-home): approvals card without repeated or explanatory text (0032/0034)
- #3787 fix(landing): first screen without helper text (0032, 0034)
- #3786 fix(company): an existing company's form does not repeat its status
- #3784 fix(scouting): the matching notes sit in "How matching works", not above the candidates
- #3782 feat(cv): Living CV identity card, fact strip and one block per tab
- #3781 fix(home): no explanatory line under the home's next action (0032/0034)
- #3777 fix(deploy): retry an SSH connection that never reached the VPS
- #3775 feat(company): organization Living CV (owner P0 2026-11-24)
- #3734 Fit organization areas and signed-in functions on phones
- #3732 fix(history): preserve project links and keep person totals consistent
- #3730 fix(cv): chat CV import proposes the same skill claims as the profile
- #3729 fix(player-card): derive the card's history from the 0025 reader
- #3723 fix(review): a failed review-queue read is never "nothing to review"
- #3722 feat(hire): an accepted booking opens the hired person's work relationship [needs-human-gate]
- #3710 fix(chat): route job searches and vacancy publication to their flows
- #3707 fix(scouting): the no-needs empty state opens the one need door
- #3706 fix(candidates): one "How this works" fold on the drafts page
- #3704 fix(instructions): the worker is told; a direct hire can be instructed
- #3702 fix(mcp): preserve confirmed facts across chat and assistant writes
- #3327 fix(jobs): preserve search intent and clarify listing origins
- #3301 fix(experience): a dispute can be decided and a reply published (2.24)
- #3241 fix(projects): a project with a place carries its country
- #3168 fix(communication): refuse unfaithful message translations
- #3111 feat(db): one CV statement once, at the database [RED]
- #3008 fix(reports): documents tile says unavailable, not a false 0
- #2946 feat(db): RED-1 link an accepted service request to a proposal [RED]
- #2795 feat(db): let an acknowledged booking clash be recorded (RED #5 end)
- #2642 fix(jobs): the saved-jobs view never says nothing saved when it is not (owner waiver needed)
- #2403 fix(jobs): a title word no longer overrules a publisher's non-catalogue occupation (G-16 waiver needed)

### Atviri PR (105)

Kandidatai jungti 0 (prieš jungimą tikrinama iš naujo); konfliktuoja 53; CI nepraėjo 37; laukia peržiūros 21; RED (migracijos, RLS, saugumas) 64.

PR sugrupuoti pagal funkcinę sritį; srities viduje pirmiausia RED, tada paruošti, tada kiti. Blokatorius — pirmoji iš eilės priežastis (konfliktas, CI, peržiūra).

#### 1. Paskyra, registracija ir organizacijos (16)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2454](https://github.com/bandymuks1-stack/labourmarketai/pull/2454) | test(e2e): external MCP client conformance walk — DCR, PKCE, consent, token, use, refresh, revoke (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2713](https://github.com/bandymuks1-stack/labourmarketai/pull/2713) | feat(marketplace): goods purchase requests on listings, delivery fields [RED] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2809](https://github.com/bandymuks1-stack/labourmarketai/pull/2809) | ci(oauth): isolated OAuth test job on a local Supabase stack (B5a, RED) (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#2811](https://github.com/bandymuks1-stack/labourmarketai/pull/2811) | feat(db): OAuth door gate for direct database access (B1b, RED, ships off) (juodraštis) | RED | failure | none / none | CI nepraėjo: migration-safety |
| [#2812](https://github.com/bandymuks1-stack/labourmarketai/pull/2812) | feat(auth): user-controlled OAuth permissions — choose, review, change, revoke (B3, RED) (juodraštis) | RED | failure | none / none | CI nepraėjo: CodeQL, quality, migration-safety |
| [#2923](https://github.com/bandymuks1-stack/labourmarketai/pull/2923) | feat(mcp): curated assistant toolset for OAuth clients (10.4, RED draft, X-2) (juodraštis) | RED | success | untrusted / none | peržiūra tik nepatikimo autoriaus (botas / išorinis) |
| [#3220](https://github.com/bandymuks1-stack/labourmarketai/pull/3220) | feat(auth): bearer tokens admitted only for their audience (C-3) [owner gate] (juodraštis) | RED | success | untrusted / unclear | peržiūra tik nepatikimo autoriaus (botas / išorinis) |
| [#3226](https://github.com/bandymuks1-stack/labourmarketai/pull/3226) | feat(chat): new-message e-mail on by default, with opt-out (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3292](https://github.com/bandymuks1-stack/labourmarketai/pull/3292) | feat(invitations): decline an invitation from your own list (RED draft, not applied) (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3296](https://github.com/bandymuks1-stack/labourmarketai/pull/3296) | perf(auth): the login form is in the server HTML [needs-human-gate] (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3320](https://github.com/bandymuks1-stack/labourmarketai/pull/3320) | RED draft: company registration e-mails, request alerts and delivery control (Lane N) (juodraštis) | RED | success | none / no-block | konfliktas su main (reikia atnaujinti šaką) |
| [#3626](https://github.com/bandymuks1-stack/labourmarketai/pull/3626) | fix(privacy): respectful address in the consent strings and the sign-up legal notice (lt jūs, nl u, pl Państwo) (juodraštis) | RED | success | stale / unclear | R peržiūra ne dabartinei versijai (reikia naujos) |
| [#1835](https://github.com/bandymuks1-stack/labourmarketai/pull/1835) | test(global-access): production walk + local spec for LT SE DE IE VN US SA GE PH — draft keeps the picked country, onboarding offers every ISO country | GREEN | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2924](https://github.com/bandymuks1-stack/labourmarketai/pull/2924) | fix(oauth): consent screen names each permission in plain words + revoke path (juodraštis) | GREEN | failure | untrusted / none | CI nepraėjo: quality |
| [#3238](https://github.com/bandymuks1-stack/labourmarketai/pull/3238) | docs(security): chat alert race, one-line status in the register (juodraštis) | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3289](https://github.com/bandymuks1-stack/labourmarketai/pull/3289) | feat(teams): team structure views on the shared StructureTree; name search when inviting (Lane H, PR 3) (juodraštis) | GREEN | success | blocks / none | R peržiūra: blokuoja |

#### 2. Darbuotojo profilis, darbo žurnalas ir gyvas CV (19)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2362](https://github.com/bandymuks1-stack/labourmarketai/pull/2362) | docs(evidence): historical date correction v1, held (option C), no migration (juodraštis) | RED | success | stale / no-block | R peržiūra ne dabartinei versijai (reikia naujos) |
| [#2471](https://github.com/bandymuks1-stack/labourmarketai/pull/2471) | feat(privacy): external profile links shared only through the worker's per-company grant [RED] (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2474](https://github.com/bandymuks1-stack/labourmarketai/pull/2474) | feat(billing): free plan opens 3 unique worker profiles per organization [RED] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2685](https://github.com/bandymuks1-stack/labourmarketai/pull/2685) | feat(billing): Stripe Tax evidence + review routing, switched OFF (RED) (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2886](https://github.com/bandymuks1-stack/labourmarketai/pull/2886) | feat(agentai): daily aggregate growth export (registrations by utm, active + completed Living CVs) [RED] (juodraštis) | RED | failure | none / blocks | konfliktas su main (reikia atnaujinti šaką) |
| [#3311](https://github.com/bandymuks1-stack/labourmarketai/pull/3311) | RED draft: a former worker can claim the history an organization holds (Lane H) (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3324](https://github.com/bandymuks1-stack/labourmarketai/pull/3324) | feat(db): a moderator who is a party to an experience is refused in the database (2.24) [RED] (juodraštis) | RED | success | stale / no-block | konfliktas su main (reikia atnaujinti šaką) |
| [#3464](https://github.com/bandymuks1-stack/labourmarketai/pull/3464) | feat(organization-cv): public company CV via one k>=5 database function (RED) (juodraštis) | RED | failure | stale / stale | konfliktas su main (reikia atnaujinti šaką) |
| [#3763](https://github.com/bandymuks1-stack/labourmarketai/pull/3763) | test(prod-qa): an unavailable read is not a living CV screen (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3766](https://github.com/bandymuks1-stack/labourmarketai/pull/3766) | fix(prod-qa): provision the living CV account past onboarding; name the cause (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3772](https://github.com/bandymuks1-stack/labourmarketai/pull/3772) | fix(prod-qa): living CV screens target the worker's own CV; readable labels (P0) (juodraštis) | RED | success | blocks / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3254](https://github.com/bandymuks1-stack/labourmarketai/pull/3254) | feat(chat): work history, plan and search reads for assistants (juodraštis) | GREEN | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3276](https://github.com/bandymuks1-stack/labourmarketai/pull/3276) | test(e2e): worker fills profile and CV, employer search, CV isolation | GREEN | success | stale / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3350](https://github.com/bandymuks1-stack/labourmarketai/pull/3350) | test(e2e): two example CVs from synthetic accounts, kept as CI screenshots (juodraštis) | GREEN | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3654](https://github.com/bandymuks1-stack/labourmarketai/pull/3654) | ci(signup-isolated): fit the job budget; P-15 evidence and profile loops at 375 (juodraštis) | GREEN | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3701](https://github.com/bandymuks1-stack/labourmarketai/pull/3701) | test(e2e): the Living CV survives signing out and back in (juodraštis) | GREEN | success | no-block / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3731](https://github.com/bandymuks1-stack/labourmarketai/pull/3731) | test(roster): prove a roster name with no account reaches a Living CV (juodraštis) | GREEN | failure | blocks / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3737](https://github.com/bandymuks1-stack/labourmarketai/pull/3737) | test(hiring): prove an application stays on the person's own side (juodraštis) | GREEN | failure | none / none | CI nepraėjo: signup-isolated |
| [#3825](https://github.com/bandymuks1-stack/labourmarketai/pull/3825) | fix(cv): keep graph labels short and distinguish contexts (juodraštis) | GREEN | failure | untrusted / none | konfliktas su main (reikia atnaujinti šaką) |

#### 3. Įmonės darbai ir projektai (5)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2418](https://github.com/bandymuks1-stack/labourmarketai/pull/2418) | perf(spine): team-offer badge counts in one read [RED, not applied] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3230](https://github.com/bandymuks1-stack/labourmarketai/pull/3230) | feat(ops): operator alerts for waiting company applications (RED draft) (juodraštis) | RED | failure | untrusted / unclear | konfliktas su main (reikia atnaujinti šaką) |
| [#3295](https://github.com/bandymuks1-stack/labourmarketai/pull/3295) | RED draft: a team's company, a role in a team (team-lead label), a role on a project (Lane H design note) (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3670](https://github.com/bandymuks1-stack/labourmarketai/pull/3670) | fix(offers): thumb-sized offer buttons; walk the subcontractor chain on screen (juodraštis) | GREEN | success | stale / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3709](https://github.com/bandymuks1-stack/labourmarketai/pull/3709) | fix(projects): the project manager's buttons are the shared Button (juodraštis) | GREEN | success | none / none | laukia peržiūros |

#### 4. Poreikiai, darbo skelbimai ir atranka (16)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2227](https://github.com/bandymuks1-stack/labourmarketai/pull/2227) | feat(ingestion): vacancy scheduler watchdog migration (RED - human gate) (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2235](https://github.com/bandymuks1-stack/labourmarketai/pull/2235) | feat(db): RED draft — service_role-only expiry sweeps (needs-human-gate, NOT applied) (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2693](https://github.com/bandymuks1-stack/labourmarketai/pull/2693) | feat(db): vacancy retention reads protected ids; pin sentinel search_path [RED] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2993](https://github.com/bandymuks1-stack/labourmarketai/pull/2993) | feat(jobs): country + city for signed-out visitors [RED, not applied] (juodraštis) | RED | failure | none / unclear | konfliktas su main (reikia atnaujinti šaką) |
| [#2996](https://github.com/bandymuks1-stack/labourmarketai/pull/2996) | feat(seo): keyset sitemap paging [RED, not applied] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3021](https://github.com/bandymuks1-stack/labourmarketai/pull/3021) | chore(db): drop the exact-duplicate vacancy board index [RED, not applied] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3173](https://github.com/bandymuks1-stack/labourmarketai/pull/3173) | feat(jobs): country filter on the one public search [needs-human-gate] (juodraštis) | RED | failure | none / unclear | CI nepraėjo: quality |
| [#3208](https://github.com/bandymuks1-stack/labourmarketai/pull/3208) | fix(company-need): an answer the company did not give is stored as unknown (RED) (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3214](https://github.com/bandymuks1-stack/labourmarketai/pull/3214) | feat(company): signed-in company search, unconfirmed companies marked (RED draft, D2) (juodraštis) | RED | success | untrusted / no-block | konfliktas su main (reikia atnaujinti šaką) |
| [#3221](https://github.com/bandymuks1-stack/labourmarketai/pull/3221) | feat(mcp): public job search without sign-in on the ChatGPT door [owner gate] (juodraštis) | RED | success | untrusted / none | peržiūra tik nepatikimo autoriaus (botas / išorinis) |
| [#3256](https://github.com/bandymuks1-stack/labourmarketai/pull/3256) | feat(demand): unconfirmed companies' needs public only by explicit consent (RED, principle C) (juodraštis) | RED | success | none / unclear | konfliktas su main (reikia atnaujinti šaką) |
| [#3353](https://github.com/bandymuks1-stack/labourmarketai/pull/3353) | RED draft: an agency's placement term, accepted at the hire decision; opt-in to a suggested agency (Lane H) (juodraštis) | RED | success | none / stale | konfliktas su main (reikia atnaujinti šaką) |
| [#3651](https://github.com/bandymuks1-stack/labourmarketai/pull/3651) | feat(offers): agencies propose named candidates on open needs, anonymised (juodraštis) | RED | failure | stale / stale | konfliktas su main (reikia atnaujinti šaką) |
| [#3657](https://github.com/bandymuks1-stack/labourmarketai/pull/3657) | feat(privacy): providers see only order pseudonyms, never a need id [needs-human-gate] (juodraštis) | RED | failure | stale / blocks | CI nepraėjo: migration-safety |
| [#3222](https://github.com/bandymuks1-stack/labourmarketai/pull/3222) | feat(mcp): job-list widget for the ChatGPT door (Apps SDK) (juodraštis) | GREEN | success | blocks / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3721](https://github.com/bandymuks1-stack/labourmarketai/pull/3721) | fix(ui): services and candidate drafts use the shared Button (juodraštis) | GREEN | success | none / none | laukia peržiūros |

#### 5. Pokalbiai ir pranešimai (3)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2440](https://github.com/bandymuks1-stack/labourmarketai/pull/2440) | fix(db): null-safe owner check in append_assistant_message [RED, NOT applied] (juodraštis) | RED | failure | none / none | CI nepraėjo: quality, Vercel |
| [#3239](https://github.com/bandymuks1-stack/labourmarketai/pull/3239) | test(chat): A-B-C chat-revocation production walk and attachment proof (juodraštis) | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3249](https://github.com/bandymuks1-stack/labourmarketai/pull/3249) | fix(chat): attachment links work for 60 s instead of 300 s (juodraštis) | GREEN | success | blocks / none | R peržiūra: blokuoja |

#### 6. Prekyvietė (3)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#1045](https://github.com/bandymuks1-stack/labourmarketai/pull/1045) | fix(admin): repair the founder admin-grant path — narrow service_role column grants (owner-gated, UNAPPLIED) (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2746](https://github.com/bandymuks1-stack/labourmarketai/pull/2746) | feat(db): listing closed outcome + discarded draft never reopens [RED, NOT applied] (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3697](https://github.com/bandymuks1-stack/labourmarketai/pull/3697) | fix(marketplace): accepted service request says what is not built yet (juodraštis) | GREEN | success | none / none | konfliktas su main (reikia atnaujinti šaką) |

#### 7. Planai ir mokėjimai (16)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2165](https://github.com/bandymuks1-stack/labourmarketai/pull/2165) | feat(worker-activation): Nonstop inbound worker -> signup -> existing consent + supply-declaration screen (REVIEW ONLY; migration unapplied) (juodraštis) | RED | missing | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2203](https://github.com/bandymuks1-stack/labourmarketai/pull/2203) | feat(finance): project-to-invoice lifecycle v1 [RED, needs-human-gate, NOT applied] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2441](https://github.com/bandymuks1-stack/labourmarketai/pull/2441) | feat(billing): the second owner act — live checkouts need live_payments_enabled [RED: billing, no migration] (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#2647](https://github.com/bandymuks1-stack/labourmarketai/pull/2647) | feat(lmc): Stripe TEST top-ups credit once per payment [RED] (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2682](https://github.com/bandymuks1-stack/labourmarketai/pull/2682) | fix(billing): the pilot pass shows its plan name, fixed term and amount (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#2701](https://github.com/bandymuks1-stack/labourmarketai/pull/2701) | fix(billing): drop unproven VAT promise; record Stripe Tax decision (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#2704](https://github.com/bandymuks1-stack/labourmarketai/pull/2704) | feat(billing): organization invoices inside the account billing section (RED) (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3019](https://github.com/bandymuks1-stack/labourmarketai/pull/3019) | perf(db): row-independent policy calls run once per statement [RED] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3047](https://github.com/bandymuks1-stack/labourmarketai/pull/3047) | fix(billing): checkout route refuses a recurring order during the pilot pass [RED] (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3252](https://github.com/bandymuks1-stack/labourmarketai/pull/3252) | fix(billing): paused grants no grace; prove the test-mode lifecycle (juodraštis) | RED | success | untrusted / no-block | peržiūra tik nepatikimo autoriaus (botas / išorinis) |
| [#3305](https://github.com/bandymuks1-stack/labourmarketai/pull/3305) | test(billing): pin the FREE-limit transition rules (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3417](https://github.com/bandymuks1-stack/labourmarketai/pull/3417) | feat(billing): permanent VIP organizations hold the highest plan (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#3604](https://github.com/bandymuks1-stack/labourmarketai/pull/3604) | perf(rls): let 18 worker-lookup policies use the workers index [needs-human-gate] (juodraštis) | RED | missing | stale / unclear | konfliktas su main (reikia atnaujinti šaką) |
| [#3614](https://github.com/bandymuks1-stack/labourmarketai/pull/3614) | fix(pricing): the paid card names only what the paid plan adds (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#2842](https://github.com/bandymuks1-stack/labourmarketai/pull/2842) | docs(legal): paid-services terms draft v2 + EN + checkout checklist (for legal review, not published) (juodraštis) | GREEN | success | none / none | laukia peržiūros |
| [#3814](https://github.com/bandymuks1-stack/labourmarketai/pull/3814) | fix(public): owner decisions 11-24 — short claim, Sign up button, pricing folds, onboarding, gold accents | GREEN | success | unclear / none | peržiūros išvada neaiški |

#### 8. Kalbos ir rinkos (4)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2463](https://github.com/bandymuks1-stack/labourmarketai/pull/2463) | feat(db): ESCO cold locales archived on the VPS, hot set = UI locales [RED, not applied] (decision 0026) (juodraštis) | RED | success | blocks / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3232](https://github.com/bandymuks1-stack/labourmarketai/pull/3232) | feat(privacy): Swedish consent texts with the RED hash re-pin (draft, not applied) (juodraštis) | RED | success | untrusted / no-block | konfliktas su main (reikia atnaujinti šaką) |
| [#3248](https://github.com/bandymuks1-stack/labourmarketai/pull/3248) | feat(db): save_customer_request_v2, a buyer request records kind and language (RED) (juodraštis) | RED | success | untrusted / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3854](https://github.com/bandymuks1-stack/labourmarketai/pull/3854) | Keep signed-in navigation and function directories usable on phones | GREEN | pending | none / none | CI nebaigtas: signup-isolated (shard 2/2), signup-isolated (shard 1/2), quality |

#### 9. Administravimas, privatumas ir saugumas (1)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2747](https://github.com/bandymuks1-stack/labourmarketai/pull/2747) | feat(privacy): free workers discoverable by default — one ledger, notice first, one-tap objection [RED] (juodraštis) | RED | success | none / none | konfliktas su main (reikia atnaujinti šaką) |

#### 10. Pagalbininkai ir dirbtinis intelektas (4)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#2970](https://github.com/bandymuks1-stack/labourmarketai/pull/2970) | fix(ops): ai-failing counts technical failures over attempted runs | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3166](https://github.com/bandymuks1-stack/labourmarketai/pull/3166) | feat(ai): monthly euro cap on AI vendor runs | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3713](https://github.com/bandymuks1-stack/labourmarketai/pull/3713) | refactor(readers): six readers share foldText (AI-10) | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3796](https://github.com/bandymuks1-stack/labourmarketai/pull/3796) | docs(agents): attribute the deploy-freeze emergency rule honestly (juodraštis) | GREEN | success | none / none | laukia peržiūros |

#### 11. Mokymasis (2)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#3307](https://github.com/bandymuks1-stack/labourmarketai/pull/3307) | feat(marketing): audience pages for education and service providers (juodraštis) | GREEN | success | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3347](https://github.com/bandymuks1-stack/labourmarketai/pull/3347) | docs(education): design for the public programme catalogue and institution↔employer cooperation (Lane L) (juodraštis) | GREEN | success | none / no-block | laukia peržiūros |

#### 13. Infrastruktūra ir veikimas (16)

| PR | Pavadinimas | Klasė | CI | R / R2 | Blokatorius |
|---|---|---|---|---|---|
| [#1577](https://github.com/bandymuks1-stack/labourmarketai/pull/1577) | feat(catalogue): office & professional professions — seed, mirror, lexicon (W6 G-D2, RED draft) (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#2420](https://github.com/bandymuks1-stack/labourmarketai/pull/2420) | perf(db): supply-count cron skips the full scan when nothing changed [RED, not applied] (juodraštis) | RED | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3752](https://github.com/bandymuks1-stack/labourmarketai/pull/3752) | docs(commercial): approved target tiers FREE/START €95/BUSINESS €495/PREMIUM €995 + sale gate (juodraštis) | RED | success | none / none | laukia peržiūros |
| [#1617](https://github.com/bandymuks1-stack/labourmarketai/pull/1617) | chore(ci): bump github/codeql-action/analyze from 4.37.3 to 4.37.9 | GREEN | failure | blocks / none | CI nepraėjo: Analyze (javascript-typescript) |
| [#1619](https://github.com/bandymuks1-stack/labourmarketai/pull/1619) | chore(ci): bump github/codeql-action/init from 4.37.3 to 4.37.9 | GREEN | failure | blocks / none | CI nepraėjo: Analyze (javascript-typescript) |
| [#1620](https://github.com/bandymuks1-stack/labourmarketai/pull/1620) | chore(ci): bump actions/upload-artifact from 4 to 7 | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#2198](https://github.com/bandymuks1-stack/labourmarketai/pull/2198) | feat(voice): transcription production deploy bundle + runbook (COM-6) | GREEN | success | none / none | laukia peržiūros |
| [#2356](https://github.com/bandymuks1-stack/labourmarketai/pull/2356) | chore(deps-dev): Bump eslint-config-next from 15.5.24 to 15.5.29 in the next-framework group across 1 directory | GREEN | failure | stale / none | CI nepraėjo: quality |
| [#3178](https://github.com/bandymuks1-stack/labourmarketai/pull/3178) | feat(seo): RU and TR worker guides for ten European countries (juodraštis) | GREEN | failure | none / none | konfliktas su main (reikia atnaujinti šaką) |
| [#3270](https://github.com/bandymuks1-stack/labourmarketai/pull/3270) | feat(nav): signed-in home on the shared goal navigator (Lane A2 on Lane A's components) (juodraštis) | GREEN | success | blocks / none | R peržiūra: blokuoja |
| [#3708](https://github.com/bandymuks1-stack/labourmarketai/pull/3708) | fix(ui): three view switches use the shared chip (juodraštis) | GREEN | success | none / none | laukia peržiūros |
| [#3747](https://github.com/bandymuks1-stack/labourmarketai/pull/3747) | chore(deps): Bump react-dom and @types/react-dom | GREEN | failure | none / none | CI nepraėjo: quality, e2e-smoke, ios |
| [#3748](https://github.com/bandymuks1-stack/labourmarketai/pull/3748) | chore(deps): Bump expo from 57.0.18 to 57.0.33 | GREEN | success | none / none | laukia peržiūros |
| [#3749](https://github.com/bandymuks1-stack/labourmarketai/pull/3749) | chore(deps): Bump @supabase/supabase-js from 2.106.0 to 2.119.2 | GREEN | failure | none / none | CI nepraėjo: ios |
| [#3750](https://github.com/bandymuks1-stack/labourmarketai/pull/3750) | chore(deps): Bump @expo/metro-runtime from 57.0.14 to 57.0.18 | GREEN | failure | none / none | CI nepraėjo: ios |
| [#3801](https://github.com/bandymuks1-stack/labourmarketai/pull/3801) | ci: heavy non-required checks wait for a PR to be ready (juodraštis) | GREEN | failure | no-block / none | CI nepraėjo: core-journeys |

## A5. Realus produkto veikimas pagal sritis

Būsenos imamos tik iš registro. Per laikotarpį registro funkcijų būsenos nepakeistos.

| Sritis | Iš viso | VEIKIA PRODUKCIJOJE | TIK KODE | TIK CI PATIKRINTA | NEPATIKRINTA | NEVEIKIA | NEĮGYVENDINTA | BLOKUOTA |
|---|---|---|---|---|---|---|---|---|
| Registracija | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 0 |
| Profiliai ir CV | 37 | 29 | 2 | 0 | 0 | 1 | 0 | 5 |
| Darbo paieška | 5 | 5 | 0 | 0 | 0 | 0 | 0 | 0 |
| Poreikių skelbimas | 5 | 4 | 1 | 0 | 0 | 0 | 0 | 0 |
| Kandidatavimas ir įdarbinimas | 12 | 11 | 1 | 0 | 0 | 0 | 0 | 0 |
| Agentūrų veikla | 25 | 22 | 1 | 0 | 0 | 0 | 2 | 0 |
| Organizacijų valdymas ir projektai | 42 | 39 | 2 | 0 | 0 | 0 | 0 | 1 |
| Mokymas ir praktika | 10 | 7 | 0 | 0 | 0 | 0 | 1 | 2 |
| Komunikacija | 21 | 15 | 1 | 0 | 0 | 0 | 2 | 3 |
| Prekyvietė | 22 | 15 | 0 | 0 | 0 | 0 | 6 | 1 |
| Mokėjimai | 29 | 5 | 6 | 1 | 0 | 2 | 8 | 7 |
| AI funkcijos ir MCP | 26 | 11 | 0 | 0 | 0 | 1 | 3 | 11 |
| Kalbos ir mobilus naudojimas | 18 | 12 | 0 | 0 | 0 | 0 | 0 | 6 |
| Saugumas, privatumas ir administravimas | 24 | 18 | 0 | 2 | 0 | 1 | 0 | 3 |
| Rinkos žinios | 6 | 6 | 0 | 0 | 0 | 0 | 0 | 0 |
| Infrastruktūra ir veikimas | 17 | 11 | 2 | 1 | 0 | 2 | 0 | 1 |

Papildomos patikros, matuotos ne funkcijų eilutėse (paskutinis matavimas registre):

| Patikra | Matuota | Rezultatai |
|---|---|---|
| SEO | 2026-11-04 | PASS 9, BLOCKED 1, FAIL 1, NOT VERIFIED 2 |
| GEO (AI paieškos varikliai) | 2026-11-04 | PASS 5, NOT VERIFIED 1 |
| Vidinė paieška | 2026-11-04 | FAIL 3, PASS 5, NOT VERIFIED 2 |
| UX/UI (neprisijungus) | 2026-11-04 | PASS 15 |

## A6. Pilnumo kontrolė

- Patvirtinta apimtis: 287 funkcijų (registras; dublikatai ir papildomi testai neskaičiuojami).
- Veikia produkcijoje: 200. Neužbaigta: 87 (sąrašas žemiau ir A7).
- Regresijos registre: 13.1.

### Neužbaigti reikalavimai ir kitas veiksmas

| ID | Funkcija | Būsena | Trūkumas | Atsakingas | Kitas veiksmas |
|---|---|---|---|---|---|
| 1.3 | Slaptažodžio atkūrimas | VEIKIA PRODUKCIJOJE (dalinai) | no repeatable production walk yet (D-4 mailbox walk #2903 pending the owner) | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 1.4 | Pirmieji žingsniai po registracijos | VEIKIA PRODUKCIJOJE (dalinai) | open: UF-4 (first real user 2026-11-04) | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 1.8 | Viena organizacija, keli veiklos tipai | BLOKUOTA | Nėra produkcijos įrodymo | N / B (registracija, laiškai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 1.9 | Nariai, kvietimai ir vaidmenys | VEIKIA PRODUKCIJOJE (dalinai) | expired-invitation and project-linked invitation not walked in production | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 2.2 | Darbo kortelė | VEIKIA PRODUKCIJOJE (dalinai) | **2026-11-06: Save on a page the browser translates killed the screen, with the row stored (real report 11-05); #3113 and #3114, walk availability-save 42207699886 on ae2cf083a, 20/20, translator DOM swap emulated in real Chrome, plus 5 other languages and the education and certificate forms. Real sign-out and new sign-in not walked; Chrome's own translator not run** | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.3 | CV įkėlimas ir patvirtinimas | VEIKIA PRODUKCIJOJE (dalinai) | New imported education/certificate duplication fixed and production-verified by #3111. Historical duplicates remain unchanged. | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.4 | Gyvasis CV | VEIKIA PRODUKCIJOJE (dalinai) | [Final person/company design standard](../design/living-cv-reference-2026-11-24/README.md); premium redesign deferred for core functions | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.7 | Išsilavinimas | VEIKIA PRODUKCIJOJE (dalinai) | fixed by #3089 and proven in prod walk profile-cv-history 41994411748 2026-11-05 on a6dd80110 (24/24, the runner's Chrome, headless, scripted): education, achievements and experience each show a failed save with no row and the typed text kept, a saved row in under 1 s, one row after a reload and after a repeat save, and a removal in under 1 s. No person in real Chrome yet. Before #3089 a saved row took 6 to 30 s under load and a repeat save stored it twice. Repeat/concurrent CV import duplication closed by #3111 and production walk 46067486489; in the earlier run 41994411748 the summary restore was stored (HTTP 200) but "saved" did not show within 30 s, cause unknown, seen once; open: UF-5 suggestion (first real user 2026-11-04) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.10 | Nuorodos į kitus profilius | BLOKUOTA | Nėra produkcijos įrodymo | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.17 | Europos profesijų klasifikatorius | TIK KODE | Nėra produkcijos įrodymo | G / H (#3354 CV) | Owner: RED #2463 and quota |
| 2.19 | Darbo žurnalas | VEIKIA PRODUKCIJOJE (dalinai) | AI suggestions stay BLOCKED in 10.9 (owner AI keys); the honest off-state is proven | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.24 | Patirties įrašai ir ginčai | NEVEIKIA | Nėra produkcijos įrodymo | G / H (#3354 CV) | Lane C: #3301. Owner: merge and deploy. Then a production walk by an administrator |
| 2.27 | Įmonės istorinių įrašų įkėlimas | BLOKUOTA | Nėra produkcijos įrodymo | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.28 | Senų įrašų sujungimas | BLOKUOTA | Nėra produkcijos įrodymo | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.30 | Žurnalas balsu | BLOKUOTA | Nėra produkcijos įrodymo | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.36 | Žurnalo šablonai pagal profesiją | TIK KODE | owner decision: activate one profession template for the synthetic worker (production data change) | G / H (#3354 CV) | Coordinator: add a walk step for a profession template |
| 2.37 | Įrašo atsisakymas | BLOKUOTA | a person WITHOUT an account: owner decision ARCH-5; production walk step for the linked person | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 3.1 | Įmonės pradžia | VEIKIA PRODUKCIJOJE (dalinai) | large-org timing not measured | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.13 | Projekto operacijų lenta | VEIKIA PRODUKCIJOJE (dalinai) | outsider-refusal step E-13 still to re-run (spec fixed #2702) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.14 | Darbų planavimas ir kalendorius | VEIKIA PRODUKCIJOJE (dalinai) | open: UF-6 (first real user 2026-11-04) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.22 | Žmonių įkėlimas | VEIKIA PRODUKCIJOJE (dalinai) | spec fault fixed #2667 | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.30 | Įmonės nustatymai ir pagalbos prašymas | VEIKIA PRODUKCIJOJE (dalinai) | 10-23 failure was a walk-spec defect (#2702) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.32 | Įrankiai ir turtas | VEIKIA PRODUKCIJOJE (dalinai) | D-2 fixed | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.34 | Projekto eigos prognozė | TIK KODE | wire storage + recompute modes (#2738), then walk a project with enough recorded work | H (organizacijos) | Coordinator: install the cron (#2738), then walk a project with enough recorded work |
| 3.35 | Persidengiančių įsipareigojimų įspėjimas | TIK KODE | flow + production walk | H (organizacijos) | Owner: RED #2795. Coordinator: walk the flow |
| 3.36 | Įmonės gyvasis CV | VEIKIA PRODUKCIJOJE (dalinai) | public company-profile block (k≥5 aggregates) is #3464, RED, not merged — member view only until then | H (organizacijos) | 2026-11-26: #3823/#3824 production verified; final person/company standard in [existing design reference](../design/living-cv-reference-2026-11-24/README.md); premium redesign deferred for core user functions |
| 4.4 | Viešoji darbo skelbimų lenta | VEIKIA PRODUKCIJOJE (dalinai) | open: UF-1, UF-2, UF-7 (first real user 2026-11-04) | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.5 | Žmonių ir darbų suderinimas | VEIKIA PRODUKCIJOJE (dalinai) | older needs await an owner-approved backfill | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.6 | Komandos paieška ir pasiūlymas | VEIKIA PRODUKCIJOJE (dalinai) | pricing note fixed #2687 | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.9 | Išsaugotos paieškos ir pranešimai | VEIKIA PRODUKCIJOJE (dalinai) | not walked in production | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.18 | Duomenų atskleidimas darbdaviui | BLOKUOTA | Nėra produkcijos įrodymo | A / C (paieška, atranka) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 4.22 | Trys nemokami profilių peržiūrėjimai | NEĮGYVENDINTA | owner approval + figures | A / C (paieška, atranka) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 4.30 | Kandidatas, sprendimas, poreikio uždarymas | TIK KODE | agency commissions (RED #3353, not merged) and agency-to-agency are not built/proven, so the whole row stays unverified | A / C (paieška, atranka) | GREEN executor: decision and history UI. Coordinator: walk |
| 5.5 | Žinučių vertimas | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | E (pranešimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 5.7 | Pranešimai el. paštu | VEIKIA PRODUKCIJOJE (dalinai) | not walked in production | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.8 | Pranešimai telefone | BLOKUOTA | owner: VAPID keys + real delivery test | E (pranešimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 5.9 | Savaitės apžvalga | VEIKIA PRODUKCIJOJE (dalinai) | by design a worker who visited that week gets the digest in-app only | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.11 | Darbuotojo kalendorius | VEIKIA PRODUKCIJOJE (dalinai) | open: UF-6 (first real user 2026-11-04) | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.13 | Užsakymas, sutikimas, darbas | VEIKIA PRODUKCIJOJE (dalinai) | the acknowledged-overlap path stays RED #2795 (constraint not relaxed); plain accept works | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.15 | Balsas kaip lygiavertis būdas | TIK KODE | no prod voice walk | E (pranešimai) | Owner: voice host (deferred 2026-10-08) |
| 5.16 | Įspėjimai savininkui | BLOKUOTA | Nėra produkcijos įrodymo | E (pranešimai) | Coordinator: private record |
| 5.20 | Savos automatizacijos | NEĮGYVENDINTA | build | E (pranešimai) | None now. Owner schedules it if wanted |
| 5.21 | SMS ir WhatsApp kanalai | NEĮGYVENDINTA | owner: paid channel provider (separate approval) | E (pranešimai) | None now. Owner schedules it if wanted |
| 6.4 | Pirkėjo erdvė | VEIKIA PRODUKCIJOJE (dalinai) | open security/permission item — details kept out of the public repository (owner rule) | C (prekyvietė) | Pašalinti likusį trūkumą |
| 6.8 | Komandiruotės | VEIKIA PRODUKCIJOJE (dalinai) | fixed by #2706 (rpc .catch crash) | C (prekyvietė) | Pašalinti likusį trūkumą |
| 6.11 | Pasirengimas darbui užsienyje | VEIKIA PRODUKCIJOJE (dalinai) | copy D-2 | C (prekyvietė) | Coordinator: Chrome check of the public part |
| 6.12 | Tarptautiniai sandoriai | NEĮGYVENDINTA | owner: decide whether 6.6 contracts + 6.11 cross-border readiness suffice | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.13 | Prekių užsakymai | NEĮGYVENDINTA | depends on payments for goods (only org plans are armed); owner design | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.14 | Logistika | NEĮGYVENDINTA | depends on 6.13 | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.21 | Viešas verslo puslapis | BLOKUOTA | Nėra produkcijos įrodymo | C (prekyvietė) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 6.22 | Būstas | NEĮGYVENDINTA | owner scope, then build | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.23 | Paslaugos įvertinimas ir ginčai | NEĮGYVENDINTA | owner policy, then build | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.24 | Paslaugų srautas telefone | NEĮGYVENDINTA | owner to confirm | C (prekyvietė) | None now. Owner schedules it if wanted |
| 7.2 | Nemokamas planas: vienas atviras poreikis | TIK CI PATIKRINTA | Nėra produkcijos įrodymo | D (mokėjimai) | Coordinator: a QA organization off the pilot, then walk the limit |
| 7.6 | Mokėjimų įrašų atkūrimas | BLOKUOTA | owner VPS step | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.7 | Rankinis bandomojo plano suteikimas | BLOKUOTA | Nėra produkcijos įrodymo | D (mokėjimai) | Coordinator: fix the walk harness, re-run |
| 7.8 | Kreditų sąskaita | BLOKUOTA | Nėra produkcijos įrodymo | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.9 | Kreditų papildymas ir planų pakopos | NEĮGYVENDINTA | owner prices; LMC owner-locked | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.11 | Atidėti planai | NEĮGYVENDINTA | owner prices | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.12 | Dirbtinio intelekto kaštų skaičiavimas | BLOKUOTA | Nėra produkcijos įrodymo | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.13 | Užsakymų riba pagal planą | TIK KODE | needs an org at its booking limit (synthetic Gama is on the pilot) | D (mokėjimai) | Coordinator: a QA organization at its booking limit, then walk |
| 7.14 | Skelbimų vertimo teisė | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.15 | Metinė prenumerata | BLOKUOTA | owner: approve #2685 and decide when to show EUR 99 | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.17 | Dvigubo apmokestinimo apsauga | VEIKIA PRODUKCIJOJE (dalinai) | 2 stale open checkout ops | D (mokėjimai) | Coordinator: close the 2 stale open checkout operations; name the run |
| 7.18 | Mokėjimas keičia teises | TIK KODE | missing evidence: payment failure or expiry -> rights withdrawn (TEST-mode failed payment scenario, or the pilot's own expiry 2026-11-22) | D (mokėjimai) | Coordinator: walk failure and expiry in Stripe TEST (7.4) |
| 7.19 | Grąžinimai ir ginčai | BLOKUOTA | owner refund policy + TEST walk | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.20 | Sąskaitos platformoje | NEĮGYVENDINTA | build Stripe invoice read for the org | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.21 | Atsiskaitymo portalas | TIK KODE | missing evidence: a second billing manager of the same org opens the portal | D (mokėjimai) | Coordinator: a second billing manager in the walk |
| 7.22 | Mokamų funkcijų teisės ir ribos | TIK KODE | missing evidence: the other paid-feature limits (profile views #2474, VIP) are not built/applied | D (mokėjimai) | Owner: #2474 and the limits. Coordinator: walk |
| 7.23 | Kreditų pirkimas | NEĮGYVENDINTA | owner: packages, VAT, refund; LMC owner-locked | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.24 | Kreditai po vieno mokėjimo | NEĮGYVENDINTA | depends on 7.23 | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.25 | Kreditų likutis ir istorija | TIK KODE | open security/permission item — details kept out of the public repository (owner rule) | D (mokėjimai) | Coordinator: private record |
| 7.26 | Kreditų išleidimas ir grąžinimas | NEĮGYVENDINTA | depends on 7.23 | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.27 | Nemokamas VIP patvirtintoms įmonėms | NEVEIKIA | owner #2474 | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.28 | Pardavėjas ir sąlygos | NEVEIKIA | owner/legal clauses (RED); meta-text removal in progress | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.29 | PVM skaičiavimas | TIK KODE | Nėra produkcijos įrodymo | D (mokėjimai) | Owner + legal: RED #2685 |
| 7.30 | Sąskaitos ir priėmimo aktai iš žurnalo | NEĮGYVENDINTA | owner: invoicing rules per country, then build | D (mokėjimai) | None now. Owner schedules it if wanted |
| 7.31 | Planai darbuotojams ir įmonėms | NEĮGYVENDINTA | owner: final tiers, limits and prices (separate approval); no pricing change before that | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.1 | Svetainės kalbos | VEIKIA PRODUKCIJOJE (dalinai) | D-1 fixed | E / F (kalbos, mobilus) | Coordinator: re-run sectors-languages |
| 8.3 | Automatinis vertimas | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.5 | Devynios pirmosios rinkos | BLOKUOTA | Activating the 5 markets needs ~9400 missing keys per locale plus the [EN] placeholders translated and reviewed (owner: translation source/budget decision; zero paid AI policy) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.9 | Viešas įmonės profilis | BLOKUOTA | owner: allow a synthetic public profile for the walk, or wait for a real organization to opt in | E / F (kalbos, mobilus) | Coordinator: fix the walk harness, re-run |
| 8.13 | Programėlė telefonui | BLOKUOTA | Nėra produkcijos įrodymo | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.14 | Nuorodos į programėlę | BLOKUOTA | Nėra produkcijos įrodymo | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.15 | Programėlių parduotuvės | BLOKUOTA | owner store accounts (Google Play, Apple, EAS) + ARCH-6 | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.17 | Programėlė Android telefonui | VEIKIA PRODUKCIJOJE (dalinai) | not in Google Play (see 8.15) | E / F (kalbos, mobilus) | Owner: Google Play account (8.15) |
| 8.18 | Programėlė iPhone | VEIKIA PRODUKCIJOJE (dalinai) | need submission not tested on iOS (open, owner decision); first attempt can stall on the system Save-Password sheet; not in the App Store (see 8.15) | E / F (kalbos, mobilus) | Owner: Apple account (8.15) |
| 9.8 | Duomenų prieigos taisyklės | VEIKIA PRODUKCIJOJE (dalinai) | cleanup candidate backfill snapshot (RED) | R2 (saugumas) | Coordinator: a read-only catalog run, stated in the private record |
| 9.9 | Veiksmų žurnalas | TIK CI PATIKRINTA | open security/permission item — details kept out of the public repository (owner rule) | R2 (saugumas) | Coordinator: private record |
| 9.10 | Užklausų ribojimas | VEIKIA PRODUKCIJOJE (dalinai) | in-memory per instance; real-IP depends on VPS cloudflare.inc | R2 (saugumas) | Coordinator: private record |
| 9.16 | Rekomendavimo sąsaja | BLOKUOTA | Nėra produkcijos įrodymo | R2 (saugumas) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 9.17 | Vidinis pasiūlos srautas | TIK CI PATIKRINTA | readback 1x/24 h vs 4/day intended | R2 (saugumas) | Coordinator: settle the intended readback cadence, then a job run |
| 9.19 | Importo bandymų erdvė | BLOKUOTA | owner: enable flag if wanted | R2 (saugumas) | None now. Owner schedules it if wanted |
| 9.20 | Stebėjimų tikrintuvas | BLOKUOTA | owner: enable flag if wanted | R2 (saugumas) | None now. Owner schedules it if wanted |
| 9.22 | Aplinkos nustatymų patikra | VEIKIA PRODUKCIJOJE (dalinai) | open security/permission item — details kept out of the public repository (owner rule) | R2 (saugumas) | Coordinator: private record |
| 9.23 | Duomenų bazės funkcijų kontrolė | VEIKIA PRODUKCIJOJE (dalinai) | 3 functions mutable search_path (RED R-2) | R2 (saugumas) | Coordinator: RED R-2, private record |
| 9.24 | Saugumo incidentų tvarkymas | VEIKIA PRODUKCIJOJE (dalinai) | CSP has no report-uri | R2 (saugumas) | Coordinator: private record |
| 9.25 | Saugumo perspėjimai | NEVEIKIA | open security/permission item — details kept out of the public repository (owner rule) | R2 (saugumas) | Coordinator: private record |
| 10.1 | Atvira sąsaja dirbtinio intelekto programoms | VEIKIA PRODUKCIJOJE (dalinai) | tools/list 233 tools on c3df7431d; the row title's 229 predates #2889/#2895 | F (AI, MCP) | Pašalinti likusį trūkumą |
| 10.3 | Prisijungimas dirbtinio intelekto programoms | VEIKIA PRODUKCIJOJE (dalinai) | #2454 (the spec) awaits owner merge; a security item is open (details in the private record) | F (AI, MCP) | Pašalinti likusį trūkumą |
| 10.4 | Dirbtinio intelekto leidimų sritys | NEĮGYVENDINTA | auth path = RED; design draft #2923; final set = owner decision X-2 | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.5 | Sąrašai dirbtinio intelekto parduotuvėse | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.6 | Dirbtinio intelekto pagalba | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.7 | Pokalbio ketinimų atpažinimas | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.8 | CV sutvarkymas dirbtiniu intelektu | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.9 | Žurnalo siūlymai | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.10 | Paaiškinimai | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.15 | Pagalbininkų vykdymas | NEĮGYVENDINTA | owner AGENT-1..4 decisions; ARCHITECTURE_ONLY | F (AI, MCP) | None now. Owner schedules it if wanted |
| 10.16 | Pagalbininkai kaip dalyviai | NEĮGYVENDINTA | owner AGENT-1..4 decisions | F (AI, MCP) | None now. Owner schedules it if wanted |
| 10.20 | Senų skelbimų šalinimas | NEVEIKIA | open security/permission item — details kept out of the public repository (owner rule) | F (AI, MCP) | Coordinator: private record |
| 10.21 | Statistikos importas | BLOKUOTA | owner: allow scheduled import | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.22 | Partnerio organizacijos sąsaja | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.24 | Savo serverio vertimas | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.25 | Debesų dirbtinis intelektas | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.26 | Programų konkursas | BLOKUOTA | Nėra produkcijos įrodymo | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 11.8 | Mokymų ir pažymėjimų sąrašas | BLOKUOTA | engaged non-members and learners cannot be assigned training: owner-gated, RED #2816 (draft) — the only reason this row is not LIVE_VERIFIED | L (mokymasis) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 11.9 | Mokymosi peržiūra žmogaus akimis | BLOKUOTA | owner: the menu door; then a production walk | L (mokymasis) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 11.10 | Ankstesnio mokymosi pripažinimas | NEĮGYVENDINTA | owner, RED schema | L (mokymasis) | None now. Owner schedules it if wanted |
| 12.2 | Darbo rinkos žinios | VEIKIA PRODUKCIJOJE (dalinai) | copy D-2 | koordinatorius | Coordinator: Chrome check; copy D-2 stays open |
| 12.4 | Poreikio atpažinimas | VEIKIA PRODUKCIJOJE (dalinai) | duration-vs-headcount follow-up #2694 (auto-merge after regression tests); re-check after deploy; crews not representable yet (flagged) | koordinatorius | Pašalinti likusį trūkumą |
| 13.1 | Svetainės talpinimas ir atnaujinimas | NEVEIKIA | REGRESIJA. REGRESSION-class infra: GitHub-runner → VPS inbound loss now fails production walks; provider network fault probable, not proven; Hostinger ticket pending owner | M / koordinatorius | Coordinator: private record |
| 13.4 | Duomenų bazės talpa | TIK CI PATIKRINTA | Nėra produkcijos įrodymo | M / koordinatorius | Coordinator: read the plan and capacity, name the date |
| 13.5 | Atsarginės kopijos | VEIKIA PRODUKCIJOJE (dalinai) | Per part, 2026-11-05. PASS: start after Quality Gates on main, guard skip (41834401403, #3067); a backup started by a merge (41981561592); freshness job fresh path (41834401352); full backup + restore drill + shipping + stored grants (41824425911); grants proof and mismatch stop (41822877894, 41819279617); the failure issue closing (#3058). NOT VERIFIED: a backup started by the schedule (first slot since #3051 fired 2026-11-04 18:45 UTC, at least 3 h late, and the guard skipped it as it should, 41890262254; the 2026-11-05 00:28 UTC slot skipped too, 12 h after the last backup, 41941621226; measured over 7 days, frequent workflows lost 83-98% of slots and daily ones started 6-8 h late); the 26 h freshness job's stale path; the failure issue opening from a run on main; decrypting a stored file (last done 2026-11-03 on the VPS with its key; the check of today's file was refused to the agent session); the owner's offline key decrypting (never shown); a restore into a real Supabase project. VPS watchdog: NOT INSTALLED, on hold by the owner's order of 2026-11-05 (no root install; the 2026-11-04 approval no longer stands). A non-root variant is prepared for review only in draft #3104; installing it needs a separate owner approval. The owner approved an admin alert address; that it receives mail is not yet shown. Retention from the receiver, 2026-11-04: 4 dumps and 3 file bundles kept, 14-day rotation, 20,809 MB free, 366 MB a pair. No automatic off-site copy; a Backblaze plan is private and not activated (owner decision). Manual: encrypted files of 2026-11-03 on the owner's PC; Supabase managed backups (list not read). | M / koordinatorius | Pašalinti likusį trūkumą |
| 13.6 | Reguliarūs foniniai darbai | VEIKIA PRODUKCIJOJE (dalinai) | 1 erasure notice queued (no SMTP) | M / koordinatorius | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 13.8 | Pakeitimų žurnalo suderinimas | VEIKIA PRODUKCIJOJE (dalinai) | record/merge #2410 | M / koordinatorius | Coordinator: name a production parity run |
| 13.9 | Ryšys su kodo saugykla | BLOKUOTA | Nėra produkcijos įrodymo | M / koordinatorius | Coordinator: private record |
| 13.13 | Funkcijų prieinamumo sąrašas | TIK KODE | Nėra produkcijos įrodymo | M / koordinatorius | Coordinator: Chrome check of the catalogue's surfaces |
| 13.14 | Išimčių valdymas | VEIKIA PRODUKCIJOJE (dalinai) | live parity gate skipped: CI role lacks USAGE on supabase_migrations (owner GOV-1) | M / koordinatorius | Coordinator: restore the live parity read for CI |
| 13.16 | Naršyklės klaidų pranešimai | TIK KODE | Nėra produkcijos įrodymo | M / koordinatorius | Coordinator: find primary evidence or mark not built |
| 13.17 | Aplinkos suderinimas po perkėlimo | NEVEIKIA | OWNER+LEGAL: AI off coincides with owner 10-15 Gemini personal-data restriction (needs billed key + AI_GEMINI_PAID_TIER_CONFIRMED=1 / DPA). SMTP: LM_SMTP_PASS + INVITE_EMAIL_PROVIDER=smtp via lm-env-set.sh | M / koordinatorius | Owner: the decision in the Reason column. Then the coordinator applies or walks |

### Naujai aptiktos ar patvirtintos funkcijos ir prognozė

**Prognozė (sąlyginė, negarantuota):** pagrindinis produktas viešai – 2026 m. gruodžio vidurys; pilna istorinė apimtis – 2027 m. vasaris. Prognozė nepakeista. Bandymų langas – iki 2026-11-30. Liko:
- plano bandymai naujausioje versijoje;
- living-cv-screens kompiuteriu;
- invited-worker.

## A7. Pilnas vardinis funkcijų registras

Stulpeliai: Apimtyje · Kode · Sujungta su main · Įdiegta · CI · Patikrinta produkcijoje · Visas scenarijus. Reikšmės išvestos iš registro būsenos; „nenustatyta“ — registras to neįrodo.

| ID | Pavadinimas | Ką atlieka / kam | Apimt. | Kode | main | Įdiegta | CI | Prod. | Scenarijus | Būsena | Trūkumai | Nuorodos | Atsakingas | Kitas veiksmas |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1.1 | Registracija ir prisijungimas | Susikuri paskyrą ir prisijungi el. paštu bei slaptažodžiu. — darbuotojas, ieškantis darbo, įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2861, #2864, #2865, #2854, run 43680057090, build f5c0e88f (tikrinta 2026-11-15) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.2 | Prisijungimas per Google | Prisijungi viena paspaudimu su savo Google paskyra. — darbuotojas, ieškantis darbo, įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-18) | N / B (registracija, laiškai) | Coordinator: a Chrome check of the Google door on a QA identity |
| 1.3 | Slaptažodžio atkūrimas | Pamiršęs slaptažodį gauni laišką ir nusistatai naują. — darbuotojas, ieškantis darbo, įmonė, agentūra | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | no repeatable production walk yet (D-4 mailbox walk #2903 pending the owner) | #2861, #2864, #2865, run 41428606490, run 40166272659 (tikrinta 2026-11-02) | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 1.4 | Pirmieji žingsniai po registracijos | Po registracijos žingsnis po žingsnio nustatai, ko tau reikia. — darbuotojas, ieškantis darbo, įmonė, agentūra | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open: UF-4 (first real user 2026-11-04) | #2845, #2846, run 41279196446, build 51a35183 (tikrinta 2026-11-01) | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 1.5 | Keli vaidmenys vienoje paskyroje | Vienoje paskyroje gali būti ir darbuotojas, ir įmonės žmogus. — darbuotojas, įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41280157502, build 38bfb9d93 (tikrinta 2026-11-01) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.6 | Įmonės paskyros sukūrimas | Sukuri savo įmonės ar organizacijos paskyrą. — įmonė, vadovas, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.7 | Įmonės patikra | Įmonė patvirtinama, kad kiti ja galėtų pasitikėti. — įmonė, administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.8 | Viena organizacija, keli veiklos tipai | Viena organizacija gali veikti keliose srityse vienu metu. — įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | N / B (registracija, laiškai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 1.9 | Nariai, kvietimai ir vaidmenys | Pakvieti žmones į įmonę ir nustatai, ką kiekvienas gali daryti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | expired-invitation and project-linked invitation not walked in production | #2861, #2864, #2865, run 41430482903 (tikrinta 2026-11-02) | N / B (registracija, laiškai) | Pašalinti likusį trūkumą |
| 1.10 | Darbo erdvės perjungimas | Perjungi tarp savo asmeninės ir įmonės erdvių. — darbuotojas, įmonė, vadovas, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41318490491, build 681e6678f (tikrinta 2026-11-01) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.11 | Įmonių duomenų atskyrimas | Apsaugo, kad viena įmonė nematytų kitos įmonės duomenų. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2876, run 41318189146, build 681e6678f (tikrinta 2026-11-01) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.12 | Kvietimai ir rekomendavimas | Pakvieti pažįstamus prisijungti per savo nuorodą. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2855, #2858, build a4cbc9b9 (tikrinta 2026-10-28) | N / B (registracija, laiškai) | Coordinator: walk the referral link end to end |
| 1.13 | Sistemos laiškai | Gauni svarbius laiškus apie savo paskyrą ir veiksmus. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-28) | N / B (registracija, laiškai) | Owner + legal: mail stays limited (13.17). Coordinator: walk after |
| 1.14 | Pranešimas apie peržiūrą | Personalas gauna žinią, kai ką nors reikia peržiūrėti. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-21) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 1.15 | Įmonės praeitis ir jos perėmimas | Perimi savo įmonės ankstesnius darbo įrašus. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41279265278, run 40217117255, build 38bfb9d93 (tikrinta 2026-11-01) | N / B (registracija, laiškai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.1 | Profesinis profilis | Susirašai, kas esi ir ką moki dirbti. — darbuotojas, ieškantis darbo, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.2 | Darbo kortelė | Nurodai, kada gali dirbti, kokio atlygio tikiesi ir kur. — darbuotojas, ieškantis darbo, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | **2026-11-06: Save on a page the browser translates killed the screen, with the row stored (real report 11-05); #3113 and #3114, walk availability-save 42207699886 on ae2cf083a, 20/20, translator DOM swap emulated in real Chrome, plus 5 other languages and the education and certificate forms. Real sign-out and new sign-in not walked; Chrome's own translator not run** | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.3 | CV įkėlimas ir patvirtinimas | Įkeli CV ir patvirtini kiekvieną joje rastą faktą. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | New imported education/certificate duplication fixed and production-verified by #3111. Historical duplicates remain unchanged. | #3111, run 46067486489, run 41925521910, run 41282258795, build 38bfb9d93 (tikrinta 2026-11-27) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.4 | Gyvasis CV | Turi nuolat atsinaujinantį CV, kurį gali atsisiųsti. — darbuotojas, ieškantis darbo, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | [Final person/company design standard](../design/living-cv-reference-2026-11-24/README.md); premium redesign deferred for core functions | #2894, #2837, #2838, run 41279196446, run 41281984217, run 40546035425, build 429b106bc (tikrinta 2026-11-01) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.5 | Darbo patirtis | Surašai, kur dirbai ir ką darei. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41925521910, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-04) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.6 | Praktika ir savanorystė | Įrašai praktiką ir savanorystę kaip patirtį. — ieškantis darbo, besimokantis, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.7 | Išsilavinimas | Pridedi savo mokslus ir kvalifikacijas. — darbuotojas, ieškantis darbo, besimokantis | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | fixed by #3089 and proven in prod walk profile-cv-history 41994411748 2026-11-05 on a6dd80110 (24/24, the runner's Chrome, headless, scripted): education, achievements and experience each show a failed save with no row and the typed text kept, a saved row in under 1 s, one row after a reload and after a repeat save, and a removal in under 1 s. No person in real Chrome yet. Before #3089 a saved row took 6 to 30 s under load and a repeat save stored it twice. Repeat/concurrent CV import duplication closed by #3111 and production walk 46067486489; in the earlier run 41994411748 the summary restore was stored (HTTP 200) but "saved" did not show within 30 s, cause unknown, seen once; open: UF-5 suggestion (first real user 2026-11-04) | #3111, run 46067486489, run 41925521910, run 41922748967, build 38bfb9d93 (tikrinta 2026-11-27) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.8 | Pasiekimai ir pažymėjimai | Pridedi pasiekimus ir savo nurodytus pažymėjimus. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3111, run 46067486489, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-27) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.9 | Kalbos | Nurodai, kokias kalbas moki ir kaip gerai. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.10 | Nuorodos į kitus profilius | Prie profilio pridedi nuorodas į savo darbus kitur. — darbuotojas, savarankiškas specialistas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo | #2471 (atviras) (tikrinta —) | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.11 | Reikalavimų sąrašas | Matai, ko dar trūksta, kad atitiktum darbo reikalavimus. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40209522348 (tikrinta 2026-10-25) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.12 | Įgūdžių ir profesijų sąrašas | Pasirenki savo profesijas ir įgūdžius iš bendro sąrašo. — darbuotojas, ieškantis darbo, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.13 | Įgūdžių atpažinimas iš darbo žurnalo | Iš tavo darbo įrašų atpažįstama, ką moki. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2894, #2885, run 41281984217, run 40083930868, build 88a60b567 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.14 | Įrodymų lygiai | Matai, kiek tavo įgūdis pagrįstas tikru darbu. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.15 | Savo įgūdžių pareiškimas | Įrašai įgūdį savais žodžiais, net jei jo nėra sąraše. — darbuotojas, ieškantis darbo, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2754, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.16 | Bendrieji gebėjimai | Matai gebėjimus, kurie tinka daugelyje darbų. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.17 | Europos profesijų klasifikatorius | Profesijos ir įgūdžiai susiejami su Europos sąrašu. — sistema | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | Nėra produkcijos įrodymo | #2463 (atviras) (tikrinta —) | G / H (#3354 CV) | Owner: RED #2463 and quota |
| 2.18 | Dokumentai ir jų galiojimas | Laikai dokumentus ir matai, kada baigsis jų galiojimas. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41716118134, run 40152566232, build a10b6c47d (tikrinta 2026-11-03) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.19 | Darbo žurnalas | Kasdien užsirašai, ką padarei darbe. — darbuotojas, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | AI suggestions stay BLOCKED in 10.9 (owner AI keys); the honest off-state is proven | #2893, #2895, #2884, run 41279196446, run 41281666555, run 41307643008, build 91a1a39c (tikrinta 2026-11-01) | G / H (#3354 CV) | Pašalinti likusį trūkumą |
| 2.20 | Vadovo patvirtinimas | Vadovas peržiūri ir patvirtina tavo darbo įrašus. — vadovas, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2948, run 41478434884, run 41467005959, run 41281666555, build 38bfb9d93 (tikrinta 2026-11-02) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.21 | Darbo patvirtinimo būsenos | Matai, ar įrašą jau patvirtino, ar dar laukia. — darbuotojas, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2895, run 41280396705, run 41307643008, run 40300016332, build c3df7431d (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.22 | Nuotraukos ir darbo įrodymai | Prie įrašo pridedi nuotraukas, kad parodytum atliktą darbą. — darbuotojas, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41312948857, run 40186822215, build 7f8bfaa2a (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.23 | Valandos ir suvestinės | Matai savo valandas ir darbo laiko lapus. — darbuotojas, vadovas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.24 | Patirties įrašai ir ginčai | Gali užginčyti įrašą, kuris tau atrodo neteisingas. — darbuotojas, vadovas | taip | taip | taip | taip | nenustatyta | ne | ne | NEVEIKIA | Nėra produkcijos įrodymo | #3301, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-13) | G / H (#3354 CV) | Lane C: #3301. Owner: merge and deploy. Then a production walk by an administrator |
| 2.25 | Darbas skaičiais | Matai savo darbo apimtis skaičiais. — darbuotojas, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.26 | Viena nuosekli profesinė istorija | Visa tavo darbo istorija sudėta į vieną vietą. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2894, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.27 | Įmonės istorinių įrašų įkėlimas | Įmonė įkelia ankstesnius savo darbuotojų darbo įrašus. — įmonė, vadovas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.28 | Senų įrašų sujungimas | Seni dubliuoti darbo įrašai sujungiami į vieną. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo | #2362 (atviras) (tikrinta —) | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.29 | Galimi, dar neįrodyti gebėjimai | Parodomi gebėjimai, kuriuos tikėtina turi. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41281984217, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.30 | Žurnalas balsu | Darbo žurnalą pasakai balsu, o ne rašai. — darbuotojas, savarankiškas specialistas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 2.31 | Žurnalo įrašų apsauga nuo keitimo | Apsaugo, kad praeities įrašai nebūtų slapčia pakeisti. — darbuotojas, vadovas, sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40083466362 (tikrinta 2026-10-24) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.32 | Kitos pusės atsiliepimas | Klientas ar partneris patvirtina arba įvertina atliktą darbą. — savarankiškas specialistas, klientas, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.33 | Darbų galerija | Rodai savo atliktų darbų nuotraukas. — savarankiškas specialistas, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41312948857, run 40186822215, build 7f8bfaa2a (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.34 | Žurnalo ir valandų atsisiuntimas | Parsisiunti žurnalą ir valandas faile. — darbuotojas, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41312948857, run 40186822215, build 7f8bfaa2a (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.35 | Sutikimas būti randamam | Pats nusprendi, ar darbdaviai gali tave rasti. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | G / H (#3354 CV) | Nereikia; kartoti tik po susijusio pakeitimo |
| 2.36 | Žurnalo šablonai pagal profesiją | Gauni žurnalo formą, pritaikytą tavo profesijai. — darbuotojas, savarankiškas specialistas | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | owner decision: activate one profession template for the synthetic worker (production data change) | #3441, run 44241539906, build 62903b2d (tikrinta 2026-11-18) | G / H (#3354 CV) | Coordinator: add a walk step for a profession template |
| 2.37 | Įrašo atsisakymas | Žmogus gali atsisakyti apie jį įkelto įrašo. — darbuotojas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | a person WITHOUT an account: owner decision ARCH-5; production walk step for the linked person | #3440, run 44016475607, build a0095846f (tikrinta 2026-11-17) | G / H (#3354 CV) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 3.1 | Įmonės pradžia | Matai savo įmonės dienos vaizdą vienoje vietoje. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | large-org timing not measured |  (tikrinta 2026-10-23) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.2 | Projektai | Sukuri projektą ir seki jo eigą. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, run 41283540387, build 38bfb9d93 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.3 | Objektai ir vietos | Projektui priskiri objektą ar darbo vietą. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.4 | Projekto etapai | Projektą suskaidai į etapus. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, run 41283540387, run 40085615921, build 38bfb9d93 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.5 | Užduotys | Skiri užduotis ir seki, ar jos atliktos. — įmonė, vadovas, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2724, run 41722638759, run 41283540387, run 40081437313, build 38bfb9d93 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.6 | Darbuotojo skyrimas projektui | Paskiri žmogų dirbti konkrečiame projekte. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2897, run 41722638759, run 41295981934, run 41283540387, build 38bfb9d93 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.7 | Brigados | Sudarai brigadą iš kelių žmonių. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-22) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.8 | Brigados skyrimas projektui | Visą brigadą paskiri į projektą. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2917, run 41350506578, build 7c46946c3 (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.9 | Projekto pasirengimas | Matai, ar viskas paruošta projektui pradėti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.10 | Defektai ir taisymai | Užfiksuoji trūkumus ir pažymi, kada jie ištaisyti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.11 | Perdavimo dokumentas | Užbaigus darbą parengi perdavimo dokumentą klientui. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.12 | Projekto išlaidos ir pajamos | Matai, kiek projektas kainuoja ir kiek uždirba. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.13 | Projekto operacijų lenta | Matai visus projekto darbus vienoje lentoje ir parsisiunti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | outsider-refusal step E-13 still to re-run (spec fixed #2702) | run 41722638759, run 41283540387, build 38bfb9d93 (tikrinta 2026-11-03) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.14 | Darbų planavimas ir kalendorius | Planuoji žmonių darbus kalendoriuje. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open: UF-6 (first real user 2026-11-04) |  (tikrinta 2026-10-21) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.15 | Nebuvimai ir atostogos | Užsirašai ir patvirtini atostogas bei nebuvimus. — darbuotojas, vadovas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40007491242 (tikrinta 2026-10-23) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.16 | Žmonių trūkumo laiko juosta | Matai, kada trūks žmonių. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.17 | Žmonių rezervavimas | Rezervuoji žmogaus laiką ateičiai. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41722638759, build 7f0f06583 (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.18 | Užimtumas | Matai, kiek kiekvienas žmogus užimtas. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40295307338 (tikrinta 2026-10-26) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.19 | Planas ir faktas | Palygini suplanuotą darbą su atliktu. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40295307338 (tikrinta 2026-10-26) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.20 | Pamainos ir grafikai | Sudarai pamainų grafiką. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40659497014, run 40018016745 (tikrinta 2026-10-28) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.21 | Darbuotojų sąrašas | Matai visus savo įmonės žmones. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41318490491, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.22 | Žmonių įkėlimas | Įkeli žmonių sąrašą iš failo. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | spec fault fixed #2667 | run 41318490491, run 40052543761, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.23 | Priėmimas ir išleidimas iš darbo | Seki naujo darbuotojo įvedimą ir išėjimą. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41318490491, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.24 | Patvirtinimai ir procesai | Pateiktus prašymus patvirtini ar atmeti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41716118134, run 40663181329, run 40152566232, build a10b6c47d (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.25 | Vadovo sprendimai | Užrašai sprendimus ir jų peržiūras. — vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40687308231, run 40296167812 (tikrinta 2026-10-28) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.26 | Nurodymai | Darbuotojams išsiunti nurodymus. — vadovas, įmonė, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41318490491, run 40052543761, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.27 | Įmonės istorija ir duomenų kokybė | Matai įmonės istoriją ir kur trūksta duomenų. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2894, run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.28 | Atsakymai vadovui pokalbyje | Vadovas pokalbyje paklausia apie savo įmonę ir gauna atsakymą. — vadovas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40054481359 (tikrinta 2026-10-24) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.29 | Įmonės dokumentų sąrašas | Saugai įmonės dokumentus vienoje vietoje. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41716118134, run 40152566232, build a10b6c47d (tikrinta 2026-11-03) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.30 | Įmonės nustatymai ir pagalbos prašymas | Keiti įmonės nustatymus ir paprašai pagalbos. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | 10-23 failure was a walk-spec defect (#2702) | run 41318490491, run 40052543761, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.31 | Ataskaitos ir atsisiuntimas | Gauni ataskaitas ir jas parsisiunti. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.32 | Įrankiai ir turtas | Seki, kas turi kokį įmonės įrankį. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | D-2 fixed | run 41318490491, build 681e6678f (tikrinta 2026-11-01) | H (organizacijos) | Pašalinti likusį trūkumą |
| 3.33 | Valandų puslapis | Žiūri ir tvirtini žmonių valandas. — įmonė, vadovas, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2673, run 41283188592, build 38bfb9d93 (tikrinta 2026-11-01) | H (organizacijos) | Nereikia; kartoti tik po susijusio pakeitimo |
| 3.34 | Projekto eigos prognozė | Prognozuojama, kada projektas baigsis. — įmonė, vadovas | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | wire storage + recompute modes (#2738), then walk a project with enough recorded work | #2920, #2738, #2733, run 41366955536, run 41408054477 (tikrinta 2026-11-01) | H (organizacijos) | Coordinator: install the cron (#2738), then walk a project with enough recorded work |
| 3.35 | Persidengiančių įsipareigojimų įspėjimas | Gauni įspėjimą, kai žmogus paskirtas į du darbus vienu metu. — įmonė, vadovas | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | flow + production walk | #2795 (tikrinta 2026-11-01) | H (organizacijos) | Owner: RED #2795. Coordinator: walk the flow |
| 3.36 | Įmonės gyvasis CV | Įmonė turi savo nuolat atsinaujinantį profilį. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | public company-profile block (k≥5 aggregates) is #3464, RED, not merged — member view only until then | #3363, #3452, #3479, run 44245341057, build 62903b2d (tikrinta 2026-11-18) | H (organizacijos) | 2026-11-26: #3823/#3824 production verified; final person/company standard in [existing design reference](../design/living-cv-reference-2026-11-24/README.md); premium redesign deferred for core user functions |
| 4.1 | Poreikio įvedimas | Įmonė vienodu būdu užrašo, kokių žmonių jai reikia. — įmonė, vadovas, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2837, #2838, run 41279196446, run 41283188592, run 40546035425, build 429b106bc (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.2 | Poreikis ir pasiūla atskirai | Skiriama, ko įmonė ieško ir ką žmogus siūlo. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40186517027 (tikrinta 2026-10-25) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.3 | Galimybių lenta darbuotojui | Matai tau tinkamas galimybes ir pasakai, kad domina. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283188592, run 40315387466, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.4 | Viešoji darbo skelbimų lenta | Be registracijos ieškai darbo skelbimų. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open: UF-1, UF-2, UF-7 (first real user 2026-11-04) | run 41978529892, run 40645813917, run 40205429467, build c9a58473e (tikrinta 2026-11-05) | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.5 | Žmonių ir darbų suderinimas | Siūlomi tinkami darbai žmonėms ir žmonės darbams. — ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | older needs await an owner-approved backfill | #2889, #2887, run 41279265278, run 41283989921, run 40215640433, build e506e98b (tikrinta 2026-11-01) | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.6 | Komandos paieška ir pasiūlymas | Įmonė randa visą komandą ir jai pateikia pasiūlymą. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | pricing note fixed #2687 | #2917, run 41350506578, build 7c46946c3 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.7 | Derybos tarp įmonių | Dvi įmonės susiderina sąlygas. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-22) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.8 | Anoniminis poreikio pateikimas | Be registracijos įmonė palieka savo poreikį. — įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3378, #3379, #2883, run 43680930057, run 40833394554, build f6c96f06 (tikrinta 2026-11-15) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.9 | Išsaugotos paieškos ir pranešimai | Išsaugai paiešką ir gauni žinią apie naujus skelbimus. — ieškantis darbo, darbuotojas | taip | taip | taip | nenustatyta | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | not walked in production | #2952, #2883, run 41488266687, run 40833394554, run 40186822215, build fa81b12fd (tikrinta 2026-11-02) | A / C (paieška, atranka) | Pašalinti likusį trūkumą |
| 4.10 | Pasiūlos paieška įmonėms | Įmonė ieško žmonių ir komandų pagal poreikį. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.11 | Kandidatų paieška | Įmonė ieško tinkamų kandidatų. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283188592, run 40546035425, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.12 | Trumpasis sąrašas ir pastabos | Įmonė susideda kandidatus į sąrašą ir rašo pastabas. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41279265278, run 40187168804, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.13 | Automatinis kandidatų parinkimas | Kandidatai parenkami automatiškai ir pateikiamas kvitas. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.14 | Kandidatų juodraščiai | Įmonė paruošia kandidato pasiūlymą prieš išsiunčiant. — agentūra, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.15 | Agentūros ir kliento ryšys | Agentūra susieja su klientu ir siūlo jam žmones. — agentūra, klientas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 43965333204, run 43872353532, run 43884747629, build a10b6c47d (tikrinta 2026-11-16) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.16 | Susisiekimas su susidomėjusiu žmogumi | Įmonė parašo žmogui, kuris pareiškė susidomėjimą. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3333, run 43638235918, run 43626735228, run 41283188592, build 38bfb9d93 (tikrinta 2026-11-14) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.18 | Duomenų atskleidimas darbdaviui | Leidi konkrečiam darbdaviui matyti papildomus savo duomenis. — darbuotojas, ieškantis darbo | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo | #2471 (atviras) (tikrinta —) | A / C (paieška, atranka) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 4.19 | Prašymai atskleisti kontaktus | Įmonė paprašo tavo kontaktų, o tu nusprendi. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.20 | Asmens apsauga paieškoje | Paieškoje žmogaus tapatybė nerodoma be jo leidimo. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40046311013 (tikrinta 2026-10-24) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.21 | Asmens vardo slėpimas | Žmogaus vardas rodomas tik gavus leidimą. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40199732022, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.22 | Trys nemokami profilių peržiūrėjimai | Įmonė kelis profilius mato nemokamai, daugiau už papildomą planą. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner approval + figures | #2474 (atviras) (tikrinta —) | A / C (paieška, atranka) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 4.25 | Derinimo valdymo skydas | Administratorius tikrina derinimo rezultatus. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.26 | Viešas tinkamumo peržiūrėjimas | Be registracijos pamatai, ar tinki darbui. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40191899327 (tikrinta 2026-10-25) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.28 | Pasiūlos pareiškimas | Įmonė ar žmogus pasako, ką gali pasiūlyti. — savarankiškas specialistas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | A / C (paieška, atranka) | Nereikia; kartoti tik po susijusio pakeitimo |
| 4.29 | Susidomėjimas virsta laisva vieta | Žmogaus susidomėjimas paverčiamas darbo vieta įmonėje. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | A / C (paieška, atranka) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 4.30 | Kandidatas, sprendimas, poreikio uždarymas | Nuo kandidato iki priėmimo sprendimo ir poreikio uždarymo. — įmonė, agentūra, vadovas | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | agency commissions (RED #3353, not merged) and agency-to-agency are not built/proven, so the whole row stays unverified | #3446, #3479, run 44241546296, build 62903b2d (tikrinta 2026-11-18) | A / C (paieška, atranka) | GREEN executor: decision and history UI. Coordinator: walk |
| 5.1 | Pokalbio pradžia | Pradedi nuo pokalbio ir paprašai, ko reikia. — darbuotojas, ieškantis darbo, įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40191899327 (tikrinta 2026-10-25) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.2 | Pokalbio istorija | Pokalbis išlieka ir gali grįžti prie jo vėliau. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41322286924, run 40662743591, run 40042455002, build 4a5b45828 (tikrinta 2026-11-01) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.3 | Vienkartiniai patvirtinimai | Svarbų veiksmą patvirtini vieną kartą. — darbuotojas, įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-21) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.4 | Žinutės ir gijos | Susirašinėji su kitais žmonėmis ir įmonėmis. — darbuotojas, įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41717112150, build a10b6c47d (tikrinta 2026-11-03) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.5 | Žinučių vertimas | Žinutė išverčiama, o originalas lieka matomas. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | run 40191899327, run 40301607964 (tikrinta 2026-10-26) | E (pranešimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 5.6 | Pranešimai programoje | Matai naujus pranešimus programoje. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40012716741, run 40204616787 (tikrinta 2026-10-25) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.7 | Pranešimai el. paštu | Gauni svarbias žinias el. paštu. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | nenustatyta | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | not walked in production | #2883, run 41488266687, run 40833394554 (tikrinta 2026-11-02) | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.8 | Pranešimai telefone | Gauni pranešimą į telefoną. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: VAPID keys + real delivery test | #2712 (tikrinta —) | E (pranešimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 5.9 | Savaitės apžvalga | Kas savaitę gauni trumpą apžvalgą el. paštu. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | by design a worker who visited that week gets the digest in-app only | #2883, run 42581979562, run 41488266687, run 40833394554 (tikrinta 2026-11-09) | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.10 | Veiklos centras | Vienoje vietoje matai, kam reikia tavo dėmesio. — darbuotojas, įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41312513056, run 40204616787, build 7f8bfaa2a (tikrinta 2026-11-01) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.11 | Darbuotojo kalendorius | Matai savo darbus kalendoriuje. — darbuotojas, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open: UF-6 (first real user 2026-11-04) | run 40007491242 (tikrinta 2026-10-23) | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.12 | Prieinamumas | Nurodai, kada gali dirbti. — darbuotojas, savarankiškas specialistas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta —) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.13 | Užsakymas, sutikimas, darbas | Gauni užsakymą, jį priimi ir pradedi darbą. — darbuotojas, savarankiškas specialistas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | the acknowledged-overlap path stays RED #2795 (constraint not relaxed); plain accept works | #2905, #2907, run 41718546706, run 41321294873, run 41311931938, build 4a5b45828 (tikrinta 2026-11-03) | E (pranešimai) | Pašalinti likusį trūkumą |
| 5.14 | Greitoji paieška ir balsas | Greitai randi puslapį ar veiksmą, galima balsu. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2673, #2679 (tikrinta —) | E (pranešimai) | Coordinator: add a finder step to a walk |
| 5.15 | Balsas kaip lygiavertis būdas | Viską gali padaryti ir balsu. — darbuotojas, įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | no prod voice walk | #2714 (tikrinta —) | E (pranešimai) | Owner: voice host (deferred 2026-10-08) |
| 5.16 | Įspėjimai savininkui | Savininkas gauna žinią per Telegram. — administratorius | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | E (pranešimai) | Coordinator: private record |
| 5.17 | Pagalbos pokalbiai | Parašai pagalbos komandai. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.18 | Paieška skyriuje | Ieškai žmonių, projektų ir dokumentų vienoje vietoje. — darbuotojas, įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.19 | Gautų ataskaitų peržiūra | Matai gautas ataskaitas. — vadovas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | E (pranešimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 5.20 | Savos automatizacijos | Pats susikuri automatinius veiksmus. — įmonė, vadovas | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | build |  (tikrinta 2026-11-01) | E (pranešimai) | None now. Owner schedules it if wanted |
| 5.21 | SMS ir WhatsApp kanalai | Žinutes gauni per SMS ar WhatsApp. — darbuotojas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner: paid channel provider (separate approval) |  (tikrinta 2026-11-01) | E (pranešimai) | None now. Owner schedules it if wanted |
| 6.1 | Paslaugos ir užklausų ratas | Siūlai paslaugas ir gauni užklausas. — savarankiškas specialistas, klientas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3028, run 41729310761, run 41721656743, run 41284728549, build 38bfb9d93 (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.2 | Skelbimai: prekės, nuoma, ieškau | Skelbi prekes, nuomą ar ko ieškai. — savarankiškas specialistas, klientas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3028, run 41729310761, run 41721656743, run 41284728549, build 38bfb9d93 (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.3 | Bendra paieška | Ieškai paslaugų ir skelbimų vienoje vietoje. — klientas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #3028, run 41729310761, run 41721656743, run 41284728549, build 38bfb9d93 (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.4 | Pirkėjo erdvė | Kaip pirkėjas matai savo užklausas ir pasiūlymus. — klientas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open security/permission item — details kept out of the public repository (owner rule) | #3003, run 41713787541, run 41480104268, run 40377604733, build 4453e9d3a (tikrinta 2026-11-03) | C (prekyvietė) | Pašalinti likusį trūkumą |
| 6.6 | Pasiūlymai ir sutartys | Paruoši pasiūlymą ir sutartį klientui. — savarankiškas specialistas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41716118134, run 40152566232, build a10b6c47d (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.7 | Pirkimai | Valdai pirkimus savo įmonėje. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41718546706, run 41321294873, run 40361384432, build 4a5b45828 (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.8 | Komandiruotės | Planuoji ir seki komandiruotes. — įmonė, vadovas, darbuotojas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | fixed by #2706 (rpc .catch crash) | run 41718546706, run 41321294873, run 40361384432, build 4a5b45828 (tikrinta 2026-11-03) | C (prekyvietė) | Pašalinti likusį trūkumą |
| 6.9 | Finansų įrašai | Matai įmonės finansų įrašus. — įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41718546706, run 41321294873, run 40361384432, build 4a5b45828 (tikrinta 2026-11-03) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.10 | Projekto kainos skaičiuoklė | Be registracijos apskaičiuoji projekto kainą. — klientas, įmonė, savarankiškas specialistas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.11 | Pasirengimas darbui užsienyje | Matai, ko reikia dirbti kitoje šalyje. — įmonė, darbuotojas | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | copy D-2 |  (tikrinta 2026-10-23) | C (prekyvietė) | Coordinator: Chrome check of the public part |
| 6.12 | Tarptautiniai sandoriai | Įmonės sudaro sandorius tarp šalių. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner: decide whether 6.6 contracts + 6.11 cross-border readiness suffice |  (tikrinta —) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.13 | Prekių užsakymai | Perki prekes per platformą. — klientas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | depends on payments for goods (only org plans are armed); owner design |  (tikrinta —) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.14 | Logistika | Susitvarkai prekių pristatymą. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | depends on 6.13 |  (tikrinta —) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.16 | Perdavimas partnerio organizacijai | Užklausa perduodama partnerio organizacijai. — įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-24) | C (prekyvietė) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 6.17 | Pardavimų eiga | Seki potencialių klientų eigą. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.18 | Laukiančiųjų sąrašas | Užsirašai gauti žinią, kai funkcija atsiras. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41357630136 (tikrinta 2026-11-01) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.19 | Komandos užklausos | Gauni komandos užklausas. — įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41279265278, run 40205429467, build 38bfb9d93 (tikrinta 2026-11-01) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.20 | Vertės kanalai | Parodomi keliai, kuriais žmogus gauna naudą iš platformos. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2831, run 40371836163, run 40363282539 (tikrinta 2026-10-26) | C (prekyvietė) | Nereikia; kartoti tik po susijusio pakeitimo |
| 6.21 | Viešas verslo puslapis | Verslas turi viešą savo puslapį. — įmonė, savarankiškas specialistas, klientas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | C (prekyvietė) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 6.22 | Būstas | Susirandi nakvynę darbui. — darbuotojas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner scope, then build |  (tikrinta 2026-11-01) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.23 | Paslaugos įvertinimas ir ginčai | Įvertini paslaugą, atšauki užsakymą ar paduodi skundą. — klientas, savarankiškas specialistas | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner policy, then build |  (tikrinta 2026-11-01) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 6.24 | Paslaugų srautas telefone | Naršai paslaugas braukdamas pirštu. — klientas | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner to confirm |  (tikrinta 2026-11-01) | C (prekyvietė) | None now. Owner schedules it if wanted |
| 7.1 | Planai ir kainų puslapis | Matai, kokie yra planai. — įmonė, darbuotojas, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | D (mokėjimai) | Nereikia; kartoti tik po susijusio pakeitimo |
| 7.2 | Nemokamas planas: vienas atviras poreikis | Nemokamai gali turėti vieną atvirą poreikį. — įmonė | taip | taip | taip | nenustatyta | taip | ne | ne | TIK CI PATIKRINTA | Nėra produkcijos įrodymo |  (tikrinta 2026-10-23) | D (mokėjimai) | Coordinator: a QA organization off the pilot, then walk the limit |
| 7.3 | Planų teisių nustatymas | Žinoma, ką leidžia tavo planas. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | D (mokėjimai) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 7.4 | Bandomasis mokėjimas | Išbandomas mokėjimas be tikrų pinigų. — administratorius | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | PAPILDOMAS TESTAS | extra TEST scenario; does not block launch and is not a payment defect |  (tikrinta 2026-10-28) | D (mokėjimai) | Coordinator: arm the pilot in Stripe TEST (optional scenario) |
| 7.5 | Mokėjimas už planą | Įmonė už planą sumoka kortele. — įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-11-16) | D (mokėjimai) | Owner: self-serve stays off by decision |
| 7.6 | Mokėjimų įrašų atkūrimas | Pataisomi nepavykę mokėjimų įrašai. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner VPS step | #2696 (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.7 | Rankinis bandomojo plano suteikimas | Administratorius suteikia bandomąjį planą. — administratorius | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | D (mokėjimai) | Coordinator: fix the walk harness, re-run |
| 7.8 | Kreditų sąskaita | Seki kreditų likutį. — įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.9 | Kreditų papildymas ir planų pakopos | Papildai kreditus ir renkiesi planą. — įmonė, agentūra | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner prices; LMC owner-locked |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.11 | Atidėti planai | Ateityje bus papildomi planai darbuotojams ir agentūroms. — darbuotojas, agentūra | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner prices |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.12 | Dirbtinio intelekto kaštų skaičiavimas | Skaičiuojama, kiek kainuoja dirbtinio intelekto pagalba. — administratorius | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.13 | Užsakymų riba pagal planą | Plane nustatyta, kiek užsakymų gali turėti. — įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | needs an org at its booking limit (synthetic Gama is on the pilot) | run 40205429467 (tikrinta 2026-10-25) | D (mokėjimai) | Coordinator: a QA organization at its booking limit, then walk |
| 7.14 | Skelbimų vertimo teisė | Skelbimo vertimas priklauso nuo plano. — įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | #2771, run 40191899327, run 40301607964 (tikrinta 2026-10-26) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.15 | Metinė prenumerata | Įmonė užsisako mokamą planą. — įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: approve #2685 and decide when to show EUR 99 | #2685 (atviras) (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.16 | Mokėjimo pranešimo patikra | Tikrinama, ar mokėjimo žinia tikra. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | D (mokėjimai) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 7.17 | Dvigubo apmokestinimo apsauga | Tavo kortelė nenurašoma du kartus už tą patį. — įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | 2 stale open checkout ops |  (tikrinta —) | D (mokėjimai) | Coordinator: close the 2 stale open checkout operations; name the run |
| 7.18 | Mokėjimas keičia teises | Sumokėjus atsiranda teisės, nutrūkus mokėjimui jos dingsta. — įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | missing evidence: payment failure or expiry -> rights withdrawn (TEST-mode failed payment scenario, or the pilot's own expiry 2026-11-22) |  (tikrinta 2026-10-23) | D (mokėjimai) | Coordinator: walk failure and expiry in Stripe TEST (7.4) |
| 7.19 | Grąžinimai ir ginčai | Pinigų grąžinimas ar ginčo sprendimas. — įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner refund policy + TEST walk |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.20 | Sąskaitos platformoje | Sąskaitas matai pačioje platformoje. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | build Stripe invoice read for the org | #2682 (atviras) (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.21 | Atsiskaitymo portalas | Kiekvienas už mokėjimus atsakingas žmogus gali atidaryti portalą. — įmonė, vadovas | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | missing evidence: a second billing manager of the same org opens the portal |  (tikrinta 2026-10-23) | D (mokėjimai) | Coordinator: a second billing manager in the walk |
| 7.22 | Mokamų funkcijų teisės ir ribos | Kiekviena mokama funkcija taikoma pagal plano ribas. — įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | missing evidence: the other paid-feature limits (profile views #2474, VIP) are not built/applied |  (tikrinta —) | D (mokėjimai) | Owner: #2474 and the limits. Coordinator: walk |
| 7.23 | Kreditų pirkimas | Vienkartinis kreditų pirkimas. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner: packages, VAT, refund; LMC owner-locked |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.24 | Kreditai po vieno mokėjimo | Už vieną mokėjimą kreditai suteikiami vieną kartą. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | depends on 7.23 |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.25 | Kreditų likutis ir istorija | Matai savo kreditų likutį ir istoriją. — įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | open security/permission item — details kept out of the public repository (owner rule) | run 40210854856 (tikrinta 2026-10-25) | D (mokėjimai) | Coordinator: private record |
| 7.26 | Kreditų išleidimas ir grąžinimas | Išleidžiami ir grąžinami kreditai. — įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | depends on 7.23 |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.27 | Nemokamas VIP patvirtintoms įmonėms | Patvirtinta įmonė gauna VIP nemokamai. — įmonė | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | owner #2474 |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.28 | Pardavėjas ir sąlygos | Matai, kas parduoda ir kokiomis sąlygomis. — įmonė | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | owner/legal clauses (RED); meta-text removal in progress |  (tikrinta —) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 7.29 | PVM skaičiavimas | Mokėjimuose skaičiuojamas PVM. — įmonė | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | Nėra produkcijos įrodymo | #2685 (atviras) (tikrinta —) | D (mokėjimai) | Owner + legal: RED #2685 |
| 7.30 | Sąskaitos ir priėmimo aktai iš žurnalo | Iš darbo žurnalo parengiama sąskaita ir priėmimo aktas. — savarankiškas specialistas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner: invoicing rules per country, then build |  (tikrinta 2026-11-01) | D (mokėjimai) | None now. Owner schedules it if wanted |
| 7.31 | Planai darbuotojams ir įmonėms | Planai abiem pusėms: nemokamas ir mokami. — darbuotojas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner: final tiers, limits and prices (separate approval); no pricing change before that |  (tikrinta 2026-11-01) | D (mokėjimai) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.1 | Svetainės kalbos | Naudoji platformą savo kalba. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | D-1 fixed | #2686 (tikrinta 2026-10-23) | E / F (kalbos, mobilus) | Coordinator: re-run sectors-languages |
| 8.2 | Darbas suprantamas keliomis kalbomis | Darbo aprašai suprantami keliomis kalbomis. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2779, run 40300823818 (tikrinta 2026-10-26) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.3 | Automatinis vertimas | Tekstas išverčiamas į tavo kalbą. — darbuotojas, ieškantis darbo, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | #2771, run 40191899327, run 40301607964 (tikrinta 2026-10-26) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.4 | Šalių darbo rinkos puslapiai | Skaitai apie darbo rinką skirtingose šalyse. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.5 | Devynios pirmosios rinkos | Platforma pritaikoma devynioms šalims. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Activating the 5 markets needs ~9400 missing keys per locale plus the [EN] placeholders translated and reviewed (owner: translation source/budget decision; zero paid AI policy) |  (tikrinta 2026-10-28) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.6 | Šalių reikalavimų lentelė | Matai, ko reikia dirbti konkrečioje šalyje. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40209522348 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.7 | Viešas atsakymų puslapis | Randi atsakymus į dažniausius klausimus. — ieškantis darbo, darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.8 | Paieškos sistemų paruošimas | Svetainė tinkamai matoma paieškos sistemose. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.9 | Viešas įmonės profilis | Įmonė turi viešą savo profilį. — įmonė, klientas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: allow a synthetic public profile for the walk, or wait for a real organization to opt in | run 40205429467 (tikrinta 2026-10-26) | E / F (kalbos, mobilus) | Coordinator: fix the walk harness, re-run |
| 8.10 | Pristatymo svetainė | Perskaitai apie platformą prieš registruojantis. — ieškantis darbo, darbuotojas, įmonė, agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.11 | Svetainė telefone | Naudoji platformą telefone. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2751, #2755, #2759, run 41311144346, run 41317177981, run 40195784343, build 681e6678f (tikrinta 2026-11-01) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.12 | Įdiegimas telefone | Platformą įdedi į telefono pradžios ekraną. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40205429467 (tikrinta 2026-10-25) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.13 | Programėlė telefonui | Atskira programėlė telefone. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo | build 84cc2f85 (tikrinta 2026-10-30) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.14 | Nuorodos į programėlę | Nuoroda iš laiško atidaro programėlę. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.15 | Programėlių parduotuvės | Programėlė pasiekiama programėlių parduotuvėse. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner store accounts (Google Play, Apple, EAS) + ARCH-6 |  (tikrinta 2026-10-30) | E / F (kalbos, mobilus) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 8.16 | Pastabos apie vertimą | Praneši, kad vertimas neteisingas. — darbuotojas, ieškantis darbo, įmonė, administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40371836163 (tikrinta 2026-10-26) | E / F (kalbos, mobilus) | Nereikia; kartoti tik po susijusio pakeitimo |
| 8.17 | Programėlė Android telefonui | Programėlė Android telefonui. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | not in Google Play (see 8.15) | run 41451882387, run 41014999978, build 84cc2f85 (tikrinta 2026-11-02) | E / F (kalbos, mobilus) | Owner: Google Play account (8.15) |
| 8.18 | Programėlė iPhone | Programėlė iPhone telefonui. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | need submission not tested on iOS (open, owner decision); first attempt can stall on the system Save-Password sheet; not in the App Store (see 8.15) | run 41451829006, run 41015011284, build 84cc2f85 (tikrinta 2026-11-02) | E / F (kalbos, mobilus) | Owner: Apple account (8.15) |
| 9.1 | Administratoriaus skydas | Administratorius valdo platformą. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2761, run 40688059945, build 3f552e0d (tikrinta 2026-10-28) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.2 | Bandymai, rodikliai, lyga | Administratorius seka bandymus ir rodiklius. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.3 | Naudotojo peržiūra | Administratorius pažiūri vieno naudotojo būseną. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.4 | Privatumo prašymai | Gali paprašyti savo duomenų ar jų ištrynimo. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-19) | R2 (saugumas) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 9.5 | Duomenų atsisiuntimas | Parsisiunti visus apie save laikomus duomenis. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40199732022, build 38bfb9d93 (tikrinta 2026-11-01) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.6 | Duomenų ištrynimas | Tavo duomenys ištrinami, kai to paprašai. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-19) | R2 (saugumas) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 9.7 | Darbuotojo duomenų skyrimas | Atskiriami žmogaus ir jo įmonės duomenys. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-21) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.8 | Duomenų prieigos taisyklės | Kiekvienas mato tik savo duomenis. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | cleanup candidate backfill snapshot (RED) |  (tikrinta 2026-10-23) | R2 (saugumas) | Coordinator: a read-only catalog run, stated in the private record |
| 9.9 | Veiksmų žurnalas | Svarbūs veiksmai užrašomi. — sistema, administratorius | taip | taip | taip | nenustatyta | taip | ne | ne | TIK CI PATIKRINTA | open security/permission item — details kept out of the public repository (owner rule) | #2883, run 40833394554 (tikrinta 2026-10-30) | R2 (saugumas) | Coordinator: private record |
| 9.10 | Užklausų ribojimas | Apsaugo nuo piktnaudžiavimo. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | in-memory per instance; real-IP depends on VPS cloudflare.inc |  (tikrinta 2026-10-23) | R2 (saugumas) | Coordinator: private record |
| 9.11 | Užklausų kilmės patikra | Apsaugo nuo suklastotų užklausų. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40210854856, build 711745d0 (tikrinta —) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.12 | Teisiniai puslapiai | Perskaitai sąlygas ir privatumo politiką. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40205429467, build 38bfb9d93 (tikrinta 2026-11-01) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.13 | Asmens vietos apsauga | Tavo tikslios vietos kiti nemato. — darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40199732022, build 38bfb9d93 (tikrinta 2026-11-01) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.14 | Naudojimo statistika | Administratorius mato, kaip naudojama platforma. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.15 | Paieškos būdai | Skirtingos paieškos randa žmones, darbus ir paslaugas. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.16 | Rekomendavimo sąsaja | Išorinė sistema siunčia rekomendacijas. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | R2 (saugumas) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 9.17 | Vidinis pasiūlos srautas | Vidinė sistema gauna pasiūlos duomenis. — sistema | taip | taip | taip | nenustatyta | taip | ne | ne | TIK CI PATIKRINTA | readback 1x/24 h vs 4/day intended |  (tikrinta 2026-10-23) | R2 (saugumas) | Coordinator: settle the intended readback cadence, then a job run |
| 9.18 | Viešos duomenų sąsajos | Kitos svetainės gali gauti viešus duomenis. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41357630136 (tikrinta 2026-11-01) | R2 (saugumas) | Nereikia; kartoti tik po susijusio pakeitimo |
| 9.19 | Importo bandymų erdvė | Administratorius išbando importą. — administratorius | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: enable flag if wanted |  (tikrinta 2026-10-25) | R2 (saugumas) | None now. Owner schedules it if wanted |
| 9.20 | Stebėjimų tikrintuvas | Administratorius tikrina stebėjimus. — administratorius | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: enable flag if wanted |  (tikrinta 2026-10-25) | R2 (saugumas) | None now. Owner schedules it if wanted |
| 9.22 | Aplinkos nustatymų patikra | Neleidžia paleisti sistemos su blogais nustatymais. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | open security/permission item — details kept out of the public repository (owner rule) | build 431385cf (tikrinta —) | R2 (saugumas) | Coordinator: private record |
| 9.23 | Duomenų bazės funkcijų kontrolė | Saugo, kad duomenų funkcijos nebūtų per laisvos. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | 3 functions mutable search_path (RED R-2) |  (tikrinta 2026-10-23) | R2 (saugumas) | Coordinator: RED R-2, private record |
| 9.24 | Saugumo incidentų tvarkymas | Reaguojama į saugumo incidentus. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | CSP has no report-uri |  (tikrinta —) | R2 (saugumas) | Coordinator: private record |
| 9.25 | Saugumo perspėjimai | Stebimi saugumo perspėjimai apie kodą. — sistema | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | open security/permission item — details kept out of the public repository (owner rule) | #2879, #2880, #2881 (tikrinta 2026-11-01) | R2 (saugumas) | Coordinator: private record |
| 10.1 | Atvira sąsaja dirbtinio intelekto programoms | Programa gali veikti tavo vardu su tavo leidimu. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | tools/list 233 tools on c3df7431d; the row title's 229 predates #2889/#2895 | run 41307643008, build c3df7431d (tikrinta 2026-11-01) | F (AI, MCP) | Pašalinti likusį trūkumą |
| 10.2 | Dirbtinio intelekto scenarijai | Paruošti scenarijai dirbtinio intelekto programoms. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 10.3 | Prisijungimas dirbtinio intelekto programoms | Programa saugiai gauna tavo leidimą. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | #2454 (the spec) awaits owner merge; a security item is open (details in the private record) | #2454 (atviras), run 41354839810 (tikrinta 2026-11-02) | F (AI, MCP) | Pašalinti likusį trūkumą |
| 10.4 | Dirbtinio intelekto leidimų sritys | Nustatai, ką programa gali daryti. — darbuotojas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | auth path = RED; design draft #2923; final set = owner decision X-2 |  (tikrinta 2026-11-02) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.5 | Sąrašai dirbtinio intelekto parduotuvėse | Platforma rodoma dirbtinio intelekto programų sąrašuose. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.6 | Dirbtinio intelekto pagalba | Platforma naudoja dirbtinį intelektą pagalbai. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | AI provider keys (owner) — honest off-state proven, the AI function itself not | #2771, run 40191899327, run 40301607964 (tikrinta 2026-10-26) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.7 | Pokalbio ketinimų atpažinimas | Pokalbyje atpažįstama, ko nori. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.8 | CV sutvarkymas dirbtiniu intelektu | Iš CV dirbtinis intelektas išrenka faktus. — darbuotojas, ieškantis darbo | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.9 | Žurnalo siūlymai | Žurnalo įrašui siūlomi patobulinimai. — darbuotojas | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.10 | Paaiškinimai | Gauni paaiškinimą, kodėl taip pasiūlyta. — darbuotojas, įmonė | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.11 | Pagalbininkai be iškvietimo | Yra pagalbininkai, kurių dar niekas nekviečia. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2765, run 40209522348 (tikrinta —) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 10.13 | Pagalbininko puslapis | Pasikalbi su pagalbininku. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40191899327 (tikrinta 2026-10-25) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 10.14 | Pagalbininkų valdymas | Administratorius valdo pagalbininkus. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 10.15 | Pagalbininkų vykdymas | Pagalbininkai atlieka darbus patys. — administratorius | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner AGENT-1..4 decisions; ARCHITECTURE_ONLY |  (tikrinta —) | F (AI, MCP) | None now. Owner schedules it if wanted |
| 10.16 | Pagalbininkai kaip dalyviai | Pagalbininkas yra pokalbio dalyvis. — darbuotojas, įmonė | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner AGENT-1..4 decisions |  (tikrinta —) | F (AI, MCP) | None now. Owner schedules it if wanted |
| 10.17 | Išorinių veiksmų kvitai | Gauni kvitą apie išorinį veiksmą. — darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 10.18 | Skelbimai iš Švedijos | Platforma gauna skelbimus iš Švedijos. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | F (AI, MCP) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 10.19 | Skelbimai iš Norvegijos | Platforma gauna skelbimus iš Norvegijos. — ieškantis darbo, darbuotojas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | F (AI, MCP) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 10.20 | Senų skelbimų šalinimas | Pasenę skelbimai pašalinami. — ieškantis darbo, darbuotojas | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | open security/permission item — details kept out of the public repository (owner rule) |  (tikrinta 2026-10-23) | F (AI, MCP) | Coordinator: private record |
| 10.21 | Statistikos importas | Importuojama oficiali statistika. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: allow scheduled import |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.22 | Partnerio organizacijos sąsaja | Duomenys keičiasi su partnerio organizacija. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.23 | Agentūros pasiūlos srautas | Agentūros pasiūla patenka į platformą. — agentūra | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-24) | F (AI, MCP) | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 10.24 | Savo serverio vertimas | Vertimas veikia mūsų serveryje. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.25 | Debesų dirbtinis intelektas | Papildomas dirbtinio intelekto tiekėjas. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.26 | Programų konkursas | Dalyvavimas dirbtinio intelekto programų konkurse. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | F (AI, MCP) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 10.27 | Žemėlapiai | Matai vietas žemėlapyje. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41283989921, run 40215640433, build 38bfb9d93 (tikrinta 2026-11-01) | F (AI, MCP) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.1 | Mokymo įstaiga ir besimokantysis | Mokymo įstaiga susieja su savo besimokančiais. — mokymo įstaiga, besimokantis | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-21) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.2 | Programos ir srautai | Mokymo įstaiga kuria programas ir grupes. — mokymo įstaiga | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | #2959, #2977, #2979, #2983, run 41611766407, run 40154033299 (tikrinta 2026-11-03) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.3 | Mokymosi kompasas | Matai, ką mokytis toliau. — besimokantis, darbuotojas, ieškantis darbo | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40154033299 (tikrinta 2026-10-25) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.4 | Praktikos vietos | Įmonė pasiūlo vietų praktikai. — įmonė, mokymo įstaiga, besimokantis | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40154033299 (tikrinta 2026-10-25) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.5 | Besimokančiųjų rezultatai | Matai, kaip sekasi besimokantiems. — mokymo įstaiga, besimokantis | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40154033299 (tikrinta 2026-10-25) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.6 | Mokymo įstaigos ataskaitos | Mokymo įstaiga gauna ataskaitas. — mokymo įstaiga | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40154033299 (tikrinta 2026-10-25) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.7 | Praktika virsta gebėjimu | Atlikta praktika parodo įgytą gebėjimą. — besimokantis, mokymo įstaiga | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41617507405 (tikrinta 2026-11-03) | L (mokymasis) | Nereikia; kartoti tik po susijusio pakeitimo |
| 11.8 | Mokymų ir pažymėjimų sąrašas | Laikai mokymus ir pažymėjimus vienoje vietoje. — besimokantis, darbuotojas, mokymo įstaiga | taip | nenustatyta | nenustatyta | taip | nenustatyta | ne | ne | BLOKUOTA | engaged non-members and learners cannot be assigned training: owner-gated, RED #2816 (draft) — the only reason this row is not LIVE_VERIFIED | #2857, run 44243678287, run 40687308231, build 62903b2d (tikrinta 2026-11-18) | L (mokymasis) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 11.9 | Mokymosi peržiūra žmogaus akimis | Žmogus peržiūri mokymosi rekomendacijas. — besimokantis, mokymo įstaiga | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | owner: the menu door; then a production walk |  (tikrinta 2026-11-16) | L (mokymasis) | Owner: the decision in the Reason column. Then the coordinator applies or walks |
| 11.10 | Ankstesnio mokymosi pripažinimas | Pripažįstamas anksčiau įgytas mokymasis. — besimokantis, darbuotojas | taip | ne | ne | ne | ne | ne | ne | NEĮGYVENDINTA | owner, RED schema | run 41617507405 (tikrinta 2026-11-16) | L (mokymasis) | None now. Owner schedules it if wanted |
| 12.1 | Rinkos žemėlapis | Matai, kur yra darbo ir žmonių. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | koordinatorius | Nereikia; kartoti tik po susijusio pakeitimo |
| 12.2 | Darbo rinkos žinios | Skaitai apie darbo rinką. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | copy D-2 |  (tikrinta 2026-10-23) | koordinatorius | Coordinator: Chrome check; copy D-2 stays open |
| 12.3 | Žinių skydas | Žinias matai vienoje vietoje. — darbuotojas, įmonė, vadovas | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 41282258795, run 40182648408, build 38bfb9d93 (tikrinta 2026-11-01) | koordinatorius | Nereikia; kartoti tik po susijusio pakeitimo |
| 12.4 | Poreikio atpažinimas | Atpažįstamas rinkos poreikis. — administratorius, įmonė | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | duration-vs-headcount follow-up #2694 (auto-merge after regression tests); re-check after deploy; crews not representable yet (flagged) | #2690 (tikrinta 2026-10-23) | koordinatorius | Pašalinti likusį trūkumą |
| 12.5 | Viešieji rinkos faktai | Matai viešus rinkos faktus. — ieškantis darbo, darbuotojas, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | koordinatorius | Coordinator: Chrome check against the database figure |
| 12.6 | Administratoriaus rinkos puslapis | Administratorius mato rinkos vaizdą. — administratorius | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-25) | koordinatorius | Nereikia; kartoti tik po susijusio pakeitimo |
| 13.1 | Svetainės talpinimas ir atnaujinimas | Svetainė pasiekiama ir atnaujinama be pertraukų. — sistema | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | REGRESIJA. REGRESSION-class infra: GitHub-runner → VPS inbound loss now fails production walks; provider network fault probable, not proven; Hostinger ticket pending owner | #2911, #1226, run 40668817886, run 40678088257 (tikrinta 2026-11-01) | M / koordinatorius | Coordinator: private record |
| 13.2 | Veikimo stebėjimas | Pastebima, kai svetainė neatsako. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta —) | M / koordinatorius | Coordinator: name the monitor's production run |
| 13.3 | Paruoštas patikrinimo paketas | Automatiškai išbandomi pagrindiniai naudotojo žingsniai. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-22) | M / koordinatorius | Nereikia; kartoti tik po susijusio pakeitimo |
| 13.4 | Duomenų bazės talpa | Pasirūpinama, kad duomenys tilptų. — sistema | taip | taip | taip | nenustatyta | taip | ne | ne | TIK CI PATIKRINTA | Nėra produkcijos įrodymo |  (tikrinta 2026-10-25) | M / koordinatorius | Coordinator: read the plan and capacity, name the date |
| 13.5 | Atsarginės kopijos | Tavo duomenys turi atsarginę kopiją. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | Per part, 2026-11-05. PASS: start after Quality Gates on main, guard skip (41834401403, #3067); a backup started by a merge (41981561592); freshness job fresh path (41834401352); full backup + restore drill + shipping + stored grants (41824425911); grants proof and mismatch stop (41822877894, 41819279617); the failure issue closing (#3058). NOT VERIFIED: a backup started by the schedule (first slot since #3051 fired 2026-11-04 18:45 UTC, at least 3 h late, and the guard skipped it as it should, 41890262254; the 2026-11-05 00:28 UTC slot skipped too, 12 h after the last backup, 41941621226; measured over 7 days, frequent workflows lost 83-98% of slots and daily ones started 6-8 h late); the 26 h freshness job's stale path; the failure issue opening from a run on main; decrypting a stored file (last done 2026-11-03 on the VPS with its key; the check of today's file was refused to the agent session); the owner's offline key decrypting (never shown); a restore into a real Supabase project. VPS watchdog: NOT INSTALLED, on hold by the owner's order of 2026-11-05 (no root install; the 2026-11-04 approval no longer stands). A non-root variant is prepared for review only in draft #3104; installing it needs a separate owner approval. The owner approved an admin alert address; that it receives mail is not yet shown. Retention from the receiver, 2026-11-04: 4 dumps and 3 file bundles kept, 14-day rotation, 20,809 MB free, 366 MB a pair. No automatic off-site copy; a Backblaze plan is private and not activated (owner decision). Manual: encrypted files of 2026-11-03 on the owner's PC; Supabase managed backups (list not read). | #3058, #3061, #3005, run 41981561592, run 41982931958, run 41824425911, build af97d1b54 (tikrinta 2026-11-05) | M / koordinatorius | Pašalinti likusį trūkumą |
| 13.6 | Reguliarūs foniniai darbai | Reguliariai atliekami foniniai darbai. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | 1 erasure notice queued (no SMTP) |  (tikrinta 2026-10-23) | M / koordinatorius | Coordinator: name a production job run or Chrome check for it; the production data stays true |
| 13.7 | Duomenų bazės pakeitimų patikra | Prieš keičiant duomenų bazę tikrinama, ar saugu. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta 2026-10-23) | M / koordinatorius | Coordinator: name a production parity run |
| 13.8 | Pakeitimų žurnalo suderinimas | Pakeitimų žurnalas atitinka tikrą būseną. — sistema | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | record/merge #2410 | #2410 (tikrinta 2026-10-23) | M / koordinatorius | Coordinator: name a production parity run |
| 13.9 | Ryšys su kodo saugykla | Duomenų bazė susieta su kodo saugykla. — sistema | taip | nenustatyta | nenustatyta | nenustatyta | nenustatyta | ne | ne | BLOKUOTA | Nėra produkcijos įrodymo |  (tikrinta —) | M / koordinatorius | Coordinator: private record |
| 13.10 | Kokybės vartai | Prieš paskelbiant keitimą, jis tikrinamas. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | run 40175733431 (tikrinta 2026-10-25) | M / koordinatorius | None: CI by nature; DEL-2 tracks its stability |
| 13.11 | Automatinė naudotojo kelio patikra | Automatiškai išbandomi pagrindiniai žingsniai. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — | build 431385cf (tikrinta —) | M / koordinatorius | None: CI by nature |
| 13.12 | Produkto taisyklių patikra | Automatiškai tikrinama, ar laikomasi produkto taisyklių. — sistema | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta —) | M / koordinatorius | None: CI by nature |
| 13.13 | Funkcijų prieinamumo sąrašas | Aišku, kurios funkcijos jau paruoštos. — administratorius, sistema | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | Nėra produkcijos įrodymo |  (tikrinta 2026-11-01) | M / koordinatorius | Coordinator: Chrome check of the catalogue's surfaces |
| 13.14 | Išimčių valdymas | Savininkas leidžia išimtis kokybės vartams. — administratorius | taip | taip | taip | taip | taip | taip | dalinai | VEIKIA PRODUKCIJOJE | live parity gate skipped: CI role lacks USAGE on supabase_migrations (owner GOV-1) |  (tikrinta —) | M / koordinatorius | Coordinator: restore the live parity read for CI |
| 13.15 | Senų naršyklių palaikymas | Svetainė atsidaro ir senesnėje naršyklėje. — darbuotojas, ieškantis darbo, įmonė | taip | taip | taip | taip | taip | taip | taip | VEIKIA PRODUKCIJOJE | — |  (tikrinta —) | M / koordinatorius | Coordinator: a Chrome check on an old-browser profile |
| 13.16 | Naršyklės klaidų pranešimai | Sužinoma, kai tavo naršyklėje įvyko klaida. — sistema | taip | taip | taip | nenustatyta | nenustatyta | ne | ne | TIK KODE | Nėra produkcijos įrodymo |  (tikrinta —) | M / koordinatorius | Coordinator: find primary evidence or mark not built |
| 13.17 | Aplinkos suderinimas po perkėlimo | Po serverio keitimo viskas sulyginama. — sistema | taip | taip | taip | ne | nenustatyta | ne | ne | NEVEIKIA | OWNER+LEGAL: AI off coincides with owner 10-15 Gemini personal-data restriction (needs billed key + AI_GEMINI_PAID_TIER_CONFIRMED=1 / DPA). SMTP: LM_SMTP_PASS + INVITE_EMAIL_PROVIDER=smtp via lm-env-set.sh |  (tikrinta 2026-10-27) | M / koordinatorius | Owner: the decision in the Reason column. Then the coordinator applies or walks |


<!-- status-evidence-json
{"schema":1,"walks":{"profile-cv-history|phone":{"spec":"profile-cv-history","device":"phone","run":45495693706,"result":"success","build":"9351c8f2","at":"2026-11-24T22:09:45Z"},"profile-cv-history|phone-375":{"spec":"profile-cv-history","device":"phone-375","run":45498621415,"result":"success","build":"9351c8f2","at":"2026-11-24T22:27:05Z"},"company-chain|phone":{"spec":"company-chain","device":"phone","run":45502819504,"result":"success","build":"9351c8f2","at":"2026-11-24T22:44:15Z"},"company-chain|phone-375":{"spec":"company-chain","device":"phone-375","run":45503995400,"result":"success","build":"9351c8f2","at":"2026-11-24T22:52:33Z"},"agency-chain|phone":{"spec":"agency-chain","device":"phone","run":45508473265,"result":"success","build":"9351c8f2","at":"2026-11-24T23:22:28Z"},"agency-chain|phone-375":{"spec":"agency-chain","device":"phone-375","run":45509792010,"result":"success","build":"9351c8f2","at":"2026-11-24T23:30:39Z"},"learning-practice|phone":{"spec":"learning-practice","device":"phone","run":46188862722,"result":"success","build":"7fe307e8","at":"2026-11-28T21:01:13Z"},"learning-practice|phone-375":{"spec":"learning-practice","device":"phone-375","run":45513709123,"result":"success","build":"9351c8f2","at":"2026-11-24T23:57:14Z"},"cv-readonly|desktop":{"spec":"cv-readonly","device":"desktop","run":43833613507,"result":"success","build":"a8dfb015","at":"2026-11-16T08:46:45Z"},"company-governance|phone":{"spec":"company-governance","device":"phone","run":44243678287,"result":"success","build":"62903b2d","at":"2026-11-18T05:26:59Z"},"register-gaps|phone":{"spec":"register-gaps","device":"phone","run":44241539906,"result":"success","build":"62903b2d","at":"2026-11-18T05:05:47Z"},"agency-chain|desktop":{"spec":"agency-chain","device":"desktop","run":45507268730,"result":"success","build":"9351c8f2","at":"2026-11-24T23:13:34Z"},"need-intake|phone-375":{"spec":"need-intake","device":"phone-375","run":45506567771,"result":"success","build":"9351c8f2","at":"2026-11-24T23:05:43Z"},"need-intake|phone":{"spec":"need-intake","device":"phone","run":45505865228,"result":"success","build":"9351c8f2","at":"2026-11-24T23:01:28Z"},"need-intake|desktop":{"spec":"need-intake","device":"desktop","run":45505329056,"result":"success","build":"9351c8f2","at":"2026-11-24T22:57:11Z"},"company-chain|desktop":{"spec":"company-chain","device":"desktop","run":45501303710,"result":"success","build":"9351c8f2","at":"2026-11-24T22:36:22Z"},"profile-cv-history|desktop":{"spec":"profile-cv-history","device":"desktop","run":45493286279,"result":"success","build":"9351c8f2","at":"2026-11-24T21:51:51Z"},"learning-practice|desktop":{"spec":"learning-practice","device":"desktop","run":45510927904,"result":"success","build":"9351c8f2","at":"2026-11-24T23:37:24Z"},"company-governance|desktop":{"spec":"company-governance","device":"desktop","run":45491824828,"result":"success","build":"9351c8f2","at":"2026-11-24T21:37:41Z"},"mobile-surfaces|phone":{"spec":"mobile-surfaces","device":"phone","run":46195336038,"result":"success","build":"a2f146a7","at":"2026-11-28T22:26:00Z"},"public-org-locales|phone":{"spec":"public-org-locales","device":"phone","run":45740082641,"result":"success","build":"d909afd7","at":"2026-11-26T02:11:42Z"},"staff-review-notice|desktop":{"spec":"staff-review-notice","device":"desktop","run":45744184535,"result":"success","build":"d909afd7","at":"2026-11-26T02:45:17Z"},"worker-identity-split|desktop":{"spec":"worker-identity-split","device":"desktop","run":45743513557,"result":"success","build":"d909afd7","at":"2026-11-26T02:38:27Z"},"company-talent-history|desktop":{"spec":"company-talent-history","device":"desktop","run":45742162302,"result":"success","build":"d909afd7","at":"2026-11-26T02:33:04Z"},"search-support-privacy|desktop":{"spec":"search-support-privacy","device":"desktop","run":45741064892,"result":"success","build":"d909afd7","at":"2026-11-26T02:20:33Z"},"documents-approvals|desktop":{"spec":"documents-approvals","device":"desktop","run":45543638118,"result":"success","build":"9351c8f2","at":"2026-11-25T04:07:29Z"},"ai-off-honesty|desktop":{"spec":"ai-off-honesty","device":"desktop","run":45747654933,"result":"success","build":"d909afd7","at":"2026-11-26T03:20:27Z"},"mcp-agents|desktop":{"spec":"mcp-agents","device":"desktop","run":45542014095,"result":"success","build":"9351c8f2","at":"2026-11-25T03:47:56Z"},"mcp-chain|desktop":{"spec":"mcp-chain","device":"desktop","run":45541251144,"result":"success","build":"9351c8f2","at":"2026-11-25T03:40:51Z"},"manager-chat|desktop":{"spec":"manager-chat","device":"desktop","run":45997912827,"result":"success","build":"9827480a","at":"2026-11-27T12:31:48Z"},"chat-confirm-once|desktop":{"spec":"chat-confirm-once","device":"desktop","run":45538764036,"result":"success","build":"9351c8f2","at":"2026-11-25T03:19:01Z"},"buyer-workspace|desktop":{"spec":"buyer-workspace","device":"desktop","run":45538119070,"result":"success","build":"9351c8f2","at":"2026-11-25T03:13:42Z"},"marketplace|desktop":{"spec":"marketplace","device":"desktop","run":45537444854,"result":"success","build":"9351c8f2","at":"2026-11-25T03:07:52Z"},"orders-bookings|phone":{"spec":"orders-bookings","device":"phone","run":45535535067,"result":"success","build":"9351c8f2","at":"2026-11-25T03:02:08Z"},"orders-bookings|desktop":{"spec":"orders-bookings","device":"desktop","run":46135163159,"result":"success","build":"39c6563d","at":"2026-11-28T10:45:17Z"},"marketplace-goods-services|phone":{"spec":"marketplace-goods-services","device":"phone","run":45532726069,"result":"success","build":"9351c8f2","at":"2026-11-25T02:29:29Z"},"marketplace-goods-services|desktop":{"spec":"marketplace-goods-services","device":"desktop","run":45531679246,"result":"success","build":"9351c8f2","at":"2026-11-25T02:21:47Z"},"rota-repeat|desktop":{"spec":"rota-repeat","device":"desktop","run":45530906637,"result":"success","build":"9351c8f2","at":"2026-11-25T02:12:54Z"},"calendar-planning|desktop":{"spec":"calendar-planning","device":"desktop","run":45530125520,"result":"success","build":"9351c8f2","at":"2026-11-25T02:06:28Z"},"project-context|desktop":{"spec":"project-context","device":"desktop","run":45528500098,"result":"success","build":"9351c8f2","at":"2026-11-25T01:54:07Z"},"project-execution|desktop":{"spec":"project-execution","device":"desktop","run":46053808125,"result":"success","build":"bb753c56","at":"2026-11-27T19:20:53Z"},"brigade-formation|desktop":{"spec":"brigade-formation","device":"desktop","run":45826631016,"result":"success","build":"ca03976a","at":"2026-11-26T13:19:34Z"},"org-roster|phone":{"spec":"org-roster","device":"phone","run":45524956787,"result":"success","build":"9351c8f2","at":"2026-11-25T01:23:06Z"},"org-roster|desktop":{"spec":"org-roster","device":"desktop","run":45524151968,"result":"success","build":"9351c8f2","at":"2026-11-25T01:17:26Z"},"notifications-inapp|phone":{"spec":"notifications-inapp","device":"phone","run":45744852320,"result":"success","build":"d909afd7","at":"2026-11-26T02:53:13Z"},"worker-records-exports|desktop":{"spec":"worker-records-exports","device":"desktop","run":45745709335,"result":"success","build":"d909afd7","at":"2026-11-26T03:00:23Z"},"chat-continuity|phone":{"spec":"chat-continuity","device":"phone","run":45521939136,"result":"success","build":"9351c8f2","at":"2026-11-25T01:00:01Z"},"journal-confirm|phone":{"spec":"journal-confirm","device":"phone","run":45521176371,"result":"success","build":"9351c8f2","at":"2026-11-25T00:53:51Z"},"journal-confirm|desktop":{"spec":"journal-confirm","device":"desktop","run":45520355524,"result":"success","build":"9351c8f2","at":"2026-11-25T00:47:22Z"},"jobs-search|phone":{"spec":"jobs-search","device":"phone","run":45519709774,"result":"success","build":"9351c8f2","at":"2026-11-25T00:41:23Z"},"jobs-search|desktop":{"spec":"jobs-search","device":"desktop","run":46118634337,"result":"success","build":"8758a581","at":"2026-11-28T06:55:40Z"},"invited-worker|phone":{"spec":"invited-worker","device":"phone","run":45001807853,"result":"failure","build":"397710f1","at":"2026-11-22T08:14:34Z"},"fresh-activation|desktop":{"spec":"fresh-activation","device":"desktop","run":45518118789,"result":"success","build":"9351c8f2","at":"2026-11-25T00:31:16Z"},"role-routes|phone":{"spec":"role-routes","device":"phone","run":45516263167,"result":"success","build":"9351c8f2","at":"2026-11-25T00:24:27Z"},"role-routes|desktop":{"spec":"role-routes","device":"desktop","run":46161084029,"result":"success","build":"fe5cf751","at":"2026-11-28T15:54:27Z"},"living-cv-screens|desktop":{"spec":"living-cv-screens","device":"desktop","run":45401396990,"result":"failure","build":"c5f9e3b1","at":"2026-11-24T13:26:54Z"},"calendar-planning|phone":{"spec":"calendar-planning","device":"phone","run":46207551562,"result":"success","build":"89717642","at":"2026-11-29T00:45:28Z"},"admin-console|phone":{"spec":"admin-console","device":"phone","run":46205371181,"result":"success","build":"ba27f1f3","at":"2026-11-29T00:17:37Z"},"timesheet-schedule|phone":{"spec":"timesheet-schedule","device":"phone","run":46204765495,"result":"success","build":"ba27f1f3","at":"2026-11-29T00:12:30Z"},"worker-records-exports|phone":{"spec":"worker-records-exports","device":"phone","run":46188492326,"result":"success","build":"7fe307e8","at":"2026-11-28T20:54:36Z"},"experience-dispute-verify|desktop":{"spec":"experience-dispute-verify","device":"desktop","run":46172892805,"result":"success","build":"1a883d70","at":"2026-11-28T18:03:19Z"},"experience-dispute-prepare|desktop":{"spec":"experience-dispute-prepare","device":"desktop","run":46162581020,"result":"success","build":"5f87fcde","at":"2026-11-28T16:05:55Z"},"service-request-proposal|desktop-1440":{"spec":"service-request-proposal","device":"desktop-1440","run":46145748625,"result":"success","build":"32a4e78e","at":"2026-11-28T12:54:58Z"},"cv-import-duplicates|desktop":{"spec":"cv-import-duplicates","device":"desktop","run":46067486489,"result":"success","build":"9e2f2d0d","at":"2026-11-27T21:06:25Z"},"timesheet-schedule|desktop":{"spec":"timesheet-schedule","device":"desktop","run":46053302501,"result":"success","build":"bb753c56","at":"2026-11-27T19:10:22Z"},"manager-chat|phone-375":{"spec":"manager-chat","device":"phone-375","run":45629398837,"result":"success","build":"c3963d83","at":"2026-11-25T14:06:57Z"},"manager-chat|phone":{"spec":"manager-chat","device":"phone","run":45627773744,"result":"success","build":"67fa9b09","at":"2026-11-25T13:57:24Z"}}}
-->
