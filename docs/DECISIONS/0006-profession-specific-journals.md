# ADR 0006 — Profession-specific work journals

**Status:** Accepted · **Milestone:** M2 · **Vision:** PROJECT_VISION.md §6, §8(3)

> **SUPERSEDED IN PART — owner decision 2026-12-05.** The original text below is kept unchanged as history. The provisions it no longer governs are listed in the status annotation at the end of this file.

## Context
Work journals are the canonical source of the *work-journal-backed*
verification level and feed OVR / trust scoring. A single generic journal
("hours + notes") cannot capture the signals that make a steel fixer's
record comparable and trustworthy (site arrival, materials, incidents,
photos) versus a chef's (shift, dishes, kitchen incidents, certs).

## Decision
Journals are profession-specific via a data-driven `journal_template`
(`field_schema jsonb`) per profession family. Five families to start
(construction, hospitality, education, healthcare, generic) —
`docs/PROFESSION_TEMPLATES.md`. The journal renderer reads the template;
adding a profession is a row insert, not a code change or migration.

## Consequences
- OVR/trust scoring has profession-appropriate evidence.
- Extensibility preserved (same rule as adding a launch country).
- Slightly more M2 schema (`professions`, `journal_templates`,
  `work_journals`, `journal_entries`).

---

## Status annotation (appended 2026-12-05, owner decision 2026-12-05; text above unchanged)

Registered in `docs/OWNER_TARGET_ARCHITECTURE_V1.md` §9 "SUPERSEDED IN PART".

| Provision in this ADR | Status | Replaced by | When |
|---|---|---|---|
| "Journals are profession-specific via a data-driven `journal_template` … per profession family" | SUPERSEDED | `docs/product/WORK_JOURNAL_UNIVERSAL_MODEL_V1.md`: one Work Journal engine for every occupation, no profession-specific journals | owner direction 2026-09-11 (issue #1689) |
| "Five families to start (construction, hospitality, education, healthcare, generic)" and the template renderer | SUPERSEDED | the same model: archetypes and adaptive modules over one universal record | 2026-09-11 |
| Journals "feed OVR / trust scoring"; consequence "OVR/trust scoring has profession-appropriate evidence" | SUPERSEDED | `PLATFORM_DOCTRINE.md` §19(a): no global person or company score, OVR forbidden; decision 0025 rule 6: no score, rank or rating | 2026-06-11 (§19); 2026-10-17 (0025) |
| Adding an occupation is data, not a code change | STILL VALID | carried by `PLATFORM_DOCTRINE.md` §10 and the universal model | — |
