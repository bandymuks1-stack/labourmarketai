# Owner store checklist — 2026-11-16

Owner order 2026-11-16, register 8.13 / 8.14 / 8.15 / 8.17 / 8.18: full Android and iOS apps on the shared client in `apps/mobile`. The agent prepares everything that needs no account. This page is the short overview: what waits for the owner, and what the store answers must say screen by screen. Checked against `main` @`f7de7f677` on 2026-12-23.

It does not repeat the existing packs; it points into them:
- [`../launch/RELEASE_SUBMISSION_PACK_2026-10-14.md`](../launch/RELEASE_SUBMISSION_PACK_2026-10-14.md) ("the pack"): build route, owner steps O-1…O-10, listing drafts, Data safety answers, review notes;
- [`SIGNING_AND_SUBMISSION_RUNBOOK_2026-10-15.md`](SIGNING_AND_SUBMISSION_RUNBOOK_2026-10-15.md): every Android / iOS step marked DONE, OWNER or EXTERNAL.

Nothing on this page is done until the owner says so. No store has accepted anything.

---

## 1. What the owner must create (accounts, keys, values)

The steps, their order, cost and the places the values go to are in one list: **the pack §0.1, O-1…O-10**. This is only their state, as far as the repository shows it.

| Step | State on 2026-12-23 |
|---|---|
| O-1, O-2 Apple Developer Program, App Store Connect record and API key | open |
| O-3 Google Play Console account | open |
| O-4 Expo account, `eas init` | open: `app.json` has no `extra.eas.projectId`. The `store-release` environment with `EXPO_TOKEN` is set up (§4) |
| O-5 public variables in EAS | open |
| O-6 permission for the first signed build, and signing | open |
| O-7 first Play upload | after O-3 and O-6 |
| O-8 App links values on the production web deploy | after O-1 and O-6; the paths are in `apps/web/lib/mobile/app-association.ts` |
| O-9 review account | open |
| O-10 testers | the Android internal APK is ready to install today, without a store account (the pack §0); the store tracks come after O-6 |

## 2. What the owner must approve (wording, art, legal)

| # | What | Draft |
|---|---|---|
| A | Icon and splash source art (≥1024 px), or approval to generate them from `apps/web/public/app-icon.svg` | [`mobile-store-assets-owner-pack-v1.md`](mobile-store-assets-owner-pack-v1.md) §1–2 |
| B | Listing text (title, short and full description), category, 18+ rating in both stores | the pack §2 (Play), §3 (App Store) |
| C | Data safety (Play) and App Privacy (Apple) answers. **Two are new since the last draft: Health info and App interactions** | the pack §2.1 and §3, by screen in §3 below |
| D | Real signed-in screenshots on a phone, real states only | owner pack §3–4 |
| E | Lawyer-reviewed privacy policy / terms and retention periods | the pack §6 item 8 |
| F | Whether account deletion must start **inside** the app (Apple 5.1.1(v)) — it needs a new privacy capability; held as an owner decision | the pack §0.3 |

## 3. Store answers by screen — DRAFT for the owner (updated 2026-12-23)

**These screens are on `main`.** The list shows why the Play **Data safety** form and the Apple **App Privacy** label say what the pack §2.1 and §3 say. The owner approves them (item C above). Nothing here is submitted.

### 3.1 Screen by screen

| Screen | What a person does (capability) | Data type touched | New for the store answers? |
|---|---|---|---|
| Create account / Sign in | E-mail and password | Email address, User ID | no |
| Log work, Correct an entry | Date, site, notes (`journal.create_draft`, `journal.correct_draft` and their confirm) | Other user-generated content | no |
| Messages | Read conversations and reply (`conversation.list`, `conversation.get`, `message.send_*`) | Other in-app messages | no |
| Opportunities | Express interest with an optional note (`interest.express_*`) | Other in-app messages (the note) | no: same type |
| **Leave & absence** | Ask for time off with a type and an optional note, cancel it; a manager approves or rejects (`absence.request_*`, `absence.cancel_*`, `absence.review_*`) | Other user-generated content; **Health info when the type is "Sick leave"** (stored as `sickness`) | **yes: Health info** |
| My calendar | Read the platform's own agenda (`calendar.agenda.get`) | none: the phone's calendar is not read | no |
| Jobs, My projects, Notifications, Who is free | Read; mark a notification as read (`jobs.search`, `worker.projects.list`, `notification.*`, `workforce.availability`) | none new | no |
| Profile → Work history, Education, Languages | Add their own past jobs, schooling and languages (`worker.add-work-history`, `worker.add-education`, `worker.add-language`) | Other user-generated content (their own statements) | no: already declared; shown as the person's own statement, never as confirmed |
| Find candidates (organization workspace) | See the organization's needs and the **anonymized** ranked candidates for one need (`demand.list`, `candidate.search`) | no new personal data: candidates carry no name and no contact. The search itself writes a usage event (last row) | no |
| Shortlist / Not a fit | Put a candidate on the organization's shortlist, or take them off with a short reason (`shortlist.add_*`, `shortlist.remove_*`) | Other user-generated content (the reason, kept as the organization's history) | no: same type |
| Propose a booking | Send dates and an optional note to a candidate who may be contacted (`company.propose-booking.*`) | Other in-app messages (the note, delivered only to that person's Offers) | no: *Messages → Other in-app messages* is already declared (#2928) |
| Close / reopen a need | Change a need's state (`demand.close_*`, `demand.reopen_*`) | none new | no |
| Agency offers | Accept / decline an agency's candidate; agree in principle to or decline a brigade / company (`company.respond-offer.*`, `company.respond-team-offer.*`) | none new: the agency's note is shown, nothing new is collected | no |
| Staffing agencies | Accept or decline an agency's connection; share a need with it (`company.accept-connection.*`, `company.decline-connection.*`, `company.share-request.*`) | none new | no |
| Proposals you sent | Move or withdraw a proposed start, with an optional reason (`booking.reschedule_*`, `booking.withdraw_*`) | Other in-app messages (the reason) | no: same type |
| Work review | A manager confirms or returns people's recorded work, with an optional note (`journal.review_*`) | Other user-generated content (the note) | no: same type |
| Programmes & cohorts (training providers) | Create a programme or cohort; assign an accepted learner (`company.create-programme.*`, `company.create-cohort.*`, `company.assign-learner.*`) | Other user-generated content (programme and cohort names) | no |
| Invite a worker | Enter a worker's address and an optional note; the app sends no e-mail (`company.invite-worker.*`) | **Email address of ANOTHER person** | **wording only**, see §3.2 |
| Agency → invite a client | Enter the client's address (`agency.invite-client.*`) | **Email address of ANOTHER person** | **wording only**, see §3.2 |
| Invite a learner | Send an invitation e-mail to a learner (`company.invite-learner.*`) | **Email address and an optional name of ANOTHER person**, entered by the institution | **wording only**, see §3.2 |
| Today | Organization stations shown only in an organization workspace (`context.list`) | none | no |
| Post a need (#3485) | The work's country is now a required field (`demand.create_*`) | Other user-generated content (the organization's need) | no: a typed country of the work is not device location; no location permission is asked |
| Agency (#3497) | An agency proposes one of **its own** people for a need a client shared, with an optional note (`agency.clients.get`, `agency.propose-candidate.*`) | Other user-generated content (the proposal); Other in-app messages (the note, shown to that client) | no: same types |
| Offers | The worker accepts or declines a start a company proposed, or accepts an invitation (`booking.list`, `invitations.list`, `worker.respond-booking.*`, `worker.respond-invitation.*`) | none new: the answer is the person's own record | no |
| Some actions above, including a candidate search | The server also writes a usage event with the account id (`pilot_events`, own server only) | **App interactions** | **yes: App interactions** |

### 3.2 Resulting answers (two new types, two wording points)

- **Play Data safety:** the pack §2.1 is the list to copy. Compared with the earlier draft it has two new rows: **Health info** and **App interactions**.
- **Apple App Privacy:** the pack §3. `ios.privacyManifests` in `app.json` declares Email, Name, User ID, Other user content, Emails or text messages, Health and Product Interaction, all linked to the person and none used for tracking. The label repeats these seven.
- **Owner text to approve in the privacy policy** (lawyer-reviewed, item E, so the agent does not write it):
  1. An organization can enter the address of a worker, a client or a learner to invite them, and what that address is used for.
  2. Leave and absence requests, the type "Sick leave" included, are not named in the list of data today. The same page says usage is measured "only with your consent", while the server-side usage events above are written without asking for it. Either the text or the behaviour has to change.

### 3.3 Icon and splash

Already generated from `apps/web/public/app-icon.svg` (the LM mark) by `apps/mobile/scripts/generate-app-assets.mjs` (#2368), wired in `app.json` (`icon`, `android.adaptiveIcon` with monochrome, `expo-splash-screen`). The SVG has not changed since then (2026-09-09), so re-running the script produces the same files. **Only the owner's approval of the art is open (item A).**

### 3.4 Screenshots

Store screenshots must show real screens (owner pack §3: no staged or fake states). They come from the owner's signed-in device (item D). The CI jobs that walk signed-in screens upload none, and that stays so.

### 3.5 Versions and permissions (checked 2026-12-23)

- **Build numbers:** `eas.json` sets `appVersionSource: "remote"` and `autoIncrement` for `production`, so EAS owns the iOS build number and the Android version code. The `buildNumber: "1"` / `versionCode: 1` in `app.json` are only the starting point the release guard pins.
- **Marketing version:** `app.json` `version` is **`0.1.0`**. Both stores accept it. **Owner decision:** keep `0.1.0` for the first internal / TestFlight builds, or set **`1.0.0`** for the first public release. The agent changes it only on the owner's word.
- **Permissions:** the app asks for **no runtime permission**: no camera, photos, location, contacts, calendar, microphone or notifications dependency, so no iOS usage-description text is needed. Android blocks the legacy storage, overlay and biometric permissions (`android.blockedPermissions`, pinned by `mobile-release-config.test.ts`); the built APK asks for INTERNET and VIBRATE only.
- **Privacy manifest:** `ios.privacyManifests` declares the seven collected types (§3.2, pinned by the guard) and the four required-reason APIs; `NSPrivacyTracking` is `false` (no analytics or advertising dependency, also pinned by the guard).

## 4. What the agent does after each owner step

- **After O-4 (`eas init`):** commit `extra.eas.projectId`, pin it in `mobile-release-config.test.ts`, and set the `eas.json` `submit.production` profile to internal track only, with no secret in the repository.
- **After O-8:** prove App Links / Universal Links in CI (`adb shell pm verify-app-links`, an AASA fetch).
- **`eas-release.yml` is on `main`** (#3217), and the owner has configured `store-release` (owner as required reviewer, `main` only, `EXPO_TOKEN` as its secret). It is build-only and has not run yet. What it does and never does: the pack §0.2.
- **Signed-in journeys** (`ios-signed-in.yml`, `android.yml` `signed-in`) run on their own synthetic account and need no owner step.
