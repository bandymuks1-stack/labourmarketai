# ADR 0009 — Five skill-verification levels

**Status:** Accepted · **Milestone:** schema M1, UI M2 · **Vision:** PROJECT_VISION.md §6, §10

> **SUPERSEDED IN PART — owner decision 2026-12-05.** The original text below is kept unchanged as history. The provisions it no longer governs are listed in the status annotation at the end of this file.

## Context
"Verified / not verified" is a lie-prone binary. Trust must be layered and
honest: a self-claim is not a certificate; a manager's word is not a
client's.

## Decision
Every skill carries exactly one of **five** levels:
1. self-declared 2. work-journal-backed 3. manager-confirmed
4. client-confirmed 5. document-backed.
Modelled as `skill_verifications` (schema M1, UI M2,
`docs/DATA_MODEL.md`). UI colour/labels derive strictly from the level —
nothing reads "verified"/green unless it genuinely is (honesty principle,
placeholder governance).

## Consequences
- Replaces the M0 boolean-ish `worker_skills.verified` with an auditable
  level + evidence ref.
- OVR/trust scoring weights by level.
- Enforced visually by the existing `<Placeholder>` / colour-honesty rule.

---

## Status annotation (appended 2026-12-05, owner decision 2026-12-05; text above unchanged)

Registered in `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §9 "SUPERSEDED IN PART". This is the
`0009-five-skill-verification-levels` file; `0009-multilingual-answer-engine.md` is a different
decision with the same number (§9 "Decision numbering").

| Provision in this ADR | Status | Replaced by | When |
|---|---|---|---|
| "Every skill carries exactly one of **five** levels" (a single ranked ladder) | SUPERSEDED IN PART | decision 0023 rule 3: recorded, declared, potential, confirmed and certified are **different evidence states**, kept apart, and inference is kept; decision 0028: self-declared and independently confirmed work stay apart, and a self-confirmation is a personal declaration | 2026-10-11 (0023); 2026-11-02 (0028) |
| Level 1 self-declared, level 2 work-journal-backed, level 3 manager-confirmed | STILL VALID as evidence states | 0023 / 0028 vocabulary (declared, recorded, confirmed by the named confirmer) | — |
| Level 4 client-confirmed, level 5 document-backed | Levels 4–5: not implemented; whether to add them is an open owner decision (OI-168) | open item OI-168 | recorded 2026-12-05 |
| "OVR/trust scoring weights by level" | SUPERSEDED | `PLATFORM_DOCTRINE.md` §19(a): OVR and any global person score forbidden; decision 0025 rule 6: no score, rank or rating. The per-skill `confidence_score` of Doctrine §15 stays | 2026-06-11 (§19); 2026-10-17 (0025) |
| "Replaces the M0 boolean-ish `worker_skills.verified` with an auditable level + evidence ref" | NOT DONE | `worker_skills.verified` still carries no confirming organization: open item OI-161 | recorded 2026-12-05 |
| Nothing reads "verified" unless it genuinely is | STILL VALID | Doctrine §7; decision 0028 | — |
