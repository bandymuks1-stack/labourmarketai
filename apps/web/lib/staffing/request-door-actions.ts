"use server";

import { getLocale } from "next-intl/server";

import { sendSmtp, smtpConfigFromEnv } from "../email/smtp";
import { recordPublicFormRefusal, screenPublicFormTiming } from "../security/public-form-guard";
import { persistPublicCompanyNeed } from "./company-need-public-intake";
import {
  isOrderPlan,
  isRequestDoor,
  planOrderIntake,
  requestDoorAlert,
  requestDoorIntake,
  type OrderPlanSlug,
  type RequestDoor,
} from "./request-doors";

/**
 * One commercial request from the landing or a plan order from /pricing. A person is told "received"
 * ONLY when the row is stored: every other outcome keeps what they typed and says so.
 * A filled hidden field, a missing or impossibly fast fill time, a pile of links or an
 * advert (lib/security/public-form-guard.ts) stores and alerts nothing and gets the one
 * generic "could not send, try again later" (`unavailable`), whichever check tripped.
 */
export type RequestDoorResult = "received" | "invalid" | "limited" | "unavailable";

/** The mailbox a person answers these from. */
const ALERT_TO = "info@labourmarket.ai";
/** The person is waiting for "received": a slow mail server must not hold it up. */
const ALERT_WAIT_MS = 8000;

/**
 * One internal mail: the door type and a link to the queue, never a name, a contact or
 * the request's text. Never throws, so a failed alert cannot lose a stored request.
 */
async function alertTeam(request: RequestDoor | OrderPlanSlug): Promise<boolean> {
  try {
    const smtp = smtpConfigFromEnv();
    if (!smtp) return false;
    const sent = sendSmtp(smtp, { to: ALERT_TO, ...requestDoorAlert(request) }).then((r) => r.status === "sent");
    const late = new Promise<boolean>((done) => setTimeout(() => done(false), ALERT_WAIT_MS));
    return await Promise.race([sent, late]);
  } catch {
    return false;
  }
}

export async function submitRequestDoorAction(formData: FormData): Promise<RequestDoorResult> {
  const door = formData.get("door");
  const plan = formData.get("plan");
  const order = door === "plan" && isOrderPlan(plan) ? plan : null;
  if (!order && !isRequestDoor(door)) return "invalid";

  const timing = screenPublicFormTiming((name) => String(formData.get(name) ?? ""));
  if (timing) {
    recordPublicFormRefusal("request-door", timing);
    return "unavailable";
  }

  const locale = await getLocale();
  const read = (name: string) => String(formData.get(name) ?? "").trim();
  const intake = order
    ? planOrderIntake(order, locale, read)
    : isRequestDoor(door)
      ? requestDoorIntake(door, locale, read)
      : null;
  if (!intake) return "invalid";

  const stored = await persistPublicCompanyNeed(intake);
  if (!stored.ok) {
    if (stored.code === "invalid") return "invalid";
    return stored.code === "rate_limited" ? "limited" : "unavailable";
  }

  // The row is the record; the alert only shortens the wait for it. The result is logged
  // (never the content), because the 24-hour promise rests on someone being told.
  const request = order ?? (door as RequestDoor);
  console.info("[request-door] stored", { door, alerted: stored.advertising ? false : await alertTeam(request) });
  return "received";
}
