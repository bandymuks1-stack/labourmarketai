import { describe, expect, it } from "vitest";

import {
  DeliveryRecordUnavailable,
  MAX_ATTEMPTS,
  RETRY_DELAYS_MS,
  STALE_SENDING_MS,
  deliverEvent,
  deliveryEventKey,
  dueOperatorAlerts,
  raiseOperatorAlerts,
  reasonCode,
  retryDueDeliveries,
  type WaitingApplication,
  type Compose,
  type DeliveryDeps,
  type DeliveryFinish,
  type DeliveryRow,
  type DeliveryStore,
  type OutboundEmail,
  type SendResult,
} from "./platform-email-delivery";

/** Synthetic ids only. */
const COMPANY = "00000000-0000-4000-8000-0000000000c1";
const INTAKE = "00000000-0000-4000-8000-0000000000d1";

/** The record as the database keeps it: a unique event key and compare-and-set writes. */
function memoryStore() {
  const rows = new Map<string, DeliveryRow & { messageId: string | null; sentAt: string | null }>();
  let n = 0;
  const store: DeliveryStore = {
    async claimNew(e) {
      if ([...rows.values()].some((r) => r.eventKey === e.eventKey)) return null;
      const row = {
        id: `row-${++n}`,
        eventKey: e.eventKey,
        kind: e.kind,
        audience: e.audience,
        subjectId: e.subjectId,
        locale: e.locale,
        status: "sending" as const,
        attempts: 1,
        lastError: null,
        nextAttemptAt: null,
        createdAt: e.nowIso,
        updatedAt: e.nowIso,
        messageId: null,
        sentAt: null,
      };
      rows.set(row.id, row);
      return row;
    },
    async claimRetry(id, attempts, nowIso) {
      const r = rows.get(id);
      if (!r || r.status !== "retry_wait" || r.attempts !== attempts) return null;
      const next = { ...r, status: "sending" as const, attempts: attempts + 1, updatedAt: nowIso, nextAttemptAt: null };
      rows.set(id, next);
      return next;
    },
    async finish(id, attempts, f: DeliveryFinish, nowIso) {
      const r = rows.get(id);
      if (!r || r.status !== "sending" || r.attempts !== attempts) return;
      rows.set(id, { ...r, status: f.status, lastError: f.lastError, messageId: f.messageId, nextAttemptAt: f.nextAttemptAt, sentAt: f.sentAt, updatedAt: nowIso });
    },
    async listDue(nowIso) {
      return [...rows.values()].filter((r) => r.status === "retry_wait" && r.nextAttemptAt !== null && r.nextAttemptAt <= nowIso);
    },
    async listStaleSending(beforeIso) {
      return [...rows.values()].filter((r) => r.status === "sending" && r.updatedAt < beforeIso);
    },
    async knownEventKeys(keys) {
      const all = new Set([...rows.values()].map((r) => r.eventKey));
      return new Set(keys.filter((k) => all.has(k)));
    },
  };
  return { store, rows };
}

function harness(results: SendResult[] | ((n: number) => SendResult), compose?: Compose) {
  const { store, rows } = memoryStore();
  const sent: OutboundEmail[] = [];
  const clock = { ms: Date.parse("2026-11-13T20:00:00Z") };
  const logs: string[] = [];
  const deps: DeliveryDeps = {
    store,
    now: () => clock.ms,
    log: (m) => logs.push(m),
    compose:
      compose ??
      (async (row) => ({
        kind: "send",
        email: { to: row.audience === "internal" ? "owner@example.test" : "company@example.test", subject: "s", text: "t", html: "<p>t</p>" },
      })),
    send: async (email) => {
      sent.push(email);
      const i = sent.length - 1;
      return typeof results === "function" ? results(i) : (results[i] ?? results[results.length - 1]);
    },
  };
  return { deps, rows, sent, clock, logs, only: () => [...rows.values()][0] };
}

const OK: SendResult = { status: "sent", messageId: "<id@example.test>" };
const DOWN: SendResult = { status: "failed", reason: "smtp_rcpt_to_451", retryable: true };

describe("T1 — a company registration is notified once and recorded", () => {
  it("one send, one record, status sent", async () => {
    const h = harness([OK]);
    const out = await deliverEvent(h.deps, { kind: "company_registration_notice", subjectId: COMPANY });
    expect(out).toEqual({ outcome: "sent", attempts: 1, reason: null });
    expect(h.sent).toHaveLength(1);
    expect(h.rows.size).toBe(1);
    expect(h.only()).toMatchObject({
      eventKey: `company_registration_notice:${COMPANY}`,
      kind: "company_registration_notice",
      audience: "internal",
      status: "sent",
      attempts: 1,
      lastError: null,
      messageId: "<id@example.test>",
    });
  });

  it("the notice and the welcome are two separate events for one company", async () => {
    const h = harness([OK]);
    await deliverEvent(h.deps, { kind: "company_registration_notice", subjectId: COMPANY });
    await deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY, locale: "pl" });
    expect(h.sent.map((e) => e.to)).toEqual(["owner@example.test", "company@example.test"]);
    expect([...h.rows.values()].map((r) => [r.kind, r.audience, r.locale, r.status])).toEqual([
      ["company_registration_notice", "internal", null, "sent"],
      ["company_welcome", "company", "pl", "sent"],
    ]);
  });
});

describe("T6 — one event never sends twice", () => {
  it("a second call for the same event sends nothing", async () => {
    const h = harness([OK]);
    await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE });
    expect(await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE })).toEqual({ outcome: "duplicate" });
    expect(await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE.toUpperCase() })).toEqual({ outcome: "duplicate" });
    expect(h.sent).toHaveLength(1);
    expect(h.rows.size).toBe(1);
  });

  it("two instances racing for the same event: exactly one sends", async () => {
    const h = harness([OK]);
    const both = await Promise.all([
      deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY }),
      deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY }),
    ]);
    expect(both.map((o) => o.outcome).sort()).toEqual(["duplicate", "sent"]);
    expect(h.sent).toHaveLength(1);
  });

  it("a failed event is not re-sent by a new call either — only the sweep retries it", async () => {
    const h = harness([DOWN, OK]);
    await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE });
    expect(await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE })).toEqual({ outcome: "duplicate" });
    expect(h.sent).toHaveLength(1);
  });

  it("two sweeps at once cannot both take the same retry", async () => {
    const h = harness((i) => (i === 0 ? DOWN : OK));
    await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE });
    h.clock.ms += RETRY_DELAYS_MS[0];
    const [a, b] = await Promise.all([retryDueDeliveries(h.deps), retryDueDeliveries(h.deps)]);
    expect(a.sent + b.sent).toBe(1);
    expect(h.sent).toHaveLength(2);
    expect(h.only().status).toBe("sent");
  });

  it("an already sent e-mail is never picked up by the sweep", async () => {
    const h = harness([OK]);
    await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE });
    h.clock.ms += 30 * 24 * 3_600_000;
    expect(await retryDueDeliveries(h.deps)).toMatchObject({ due: 0, sent: 0, unknownClosed: 0 });
    expect(h.sent).toHaveLength(1);
  });

  it("the event key is the kind and the subject, nothing personal", () => {
    expect(deliveryEventKey("company_welcome", COMPANY)).toBe(`company_welcome:${COMPANY}`);
    expect(deliveryEventKey("company_welcome", COMPANY)).toMatch(/^[a-z_]{3,40}:[0-9a-f-]{36}$/);
  });
});

describe("T5 — a failure is recorded, retried a bounded number of times, and stays visible", () => {
  for (const kind of ["company_registration_notice", "company_welcome", "intake_immediate"] as const) {
    it(`${kind}: failed record → retries → failed for good after ${MAX_ATTEMPTS} tries`, async () => {
      const h = harness(() => DOWN);
      const first = await deliverEvent(h.deps, { kind, subjectId: COMPANY });
      expect(first).toEqual({ outcome: "retry_wait", attempts: 1, reason: "smtp_rcpt_to_451" });
      expect(h.only()).toMatchObject({ status: "retry_wait", attempts: 1, lastError: "smtp_rcpt_to_451" });
      expect(h.only().nextAttemptAt).toBe(new Date(h.clock.ms + RETRY_DELAYS_MS[0]).toISOString());

      // Not due yet → the sweep does nothing.
      expect((await retryDueDeliveries(h.deps)).due).toBe(0);

      for (let tryNo = 2; tryNo <= MAX_ATTEMPTS; tryNo++) {
        h.clock.ms += RETRY_DELAYS_MS[tryNo - 2];
        const report = await retryDueDeliveries(h.deps);
        expect(report.due).toBe(1);
        expect(h.only().attempts).toBe(tryNo);
      }
      // After the last try: terminal, with its reason, still in the record.
      expect(h.only()).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, lastError: "smtp_rcpt_to_451", nextAttemptAt: null });
      expect(h.sent).toHaveLength(MAX_ATTEMPTS);

      // No further try, ever — and the row is not removed.
      h.clock.ms += 365 * 24 * 3_600_000;
      expect(await retryDueDeliveries(h.deps)).toMatchObject({ due: 0, sent: 0, failed: 0 });
      expect(h.sent).toHaveLength(MAX_ATTEMPTS);
      expect(h.rows.size).toBe(1);
      expect(h.only().status).toBe("failed");
    });
  }

  it("a retry that succeeds ends as sent with the attempt count kept", async () => {
    const h = harness((i) => (i < 2 ? DOWN : OK));
    await deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY });
    h.clock.ms += RETRY_DELAYS_MS[0];
    await retryDueDeliveries(h.deps);
    h.clock.ms += RETRY_DELAYS_MS[1];
    expect(await retryDueDeliveries(h.deps)).toMatchObject({ due: 1, sent: 1 });
    expect(h.only()).toMatchObject({ status: "sent", attempts: 3, lastError: null });
  });

  it("a failure that cannot improve is terminal at once (no pointless retries)", async () => {
    const h = harness([{ status: "failed", reason: "invalid_address", retryable: false }]);
    expect(await deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY })).toMatchObject({ outcome: "failed", reason: "invalid_address" });
    expect(h.only()).toMatchObject({ status: "failed", attempts: 1, nextAttemptAt: null });
  });

  it("nothing to send to (the organization is gone) is a recorded failure, not silence", async () => {
    const h = harness([OK], async () => ({ kind: "cannot", reason: "organization_gone", retryable: false }));
    await deliverEvent(h.deps, { kind: "company_registration_notice", subjectId: COMPANY });
    expect(h.sent).toHaveLength(0);
    expect(h.only()).toMatchObject({ status: "failed", lastError: "organization_gone" });
  });

  it("a throwing transport is a recorded, retryable failure", async () => {
    const h = harness([OK], async () => {
      throw new Error("db down");
    });
    expect(await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: INTAKE })).toMatchObject({ outcome: "retry_wait", reason: "attempt_threw" });
  });

  it("an attempt whose outcome is unknown is NOT re-sent; it becomes a visible failure", async () => {
    const h = harness([OK]);
    // The process died between "send" and "record": the row is left in `sending`.
    await h.deps.store.claimNew({ eventKey: deliveryEventKey("company_welcome", COMPANY), kind: "company_welcome", audience: "company", subjectId: COMPANY, locale: null, recipientId: null, nowIso: new Date(h.clock.ms).toISOString() });
    h.clock.ms += STALE_SENDING_MS - 1000;
    expect((await retryDueDeliveries(h.deps)).unknownClosed).toBe(0);
    h.clock.ms += 2000;
    expect((await retryDueDeliveries(h.deps)).unknownClosed).toBe(1);
    expect(h.only()).toMatchObject({ status: "failed", lastError: "outcome_unknown" });
    expect(h.sent).toHaveLength(0);
  });

  it("a synthetic QA address is recorded as suppressed, never sent, never retried", async () => {
    const h = harness([{ status: "suppressed", reason: "synthetic_address" }]);
    expect(await deliverEvent(h.deps, { kind: "company_welcome", subjectId: COMPANY })).toMatchObject({ outcome: "suppressed" });
    h.clock.ms += 24 * 3_600_000;
    expect((await retryDueDeliveries(h.deps)).due).toBe(0);
  });

  it("an error is stored as a short machine code, never a server's reply text", () => {
    expect(reasonCode("smtp_rcpt_to_550")).toBe("smtp_rcpt_to_550");
    expect(reasonCode("550 5.1.1 <person@example.test>: Recipient address rejected")).toMatch(/^[a-z0-9_]{1,60}$/);
    expect(reasonCode("")).toBe("unknown");
  });
});

describe("when the record itself is unavailable (migration not applied, database down)", () => {
  const broken: DeliveryStore = {
    claimNew: async () => {
      throw new DeliveryRecordUnavailable("not_applied");
    },
    claimRetry: async () => null,
    finish: async () => {},
    listDue: async () => {
      throw new DeliveryRecordUnavailable("not_applied");
    },
    listStaleSending: async () => {
      throw new DeliveryRecordUnavailable("not_applied");
    },
    knownEventKeys: async () => {
      throw new DeliveryRecordUnavailable("not_applied");
    },
  };

  it("the internal registration notice is still sent once, and the gap is logged", async () => {
    const h = harness([OK]);
    const out = await deliverEvent({ ...h.deps, store: broken }, { kind: "company_registration_notice", subjectId: COMPANY });
    expect(out).toEqual({ outcome: "sent_unrecorded", reason: null });
    expect(h.sent).toHaveLength(1);
    expect(h.logs.join()).toContain("RECORD UNAVAILABLE");
  });

  it("a stored request's arrival alert is NOT sent unrecorded: the request stays waiting and the sweep raises it once", async () => {
    const h = harness([OK]);
    expect(await deliverEvent({ ...h.deps, store: broken }, { kind: "intake_immediate", subjectId: INTAKE, recipientId: "00000000-0000-4000-8000-00000000aa01" })).toEqual({
      outcome: "not_sent_no_record",
    });
    expect(await deliverEvent({ ...h.deps, store: broken }, { kind: "intake_immediate", subjectId: INTAKE })).toEqual({ outcome: "not_sent_no_record" });
    expect(h.sent).toHaveLength(0);
  });

  it("an e-mail to a company is NOT sent: nothing could prove it would not repeat", async () => {
    const h = harness([OK]);
    expect(await deliverEvent({ ...h.deps, store: broken }, { kind: "company_welcome", subjectId: COMPANY })).toEqual({ outcome: "not_sent_no_record" });
    expect(h.sent).toHaveLength(0);
  });

  it("an operator alert is NOT sent unrecorded: the sweep would repeat it every run", async () => {
    const h = harness([OK]);
    expect(await deliverEvent({ ...h.deps, store: broken }, { kind: "intake_reminder", subjectId: INTAKE })).toEqual({ outcome: "not_sent_no_record" });
    await expect(
      raiseOperatorAlerts({ ...h.deps, store: broken }, [{ entity: "company_need_public_intakes", entityId: INTAKE, since: "2026-11-12T00:00:00Z", generation: null }], () => "reminder", async () => []),
    ).rejects.toBeInstanceOf(DeliveryRecordUnavailable);
    expect(h.sent).toHaveLength(0);
  });

  it("the sweep reports it instead of pretending there was nothing to do", async () => {
    const h = harness([OK]);
    await expect(retryDueDeliveries({ ...h.deps, store: broken })).rejects.toBeInstanceOf(DeliveryRecordUnavailable);
  });

  it("never throws to the caller and refuses a subject that is not an id", async () => {
    const h = harness([OK]);
    expect(await deliverEvent(h.deps, { kind: "intake_immediate", subjectId: "'; drop table x; --" })).toEqual({ outcome: "failed_unrecorded", reason: "invalid_subject" });
    expect(h.sent).toHaveLength(0);
  });
});

/**
 * OPERATOR ALERTS (owner decisions 2026-11-11 and 2026-12-09, folded in from #3230):
 * an arrival alert, the reminder and the escalation for an application that waits on
 * an operator, one event per alert, stage, round and recipient, raised by the sweep.
 */
describe("operator alerts — every entitled operator, each stage once, stop when resolved", () => {
  const CLAIM = "00000000-0000-4000-8000-0000000000e1";
  const ADMIN_A = "00000000-0000-4000-8000-00000000aa01";
  const ADMIN_B = "00000000-0000-4000-8000-00000000aa02";
  const HOLDER = "00000000-0000-4000-8000-00000000bb01";
  const NOW = Date.parse("2026-11-13T20:00:00Z");
  const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
  // the one waiting rule, at its default threshold (lib/admin/company-need-intake-shared.ts)
  const stage = (h: number): "reminder" | "escalation" | null => (h < 24 ? null : h >= 48 ? "escalation" : "reminder");
  // the one recipient lookup, as operator_alert_recipients_v1 answers it
  const lookup = async (entity: string, s: string): Promise<string[]> =>
    entity === "organization_claims" && s !== "escalation" ? [ADMIN_A, ADMIN_B, HOLDER] : [ADMIN_A, ADMIN_B];

  it("picks the ONE stage each application has reached; a stored request's arrival is intake_immediate", () => {
    const waiting: WaitingApplication[] = [
      { entity: "company_need_public_intakes", entityId: INTAKE, since: hoursAgo(30), generation: null },
      { entity: "organization_claims", entityId: CLAIM, since: hoursAgo(50), generation: null },
      { entity: "companies", entityId: COMPANY, since: hoursAgo(5), generation: "1763000000" },
      { entity: "company_need_public_intakes", entityId: "00000000-0000-4000-8000-0000000000d2", since: hoursAgo(1), generation: null },
    ];
    expect(dueOperatorAlerts(waiting, NOW, stage).map((d) => [d.stage, d.event.kind, d.event.subjectId, d.event.generation])).toEqual([
      ["escalation", "claim_escalation", CLAIM, null],
      ["reminder", "intake_reminder", INTAKE, null],
      ["immediate", "verification_immediate", COMPANY, "1763000000"],
      ["immediate", "intake_immediate", "00000000-0000-4000-8000-0000000000d2", null],
    ]);
  });

  it("a stored request's arrival goes to each administrator once; the sweep after it sends nothing twice", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const arrival: WaitingApplication[] = [{ entity: "company_need_public_intakes", entityId: INTAKE, since: new Date(NOW).toISOString(), generation: null }];
    // raised by the request itself (raiseIntakeArrivalAlert) …
    expect(await raiseOperatorAlerts(h.deps, arrival, () => null, lookup)).toEqual({ due: 1, raised: 2, sent: 2, notSent: 0, toMailbox: 0 });
    // … then the sweep sees the same request waiting: already recorded, nothing more.
    h.clock.ms = NOW + 10 * 60_000;
    expect(await raiseOperatorAlerts(h.deps, arrival, stage, lookup)).toMatchObject({ due: 1, raised: 0, sent: 0 });
    expect([...h.rows.values()].map((r) => r.eventKey).sort()).toEqual([ADMIN_A, ADMIN_B].map((id) => `intake_immediate:${INTAKE}:${id}`).sort());
    expect(h.sent).toHaveLength(2);
  });

  it("an arrival that could not be raised at once is raised by the sweep, once", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const waiting: WaitingApplication[] = [{ entity: "company_need_public_intakes", entityId: INTAKE, since: hoursAgo(1), generation: null }];
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, lookup)).toMatchObject({ raised: 2, sent: 2 });
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, lookup)).toMatchObject({ raised: 0 });
    expect(h.sent).toHaveLength(2);
  });

  it("each entitled operator is a separate event and receives it exactly once", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const waiting: WaitingApplication[] = [{ entity: "organization_claims", entityId: CLAIM, since: hoursAgo(2), generation: null }];
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, lookup)).toEqual({ due: 1, raised: 3, sent: 3, notSent: 0, toMailbox: 0 });
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, lookup)).toEqual({ due: 1, raised: 0, sent: 0, notSent: 0, toMailbox: 0 });
    expect([...h.rows.values()].map((r) => r.eventKey).sort()).toEqual(
      [ADMIN_A, ADMIN_B, HOLDER].map((id) => `claim_immediate:${CLAIM}:${id}`).sort(),
    );
    expect(h.sent).toHaveLength(3);
  });

  it("arrival, reminder, escalation — the escalation only to administrators, never a fourth", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const waiting: WaitingApplication[] = [{ entity: "organization_claims", entityId: CLAIM, since: hoursAgo(1), generation: null }];
    for (const later of [0, 24, 48, 60]) {
      h.clock.ms = NOW + later * 3_600_000;
      await raiseOperatorAlerts(h.deps, waiting, stage, lookup);
    }
    const kinds = [...h.rows.values()].map((r) => r.kind);
    expect(kinds.filter((k) => k === "claim_immediate")).toHaveLength(3);
    expect(kinds.filter((k) => k === "claim_reminder")).toHaveLength(3);
    expect(kinds.filter((k) => k === "claim_escalation")).toHaveLength(2);
    expect(h.sent).toHaveLength(8);
  });

  it("a company that asks again is a new round: its key carries the round and the recipient", async () => {
    expect(deliveryEventKey("verification_reminder", COMPANY, "1763000000", ADMIN_A)).toBe(`verification_reminder:${COMPANY}:1763000000:${ADMIN_A}`);
    expect(deliveryEventKey("verification_reminder", COMPANY, null)).toBe(`verification_reminder:${COMPANY}`);
  });

  it("nobody entitled: the administration mailbox receives it once, instead of nobody", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const waiting: WaitingApplication[] = [{ entity: "companies", entityId: COMPANY, since: hoursAgo(30), generation: "1763000000" }];
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, async () => [])).toEqual({ due: 1, raised: 1, sent: 1, notSent: 0, toMailbox: 1 });
    expect(await raiseOperatorAlerts(h.deps, waiting, stage, async () => [])).toMatchObject({ raised: 0 });
    expect(h.only().eventKey).toBe(`verification_reminder:${COMPANY}:1763000000`);
  });

  it("recorded events are left out BEFORE the limit, so old ones never hold newer ones back", async () => {
    const h = harness([OK]);
    h.clock.ms = NOW;
    const ids = Array.from({ length: 3 }, (_, i) => `00000000-0000-4000-8000-00000000010${i}`);
    const waiting: WaitingApplication[] = ids.map((id, i) => ({ entity: "company_need_public_intakes", entityId: id, since: hoursAgo(40 - i), generation: null }));
    expect((await raiseOperatorAlerts(h.deps, waiting, stage, async () => [ADMIN_A], 2)).raised).toBe(2);
    expect((await raiseOperatorAlerts(h.deps, waiting, stage, async () => [ADMIN_A], 2)).raised).toBe(1);
    expect(h.sent).toHaveLength(3);
  });

  it("resolved (or the operator lost the right) before the send: suppressed, nothing sent", async () => {
    const h = harness([OK], async () => ({ kind: "skip", reason: "no_longer_waiting" }));
    h.clock.ms = NOW;
    const out = await deliverEvent(h.deps, { kind: "intake_escalation", subjectId: INTAKE, recipientId: ADMIN_A });
    expect(out).toEqual({ outcome: "suppressed", attempts: 1, reason: "no_longer_waiting" });
    expect(h.sent).toHaveLength(0);
  });

  it("refuses a round that is not digits and a recipient that is not an id", async () => {
    const h = harness([OK]);
    expect(await deliverEvent(h.deps, { kind: "verification_reminder", subjectId: COMPANY, generation: "1; drop" })).toEqual({
      outcome: "failed_unrecorded",
      reason: "invalid_generation",
    });
    expect(await deliverEvent(h.deps, { kind: "claim_reminder", subjectId: CLAIM, recipientId: "x@example.test" })).toEqual({
      outcome: "failed_unrecorded",
      reason: "invalid_recipient",
    });
  });
});
