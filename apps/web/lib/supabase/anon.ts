import "server-only";

import { createClient as createSupabaseClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseClientEnv } from "@/lib/env";

/**
 * THE ONE COOKIE-LESS ANON CLIENT for reads that are anonymous by definition
 * and shared across callers: the jobs sitemap and the anonymous job preview.
 * It carries no session, so a result read with it can never depend on, or
 * fail because of, one caller's token: a shared (cached / single-flight)
 * read must not let one visitor's expired session fail the others waiting
 * on it. Only `anon`-granted functions answer it; RLS gives it nothing else.
 *
 * Throws when the client env is missing (the callers answer 503, never 500).
 */
let anon: SupabaseClient | null = null;
export function anonClient(): SupabaseClient {
  if (!anon) {
    const { url, anonKey } = requireSupabaseClientEnv();
    anon = createSupabaseClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return anon;
}
