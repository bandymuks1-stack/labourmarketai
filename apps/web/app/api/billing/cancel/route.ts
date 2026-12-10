import { NextResponse } from "next/server";
import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { getPortalBillingConfig } from "@/lib/billing/config";
import { getBillingProvider } from "@/lib/billing/provider";
import { listCancelOnlySubscriptions } from "@/lib/billing/own-subscription-cancel";

/**
 * Cancel ONE subscription the caller started themself and cannot reach through
 * the portal (they left the organization or lost its billing role). It ends at
 * the end of the paid period. The body names only our own row id, and it must
 * be one of the caller's own rows; nothing about the organization, its
 * invoices or its cards is returned. The signed webhook moves the row.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({ subscription: z.string().min(1).max(64) }).strict();

const refuse = (reason: string, status: number) => NextResponse.json({ ok: false, reason }, { status });

export async function POST(req: Request) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return refuse("bad_request", 400);
  }
  const parsed = Schema.safeParse(raw);
  if (!parsed.success) return refuse("bad_request", 400);

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return refuse("not_authenticated", 401);

  const config = getPortalBillingConfig();
  if (config.state !== "stripe_test" && config.state !== "stripe_live") return refuse("payments_disabled", 400);

  const own = await listCancelOnlySubscriptions({ supabase, userId: user.id, testMode: config.testMode });
  if (own.status === "error") return refuse("billing_unavailable", 503);
  const target = own.subscriptions.find((s) => s.id === parsed.data.subscription);
  if (!target) return refuse("not_your_subscription", 403);

  const provider = await getBillingProvider();
  if (!provider.cancelSubscriptionAtPeriodEnd) return refuse("payments_disabled", 400);
  const result = await provider.cancelSubscriptionAtPeriodEnd(target.providerSubscriptionId);
  if (!result.ok) {
    if (result.reason === "already_cancelled_once") return refuse(result.reason, 409);
    console.error("[billing/cancel] provider refused", { reason: result.reason });
    return refuse("cancel_failed", 502);
  }
  return NextResponse.json({ ok: true });
}
