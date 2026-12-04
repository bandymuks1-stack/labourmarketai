import { describe, expect, it } from "vitest";

import { countryReadinessInputSchema } from "@/lib/ai/registry/agents/country-readiness";
import { getRequirements, READINESS_COUNTRIES, READINESS_SCOPES } from "./index";
import {
  acceptCountryReading,
  introducesNumbers,
  stepMatchesRow,
  buildCountryReadingPayload,
  type CountryReadingPayload,
} from "./readiness-reading";

/**
 * Registry row 10.11 (owner decision 2026-10-25): the two deterministic walls
 * around the `country_readiness` reading — what may leave, and what may be
 * shown. The matrix is the answer; these pin that the reading can neither
 * carry a person out nor bring an invented requirement back in.
 */

const explain = (key: string) => `statement for ${key}`;

function payload(): CountryReadingPayload {
  const p = buildCountryReadingPayload("NL", "worker_posted", explain);
  if (!p) throw new Error("NL worker_posted has researched rows");
  return p;
}

function envelopeFor(p: CountryReadingPayload, override: Record<string, unknown> = {}) {
  const refs = p.sourceRecords.map((r) => r.ref);
  // Strict mode: a step closely restates its one row — here, word for word.
  const statements = new Map(p.sourceRecords.map((r) => [r.ref, r.statement] as const));
  return {
    suggestion: true,
    agent: "country_readiness",
    confidence: "medium",
    evidence_refs: refs.map((ref) => ({ source: "country_readiness_matrix", ref })),
    missing_information: [],
    needs_human_review: true,
    blocked_claims: [],
    data: {
      summary: "Posted to the Netherlands: the A1 and the notification come first.",
      steps: refs.map((ref) => ({ ref, step: statements.get(ref)! })),
      needs_legal_review: false,
      limitations: ["Not legal advice."],
      ...override,
    },
  };
}

describe("what leaves: matrix rows only", () => {
  it("every researched country × scope builds a payload the strict agent schema accepts", () => {
    for (const country of READINESS_COUNTRIES) {
      for (const scope of READINESS_SCOPES) {
        const p = buildCountryReadingPayload(country, scope, explain);
        expect(p, `${country}/${scope}`).not.toBeNull();
        expect(countryReadinessInputSchema.safeParse(p).success, `${country}/${scope}`).toBe(true);
      }
    }
  });

  it("carries exactly the scope's rows, keyed by the matrix key, with the page's own statement", () => {
    const p = payload();
    const rows = getRequirements("NL", "worker_posted");
    expect(p.sourceRecords.map((r) => r.ref)).toEqual([...new Set(rows.map((r) => r.key))]);
    for (const rec of p.sourceRecords) {
      const row = rows.find((r) => r.key === rec.ref)!;
      expect(rec.statement).toBe(`statement for ${row.explanationKey}`);
      expect(rec.grade).toBe(row.confidence);
      expect(rec.source).toBe(row.sourceTitle);
    }
  });

  it("names no person and no identifier — only matrix fields travel", () => {
    const p = payload();
    expect(Object.keys(p).sort()).toEqual(["country", "scope", "sourceRecords"]);
    for (const rec of p.sourceRecords) {
      expect(Object.keys(rec).sort()).toEqual(
        ["grade", "level", "ref", "risk", "source", "statement"].sort(),
      );
    }
  });

  it("an unresearched country is no payload at all — never a neighbour's rows", () => {
    expect(buildCountryReadingPayload("US", "worker_solo", explain)).toBeNull();
    expect(buildCountryReadingPayload("ZZ", "company_hiring", explain)).toBeNull();
  });

  it("accepts a lower-case country code the route may carry", () => {
    expect(buildCountryReadingPayload("nl", "worker_posted", explain)?.country).toBe("NL");
  });
});

describe("what is shown: every citation names a row that was sent", () => {
  it("a fully cited reading is accepted, and each step's source comes from the MATRIX", () => {
    const p = payload();
    const v = acceptCountryReading(envelopeFor(p), p);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const rows = getRequirements("NL", "worker_posted");
    for (const s of v.reading.steps) {
      const row = rows.find((r) => r.key === s.ref)!;
      expect(s.sourceUrl).toBe(row.sourceUrl);
      expect(s.sourceTitle).toBe(row.sourceTitle);
      expect(s.needsLegalCheck).toBe(row.confidence === "needs_legal_review");
    }
  });

  it("ONE invented step ref voids the whole reading", () => {
    const p = payload();
    const env = envelopeFor(p);
    env.data.steps = [...env.data.steps, { ref: "work_permit_fast_track", step: "made up" }];
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });

  it("an evidence ref outside the payload voids it too", () => {
    const p = payload();
    const env = { ...envelopeFor(p), evidence_refs: [{ source: "web", ref: "some-blog" }] };
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });

  it("a ref from ANOTHER scope of the same country is not a citation of this one", () => {
    const p = payload();
    const sent = new Set(p.sourceRecords.map((r) => r.ref));
    const otherScope = getRequirements("NL", "company_hiring").find((r) => !sent.has(r.key));
    expect(otherScope, "fixture: company_hiring has a key worker_posted lacks").toBeDefined();
    const env = envelopeFor(p);
    env.data.steps = [{ ref: otherScope!.key, step: "x" }];
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });

  it("the matrix's legal-review grade wins: the model may add the flag, never remove it", () => {
    const p = payload();
    const matrixFlags = p.sourceRecords.some((r) => r.grade === "needs_legal_review");
    expect(matrixFlags, "fixture: NL worker_posted carries a needs_legal_review row").toBe(true);
    const v = acceptCountryReading(envelopeFor(p, { needs_legal_review: false }), p);
    expect(v.ok && v.reading.needsLegalCheck).toBe(true);
  });

  it("an empty or shapeless envelope is malformed, never shown", () => {
    const p = payload();
    expect(acceptCountryReading(null, p)).toEqual({ ok: false, reason: "malformed" });
    expect(acceptCountryReading(envelopeFor(p, { steps: [] }), p)).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("strict mode: the model's free-text summary and limitations are never shown", () => {
  it("an accepted reading carries per-row steps and the matrix's flag only", () => {
    const p = payload();
    const v = acceptCountryReading(envelopeFor(p), p);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(Object.keys(v.reading).sort()).toEqual(["needsLegalCheck", "steps"]);
    expect(JSON.stringify(v.reading)).not.toContain("Posted to the Netherlands");
    expect(JSON.stringify(v.reading)).not.toContain("Not legal advice.");
  });

  it("a wrong summary or limitation cannot reach the reader: it is dropped, not shown", () => {
    const p = payload();
    const v = acceptCountryReading(
      envelopeFor(p, {
        summary: "You can start work without filing the notification, from 1 May.",
        limitations: ["Rules changed in 2025."],
      }),
      p,
    );
    expect(v.ok).toBe(true);
    expect(JSON.stringify(v)).not.toMatch(/without filing|2025|1 May/);
  });
});

describe("what is shown: no number the cited rows do not hold", () => {
  // A payload whose statements carry numbers, as real matrix statements can.
  function numbered(): CountryReadingPayload {
    const p = payload();
    return {
      ...p,
      sourceRecords: p.sourceRecords.map((r, i) =>
        i === 0 ? { ...r, statement: `${r.statement}: notify before work starts; keep records for 2 years (€1,500 fine).` } : r,
      ),
    };
  }

  it("a step may repeat its own row's numbers, in another format, behind a \"1) \" list marker", () => {
    const p = numbered();
    const first = p.sourceRecords[0];
    const env = envelopeFor(p);
    env.data.steps = [{ ref: first.ref, step: `1) ${first.statement.replace("€1,500", "1 500 €")}` }];
    expect(acceptCountryReading(env, p).ok).toBe(true);
    // "1. " is not a list marker: the "1" is a number the row does not hold.
    env.data.steps = [{ ref: first.ref, step: `1. ${first.statement}` }];
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });

  it("a step that adds a date, a deadline or an amount its row does not hold voids the reading", () => {
    const p = numbered();
    const first = p.sourceRecords[0].ref;
    for (const step of [
      "Notify at least 5 days before work starts.",
      "From 2026-01-01 the notification is mandatory.",
      "Keep the records for 2 years; the fine is up to €20,000.",
    ]) {
      const env = envelopeFor(p);
      env.data.steps = [{ ref: first, step }];
      expect(acceptCountryReading(env, p), step).toEqual({ ok: false, reason: "unsourced" });
    }
  });

  it("a number from ANOTHER row is not grounding for this step", () => {
    const p = numbered();
    const second = p.sourceRecords[1]?.ref;
    expect(second, "fixture: NL worker_posted has two rows").toBeDefined();
    const env = envelopeFor(p);
    env.data.steps = [{ ref: second!, step: "Keep this for 2 years." }];
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });

});

describe("what is shown: a number's evidence is the row's words, never its key", () => {
  it("the \"1\" in the key a1_certificate does not ground an invented \"1 day\"", () => {
    const p = payload();
    const a1 = p.sourceRecords.find((r) => r.ref === "a1_certificate");
    expect(a1, "fixture: NL worker_posted carries the A1 row").toBeDefined();
    const withA1 = {
      ...p,
      sourceRecords: p.sourceRecords.map((r) =>
        r.ref === "a1_certificate" ? { ...r, statement: "Apply for the A1 certificate before travel." } : r,
      ),
    };
    const env = envelopeFor(withA1);
    env.data.steps = [{ ref: "a1_certificate", step: "Apply for the A1 certificate at least 1 day before travel." }];
    expect(acceptCountryReading(env, withA1)).toEqual({ ok: false, reason: "unsourced" });
    // Naming the A1 itself carries no number.
    env.data.steps = [{ ref: "a1_certificate", step: "Before travel, apply for the A1 certificate." }];
    expect(acceptCountryReading(env, withA1).ok).toBe(true);
  });

  it("a thousands-grouped amount is ONE number: €1,500 in the row does not ground €500", () => {
    const p = payload();
    const first = p.sourceRecords[0];
    const withFine = {
      ...p,
      sourceRecords: p.sourceRecords.map((r, i) => (i === 0 ? { ...r, statement: "The fine is up to €1,500." } : r)),
    };
    for (const step of ["The fine is €500.", "The fine is €1."]) {
      const env = envelopeFor(withFine);
      env.data.steps = [{ ref: first.ref, step }];
      expect(acceptCountryReading(env, withFine), step).toEqual({ ok: false, reason: "unsourced" });
    }
    for (const step of ["The fine is up to €1,500.", "The fine is up to 1 500 €.", "The fine is up to 1.500 €.", "The fine is up to 1500."]) {
      const env = envelopeFor(withFine);
      env.data.steps = [{ ref: first.ref, step }];
      expect(acceptCountryReading(env, withFine).ok, step).toBe(true);
    }
  });

  it("a Latvian year written \"2026. gada\" is a number to check, not a list marker", () => {
    const p = payload();
    const env = envelopeFor(p);
    env.data.steps = [{ ref: p.sourceRecords[0].ref, step: "2026. gada 1. janvārī paziņojums kļūst obligāts." }];
    expect(acceptCountryReading(env, p)).toEqual({ ok: false, reason: "unsourced" });
  });
});

describe("introducesNumbers", () => {
  it("whole tokens: thousands separators join, identifiers are not numbers", () => {
    expect(introducesNumbers("€500", ["€1,500"])).toBe(true);
    expect(introducesNumbers("1 day", ["a1_certificate"])).toBe(true);
    expect(introducesNumbers("1 day", ["A1 certificate"])).toBe(true);
    expect(introducesNumbers("1 500 €", ["1,500"])).toBe(false);
    expect(introducesNumbers("2026-01-01", ["from 1 January 2026"])).toBe(false);
  });

  it("only a 1-2 digit \"N) \" marker at line start is stripped; \"N. \" is always a number to check", () => {
    expect(introducesNumbers("2026. gada", [])).toBe(true);
    expect(introducesNumbers("5. Mai ist die Frist", [])).toBe(true);
    expect(introducesNumbers("5. Mai ist die Frist", ["bis zum 5. Mai"])).toBe(false);
    // German "1. Mai" at the start of a step is a date, not a list marker.
    expect(introducesNumbers("1. Mai ist die Frist", ["bis zum 5. Mai"])).toBe(true);
    expect(introducesNumbers("1. Mai ist die Frist", ["bis zum 1. Mai"])).toBe(false);
    expect(introducesNumbers("1. Keep the records", [])).toBe(true);
    expect(introducesNumbers("1. First\n2. Second", [])).toBe(true);
    expect(introducesNumbers("12) Notify", [])).toBe(false);
    expect(introducesNumbers("1) First\n2) Second", [])).toBe(false);
    expect(introducesNumbers("123) Notify", [])).toBe(true);
  });

  it("compares digit runs, ignores leading zeros and a list number", () => {
    expect(introducesNumbers("Within 8 days", ["8 dienos"])).toBe(false);
    expect(introducesNumbers("On 01.05", ["1 May (5)"])).toBe(false);
    expect(introducesNumbers("2) Ask for the A1", ["a1_certificate"])).toBe(false);
    expect(introducesNumbers("Within 9 days", ["8 dienos"])).toBe(true);
    expect(introducesNumbers("No numbers here", [])).toBe(false);
  });
});

describe("what is shown: each step says what its cited row says (doctrine §7.2 waiver condition)", () => {
  const A1 =
    "For posted workers staying insured in their home country, the A1 portable document proves the applicable social-security legislation.";
  const LT_A1 =
    "Komandiruotiems darbuotojams, kurie lieka apdrausti savo šalyje, A1 pažyma įrodo taikomus socialinio draudimo teisės aktus.";

  function withStatement(statement: string): CountryReadingPayload {
    const p = payload();
    return {
      ...p,
      sourceRecords: p.sourceRecords.map((r) => (r.ref === "a1_certificate" ? { ...r, statement } : r)),
    };
  }

  function stepVerdict(p: CountryReadingPayload, step: string) {
    const env = envelopeFor(p);
    env.data.steps = [{ ref: "a1_certificate", step }];
    return acceptCountryReading(env, p);
  }

  it("a close restatement is accepted (en and lt)", () => {
    expect(
      stepVerdict(
        withStatement(A1),
        "Posted workers staying insured in their home country: the A1 portable document proves the applicable social-security legislation.",
      ).ok,
    ).toBe(true);
    expect(
      stepVerdict(
        withStatement(LT_A1),
        "A1 pažyma įrodo taikomus socialinio draudimo teisės aktus komandiruotiems darbuotojams, kurie lieka apdrausti savo šalyje.",
      ).ok,
    ).toBe(true);
  });

  it("a loose paraphrase that drops most of the row is not shown (strict mode)", () => {
    expect(
      stepVerdict(withStatement(A1), "Get the A1 portable document so your home country's social security stays applicable."),
    ).toEqual({ ok: false, reason: "unsourced" });
  });

  it("an invented obligation voids the reading", () => {
    for (const step of [
      "Posted workers must carry the A1 portable document at all times.",
      "The A1 portable document is mandatory for every posted worker.",
    ]) {
      expect(stepVerdict(withStatement(A1), step), step).toEqual({ ok: false, reason: "unsourced" });
    }
    expect(stepVerdict(withStatement(LT_A1), "Komandiruoti darbuotojai privalo turėti A1 pažymą.")).toEqual({
      ok: false,
      reason: "unsourced",
    });
  });

  it("an invented deadline or sanction voids the reading", () => {
    for (const step of [
      "Request the A1 portable document within a week of the posting.",
      "Without the A1 portable document the employer gets a fine.",
      "Apply for the A1 portable document before the deadline.",
    ]) {
      expect(stepVerdict(withStatement(A1), step), step).toEqual({ ok: false, reason: "unsourced" });
    }
  });

  it("a step about something else than its row voids the reading", () => {
    expect(stepVerdict(withStatement(A1), "Register the company with the tax office.")).toEqual({
      ok: false,
      reason: "unsourced",
    });
  });

  it("an obligation word the row itself uses may be repeated", () => {
    const row = "The employer must notify the labour inspectorate before the posting starts.";
    expect(stepMatchesRow("Before the posting starts, the employer must notify the labour inspectorate.", row)).toBe(true);
    expect(stepMatchesRow("Notify the labour inspectorate within a week.", row)).toBe(false);
  });
});

describe("strict mode: polarity, order and modality markers must equal the row's", () => {
  const NOTIFY = "File the prior notification before the work starts.";

  it("a reversed order (\"after\" for \"before\") voids it", () => {
    expect(stepMatchesRow("Before the work starts, file the prior notification.", NOTIFY)).toBe(true);
    expect(stepMatchesRow("File the prior notification after the work starts.", NOTIFY)).toBe(false);
    expect(stepMatchesRow("File the notification after the work starts.", NOTIFY)).toBe(false);
    expect(
      stepMatchesRow("Reichen Sie die Meldung nach Arbeitsbeginn ein.", "Reichen Sie die Meldung vor Arbeitsbeginn ein."),
    ).toBe(false);
  });

  it("an added negation (\"without filing\") voids it, and so does a dropped one", () => {
    const row = "You can start the work only after filing the notification.";
    expect(stepMatchesRow("You can start the work without filing the notification.", row)).toBe(false);
    expect(stepMatchesRow("Only after filing the notification can you start the work.", row)).toBe(true);
    expect(stepMatchesRow("You can not start the work after filing the notification.", row)).toBe(false);
    const neg = "Posted workers do not need a work permit in the host country.";
    expect(stepMatchesRow("Posted workers need a work permit in the host country.", neg)).toBe(false);
    // Lithuanian fused negation: "nereikia" -> "reikia".
    expect(stepMatchesRow("Darbo leidimo reikia ES piliečiams.", "Darbo leidimo nereikia ES piliečiams.")).toBe(false);
    expect(stepMatchesRow("ES piliečiams darbo leidimo nereikia.", "Darbo leidimo nereikia ES piliečiams.")).toBe(true);
  });

  it("a changed modality (\"may\" or \"can\" for \"must\", or none) voids it", () => {
    const row = "The employer must register the posting with the national portal.";
    expect(stepMatchesRow("The employer must register the posting with the national portal.", row)).toBe(true);
    expect(stepMatchesRow("The employer may register the posting with the national portal.", row)).toBe(false);
    expect(stepMatchesRow("The employer can register the posting with the national portal.", row)).toBe(false);
    expect(stepMatchesRow("The employer registers the posting with the national portal.", row)).toBe(false);
  });

  it("the whole reading is dropped when one step reverses its row", () => {
    const p = payload();
    const withNotify = {
      ...p,
      sourceRecords: p.sourceRecords.map((r) =>
        r.ref === "prior_posting_notification" ? { ...r, statement: NOTIFY } : r,
      ),
    };
    const env = envelopeFor(withNotify);
    expect(acceptCountryReading(env, withNotify).ok).toBe(true);
    env.data.steps = env.data.steps.map((st) =>
      st.ref === "prior_posting_notification"
        ? { ...st, step: "You can start the work without filing the prior notification." }
        : st,
    );
    expect(acceptCountryReading(env, withNotify)).toEqual({ ok: false, reason: "unsourced" });
  });

  it("a German ordinal date at the start of a step is checked as a number", () => {
    const p = payload();
    const withDate = {
      ...p,
      sourceRecords: p.sourceRecords.map((r, i) =>
        i === 0 ? { ...r, statement: "Die Meldung ist bis zum 5. Mai einzureichen." } : r,
      ),
    };
    const ref = withDate.sourceRecords[0].ref;
    const env = envelopeFor(withDate);
    env.data.steps = [{ ref, step: "1. Mai: bis dahin ist die Meldung einzureichen." }];
    expect(acceptCountryReading(env, withDate)).toEqual({ ok: false, reason: "unsourced" });
    env.data.steps = [{ ref, step: "Bis zum 5. Mai ist die Meldung einzureichen." }];
    expect(acceptCountryReading(env, withDate).ok).toBe(true);
  });
});
