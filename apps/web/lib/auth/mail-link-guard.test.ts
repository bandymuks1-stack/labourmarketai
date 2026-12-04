import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { forgotPasswordOutcome, mapAuthError } from "@/lib/auth-errors";
import {
  isOwnPendingRecord,
  isStaleRecord,
  pendingRecord,
  mailAddressKey,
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
  it("a second tab inside the window sees the pending record and skips its own request", () => {
    const raw = pendingRecord("signup", "a@b.co", T0);
    expect(secondsLeftForRecentSend(raw, "signup", "A@B.co ", T0 + 2_000, 60)).toBe(58);
    expect(secondsLeftForRecentSend(raw, "signup", "other@b.co", T0 + 2_000, 60)).toBe(0);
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
    expect(forgot).toMatch(/clearPendingSend\("recovery", email, pendingAt\);\s*setStatus\("idle"\)/);
    const signup = read("components/app/signup-form.tsx");
    expect(signup).toMatch(/markPendingSend\("signup"[\s\S]{0,200}auth\.signUp\(/);
    expect(signup).toMatch(/markPendingSend\("signup"[\s\S]{0,200}auth\.resend\(/);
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
