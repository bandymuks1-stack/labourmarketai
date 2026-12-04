# Gate G-1 — production transactional e-mail delivery (EXTERNAL_GATE: one real-inbox test)

**Opened:** 2026-09-02 (FINAL COMPLETION, Train A slice 1).
**Corrected:** 2026-09-02, evening — owner-verified production evidence replaced the earlier inference.
**Register row:** [`docs/launch/FINAL_COMPLETION_REGISTER.md`](../launch/FINAL_COMPLETION_REGISTER.md) §3 G-1.

## Actual state (owner-verified 2026-09-02) — SMTP transport EXISTS, keep it

| Fact | Evidence |
|---|---|
| Supabase Custom SMTP is **enabled**: host `smtp.resend.com`, port `465`, sender `noreply@labourmarket.ai`, name `LabourMarket.ai` | owner read the Supabase Auth SMTP page |
| The Resend team **`bandymuks1`** owns the verified domain `labourmarket.ai` | owner regained access to the team; the dashboard lists the domain as verified |
| Resend DNS is live and must stay: `resend._domainkey` DKIM TXT, `send.labourmarket.ai` SPF `include:amazonses.com` + MX `feedback-smtp.eu-west-1.amazonses.com` | public DNS (Cloudflare NS), read 2026-09-02 |
| Mailbox mail is separate and untouched: root MX `mx1/mx2.hostinger.com`, root SPF `include:_spf.mail.hostinger.com`, `_dmarc` `p=none` | public DNS |
| Production Auth mail flows through it TODAY: the Resend dashboard shows the confirmation mails ("Patvirtinkite registraciją / Confirm …") for the bounded `e2e-*` identities created by this window's proofs | owner observation |
| Their status is **BOUNCED** (and one **SUPPRESSED**) because `e2e-*@labourmarket.ai` are not mailboxes — an expected recipient-side outcome, **not** an SMTP or application failure | owner observation + the identities' nature |
| Server side agrees: 12 `user_confirmation_requested` audit events today, **zero** mailer / SMTP / rate-limit errors in the auth logs | Supabase logs, read 2026-09-02 |

Evidence classes, for the record: SMTP_ACCEPTED = every Auth send today (Resend received them); DELIVERED =
none yet, because no real mailbox has been addressed; BOUNCED = the fake `e2e-*` recipients; SUPPRESSED = one
`e2e-*` recipient Resend stopped retrying; application/auth failures = **none**.

**Owner decision (binding):** keep team `bandymuks1`. Do NOT transfer the domain to the newly created team, do
not delete the domain, do not rotate the working SMTP credentials, do not touch the Hostinger MX or the Resend
DKIM/SPF/MX records.

### Bounded DNS cleanup (the abandoned claim)

During the investigation a root TXT record `resend-domain-verification=25db0ea7…` appeared on `labourmarket.ai`
(absent in the first DNS read of the day, present in the second). That record is the **new** team's
ownership-claim token: the original team was verified before it existed and stays verified through DKIM/SPF/MX,
which never use it. Safe removal, when the owner wants it: Cloudflare → DNS → records → delete **only** the TXT
at name `labourmarket.ai` whose content starts with `resend-domain-verification=`. Leave every other TXT (the
`v=spf1 … hostinger` root record, `_dmarc`, `resend._domainkey`, `send`) untouched. Reversible (re-add the
value). Not part of the canonical mail configuration; optional.

## What Train A already proved on production (do not repeat)

| Fact | Evidence |
|---|---|
| Confirm e-mail is ON (`mailer_autoconfirm=false`); signup returns NO session; login before confirmation is refused (`email_not_confirmed`) | A1 proof, 12:42 UTC |
| The confirmation URL is the default `{{ .ConfirmationURL }}`: `GET /verify` confirms server-side and 303s to OUR callback with `?code=…&flow=email_confirm&next=…` | A1 proof, 13:24 UTC — the template is production-correct |
| Same-device open: `?code=` exchanged → session, `next` restored (safe-return-path sanitised; no open redirect) | A1 + callback tests |
| Other device / browser (no PKCE verifier): the callback shows "your address is confirmed — sign in here" and the password login works | A1 crossdevice identity |
| `token_hash` links verify on any device; **replay** → `otp_expired`; **garbage** → `otp_expired`; `access_denied+otp_expired` classified as *link expired*, not *cancelled* | A1, `email-confirm.ts` + tests |
| **Time expiry**: a real unconfirmed token issued 12:42 UTC, verified again at ~18:30 UTC (5 h 44 min later, no new mail) → rejected as expired (see the run recorded in the register change log) | this correction, zero new sends |
| **Resend** rotates the token (old hash dead, new one live); server cooldown 60 s; both forms offer it | A1 |
| Pending OAuth authorization (`next=/oauth/consent?authorization_id=…`) survives the round trip; expired authorizations refused after 10 min; consent Deny returns `access_denied` | A cases 6/7 |
| No cross-user resume: `next` is a path only; the session is the confirming user's | callback tests |

Everything above ran against the bounded identities; **no further `e2e-*` mail is to be generated** for SMTP
proof — each send only adds a meaningless bounce.

## Smallest owner procedure (2026-09-02 consolidation — decisions already made from evidence)

> **Status 2026-09-03:** steps 1–4 below were completed on 2026-09-02 (Resend SMTP is live in
> production, see §"Reconciliation" in the register). They stay here as the exact reference procedure;
> the only remaining proof is the one real-inbox test at the end of this file.


**Architecture (decided):** two senders, one domain. (1) Supabase Auth mail (confirmation, magic link,
password reset) goes through **custom SMTP** on the Supabase project. (2) Product mail (invitations,
notifications) goes through the app's own transactional adapter `lib/email/transactional.ts`, which already
supports **Resend or Postmark** via three Vercel env vars. Use the SAME provider and the SAME verified
domain for both, so one DNS setup covers everything.

**Provider (recommended): Resend** — EU data region available, DKIM/SPF via three DNS records, SMTP relay
included, free tier well above launch volume, API key doubles as the SMTP password. Postmark is the
equal-quality alternative if the owner already has an account; nothing else changes.

### Step 1 — domain + DNS (provider dashboard → Domains → add `labourmarket.ai`, region EU)
Add the records the provider shows (typical set):

| Type | Host | Purpose |
|---|---|---|
| TXT | `resend._domainkey` (or provider-named) | DKIM signing |
| TXT/MX | `send` (return-path subdomain) | SPF for the bounce address |
| TXT | `_dmarc` → `v=DMARC1; p=none; rua=mailto:postmaster@labourmarket.ai` | DMARC (start with `p=none`, move to `quarantine` after a clean week) |

Wait for the provider to show **Verified** (minutes to an hour). Sender address: `noreply@labourmarket.ai`
(auth) and `invites@labourmarket.ai` (product). No mailbox is needed for either.

### Step 2 — Supabase Auth SMTP (exact fields)
Dashboard → project `gorgitwvdzxbnaxhrsrw` → **Authentication → Emails → SMTP Settings → Enable Custom SMTP**:

| Field | Value |
|---|---|
| Sender email | `noreply@labourmarket.ai` |
| Sender name | `LabourMarket.ai` |
| Host | `smtp.resend.com` (Postmark: `smtp.postmarkapp.com`) |
| Port | `465` (Resend, implicit TLS) — `587` also works |
| Username | `resend` (Postmark: the Server API token) |
| Password | the provider API key (Postmark: the same Server API token) |
| Minimum interval between emails | keep the default |

Then **Authentication → Rate Limits → Emails per hour**: raise from the built-in default (2–4) to at least
`100`. **Authentication → Email → OTP expiry**: `86400` (24 h) so a confirmation opened the next morning still
works (default 3600 s).

### Step 3 — templates (Authentication → Emails → Templates)
*Confirm signup* body link (recommended; the token is verified on any device):

```html
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup&rt={{ .RedirectTo }}">Patvirtinti el. paštą / Confirm your email</a>
```

The link goes to **`/auth/confirm`, never straight to `/auth/callback`**. It carries no locale: the app's
locale middleware prefixes one, and the confirm page then moves to the locale a same-origin `rt` names
(the language the person signed up or asked for the reset in). One template serves every language. Mail scanners and link
previewers (Outlook Safe Links, corporate gateways, chat unfurls) prefetch GET links; a one-time token spent
by a prefetch is a dead link for the person (Supabase's own guidance for this case). The confirm page spends
nothing: it renders one button that POSTs the mailed params to `/[locale]/auth/callback`, and only that POST
calls `verifyOtp`. A GET to `/auth/callback` carrying a `token_hash` is sent (303) to the confirm page, so an
older link shape also stays scanner-safe. The POST is same-origin only (`Origin`, or `Sec-Fetch-Site:
same-origin`), so another site cannot submit a token on a visitor's behalf. The confirm page sends no
Referer at all (`Referrer-Policy: no-referrer`, response header and meta tag), drops the query from the
address bar on its first client render (the hidden form fields already hold it) and takes no page-speed
sample; its POST therefore carries `Origin: null` and is accepted on `Sec-Fetch-Site: same-origin`. A
browser that sends no Sec-Fetch-Site (Safari before 16.4) is accepted by a double-submit token instead: each
view of the confirm page sets a random token in an httpOnly, SameSite=Lax, Secure cookie (10 minutes) and
renders the same token in a hidden field; the callback compares the two in constant time and clears the
cookie on every POST it answers (`apps/web/lib/auth/confirm-csrf.ts`). A
verification GoTrue refuses for too many requests (HTTP 429) returns to the confirm page with a "try again"
notice: the token was not spent, so the person presses the button again rather than asking for a new mail.

*Magic Link*: same shape (`{{ .SiteURL }}/auth/confirm?…`) with `type=magiclink`; *Reset password*: `type=recovery`
(a verified recovery link lands on `/[locale]/auth/reset-password` in the `rt` locale; an expired or used one on `/[locale]/auth/forgot-password` with the
"link invalid or expired" notice, never the signup resend flow). Keep `rt={{ .RedirectTo }}` LAST: it
carries the locale, `next` and the `flow` marker (`email_confirm` / `verify_email`), each validated by the
callback (same origin, closed list, `getSafeReturnPath`).
*Invite user*: leave the default. The app never sends Supabase invitations (no
`auth.admin.inviteUserByEmail` anywhere; people are invited through the product's own invitation links), so
this mail goes out only from a manual "Invite user" in the dashboard. A token_hash version would land the
invitee signed in on onboarding with no password set, so the default stays until the app sends invitations
itself and routes them through a password step.
*Change email address*: leave the default. The app never changes an address through Supabase (no
`updateUser({ email })` anywhere), so this mail is never sent; a token_hash version would also land a
person who opens the first of the two "secure email change" links without a session on a misleading
login error. *Reauthentication* stays a `{{ .Token }}` code (no link). Leaving every default also works
(the callback handles the PKCE `?code=` path and tells a cross-device user "confirmed — sign in here").

**Order (binding):** switch to the token_hash templates only after PR #4007 is approved, merged and
deployed AND its migration `20261204100000_confirm_my_email_token_hash_proof_v1` is applied. A token_hash
link is verified with `verifyOtp` (GoTrue `POST /verify`), which signs the session with amr `otp` for every
type, never `email/signup`; without that migration the signup confirmation signs the person in but does
not record the mailbox proof. The migration accepts `otp` only when that same verification confirmed the
address (`email_confirmed_at` within a minute of the otp) and phone is not the factor (no phone on the
account or in the JWT, phone not confirmed in that minute): an amr `otp` entry cannot tell an SMS code from
an e-mail token.

### Step 4 — product mail (Vercel → Project → Settings → Environment Variables, Production)
`INVITE_EMAIL_PROVIDER=resend` · `INVITE_EMAIL_API_KEY=<the same API key>` ·
`INVITE_EMAIL_FROM=LabourMarket.ai <invites@labourmarket.ai>` → redeploy. Until these exist the invitation
UI honestly shows "El. laiškų siuntimas dar neaktyvuotas" with a copyable link (proven 2026-09-02).

### Step 5 — proof (the owner does 1 minute; the agent does the rest)
Run after the Step 3 templates are live (and therefore after #4007 is deployed and its migration applied).

1. **Real inbox, another device:** the owner registers `<any real address the owner controls>` at
   `https://labourmarket.ai/lt/auth/signup` on a computer and opens the mail on a **phone**. Expected: the link
   starts `https://labourmarket.ai/auth/confirm?token_hash=`; the phone shows the Lithuanian confirm page with one
   button and an address bar WITHOUT `token_hash` (the page dropped it); pressing the button lands signed in on
   onboarding. One screenshot of the inbox + one of the landing screen = G-1 closed.
2. **Mailbox proof recorded:** after onboarding, open `https://labourmarket.ai/lt/dashboard/network?view=pending-invitations`.
   Expected: NO "Verify your email to see invitations sent to it" prompt (the dashboard home shows no
   mailbox-proof block either). The agent confirms read-only for that address:
   `select method, verified_at from public.email_verifications_v1 where email = lower('<address>')` returns one
   `mailbox_proof` row, and `audit_logs` has an `email_verified` row for that profile whose payload says
   `"proof": "signup_confirmation", "amr": "otp"`. A prompt still shown, or no row, means the confirmation
   signed the person in without recording the proof: report it, do not retry with the same address.
3. **Scanner safety:** the same kind of link opened by a GET only (e.g. `curl -sL -o /dev/null -w '%{http_code}'`
   on a second fresh signup's link, by the agent with a bounded `e2e-*` identity) answers 200 (after the locale
   redirects) with the confirm page and the link still works afterwards when the button is pressed.
4. **Expiry:** agent sets OTP expiry to `60` s (owner grants a 5-minute window or does it), signs up a bounded
   `e2e-*@labourmarket.ai` identity, waits 90 s, opens the link and presses the button → the login page shows
   the *link expired* state with the resend control; restores `86400`. A reset link the same way → the
   forgot-password page with "This password reset link is invalid or has expired."
5. **Resend:** on that same page, resend → the OLD link now answers *link expired* (token rotated, proven
   2026-09-02) and the NEW link confirms. Cooldown 60 s is enforced server-side.
6. **Failure:** with SMTP credentials wrong, GoTrue logs `mailer error` and the signup still returns 200
   without a session (the app never claims delivery) — agent verifies once by reading auth logs.

Cost: €0 at launch volume (Resend free tier 3,000/month; Postmark 100/month free then ~€13). Reversible:
disable custom SMTP → built-in mailer again; DNS records are harmless if left.

### Suppression check (before the real test)

Resend's suppression list holds addresses that hard-bounced or complained. The bounced `e2e-*` recipients live
there; a real address is affected only if it bounced or complained before. Owner: in Resend → Suppressions,
confirm the entries are `e2e-*@labourmarket.ai` only and use an address that has never been registered.

## The one real-inbox test (the only remaining proof)

1. On a **phone**, open a **private / incognito** browser (no existing labourmarket.ai session).
2. Go to `https://labourmarket.ai/lt/auth/signup`.
3. Register with **e-mail + password** (not Google), using ONE real external address that has never been
   registered on labourmarket.ai and is not on the Resend suppression list. Any name.
4. Expected screen: "check your e-mail" state with the **resend** control (no dashboard yet).
5. Open the inbox on the same phone; the mail is from `LabourMarket.ai <noreply@labourmarket.ai>`, subject
   "Patvirtinkite registraciją / Confirm …". Tap the link.
6. Expected result: a page with one **Tęsti / Continue** button opens (its address no longer shows
   `token_hash`); pressing it lands you signed in on onboarding. Same device or another device, the result is
   the same (token_hash link; there is no "sign in here" step any more).
6a. Finish onboarding, then open `https://labourmarket.ai/lt/dashboard/network?view=pending-invitations`.
   Expected: NO "Patvirtinkite el. paštą, kad matytumėte jam skirtus pakvietimus" prompt. That prompt means the mailbox proof was
   not recorded: say so in the report.
7. Do NOT: paste the link anywhere, forward the mail, use an address that was ever registered, register with
   Google, or repeat the signup with the same address (a second attempt hits the 60 s resend cooldown and
   rotates the token).
8. Report back: (a) that the mail arrived and roughly how long it took, (b) which screen you landed on after the
   button, (c) whether the verify-email prompt of step 6a was absent — three phone screenshots are enough. Never send the link, the token, or the password.

**After the report:** the agent reads the Resend event (delivered / opened), the auth audit events
(`user_confirmation_requested` → `user_signedup` → `login`) and, read-only, the mailbox proof
(`email_verifications_v1` row with method `mailbox_proof`, `audit_logs` `email_verified` with
`proof: signup_confirmation`) for that identity, closes G-1, and marks Train A
complete. The account can stay (it is a real person's) or be deleted on request.

## Residue to clean (gate G-9)

The bounded `e2e-*@labourmarket.ai` identities (15 rows today), their bounced Resend events and suppression
entries — hygiene only.
