import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Landing freeze (owner directive, non-landing launch repair v1).
 *
 * Until the landing page gets its real-data replacement plan, the landing
 * page, every component it renders, its placeholder feed and its i18n
 * namespaces are FROZEN: no PR outside that dedicated plan may change what
 * the landing renders — directly or indirectly through shared components or
 * message keys.
 *
 * This module is the single source of truth for what "the landing" means.
 * The committed baseline (landing-freeze-baseline.json) holds SHA-256 hashes
 * of every frozen artefact; `landing-freeze.test.ts` recomputes them on every
 * test run and fails on any drift. Regenerating the baseline
 * (scripts/generate-landing-freeze-baseline.ts) is an owner-gated act: do it
 * only inside the explicit landing real-data replacement work.
 *
 * BASELINE REGENERATIONS ON RECORD
 * --------------------------------
 * No explaining or repeated lines on vacancy cards (owner rule 2026-12-20,
 * verbatim: "Jokių papildomų paaiškinimų, instrukcijų ar aiškinamųjų tekstų
 * negrąžinti ir nekurti. Dizainas, pavadinimai, mygtukai, navigacija ir veiksmų
 * logika turi būti savaime suprantami bet kuriam žmogui. Jeigu naudotojui
 * reikia paaiškinimo, kaip naudotis funkcija, taisykite pačią funkciją, jos
 * dizainą, pavadinimą arba veikimo logiką, o ne pridėkite daugiau teksto.
 * Pašalinkite pasikartojančius ir nereikalingus užrašus. Nekelkite jų virš
 * skelbimų sąrašo. Šis principas galioja VISAI LabourMarket.ai platformai,
 * visoms auditorijoms, kalboms ir įrenginiams. Atitinkamai pataisykite #4142 ir
 * tęskite darbus. Ankstesnis nurodymas grąžinti žingsnių paaiškinimus
 * atšaukiamas."): the card no longer takes a "this ad is written in X" line,
 * so the band stops passing one, and an ad in another language than the
 * visitor's paints no occupation line under its localized heading and
 * nothing that names its language (no chip: on an all-Norwegian board it
 * repeated on every card), so the sample selector's look-alike fingerprint
 * takes the visitor's language and reads it through the card's own predicate.
 * Moved: landing-open-jobs-band.tsx and live-market-landing.ts. No namespace.
 * Pinned by `landing-open-jobs-band.test.ts` and `live-market-landing.test.ts`.
 *
 * The landing's advert cards keep a visible edge in the dark theme (owner
 * decisions 2026-11-24, #3814): the band styles the card's border and chips
 * from outside, because the card itself is a held acquisition route. Moved:
 * landing-open-jobs-band.tsx. No landing namespace key.
 *
 * The partner door is a real request form (owner P0 2026-11-15, production
 * audit F3: "Become a partner" opened /about, which holds no partner form or
 * contact): `PARTNER_DOOR` and the partners goal open `/#request=partner`, a
 * fourth request door, and `landing.requestDoors` gains its title, line and one
 * field label. Moved: public-doors.ts, starting-contexts-band.tsx (its `/about`
 * cast and comment) and the `lt`, `en`, `ru` landing namespaces.
 *
 * No internal process notes in the UI (owner order P0 2026-11-15): the
 * "In preparation" roadmap badge `landing.conv.comingLabel` now states the plain
 * user-facing fact ("Not available yet"). Moved: the `lt`, `en`, `ru` landing
 * namespace hashes. No source file.
 *
 * The first screen is the choice (owner instruction 2026-11-12: "Sumažink pagrindinio
 * puslapio sudėtingumą. Pašalink nereikalingus tekstus, abstrakčius šūkius ir
 * pasikartojančius blokus. Pirmame ekrane turi būti aiškus pasirinkimas, ką žmogus nori
 * atlikti."): the goal navigator is first and carries the page's h1 (the question);
 * the owner's headline is the one supporting line under it; the brand eyebrow, the
 * second paragraph, the hero's "Start now" pair, the link down to the request doors
 * and the three abstract cards left the first screen. EXACTLY ONE hash moved:
 * focus-landing.tsx. No copy changed and no namespace moved (the labels are `siteNav`).
 *
 * No reply-time promise (owner decision 2026-11-10): the request doors no longer
 * promise contact "within 24 hours" — the request is received and the team gets
 * in touch after reviewing it. `requestDoors.promise` and `receivedBody` only.
 * Moved: the `lt`, `en`, `ru` landing namespaces. No source file.
 *
 * Hero layout repair (owner order 2026-11-10, design completion): with the story
 * column withdrawn the desktop first screen was half empty and the `order-1`
 * wrapper put the entry above the h1 on phones. Source order is now promise →
 * entry → doors, the entry beside the promise from `xl`. EXACTLY ONE hash moved:
 * focus-landing.tsx. No copy, no namespace.
 *
 * No fictional people (owner order 2026-11-09): the living worker hero — sample
 * personas with names, professions and careers under a "Sample" label — is
 * withdrawn from the landing; the entry hero is the first screen. EXACTLY ONE
 * hash moved: focus-landing.tsx. No namespace, no other frozen file.
 *
 * Request door wording (owner order 2026-11-07): the promise and the B2B door's title
 * only. Moved: the `lt`, `en`, `ru` landing namespaces.
 *
 * Three commercial request doors (owner P0 2026-11-07): `LandingRequestDoors` under the
 * hero and the new `landing.requestDoors` copy. Moved: focus-landing.tsx and the frozen
 * `lt`, `en`, `ru` landing namespaces. No other frozen artefact.
 *
 * Owner-approved hero text (owner decision 2026-11-05): `landing.hero.headline`
 * and `.sub` in the six active locales. Lithuanian is the owner's own words; the
 * other five are machine-drafted, with no native review yet. EXACTLY THREE namespace
 * hashes moved (lt, en, ru; nl, de and pl are outside the frozen set) and no file: the
 * page, its layout and every test rule are untouched.
 *
 * W14 Slice 1 (owner directive 2026-08-02) — "Remove fabricated AI
 * confidence". The hero rendered "Confidence 86%" from a literal in
 * `landing-scenario.ts` (W14 audit P0-1). Removing it necessarily changed a
 * frozen file (`hero-live-demo.tsx`) and the frozen `landing` namespace in
 * lt/en/ru, so the baseline was regenerated as part of that directive. The
 * regeneration touched exactly four hashes — the hero file and the three
 * `*.landing` namespaces — and nothing else in the frozen set moved. The
 * replacement is guarded permanently by `public-no-fabricated-confidence.test.ts`,
 * so the freeze is not the only thing standing between the landing and that
 * number coming back.
 *
 * MarketPulse liveness honesty (owner directive 2026-08-09, beta train §8) —
 * the landing MarketPulse section and its four panels rendered a pulsing
 * `live-dot` over GOVERNED PLACEHOLDER data — visually claiming live market
 * intelligence the platform is not computing (the verified P2 of the
 * 2026-08-09 fake-metrics classification). The five dots were removed; copy
 * and the placeholder registry were NOT touched (the frozen `marketPulse`
 * namespaces already said "overview", not "live", so no namespace hash
 * moved). The regeneration touched exactly five file hashes —
 * market-pulse.tsx, regional-heatmap.tsx, skills-demand-list.tsx,
 * supply-demand-chart.tsx, recent-matches-feed.tsx — and the removal is
 * guarded permanently by `public-market-pulse-liveness.test.ts`, so the
 * freeze is not the only thing standing between the landing and the
 * fake-liveness coming back.
 *
 * Final-CTA nested-interactive fix (owner directive 2026-08-11, PUBLIC BETA
 * TRAIN V5_1 §2) — the landing's four final CTAs were
 * `<Link><Button>label</Button></Link>`. The <button> carried every style
 * including the focus ring, while the <a> that actually navigates was an
 * unstyled `w-full` box; measured on the sibling /create-cv CTA at 320-1440px
 * the equivalent anchor was 20px tall against a 44px-looking button. The pair
 * also formed TWO tab stops for one action, and interactive content inside an
 * <a> is invalid HTML. The anchor now carries the shared CTA grammar
 * (`buttonLinkClassName`) directly — SAME classes, same rendered look, only
 * the element carrying them changed; no copy, colour or layout was touched.
 *
 * The regeneration touched EXACTLY ONE file hash — final-cta-band.tsx — and
 * ZERO namespace hashes, which is the whole proof that nothing else moved:
 * the i18n drift assertion passed untouched while the file assertion named
 * this one path. The fix is guarded permanently by
 * `cta-not-nested-interactive.test.ts`, which RENDERS the band and fails on a
 * nested control or a missing 44px floor, so the freeze is not the only thing
 * standing between the landing and the nesting coming back. That guard also
 * closes a real gap: the browser spec that found this
 * (tests/e2e/acquisition-cta-touch-floor.spec.ts) does not run in CI, which
 * executes vitest only.
 *
 * S3 player-card honesty (owner directive 2026-08-03) — the retired FUT-style
 * concept card (`components/app/player-card.tsx` + `components/app/
 * ovr-ring.tsx`) was DELETED: `/for-workers` was the last public surface
 * rendering it, and it now renders the canonical `WorkerPlayerCard` with the
 * shared sample from `lib/player-card/sample-card.ts` — the SAME sample the
 * landing showcase uses. That removed a frozen file (player-card.tsx left
 * this list; freezing a deleted file would only make the guard fail to
 * load), extracted the showcase's inline sample into the shared module
 * (player-card-showcase.tsx hash moved, render output unchanged), removed
 * the card payloads + getCard from `content/placeholders.ts`, and pruned the
 * dead `playercards.stat/tier/status/statLegendIntro` keys from the frozen
 * `playercards` namespaces. The removal is guarded permanently by
 * `public-worker-card-honesty.test.ts`, so the freeze is not the only thing
 * standing between the public pages and the OVR fiction coming back.
 *
 * Landing minimal truth update (owner mandate 2026-08-17, functional
 * completion train V2 §27) — the landing gained ONE new section,
 * `market-proof-band.tsx`: production-derived market floors ("41 000+"
 * active opportunities / "7 600+" employers / 21 regions, read back from
 * `public_vacancies` on 2026-08-17 21:22 UTC — query + values in the
 * component header) and the data-derived top-profession ranking (ranking
 * only, no absolute counts — profession grouping covers part of the
 * listings and the visible note says so). Coverage framing only; the
 * adoption-verb separation is enforced permanently by
 * `market-coverage-claims.test.ts` and the copy↔floor agreement by
 * `landing-market-proof.test.ts`, so the freeze is not the only thing
 * standing between the landing and a stale or dishonest number. The
 * regeneration touched the page hash, the new component (added to the
 * frozen set), and the three `*.landing` namespace hashes
 * (`landing.marketProof` added in all 11 catalogs; lt/en/ru are the frozen
 * three). No other frozen artefact moved.
 *
 * Map band withdrawn + internal copy removed from the human UI (owner
 * directive 2026-09-27, §1 human-copy ban + §4) — production `/lt` was showing
 * the visitor "Darbo rinka egzistuoja tikrose vietose", "Žmonės, darbai ir
 * poreikiai yra kažkur", "Žemėlapis yra produkto dalis, o ne paveikslėlis prie
 * teksto" and "Tai rinkos, ne šios dienos veikla". Each is the product
 * explaining one of its own components to a person, in the product's own
 * architectural terms, and the owner banned that class of copy across the whole
 * product — explicitly NOT to be rewritten into nicer prose.
 *
 * The copy was inseparable from the band it explained: `PublicMarketMapBand`
 * could only ever draw `MARKET_COUNTRIES` centroids, never activity, because the
 * anon boundary publishes no country, region, city or coordinate. A map that
 * cannot show work geography is what those three sentences were compensating
 * for. So the BAND IS WITHDRAWN from the landing rather than re-worded.
 *
 * NOTHING WAS DELETED. `public-market-map-band.tsx`, `<MarketMap>`,
 * `publicCoverageView()` and `/dashboard/market-map` are all untouched, and the
 * `landing.marketMap` copy stays on disk — deleting it would make that component
 * render raw key paths, which `i18n-key-resolution-static` exists to prevent
 * (the first attempt at this change did exactly that and was reverted).
 *
 * NOTHING OF VALUE LEFT THE PAGE EITHER. The market PROOF — the real vacancy and
 * employer counts — had been rendering as `children` INSIDE the map band; it was
 * already a self-contained `<section>` with its own heading, so it simply stands
 * on its own again. It also takes over `id="market"`, because `site-nav.tsx`
 * carries an always-visible `/#market` link that would otherwise scroll nowhere.
 *
 * The regeneration touched EXACTLY TWO file hashes — `focus-landing.tsx` (band
 * no longer rendered, import removed) and `market-proof-band.tsx` (gained the
 * `#market` anchor) — and ZERO namespace hashes, which is the proof that no copy
 * changed anywhere: the i18n drift assertion passed untouched. Guarded
 * permanently by `no-internal-copy-in-human-ui.test.ts`, which fails if any of
 * those sentences reaches rendered copy again and pins that the withdrawn
 * namespace keeps exactly one, unrendered consumer — so the freeze is not the
 * only thing standing between the landing and the product explaining itself.
 *
 * Public vacancy localization (owner approval 2026-09-27, §6 + the waiver
 * extension) — production `/lt` showed Swedish where Lithuanian existed. ONE
 * cause in `public-vacancy-card.tsx`, two manifestations: an ad WITH a mapped
 * profession got the localized heading and then the publisher's Swedish
 * occupation as a BARE second line under it (nothing saying what that word was
 * — "Sandėlio darbininkas" over "Lagerarbetare"); an ad with NO mapped
 * profession (30 049 of 53 392 active rows, 56.3 %) was headed with the
 * publisher's own words and nothing said they were Swedish.
 *
 * The band now passes the SAME `vacancySources.language.originalIn` label
 * `/jobs` and `/jobs/[id]` use, so the three public vacancy surfaces say one
 * thing in ONE compact muted line ("Skelbimo kalba: švedų · Lagerarbetare").
 * NOTHING is translated and nothing leaves the platform — `translate_vacancy`
 * still has no egress grant and this change does not add one. The publisher's
 * words are preserved in every case and keep their own `lang` (WCAG 3.1.2);
 * what changed is that they are attributed instead of competing with the
 * localized title. NO new copy was written in any locale.
 *
 * The regeneration touched EXACTLY ONE file hash —
 * `landing-open-jobs-band.tsx` — and ZERO namespace hashes. Guarded permanently
 * by `public-vacancy-localization.test.ts`, which pins the heading precedence,
 * that the occupation is never a bare unattributed line, that all three
 * surfaces read the one shared key only when the ad is foreign to the reader,
 * and that none of them calls the translation runtime.
 *
 * Mechanics and disclaimers dropped from three landing strings (owner
 * production-walk command 2026-09-28 §5: "Remove internal explanations,
 * technical source mechanics, redundant descriptions, compensating
 * disclaimers. Do not replace them with another paragraph.") — in EVERY
 * locale, by removing a sentence, never by writing new copy:
 *   `landing.marketProof.topNote` keeps its first sentence (the ranking basis)
 *     and loses "Dalis skelbimų dar nepriskirta profesijai";
 *   `landing.openJobs.sub` keeps "Žiūrėti galima be paskyros; prisijungę
 *     matysite darbdavį, vietą ir kaip kandidatuoti" and loses the source
 *     mechanics sentence (the band's attribution line stays);
 *   `landing.contexts.subcopy` keeps "Tas pats žmogus gali … paskyra viena,
 *     kontekstus galima pridėti bet kada" and loses "Tai tik atspirties
 *     taškas, o ne nuolatinis vaidmuo" — the kept sentence carries the same
 *     meaning, which `landing-tells-the-whole-product` still pins.
 * The regeneration touched EXACTLY the three `*.landing` namespace hashes and
 * ZERO file hashes: no component, layout or number changed.
 *
 * Market-proof honest browsable basis (OWNER APPROVAL 2026-08-19, numbers-only
 * correction; finding in docs/audits/landing-coverage-claim-basis-2026-08-18.md)
 * — the band advertised "41 000+ active job opportunities" and "7 600+
 * employers" under "On the platform right now". Those floors were read on
 * `is_active AND lifecycle = 'published'`. The public job board shipped a day
 * later (#1184/#1190) and selects on a NARROWER predicate — the one in
 * `count_public_vacancies_v1` and its three siblings — so /jobs renders a
 * smaller number than the landing promises, and a visitor could disprove the
 * landing in one click.
 *
 * Re-measured over a five-day window (2026-08-15..19) rather than one moment,
 * because a floor from a single reading is a spot price: browsable vacancies
 * ran 40,460 · 40,089 · 37,105 · 38,181 · 39,795 and identified employers
 * 7,482 · 7,416 · 7,252 · 7,433 · 7,628. So "7 600+" was false on FOUR of those
 * five days — a second defect the original finding had not caught. New floors
 * clear the window trough with headroom: 35 000+ / 7 000+ / 21.
 *
 * Numbers and the as-of date ONLY. No layout, no wording, no new claim, no new
 * surface. The regeneration touched EXACTLY ONE file hash —
 * market-proof-band.tsx, whose header comment carries the measurement
 * provenance — and the three `*.landing` namespace hashes. Zero other frozen
 * artefacts moved, which is the proof that this stayed a numbers correction.
 * Permanently guarded by `floorsAreSupportedBy` in
 * `lib/analytics/market-coverage-claims.ts`: a public floor may only derive
 * from the job board's own predicate, over a multi-day window, and must clear
 * the window LOW with at least 3% headroom. The freeze is not the only thing
 * standing between the landing and an unbacked number.
 *
 * LIVE / FOCUS modes (OWNER ADDENDUM 2026-08-20, PR #1221) — the approved
 * command remains LIVE v1 and gains one user-selectable, locally persisted
 * FOCUS presentation on the SAME canonical `/` acquisition surface. FOCUS
 * reuses the shared image, content, governed reader, routes and SEO, while
 * LIVE-only duplicate image layers, activity DOM and motion listeners are
 * mounted only after the stored mode resolves to LIVE. The existing
 * first-party telemetry boundary gained bounded `mode` attribution and the
 * five owner-specified landing events; no provider, PII, route or public
 * surface was added. The pure landing-experience contract joins this frozen
 * set, and `landing-experience-modes.test.ts` permanently guards canonical
 * integrity, persistence, workload deferral and analytics dimensions.
 *
 * FOCUS = the RESTORED previous production landing (OWNER APPROVAL 2026-08-22,
 * granted verbatim for "restore the actual previous production
 * labourmarket.ai landing as FOCUS, while keeping the current LIVE landing
 * unchanged") — the FOCUS shipped by #1221 was a calmer RESTYLING of the LIVE
 * tree, so the canonical surface was being compared against itself. FOCUS is
 * now the landing production actually served immediately before #1221:
 * `app/[locale]/(marketing)/page.tsx` at 7179882, recovered from git rather
 * than rebuilt. That file is the only one that has ever served `/{locale}`
 * and `git log --diff-filter=D` shows 5c78ac5 deleted it, so 7179882 is its
 * final production state by definition rather than by judgement.
 *
 * The six components it composes are the ORIGINALS, unmodified: `git diff
 * 7179882 main -- components/marketing/` is EMPTY, so restoring the
 * composition restores the rendered landing. They join this frozen set for
 * the first time since #1221 narrowed it to the live tree, together with the
 * restored composition and its switcher. `market-proof-band.tsx` is
 * DELIBERATELY re-frozen at its existing hash: its production-derived floors
 * are owner-approved truth (see the 2026-08-19 entry above) and restoring the
 * landing means restoring them, not re-deriving them.
 *
 * The regeneration moved exactly three existing hashes —
 * `app/[locale]/page.tsx` (now a server dispatcher between the two arms),
 * `live-market-command.tsx` (its switcher reloads instead of restyling) and
 * `landing-experience.ts` (the bounded mode cookie the server reads) — and
 * ZERO namespace hashes, which is the proof that no copy moved in either
 * arm. LIVE's composition, motion, data panels and CTAs are untouched.
 * Permanently guarded by `landing-experience-modes.test.ts`, which now pins
 * the restoration itself: the six components, their order, the historical
 * wrapper and `#how-it-works` anchor, and the reproduced (marketing) chrome.
 *
 * FOCUS BECOMES THE DEFAULT + ONE MARKET TRUTH (OWNER COMMAND 2026-08-22,
 * approval granted verbatim for this exact change) — three bindings, no
 * redesign of either arm:
 *
 *   1. DEFAULT. `page.tsx` now falls back to FOCUS, so a visitor without an
 *      explicit choice gets the stable landing and LIVE opens only when it is
 *      chosen. Persistence became explicit-only: both arms stopped writing
 *      the record on mount, because a mount-write forges an "explicit choice"
 *      for anyone who merely arrived and makes a real LIVE choice
 *      indistinguishable from the old automatic default. Ambiguous or absent
 *      state therefore resolves to FOCUS, as the command requires.
 *   2. DISCOVERY. The FOCUS switcher's LIVE control gained a 6 px status dot
 *      with a slow breathe and ONE bounded three-cycle attention pulse after
 *      the hero settles. No popup, banner, toast or tooltip, and not one word
 *      added to the restored composition — the switch itself is the
 *      invitation. Under `prefers-reduced-motion` both animations drop and
 *      the dot remains, so the signal never depends on motion alone.
 *   3. ONE MARKET TRUTH. `market-proof-band.tsx` no longer renders typed
 *      floors. It receives the SAME `readLiveMarketLandingSnapshot` result
 *      LIVE renders — same projection, same 300 s cache entry — and prints
 *      the exact counts, omitting them entirely when the reader cannot
 *      answer. Provenance is the reader's own refresh stamp plus a
 *      subordinate `Data source · Sweden`, never a pinned date. The static
 *      `regions` stat was audited and REMOVED: the public vacancy contract
 *      exposes no region count, so inside a band stating current verified
 *      data it could only read as a live European statistic while silently
 *      going stale. The grid drops to two columns; nothing else moves.
 *
 * The i18n regeneration is the proof that this stayed a data change: the
 * three frozen `*.landing` namespace hashes moved ONLY because the stale
 * `stats.*.value`, `stats.regions` and `asOfNote` keys were deleted from all
 * eleven catalogs — no copy was rewritten, and the labels, eyebrow, title and
 * ranking notes are byte-identical. `verified-market-data-live.test.ts` now
 * pins BOTH presentations to the one canonical reader, and
 * `landing-market-proof.test.ts` was inverted: it used to prove the typed
 * numbers equalled the claim module, and now proves no catalog carries a
 * market total at all.
 *
 * LIVE-arm funnel beacon (acquisition readiness v1, owner handoff 2026-08-31
 * §12, PR #1370) — the FOCUS landing and every (marketing) page mount
 * `MarketingFunnelBeacon`, but the LIVE tree did not: a visitor who had
 * explicitly chosen LIVE produced no `landing_viewed` event and no
 * first-touch capture, so LIVE-arm ad landings were invisible in the
 * acquisition funnel. `live-market-page.tsx` now mounts the SAME beacon
 * component with the same once-per-tab-session semantics ahead of the
 * unchanged composition. The beacon renders NOTHING — no copy, no layout,
 * no data, no visual output moved. The regeneration touched EXACTLY ONE
 * file hash — live-market-page.tsx — and ZERO namespace hashes, which is
 * the proof this stayed a telemetry mount.
 *
 * Doctrine-vocabulary honesty pass (market-map real-data slice, 2026-09-01)
 * — the hero's scripted scenario was labelled with the exact framing doctrine
 * §18 bans: a "Demonstration"/"Demonstracija" badge, a "European labour
 * market" caption over an illustrative concept scenario, and
 * "demonstration"-worded basisNote/unmatched strings. The whitelist in
 * product-copy-forbidden-terms.test.ts that allowed "demonstracija" was
 * REMOVED (the guard now catches the whole demonstr-/демонстр- class), so
 * the copy moved to the doctrine concept/preview vocabulary in all five
 * active locales: mapLabel now states "Concept map — illustrative scenario",
 * basisNote says "concept scenario", unmatched says "preview", and the
 * demoBadge key was DELETED because the origin badge now renders INSIDE the
 * canonical <MarketMap> itself (intrinsic labelling — no caller can forget
 * it; live data says "Live data", the scenario says "Preview"). The
 * regeneration touched the hero-live-demo.tsx hash (badge removal only — no
 * layout, motion or data change) and the three `*.landing` namespace hashes
 * (copy honesty only). Permanently guarded by the tightened
 * product-copy-forbidden-terms guard and the updated concept/preview
 * qualifier check in public-no-fabricated-confidence.test.ts, so the freeze
 * is not the only thing standing between the landing and the banned framing
 * coming back.
 *
 * Owner directive 2026-09-05 (Gemini runtime check, item 8) — "the public
 * landing must never pretend a canned scenario is the user's answer". The
 * hero routed a visitor's OWN typed question to one of three scripted
 * scenarios and rendered that scenario's reasoning under "AI SPRENDIMAS"
 * with the visitor's words in the bubble — a worked example presented as
 * their answer. Repair: the section is labelled an EXAMPLE conversation /
 * decision (the landing runs no model — `data-egress.ts` keeps free text
 * from leaving the platform), and a visitor's own question now shows the
 * `ownQuestionNote` line before any reasoning is read as theirs. The
 * regeneration touched the hero-live-demo.tsx hash (one state flag + one
 * status line) and the five `*.landing` namespace hashes (copy honesty
 * only). Permanently guarded by `landing-own-question-honesty.test.ts`.
 *
 * P1 — THE PUBLIC ENTRY UNDERSTANDS A REAL SENTENCE (owner's FROZEN DESIGN
 * CONTRACT 2026-09-05, package P1 "Viešas įėjimas su tikru intent'u", P0
 * SAFE PILOT; audit finding FUN-1 "the hero answers with a staged
 * scenario"). The scripted hero — `hero-live-demo.tsx` and its data module
 * `components/app/market-map/landing-scenario.ts` — was REMOVED, not
 * relabelled: no scenario, no worked example, no "illustrative" copy is left
 * on the entry. In its place `components/marketing/public-entry.tsx` reads
 * the visitor's own sentence through the ONE deterministic conversation
 * router (read-only, via the pure `lib/marketing/public-entry.ts`), says
 * what it understood in ordinary words, asks ONE question with two chips
 * (work / hire — the first-run families) when it cannot read the sentence,
 * carries the sentence to the conversation root through the existing
 * `lib/auth/redirect.ts` return path (`/dashboard?say=…`), and prints the
 * public counts from the SAME canonical snapshot the market proof band
 * prints — omitted when the reader cannot answer. The frozen file set swaps
 * the deleted hero for the two entry modules; the `landing.hero` namespace
 * keeps only `headline` and `sub` (the 26 scenario keys were deleted in the
 * five routed locales, none of which is rendered any more) and gains
 * `landing.entry`. The regeneration therefore touched the focus-landing
 * hash, the two entry hashes (new) and the three frozen `*.landing`
 * namespace hashes. Permanently guarded by
 * `public-entry-real-intent.test.ts` (no scenario module, one router, two
 * chips, the sentence never in telemetry) and `lib/marketing/
 * public-entry.test.ts` (three sentences → three recognitions in every
 * routed locale; the sentence survives the auth sanitiser).
 *
 * WINDOW 6 — PUBLIC DOORS (owner mission 2026-09-06: real launch for real
 * people, real companies, a real college; window-5 checkpoint gaps G-C1 and
 * G-D1, both "P0 FRICTION, PUBLIC domain, copy + one door"). Measured
 * anonymously on production build ca96605b before the change (log +
 * screenshots in docs/launch/pilot-feedback/walks-2026-09-06/
 * walk-public-doors/before/): the first screen said "Paklausk. Pamatyk.
 * Įdarbink." over an internal-vocabulary lead ("AI darbo rinkos operacinė
 * sistema…"), the three examples read as manual labour, and the final band
 * had four doors — none for an education institution, so a lecturer had to
 * guess that "Esu darbdavys" leads to an organisation with the
 * `training_provider` capability. Three changes, no redesign: (1) a FIFTH
 * door, "Atstovauju mokyklai ar universitetui →", whose href is DERIVED from
 * `nextPathForIntents(["education"])` — the existing organisation setup with
 * the capability preset — carried in `?next=` through the existing return
 * path; the doors moved into the pure registry `lib/marketing/public-doors.ts`
 * (frozen with the band) so guard, walk and band read one list; (2) three
 * more example sentences per routed locale — a professional worker, a
 * service need, a service offer — every one routed LIVE through the one
 * router and pinned per intent in `lib/marketing/public-entry.test.ts`;
 * (3) the hero aligned to the canonical public axis "Parodyk, ką moki.
 * Atrask, kur esi reikalingas." — still one headline + one lead + the
 * sentence box. Zero overflow at 390/320 and zero 4xx/5xx were measured
 * before and are re-verified by the post-merge walk
 * (walk-public-doors-prod.cjs). The regeneration touched the band hash, the
 * entry component hash (its example-key list grew from three to six), the
 * new registry (added to the frozen set) and the three frozen `*.landing`
 * namespace hashes (cta.institution + cta.subcopy in all 11 catalogs;
 * hero + entry.examples in the five routed ones). Nothing else moved.
 *
 * Cold-start doors + the map's last line (OWNER DIRECTIVE 2026-09-09, product
 * readiness session §15 and §32) — two changes, both authorised by name in
 * the directive, and both derivations rather than new copy or new data.
 *
 *   1. THE AGENCY DOOR NAMES ITSELF. Window 6 named the institution's door
 *      (gap G-C1) and left the agency's pointing at a bare `/auth/signup`.
 *      §32 requires credible readiness for a real staffing agency today, and
 *      a supplier that had just chosen "I represent an agency" was asked the
 *      same question again on the next screen — where the nearest wrong
 *      answer, "hire", produces a plain employer rather than a
 *      `staffing_agency`. `AGENCY_DOOR_NEXT` is derived from
 *      `nextPathForIntents(["agency"])`, exactly as the institution's is, so
 *      `public-doors.ts` (frozen with the band) moved by one href.
 *      NO new machinery: `doorIntentsFromReturnPath` already inverts the
 *      router over EVERY company-intent subset, and `DOOR_WORDS_KEY` already
 *      carried `agency`. The round trip is pinned in
 *      `cold-start-doors-and-markets.test.ts`, together with the negative
 *      control that the door is never read as `hire` — so the freeze is not
 *      the only thing standing between an agency and being onboarded as an
 *      employer.
 *
 *   2. THE MAP'S LAST LINE INVITES INSTEAD OF APOLOGISING. §15 removed the
 *      sentence "…we do not publish that data, so there is not a single
 *      guessed dot on this map. Signed in, you see your market's real state."
 *      and replaced it with "Prisijunkite ir plėskite savo galimybes darbo
 *      rinkoje." The key was renamed `notPublished` → `invite` in all five
 *      active catalogs, which moved the three frozen `*.landing` hashes.
 *
 *      THE HONESTY DID NOT MOVE WITH IT. The negation a visitor needs — that
 *      the markers are markets and NOT today's activity — has always lived in
 *      the `shows` line above it, and that line is byte-identical. The guard
 *      in `landing-tells-the-whole-product.test.ts` was RE-ANCHORED onto
 *      `shows` rather than relaxed, and it now asserts the negation word
 *      itself per locale (with a control proving a caption that lost the
 *      negation fails). And no map DATA changed to match the shorter copy:
 *      `publicCoverageView()` still emits no `weight` on any anchor, so a
 *      per-place quantity remains unpublished — the new line is additionally
 *      pinned to contain no digit at all.
 *
 * The regeneration touched EXACTLY FOUR hashes — `public-doors.ts` and the
 * three `*.landing` namespaces. `market-proof-band.tsx`, the page, the hero
 * and every other frozen artefact are untouched, which is the proof that this
 * stayed two named corrections and did not become a landing edit.
 *
 * A person is not a company (OWNER DIRECTIVE 2026-09-09 §3/§7/§32, follow-up
 * slice) — `lib/marketing/public-entry.ts` only, ONE hash, zero namespaces.
 *
 * Traced end to end before the change: an anonymous visitor typing "I want to
 * upload my old work history" (or its lt/de/nl/ru equivalents) was read as
 * intent `hours-import`, whose handler `timesheetImport` sits in
 * `HIRE_HANDLERS` — so the family came back `hire`, onboarding pre-ticked the
 * employer card, `identitiesForIntents` returned `["company"]`, and the person
 * was routed to `/dashboard/start/company` to create an organisation. That is
 * SEP-5 (IDENTITY ≠ ROLE) on §7's foundational journey, and #1670 — which
 * built this door two days earlier — was thinking of a person throughout.
 *
 * `familyOfIntent` keeps its meaning AND its signature: it is still a pure
 * projection of the registry. The new `familyForSentence` refines it by
 * grammatical person, and only for `ACTOR_AMBIGUOUS_HANDLERS` (today exactly
 * one), because `hours-import` is honestly both actors' surface — §7 lists
 * timesheets among what a PERSON brings and among what an ORGANISATION
 * brings. Flipping the constant to `work` would only have moved the error
 * onto the employer typing "import our old timesheets".
 *
 * NO COPY, NO LAYOUT, NO DATA AND NO VOCABULARY entered the frozen set. The
 * possessive markers live beside `PROFESSION_STATEMENT_ANCHOR_SOURCE` in
 * `lib/structuring/role-label.ts` — the first draft put them in this frozen
 * module and `public-entry-real-intent.test.ts` refused it, which is the
 * guard working exactly as intended. The behaviour is pinned permanently, in
 * both directions and in all five routed locales, by
 * `a-person-is-not-a-company-on-import.test.ts`, so the freeze is not the
 * only thing standing between a person and a company they never asked for.
 *
 * Work-world propagation — the landing is the entrance to the SAME world
 * (owner directive 2026-09-18 §19, propagation of the accepted Living Work
 * World grammar). The product chain band's six step numbers now carry the
 * shared evidence diamond (`EvidenceDot` from
 * `components/app/work-world/primitives.tsx`) with the colour role it has
 * INSIDE the product: the journal link is cyan EVIDENCE, proven skills are
 * champagne ATTESTATION, every other link is a reported step — a legend of
 * the grammar a visitor meets after signing in, not a claim about anyone's
 * record. NO copy, NO data, NO layout and NO namespace changed. The
 * regeneration touched exactly the product-chain-band.tsx hash, and the
 * primitives file joined the frozen set (its hash is new, not moved).
 *
 * VALUE FIRST + REAL JOBS + GREEN MEANS CONFIRMED (OWNER DIRECTIVES
 * 2026-09-23, recorded in substance; they EXPLICITLY authorise editing the
 * frozen landing and regenerating this baseline):
 *
 *   A. Landing §22 — "fix the story, not CSS". The landing over-emphasised
 *      controls and the map before it said what the product is, and offered
 *      about ten equal choices before any value; a visitor must be able to
 *      answer WHAT it is, WHO it is for, WHAT they accomplish, WHY it is
 *      different and WHAT to do next within 3–5 seconds. The owner
 *      EXPLICITLY SUPERSEDES two window-11 (#1609) readings — §16's
 *      instruction-style h1 ("say what you need…", which the entry's own
 *      label already repeated) and the §18 reading that all ten example
 *      chips must be visible by default — and KEEPS §17 map honesty and §20
 *      contexts-not-identities.
 *
 *   B. PUBLIC_LANDING_REAL_JOB_DISCOVERY — expose a bounded section of REAL,
 *      CURRENT vacancies on the landing; reuse the canonical public jobs
 *      query, card and presentation; do not create a second jobs
 *      implementation; do not accidentally expose gated fields.
 *
 *   C. Design rule #4 (owner-ratified 2026-09-22) — employer-confirmed =
 *      trust-accent GREEN; gold never means confirmation — and the 12px type
 *      floor ratified the same day.
 *
 * What changed, and nothing else: (1) `landing.hero.headline/sub` rewritten
 * in the six active catalogs to state what/who/why (the hero keeps exactly
 * those two keys); (2) one next step — `landing-primary-actions.tsx`
 * (create an account + the public job board, the header's own labels) under
 * the hero sub and again as a closing band after the trust band, reported
 * as `cta_clicked` surface `landing_hero` / `landing_close` through the
 * entry's own capture wrapper; (3) the entry MOUNTS four example chips and
 * mounts the other six on demand (`landing.entry.moreExamples`), and a
 * reading of looking-for-work offers the public board beside sign-up
 * (`landing.entry.browseJobs`); (4) `landing-open-jobs-band.tsx` renders up
 * to four vacancies from ONE extra unfiltered page-1 read in this same
 * snapshot reader, through the unmodified `<PublicVacancyCard>`
 * (`landing.openJobs`); (5) the market band's profession list lost its rank
 * numbers, which presented a one-off read-back as a current ranking; (6) the
 * sample Player Card withholds its /dashboard links; (7) the FOCUS switcher
 * lost its load-time attention pulse and its label went from 7px to 12px;
 * (8) the work-world `attested` variant — chip, diamond, spine node — moved
 * from champagne to the trust-accent green, which is how the product chain's
 * "proven skills" diamond reaches the landing.
 *
 * The frozen set was also CORRECTED: #1609 rendered `starting-contexts-band`
 * and `public-market-map-band` without freezing them, so two of the sections
 * a visitor sees could change without tripping this guard. Both joined,
 * with the two new bands. `final-cta-band.tsx` stays frozen although nothing
 * renders it any more, because `cta-not-nested-interactive.test.ts` still
 * renders it; retiring it is a separate decision.
 *
 * The regeneration moved EXACTLY: nine file hashes — live-market-landing.ts,
 * focus-landing.tsx, landing-mode-switcher.tsx, landing-mode-switcher.module
 * .css, public-entry.tsx, product-chain-band.tsx (comment: the diamond's new
 * colour), market-proof-band.tsx, player-card-showcase.tsx, primitives.tsx;
 * four file hashes are NEW (the bands above); and the three frozen
 * `*.landing` namespaces (hero, entry, openJobs). `app/[locale]/page.tsx`,
 * the LIVE arm, public-doors.ts, trust-band.tsx and every other frozen
 * namespace are byte-identical. Permanently guarded, so the freeze is not
 * the only thing standing between the landing and a regression:
 * `landing-tells-the-whole-product.test.ts` §22 (hero keys, one primary
 * action, at most four mounted chips with all ten reachable),
 * `landing-open-jobs-band.test.ts` (the band is the canonical card's markup,
 * no gated value renders), `landing-fanout-is-sequential.test.ts` (FOCUS
 * pays for the count and exactly one unfiltered page, sequentially, and no
 * profession read), `landing-experience-modes.test.ts` (the order, no
 * attention pulse, the 12px floor), `landing-market-proof.test.ts` (no rank
 * ordinal), `public-sample-card-inert.test.ts` and the design-rule-#4 pins in
 * `work-world-primitives.test.ts` and `work-verification-standing.test.ts`.
 *
 * THREE 375px DEFECTS ON THE PUBLIC LANDING (OWNER DIRECTIVE 2026-09-24,
 * "landing verified at 375px" — the owner's landing directives of 2026-09-23
 * are still live and PROVEN; this is additive polish under them, not a
 * redesign, and they authorise editing the frozen landing and regenerating
 * this baseline). Measured anonymously on production at 375×812 before the
 * change, in all six active locales (probe + screenshots in the PR):
 *
 *   1. CHIPS. The half-row cap on the example chips was paired with
 *      `truncate`, so three of the four default chips rendered as "Reikia
 *      darbuo…", "Turime laisvų …", "Užrašyti atlikt…" (`scrollWidth >
 *      clientWidth` on 3–4 chips in every locale). The label now WRAPS to a
 *      second line inside the same cap: same two-up density, every word
 *      visible. Measured with the chip's own glyph widths on the built app,
 *      three labels still needed a THIRD line at 375px, so exactly three
 *      were shortened to a two-line topic that keeps its meaning:
 *      ru `entry.exampleLabels.verifyWork` "Кто подтвердит опыт" → "Кто
 *      подтвердит", de `internship` "Wo ein Praktikum machen" → "Praktikum
 *      finden", pl `logWork` "Zapisz wykonaną pracę" → "Zapisz swoją
 *      pracę". The routed SENTENCES are untouched in every locale.
 *   2. SWITCHER. The fixed 144×54px LIVE/FOCUS control covered the end of
 *      the counter line at the fold (lt, de), a "10 vietos" chip of the
 *      lower sample card in every locale, and the footer at page end.
 *      Below `sm` (640px) it now leaves the corner and sits in the flow
 *      after the closing band; from 641px up it is docked exactly as before,
 *      with the bottom offset now honouring `env(safe-area-inset-bottom)`.
 *      The mount moved from after the footer to the end of the landing body
 *      so the in-flow position is the page's end.
 *   3. SAMPLE. Two sample cards read identically ("Sandėlio darbuotojas /
 *      Terminalarbetare / Ne visa darbo diena / 10 vietos / 2026-09-23") —
 *      different vacancies, one look. The anonymous projection withholds
 *      employer and place by owner directive (2026-08-24), so there is no
 *      fact to ADD; `pickLandingVacancySample` now skips a row whose card
 *      would paint identically to one already chosen (the fingerprint is
 *      exactly what `<PublicVacancyCard>` renders) and returns a SHORTER
 *      sample rather than a look-alike. The card, the reader, the RPC and
 *      the privacy boundary are untouched.
 *   4. The blank area above the cards in the jobs screenshot was measured
 *      as the band title's `Reveal` at opacity 0 immediately after a
 *      programmatic jump and 1 once its 0.5 s fade settled — a screenshot
 *      artefact, not layout. Nothing changed for it.
 *
 * The regeneration moved EXACTLY FOUR file hashes — public-entry.tsx,
 * landing-mode-switcher.module.css, focus-landing.tsx and
 * live-market-landing.ts — and EXACTLY ONE namespace hash, `ru.landing`,
 * for the one shortened Russian label; `lt.landing` and `en.landing` are
 * byte-identical (de and pl are not frozen locales), which is the proof no
 * other copy moved. Permanently guarded by `landing-375-polish.test.ts` (no
 * truncation class on the chip, every label breaks into at most two lines
 * of the measured 375px chip with no word wider than a line, the in-flow
 * rule under `sm`, the mount before the footer — each with a negative
 * control) and `lib/market/live-market-landing.test.ts` (the production
 * look-alike pair as fixtures; the old selection fails it), so the freeze is
 * not the only thing standing between the landing and these three coming
 * back.
 *
 * Review round 2 of the same PR — `lib/market/live-market-landing.ts` only,
 * ONE hash, zero namespaces. The first fingerprint hashed the RAW
 * `employmentForm` / `workingTime`, while `<PublicVacancyCard>` paints a
 * chip only for the keys of its own label tables, so two rows differing only
 * in `unknown` vs `assignment` (which the card paints identically — no chip)
 * were still two fingerprints and one look. The fingerprint now hashes
 * `publicVacancyCardFacts` — a pure module beside the card
 * (`public-vacancy-card-facts.ts`) declaring the key sets the card's chips
 * exist for, `null` where it paints nothing — so the server-only reader
 * does not pull the card's `Link` into its graph, and the card itself is
 * BYTE-IDENTICAL (it is a waived product-gate surface bound to other PRs;
 * modifying it here would be rejected as `pr-not-covered`). No rendered
 * markup changed: the band and the card paint exactly as before; only which
 * rows the selector declines can change, and only when a page holds such a
 * pair. Pinned by the `unknown`/`assignment` fixture pair in
 * `lib/market/live-market-landing.test.ts` (with the raw fingerprint as the
 * negative control) and, in `landing-open-jobs-band.test.ts`, by rendering
 * the real card over every combination of the varying facts (same markup
 * exactly when same facts) and by reading the card's own table keys from
 * its source and pinning the declared key sets to them.
 *
 * Formal address (owner decision 2026-11-15: "Jūs" in Lithuanian and "u" in
 * Dutch are the default professional address; every language keeps a
 * natural, respectful tone). It supersedes the informal "tu" order of
 * 2026-10-28 below: Lithuanian moved back to jūs/jūsų, galite, pasirinkite …;
 * Dutch to u/uw; the few Russian "ты" strings to "вы". The user's own words
 * (chat bubbles, first-person example prompts) stay as written. Every key and
 * every ICU placeholder / plural skeleton is unchanged; only wording moved.
 * The regeneration moved EXACTLY SIX namespace hashes — `lt.landing`,
 * `lt.hero`, `lt.livingMarketReview`, `lt.workEntryReview`,
 * `lt.landingJourney`, `ru.landing` — and ZERO file hashes; `en.*` is
 * byte-identical, which is the proof that no component, layout or English
 * copy changed.
 *
 * LT informal "tu" register (owner order 2026-10-28) — the Lithuanian UI is
 * unified to the informal singular address (tu/tavo/tau; gali, pasirink,
 * prisijunk …) instead of the formal plural (jūs/jūsų; galite, pasirinkite,
 * prisijunkite …). Legal texts (`legal.*`) were explicitly excluded. Every key
 * and every ICU placeholder / plural skeleton is unchanged; only LT wording
 * moved. The regeneration moved EXACTLY FIVE namespace hashes — `lt.landing`,
 * `lt.hero`, `lt.livingMarketReview`, `lt.workEntryReview`,
 * `lt.landingJourney` — and ZERO file hashes; `en.*` and `ru.*` are
 * byte-identical, which is the proof that no component, layout or other
 * locale changed.
 *
 * Adverts in the visitor's language first (owner decision 2026-11-15: "the
 * visitor's language first, then other suitable offers" — a sort priority,
 * never a filter). `live-market-landing.ts` keeps the board's whole first page
 * in the shared cached snapshot (key `live-market-landing-v3`) and exports the
 * language test; `pickLandingVacancySample` takes the visitor's language and
 * orders own-language rows first, every other rule unchanged; `focus-landing.tsx`
 * makes that pick per visitor at render time. The band and the card are
 * byte-identical. The regeneration moved EXACTLY TWO file hashes —
 * `lib/market/live-market-landing.ts` and `app/[locale]/focus-landing/focus-landing.tsx`
 * — and ZERO namespace hashes: no copy moved.
 *
 * A worker or contractor sentence can be sent without an account (owner P0
 * 2026-11-15, misleading public paths, F4). The entry's reading now offers, FIRST,
 * the request the page already takes signed out: a sentence about needing workers
 * opens the public need form with the sentence as its description
 * (`?description=…&from=landing_entry`), and a job for someone to do opens the
 * project request on this page (`#request=project`). Sign-up stays, second, with
 * `?say=`; "sign in to save your request" is said only when it is true. The
 * button reuses the request block's own title (`landing.requestDoors.title`),
 * handed to the entry by the server landing so the client still receives
 * `landing.entry` only; no copy moved. The regeneration moved EXACTLY TWO file
 * hashes — `components/marketing/public-entry.tsx` and
 * `app/[locale]/focus-landing/focus-landing.tsx` — and ZERO namespace hashes.
 */

/** Paths relative to apps/web. The landing page + its full render tree.
 *  PR-H global landing (owner-directed landing replacement plan): the world
 *  map + the new section components joined the render tree and are frozen
 *  with it; live-map.tsx stays frozen (still in the repo, restorable). */
export const FROZEN_LANDING_FILES = [
  // Owner decision 2026-08-20: the living European labour-market command is
  // the production V1. Freeze the actual root composition, its shared server
  // assembler, cinematic client, styling and governed public-data reader.
  // Owner decision 2026-09-30: the LIVE arm — its route (live-market-page,
  // live-market-command + its stylesheet), the mode contract
  // (landing-experience.ts) and the FOCUS switcher (+ its stylesheet) — was
  // REMOVED from the landing, so those files left this frozen set with it.
  // The shared market reader stays frozen: the landing bands still read it.
  // The regeneration dropped exactly those six file hashes and moved one —
  // focus-landing.tsx (the switcher's import and mount removed) — and ZERO
  // namespace hashes: no copy moved. (page.tsx and the "/" surface-registry
  // entry still describe two arms in prose; they are covered by the
  // public-acquisition-route-landing-v1 owner waiver and are updated only
  // when that waiver is extended by the owner.)
  "app/[locale]/page.tsx",
  "lib/market/live-market-landing.ts",
  // Owner approval 2026-08-22: FOCUS is the RESTORED previous production
  // landing, so its composition and the original components it renders are
  // part of the landing render tree again.
  "app/[locale]/focus-landing/focus-landing.tsx",
  // Frozen design contract 2026-09-05, P1: the public entry (component + the
  // pure read-only hook into the conversation router) replaces the scripted
  // hero scenario at the top of the render tree.
  "components/marketing/public-entry.tsx",
  // Owner positioning 2026-10-21: the three ways under the promise.
  "components/marketing/landing-three-ways.tsx",
  "lib/marketing/public-entry.ts",
  "components/marketing/product-chain-band.tsx",
  "components/marketing/market-proof-band.tsx",
  "components/marketing/trust-band.tsx",
  "components/marketing/final-cta-band.tsx",
  // Window 6, 2026-09-06: the pure door registry the band renders from.
  "lib/marketing/public-doors.ts",
  // Work-world propagation, 2026-09-18: the product chain wears the shared
  // evidence diamond, so the shared grammar file joins the render tree and
  // is frozen with it — a later change to the primitives is a landing change
  // and must regenerate this baseline with its own note.
  "components/app/work-world/primitives.tsx",
  // 2026-09-23 (landing §22 + PUBLIC_LANDING_REAL_JOB_DISCOVERY): the two
  // bands #1609 added to the render tree WITHOUT freezing them, and the two
  // new ones — so every section the FOCUS landing actually renders is frozen.
  "components/marketing/starting-contexts-band.tsx",
  "components/marketing/public-market-map-band.tsx",
  "components/marketing/landing-primary-actions.tsx",
  "components/marketing/landing-open-jobs-band.tsx",
  // Owner decision 2026-09-29: the freeze was lifted for the ENTRY HERO
  // only; the new entry story is frozen with it as the new floor.
  // Owner directive 2026-09-29 ("realistic living worker hero"): the same
  // lifted scope — the entry hero only. The living worker hero and its data
  // builder are frozen with it as the new floor; the photographs themselves
  // and their manifest are media, regenerated by their script.
  // 2026-09-30, same lifted scope: the first real photographs showed the
  // person under the headline on a wide screen, so the photograph now starts
  // right of the words (md:left-[18%]) and the Player Card sits at the right
  // edge. The regeneration touched EXACTLY ONE hash — living-worker-hero.tsx.
  // 2026-09-30 (owner review of #1995: "direction approved, not accepted —
  // the card is too plain, the motion is a slideshow"): the photographs
  // became keyframes of a person-centred motion system and the card became
  // the Player Card with the person's own portrait. The regeneration touched
  // EXACTLY the two hero files and the three frozen `livingWorkerHero`
  // namespaces (one added line, `cardNote`); no other landing copy moved.
  // 2026-09-30 (owner review 2: "transitions still read as a slideshow; the
  // hero must react; the card must be a living professional identity"): one
  // clock and one face-anchored camera, pose bridges for the pairs whose pose
  // changes, pointer/hover/tap reactions, and the card's identity layers. The
  // regeneration touched EXACTLY the two hero files and the three frozen
  // `livingWorkerHero` namespaces (the card's `identity` and `cardSections`
  // copy); no other landing copy, navigation or structure moved.
  // 2026-09-30 (owner review 3, final polish): a pose change is a motion cut
  // (one body on screen, never a dissolve), and the Player Card became one
  // identity object — the person closed, the identity unfolding when open.
  // The regeneration touched EXACTLY ONE hash — living-worker-hero.tsx.
  // 2026-09-30 (owner visual direction: heads were cut): tight source frames
  // recomposed with safe space above the head (media), and a head-safety
  // rule in the camera so holding the face never pushes a head out of frame.
  // The regeneration touched EXACTLY ONE hash — living-worker-hero.tsx.
  // 2026-10-10 (owner directive, verbatim: "Pradinio puslapio mobilųjį CTA
  // sutvarkyk pagal jau patvirtintą vizualinę kryptį. Užšaldymo apsauga turi
  // saugoti patvirtintą dizainą, o ne amžinai blokuoti jo funkcionalumo
  // pataisymus. Keisk tik pagrįstai būtiną dalį."): on a phone the promise and
  // the primary doors now come BEFORE the photograph (flex order; desktop
  // untouched — the promise stays absolute over the picture). The first CTA
  // had been at ~1,035 px on 375x812. The regeneration touched EXACTLY ONE
  // hash — living-worker-hero.tsx; no copy, photograph or motion moved.
  // 2026-10-18 (owner directive, final product completion: "Išsaugok esamą
  // dizaino sistemą, bet pašalink nenuoseklumus"; the 2026-10-10 rule that the
  // freeze protects the approved design, not its defects): three defects seen
  // on production — a 56px two-tone seam between the header and the hero
  // (-mt-14 pt-14 on the section), the subline running past the 28% left
  // gradient onto bright frames (gradient 46%), and carousel controls with no
  // backdrop (the hero chips' own translucent pill). The regeneration touched
  // EXACTLY ONE hash — living-worker-hero.tsx; no copy, photograph, motion or
  // structure moved.
  "components/marketing/living-worker-hero.tsx",
  "lib/marketing/living-worker-hero.ts",
] as const;

/**
 * Top-level message namespaces the landing render tree reads. Frozen in the
 * locales that were active when the freeze started; newly activated locales
 * (nl/de) ADD these namespaces without changing the frozen ones.
 */
export const FROZEN_LANDING_NAMESPACES = [
  "livingMarketReview",
  "landing",
  "hero",
  "nav",
  "professions",
  "workEntryReview",
  "live",
  "landingJourney",
  "livingWorkerHero",
] as const;

export const FROZEN_LOCALES = ["lt", "en", "ru"] as const;

export type LandingFreezeSnapshot = {
  files: Record<string, string>;
  namespaces: Record<string, string>;
};

const sha256 = (input: string) =>
  createHash("sha256").update(input).digest("hex");

/** Hash file content with normalized line endings (git/OS independent). */
export function hashFile(webRoot: string, relPath: string): string {
  const raw = readFileSync(join(webRoot, relPath), "utf8");
  return sha256(raw.replace(/\r\n/g, "\n"));
}

/** Stable-stringify a JSON subtree (sorted keys at every level). */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Hash one landing namespace subtree of one locale's message catalog. */
export function hashNamespace(
  webRoot: string,
  locale: string,
  namespace: string,
): string {
  const catalog = JSON.parse(
    readFileSync(join(webRoot, "messages", `${locale}.json`), "utf8"),
  ) as Record<string, unknown>;
  return sha256(stableStringify(catalog[namespace] ?? null));
}

/** Compute the full current snapshot (same shape as the committed baseline). */
export function computeLandingFreezeSnapshot(
  webRoot: string,
): LandingFreezeSnapshot {
  const files: Record<string, string> = {};
  for (const rel of FROZEN_LANDING_FILES) {
    files[rel] = hashFile(webRoot, rel);
  }
  const namespaces: Record<string, string> = {};
  for (const locale of FROZEN_LOCALES) {
    for (const ns of FROZEN_LANDING_NAMESPACES) {
      namespaces[`${locale}.${ns}`] = hashNamespace(webRoot, locale, ns);
    }
  }
  return { files, namespaces };
}
