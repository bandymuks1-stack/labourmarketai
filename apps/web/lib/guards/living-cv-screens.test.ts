import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE LIVING CV SCREENS LEAK NOTHING (coordinator order 2026-11-23; owner decision 2026-12-02).
 *
 * Owner 2026-12-02: the screens use ONLY a synthetic profile, never a real worker's name, contact,
 * photo or identifier, and the walk checks that the Living CV shows the actual work history, hours,
 * competences and confirmed work evidence. `prod-living-cv-screens` therefore photographs only the
 * synthetic cast worker's OWN /cv, after writing its own synthetic entry and having the synthetic
 * employer confirm it. The repository is public and its artefacts are readable by any signed-in
 * GitHub user, so the rules are pinned here:
 *   - nobody else's CV, no organization page, no read grant: the worker's own /cv only;
 *   - the only writes are the synthetic worker's one journal entry and the synthetic employer's
 *     confirmation of it; the screens press nothing;
 *   - names are rewritten in every same-origin body BEFORE rendering, and a page that still holds
 *     one is a failure without a screenshot;
 *   - nothing that names a person or an organization reaches the log: no text locators, no text
 *     assertions, no console output, failures rethrown as the step name only;
 *   - the workflow publishes ONLY the two encrypted files, destroys the plaintext whatever
 *     happens, and publishes only images the manifest lists as privacy PASS;
 *   - owner 2026-11-23: every image has its OWN privacy gate (a failed gate generates no image and
 *     the others still run); at 375 px the layout check is never softened, and a layout FAIL is
 *     still delivered de-identified, marked FAIL with its cause, without blocking 1440 or 390;
 *   - only the coordinator's PUBLIC key is in the repository.
 */
const WEB = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(WEB, p), "utf8");
const spec = read("tests/e2e/prod-living-cv-screens.spec.ts");
const workflow = read("../../.github/workflows/prod-qa-walk.yml");
const key = read("tests/e2e/prod-living-cv-screens.public-key.txt");

function stepBlock(name: string): string {
  const at = workflow.indexOf(`- name: "${name}`);
  expect(at, name).toBeGreaterThan(-1);
  const next = workflow.indexOf("\n      - ", at + 1);
  return workflow.slice(at, next === -1 ? undefined : next);
}

const fnBody = (name: string): string => {
  const at = spec.indexOf(name);
  expect(at, name).toBeGreaterThan(-1);
  const next = spec.indexOf("\n}\n", at);
  return spec.slice(at, next);
};

describe("the walk writes only its own synthetic facts and prints no names", () => {
  it("writes only inside recordSyntheticWork and confirmAsEmployer; the screens press nothing", () => {
    const record = fnBody("async function recordSyntheticWork");
    const confirm = fnBody("async function confirmAsEmployer");
    const rest = spec.replace(record, "").replace(confirm, "");
    // A control, not a reading: "cv-confirmed-work" is a figure the walk reads.
    expect(rest).not.toMatch(/getByTestId\([^)]*(save|export|send|submit|confirm(?!ed)|delete|approve|decide)/i);
    expect(rest).not.toMatch(/\.click\(|\.fill\(|method: "(POST|PATCH|DELETE)"/);
    expect(spec).not.toMatch(/getByRole\(\s*["']button["']\s*,\s*\{\s*name/);
    // The entry: three presses of the journal's own form (understand, review, store).
    expect((record.match(/\.click\(/g) ?? []).length).toBe(3);
    // The confirmation: the review RPC, as the synthetic employer, approve only.
    expect(confirm).toMatch(/rpc\/review_journal_entry", syntheticToken\(CONFIRMER\)/);
    expect(confirm).toMatch(/p_decision: "approved"/);
    expect((spec.match(/method: "POST"/g) ?? []).length).toBe(1);
  });

  it("acts only as the allowlisted synthetic cast: the worker and its synthetic employer", () => {
    expect(spec).toMatch(/const WORKER = "worker";/);
    expect(spec).toMatch(/const CONFIRMER = "owner";/);
    expect(spec).toMatch(/\[WORKER\]: PROD_QA_SECOND_WORKER_EMAIL, \[CONFIRMER\]: PROD_QA_OWNER_EMAIL/);
    expect(spec).toMatch(/claims\.email !== SLOT_IDENTITY\[slot\]\) throw new Error\("not the synthetic identity"\)/);
    // Every browser context is the synthetic worker's own session.
    expect(spec.match(/context\(browser, [A-Z]+/g)).toEqual(["context(browser, WORKER", "context(browser, WORKER"]);
    // The identities are checked before anything is written or opened.
    const run = spec.slice(spec.indexOf('test("LCV.'));
    expect(run.indexOf("check the synthetic identities")).toBeGreaterThan(-1);
    expect(run.indexOf("check the synthetic identities")).toBeLessThan(run.indexOf("record the synthetic work"));
    expect(run.indexOf("check the synthetic identities")).toBeLessThan(run.indexOf("newPage("));
  });

  it("never matches or asserts page text and never logs", () => {
    expect(spec).not.toMatch(/hasText|getByText|toContainText|toHaveText|console\./);
  });

  it("rewrites bodies before rendering and checks the whole document before each screenshot", () => {
    expect(spec).toMatch(/ctx\.route\("\*\*\/\*"/);
    expect(spec).toMatch(/rewrite\(await res\.text\(\), p\)/);
    expect(spec).toMatch(/document\.documentElement\.outerHTML/);
    const shoot = spec.slice(spec.indexOf("async function shoot"), spec.indexOf("const SCREENS"));
    // Per image: mask, scan, and on a failed scan return BEFORE any screenshot.
    expect(shoot.indexOf("maskRendered(")).toBeGreaterThan(-1);
    expect(shoot.indexOf("maskRendered(")).toBeLessThan(shoot.indexOf("isClean("));
    const failBranch = shoot.slice(shoot.indexOf("if (!gate.clean)"), shoot.indexOf("const problems"));
    expect(failBranch).toMatch(/file: null, privacy: "FAIL"/);
    expect(failBranch).not.toMatch(/screenshot/);
    expect(shoot.indexOf("if (!gate.clean)")).toBeLessThan(shoot.indexOf("page.screenshot("));
    expect(spec).toMatch(/stripPngMetadata\(/);
  });

  it("masks free text in every visible text and field (owner condition 4) and fails closed", () => {
    // Names, contact data, personal codes and unknown capitalised words, through the Node-side masker.
    expect(spec).toMatch(/exposeBinding\("__lcvMask", \(_source, texts: string\[\]\) => texts\.map\(\(t\) => maskFreeText\(t, p, allow, "lt"\)\)\)/);
    expect(spec).toMatch(/createTreeWalker\(document\.body, NodeFilter\.SHOW_TEXT\)/);
    expect(spec).toMatch(/querySelectorAll<HTMLInputElement \| HTMLTextAreaElement>\("input, textarea"\)/);
    // The markup as sent, AND the visible text case-insensitively.
    expect(spec).toMatch(/leakCount\(html, p, false\) \+ leakCount\(visible, p, true\)/);
    // Each image stands alone: a failure is recorded and the next screen still runs.
    expect(spec).toMatch(/const attempt = async/);
    expect(spec).toMatch(/writeFileSync\(join\(OUT, "manifest\.json"\)/);
    const lib = read("lib/testing/living-cv-deidentify.ts");
    expect(lib).toMatch(/redactContactData\(out\)/);
    expect(lib).toMatch(/LT_NAME_ENDINGS/);
    // Street addresses with their house numbers (run 45401396990), applied inside maskFreeText.
    for (const suffix of ["straat", "laan", "weg", "gracht", "plein", "kade", "dreef", "singel", "gatvė", "ulica"]) {
      expect(lib, suffix).toContain(suffix);
    }
    const mask = lib.slice(lib.indexOf("export function maskFreeText"));
    expect(mask).toMatch(/for \(const re of ADDRESS_PATTERNS\) out = out\.replace\(re, MASK\)/);
    expect(lib).toMatch(/\[3-6\]\\d\{10\}/);
  });

  it("photographs ONLY the synthetic worker's own /cv; no grant, no other person, no organization page", () => {
    // Owner 2026-12-02: the earlier grant-based reads of real organizations are gone.
    expect(spec).not.toMatch(/my_history_read_grants_v1|organization_people|\/dashboard\/company\/|PROD_QA_LCV_WORKER_SLOT|"livingcv"/);
    expect(spec).not.toMatch(/workspace-chip|workspace-option/);
    const screensAt = spec.indexOf("const SCREENS = [");
    const screens = spec.slice(screensAt, spec.indexOf("] as const;", screensAt));
    const paths = [...screens.matchAll(/path: "([^"]+)"/g)].map((m) => m[1]);
    expect(paths).toEqual(["/cv?tab=overview", "/cv?tab=experience", "/cv?tab=reviews"]);
    expect(spec).toMatch(/await served\(view, s\.path, "premium-living-cv"\)/);
    // The hero renders on every tab; the document header sits inside the hidden experience panel.
    expect(spec).not.toMatch(/served\([^)]*"cv-document-header"\)/);
    expect(spec).toMatch(/const expected = VIEWPORTS\.length \* SCREENS\.length/);
    // A page not served to the synthetic worker (redirect, hidden, unreadable) is a FAIL without an image.
    expect(spec).toMatch(/redirected: the page was not served to the synthetic worker/);
    expect(spec).toMatch(/\[data-testid="cv-not-worker"\]/);
    // Its own name is pseudonymised; an organization that is not QA-SYNTHETIC is pseudonymised too.
    expect(spec).toContain("const SYNTHETIC_ORG = /^QA-SYNTHETIC\\b/;");
    expect(spec).toContain("if (SYNTHETIC_ORG.test(org)) keep.push(org);");
    expect(spec).toContain("else companies.push(...nameWords(org, copy));");
    expect(spec).toContain("buildPseudonyms(people, companies, keep)");
    // Names come from EVERY photographed block, confirmers, reviewers, referrers and counterparties too.
    expect(spec).toMatch(/for \(const s of SCREENS\) \{\n\s+await at\(`discover the names on \$\{s\.screen\}`/);
    for (const kind of ["confirmer", "reviewer", "referrer", "counterparty"]) expect(spec).toContain(`[data-testid*="${kind}"]`);
  });

  it("fails closed on unknown capitalised words, in texts and in alt, aria-label and title (privacy review)", () => {
    const shoot = spec.slice(spec.indexOf("async function shoot"), spec.indexOf("const SCREENS"));
    expect(shoot).toMatch(/if \(unknown > 0\) return fail\(`unknown capitalised words: \$\{unknown\}; no image generated; in \$\{hints\(where\)\}`\)/);
    expect(shoot).toContain("image discarded; in ${hints(late.where)}");
    // The reason says WHERE, as a FIXED hint only: a test id the source spells out, the static
    // prefix of a template id (`cv-skill-hours-${slug}` -> "cv-skill-hours-*"), a tag, or
    // "unlisted-testid". Never a slug, a key or a word of the page.
    expect(spec).toContain('closest("[data-testid]")?.getAttribute("data-testid")');
    const hint = fnBody("function hintOf");
    expect(hint).toContain('TEST_IDS.exact.has(tid) ? tid : prefix ? `${prefix}*` : "unlisted-testid"');
    expect(hint).toContain('/^[a-z][a-z0-9]*$/.test(where.slice(2)) ? where.slice(2) : "element"');
    expect(spec).not.toMatch(/where\.join\(/);
    expect(spec).toContain("texts.map((t) => unknownCapitalisedCount(t, p, known, \"lt\"))");
    expect(shoot.indexOf("if (unknown > 0)")).toBeLessThan(shoot.indexOf("page.screenshot("));
    expect(spec).toContain('const TEXT_ATTRIBUTES = ["alt", "aria-label", "title", "placeholder"] as const;');
    expect(spec).toMatch(/exposeBinding\("__lcvUnknown"/);
    expect(spec).toContain("unknownCapitalisedCount(t, p, known, \"lt\")");
    // The attributes are masked too, and the portrait's initials read "D1".
    expect(spec).toContain("attributed.forEach((a, i) => a.el.setAttribute(a.name,");
    expect(spec).toContain('el.textContent = "D1";');
  });

  it("re-scans after the capture and discards an image whose page is not clean (privacy review)", () => {
    const shoot = spec.slice(spec.indexOf("async function shoot"), spec.indexOf("const SCREENS"));
    const shot = shoot.indexOf("page.screenshot(");
    const rescan = shoot.indexOf("const after = await isClean(page, p);");
    const write = shoot.indexOf("writeFileSync(join(OUT, file)");
    expect(rescan).toBeGreaterThan(shot);
    expect(write).toBeGreaterThan(rescan);
    expect(shoot).toMatch(/if \(late\.unknown > 0 \|\| !after\.clean\) return fail\(/);
  });

  it("never writes twice and never grows without bound (privacy review)", () => {
    expect(spec).toContain('test.describe.configure({ mode: "serial", retries: 0 });');
    expect(spec).toContain("const ENTRY_CAP = 30;");
    expect(spec).toContain("EACH DISPATCH ADDS ONE SYNTHETIC 6 h JOURNAL ENTRY");
    const run = spec.slice(spec.indexOf('test("LCV.'));
    const cap = run.indexOf("if (held >= ENTRY_CAP)");
    expect(cap).toBeGreaterThan(run.indexOf("walkEntries(workerToken)"));
    expect(cap).toBeLessThan(run.indexOf("recordSyntheticWork(page)"));
    expect(spec).toContain('fact("cap reached — owner cleanup", false');
    // Nothing is ever deleted.
    expect(spec).not.toMatch(/method: "DELETE"|deleted_at: |soft_delete/);
  });

  it("checks the CV against the walk's own synthetic facts (owner 2026-12-02)", () => {
    const facts = fnBody("function factsOf");
    for (const name of [
      "entry stored with its hours",
      "work history: one more journal entry",
      "hours (decision 0025): every hour once",
      "hours (decision 0025): a confirmation adds no hours",
      "confirmed evidence: one more confirmed entry",
      "hours on the CV: the same decision-0025 total",
      "work history: the employer's line changed with this entry and stands confirmed",
      "competences: this entry backs an evidence-backed skill",
    ]) {
      expect(facts, name).toContain(`"${name}"`);
    }
    // The decision-0025 figure: work in numbers renders deriveProfessionalExperience's total, and the
    // CV must show the same total, formatted exactly as the page formats it.
    expect(spec).toContain('getByTestId("wi-experience-total")');
    expect(spec).toContain('getAttribute("data-hours")');
    expect(spec).toContain('formatDuration(roundHours(h), "hours", durationLocale(LOCALE), { splitFractions: false })');
    expect(facts).toContain("const expectedTotal = cvHours(after.total);");
    // No vacuous pass: exactly 6 h, none of it listed as not counted; deltas or this run's own entry.
    expect(facts).toContain("near(grew, ENTRY_HOURS) && near(notCountedGrew, 0)");
    expect(facts).toContain("before.employerRecorded !== recorded.employerRecorded");
    expect(facts).toContain("cv.entryBacksSkill");
    // The overview map is bounded (six skills, six work examples), so the entry is also checked on
    // the full register: one of ITS OWN linked skills (journal_entry_skills) in the journal or
    // confirmed tier with recorded time. Never "any skill": the entry's own link must exist.
    expect(spec).toContain("/rest/v1/journal_entry_skills?select=skills(slug)&journal_entry_id=eq.");
    // THIS entry, not earlier walks' links: the register is read BEFORE the entry is written and
    // after its confirmation; the linked skill must have one more entry and (0, ENTRY_HOURS] h more.
    const run = spec.slice(spec.indexOf('test("LCV.'));
    expect(run.indexOf("skillRegister(page)")).toBeGreaterThan(-1);
    expect(run.indexOf("skillRegister(page)")).toBeLessThan(run.indexOf("recordSyntheticWork(page)"));
    const reading = fnBody("async function cvReading");
    expect(reading).toContain("const after = await skillRegister(page);");
    expect(reading).toContain('(a.tier === "confirmed" || a.tier === "evidence") && a.entries === b.entries + 1 && grew > 0.004 && grew <= ENTRY_HOURS + 0.01');
    expect(reading).toContain("if (entrySlugs.length > 0) {");
    expect(reading).toContain("const entryBacksSkill = entryOnMap || entrySkillsGrew >= 1;");
    const cvPage = read("app/[locale]/cv/page.tsx");
    for (const attr of ["data-skill-slug={slug ?? undefined}", "data-entries={facts?.entries ?? 0}", "data-hours={hours}", "data-shared-hours={involvedHours}"]) {
      expect(cvPage, attr).toContain(attr);
    }
    expect(facts).toContain("cv.evidencedSkills >= 1");
    expect(spec).toContain("connection:${encodeURIComponent(`entry:${entryId}`)}");
    const page = read("app/[locale]/cv/page.tsx");
    expect(page).toContain('formatDuration(roundHours(h), "hours", durationLocale(locale), { splitFractions: false })');
    // The chart's figure: the ledger total, or the same range every surface shows.
    expect(page).toContain('totalValue={hoursRangeText(experience?.hours?.range?.min, experience?.ledger.total ?? 0, premiumHours, " – ")}');
    expect(page).toContain("total={experience?.hours !== null ? experience?.ledger.total ?? 0 : 0}");
    const scale = read("components/app/work-in-numbers/experience-scale.tsx");
    expect(scale).toContain("const experience = deriveProfessionalExperience(");
    expect(scale).toContain('"data-hours": total.total');
    // A failed fact fails the walk and is reported by name and numbers only.
    expect(spec).toContain("failedFacts.length > 0 || failed.length > 0");
    expect(spec).toContain("JSON.stringify({ expected, screens: results, facts }");
  });

  it("loads no stored photos or documents", () => {
    expect(spec).toMatch(/type === "image" \|\| type === "media"/);
    expect(spec).toMatch(/return route\.abort\(\)/);
  });

  it("photographs 1440, 390 and 375 px; at 375 px every overflow or hidden block is a FAIL with its cause", () => {
    expect(spec).toMatch(/key: "1440"/);
    expect(spec).toMatch(/key: "390"/);
    expect(spec).toMatch(/key: "375", options: \{ viewport: \{ width: 375/);
    const layout = spec.slice(spec.indexOf("async function layoutProblems"), spec.indexOf("interface ScreenResult"));
    expect(layout).toMatch(/page scrolls sideways/);
    expect(layout).toMatch(/reaches past the right edge/);
    expect(layout).toMatch(/starts past the left edge/);
    expect(layout).toMatch(/hides content/);
    // The cause names the element by tag, test id, id or class: never its text.
    expect(layout).not.toMatch(/innerText|textContent/);
    // A layout FAIL still delivers the de-identified image.
    const shoot = spec.slice(spec.indexOf("async function shoot"), spec.indexOf("const SCREENS"));
    expect(shoot.indexOf("layoutProblems(")).toBeLessThan(shoot.indexOf("page.screenshot("));
    expect(shoot).toMatch(/status: problems\.length \? "FAIL" : "PASS"/);
  });

  it("writes the screens only outside the repository", () => {
    expect(spec).toMatch(/PROD_QA_LCV_DIR must be an absolute directory outside the repository/);
  });
});

describe("the workflow publishes only ciphertext", () => {
  it("encrypts with a random key and the coordinator's public key, and destroys the plaintext", () => {
    const enc = stepBlock("Living CV screens: encrypt, then destroy the plaintext");
    expect(enc).toMatch(/if: always\(\) && needs\.debounce\.outputs\.spec == 'living-cv-screens'/);
    expect(enc).toMatch(/trap destroy EXIT/);
    expect(enc).toMatch(/shred -u/);
    expect(enc).toMatch(/no manifest/);
    // The check is a single-quoted `node -e` script: an apostrophe inside ends the shell quote and
    // turns the next word into the manifest directory (run 47020626872: ENOENT own/manifest.json).
    const scripts = enc.split("node -e '").slice(1);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) expect(script.slice(script.indexOf("'"))).toMatch(/^' "\$LCV_DIR"/);
    expect(scripts[0]!.slice(scripts[0]!.indexOf("'"))).toMatch(/^' "\$LCV_DIR" >> "\$GITHUB_STEP_SUMMARY"/);
    expect(enc).toMatch(/s\.privacy === "PASS" && s\.file/);
    expect(enc).toMatch(/m\.expected === 9 && m\.screens\.length === m\.expected/);
    expect(enc).toMatch(/!ok \|\| stray\.length > 0/);
    expect(enc).toMatch(/zip -q -X "\$LCV_TMP\/lcv\.zip" manifest\.json/);
    expect(enc).toMatch(/openssl rand -hex 32/);
    expect(enc).toMatch(/openssl enc -aes-256-cbc -pbkdf2 -salt/);
    expect(enc).toMatch(/openssl pkeyutl -encrypt -pubin -inkey "\$LCV_PUBKEY"/);
    expect(enc).not.toMatch(/upload-artifact/);
  });

  it("uploads exactly the two encrypted files", () => {
    const up = stepBlock("Living CV screens: upload the two encrypted files only");
    expect(up).toMatch(/if: always\(\) && steps\.lcv\.outputs\.encrypted == 'true'/);
    const paths = up.slice(up.indexOf("path: |")).split("\n").slice(1).map((l) => l.trim()).filter((l) => l.startsWith("${{"));
    expect(paths).toEqual(["${{ runner.temp }}/lcv-out/lcv.zip.enc", "${{ runner.temp }}/lcv-out/lcv.key.enc"]);
    expect(up).not.toMatch(/\.png|lcv\.zip\s*$|lcv\.key\s*$/m);
    // Its artifact name never equals the result upload's `prod-qa-<spec>-<run_id>` for this
    // spec: a duplicate name answers 409 and drops the result (runs 47033624726, 47334236258).
    const name = /^\s*name: (.+)$/m.exec(up.slice(up.indexOf("with:")))?.[1]?.trim();
    expect(name).toBe("prod-qa-living-cv-screens-encrypted-${{ github.run_id }}");
    const resultNames = [...workflow.matchAll(/^\s*name: (prod-qa-\$\{\{ needs\.debounce\.outputs\.spec \}\}-.+)$/gm)].map((m) =>
      m[1]!.trim().replace("${{ needs.debounce.outputs.spec }}", "living-cv-screens"),
    );
    expect(resultNames.length).toBeGreaterThan(0);
    expect(resultNames).not.toContain(name);
  });

  it("the screens never reach the ordinary result upload", () => {
    const result = workflow.slice(workflow.indexOf("- name: Upload result"));
    expect(result.slice(0, result.indexOf("\n      - "))).not.toMatch(/lcv|\.png|\.enc/);
  });

  it("runs only as a one-shot pair, never as a plan pair that re-runs after a deploy", () => {
    const tick = read("../../.github/workflows/launch-readiness-walks.yml");
    const plan = tick.slice(tick.indexOf('PLAN="'), tick.indexOf('"', tick.indexOf('PLAN="') + 6));
    expect(plan).not.toMatch(/living-cv-screens/);
    expect(tick).toMatch(/ONE-SHOT pairs/);
    expect(tick).toMatch(/settled by ONE run after ONCE_START that reached production/);
    // The plan cap never blocks the one-shot pair, and the pair is not counted as a plan walk.
    expect(tick.indexOf("One-shot pairs first")).toBeLessThan(tick.indexOf("today's cap reached"));
  });

  it("no account is created and the read-grant account is no longer minted for the walk", () => {
    const prov = read("../../.github/workflows/prod-qa-fresh-provision.yml");
    expect(prov).toMatch(/OWNER-DISPATCH ONLY/);
    // Owner 2026-12-02: the screens use the synthetic cast, minted by every walk run.
    expect(workflow).not.toMatch(/mint_existing "qa\.livingcv\+read1@labourmarket\.ai"/);
    expect(workflow).not.toMatch(/PROD_QA_LCV_WORKER_SLOT/);
    expect(workflow).toMatch(/mint "qa\.worker\+multiw@labourmarket\.ai"\s+worker/);
    expect(workflow).toMatch(/mint "qa\.owner\+multiw@labourmarket\.ai"\s+owner/);
  });

  it("a failure names one fixed cause from the walk's own vocabulary, never the error's text", () => {
    const atFn = spec.slice(spec.indexOf("async function at<T>"), spec.indexOf("async function context"));
    expect(atFn).toMatch(/\(\$\{causeOf\(e\)\}\)/);
    expect(atFn).not.toMatch(/\.message/);
    const cause = spec.slice(spec.indexOf("function causeOf"), spec.indexOf("async function at<T>"));
    // Every branch returns a literal from CAUSES; the message is only compared, never returned
    // except where it equals a fixed literal.
    expect(cause).toMatch(/return "other";/);
    expect(spec).toMatch(/"redirected to onboarding"/);
    expect(spec).toMatch(/redirected: onboarding/);
    expect(spec).toMatch(/reasons: \[`not generated: \$\{causeOf\(e\)\} \(\$\{step\}\)`\]/);
  });

  it("the account is provisioned past onboarding, touching only onboarded_at and only when empty", () => {
    const prov = read("scripts/prod-qa-provision.ts");
    const fn = prov.slice(prov.indexOf("async function markLivingCvOnboarded"), prov.indexOf("function fail("));
    expect(fn).toMatch(/\.from\("profiles"\)/);
    expect(fn).toMatch(/\.update\(\{ onboarded_at: new Date\(\)\.toISOString\(\) \}\)/);
    expect(fn).toMatch(/\.is\("onboarded_at", null\)/);
    // Called for this account only: after creating it, and for an earlier provision of it.
    expect(prov).toMatch(/if \(target\.email === PROD_QA_LIVING_CV_EMAIL\) await markLivingCvOnboarded\(admin, data\.user\.id\)/);
    expect(prov).toMatch(/if \(target\.email === PROD_QA_LIVING_CV_EMAIL\) \{\n\s+await markLivingCvOnboarded\(admin, existing\.id\)/);
    expect((prov.match(/markLivingCvOnboarded\(/g) ?? []).length).toBe(3);
  });

  it("only a public key is committed", () => {
    expect(key).toMatch(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/);
    expect(key).not.toMatch(/PRIVATE/);
  });
});
