# Supabase Support request: CDN keeps serving a private-bucket object after access is withdrawn

Prepared 2026-12-01 for the owner to send through the Supabase dashboard
(Support, category Storage). Agents do not send it. The request contains no
user ids, e-mails, keys, tokens or full object paths; those, and the request
ray ids, are in the private record. Whether to add the project ref is the
owner's choice: Support usually needs it to read their own edge logs, and the
dashboard form attaches it when the ticket is opened from the project.

Register: `docs/program/COORDINATION_REGISTER.md` OI-137,
`docs/program/FUNCTION_REGISTER.md` row 5.4.

---

## Text to send

**Subject:** Smart CDN serves a cached private-bucket object to a user whose RLS access was withdrawn (`/object/authenticated/`)

Hello,

We run a Pro project with a **private** Storage bucket that holds chat
attachments. A `SELECT` policy on `storage.objects` lets a user read an object
only while they are a participant of the chat thread (a `security definer`
function checks a participant table). When a participant is removed, that
function returns false for them at once.

**What we see.** A removed participant who calls Storage directly with their own
user JWT, at `GET /storage/v1/object/authenticated/<bucket>/<path>`, is still
served the file from the CDN (`cf-cache-status: HIT`, status 200) after the
removal. The policy refuses them when it is evaluated: other paths that reach
the origin, and our own server, refuse the same user at the same moment.

**Reproduction (synthetic accounts, synthetic file, 2026-12-01 UTC).**

| Time (UTC) | Who | Request | Edge result | Storage (origin) log |
|---|---|---|---|---|
| 07:12:58 | A (uploader) | `POST /object/<bucket>/<path>` (1x1 PNG) | DYNAMIC | ObjectCreated |
| 07:13:05 | B | `GET /object/authenticated/<bucket>/<path>` | MISS | `GET /object/info/authenticated/...` and `GET /object/authenticated/...` |
| 07:13:06 | C | same | **HIT** (first request by C) | `GET /object/info/authenticated/...` (an access check, as we expected) |
| 07:13:19 | C | `GET /object/<bucket>/<path>` (two requests) | HIT | `GET /object/info/...` for each |
| 07:13:22 | A removes C | `POST /rest/v1/rpc/...` (database update); the policy now returns false for C | | |
| 07:13:34 | C | `GET /object/authenticated/<bucket>/<path>` (two requests) | **HIT, 200** | **nothing logged** |
| 07:13:51 | A re-adds C | database update; by design C may read only what is written after this, so the policy still returns false for this object | | |
| 07:13:56 | C | `GET /object/authenticated/<bucket>/<path>` | **HIT, 200** | **nothing logged** |
| 07:14:11 | A | `DELETE /object/<bucket>/<path>` | DYNAMIC | ObjectRemoved |

The same pattern appeared in an earlier run on 2026-11-30, with the object
uploaded with `cacheControl: 3600`. Ray ids of every request above are available
on request.

**Our reading of the docs.**

- *Storage CDN — Public vs private buckets*
  (https://supabase.com/docs/guides/storage/cdn/fundamentals): "For private
  buckets, permissions for accessing each object is checked on a per user
  level." We expected every request by C to be checked, or at least C's
  requests after the removal.
- The log shows the edge does check C (an `/object/info/...` call) on C's first
  HITs, but not on C's later HITs. It looks as if the edge remembers a per-user
  access decision for some time, independent of the policy.
- *Smart CDN* (https://supabase.com/docs/guides/storage/cdn/smart-cdn): the
  object is cached "for as long as possible", `cacheControl` sets the browser
  TTL, and the edge copy is invalidated on update or delete (up to 60 s).
- *Purge CDN cache* (https://supabase.com/docs/guides/storage/cdn/purge-cdn-cache):
  a per-object purge with the secret key, up to 60 s to propagate.

**Our questions.**

1. For `/object/authenticated/` on a private bucket with Smart CDN, how is a
   HIT authorized for a user? Is a per-user access decision cached at the
   edge, and for how long?
2. Does `purgeCache(path)` (`DELETE /storage/v1/cdn/<bucket>/<path>`) also drop
   any cached per-user access decision for that object, so the next request by
   a user whose policy now returns false goes to the origin and is refused?
3. Does an object's `cacheControl` (for example `max-age=0` or `no-store`)
   change edge caching or the access-decision caching for authenticated reads,
   or only the browser TTL?
4. Can Smart CDN, or edge caching of authenticated reads, be turned off for one
   private bucket (or the project), so that every authenticated read is
   authorized at the origin? If this is a plan or support-side setting, what are
   the steps and the egress or latency consequences?
5. Is there a documented way to make a withdrawn RLS grant effective
   immediately for direct Storage reads, other than deleting or moving the
   object?

**What we do in the meantime.** When a participant is removed we call
`purgeCache` for each attachment object of that thread. We expect a removed
user's direct request to be refused within about 60 s, and we will confirm it
with the same synthetic walk.

Thank you.

---

## Owner steps

1. Open the Supabase dashboard for the production project, then Support, then
   New ticket, category Storage, severity "Low/Medium (security question)".
2. Paste the text above. Add the project ref if you agree (the form usually adds
   it). Do not attach logs that show user ids or full paths; Support can read
   their own edge logs by the times above.
3. Record the ticket number in the private record and as a one-line note on
   OI-137 in `docs/program/COORDINATION_REGISTER.md`.
4. Do not change Storage or CDN settings in the dashboard before Support
   answers question 4. Any setting change is an owner action and is recorded
   in the register with its date.

## Why the fix is a purge, not a relocation (internal)

Measured 2026-12-01 (read-only): the bucket is private and holds 3 objects,
about 2.1 MB in total, all uploaded with `max-age=3600`.

| Option | Closes the gap? | Risk | Cost |
|---|---|---|---|
| Per-object `cacheControl` `0` (new uploads since #3886) | No. The docs say `cacheControl` sets the browser TTL; Smart CDN caches at the edge "as long as possible". The 2026-12-01 run above shows HITs on a fresh object. | none | none |
| Re-set the cache metadata of old objects | No, for the same reason. It also needs a re-upload (Storage has no metadata-only update). | file rewrite | small |
| Turn off Smart CDN for the bucket or project | We found no documented switch (the docs say Smart CDN is on for Pro and above). Asked in question 4. | unknown | more origin egress and latency for every read |
| **Purge the thread's CDN copies on removal (chosen)** | The documented tool for invalidating an object across all edges (up to 60 s). Whether it also drops the per-user access decision is question 2; the walk decides. | none to data: nothing is copied, moved or deleted, rows and messages stay, no SQL | one API call per attachment of the thread, per removal; the remaining participants' next read is one origin fetch |
| Move each file to a new path on removal | Yes by the docs (delete invalidates every cached entry). | copy-verify-update-delete with a thread lock, a new RED migration, failure modes that can orphan or duplicate files | a copy per file per removal (storage write and egress), more server time |

The purge runs in `apps/web/lib/communication/attachment-cdn-purge.ts`, after
the database accepted the removal. Relocation stays the fallback if the walk
shows the purge does not close direct reads.
