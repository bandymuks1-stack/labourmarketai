import { getTranslations } from "next-intl/server";
import { NextResponse } from "next/server";
import { z } from "zod";

import { getPortalBillingConfig } from "@/lib/billing/config";
import { listPersonAddOnContracts } from "@/lib/billing/person-addon-account";
import { withdrawPersonAddOn, type WithdrawalReceipt } from "@/lib/billing/person-addon-withdrawal";
import { personAddOnName } from "@/lib/billing/person-addons-core";
import { sellerLines } from "@/lib/billing/seller-lines";
import { getPersonAddOn } from "@/lib/commercial/plan-catalogue";
import { guardedSendTransactionalEmail } from "@/lib/email/send-ledger-store";
import { isActiveLocale } from "@/lib/i18n/config";
import { createClient } from "@/lib/supabase/server";
import { dateLocale } from "@/lib/time/display";

/**
 * A person withdraws from their OWN add-on within 14 days (FN-7.31): all they
 * paid is refunded and the add-on ends. The body names only our own row id,
 * and it must be one of the caller's own add-on rows. It does not follow the
 * sales switch: whoever has bought can withdraw. Nobody has, so today every
 * answer is `not_your_purchase`. The receipt is e-mailed with its time.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Schema = z.object({ subscription: z.string().min(1).max(64), locale: z.string().max(5).optional() }).strict();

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

  const own = await listPersonAddOnContracts({ supabase, userId: user.id, testMode: config.testMode });
  if (own.status === "error") return refuse("withdrawal_unavailable", 503);
  const contract = own.contracts.find((c) => c.id === parsed.data.subscription);
  if (!contract) return refuse("not_your_purchase", 403);

  const { email } = user;
  const locale = isActiveLocale(parsed.data.locale) ? parsed.data.locale! : "en";
  const result = await withdrawPersonAddOn({
    contract,
    ownerId: user.id,
    testMode: config.testMode,
    sendReceipt: async (kind, statedAt) =>
      email ? sendReceipt({ to: email, profileId: user.id, locale, planKey: contract.planKey, statedAt, kind }) : false,
  });
  return result.ok
    ? NextResponse.json({ ok: true, refunded: result.refunded, receiptSent: result.receiptSent })
    : refuse(result.reason, result.status);
}

const OUTCOME = { pending: "withdraw.pending", refunded: "withdraw.done", nothing_charged: "withdraw.doneNoCharge" } as const;

/** The acknowledgement on a durable medium: what was withdrawn from, when, and the outcome. Never throws. */
async function sendReceipt(input: {
  to: string;
  profileId: string;
  locale: string;
  planKey: string;
  statedAt: string;
  kind: WithdrawalReceipt;
}): Promise<boolean> {
  try {
    const t = await getTranslations({ locale: input.locale, namespace: "personAddOns" });
    const addOn = personAddOnName(getPersonAddOn(input.planKey)!.labelKey, (key) => t(key as never));
    const at = new Intl.DateTimeFormat(dateLocale(input.locale), {
      dateStyle: "long", timeStyle: "short", timeZone: "UTC",
    }).format(new Date(input.statedAt));
    const sent = await guardedSendTransactionalEmail(
      {
        to: input.to,
        subject: t("withdraw.mailSubject", { addOn }),
        text: [
          t("withdraw.mailReceived", { addOn, at: `${at} UTC` }),
          t(OUTCOME[input.kind]),
          `${t("seller")}: ${sellerLines(t).join(", ")}`,
          "LabourMarket.ai\ninfo@labourmarket.ai",
        ].join("\n\n"),
      },
      { kind: "transactional", recipientProfileId: input.profileId },
    );
    // "logged" (development and tests) means that no message left the machine.
    if (sent.status === "sent") return true;
    console.warn("[billing/withdraw] receipt not delivered", { status: sent.status });
  } catch {
    console.warn("[billing/withdraw] receipt not delivered", { status: "thrown" });
  }
  return false;
}
