import "server-only";

/**
 * The server half of the platform e-mail delivery control
 * (`platform-email-delivery.ts` holds every rule): the Supabase record, the
 * mailbox sender, and what each e-mail is composed from.
 *
 * SERVICE ROLE, WITHOUT A USER: a retry runs from the scheduled sweep, so every
 * read here goes through the service-role client and is limited to the columns
 * migration 20261210094000 grants. No function in this module takes an id from a
 * browser: the ids come from a row the server has just written (a company save,
 * a stored request) or from the delivery record itself.
 *
 * CONFIGURATION (server env, no code change to move a mailbox):
 *   LM_OWNER_NOTIFY_EMAIL   where registration notices go, and operator alerts
 *                           when no operator is entitled
 *                           (default info@labourmarket.ai)
 *   LM_SUPPORT_REPLY_TO     Reply-To on the welcome e-mail
 *                           (default info@labourmarket.ai)
 *   LM_SMTP_*               the platform mailbox itself (lib/email/smtp.ts);
 *                           the sender is LM_SMTP_FROM
 */
import { CANONICAL_ORIGIN } from "@/lib/domain/canonical";
import {
  companyRegistrationNotice,
  companyWelcomeEmail,
  intakeAlertEmail,
  isSyntheticIntake,
  operatorAlertEmail,
} from "@/lib/email/company-registration-emails";
import { intakeOverdueHours, waitingStage } from "@/lib/admin/company-need-intake-shared";
import { reserveDurableEmailSend } from "@/lib/email/durable-send-guard";
import { notificationEmailLocale } from "@/lib/email/notification-email";
import {
  DELIVERY_KINDS,
  DeliveryRecordUnavailable,
  OPERATOR_ALERT_KINDS,
  deliverEvent,
  raiseOperatorAlerts,
  retryDueDeliveries,
  type Compose,
  type DeliveryDeps,
  type DeliveryEvent,
  type DeliveryFinish,
  type DeliveryKind,
  type DeliveryOutcome,
  type DeliveryRow,
  type DeliveryStatus,
  type DeliveryStore,
  type AlertStage,
  type OperatorAlertKind,
  type OperatorAlertReport,
  type RetrySweepReport,
  type Sender,
  type RecipientLookup,
  type WaitingApplication,
} from "@/lib/email/platform-email-delivery";
import { createSupabaseEmailSendStore } from "@/lib/email/send-ledger-store";
import { sendSmtp, smtpConfigFromEnv } from "@/lib/email/smtp";
import { isSyntheticQaPlusAddress } from "@/lib/email/synthetic-address";
import { requestDoorFromSourcePath, requestDoorOperatorTitle } from "@/lib/staffing/request-doors";
import { createAdminClient } from "@/lib/supabase/admin";

const DEFAULT_MAILBOX = "info@labourmarket.ai";
const ADDRESS = /^[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+$/;

function addressFromEnv(name: string, env: Record<string, string | undefined>): string {
  const v = (env[name] ?? "").trim();
  return ADDRESS.test(v) ? v : DEFAULT_MAILBOX;
}

/** Where internal notices go. Configurable; a malformed value falls back to the default. */
export function ownerNotifyAddress(env: Record<string, string | undefined> = process.env): string {
  return addressFromEnv("LM_OWNER_NOTIFY_EMAIL", env);
}

/** Reply-To on an e-mail to a company. */
export function supportReplyToAddress(env: Record<string, string | undefined> = process.env): string {
  return addressFromEnv("LM_SUPPORT_REPLY_TO", env);
}

/**
 * The header a mailbox rule sorts on: an internal notice carries it, a person's
 * e-mail (and a reply to the welcome e-mail) never does.
 */
export const NOTIFICATION_HEADER = "X-LabourMarket-Notification";

const TABLE = "platform_email_deliveries_v1";
const COLUMNS = "id, event_key, kind, audience, subject_id, locale, status, attempts, last_error, next_attempt_at, created_at, updated_at";
/** Table or column absent, or no privilege: the migration is not applied here. */
const NOT_APPLIED = new Set(["42P01", "42501", "42703", "PGRST204", "PGRST205"]);
const UNIQUE_VIOLATION = "23505";

type Db = ReturnType<typeof createAdminClient>;
// The generated Database type predates this table — the same service-role
// type-escape as lib/admin/company-need-intakes.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (db: Db): any => (db as any).from(TABLE);

function unavailable(error: { code?: string } | null): never {
  throw new DeliveryRecordUnavailable(NOT_APPLIED.has(error?.code ?? "") ? "not_applied" : "error");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function mapRow(r: any): DeliveryRow {
  return {
    id: r.id,
    eventKey: r.event_key,
    kind: r.kind,
    audience: r.audience,
    subjectId: r.subject_id,
    locale: r.locale ?? null,
    status: r.status,
    attempts: r.attempts,
    lastError: r.last_error ?? null,
    nextAttemptAt: r.next_attempt_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function createSupabaseDeliveryStore(getDb: () => Db = createAdminClient): DeliveryStore {
  return {
    async claimNew(e) {
      const { data, error } = await table(getDb())
        .insert({
          event_key: e.eventKey,
          kind: e.kind,
          audience: e.audience,
          subject_id: e.subjectId,
          recipient_profile_id: e.recipientId,
          locale: e.locale,
          status: "sending",
          attempts: 1,
          created_at: e.nowIso,
          updated_at: e.nowIso,
        })
        .select(COLUMNS)
        .maybeSingle();
      if (error?.code === UNIQUE_VIOLATION) return null;
      if (error || !data) unavailable(error);
      return mapRow(data);
    },
    async claimRetry(id, attempts, nowIso) {
      const { data, error } = await table(getDb())
        .update({ status: "sending", attempts: attempts + 1, updated_at: nowIso, next_attempt_at: null })
        .eq("id", id)
        .eq("status", "retry_wait")
        .eq("attempts", attempts)
        .select(COLUMNS);
      if (error) unavailable(error);
      const rows = (data ?? []) as unknown[];
      return rows.length === 1 ? mapRow(rows[0]) : null;
    },
    async finish(id, attempts, f: DeliveryFinish, nowIso) {
      const { error } = await table(getDb())
        .update({
          status: f.status,
          last_error: f.lastError,
          message_id: f.messageId,
          next_attempt_at: f.nextAttemptAt,
          sent_at: f.sentAt,
          updated_at: nowIso,
        })
        .eq("id", id)
        .eq("status", "sending")
        .eq("attempts", attempts);
      if (error) unavailable(error);
    },
    async listDue(nowIso, limit) {
      const { data, error } = await table(getDb())
        .select(COLUMNS)
        .eq("status", "retry_wait")
        .lte("next_attempt_at", nowIso)
        .order("next_attempt_at", { ascending: true })
        .limit(limit);
      if (error) unavailable(error);
      return ((data ?? []) as unknown[]).map(mapRow);
    },
    async knownEventKeys(eventKeys) {
      if (eventKeys.length === 0) return new Set<string>();
      const { data, error } = await table(getDb()).select("event_key").in("event_key", [...eventKeys]);
      if (error) unavailable(error);
      return new Set(((data ?? []) as { event_key: string }[]).map((r) => r.event_key));
    },
    async listStaleSending(beforeIso, limit) {
      const { data, error } = await table(getDb())
        .select(COLUMNS)
        .eq("status", "sending")
        .lt("updated_at", beforeIso)
        .order("updated_at", { ascending: true })
        .limit(limit);
      if (error) unavailable(error);
      return ((data ?? []) as unknown[]).map(mapRow);
    },
  };
}

/**
 * The platform mailbox. `sent` only after the mail server accepted the message
 * (lib/email/smtp.ts). An e-mail to a COMPANY first takes a slot in the durable
 * send ledger (per-organization and per-recipient caps, lib/email/durable-send-guard.ts);
 * an internal notice does not — it is bounded by one-per-event and by the intake
 * ceilings in the database, and the owner mailbox must not be capped at five a day.
 */
export const mailboxSender: Sender = async (email, audience) => {
  if (isSyntheticQaPlusAddress(email.to)) return { status: "suppressed", reason: "synthetic_address" };
  const smtp = smtpConfigFromEnv();
  if (!smtp) return { status: "failed", reason: "not_configured", retryable: true };
  if (audience === "company") {
    const slot = await reserveDurableEmailSend(createSupabaseEmailSendStore(), {
      recipientEmail: email.to,
      organizationId: email.organizationId ?? null,
      kind: "transactional",
    });
    if (!slot.allowed) return { status: "failed", reason: "rate_limited", retryable: true };
  }
  const r = await sendSmtp(smtp, {
    to: email.to,
    subject: email.subject,
    text: email.text,
    html: email.html,
    replyTo: email.replyTo,
    headers: email.headers,
  });
  if (r.status === "sent") return { status: "sent", messageId: r.messageId };
  if (r.status === "not_configured") return { status: "failed", reason: "not_configured", retryable: true };
  // The message body had already been handed to the server when the connection
  // failed (lib/email/delivery-failure.ts): it may have been delivered. Sending it
  // again could be a second e-mail, so this attempt is terminal and visible as
  // `outcome_unknown` — the same rule as a process that died mid-send.
  if (r.detail?.messageTransmitted) return { status: "failed", reason: "outcome_unknown", retryable: false };
  return { status: "failed", reason: r.reason, retryable: !r.reason.startsWith("invalid_") };
};

/**
 * "The e-mail address is confirmed, or the social sign-in is complete" (owner
 * P0 2026-11-13) is decided by the ONE existing rule, not a second one here:
 * `email_is_verified_v1(profile, address)` (migration 20261003151000) — a
 * confirmed address, a verified Google / LinkedIn identity, or a completed
 * mailbox proof, for THIS profile and THIS address. A session, the JWT or
 * `profiles.email` alone prove nothing (lib/auth/email-verification.ts).
 *
 * `null` = the rule could not be asked (function absent, no privilege, database
 * error). That is never read as "verified": the welcome e-mail waits.
 */
async function addressIsVerified(db: Db, profileId: string, address: string): Promise<boolean | null> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (db as any).rpc("email_is_verified_v1", { p_profile_id: profileId, p_email: address });
  if (error || typeof data !== "boolean") return null;
  return data;
}

type OrgRow = {
  id: string;
  legal_name: string | null;
  display_name: string | null;
  country: string | null;
  owner_profile_id: string | null;
};

const ADMIN_COMPANIES_PATH = "/lt/dashboard/admin/company-verification";
const ADMIN_QUEUE_PATH = "/lt/dashboard/admin/company-need-intakes";

type WaitingRow = WaitingApplication & { readonly country: string | null };
const WAITING_ENTITIES = new Set<WaitingApplication["entity"]>(["company_need_public_intakes", "organization_claims", "companies"]);
const GEN = /^[0-9]{1,16}$/;

/**
 * WHAT WAITS ON AN OPERATOR, from the ONE definition: `waiting_applications_v1()`
 * (migration 20261210095000, definer rights, EXECUTE for service_role only). No
 * name, no contact. Throws `DeliveryRecordUnavailable` when it cannot be read —
 * then no alert is raised, and none is guessed.
 */
export async function readWaitingApplications(getDb: () => Db = createAdminClient): Promise<readonly WaitingRow[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (getDb() as any).rpc("waiting_applications_v1");
  if (error || !Array.isArray(data)) {
    throw new DeliveryRecordUnavailable(["42883", "PGRST202", "42501"].includes(error?.code ?? "") ? "not_applied" : "error");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data as any[])
    .filter((r) => WAITING_ENTITIES.has(r?.entity) && typeof r?.entity_id === "string" && typeof r?.since === "string")
    .map((r) => ({
      entity: r.entity,
      entityId: String(r.entity_id).toLowerCase(),
      since: r.since,
      generation: typeof r.generation === "string" && GEN.test(r.generation) ? r.generation : null,
      country: typeof r.country === "string" && r.country.trim() ? r.country.trim() : null,
    }));
}

const ALERT_ENTITY: Record<"intake" | "claim" | "verification", WaitingApplication["entity"]> = {
  intake: "company_need_public_intakes",
  claim: "organization_claims",
  verification: "companies",
};

export type OperatorRecipient = { readonly profileId: string; readonly email: string };

/**
 * THE ONE RECIPIENT LOOKUP for operator alerts: `operator_alert_recipients_v1(entity,
 * stage)` (migration 20261210095000, definer rights, EXECUTE for service_role only)
 * — the operators who can review that application type now, from server-side rights:
 * administrators (profiles.active_role / profile_roles, the two signals of is_admin()),
 * and for an organization claim before its escalation also the active holders of the
 * `marketplace_company_ingest` capability. Throws when it cannot be read.
 */
export async function readOperatorRecipients(
  entity: WaitingApplication["entity"],
  stage: AlertStage,
  getDb: () => Db = createAdminClient,
): Promise<readonly OperatorRecipient[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (getDb() as any).rpc("operator_alert_recipients_v1", { p_entity: entity, p_stage: stage });
  if (error || !Array.isArray(data)) {
    throw new DeliveryRecordUnavailable(["42883", "PGRST202", "42501"].includes(error?.code ?? "") ? "not_applied" : "error");
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data as any[])
    .filter((r) => typeof r?.profile_id === "string" && typeof r?.email === "string" && /^[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+$/.test(r.email.trim()))
    .map((r) => ({ profileId: String(r.profile_id).toLowerCase(), email: r.email.trim() }));
}

const UUID_SEGMENT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** `kind:subject[:round][:recipient]` → its round and recipient. */
function parseAlertKey(eventKey: string): { generation: string | null; recipientId: string | null } {
  const rest = eventKey.split(":").slice(2);
  return {
    generation: rest.find((x) => GEN.test(x)) ?? null,
    recipientId: rest.find((x) => UUID_SEGMENT.test(x)) ?? null,
  };
}

function isOperatorAlertKind(kind: DeliveryKind): kind is OperatorAlertKind {
  return (OPERATOR_ALERT_KINDS as readonly string[]).includes(kind);
}

/** What each e-mail is made of, read from the live rows at the moment of sending. */
export function createComposer(getDb: () => Db = createAdminClient, env: Record<string, string | undefined> = process.env): Compose {
  return async (row) => {
    const db = getDb();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const any = db as any;

    if (isOperatorAlertKind(row.kind)) {
      // Re-read at send time: an application an operator has handled since is not alerted.
      const [prefix, stage] = row.kind.split("_") as ["intake" | "claim" | "verification", AlertStage];
      let waiting: readonly WaitingRow[];
      try {
        waiting = await readWaitingApplications(getDb);
      } catch {
        return { kind: "cannot", reason: "waiting_unreadable", retryable: true };
      }
      const { generation, recipientId } = parseAlertKey(row.eventKey);
      const item = waiting.find(
        (w) => w.entity === ALERT_ENTITY[prefix] && w.entityId === row.subjectId.toLowerCase() && (w.generation ?? null) === generation,
      );
      if (!item) return { kind: "skip", reason: "no_longer_waiting" };
      // A per-person alert goes only to an operator who is STILL entitled, at the
      // address the ONE lookup returns now; nobody entitled → the administration mailbox.
      let to = ownerNotifyAddress(env);
      if (recipientId) {
        let entitled: readonly OperatorRecipient[];
        try {
          entitled = await readOperatorRecipients(ALERT_ENTITY[prefix], stage, getDb);
        } catch {
          return { kind: "cannot", reason: "recipients_unreadable", retryable: true };
        }
        const person = entitled.find((r) => r.profileId === recipientId);
        if (!person) return { kind: "skip", reason: "recipient_not_entitled" };
        to = person.email;
      }
      if (row.kind === "intake_immediate") {
        // A stored request's arrival: which door it came through and whether it is a
        // test, read from the live row. The company name is read ONLY to see whether
        // it starts with the test mark; the name itself never enters the e-mail.
        const { data, error } = await any.from("company_need_public_intakes").select("id, source_path, company_name").eq("id", row.subjectId).maybeSingle();
        if (error) return { kind: "cannot", reason: "intake_unreadable", retryable: true };
        if (!data) return { kind: "skip", reason: "no_longer_waiting" };
        const door = requestDoorFromSourcePath(data.source_path as string | null);
        const built = intakeAlertEmail({
          title: door ? requestDoorOperatorTitle(door) : "Įmonės poreikio užklausa",
          queueUrl: `${CANONICAL_ORIGIN}${ADMIN_QUEUE_PATH}#${row.subjectId}`,
          siteUrl: CANONICAL_ORIGIN,
          synthetic: isSyntheticIntake(data.company_name as string | null),
        });
        return { kind: "send", email: { to, ...built, headers: { [NOTIFICATION_HEADER]: door ? "request" : "company-need" } } };
      }
      const reviewUrl =
        prefix === "intake"
          ? `${CANONICAL_ORIGIN}${ADMIN_QUEUE_PATH}#${row.subjectId}`
          : prefix === "verification"
            ? `${CANONICAL_ORIGIN}${ADMIN_COMPANIES_PATH}#company-${row.subjectId}`
            : null;
      const built = operatorAlertEmail({
        application: prefix,
        stage,
        waitedHours: (Date.now() - Date.parse(item.since)) / 3_600_000,
        countryCode: item.country,
        reference: row.subjectId.slice(0, 8),
        reviewUrl,
        // Claims have no admin page: the working review path is the operator's own
        // LabourMarket.ai MCP connection (company.claims.list, then company.claim.decide).
        reviewHint: reviewUrl ? null : `${CANONICAL_ORIGIN}/api/mcp · company.claims.list → company.claim.decide (nr. ${row.subjectId})`,
        siteUrl: CANONICAL_ORIGIN,
      });
      return {
        kind: "send",
        email: { to, ...built, headers: { [NOTIFICATION_HEADER]: `operator-${stage}` } },
      };
    }

    // Both registration e-mails start from the company the save returned.
    const { data: orgData, error: orgErr } = await any
      .from("organizations")
      .select("id, legal_name, display_name, country, owner_profile_id")
      .eq("legacy_company_id", row.subjectId)
      .eq("organization_type", "company")
      .maybeSingle();
    if (orgErr) return { kind: "cannot", reason: "organization_unreadable", retryable: true };
    const org = orgData as OrgRow | null;
    if (!org) return { kind: "cannot", reason: "organization_gone", retryable: false };

    let profile: { email: string | null; full_name: string | null; locale: string | null } | null = null;
    if (org.owner_profile_id) {
      const { data, error } = await any.from("profiles").select("id, email, full_name, locale").eq("id", org.owner_profile_id).maybeSingle();
      if (error) return { kind: "cannot", reason: "contact_unreadable", retryable: true };
      profile = data ?? null;
    }

    if (row.kind === "company_registration_notice") {
      const { count, error } = await any
        .from("customer_requests")
        .select("organization_id", { count: "exact", head: true })
        .eq("organization_id", org.id)
        .eq("status", "submitted");
      const built = companyRegistrationNotice({
        organizationName: org.legal_name ?? org.display_name ?? "",
        countryCode: org.country,
        registeredAtIso: row.createdAt,
        contactName: profile?.full_name ?? null,
        contactEmail: profile?.email ?? null,
        adminUrl: `${CANONICAL_ORIGIN}${ADMIN_COMPANIES_PATH}#company-${row.subjectId}`,
        // Unreadable is "could not tell", never "no".
        publishedNeeds: error || typeof count !== "number" ? null : count,
        siteUrl: CANONICAL_ORIGIN,
      });
      return { kind: "send", email: { to: ownerNotifyAddress(env), ...built, headers: { [NOTIFICATION_HEADER]: "company-registration" } } };
    }

    // company_welcome — only to the account's own address, and only once that
    // address is verified for that account. Never to a contact address somebody
    // typed into the company form.
    const address = (profile?.email ?? "").trim();
    if (!org.owner_profile_id || !address) return { kind: "cannot", reason: "no_recipient", retryable: false };
    const verified = await addressIsVerified(db, org.owner_profile_id, address);
    if (verified === null) return { kind: "cannot", reason: "verification_unavailable", retryable: true };
    if (!verified) return { kind: "cannot", reason: "email_not_confirmed", retryable: true };
    const built = companyWelcomeEmail({ locale: notificationEmailLocale(row.locale ?? profile?.locale), siteUrl: CANONICAL_ORIGIN });
    return {
      kind: "send",
      email: { to: address, subject: built.subject, text: built.text, html: built.html, replyTo: supportReplyToAddress(env), organizationId: org.id },
    };
  };
}

function deps(): DeliveryDeps {
  return {
    store: createSupabaseDeliveryStore(),
    send: mailboxSender,
    compose: createComposer(),
    // Kind and a machine code only — never an address, a name or an id.
    log: (marker, detail) => console.warn(marker, detail),
  };
}

let override: DeliveryDeps | null = null;
/** Test seam. */
export function __setPlatformEmailDepsForTests(d: DeliveryDeps | null): void {
  override = d;
}

/** Deliver one event's e-mail at most once and record the outcome. Never throws. */
export async function deliverPlatformEmail(event: DeliveryEvent): Promise<DeliveryOutcome> {
  try {
    const outcome = await deliverEvent(override ?? deps(), event);
    console.info("[email/delivery]", { kind: event.kind, outcome: outcome.outcome });
    return outcome;
  } catch {
    // e.g. the service env is missing: nothing was sent, and it is said so.
    console.warn("[email/delivery] not attempted", { kind: event.kind });
    return { outcome: "failed_unrecorded", reason: "not_attempted" };
  }
}

/**
 * A company has registered (its organization now has a name): the internal notice
 * and the welcome e-mail, each its own event. `locale` is the language the person
 * registered in.
 */
export async function deliverCompanyRegistrationEmails(input: { readonly companyId: string; readonly locale?: string | null }): Promise<void> {
  await deliverPlatformEmail({ kind: "company_registration_notice", subjectId: input.companyId });
  await deliverPlatformEmail({ kind: "company_welcome", subjectId: input.companyId, locale: input.locale ? notificationEmailLocale(input.locale) : null });
}

export type SweepResult =
  | { readonly kind: "ok"; readonly report: RetrySweepReport; readonly operatorAlerts: OperatorAlertReport }
  | { readonly kind: "unavailable"; readonly code: string };

let waitingOverride: (() => Promise<readonly WaitingApplication[]>) | null = null;
let recipientsOverride: RecipientLookup | null = null;
/** Test seam. */
export function __setOperatorRecipientsForTests(lookup: RecipientLookup | null): void {
  recipientsOverride = lookup;
}
/** Test seam. */
export function __setWaitingApplicationsForTests(read: (() => Promise<readonly WaitingApplication[]>) | null): void {
  waitingOverride = read;
}

/**
 * The ONE scheduled sweep of the platform e-mails (app/api/cron/platform-emails,
 * VPS cron every 10 minutes): retry what is due, then raise the operator alerts
 * (reminder / escalation) for applications still waiting. Without the record or
 * the waiting list nothing is raised.
 */
export async function runPlatformEmailSweep(): Promise<SweepResult> {
  try {
    const d = override ?? deps();
    const report = await retryDueDeliveries(d);
    const waiting = await (waitingOverride ?? (() => readWaitingApplications()))();
    const overdueHours = intakeOverdueHours();
    const operatorAlerts = await raiseOperatorAlerts(
      d,
      waiting,
      (h) => waitingStage(h, overdueHours),
      recipientLookup(),
    );
    return { kind: "ok", report, operatorAlerts };
  } catch (e) {
    return { kind: "unavailable", code: e instanceof DeliveryRecordUnavailable ? e.code : "error" };
  }
}

/**
 * A stored no-signup request (a landing request door or the /company-need form):
 * its arrival alert, `intake_immediate`, to EACH operator entitled now — the SAME
 * path the sweep uses (one recipient lookup, one event per recipient, the
 * administration mailbox only when nobody is entitled). A repeat of the same row
 * raises nothing: its keys are already recorded. If it cannot be raised now (the
 * record or the lookup is unavailable), the request stays waiting and the next
 * sweep raises it — once. Null = not raised now. Never throws.
 */
export async function raiseIntakeArrivalAlert(intakeId: string): Promise<OperatorAlertReport | null> {
  try {
    const d = override ?? deps();
    const now = (d.now ?? Date.now)();
    return await raiseOperatorAlerts(
      d,
      [{ entity: "company_need_public_intakes", entityId: intakeId.toLowerCase(), since: new Date(now).toISOString(), generation: null }],
      () => null,
      recipientLookup(),
    );
  } catch {
    console.warn("[email/delivery] arrival alert not raised now; the sweep raises it");
    return null;
  }
}

function recipientLookup(): RecipientLookup {
  return recipientsOverride ?? (async (entity, stage) => (await readOperatorRecipients(entity, stage)).map((r) => r.profileId));
}

export type DeliveryProblem = {
  readonly id: string;
  readonly kind: DeliveryKind;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly lastError: string | null;
  readonly createdAt: string;
  readonly nextAttemptAt: string | null;
};

export type DeliveryProblemsResult =
  | { readonly kind: "ok"; readonly failed: readonly DeliveryProblem[]; readonly waiting: readonly DeliveryProblem[] }
  /** The record could not be read (not applied here, or a database error). */
  | { readonly kind: "unavailable" };

/**
 * What the administrator must see: every e-mail that failed for good, and those
 * still waiting for a retry. The CALLER authorises (superadmin page); this reads
 * with the service role and returns no personal data — the record holds none.
 */
export async function listDeliveryProblems(limit = 50): Promise<DeliveryProblemsResult> {
  try {
    const { data, error } = await table(createAdminClient())
      .select(COLUMNS)
      .in("status", ["failed", "retry_wait"])
      .order("created_at", { ascending: true })
      .limit(limit);
    if (error) return { kind: "unavailable" };
    const rows = ((data ?? []) as unknown[])
      .map(mapRow)
      .filter((r) => (DELIVERY_KINDS as readonly string[]).includes(r.kind))
      .map((r) => ({ id: r.id, kind: r.kind, status: r.status, attempts: r.attempts, lastError: r.lastError, createdAt: r.createdAt, nextAttemptAt: r.nextAttemptAt }));
    return { kind: "ok", failed: rows.filter((r) => r.status === "failed"), waiting: rows.filter((r) => r.status === "retry_wait") };
  } catch {
    return { kind: "unavailable" };
  }
}
