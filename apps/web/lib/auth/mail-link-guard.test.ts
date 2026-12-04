import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { forgotPasswordOutcome, mapAuthError } from "@/lib/auth-errors";
import {
  PENDING_WAIT_MS,
  isOwnPendingRecord,
  isStaleRecord,
  pendingRecord,
  mailAddressKey,
  recentSendDecision,
  recordExpiryDelayMs,
  secondsLeftForRecentSend,
  sentRecord,
  shouldRememberRecovery,
  shouldRememberSend,
  signUpOutcome,
} from "@/lib/auth/mail-link-guard";

const T0 = 1_700_000_000_000;

describe("secondsLeftForRecentSend — a repeat submit inside the resend window", () => {
  const raw = sentRecord("signup", "Person@Example.com ", T0);

  it("is the remaining wait for the same address, however it was typed", () => {
    expect(secondsLeftForRecentSend(raw, "signup", "person@example.com", T0 + 1_000, 60)).toBe(59);
    expect(secondsLeftForRecentSend(raw, "signup", " PERSON@example.com", T0 + 59_500, 60)).toBe(1);
  });

  it("is 0 once the window has passed, so the request is made again", () => {
    expect(secondsLeftForRecentSend(raw, "signup", "person@example.com", T0 + 60_000, 60)).toBe(0);
    expect(secondsLeftForRecentSend(raw, "signup", "person@example.com", T0 + 600_000, 60)).toBe(0);
  });

  it("is 0 for another address, another flow, or no record", () => {
    expect(secondsLeftForRecentSend(raw, "signup", "other@example.com", T0 + 1_000, 60)).toBe(0);
    expect(secondsLeftForRecentSend(raw, "recovery", "person@example.com", T0 + 1_000, 60)).toBe(0);
    expect(secondsLeftForRecentSend(null, "signup", "person@example.com", T0, 60)).toBe(0);
    expect(secondsLeftForRecentSend(raw, "signup", "  ", T0, 60)).toBe(0);
  });

  it("ignores an unreadable record or a clock that went backwards", () => {
    expect(secondsLeftForRecentSend("{", "signup", "person@example.com", T0, 60)).toBe(0);
    expect(secondsLeftForRecentSend('{"k":1}', "signup", "person@example.com", T0, 60)).toBe(0);
    expect(secondsLeftForRecentSend(raw, "signup", "person@example.com", T0 - 5_000, 60)).toBe(0);
  });

  it("does not keep the address itself", () => {
    expect(raw).not.toContain("example");
    expect(mailAddressKey("signup", "a@b.co")).not.toBe(mailAddressKey("recovery", "a@b.co"));
  });
});

describe("the skip decision — a repeat submit inside the window is not sent", () => {
  const skip = (raw: string | null, address: string, now: number) =>
    secondsLeftForRecentSend(raw, "recovery", address, now, 60) > 0;
  const raw = sentRecord("recovery", "a@b.co", T0);

  it("skips only the same address inside the window", () => {
    expect(skip(raw, "A@B.co", T0 + 30_000)).toBe(true);
    expect(skip(raw, "c@d.co", T0 + 30_000)).toBe(false);
    expect(skip(raw, "a@b.co", T0 + 61_000)).toBe(false);
    expect(skip(null, "a@b.co", T0)).toBe(false);
  });
});

describe("isStaleRecord — an expired record is removed, no hash lingers", () => {
  const raw = sentRecord("signup", "a@b.co", T0);

  it("is stale once the window has passed, or when unreadable or from the future", () => {
    expect(isStaleRecord(raw, T0 + 60_000, 60)).toBe(true);
    expect(isStaleRecord("{", T0, 60)).toBe(true);
    expect(isStaleRecord('{"k":"x"}', T0, 60)).toBe(true);
    expect(isStaleRecord(raw, T0 - 1_000, 60)).toBe(true);
  });

  it("keeps a live record, even for another address, and a missing one is not stale", () => {
    expect(isStaleRecord(raw, T0 + 10_000, 60)).toBe(false);
    expect(isStaleRecord(null, T0, 60)).toBe(false);
  });
});

describe("only a real send is remembered", () => {
  const user = (identities: unknown[] | null) => ({ identities });

  it("a signUp that mailed a link is remembered", () => {
    const outcome = signUpOutcome({ session: null, user: user([{ id: "1" }]) }, null);
    expect(outcome).toBe("sent");
    expect(shouldRememberSend(outcome)).toBe(true);
  });

  it("an already registered address (no identities, no mail) is not remembered", () => {
    const outcome = signUpOutcome({ session: null, user: user([]) }, null);
    expect(outcome).toBe("already_registered");
    expect(shouldRememberSend(outcome)).toBe(false);
  });

  it("an error or a direct sign-in is not remembered", () => {
    expect(shouldRememberSend(signUpOutcome(null, { code: "over_email_send_rate_limit" }))).toBe(false);
    expect(shouldRememberSend(signUpOutcome({ session: {}, user: user([{ id: "1" }]) }, null))).toBe(false);
  });
});

describe("forgot password: every sent screen is remembered the same way (no account oracle)", () => {
  const W = 60;
  // What the next submit for the same address shows, after this outcome.
  const nextSubmitWait = (outcome: { kind: "sent" | "error" }) => {
    const raw = shouldRememberRecovery(outcome) ? sentRecord("recovery", "a@b.co", T0) : null;
    return secondsLeftForRecentSend(raw, "recovery", "a@b.co", T0 + 5_000, W);
  };

  it("a real send, the per-address throttle and the project-wide throttle all lead to the same countdown", () => {
    const success = { kind: "sent" } as const;
    const perAddress = forgotPasswordOutcome(
      mapAuthError({ code: "over_email_send_rate_limit", message: "For security purposes, you can only request this after 42 seconds." }),
    );
    const projectWide = forgotPasswordOutcome(mapAuthError({ code: "over_email_send_rate_limit", message: "Email rate limit exceeded" }));
    const generic429 = forgotPasswordOutcome(mapAuthError({ status: 429, message: "too many" }));
    const waits = [success, perAddress, projectWide, generic429].map(nextSubmitWait);
    expect(waits).toEqual([55, 55, 55, 55]);
  });

  it("an error screen is not remembered", () => {
    expect(shouldRememberRecovery(forgotPasswordOutcome(mapAuthError({ code: "email_address_invalid" })))).toBe(false);
    expect(shouldRememberRecovery(forgotPasswordOutcome(mapAuthError({ message: "kaboom" })))).toBe(false);
  });
});

describe("two tabs racing: the pending record is written before the auth call", () => {
  it("a pending record is not a completed send: the second tab waits for its outcome", () => {
    const raw = pendingRecord("signup", "a@b.co", T0);
    expect(secondsLeftForRecentSend(raw, "signup", "A@B.co ", T0 + 2_000, 60)).toBe(0);
    expect(recentSendDecision(raw, "signup", "A@B.co ", T0 + 2_000, 60)).toEqual({ kind: "wait" });
    expect(recentSendDecision(raw, "signup", "other@b.co", T0 + 2_000, 60)).toEqual({ kind: "proceed" });
  });

  it("the first tab's send succeeded: the waiting tab shows the sent screen with the wait", () => {
    const raw = sentRecord("signup", "a@b.co", T0 + 1_500);
    expect(recentSendDecision(raw, "signup", "a@b.co", T0 + 2_000, 60)).toEqual({ kind: "sent", secondsLeft: 60 });
  });

  it("the first tab's send failed (record removed) or hung past the wait: the second tab sends its own", () => {
    expect(recentSendDecision(null, "signup", "a@b.co", T0 + 2_000, 60)).toEqual({ kind: "proceed" });
    const raw = pendingRecord("recovery", "a@b.co", T0);
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 + PENDING_WAIT_MS - 1, 60)).toEqual({ kind: "wait" });
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 + PENDING_WAIT_MS, 60)).toEqual({ kind: "proceed" });
    // A clock that went backwards never holds a submit back.
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 - 1_000, 60)).toEqual({ kind: "proceed" });
  });

  it("an addressed invitation is keyed by its token, never another invitation's", () => {
    const raw = pendingRecord("signup", "invite:tok-1", T0);
    expect(recentSendDecision(raw, "signup", "invite:tok-1", T0 + 1_000, 60)).toEqual({ kind: "wait" });
    expect(recentSendDecision(raw, "signup", "invite:tok-2", T0 + 1_000, 60)).toEqual({ kind: "proceed" });
  });

  it("the waiter polls the record and stops at the pending wait", () => {
    const src = readFileSync(resolve(__dirname, "mail-link-guard.ts"), "utf8");
    expect(src).toMatch(/export async function awaitRecentSend\([\s\S]{0,1400}recentSendDecision\([\s\S]{0,300}PENDING_WAIT_MS[\s\S]{0,200}PENDING_POLL_MS/);
  });

  it("a failed call removes only its own pending record", () => {
    const own = pendingRecord("recovery", "a@b.co", T0);
    expect(isOwnPendingRecord(own, "recovery", "a@b.co", T0)).toBe(true);
    // A later send (this or another tab) rewrote it: kept.
    expect(isOwnPendingRecord(sentRecord("recovery", "a@b.co", T0 + 500), "recovery", "a@b.co", T0)).toBe(false);
    expect(isOwnPendingRecord(pendingRecord("recovery", "x@b.co", T0), "recovery", "a@b.co", T0)).toBe(false);
    expect(isOwnPendingRecord(null, "recovery", "a@b.co", T0)).toBe(false);
  });

  it("the forms mark pending before the call and clear it on failure", () => {
    const read = (rel: string) => readFileSync(resolve(__dirname, "../..", rel), "utf8");
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(/markPendingSend\("recovery"[\s\S]{0,400}resetPasswordForEmail\(/);
    expect(forgot).toMatch(/await awaitRecentSend\("recovery", email,/);
    expect(forgot).toMatch(/clearPendingSend\("recovery", email, pendingAt\);\s*setStatus\("idle"\)/);
    const signup = read("components/app/signup-form.tsx");
    // Both submit paths (an addressed invitation and the plain signUp) and
    // both resend paths sit behind the one pending mark.
    expect(signup).toMatch(/await awaitRecentSend\("signup", mailAddress\(\),/);
    expect(signup).toMatch(/const pendingAt = markPendingSend\("signup", mailAddress\(\)[\s\S]{0,900}signUpAddressedInviteAction\([\s\S]{0,2500}auth\.signUp\(/);
    expect(signup).toMatch(/const resendPendingAt = markPendingSend\("signup", mailAddress\(\)[\s\S]{0,300}resendAddressedInviteConfirmationAction\([\s\S]{0,800}auth\.resend\(/);
    expect(signup).toMatch(/clearPendingSend\("signup", mailAddress\(\), pendingAt\);\s*setStatus\("error"\)/);
    expect(signup).toMatch(/clearPendingSend\("signup", mailAddress\(\), resendPendingAt\);/);
  });
});

describe("the record is removed on a timer once the window is over", () => {
  it("the timer fires after the record has expired, so the stale check removes it", () => {
    const raw = sentRecord("signup", "a@b.co", T0);
    expect(isStaleRecord(raw, T0 + recordExpiryDelayMs(60), 60)).toBe(true);
    expect(isStaleRecord(raw, T0 + 59_000, 60)).toBe(false);
  });

  it("rememberSend schedules the removal", () => {
    const src = readFileSync(resolve(__dirname, "mail-link-guard.ts"), "utf8");
    expect(src).toMatch(/window\.setTimeout\([\s\S]{0,300}isStaleRecord[\s\S]{0,200}removeItem[\s\S]{0,120}recordExpiryDelayMs\(windowSeconds\)/);
  });
});

describe("the forms remember a send only after it succeeded and never touch auth storage", () => {
  const web = resolve(__dirname, "../..");
  const read = (rel: string) => readFileSync(resolve(web, rel), "utf8");
  const files = [
    "components/app/signup-form.tsx",
    "components/app/forgot-password-form.tsx",
    "lib/auth/mail-link-guard.ts",
  ];

  it.each(files)("%s reads or writes nothing of the auth library's stored state", (rel) => {
    const src = read(rel);
    expect(src).not.toMatch(/code-verifier|\.storageKey\b|auth\.storage\b/);
  });

  it("rememberSend follows the success check in each send path", () => {
    const signup = read("components/app/signup-form.tsx");
    expect(signup).toMatch(/if \(err\) throw err;[\s\S]{0,40}\}\s*rememberSend\("signup"/);
    expect(signup).toMatch(/if \(shouldRememberSend\(outcome\)\) rememberSend\("signup"/);
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(/if \(err\) throw err;\s*showSent\(\{ kind: "sent" \}\)/);
    // The rate-limited "sent" screen goes through the same remembering path.
    expect(forgot).toMatch(/if \(outcome\.kind === "sent"\) \{\s*showSent\(outcome\)/);
    expect(forgot).toMatch(/if \(shouldRememberRecovery\(outcome\)\) rememberSend\("recovery"/);
    expect(forgot.match(/setStatus\("sent"\)/g)).toHaveLength(2); // showSent + the in-window repeat
  });
});

describe("a recovery link used up on another device: the requesting browser can ask again", () => {
  const read = (rel: string) => readFileSync(resolve(__dirname, "../..", rel), "utf8");

  it("every sent screen counts down, then offers the signup screen's own \"send again\" control", () => {
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(/rememberSend\("recovery", email, RESEND_COOLDOWN_SECONDS\);\s*setCooldown\(RESEND_COOLDOWN_SECONDS\);\s*setStatus\("sent"\)/);
    expect(forgot).toMatch(/\{cooldown > 0 \? \([\s\S]{0,200}resend_wait[\s\S]{0,200}\) : \([\s\S]{0,120}onClick=\{sendAgain\}[\s\S]{0,300}tSignup\("resend_label"\)/);
  });

  it("an explicit \"send again\" is never held back by the stored record", () => {
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(/async function sendAgain\(\) \{\s*forgetSend\("recovery"\);\s*setStatus\("sending"\);\s*await send\(\);/);
  });

  it("a reset link that did not work here clears this browser's record for the flow", () => {
    const reset = read("components/app/reset-password-form.tsx");
    expect(reset).toMatch(/if \(!session\) forgetSend\("recovery"\);\s*setReady\(session \? "ok" : "invalid"\)/);
  });
});
