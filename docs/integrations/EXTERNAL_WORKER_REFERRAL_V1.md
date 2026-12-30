# External worker referral — receiving contract v1

> **Status (2026-09-17, live):**
> - Database: `20260917120000` (ledger `20260917080303`) and the forward
>   correction `20260917130000` (ledger `20260917091045`) are **APPLIED** to
>   production; every RPC production-proven with zero residue — see
>   `docs/APPLIED_LEDGER.md`.
> - Code: PR #1752 **MERGED** (squash `4ff163da`, 2026-09-17 09:42 UTC) and
>   **deployed**; `POST /api/referrals/external/v1` is live and answers
>   `401 unknown_source | unauthorized` to anything but the registered source
>   with its secret.
> - Secret: `EXTERNAL_REFERRAL_TOKEN_NONSTOP` is set in the LabourMarket.ai
>   Vercel **Production** environment (48 random bytes, base64url). Rotated on
>   2026-09-17 under owner authorization so that the SAME value could be
>   written to the Nonstop project's `LABOURMARKET_REFERRAL_TOKEN` in one
>   process — the variable is Vercel-`sensitive` (write-only), so a copy is
>   only possible at creation time. Exactly one partner secret exists; it is
>   in no file, chat or PR.
>
> **Nonstop may flip `LABOURMARKET_INTEGRATION.live = true` only after** (1)
> the same secret is configured on the Nonstop side, and (2) one `201`, one
> `200 duplicate` and one `422` have been observed against the live door
> from the Nonstop processor.

## What it is

LabourMarket.ai has ONE invitation/referral primitive: the canonical token
`invitations` row. An approved external source (the first is Nonstop Group's
careers intake) refers a worker by creating exactly one such invitation, on
the strength of that worker's explicit, versioned consent. The worker then
claims it the way every invited person does — opens the link, registers or
signs in, accepts — and owns the resulting account, profile and evidence.

There is no partner-specific worker table. The referral **is** the
invitation. What the source declared (trades, sectors, skills, experience
text, mobility) is stored on the invitation as `declared_context` — declared
input the person reviews line by line (accept / reject / correct) — and is
never copied into skills, professions or evidence by the platform.

```
SOURCE ──POST envelope──▶ /api/referrals/external/v1
                            │ auth: X-Referral-Source + Bearer <that source's secret>
                            │ schema: strict, consent.given === true required
                            │ db: receive_external_referral_v1 (service_role only)
                            │     re-checks consent version, idempotent on (source, leadId)
                            ▼
                     invitations row  ──link──▶ person ──register/sign in──▶ accept
                                                             │
                                                             ▼
                                           invitation_acceptances (provenance)
                                           + declared_context review by the person
```

## Endpoint

`POST https://labourmarket.ai/api/referrals/external/v1`

Headers:

| Header | Value |
|---|---|
| `Content-Type` | `application/json` |
| `X-Referral-Source` | the source slug from the registry (`nonstop`) |
| `Authorization` | `Bearer <secret>` — the secret in `EXTERNAL_REFERRAL_TOKEN_NONSTOP` on the LabourMarket.ai deployment; one secret per source, ≥ 32 chars, constant-time compared |

Body: the partner's `WorkerReferral` envelope, unchanged. Schema
(`apps/web/lib/invitations/external-referral-contract.ts`, strict — unknown
keys are refused):

```jsonc
{
  "v": 1,
  "kind": "NONSTOP_WORKER_REFERRAL",
  "leadId": "…",                      // source reference; idempotency key with the slug; ≤120 chars
  "receivedAt": "2026-09-16T10:15:00.000Z",   // optional
  "locale": "lt",                     // optional; invite link + e-mail language (falls back to en)
  "worker": {
    "subjectType": "INDIVIDUAL_WORKER | SPECIALIST | TEAM | BRIGADE",
    "professions": [{ "id": "tiler", "raw": "plytelių klojėjas" }],   // ≤20; id and/or raw
    "sectors": ["construction"],      // ≤30
    "skills": ["…"],                  // ≤50
    "yearsClaimed": 7,                // optional, 0..60
    "languages": ["lt", "ru"],        // ≤20
    "residenceCountry": "LT",         // optional, ≤80: ISO-2, a country name, or "City, Country"
                                      //   ("Istanbul, Turkey" → residenceCountry "TR" + city "Istanbul")
    "city": "Kaunas",                 // optional, ≤80 — a separate fact from the country (2026-10-13)
    "availability": "AVAILABLE_NOW",  // optional, ≤40 chars — READINESS to work, not the right to work
    "workStatus": "OTHER",            // optional, closed set (EU_CITIZEN | EU_LONG_TERM_OR_PERMANENT_RESIDENT |
                                      //   TEMPORARY_RESIDENCE | TEMPORARY_PROTECTION | WORK_PERMIT_BASED_RESIDENCE |
                                      //   EMPLOYED_IN_EU | OTHER | UNKNOWN) — DECLARED situation, never a verified
                                      //   right to work in any particular country (2026-10-13)
    "accommodationNeed": "NEEDED",    // optional: NEEDED | NOT_NEEDED | FLEXIBLE | UNKNOWN (2026-10-13)
    "destinations": ["NO", "SE"],     // ≤40 ISO-2
    "mobilityScope": "LISTED | EU_WIDE",   // EU_WIDE stays a scope; never expanded
    "freeText": "…",                  // optional, ≤4000
    "contact": { "name": "…", "phone": "…", "email": "…" }   // phone accepted, NOT stored
  },
  "consent": { "given": true, "text": "<the notice the person saw>", "version": "worker-broader-search-v1" },
  "requests": ["WORKER_PROFILE", "OPPORTUNITY_SEARCH", "OPPORTUNITY_DELIVERY"]
}
```

**No consent, no referral.** `consent.given` must be literally `true`,
`text` non-empty, and `version` must equal the version the registry names
for the source (`worker-broader-search-v1`). The schema refuses anything
else; the database function refuses it again. Nothing is inferred from an
e-mail, a profession, a CV or a `reach` flag.

## Responses

**`delivery` and account privacy (owner decision 2026-12-01, decision 0033).**
`delivery` is `sent` when LabourMarket.ai mailed the link, and `not_sent` for
every other case, whatever the reason: no e-mail given, no provider, a
provider failure, or the address already holding a live link or a send in
progress. The partner cannot tell these apart, by design. Whether the address
already has a LabourMarket.ai account plays no part: such an address is mailed
like any other, and the invite page signs that person in ("I already have an
account"). The automatic delivery retry and its re-issued links treat such
an address the same way. So neither `delivery`, nor the `status` of a later
replay, nor whether and when the `inviteUrl` is replaced says anything about
an account. The reason is recorded inside LabourMarket.ai only.
`delivery_failed` stays in the contract for backward compatibility and is no
longer returned. For `not_sent` the source remains responsible for giving the
original `inviteUrl` to the intended person through its authorized handoff.
This result does not prove that no email left the server. For example, the
mail server may have received the message before its reply timed out. Do not
trigger another email from this value alone.

A mailed invitation that expired unaccepted no longer blocks a new referral:
a new `leadId` for that address is mailed again. On the expired invitation's
own page the person can ask for one new link, sent only to the invited
address, at most once per 24 hours and three times per invitation (renewals
and automatic retries share those three re-issues). An address that bounced,
failed permanently or was given up on is not mailed again. Pressing it retires
the old link whether or not a new one is mailed, an account holder is treated
like anyone else, and the page answers the same way at the same speed, so the
holder of the old link learns nothing about the address. If the new link's
mail fails, the invitation stays open: when the failure is temporary and the
shared re-issue budget is not spent, the usual delivery retry mails a fresh
link to the invited address; and the person who registers with that address
gets the referral without any link.

| Status | Body | Meaning |
|---|---|---|
| `201` | `{ ok: true, outcome: "created", invitationId, inviteUrl, delivery: "sent" \| "not_sent", leadId }` | Stored. `inviteUrl` is the one-time capability — returned **only** here. `delivery` is `sent` when the link was mailed and the one neutral `not_sent` for every other reason (see above; `delivery_failed` is no longer returned): for `not_sent`, use the original link as described above. A second email requires separate evidence. For referrals received after 2026-11-30, LabourMarket.ai's automatic delivery retry re-sends this same link, so it stays valid until the invitation expires (a renewal on the expired page replaces it). |
| `200` | `{ ok: true, outcome: "duplicate", invitationId, status, leadId }` | Replay of a known `(source, leadId)`. The referral is already on file. No new invitation, link or email. The status describes the invitation. It gives no evidence that the worker received an email. |
| `400` | `{ ok: false, reason: "invalid_json" \| "invalid_envelope", issues?: ["path: code"] }` | Schema refusal. Issues name paths and codes only, never values. |
| `401` | `{ ok: false, reason: "unknown_source" \| "not_configured" \| "unauthorized" }` | Auth refusal, before the body is read. |
| `413` | `{ ok: false, reason: "payload_too_large" }` | > 64 KB. |
| `422` | `{ ok: false, reason: "consent_required" \| "invalid_*" }` | The database refused (consent re-check or a bound). Nothing stored. |
| `429` | `{ ok: false, reason: "rate_limited", retryAfterSeconds }` | 60 / minute per source+address. |
| `503` | `{ ok: false, reason: "not_enabled" }` | The migration is not applied on this database. Nothing stored — never a stored claim for something not stored. |

**The invite token (2026-11-30).** The token in `inviteUrl` is derived, not drawn at random: HMAC-SHA256 over the source slug and the `leadId`, keyed with the LabourMarket.ai server's Supabase service-role key under a fixed domain label (`lib/invitations/referral-invite-token.ts`). That is what lets the automatic delivery retry and the manual reprocess re-send the same link instead of replacing it.

- **Rotating the service-role key** changes the derivation. A retry or reprocess of a referral received before the rotation then falls back to a fresh random token, and the link shown earlier stops working (the behaviour before 2026-11-30). Rotate only with that in mind.
- **A `leadId` must never be reused** for a different person. `(source, leadId)` is the idempotency key, and it now also determines the link: a reused `leadId` is answered `duplicate` and points at the first person's invitation.
- A row created before 2026-11-30 holds a random token. Its first retry still replaces it.

**How to display a replay.** Record the partner handoff as "Already received by LabourMarket.ai".
Keep the separate mail result unchanged. If there is no delivery receipt, show "Email delivery
unconfirmed". A timeout after sending the message body can leave the outcome unknown.
A message ID can help match a transport record, but cannot prove delivery on its own.
Do not start a second send, mint a new lead ID or infer mail delivery from a replay.

## What the worker sees

1. Opens `inviteUrl` (`/{locale}/invite/{token}`), logged out: a minimal
   preview — "Invitation to join LabourMarket.ai", "Referred through Nonstop
   Group", validity — and two doors, **Register and continue** / **I already
   have an account**, both carrying the safe `?next=` return so the
   invitation survives e-mail confirmation and Google sign-in. The self-start
   path is the same door. No addressee, no declared data, no ids are shown to
   a stranger holding the link.
2. Signed in: accept or decline. Accepting an external referral creates NO
   relationship (it is a `join_platform` invitation) and writes one
   `invitation_acceptances` row — the provenance.
3. After accepting, the same page shows **what the source declared about
   them**, line by line (trades, fields, skills, languages, countries, own
   words) with **Correct / Fix / Not me**. Each answer is recorded on their
   own acceptance row. Nothing becomes a profile fact until they add it on
   the profile themselves; matching is not weakened for a referred worker.
4. An existing LabourMarket.ai user opening the link signs in and claims the
   referral on their existing identity — no duplicate account, no merge by
   e-mail similarity, and the partner never learns whether the address had an
   account.

## Locales

LT, EN, RU (plus NL, DE) for the landing, the review and the e-mail. The
envelope's `locale` sets the link's language; the person can switch.

## Owner gates before Nonstop can transmit

1. **Apply** `supabase/migrations/20260917120000_universal_invitation_referral_network_v1.sql`
   (RED: SECURITY DEFINER + GRANT/REVOKE + DROP NOT NULL + CHECK widening;
   rollback in `supabase/rollbacks/…down.sql`) via Supabase MCP `apply_migration`.
2. **Set** `EXTERNAL_REFERRAL_TOKEN_NONSTOP` (≥ 32 random chars) in Vercel
   for the LabourMarket.ai deployment, and the same value on the Nonstop side.
3. **Confirm** against a real fixture: one `201 created`, one `200 duplicate`
   replay, one `422 consent_required`.
4. On the Nonstop side: the outbound processor in `lib/lead-intake.ts`, the
   privacy page naming the consent and recipient, then
   `LABOURMARKET_INTEGRATION.live = true` — all in the partner repository,
   none from here.

## What this deliberately does not do

- No commissions, rewards, scores or leaderboards.
- No partner read access: the door writes one invitation and returns its id;
  it cannot list, read or update any worker.
- No verification: the schema has no field for it and the database never
  writes `worker_skills` / `worker_professions` on acceptance.
- No second notification system, no second invitation system, no Nonstop
  special case outside `lib/invitations/external-sources.ts`.


## Bounds a sender must meet (a breach is `400 invalid_envelope` with `issues` = paths only)

| field | bound |
|---|---|
| `worker.professions[].raw` | ≤120 chars |
| `worker.skills[]` | ≤120 chars each, ≤50 items |
| `worker.languages[]` | ≤40 chars each |
| `worker.residenceCountry` / `worker.city` | ≤80 chars |
| `worker.yearsClaimed` | integer 0–60 |
| `worker.freeText` | ≤4000 chars |
| `worker.contact.phone` | ≤40 chars (dropped before storage anyway) |
| `worker.contact.email` | a valid address with a domain suffix (`name@gmail` is refused) |

The response's `issues` list names the failing paths (e.g. `worker.skills.0: too_big`) and never the
values. A sender should keep it in its delivery record: it is the only place the exact reason exists —
LabourMarket.ai stores nothing from a refused envelope (2026-10-13, lead_db65f2db).
