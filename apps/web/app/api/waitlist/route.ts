import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseClientEnv } from "@/lib/env";
import { clientKeyFromHeaders, rateLimit } from "@/lib/security/rate-limit";
import { isSameOriginRequest } from "@/lib/http/same-origin-request";
import type { Database } from "@/lib/supabase/types";
import { logField } from "@/lib/security/log-field";

// Companies / agencies waitlist (PV §10 honesty): M1 only ships worker
// functionality, so non-worker visitors land here. Inserts run as the
// `anon` Postgres role and rely on the `waitlist_insert_anon` RLS policy
// from migration 0005 — no service-role key needed.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({
  email: z.string().email().max(254),
  locale: z.string().trim().max(8).optional().nullable(),
  source: z.string().trim().max(60).default("landing_company_modal"),
});

const PG_UNIQUE_VIOLATION = "23505";

/** Audit M-03: anon INSERT had no throttle. The UNIQUE email constraint blocks
 *  repeats of the same address but not unbounded distinct ones. */
const RATE_LIMIT = { limit: 5, windowMs: 10 * 60 * 1000 } as const;

export async function POST(req: Request) {
  // A cross-site page could otherwise POST distinct addresses into the
  // waitlist from every visitor's browser (walk-spec finding 2026-10-25). The
  // ONE shared same-origin check — the one `/api/assistant/transcript` uses —
  // refuses a foreign Origin, a cross-site Sec-Fetch-Site, a missing Origin
  // without same-origin fetch metadata, and a look-alike host. The only
  // caller is this site's own waitlist modal (a same-origin `fetch`).
  if (!isSameOriginRequest(req)) {
    return NextResponse.json({ ok: false, message: "Forbidden" }, { status: 403 });
  }
  const decision = rateLimit({
    name: "waitlist",
    key: clientKeyFromHeaders(req.headers),
    ...RATE_LIMIT,
  });
  if (decision.limited) {
    return NextResponse.json(
      { ok: false, message: "Too many requests. Please try again later." },
      { status: 429, headers: { "retry-after": String(decision.retryAfterSeconds) } },
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch (err) {
    console.error("[waitlist] invalid JSON body", err);
    return NextResponse.json(
      { ok: false, message: "Invalid request body" },
      { status: 400 },
    );
  }

  // PRIVACY: never log the raw body — it carries the visitor's email (PII).
  const parsed = Schema.safeParse(raw);
  if (!parsed.success) {
    console.error("[waitlist] schema validation failed", parsed.error.flatten());
    return NextResponse.json(
      { ok: false, message: "Please provide a valid email" },
      { status: 422 },
    );
  }

  const { url, anonKey } = requireSupabaseClientEnv();
  const supabase = createSupabaseClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { error } = await supabase.from("waitlist").insert({
    email: parsed.data.email,
    locale: parsed.data.locale ?? null,
    source: parsed.data.source,
  });

  if (error) {
    if (error.code === PG_UNIQUE_VIOLATION) {
      console.log("[waitlist] duplicate email [redacted]");
      // The same answer as a new address: a reply must not reveal whether an
      // e-mail is already listed.
      return NextResponse.json({ ok: true });
    }
    // Audit L-09: `message`/`details`/`hint` echo table and column names into
    // the server log. The code alone is enough to diagnose an insert failure,
    // and it cannot carry schema shape or a fragment of the row.
    console.error("[waitlist] insert failed", { code: error.code });
    return NextResponse.json(
      { ok: false, message: "Could not save right now" },
      { status: 502 },
    );
  }

  console.log("[waitlist] inserted (email redacted), source:", logField(parsed.data.source, 60));
  return NextResponse.json({ ok: true });
}
