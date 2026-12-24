import { expect, test, type Page } from "@playwright/test";

import { WORK_CARD_PARTIAL_STAMP_AVAILABLE } from "../../lib/worker/work-card-state";
import { WORKER_SPOKEN_LANGUAGES_WIDENED } from "../../lib/worker/worker-languages-model";
import { BASE, PASSWORD, isolatedStack, lit, sql, userId } from "./isolated-web-a-helpers";

/**
 * THE PARTNER CANDIDATE PATH, END TO END — from a partner's questionnaire
 * referral to a filled Living CV (owner order 2026-12-02), on the THROWAWAY
 * local stack of signup-isolated.yml (synthetic people only), in Chromium:
 *
 *   RL-1 a partner referral arrives through the REAL door
 *        (`POST /api/referrals/external/v1`, the source's own machine secret,
 *        a throwaway value the job generates) and becomes ONE invitation with
 *        the declared context;
 *   RL-2 the person opens the link and registers through it (the addressed
 *        form names the invited address and asks for a password only;
 *        registering accepts the invitation), is offered the declared trade in
 *        onboarding (never pre-selected), and onboarding returns them to it;
 *   RL-3 on the invitation they confirm a trade, a skill and a language and
 *        reject a sector: the confirmed lines are written to the profile and
 *        stamped applied, the rejected one writes nothing. Owner decisions
 *        2026-12-02: a confirmed country to work in is added to
 *        `workers.preferred_countries` without stamping the whole card as
 *        confirmed (once the card's partial save is applied; until then it is
 *        recorded and shown as not added yet); the declared residence, years
 *        of experience and work status are shown and decided, and the
 *        residence country onboarding already set is NOT overwritten; years
 *        are never written (decision 0025); a language the database does not
 *        admit yet (Turkish) is recorded, not written; every confirmed line
 *        says what it did to the profile;
 *   RL-4 the Living CV shows the confirmed trade, skill and language, and the
 *        profile has nothing left to review.
 *
 * Nothing here is a production write: the stack, the secret and the people
 * die with the job. Result class: PASS_CI_ONLY, never LIVE_VERIFIED.
 * Screenshots: test-results/referral-living-cv/ (kept as a CI artifact).
 */

test.skip(!isolatedStack(), "local stack only (SIGNUP_ISOLATED=1, app and Supabase on 127.0.0.1)");
test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const RUN = Date.now().toString(36);
const PERSON = `rl-person-${RUN}@example.test`;
const PERSON_NAME = "Synthetic Referral Person";
const LEAD = `lead_synthetic_${RUN}`;
/** A skill the lexicon does not fold into a catalogue name, so the CV shows
 *  the words exactly as confirmed. */
const SKILL = `Synthetic referral skill ${RUN}`;
const SHOTS = "test-results/referral-living-cv";
/** The source's secret in this job only (signup-isolated.yml generates it). */
const SECRET = (process.env.EXTERNAL_REFERRAL_TOKEN_NONSTOP ?? "").trim();

const state = { invitePath: "", invitationId: "" };

test("RL-1. a partner referral through the real door becomes one invitation with the declared context", async ({ request }) => {
  expect(SECRET.length, "the job sets a throwaway EXTERNAL_REFERRAL_TOKEN_NONSTOP").toBeGreaterThanOrEqual(32);
  const res = await request.post(`${BASE}/api/referrals/external/v1`, {
    headers: {
      "x-referral-source": "nonstop",
      authorization: `Bearer ${SECRET}`,
      "content-type": "application/json",
    },
    data: {
      v: 1,
      kind: "NONSTOP_WORKER_REFERRAL",
      leadId: LEAD,
      locale: "en",
      worker: {
        subjectType: "INDIVIDUAL_WORKER",
        professions: [{ id: "welder", raw: "Welder" }],
        sectors: ["construction"],
        skills: [SKILL],
        yearsClaimed: 6,
        languages: ["English", "Turkish"],
        residenceCountry: "Istanbul, Turkey",
        workStatus: "TEMPORARY_PROTECTION",
        destinations: ["Germany"],
        contact: { name: PERSON_NAME, email: PERSON },
      },
      consent: {
        given: true,
        text: "Synthetic consent text for the isolated walk.",
        version: "worker-broader-search-v1",
      },
      requests: ["WORKER_PROFILE"],
    },
  });
  expect(res.status(), "the door stores the referral").toBe(201);
  const body = (await res.json()) as { ok: boolean; outcome: string; invitationId: string; inviteUrl: string };
  expect(body.outcome).toBe("created");
  expect(body.inviteUrl, "the door returns the person's link").toMatch(/\/en\/invite\//);
  state.invitationId = body.invitationId;
  state.invitePath = new URL(body.inviteUrl).pathname;

  const [row] = sql<{ n: number; slug: string | null; email: string | null }>(
    `select count(*) over ()::int as n, external_source_slug as slug, invited_email as email
       from public.invitations where id = ${lit(state.invitationId)}`,
  );
  expect(row?.n, "one invitation").toBe(1);
  expect(row?.slug).toBe("nonstop");
  expect(row?.email).toBe(PERSON);
});

async function decide(page: Page, key: string, act: "accept" | "reject"): Promise<void> {
  const row = page.getByTestId(`referral-item-${key}`);
  await expect(row).toHaveAttribute("data-decision", "undecided", { timeout: 30_000 });
  await row.getByTestId(act === "accept" ? "referral-accept" : "referral-reject").click();
  await expect(row).toHaveAttribute("data-decision", act === "accept" ? "accepted" : "rejected", { timeout: 30_000 });
}

test("RL-2 + RL-3. registering through the link accepts it; the confirmed lines reach the profile", async ({ browser }) => {
  const p = await (await browser.newContext({ timezoneId: "UTC", viewport: { width: 1280, height: 900 } })).newPage();
  await p.goto(`${BASE}${state.invitePath}`);
  await expect(p.getByTestId("invite-source")).toContainText("Nonstop Group");
  await p.screenshot({ path: `${SHOTS}/1-invitation.png`, fullPage: true });
  await p.getByTestId("invite-register").click();
  await p.waitForURL(/\/en\/auth\/signup/, { timeout: 30_000 });
  // An ADDRESSED invitation: the form names the invited address (masked,
  // read-only) instead of asking for it, and asks for a password only.
  const invited = p.locator('input[name="invited-address"]');
  await expect(invited, "the sign-up form carries the invited address").toBeVisible({ timeout: 30_000 });
  await expect(invited).not.toBeEditable();
  await expect(p.locator('input[name="confirm_password"]')).toHaveCount(0);
  await p.locator('input[name="password"]').fill(PASSWORD);
  await p.locator('form button[type="submit"]').click();
  await p.waitForURL(/\/en\/onboarding/, { timeout: 60_000 });

  // A partner referral implies a worker: no role question. The declared trade
  // is OFFERED, never pre-selected — the person confirms it in the review.
  await expect(p.getByTestId("onboarding-display-name")).toBeVisible({ timeout: 30_000 });
  await expect(p.getByTestId("onboarding-declared-suggestions")).toContainText("Welder");
  await expect(p.getByTestId("onboarding-profession-chosen")).toHaveCount(0);
  await p.screenshot({ path: `${SHOTS}/2-onboarding.png`, fullPage: true });
  await p.getByTestId("onboarding-display-name").fill(PERSON_NAME);
  await p.getByTestId("onboarding-country").click();
  await p.getByRole("option", { name: /Lithuania/ }).first().click();
  await p.getByTestId("onboarding-submit").click();

  // Onboarding returns the person to the invitation they accepted, where the
  // review is offered at once.
  await p.waitForURL(/\/en\/invite\//, { timeout: 60_000 });
  await expect(p.getByTestId("invite-accepted-by-you")).toBeVisible({ timeout: 30_000 });
  const review = p.getByTestId("referral-context-review");
  await expect(review).toBeVisible();
  await expect(p.getByTestId("referral-item-professions:0").getByTestId("referral-accept-trades")).toContainText("Welder");
  await p.screenshot({ path: `${SHOTS}/3-review.png`, fullPage: true });

  await decide(p, "professions:0", "accept");
  await decide(p, "skills:0", "accept");
  const lang = p.getByTestId("referral-item-languages:0");
  await lang.getByTestId("referral-accept").click();
  await lang.getByTestId("referral-language-level").selectOption("B2");
  await lang.getByTestId("referral-language-save").click();
  await expect(lang).toHaveAttribute("data-decision", "accepted", { timeout: 30_000 });
  await decide(p, "sectors:0", "reject");
  // Owner decisions 2026-12-02: the new lines, as the person reads them.
  await expect(p.getByTestId("referral-item-experience:0")).toContainText("6");
  await expect(p.getByTestId("referral-item-residence:0")).toContainText("Istanbul");
  await expect(p.getByTestId("referral-item-work_status:0")).toContainText("Temporary protection");
  await expect(p.getByTestId("referral-item-destinations:0")).toContainText("Germany");
  const personIdEarly = await userId(PERSON);
  const [before] = sql<{ confirmed: string | null }>(
    `select work_card_confirmed_at::text as confirmed from public.workers where profile_id = ${lit(personIdEarly)}`,
  );
  await decide(p, "destinations:0", "accept");
  await decide(p, "residence:0", "accept");
  await decide(p, "experience:0", "accept");
  // Each confirmed line says what it did to the profile.
  const result = (key: string) => p.getByTestId(`referral-item-${key}`).getByTestId("referral-item-result");
  await expect(result("destinations:0")).toHaveAttribute("data-result", WORK_CARD_PARTIAL_STAMP_AVAILABLE ? "added" : "pending");
  await expect(result("residence:0")).toHaveAttribute("data-result", WORK_CARD_PARTIAL_STAMP_AVAILABLE ? "kept" : "pending");
  await expect(result("experience:0")).toHaveAttribute("data-result", "not_added");
  await decide(p, "work_status:0", "accept");
  const turkish = p.getByTestId("referral-item-languages:1");
  await turkish.getByTestId("referral-accept").click();
  await turkish.getByTestId("referral-language-level").selectOption("B1");
  await turkish.getByTestId("referral-language-save").click();
  await expect(turkish).toHaveAttribute("data-decision", "accepted", { timeout: 30_000 });
  await expect(p.getByTestId("referral-review-failed")).toHaveCount(0);
  await p.screenshot({ path: `${SHOTS}/4-decided.png`, fullPage: true });

  const personId = await userId(PERSON);
  const [accepted] = sql<{ n: number }>(
    `select count(*)::int as n from public.invitation_acceptances
      where invitation_id = ${lit(state.invitationId)} and profile_id = ${lit(personId)} and decision = 'accepted'`,
  );
  expect(accepted?.n, "the person accepted the partner's invitation").toBe(1);
  const professions = sql<{ slug: string }>(
    `select pr.slug from public.worker_professions wp
       join public.workers w on w.id = wp.worker_id
       join public.professions pr on pr.id = wp.profession_id
      where w.profile_id = ${lit(personId)}`,
  ).map((r) => r.slug);
  expect(professions, "the confirmed trade is on the profile").toContain("welder");
  const claims = sql<{ label: string }>(
    `select label from public.profile_skill_claims where profile_id = ${lit(personId)}`,
  ).map((r) => r.label);
  expect(claims, "the confirmed skill is on the profile").toContain(SKILL);
  const langs = sql<{ lang: string; level: string }>(
    `select wl.lang, wl.level from public.worker_languages wl
       join public.workers w on w.id = wl.worker_id
      where w.profile_id = ${lit(personId)}`,
  );
  expect(langs, "the confirmed language is on the profile, at the chosen level").toContainEqual({ lang: "en", level: "B2" });
  const [review_] = sql<{ review: Record<string, { decision: string; applied_at?: string }> }>(
    `select context_review as review from public.invitation_acceptances
      where invitation_id = ${lit(state.invitationId)} and profile_id = ${lit(personId)}`,
  );
  const r = review_?.review ?? {};
  for (const key of ["professions:0", "skills:0", "languages:0"]) {
    expect(r[key]?.decision, key).toBe("accepted");
    expect(r[key]?.applied_at, `${key} reached the profile`).toBeTruthy();
  }
  expect(r["sectors:0"]?.decision).toBe("rejected");
  expect(r["sectors:0"]?.applied_at, "a rejected line writes nothing").toBeFalsy();

  // The work card: the confirmed country to work in is added; the residence
  // country onboarding set (Lithuania) is the person's own and stays.
  const [card] = sql<{
    residence: string | null;
    countries: string[] | null;
    years: number | null;
    confirmed: string | null;
  }>(
    `select current_location_country as residence, preferred_countries as countries, experience_years as years,
            work_card_confirmed_at::text as confirmed
       from public.workers where profile_id = ${lit(personId)}`,
  );
  if (WORK_CARD_PARTIAL_STAMP_AVAILABLE) {
    expect(card?.countries ?? [], "the confirmed country to work in is on the profile").toContain("DE");
    expect(r["destinations:0"]?.applied_at, "destinations:0 reached the profile").toBeTruthy();
  } else {
    expect(card?.countries ?? [], "no card write before the owner's migration").not.toContain("DE");
    expect(r["destinations:0"]?.applied_at).toBeFalsy();
  }
  // A partial confirmation never stamps the whole card as confirmed.
  expect(card?.confirmed ?? null, "the card's confirmation date is untouched").toBe(before?.confirmed ?? null);
  expect(card?.residence, "a residence country the profile holds is never overwritten").toBe("LT");
  expect(card?.years, "years of experience are never written (decision 0025)").toBeNull();
  for (const key of ["residence:0", "experience:0", "work_status:0"]) {
    expect(r[key]?.decision, key).toBe("accepted");
    expect(r[key]?.applied_at, `${key} is recorded, not written`).toBeFalsy();
  }
  // Turkish is recorded either way; it reaches the profile only once the
  // owner's migration is applied and the widening is switched on.
  expect(r["languages:1"]?.decision).toBe("accepted");
  if (WORKER_SPOKEN_LANGUAGES_WIDENED) {
    expect(langs).toContainEqual({ lang: "tr", level: "B1" });
  } else {
    expect(langs.map((l) => l.lang), "Turkish waits for the owner's migration").not.toContain("tr");
    expect(r["languages:1"]?.applied_at).toBeFalsy();
  }

  // RL-4: the Living CV.
  await p.goto(`${BASE}/en/cv`);
  await expect(p.getByTestId("premium-cv-professions")).toContainText("Welder", { timeout: 60_000 });
  await expect(p.getByTestId("premium-cv-languages")).toContainText("EN");
  await p.screenshot({ path: `${SHOTS}/5-living-cv.png`, fullPage: true });
  await p.goto(`${BASE}/en/cv?tab=experience`);
  await expect(p.getByRole("main").getByTestId("cv-skills").getByText(SKILL, { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 60_000,
  });
  await p.screenshot({ path: `${SHOTS}/6-living-cv-skills.png`, fullPage: true });

  // Every line is answered: the profile offers nothing more to review.
  await p.goto(`${BASE}/en/dashboard/profile`);
  await expect(p.getByTestId("profile-tabs")).toBeVisible({ timeout: 60_000 });
  await expect(p.getByTestId("profile-referral-review")).toHaveCount(0);
});
