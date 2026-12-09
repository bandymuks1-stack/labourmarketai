import "server-only";

import { raiseIntakeArrivalAlert } from "@/lib/email/platform-email-delivery-store";

/**
 * ONE ARRIVAL ALERT PER STORED NO-SIGNUP REQUEST (owner P0 2026-11-13, per operator
 * since owner decision 2026-12-09), for both anonymous paths: the three landing
 * request doors and the /company-need form.
 *
 * The alert (`intake_immediate`) goes to EACH operator entitled now to review a
 * request (the ONE recipient lookup, `operator_alert_recipients_v1`); the
 * administration mailbox (LM_OWNER_NOTIFY_EMAIL) receives it only when nobody is
 * entitled. It says only that a request of this type is waiting, with a link to
 * the queue. NOTHING is sent to the person who wrote the request, and nothing
 * tells them when they will be answered.
 *
 * The stored row's id is the event: an exact repeat within 24 h gets the same id
 * from the database, so it raises no second alert. The outcome is recorded
 * (lib/email/platform-email-delivery.ts); a failed send is retried, and an alert
 * that could not be raised now is raised by the sweep — once.
 *
 * The person is waiting for "received", so this returns after ALERT_WAIT_MS at the
 * latest; a slower send keeps running and still records its outcome. Never throws:
 * a failed alert cannot lose a stored request.
 */
const ALERT_WAIT_MS = 8000;

export type IntakeAlertResult = "sent" | "duplicate" | "pending" | "not_sent";

export async function notifyTeamOfStoredIntake(intakeId: string | null): Promise<IntakeAlertResult> {
  if (!intakeId) {
    // A stored row without an id cannot be keyed; say so rather than guess.
    console.warn("[intake-alert] stored request has no id; no alert raised");
    return "not_sent";
  }
  try {
    const delivery = raiseIntakeArrivalAlert(intakeId).then((r): IntakeAlertResult =>
      !r ? "not_sent" : r.sent > 0 ? "sent" : r.due > 0 && r.raised === 0 ? "duplicate" : "not_sent",
    );
    const late = new Promise<IntakeAlertResult>((done) => setTimeout(() => done("pending"), ALERT_WAIT_MS));
    return await Promise.race([delivery, late]);
  } catch {
    return "not_sent";
  }
}
