# Ukrainian legal and consent texts — review packet for counsel

Status: Ukrainian (`uk`) is NOT active. These texts go to professional legal review before activation.
Prepared 2026-12-01 on branch `feat/cc/i18n-uk` (PR #3892). Owner decision 2026-12-01: Ukrainian is a full platform language, legal documents and privacy notices included, and it is not activated until the translations are complete and verified.

Owner sentence that closes this packet: **"APPROVE UK LEGAL TEXTS v1"** (optionally with edits inline). Every change after counsel's review updates `apps/web/lib/guards/legal-texts-baseline.json` in the same PR.

Earlier in the same PR, before this comparison, an independent spot-check had already corrected three legal keys whose meaning had shifted. They are in the text compared below: `legal.terms.sections.2.items.1` ("does not promise work or workers"), `legal.dataAccess.sections.4.items.0` ("fail closed") and `legal.dataAccess.matrix.rows.workerCard.seeNote` ("the company whose booking the worker accepted").

## 1. Source treated as authoritative, and why

- **Compared against: English (`apps/web/messages/en.json`) as the primary original, with Lithuanian (`lt.json`) as the co-original.**
- No live legal page contains a language-precedence ("the Lithuanian text prevails") clause. The only "Lithuanian prevails" note in the repo is in the unpublished draft `docs/legal/drafts/paid-services-terms-draft-v1.en.md` (§14.3, itself marked "for the lawyer"); it does not cover these pages.
- `docs/legal/gdpr-2026-10-15/README.md` §2: "The **EN** and **LT** versions are the drafting originals"; other languages were translated **from EN**.
- The product's own rule for a locale whose legal text is not approved (`privacyConsent.labels.legalTextInEnglish`, used by `lib/privacy/discoverability-view.ts`): "The English text is the one that applies." So EN is the text a Ukrainian user is bound by until `uk` is approved.
- `legal-text-keys.ts` / `legal-texts-baseline.json` define the scope (prefixes `legal`, `consent`, `auth.legalNotice`) and pin the wording by sha256 in every locale. **`uk.json` is already in the baseline**, so applying `fixes.json` needs a deliberate baseline update in the same PR.
- Every key was also read against LT. Where EN and LT differ in substance, the table says so and shows the LT text.
- Corporate facts (names, codes, addresses, e-mail) were checked against `docs/legal/corporate-identity-source-of-truth-v1.md`.

## 2. Scope and counts

| | |
|---|---|
| Keys checked | **276** of 276 (`legal*`: 262, `consent.*`: 11, `auth.legalNotice.*`: 3; uk/en key sets identical) |
| Numbers, registration codes, addresses, e-mails, ICU `{placeholders}`, tags, provider and cookie names | checked by script against EN: **0 differences** |
| HIGH (legal meaning differs) | **3**, all **FIXED in this PR** |
| MEDIUM (imprecise or ambiguous; counsel decides) | **10** |
| LOW (terminology / consistency) | **9** |
| Fixed (`fixes.json`) | **3** |

Plus 3 source-level observations (section 4): issues in the EN/LT originals themselves, which the Ukrainian reproduces faithfully.

## 3. Discrepancies

| # | Key | Original (EN; LT where relevant) | UK (current) | What differs | Severity |
|---|---|---|---|---|---|
| 1 | `legal.marketplaceRules.rules.0` | EN: The system never confirms the right to work or legal eligibility without the required documents. | Система ніколи не підтверджує право на працю чи юридичну правоздатність без необхідних документів. | "юридична правоздатність" is the civil-law term for legal capacity, not "legal eligibility". "право на працю" is the constitutional right to labour (Constitution Art. 43), not work authorisation. Both shift the meaning. | **HIGH — FIXED in this PR.** New text: «Система ніколи не підтверджує право працювати чи правову відповідність вимогам без необхідних документів.» (Counsel may prefer «право на працевлаштування» for "right to work".) |
| 2 | `legal.privacy.sections.4.items.2` | EN: Even with visibility on, companies see only a limited professional summary (...). Your surname, phone, email, exact address, CV file and documents are never part of it. | ...компанії бачать лише обмежене професійне резюме (...). Ваше прізвище, ..., файл резюме та документи ніколи до нього не входять. | "резюме" is the product's defined term for CV (Living CV = «Живе резюме»). Translating "summary" as «резюме» makes the consent text say that companies see a CV while the CV is excluded, which blurs what is disclosed. | **HIGH — FIXED in this PR.** New text: «Навіть за ввімкненої видимості компанії бачать лише обмежений стислий професійний опис (професія, досвід, навички, приблизний регіон, доступність, мови, очікувана оплата, якщо ви її вказали). Ваше прізвище, телефон, електронна адреса, точна адреса, файл резюме та документи ніколи до нього не входять.» |
| 3 | `legal.dataProtection.sections.7.items.4` | EN: Google (Gemini API) — AI processing for translating messages and job ads and for **suggesting** what a typed chat sentence asks for. | ...та для **визначення** того, що запитує речення, введене в чаті. | "suggesting" became "determining". This turns an AI suggestion into an AI determination, which matters for Art. 22 / automated-decision wording. | **HIGH — FIXED in this PR.** New text: «Google (Gemini API) — обробка ШІ для перекладу повідомлень і оголошень про роботу та для того, щоб запропонувати, що запитує речення, введене в чаті. Надсилається лише текст, потрібний для завдання.» |
| 4 | `legal.privacy.sections.0.items.2` | EN: ...it has no **routine** access to the **production** database... LT: neturi **įprastinės** prieigos prie **produkcijos** duomenų bazės | ...не має **регулярного** доступу до **робочої** бази даних... | "регулярний" (regular, periodic) is not "routine" (in the ordinary course of business). "No regular access" can suggest frequent but irregular access. Suggested: «звичайного (рутинного) доступу». "Робоча база даних" is acceptable for "production database"; «виробнича (продуктивна) база даних» is an alternative. | MEDIUM |
| 5 | `legal.legalNotice.ipOwnerRole` | EN: ...has no **routine** access to platform users' personal data. | ...не має **регулярного** доступу... | Same as #4. Keep it consistent with #4. | MEDIUM |
| 6 | `legal.dataProtection.sections.5.items.0` | EN: Administrator screens ... **fail closed**: without the administrator role they are not reachable. LT: užsidaro saugiai | ...і **за замовчуванням закриті**... | "fail closed" (access is denied when the check fails) became "closed by default", a different security property. Suggested: «у разі збою перевірки доступ блокується», which is the wording already used in `legal.dataAccess.sections.4.items.0`. | MEDIUM |
| 7 | `legal.dataAccess.matrix.rows.adminPanels.seeNote` | EN: Restricted to platform administrators; the gate **fails closed**. | ...**за замовчуванням** доступ закрито. | Same as #6. | MEDIUM |
| 8 | `legal.dataAccess.matrix.rows.workerCard.seeNote` | EN: companies see an **anonymised** preview ... After a worker accepts a **booking** ... for as long as that **engagement** is active. LT: **nuasmenintą** peržiūrą ... priima **pasiūlymą** ... kol tas **darbo santykis** aktyvus | ...**анонімізований** попередній перегляд ... приймає **бронювання** ... доки це **залучення** активне | The UK follows EN. **EN and LT differ in substance**: anonymised vs de-personalised (pseudonymised); booking vs offer; engagement vs employment relationship. «залучення» is not a defined legal term in Ukrainian. Counsel to choose the source meaning and the term (for example «співпраця» or «трудові чи договірні відносини»). | MEDIUM |
| 9 | `legal.dataAccess.sections.1.items.0` | EN: worker information appears in an **anonymised** form. LT: rodoma **anonimizuota** | ...в **анонімізованому** вигляді... | Under GDPR, anonymised data is no longer personal data. A preview linked to a worker who can later be contacted is more likely pseudonymised. The Law of Ukraine uses «знеособлення». Counsel decides (see also #8). | MEDIUM |
| 10 | `legal.dataAccess.sections.3.items.1` | EN: ...(for example the **object owner**)... LT: (pavyzdžiui, objekto **užsakovui**) | ...(наприклад, **власнику обʼєкта**)... | The UK follows EN. **EN and LT name different parties**: the object's owner vs the client/commissioning party («замовник обʼєкта»). Counsel to confirm which party is meant. | MEDIUM |
| 11 | `legal.marketplaceRules.rules.6` | EN: only **fees** for platform services are paid through it. | ...лише **збори** за послуги платформи. | In Ukrainian legal usage «збір» usually means a statutory levy or duty. The commercial term is «плата за послуги» (or «оплата послуг»). | MEDIUM |
| 12 | `legal.terms.sections.1.items.1` | EN: you always keep the **mandatory rights** of the country where you live. | ...зберігаються **імперативні права** країни... | «Імперативні права» is not an established term. Suggested: «права, передбачені імперативними нормами законодавства країни, у якій ви проживаєте». | MEDIUM |
| 13 | `legal.dataProtection.sections.8.items.0` | EN: No system can **promise** absolute security. LT: negali **pažadėti** | ...не може **гарантувати** абсолютної безпеки. | The modal changed from "promise" to "guarantee". Probably harmless when negated, but the source deliberately avoids "guarantee" (see the `no-legal-guarantee-copy` guard). Exact form: «не може обіцяти». | MEDIUM |
| 14 | `legal.dataAccess.sections.4.items.0` | EN: Administrator pages are restricted and fail closed. | ...у разі збою перевірки доступ до них блокується. | Correct, but rendered differently from #6 and #7. Make them consistent. | LOW |
| 15 | `legal.cookies.analyticsBasis` | EN: ...legitimate interest ... (GDPR Art. 6(1)(f)) | ...законному інтересі ... (ст. 6(1)(f) GDPR) | Citation format. Standard Ukrainian: «пункт (f) частини 1 статті 6 Загального регламенту про захист даних (GDPR)». See also source observation S2. | LOW |
| 16 | `legal.legalNotice.registeredOffice` (also inline in `legal.terms.sections.0.items.0`, `legal.privacy.sections.0.items.0`, `legal.dataDeletion.controllerBody`) | EN: Registered office | Зареєстрований офіс | Ukrainian legal usage: «місцезнаходження» (or «зареєстроване місцезнаходження»). | LOW |
| 17 | `legal.legalNotice.companyCode` (also inline in the same three keys as #16) | EN: Company code (LT: įmonės kodas) | Код компанії | Usual term: «код юридичної особи» (or «реєстраційний код»). | LOW |
| 18 | `legal.legalNotice.title` | EN: Legal Notice; LT: Teisinė informacija | Правове повідомлення | The page is an imprint / legal-information page. «Правова інформація» matches LT and is the usual title. | LOW |
| 19 | `auth.legalNotice.controller` | EN: UAB “Nonstop Group” | UAB «Nonstop Group» | Every other UK key writes UAB “Nonstop Group”. The registered form is UAB „Nonstop Group“. Pick one form for all keys. | LOW |
| 20 | `legal.legalNotice.operatorHeading` | EN: Platform operator and seller | Оператор і продавець платформи | Reads as "seller of the platform", but this entity sells services and licenses the IP in. The EN is equally ambiguous. Alternative: «Оператор платформи та продавець послуг». Counsel decides. | LOW |
| 21 | `legal.terms.title` (and the `<terms>` link in `auth.legalNotice.signup` / `auth.legalNotice.googleLogin`) | EN: Terms of Service; LT: Naudojimo sąlygos (terms of use) | Умови надання послуг | The UK follows EN. EN and LT name the document differently. Counsel to confirm the title («Умови надання послуг» vs «Умови користування»). | LOW |
| 22 | `legal.privacy.sections.0.items.3` | EN: lodge a complaint with **your** supervisory authority; LT: pateikti skundą priežiūros institucijai (no "your") | ...до **свого** наглядового органу... | The UK follows EN. EN and LT differ slightly; the EN form matches Art. 77 better (the authority of residence, work or alleged infringement). For information only. | LOW |

## 4. Source-level observations (originals; not translation errors, UK reproduces them faithfully)

- **S1 — wrong entity in the introductions.** `legal.privacy.intro` and `legal.dataProtection.intro` say that "**Labour Market AI** uses" personal data and protects data. "Labour Market AI" is the name of the Polish IP licensor, which per `legal.privacy.sections.0.items.2` has no access to personal data. The `metaDescription` keys correctly say "LabourMarket.ai" (the platform). This appears in EN, LT and UK alike.
- **S2 — two legal bases for measurement.** `legal.cookies.analyticsBasis`, `consent.*` and `legal.privacy.sections.1.items.6` present usage measurement as "only with your consent", and in the same text give the basis for the measurement as legitimate interest (Art. 6(1)(f)) with a right to object. Counsel to confirm the basis: consent for storage on the device (ePrivacy) and legitimate interest for the processing.
- **S3 — Gemini described two ways.** `legal.dataProtection.sections.7.items.4` lists Gemini for translating messages and interpreting chat sentences. `legal.privacy.sections.9.items.0` says those uses are "prepared but not in use". This is in EN and LT alike.

## 5. Terminology a lawyer should confirm

The Law of Ukraine «Про захист персональних даних» No. 2297-VI is cited as «Закон». "GDPR-UA usage" means the terminology in Ukrainian translations of Regulation (EU) 2016/679 and in GDPR-aligned draft law No. 8153.

| Concept (EN) | UK used in these texts | Standard Ukrainian legal term | Note |
|---|---|---|---|
| controller | контролер (даних) | Закон: **володілець персональних даних**; GDPR-UA / draft 8153: контролер | «Контролер» suits a GDPR-governed Lithuanian controller. Counsel to choose, and may add «(володілець)» at first use. |
| processor | not used as a term ("постачальники послуг, які обробляють дані") | **розпорядник персональних даних** | Introduce it if counsel wants the defined term. |
| subprocessor | субобробники (`legal.dataProtection.sections.7.heading`) | **суброзпорядники** / «інші розпорядники» | «Субобробник» is not an established term. |
| data subject | not used (the texts address "you") | **суб'єкт персональних даних** | No change needed unless counsel wants it defined. |
| personal data / processing | персональні дані / обробка | same | OK |
| consent / consent withdrawal | згода / відкликання згоди, відкликати згоду | **згода суб'єкта персональних даних**; «відкликати згоду» (Закон, ст. 8) | OK |
| legitimate interest | законний інтерес | **законний інтерес** (GDPR-UA) | OK. Citation format: see #15. |
| right to object | заперечити проти | право **заперечувати проти обробки** | OK |
| supervisory authority | наглядовий орган | **наглядовий орган** | OK. VDAI rendered «Державна інспекція із захисту даних Литви (VDAI)»; official EN name: State Data Protection Inspectorate. |
| data protection officer | інспектор із захисту даних | GDPR-UA: **інспектор з питань захисту даних** / «посадова особа з питань захисту даних»; Закон ст. 24: «відповідальна особа» | Minor; counsel to choose. |
| anonymised / pseudonymised | анонімізований | Закон: **знеособлення**; GDPR-UA: анонімізація vs **псевдонімізація** | See #8 and #9. |
| profiling | профілювання | **профілювання** | OK |
| disclosure / transfer of data | розкриття / передача | Закон: «поширення», «надання доступу», «передача третім особам» | Counsel to confirm that «журнал розкриття» fits the disclosure log. |
| GDPR | GDPR | «Загальний регламент про захист даних (ЄС) 2016/679 (GDPR)» at first mention | LOW |
| registered office / company code / VAT code | зареєстрований офіс / код компанії / код платника ПДВ | **місцезнаходження** / **код юридичної особи** / «індивідуальний податковий номер платника ПДВ» (код платника ПДВ is fine) | See #16 and #17. |
| Terms of Service / Privacy Policy | Умови надання послуг / Політика конфіденційності | same or «Умови користування» | See #21. |
| consumer / employment relationship | споживач / трудові відносини | same | OK |
| engagement | залучення | not a legal term | See #8. |
| fee | збір | **плата** | See #11. |
| mandatory rights | імперативні права | «права, передбачені імперативними нормами» | See #12. |
