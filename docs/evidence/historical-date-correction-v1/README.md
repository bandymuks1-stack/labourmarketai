# Historical date correction v1 (function 2.28): evidence only, NOT applied

**Status: HELD. Owner decision 2026-10-14, option C: hold all dates and correct none.**
Nothing in this folder is a migration, and nothing here may be executed against any database.
The original records stay exactly as imported.

The record list, its rollback, the production dry run, the record, hour and people totals and the expected
effect are **not in this repository**. They are kept in the owner's private evidence store, outside the
repository and outside this pull request. This folder keeps only the status, the method and the two hashes
that identify the private files:

| Private file | sha256 of the reviewed SQL body |
|---|---|
| correction body | `f59707090b0d176c1f63ffe3f44cfb610136858dd4aa22d675fca46728a0ca28` |
| rollback body | `ddaeb18ea7afbea0b45d2500a269a4232c65793381f848f3fafb270445c60fa1` |

Traceability: a person with access to the private store recomputes both hashes and records the result (date,
who, both match) there. `apps/web/lib/guards/historical-date-correction.test.ts` pins the two hashes as text
here, checks that no file in this folder carries a record id or a dated record, and that no migration or
rollback for this correction exists.

## Any future correction

It needs a new, separately approved proposal:

1. a fresh migration under `supabase/migrations/` (new §16 timestamp) with its own rollback;
2. the owner's approval of that exact file;
3. a new read-only production dry run;
4. RED-class review (draft PR, `needs-human-gate`).

The private files must not be copied back into `supabase/migrations/` as they are.

## The rule that was evaluated

Weekly timesheet files were copied from a template whose day labels were never updated, so the import
piled different weeks onto a few dates.

A record was treated as unambiguous only when all of these held:

- the file week equals the sheet's own week cell;
- the weekday is stated;
- the week lies in the month folder;
- after the move, the person's ISO-week hours equal that person's weekly total in the workbook's weekly-totals sheet;
- no day goes above 16 h.

Under that rule, the reconstructed date is the ISO date of (year, file week, weekday). Probable, already
correct and unresolved records were left alone.

The correction was designed as the canonical INSERT-only correction, the same one `correctRecord` /
`buildCorrection` writes. It added a correcting record, a `corrected` event and an `audit_logs` row, and it
never edited an original. It aborted on any mismatch: a failed source re-derivation, a changed original,
changed effective totals, or a corrected record on a day above 16 h. A read-only production dry run was
raised and rolled back; nothing persisted. Its result is in the private store.

## Why it was held: the shift check

All shifts are whole weeks and keep their weekday. A short shift fits the stated practice of copying the
previous month's Excel; a long shift fits only if the same label set was carried forward unchanged through
several monthly copies. That is a different claim, and under the owner's rule it must not be applied
automatically.

The owner was offered three options: A (short shifts only), B (all, after confirmation) and C (hold all).
The owner chose **C**.
