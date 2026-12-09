/**
 * T3 + T4 — both no-signup paths raise the SAME internal alert for a stored
 * request (owner P0 2026-11-13): the three landing request doors and the
 * /company-need form. One alert per stored row; nothing to the sender.
 *
 * Synthetic data only. Persistence, the AI draft and the mailbox are mocked; the
 * alert module itself (`intake-alert.ts`) is real, so the arrival alert it raises
 * is asserted at the delivery boundary (per operator: `raiseIntakeArrivalAlert`).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const persistPublicCompanyNeed = vi.fn();
const raiseIntakeArrivalAlert = vi.fn();
const sendCompanyNeedOwnerAlert = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", () => ({ getLocale: async () => "de" }));
vi.mock("./company-need-public-intake", () => ({
  persistPublicCompanyNeed: (...a: unknown[]) => persistPublicCompanyNeed(...a),
}));
vi.mock("./company-need-actions", () => ({
  draftVacancyFromNeed: async () => ({ ok: true, need: {}, draft: { status: "disabled", reason: "ai_disabled" } }),
}));
vi.mock("../security/ai-action-throttle", () => ({ aiActionRateLimited: async () => false }));
vi.mock("../notifications/telegram-owner-alerts", () => ({
  sendCompanyNeedOwnerAlert: (...a: unknown[]) => sendCompanyNeedOwnerAlert(...a),
}));
vi.mock("@/lib/email/platform-email-delivery-store", () => ({
  raiseIntakeArrivalAlert: (...a: unknown[]) => raiseIntakeArrivalAlert(...a),
}));

import { submitCompanyNeedAction } from "./company-need-form-actions";
import { notifyTeamOfStoredIntake } from "./intake-alert";
import { submitRequestDoorAction } from "./request-door-actions";

const INTAKE = "00000000-0000-4000-8000-0000000000d7";

function doorForm(door: string): FormData {
  const f = new FormData();
  f.set("door", door);
  f.set("name", "QA-SYNTHETIC Uzklausa");
  f.set("email", "qa.synthetic@example.test");
  f.set("country", "LT");
  f.set("profession", "QA-SYNTHETIC tinkuotojas");
  f.set("workers", "2");
  f.set("work", "QA-SYNTHETIC apdaila");
  f.set("need", "QA-SYNTHETIC projektas");
  f.set("started", String(Date.now() - 10_000));
  return f;
}

function needForm(): FormData {
  const f = new FormData();
  f.set("company_name", "QA-SYNTHETIC Statyba");
  f.set("contact_email", "qa.synthetic@example.test");
  f.set("country", "DE");
  f.set("profession", "tiler");
  f.set("number_of_workers", "2");
  f.set("description", "QA-SYNTHETIC need.");
  f.set("started", String(Date.now() - 10_000));
  return f;
}

beforeEach(() => {
  persistPublicCompanyNeed.mockReset().mockResolvedValue({ ok: true, advertising: false, intakeId: INTAKE });
  raiseIntakeArrivalAlert.mockReset().mockResolvedValue({ due: 1, raised: 2, sent: 2, notSent: 0, toMailbox: 0 });
  sendCompanyNeedOwnerAlert.mockReset();
});


describe("T3 — the landing request doors", () => {
  for (const door of ["worker-search", "b2b", "project"]) {
    it(`${door}: a stored request raises exactly one alert event for its row`, async () => {
      expect(await submitRequestDoorAction(doorForm(door))).toBe("received");
      expect(raiseIntakeArrivalAlert).toHaveBeenCalledTimes(1);
      expect(raiseIntakeArrivalAlert).toHaveBeenCalledWith(INTAKE);
    });
  }

  it("a request that was not stored raises none, and is not called received", async () => {
    persistPublicCompanyNeed.mockResolvedValue({ ok: false, code: "error" });
    expect(await submitRequestDoorAction(doorForm("b2b"))).toBe("unavailable");
    expect(raiseIntakeArrivalAlert).not.toHaveBeenCalled();
  });

  it("a failed alert never loses a stored request", async () => {
    raiseIntakeArrivalAlert.mockResolvedValue({ due: 1, raised: 1, sent: 0, notSent: 1, toMailbox: 0 });
    expect(await submitRequestDoorAction(doorForm("project"))).toBe("received");
    raiseIntakeArrivalAlert.mockRejectedValue(new Error("boom"));
    expect(await submitRequestDoorAction(doorForm("project"))).toBe("received");
  });
});

describe("T4 — the /company-need form", () => {
  it("a stored need raises the same alert event the doors raise", async () => {
    const state = await submitCompanyNeedAction(null, needForm());
    expect(state).toMatchObject({ ok: true, persisted: true });
    expect(raiseIntakeArrivalAlert).toHaveBeenCalledTimes(1);
    expect(raiseIntakeArrivalAlert).toHaveBeenCalledWith(INTAKE);
  });

  it("works from any locale path, /de included", async () => {
    await submitCompanyNeedAction(null, needForm());
    expect(persistPublicCompanyNeed.mock.calls[0][0]).toMatchObject({ locale: "de", sourcePath: "/de/company-need" });
    expect(raiseIntakeArrivalAlert).toHaveBeenCalledWith(INTAKE);
  });

  it("a need that was not stored, or was refused as spam, raises none", async () => {
    for (const code of ["error", "rejected", "rate_limited", "unavailable"]) {
      persistPublicCompanyNeed.mockResolvedValue({ ok: false, code });
      await submitCompanyNeedAction(null, needForm());
    }
    expect(raiseIntakeArrivalAlert).not.toHaveBeenCalled();
  });

  it("the existing Agentai/Telegram alert still fires alongside it", async () => {
    await submitCompanyNeedAction(null, needForm());
    expect(sendCompanyNeedOwnerAlert).toHaveBeenCalledTimes(1);
  });
});

describe("the alert itself", () => {
  it("a stored row without an id raises nothing and says so", async () => {
    expect(await notifyTeamOfStoredIntake(null)).toBe("not_sent");
    expect(raiseIntakeArrivalAlert).not.toHaveBeenCalled();
  });

  it("a repeat of the same stored row is reported as a duplicate, not a second alert", async () => {
    raiseIntakeArrivalAlert.mockResolvedValue({ due: 1, raised: 0, sent: 0, notSent: 0, toMailbox: 0 });
    expect(await notifyTeamOfStoredIntake(INTAKE)).toBe("duplicate");
  });

  it("an alert that cannot be raised now is reported as not sent (the sweep raises it later)", async () => {
    raiseIntakeArrivalAlert.mockResolvedValue(null);
    expect(await notifyTeamOfStoredIntake(INTAKE)).toBe("not_sent");
  });

  it("does not hold the person longer than eight seconds", async () => {
    vi.useFakeTimers();
    try {
      raiseIntakeArrivalAlert.mockReturnValue(new Promise(() => {}));
      const waiting = notifyTeamOfStoredIntake(INTAKE);
      await vi.advanceTimersByTimeAsync(8000);
      expect(await waiting).toBe("pending");
    } finally {
      vi.useRealTimers();
    }
  });
});
