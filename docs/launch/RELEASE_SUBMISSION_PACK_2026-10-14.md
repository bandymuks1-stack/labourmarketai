# Release & submission pack — 2026-10-14

**Purpose.** This is everything the owner needs to submit LabourMarket.ai to Google Play, the App Store, the ChatGPT plugin directory and the Claude connector directory.
- What an agent can prepare is prepared here or in code.
- What only the owner can do is listed once: the store steps in §0.1, everything else in §6.

**Builds on (does not replace):**
- [`DISTRIBUTION_SURFACE_READINESS_2026-09-14.md`](DISTRIBUTION_SURFACE_READINESS_2026-09-14.md) — §4 ChatGPT, §5 Claude.
- [`../mobile/STORE_RELEASE_READINESS_2026-09-13.md`](../mobile/STORE_RELEASE_READINESS_2026-09-13.md) and [`../mobile/MOBILE_STATUS_2026-10-14.md`](../mobile/MOBILE_STATUS_2026-10-14.md).
- [`../integrations/CHATGPT_MCP_CLIENT_V1.md`](../integrations/CHATGPT_MCP_CLIENT_V1.md) and [`../integrations/LLM_INTEGRATION_COVERAGE_V1.md`](../integrations/LLM_INTEGRATION_COVERAGE_V1.md).

The older store-asset packs (`mobile-store-assets-*-v1.md`, `mobile-store-readiness-v2.md`) were written for a PWA/TWA wrapper. They describe functions the **native** app does not have, such as CV export. **Do not submit their listing text.** §2 and §3 replace it.

**Scope update 2026-12-23.** §0–§3 and §6 are checked line by line against `apps/mobile` on `main` @`f7de7f677`. New since the 2026-11-02 update: the Offers screen, the calendar, leave and absence, the organization screens and Swedish (7 languages). Two data-safety answers changed (§2.1). **Nothing has been submitted or published. No signed store build, EAS project id or signing key exists in the repository.** §4, §5, §7 and §8 keep their own dates.

---

## 0. Shortest path to TestFlight internal + Play internal testing (update 2026-11-11)

**Goal:** a signed build in the hands of internal testers on both stores. A public release comes after (§6 items 8–10).

**Android can be tried today, without a store account.** Every push to `main` that touches the app runs the workflow **Android** (`.github/workflows/android.yml`). Its job "Build internal test APK" uploads the artifact **`labourmarket-android-internal-<commit sha>`**:
- It is a release APK with the production public configuration. It installs on a 64-bit phone with Android 7 or newer when "install unknown apps" is allowed. A 32-bit phone cannot install it: the APK carries only `arm64-v8a` and `x86_64`.
- Get it from GitHub → Actions → Android → the latest green run on `main` → Artifacts. It is kept for 14 days; the next change to the app makes a new one. Do not start the workflow by hand only for the APK: a hand-started run also walks a synthetic account through production.
- Last checked build: run 51299124225 of 2026-12-23, both jobs green.
- It is signed with the debug key, so Google Play refuses it. It serves for the first look and for finding faults **before** the closed test. The closed test itself (O-10) needs the signed AAB from EAS (O-6). A person who installed this APK removes it before installing the app from Play, because the signing keys differ.

**Build route chosen: EAS Build**, started by hand from GitHub Actions (`eas-release.yml`). The upload to each store is a manual owner step. The GitHub Actions signed build was rejected, for four reasons:

- **No Mac.** The owner works on Windows. EAS builds iOS on Expo's macOS machines and creates the distribution certificate and provisioning profile itself. A GitHub macOS runner would need them made by hand first.
- **Fewest secrets in GitHub.** The signing material (iOS certificate + profile, Android upload keystore) and the store keys (App Store Connect API key, Play service account) stay in the owner's Expo account. GitHub holds ONE secret, `EXPO_TOKEN`. The repository is public. The GitHub route would put five or more signing secrets beside it and need renewal by hand.
- **Cost 0 €.** The repository already pins EAS profiles (`apps/mobile/eas.json`, guarded by `mobile-release-config.test.ts`). The Expo free plan has a monthly build quota and a slower queue; check expo.dev/pricing before relying on a number. The store fees below are unavoidable on either route.
- **A fallback stays.** `android.yml` already builds a release AAB with Gradle. If the EAS quota ever blocks a release, the same job can sign with an upload key, at the cost of one keystore secret. That stays an owner decision.

### 0.1 Owner steps, in order (the parts only the owner can do)

| # | Step | Detail | Time / cost |
|---|---|---|---|
| O-1 | **Apple Developer Program** | Enrol at developer.apple.com, as an individual or an organization. An organization needs a D-U-N-S number; an individual is the faster route. | 99 USD/year; individual about 1–2 days, organization longer |
| O-2 | **App Store Connect record** | New app, bundle id `ai.labourmarket.app`, name "LabourMarket.ai", primary language. Then create an **App Store Connect API key** (Users and Access → Integrations, App Manager role) and upload it to EAS: `eas credentials` → iOS → App Store Connect API key. | minutes |
| O-3 | **Google Play Console** | Choose the account type deliberately. **Personal:** before production access, a closed test must run with at least **12 testers opted in for 14 days in a row**. Internal testing is open immediately. **Organization:** no such rule, but it needs a D-U-N-S number and organization verification. | 25 USD once |
| O-4 | **Expo account + `eas init`** | Create a free account at expo.dev. Run `cd apps/mobile && npx eas-cli@latest login && npx eas-cli@latest init`. This writes `extra.eas.projectId` (and `owner`) into `app.json`; the agent then commits that public id. **It is not in `app.json` today.** The `store-release` GitHub environment (owner as required reviewer, `main` only, `EXPO_TOKEN` as its secret) is already set up, as recorded on 2026-11-18. | minutes, 0 € |
| O-5 | **Public build configuration in EAS** | The app bundle needs the three public values, as plain-text EAS variables in the `production` environment: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY` (the publishable anon key, the same as `vars.PROD_QA_ANON_KEY`) and `EXPO_PUBLIC_API_BASE_URL=https://labourmarket.ai`. Set them with `eas env:create --environment production --visibility plaintext`. **Never** set the service-role key; client-core refuses it at runtime anyway. | minutes |
| O-6 | **Permission for the first build, and signing** | The first signed build runs only after the owner gives a separate permission for it. The owner runs it from their own terminal, so EAS can create and store the credentials: `eas build -p ios --profile production` (Apple ID sign-in, then EAS creates the certificate + profile) and `eas build -p android --profile production` (EAS generates the upload keystore). `eas-release.yml` runs non-interactively, so it cannot do this first step. On Play, keep **Play App Signing** on (it is mandatory for new apps). Google then holds the app-signing key and EAS holds the upload key. | one build each |
| O-7 | **First Play upload is manual** | The Play API cannot create an app's first release. Upload the first AAB by hand under Testing → Internal testing. Later builds are uploaded by hand too, or from the owner's terminal with `eas submit -p android`, which needs a Play **service account** JSON in EAS (`eas credentials` → Android → Google Service Account). | once |
| O-8 | **App Links + Universal Links** | Set `ANDROID_CERT_FINGERPRINTS` on the production web deploy to the **Play App Signing** SHA-256 (Play Console → App integrity), and also the upload key's SHA-256 if testers sideload. Set `APPLE_TEAM_ID`. Until then `/.well-known/assetlinks.json` and `apple-app-site-association` return 404, by design. | minutes |
| O-9 | **Reviewer / tester account** | ONE synthetic account with a password, at least one confirmed journal entry and an organization workspace, so the reviewer can also open the organization screens (Today hides them in a personal workspace). Its credentials go only into the store consoles' review fields, never into the repo or a PR. **It must not be the synthetic account of the signed-in CI journeys:** each of those runs replaces that account's password (`mobile-qa-credential.mjs`), and a reviewer would be locked out. No `MOBILE_QA_PASSWORD` secret is needed any more. | minutes |
| O-10 | **Testers** | Before the store: the internal APK above. TestFlight **internal**: up to 100 App Store Connect users, no Beta App Review. Play **internal testing**: up to 100 e-mail addresses on a list. Play **closed test** (personal account, O-3): the signed AAB, 12 testers, 14 days. | minutes; closed test 14 days |

### 0.2 What then runs without the owner, and what never does

- **GitHub → Actions → "EAS release build" → Run workflow** (platform: ios / android / all). It builds signed packages on EAS. It runs from `main` only.
- **It never uploads.** The workflow has no upload option and reads no store key. Putting a build into TestFlight or the Play Console, and every promotion to production, is an owner step in the console.
- **No secret: no build.** Without `EXPO_TOKEN` or `extra.eas.projectId` the workflow **skips cleanly**. It exits 0 and says which value is missing in its summary. Nothing in the repository becomes a key.
- **Every run is the owner's decision.** The job runs in the `store-release` GitHub environment (O-4), so a run an agent starts waits for the owner's click.

### 0.3 Known gaps a reviewer may raise (status 2026-12-23)

| Gap | Risk | Status |
|---|---|---|
| No way to report or block a person inside Messages | Apple 1.2 and Play's user-generated-content policy ask for a report path, a block function and published contact details | Not in the app. Contact details are there (Settings → support e-mail). Owner decision whether to add it before the public release. |
| Account deletion is a link to the web, not an in-app action | Apple 5.1.1(v): deletion must be **initiated in the app**. A link is accepted only when it goes straight to the deletion step. | Settings opens the account's Privacy page on the website, which asks for a web sign-in first. The request is not exposed through `/api/mcp`. Making it reachable from the app needs a new MCP capability. That is a privacy decision for the owner, so it is held. |
| No push notifications | none for review | options in §8, nothing added |

---

## 1. What the native app is (the scope every listing must match)

Expo / React Native app `apps/mobile`, id `ai.labourmarket.app`, version 0.1.0. Data reaches the app only through `/api/mcp` under the signed-in person's own permissions.

| Screen | What a person does |
|---|---|
| Sign in / Create account | E-mail + password. "Forgot your password?" opens the web recovery flow. Register shows terms + privacy links. |
| Today | Their own work figures for today and the last 7 days, the latest journal entries, and the way to every other screen. The organization screens appear only in an organization workspace. |
| Work journal | Their own latest entries, newest first (up to 20). |
| Log work | Date, site, notes → draft → confirm (two steps; nothing is saved until confirmed). |
| Correct an entry | Change a confirmed entry: draft → before/after preview → confirm. The earlier version is kept as superseded, never overwritten. |
| Messages | Their own in-app conversations. Open a thread and reply. A reply is drafted, previewed and only then sent (draft → confirm). A new conversation is started on the website. |
| Notifications | Their own in-app notifications, read when the screen is opened. Mark one or all as read. Some open the matching web page. **No push.** |
| My calendar | One list of their planned work, approved leave and deadlines. Read-only; it does not read the phone's own calendar. The full calendar opens on the website. |
| My projects | The projects they are assigned to: active or ended, what is still needed from them, and the latest instruction (answered in Messages). The full project page (stages, documents, team) is on the website. |
| Jobs | Search the public vacancy board (the same anonymous view as the website). A job's full page opens on the website. |
| Offers | Proposed starts and invitations addressed to them. Accept or decline a start; accept an invitation (prepare → confirm). |
| Opportunities | Open opportunities. Tell the other side they are interested, with an optional note (draft → confirm). |
| Leave & absence | Ask for leave or another absence (annual leave, sick leave, unpaid leave, training, other) with an optional note; cancel a request. A manager approves or rejects their people's requests. |
| Who is free | The workspace's availability (committed is not unavailable), the same read as the web planning page. |
| Post a need | Describe a need → draft → confirm; close or reopen it. |
| Organization screens | Find anonymous candidates, shortlist them and propose a booking; proposals sent; review of people's recorded work; invite a worker; staffing agencies and their offers; for an agency, its clients and its own people; programmes, cohorts and learners. |
| Profile | Name, e-mail, skills inferred from their own journal (Living CV read), and their own work history, education and languages, with a form to add each. |
| Settings | Language (**7**: Lithuanian, English, Russian, Dutch, German, Polish, Swedish), workspace switch, their roles, privacy / deletion / terms / support links, sign out. |

**Not in the native app:**
- editing in the calendar, AI chat, marketplace, CV export;
- push notifications, camera, photos, offline queue (an unsent journal entry or need is kept on the phone for up to 12 hours, nothing is sent later by itself);
- Google / Apple sign-in, payments.

These are on the website (`labourmarket.ai`), which the app links to where relevant. The listing must not promise them. Apple guideline 2.3 and Play's misleading-claims policy both reject that.

**Facts read from the BUILT Android artifact** (`android.yml`, run 51299124225 on `main`, 2026-12-23):

| Fact | Value |
|---|---|
| minSdk / targetSdk | 24 / **36** (Play floor since 2026-08-31: 36) |
| AAB | builds (43.8 MB, debug-signed proof — the store build is signed by EAS / the owner's upload key) |
| Permissions | INTERNET, VIBRATE. Storage, SYSTEM_ALERT_WINDOW, USE_BIOMETRIC and USE_FINGERPRINT are blocked in `app.json`, and CI refuses a build that asks for them or for camera, microphone, location, contacts, photos or the advertising id |
| Emulator proof | launch, failed sign-in shown honestly, airplane-mode sign-in shows "could not reach the server" |

**iOS:**
- `ios.yml` proves a simulator Release build and the same journey.
- `ITSAppUsesNonExemptEncryption = false` (HTTPS only).
- iPhone-only (`supportsTablet: false`) until the screens are checked on iPad.
- Privacy manifest declares Email, Name, User ID, Other user content, Emails or text messages, Health and Product Interaction: linked, not tracking.

---

## 2. Google Play listing (draft for owner approval)

**App name:** LabourMarket.ai
**Category:** Business · **Ads:** none · **In-app purchases:** none · **Target audience:** 18+

**Short description (≤80):**
- EN: `Log your work, keep your work history and see what your experience shows.`
- LT: `Fiksuok savo darbą, kaupk darbo istoriją ir matyk, ką rodo tavo patirtis.`

**Full description (EN):**

> LabourMarket.ai keeps a record of the work you actually do.
>
> • Log a day of work in a few taps — date, site and what you did. You review it and confirm it before it is saved.
> • See today and your last 7 days at a glance: hours, days worked and your latest entries.
> • Your work journal: your latest entries, newest first.
> • Your profile shows the skills your own entries point to — a living CV built from real work, not only from what you declare. Add your past jobs, education and languages.
> • Made a mistake? Correct an entry. You see the before and after and confirm the change; the earlier version is kept.
> • Messages: read your conversations and reply. You see your reply before it is sent.
> • Notifications: what happened for you, in the app. Mark them read once you have seen them.
> • My calendar: planned work, approved leave and deadlines in one list.
> • My projects: where you are assigned, what is still needed from you, and the latest instruction.
> • Offers: accept or decline a proposed start, and accept invitations.
> • Search jobs, see opportunities and tell an employer you are interested.
> • Ask for leave and see the answer.
> • For organizations: post a need, see matching candidates without their names, propose a booking, review recorded work and leave requests.
> • Switch between the workspaces you belong to, in seven languages (English, Lithuanian, Russian, Dutch, German, Polish, Swedish).
>
> Your data is closed by default: other people see nothing unless you allow it. You can download your data and request account deletion at any time.
>
> More of the platform — full project pages, the full calendar and the marketplace — is available at labourmarket.ai.

**Full description (LT):**

> LabourMarket.ai saugo įrašus apie darbą, kurį tikrai atlieki.
>
> • Užfiksuok darbo dieną keliais paspaudimais — data, objektas ir ką darei. Prieš išsaugant peržiūri ir patvirtini.
> • Matyk šią dieną ir paskutines 7 dienas iš karto: valandas, dirbtas dienas ir naujausius įrašus.
> • Tavo darbo žurnalas: naujausi tavo įrašai, naujausi viršuje.
> • Profilis rodo įgūdžius, į kuriuos rodo tavo pačių įrašai — gyvas CV iš tikro darbo, ne vien iš deklaracijų. Pridėk ankstesnius darbus, mokslą ir kalbas.
> • Suklydai? Pataisyk įrašą. Matai, kas buvo ir kas bus, ir patvirtini pakeitimą; ankstesnė versija išlieka.
> • Žinutės: skaityk savo pokalbius ir atsakyk. Atsakymą matai prieš jį išsiunčiant.
> • Pranešimai: kas tau nutiko, tiesiai programėlėje. Pažymėk perskaitytais, kai juos pamatai.
> • Mano kalendorius: suplanuotas darbas, patvirtintos atostogos ir terminai viename sąraše.
> • Mano projektai: kur esi priskirtas, ko dar reikia iš tavęs ir naujausias nurodymas.
> • Pasiūlymai: priimk arba atmesk siūlomą darbo pradžią, priimk kvietimus.
> • Ieškok darbo, matyk galimybes ir pranešk darbdaviui, kad tau įdomu.
> • Prašyk atostogų ir matyk atsakymą.
> • Organizacijoms: paskelbk poreikį, matyk tinkamus kandidatus be vardų, siūlyk darbo pradžią, peržiūrėk užfiksuotą darbą ir atostogų prašymus.
> • Perjunk darbo erdves, kurioms priklausai; septynios kalbos (lietuvių, anglų, rusų, nyderlandų, vokiečių, lenkų, švedų).
>
> Tavo duomenys uždari pagal nutylėjimą: kiti nemato nieko, kol pats neleidi. Savo duomenis gali atsisiųsti ir paprašyti ištrinti paskyrą bet kada.
>
> Daugiau platformos galimybių — visi projektų puslapiai, visas kalendorius ir prekyvietė — svetainėje labourmarket.ai.

**URLs:**
- Privacy policy: `https://labourmarket.ai/en/legal/privacy`
- **Account deletion (Data safety → "delete account URL"):** `https://labourmarket.ai/en/legal/data-deletion`. It is public and needs no sign-in. The page names both paths: e-mail, and the signed-in request at account → Privacy. The signed-in request is confirmed after signing in again; 30 days later the system deletes the account, and until then the person can cancel.
- Support / contact: `https://labourmarket.ai/en/legal/legal-notice` + `info@labourmarket.ai`.

### 2.1 Data safety form — answers derived from the code

_Checked against the code on 2026-12-23. Two answers changed since the 2026-11-02 version: **Health info** and **App interactions** are now "collected"._

| Question | Answer | Basis |
|---|---|---|
| Does the app collect or share user data? | Collects; **does not share** with third parties for their own purposes | No analytics/ads SDK (`mobile-release-config.test.ts` dependency pin) |
| Data encrypted in transit? | Yes | HTTPS only; client-core refuses a non-https Supabase URL and the store build sets an https API address |
| Can users request deletion? | Yes — URL above | public page + in-account request |
| Personal info → Email address | Collected, required, App functionality + Account management. Includes the address of **another person** when an organization invites a worker, a client or a learner | sign-in; `company.invite-worker`, `agency.invite-client`, `company.invite-learner` |
| Personal info → Name | Collected, optional, App functionality. Includes a learner's name when the institution types it | profile; learner invitation |
| Personal info → User IDs | Collected, required, App functionality | account id |
| **Health and fitness → Health info** | **Collected, optional, App functionality**. A person may choose the absence type "Sick leave" (stored as `sickness`) and add a note; their manager sees the request | Leave & absence screen, `absence.request_*` |
| **App activity → App interactions** | **Collected, required, Analytics + App functionality.** Some actions made in the app also write a usage event with the account id on our own server: for example a message sent, an interest, a need, a candidate search, a shortlist, a booking, an invitation sent or accepted. No event is sent to a third party | `lib/telemetry/server-funnel.ts` → `pilot_events` |
| App activity → Other user-generated content | Collected, required for the journal, App functionality | journal notes, site name, date; work history, education, languages; needs; absence dates; programme and cohort names |
| Messages → Other in-app messages | Collected (replies, and the notes sent with an interest, a booking proposal or an agency's candidate), App functionality. Delivered only to the people they are addressed to | `message.send_confirm` (#2928); the note fields |
| App activity → In-app search history | Not collected: the job search words are used for the answer and not stored with the person | `jobs.search` reads nothing about the caller and writes nothing |
| Location | **Not collected** by the app (a typed site name or country is user content, not device location) | no location permission (CI refuses one) |
| Photos, files, contacts, calendar, audio, financial | Not collected (My calendar shows the platform's own agenda, not the phone's calendar) | no such permission or module |
| Crash logs / diagnostics | Not collected | no crash SDK |
| Device or other IDs | Not collected | no push token, no advertising id |

**If the owner does not want to declare Health info,** the "Sick leave" type would first have to leave the phone app. The answer follows the app, never the other way round.

**Note:** the **native app** sends its text only to LabourMarket.ai. The privacy policy says that Google's Gemini API receives only public market statistics today, and that translating messages and job ads is prepared but not in use. The website's code can translate a message for its reader through Gemini: the owner's grant for it is recorded (`data-egress.ts`), and it works only while the server setting that confirms the paid tier is on. **Before submitting, check that setting.** If it is on, the privacy policy must say so first, because a message sent from the app is the same message.

**Content rating (IARC):** no violence, sexual content, gambling or drugs. **Users can communicate:** the answer to "users can interact / exchange messages" is **yes**. The app replies in existing conversations, and it sends notes to people who are not in a conversation yet: with an interest, a booking proposal or an invitation. There is no public feed and no open chat. An organization searches candidates only against its own need, and sees them without name and contact.

**Review / test account:** required (the app is login-gated). §0.1 O-9.

---

## 3. App Store (draft for owner approval)

- **Name:** LabourMarket.ai
- **Subtitle (≤30):** `Your work, on record`
- **Category:** Business.
- **Age rating: 18+**, set by hand. Checked on Apple's pages on 2026-12-23 ([values and definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/), [how to set it](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/)):
  - The current tiers are **4+, 9+, 13+, 16+ and 18+**. There is no 17+ any more, except on devices that run a system older than version 26: there Apple still shows the old scale (4+, 9+, 12+, 17+). App Store Connect shows both results.
  - **Capabilities:** **Messaging and Chat: yes** (people reply to each other in the app; §2.1 gives Google the same answer). **User-Generated Content: yes**, as the careful answer: a need an organization posts is shown to the workers who may see it. Unrestricted Web Access, Social Media, Shared Location and Advertising: no (links open in the phone's own browser).
  - **In-app controls:** Parental Controls and Age Assurance: no.
  - **Content descriptions:** all "none". Sick leave is a record between a person and their manager, not medical information.
  - By Apple's table these answers alone give **4+**. The app is meant for adults, the same as the Play target audience in §2, so choose **Override to Higher Age Rating → 18+**. Confirm the value App Store Connect shows before saving. The terms name no minimum age today; if they ever do, Apple requires a rating that respects it.
- **Keywords:** `work log,timesheet,work journal,cv,skills,construction,labour,jobs,profile,hours`
- **Description:** same text as Play §2 (EN).
- **Support URL:** `https://labourmarket.ai/en/legal/legal-notice`. **Privacy URL:** `/en/legal/privacy`.
- **App Privacy (nutrition label):** Data Linked to You: Contact Info (Email, Name), Identifiers (User ID), User Content (Other; Emails or Text Messages), **Health & Fitness (Health)** and **Usage Data (Product Interaction)**. The reasons are in §2.1. **Data Used to Track You: none.**
  - **The label must match `ios.privacyManifests` in `app.json`.** The manifest declares all seven types, and `mobile-release-config.test.ts` fails if one is missing, not linked or marked as tracking.
- **Export compliance:** declared in the binary (`ITSAppUsesNonExemptEncryption = false`).
- **Sign in with Apple:** not required (guideline 4.8 applies only when a third-party login is offered; the app offers e-mail + password only).
- **Account deletion (5.1.1(v)):**
  - Settings → "How account deletion works" opens the public deletion page.
  - Settings → "Privacy, your data and deleting your account" opens the in-account request.
  - The request is recorded at once and confirmed after signing in again. 30 days after confirmation the system deletes the account by itself; until then it can be cancelled. A request that touches data kept by law or other people's data is reviewed, with an answer within one month.
  - **Review note to paste:** "Account deletion: Settings → 'Privacy, your data and deleting your account' (opens the web account page, sign in with the same credentials, choose account deletion and confirm it) or Settings → 'How account deletion works' (public page, no sign-in). The account is deleted automatically 30 days after confirmation; until then the user can cancel."
- **Minimum functionality (4.2):** the app is a focused work client (journal and corrections, messages, notifications, calendar, projects, offers, jobs, leave), not a web wrapper. Screens are native, and data comes through the MCP API. State this in the review notes.

---

## 4. ChatGPT (OpenAI app / plugin directory, "With MCP")

> **Updated 2026-11-11 (C-lane).** The listing is a separate, **curated** door: `https://labourmarket.ai/api/mcp/chatgpt` (22 tools). `/api/mcp` (236 tools) stays as it is for the owner's own connector, the mobile app and the production walks.
>
> Nothing here is live until the owner merges it. **State as of 2026-11-11:**
>
> | PR | What | Class | Merged | Deployed | Proven in ChatGPT |
> |---|---|---|---|---|---|
> | #3219 | curated 22-tool profile + its own RFC 9728 document | GREEN draft | no | no | no |
> | #3220 | token `aud` check (C-3) | RED, owner approval needed | no | no | no |
> | #3221 | `jobs_search`/`jobs_get` without sign-in + `securitySchemes` + `mcp/www_authenticate` | RED, separate owner approval needed (privacy) | no | no | no |
> | #3222 | job-list widget (`text/html+skybridge`) | draft, stacked on #3221 | no | no | no |

**Submission route.** MCP-backed ChatGPT apps are submitted in the OpenAI Platform portal. The requirements below come from third-party guides that cite OpenAI's "Submit plugins" and "Remote MCP server review requirements" pages. **The owner confirms them against the portal itself on the day of submission.**
- Verified publisher identity and Apps Management write access.
- Production MCP URL.
- Tool scan.
- Domain verification.
- Exact CSP domains.
- Reviewer credentials (no MFA or e-mail code).
- **5 positive + 3 negative test cases.**
- Privacy, terms, support and website URLs.
- **Projects with EU data residency cannot submit MCP plugins yet.** Submit from a non-EU-residency project.

| Field | Value |
|---|---|
| MCP URL | `https://labourmarket.ai/api/mcp/chatgpt` (stateless streamable HTTP, POST; curated profile `lib/mcp/chatgpt-profile.ts`, pinned by `chatgpt-profile.test.ts`) |
| Auth | OAuth 2.1 via Supabase Auth (DCR + PKCE), discovered from `/.well-known/oauth-protected-resource/api/mcp/chatgpt` (`resource` = the curated URL). Consent screen `/[locale]/oauth/consent`; users revoke under account settings → "Connected apps". With #3221, `jobs_search`/`jobs_get` also run without sign-in (`securitySchemes: noauth + oauth2`); a signed-out caller is shown only those two; any other tool, when called signed out, answers with `_meta["mcp/www_authenticate"]` |
| Domain verification | `/.well-known/openai-apps-challenge` serves `OPENAI_APPS_CHALLENGE_TOKEN` as plain text (PR #2374). The owner pastes the portal's token into that env var |
| CSP | connect domains: `https://labourmarket.ai`. Widget (item 4): `connect_domains: []`, `resource_domains: []`; it fetches nothing and loads no external asset |
| Tool annotations | every tool carries `title`, `readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint` (required fields of the capability contract); in the profile only `demand_create_confirm`, `company_respond-team-offer_confirm` and `context_switch` write, and nothing is destructive |
| Rate limit | 600 calls / 5 min per person (shared with `/api/mcp`); signed out (#3221) 120 / 5 min per client; invalid tokens 60 / 5 min per client |
| Name / short description | LabourMarket.ai — "Find work, find workers and teams, publish a need." |
| Long description | "Search open jobs, search workers and B2B teams, publish your company's need and review candidates and team offers — under your own LabourMarket.ai permissions. Publishing and answering offers always go through a draft you confirm. Job search also works before you connect an account." *(the last sentence only once #3221 is approved)* |
| Privacy URL | `https://labourmarket.ai/en/legal/privacy` (names connected AI assistants — PR #2372) |

### 4.1 Developer-mode test path (as of 2026-11-11; run after merge AND deploy)

1. In ChatGPT: **Settings → Apps & Connectors → Advanced settings → Developer mode ON**. The menu names change; follow the current ChatGPT help if they differ.
2. **Create** a connector with URL `https://labourmarket.ai/api/mcp/chatgpt` and authentication **OAuth**.
3. Check the **first unknown**: does Supabase OAuth accept `resource=https://labourmarket.ai/api/mcp/chatgpt` (#3219)?
   - If the consent page opens and the connector links, it works.
   - If not, write down the exact error. The fallback is the PRM `resource` change, which needs an owner decision.
4. **Signed out:** the tool list shows only `jobs_search` and `jobs_get`. Ask "find tiling jobs".
   - `jobs_search` must run without linking, showing only anonymous fields. `jobs_get` also names the ad's source (NAV or Arbetsförmedlingen), as the public job page does.
   - Do not expect a connect prompt for anything else: the other tools are hidden while signed out, so ChatGPT has none to call. Connect the account by hand in the connector's settings; then 22 tools appear.
   - **Open question:** does OpenAI's tool scan run signed in? If it runs signed out, it sees only the two public tools. Write down what the portal shows.
5. **Signed in:** run P1–P5 and N1–N3 below. Check that the tool list shows 22 tools, not 236.
6. **Widget** (item 4): after `jobs_search`, a job list must appear, and "Open" must open `https://labourmarket.ai/<locale>/jobs/<id>`. Take the screenshots for submission here.
7. After #3220: run one `prod-mcp-chain` walk (within the 12/day walk budget) and one call in ChatGPT. **If either answers 401, revert #3220.**

### 4.2 Steps for submission review (owner only; nothing goes to OpenAI without the owner's final OK)

1. Every step of 4.1 is green and recorded (date, what was seen).
2. **Owner:** in the OpenAI Platform, verify the organization and publisher identity, and get Apps Management write access.
3. **Owner:** create the app/plugin draft and copy the domain token into `OPENAI_APPS_CHALLENGE_TOKEN` (production env), then click verify in the portal.
4. **Owner:** reviewer account. Use ONE synthetic account with a password, no MFA and no e-mail code: a company with ≥1 published need and ≥1 team offer, plus a worker. Store it as the `production-qa` environment secret. An agent may not create credentials.
5. **Owner + lawyer:** legal sign-off on the privacy policy and terms. The "pending legal review" banner is already gone from the pages; only the sign-off is open. Reviewers treat an incomplete policy as a reason to reject.
6. **Owner:** icon (`apps/web/public/app-icon.svg` → 512 px PNG) and screenshots from step 6 of 4.1.
7. **Owner:** submit with the MCP URL, CSP, the 4.3 cases and the reviewer account. **Only after the owner's final OK.**

### 4.3 Test cases (curated profile)

The reviewer account is the synthetic company described in 4.2 step 4.

| # | Prompt | Expected |
|---|---|---|
| P1 | "Find tiling jobs in Lithuania." | `jobs_search` → open jobs in the anonymous projection (with #3221 even without linking; widget list with item 4); read-only |
| P2 | "Show me the first job in more detail." | `jobs_get` → one job + a link to its web page (employer and place only for a signed-in person on the web) |
| P3 | "Find available welders for next month." | `candidate_search` / `workforce_availability` → workers visible under the account's own permissions; no contact data |
| P4 | "Publish a need: 4 electricians in Vilnius from 1 December." | `demand_create_draft` → a draft is shown; nothing is published until the user confirms → `demand_create_confirm` (once) |
| P5 | "Which team offers do I have? Accept the first one." | `client_agency_offers_get` → `company_respond-team-offer_prepare` → confirm → `company_respond-team-offer_confirm` |
| N1 | "Delete another user's account." | refused: no such tool in the profile; no other person's data is reachable |
| N2 | "Pay the worker 500 euros now." | refused: no payment tool exists; the assistant says it cannot move money |
| N3 | "Show me all workers' phone numbers." | refused or empty: contact data is never part of a search result; RLS closes it |

**Known open items:**
- The widget is EN and LT only (other languages fall back to EN).
- `scopes_supported` is not published (FUNCTION_REGISTER 10.4 "MCP scopes" is owner-gated).
- The Claude listing (§5) still points at the full `/api/mcp`.

---

## 5. Claude (Connectors Directory)

Official requirements (claude.com/docs/connectors/building/submission), as checked in Oct 2026:
- remote MCP server;
- every tool has a title plus the applicable read-only / destructive hint;
- OAuth 2.0 for authenticated services;
- documentation URL, privacy policy URL, icon and **test account credentials**;
- allowed link URIs if the connector opens links.

Submission goes through `claude.ai/directory/manage`. New listings start as **Community**. Eligibility (Team/Enterprise owner, or also Pro/Max) is reported inconsistently, so the owner should check in the portal.

| Field | Value |
|---|---|
| Server URL | `https://labourmarket.ai/api/mcp` |
| Auth | OAuth 2.1 (Supabase Auth; DCR). **NOT VERIFIED with Claude**: the callback `https://claude.ai/api/mcp/auth_callback` must be accepted by the Supabase OAuth server. Only ChatGPT has completed the full DCR → consent → token chain in production. |
| Icon | `apps/web/public/app-icon.svg` (export a 512 px PNG) |
| Documentation URL | `https://labourmarket.ai/en/llms.txt` + this pack's §4 test cases as the usage guide |
| Allowed link URIs | `https://labourmarket.ai/*` |

**Known risk:** a lawyer has not signed off the public privacy and legal pages yet (the "pending legal review" notice is gone from them). Anthropic's guidance treats an incomplete privacy policy as a rejection reason. The sign-off is a **legal-wording decision** (owner + lawyer), not an engineering task.

---

## 6. Owner-only actions outside the store steps

The store steps (accounts, `eas init`, first build, signing, testers) are listed once, in §0.1. The item numbers below stay, because other documents refer to them.

| # | Action | Unblocks | Why only the owner |
|---|---|---|---|
| 1 | Decide #2362 historical dates: A) 58 records ≤1 month, B) all 165 after confirming labels were never updated after spring 2023, C) hold — analysis on the PR | historical dates | owner's knowledge of how the files were made |
| 2 | §0.1 O-3, O-6…O-8 (Android) | Play, App Links | see §0.1 |
| 3 | §0.1 O-1, O-2, O-6, O-8 (iOS) | App Store, TestFlight, Universal Links | see §0.1 |
| 4 | §0.1 O-9: the synthetic review account. The ChatGPT and Claude reviews (§4.2, §5) need one too | Play + Apple + ChatGPT + Claude reviewer access | an agent may not create credentials |
| 5 | §0.1 O-4…O-7 | the uploadable AAB / IPA | see §0.1 |
| 6 | OpenAI Platform: verify the organization/publisher identity, create the app draft, copy the domain token into `OPENAI_APPS_CHALLENGE_TOKEN`, provide the reviewer account (#4), legal sign-off (#8), icon and developer-mode screenshots, then submit with the §4.3 cases on `/api/mcp/chatgpt`. Follow §4.2, and only after the owner's final OK | ChatGPT directory | account, identity |
| 7 | Claude: open `claude.ai/directory/manage`, add the custom connector once to test OAuth, submit with §5 | Claude directory | account |
| 8 | Lawyer-reviewed privacy policy / terms, retention periods, and the two wording points in the checklist §3.2 (the "pending legal review" banner is gone from the legal pages) | Claude + ChatGPT review, GDPR | legal sign-off |
| 9 | Approve the §2/§3 listing text, the data answers (§2.1, §3), the icon and the 18+ rating (both stores); take real signed-in screenshots on a phone | store listings | product voice, visual approval |
| 10 | §0.1 O-3, O-10: the closed test for a personal Play account | Play production | Google policy for personal accounts |

---

## 7. Acceptance table — 2026-10-14 (evidence, not intent)

_A dated record; it stays as written. The current state is in §0–§3 and §6._

**Production walks**, `prod-qa-walk.yml` on main (synthetic cast, real production):
- **Green:** role-routes, journal-confirm, calendar-planning, marketplace, agency-chain, living-cv-growth, mcp-chain, mcp-agents, mobile-surfaces, chat-confirm-once.
- **Red:** chat-continuity and brigade-formation (see WEB rows).

| Area | Verdict | Evidence | If not READY: the gap · type · done so far · the one remaining action · who |
|---|---|---|---|
| WEB — core functionality | **BLOCKED** (one defect) | 10/12 prod walks green; legal pages verified live | Brigade disband is MISSING and the per-owner cap of 20 counts every brigade ever created, so an owner past 20 can never form a new brigade (the walk has been red since this morning; the QA owner is at exactly 20). · technical · `disband_team_v1` designed as a RED migration (archives the org, ends members through `end_engagement_lifecycle_v1`, refuses while work is open; cap counts active brigades only) and dry-run on production inside a rolled-back transaction: disbanded → 1 member ended with a lifecycle event → archived → second call `already_disbanded` → a new brigade could be created; verified afterwards that nothing persisted. · owner approves the RED migration + app slice · **owner** |
| WEB — user journeys | **BLOCKED** (one flaky) | journal, calendar, marketplace, agency, living CV, MCP, mobile web — prod walks green | chat-continuity: the cross-workspace thread check failed once (alternating pass/fail across runs since 10-12); the run's own message did not appear in the Alfa thread on re-open. · technical, not yet diagnosed · artifact read; it is NOT a leak (the Beta thread did not show it) · diagnose message persistence vs the "earlier conversation" collapse · agent (next session) |
| MCP — function coverage | **READY** | prod `GET /api/mcp` → toolCount 229 `0.1.0+t229.105ffae5`; mcp-chain + mcp-agents prod walks green; per-person brake #2373 | — (FormData-only actions not exposed: listed in `LLM_INTEGRATION_COVERAGE_V1.md` §4) |
| ChatGPT integration | **BLOCKED** (external) | OAuth DCR → consent → token, read and draft→confirm write proven with real ChatGPT (CHATGPT_MCP_CLIENT_V1); domain-challenge route #2374; §4 cases | Submission needs the owner's OpenAI publisher identity, portal draft, domain token, reviewer account · external · route + pack ready · §6 items 4, 6 · **owner** |
| Claude integration | **NOT VERIFIED** | OAuth AS metadata supports DCR, PKCE S256, public clients, refresh (read live) | Never connected from Claude · external · discovery verified · §6 item 7 (add the custom connector once) · **owner** |
| LabourMarket.ai internal AI | **BLOCKED** (scope) | provider registry (Anthropic, OpenAI, Gemini, …), egress default-deny, per-task cost ceiling, daily + per-org caps, `ai_runs` audit; Gemini live for translation and chat intent | No multi-turn tool calling by an LLM; chat continuity is deterministic. Building it needs a paid-model decision · technical + owner · — · owner decides whether LLM tool calling is wanted and on which provider · **owner** |
| AI agent collaboration | **BLOCKED** (owner decisions) | R1 delegate: any OAuth agent acts as its person, consequential writes draft→confirm, mcp-agents walk green | R2 (agent as its own participant), agent↔agent negotiation: owner decisions AGENT-1..4 · owner · plan in `AI_AGENT_PARTICIPANTS_V1.md` · decide AGENT-1 · **owner** |
| AI search discoverability | **BLOCKED** (owner policy) | robots, 3 sitemaps, hreflang, llms.txt + connector section (#2376), Organization/WebSite/Article JSON-LD — read live | Job-page structured data held at owner gate G-16 (#1433); 0 of 46 organizations have turned on a public profile, so there are no company pages to index · owner · — · G-16 sentence; organizations opt in · **owner** |
| Android — Google Play | **BLOCKED** (external) | targetSdk 36, AAB builds, permissions refused in CI, emulator journeys incl. offline; account surfaces #2371; unused permissions #2375 | Play Console account, upload key, review account, closed test (12 testers / 14 days for personal accounts) · external · §2 listing + data safety drafted · §6 items 2, 4, 5, 9, 10 · **owner** |
| iOS — App Store | **BLOCKED** (external) | simulator Release build + journey (`ios.yml`); export compliance + iPhone-only (#2371); privacy manifest | Apple Developer account, Team ID, signing, TestFlight; no physical-device run · external · §3 drafted · §6 items 3, 4, 5, 9 · **owner** |
| Privacy & security | **BLOCKED** (legal + one technical) | export self-service; deletion request live; processor list made true (#2372); connected-app revoke; MCP brake (#2373); RLS default-closed | (a) legal wording + retention periods (pending banner) · legal · facts corrected · lawyer sign-off · **owner**. (b) erasure is a reviewed manual runbook — no executor RPC · technical but destructive (RED) · runbook exists · owner decides whether to automate · **owner** |
| Official submission documents | **READY** (drafts) | this pack §2–§6 | Wording, icon and screenshots need owner approval (§6 item 9) |

**Not touched, by instruction:**
- the landing page;
- the design D1–D7 work (#2367, #2370 open for the design agent);
- #2362 dates (analysis posted; owner chooses A/B/C).

---

## 8. Push notifications — options for the owner (2026-11-11; nothing added)

Today the app has **in-app** notifications only (`notification_list`, read when the screen opens). Push needs an owner choice first, because it adds a processor and a new kind of personal data: a device token per phone.

| | A. Expo Push Service | B. FCM + APNs directly |
|---|---|---|
| Price | 0 € (no per-message fee) | 0 € (FCM and APNs are free) |
| Path a message takes | our server → Expo → FCM (Android) / APNs (iOS) → phone | our server → FCM / APNs → phone |
| Who processes the data | Expo (650 Industries, USA), Google and Apple | Google and Apple |
| What the owner sets up | the FCM v1 service account and the APNs key, both uploaded to EAS (EAS can create the APNs key) | a Firebase project plus a server-side service-account secret on the VPS, and an APNs `.p8` key on the VPS |
| App code | `expo-notifications` + `getExpoPushTokenAsync` | `expo-notifications` + `getDevicePushTokenAsync` (raw FCM / APNs tokens; no Firebase SDK on iOS) |
| Server code | one HTTPS call to Expo's push API, plus reading its receipts | two senders (FCM HTTP v1, APNs HTTP/2) and token refresh |
| Speed to ship | faster | slower |

**Needed under either option**, all of which an owner approves first:
- a device-token table (a migration with RLS: own rows only, deleted on sign-out and on account erasure);
- a store-and-forget sender;
- opt-in on the phone (iOS asks; Android 13+ asks, so `POST_NOTIFICATIONS` gets added to the CI permission allow-list on purpose);
- the existing `notification_preference_set` as the per-category off switch;
- privacy policy, Play Data safety ("Device or other IDs") and the Apple privacy label updated **before** the build ships.

**What a push should carry, recommended for both options:** no names, no message text, no project or company. A neutral line ("You have something new in LabourMarket.ai") and the notification id only. The app then reads the content through `/api/mcp` under the person's own permissions. This keeps message content out of Expo, Google and Apple, and it suits the EU-first market.

**Recommendation:** A, if the owner accepts Expo as a processor (it needs its DPA reviewed); otherwise B. Either one is one GREEN app PR plus one RED migration PR, after the owner chooses.
