import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { forgotPasswordOutcome, mapAuthError } from "@/lib/auth-errors";
import {
  MAX_RECORDS,
  PENDING_POLL_MS,
  PENDING_WAIT_MS,
  SEND_LOCK_NAME,
  awaitRecentSend,
  browserSalt,
  claimRecentSend,
  withSendLock,
  clearPendingSend,
  forgetOtherAddresses,
  forgetSend,
  pruneExpiredSends,
  signupGuardAddress,
  isOwnPendingRecord,
  markPendingSend,
  readRecentSend,
  rememberSend,
  retryBySignUpStep,
  sentAtFor,
  isStaleRecord,
  pendingRecord,
  mailAddressKey,
  prunedRecords,
  recentSendDecision,
  recordExpiryDelayMs,
  secondsLeftForRecentSend,
  sentRecord,
  withRecord,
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

  it("the first tab's send failed (record removed): the second tab sends its own", () => {
    expect(recentSendDecision(null, "signup", "a@b.co", T0 + 2_000, 60)).toEqual({ kind: "proceed" });
  });

  it("a pending send that never reported back (a reload aborted it) is unresolved, never sent again silently", () => {
    const raw = pendingRecord("recovery", "a@b.co", T0);
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 + PENDING_WAIT_MS - 1, 60)).toEqual({ kind: "wait" });
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 + PENDING_WAIT_MS, 60)).toEqual({ kind: "unresolved" });
    expect(recentSendDecision(raw, "recovery", "a@b.co", T0 + 59_000, 60)).toEqual({ kind: "unresolved" });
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
    // The pending mark is written by the claim (check + mark in one step)
    // before the call; the forms never mark on their own.
    expect(forgot).not.toMatch(/markPendingSend|awaitRecentSend/);
    expect(forgot).toMatch(/await claimRecentSend\("recovery", address,[\s\S]{0,700}await send\(address, recent\.pendingAt\)/);
    expect(forgot).toMatch(/async function send\(address: string, pendingAt: number \| null\) \{[\s\S]{0,400}resetPasswordForEmail\(/);
    expect(forgot).toMatch(/clearPendingSend\("recovery", address, pendingAt\);\s*setStatus\("idle"\)/);
    const signup = read("components/app/signup-form.tsx");
    // Both submit paths (an addressed invitation and the plain signUp) and
    // both resend paths sit behind the one claimed pending mark.
    expect(signup).not.toMatch(/markPendingSend|awaitRecentSend/);
    expect(signup.match(/await claimRecentSend\("signup", mailAddress\(address\),/g)?.length).toBe(3);
    expect(signup).toMatch(/async function sendSignUpRequest\(address: string, pendingAt: number \| null\) \{[\s\S]{0,900}signUpAddressedInviteAction\([\s\S]{0,2500}auth\.signUp\(/);
    expect(signup).toMatch(/const resendPendingAt = recent\.pendingAt;[\s\S]{0,300}resendAddressedInviteConfirmationAction\([\s\S]{0,800}auth\.resend\(/);
    expect(signup).toMatch(/clearPendingSend\("signup", mailAddress\(address\), pendingAt\);\s*setStatus\("error"\)/);
    expect(signup).toMatch(/clearPendingSend\("signup", mailAddress\(address\), resendPendingAt\);/);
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
    expect(src).toMatch(/window\.setTimeout\([\s\S]{0,300}pruneStored\(store, flow, Date\.now\(\), windowSeconds\)[\s\S]{0,120}recordExpiryDelayMs\(windowSeconds\)/);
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
    expect(forgot).toMatch(/if \(err\) throw err;\s*showSent\(address, \{ kind: "sent" \}\)/);
    // The rate-limited "sent" screen goes through the same remembering path.
    expect(forgot).toMatch(/if \(outcome\.kind === "sent"\) \{\s*showSent\(address, outcome\)/);
    expect(forgot).toMatch(/if \(shouldRememberRecovery\(outcome\)\) rememberSend\("recovery"/);
    // showSent, the in-window repeat of a submit, another tab's send on "send again".
    expect(forgot.match(/setStatus\("sent"\)/g)).toHaveLength(3);
  });
});

describe("a recovery link used up on another device: the requesting browser can ask again", () => {
  const read = (rel: string) => readFileSync(resolve(__dirname, "../..", rel), "utf8");

  it("every sent screen counts down, then offers the signup screen's own \"send again\" control", () => {
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(/rememberSend\("recovery", address, RESEND_COOLDOWN_SECONDS\);\s*setCooldown\(RESEND_COOLDOWN_SECONDS\);\s*setStatus\("sent"\)/);
    expect(forgot).toMatch(/\{cooldown > 0 \? \([\s\S]{0,200}resend_wait[\s\S]{0,200}\) : \([\s\S]{0,120}onClick=\{sendAgain\}[\s\S]{0,300}tSignup\("resend_label"\)/);
  });

  it("an explicit \"send again\" goes to the submitted address and never clears another tab's send", () => {
    const forgot = read("components/app/forgot-password-form.tsx");
    // No shared record is cleared on "send again": another tab's live send
    // shows its wait instead.
    expect(forgot).not.toMatch(/forgetSend/);
    expect(forgot).toMatch(
      /async function sendAgain\(\) \{\s*const address = sentTo;[\s\S]{0,200}claimRecentSend\("recovery", address,[\s\S]{0,200}claimUnresolved: true,[\s\S]{0,200}if \(recent\.kind === "sent"\) \{\s*setCooldown\(recent\.secondsLeft\);\s*setStatus\("sent"\);\s*return;\s*\}\s*if \(recent\.kind !== "claimed"\) return;\s*await send\(address, recent\.pendingAt\);/,
    );
    // The address is captured at submit; the sent screen and the request use it.
    expect(forgot).toMatch(/const address = email\.trim\(\);\s*setSentTo\(address\);/);
    expect(forgot).toMatch(/success_body", \{ email: sentTo \}/);
    expect(forgot).toMatch(/resetPasswordForEmail\(address,/);
  });

  it("a reset link that did not work here (or a visit without a link) clears no record", () => {
    const reset = read("components/app/reset-password-form.tsx");
    expect(reset).not.toMatch(/if \(!session\)[^\n]*forgetSend/);
    // Only a finished recovery forgets, and only its own account's address.
    expect(reset.match(/forgetSend\(/g)).toHaveLength(1);
    expect(reset).toMatch(/if \(err\) throw err;[\s\S]{0,200}if \(data\.user\?\.email\) forgetSend\("recovery", data\.user\.email\);/);
  });
});

/** An in-memory localStorage behind a stubbed `window`, so the browser-side
 *  helpers run as they do in the forms. */
function installStorage() {
  const mem = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
  };
  vi.stubGlobal("window", {
    localStorage,
    setTimeout: (fn: () => void, ms: number) => globalThis.setTimeout(fn, ms),
  });
  return mem;
}

describe("awaitRecentSend — what a submit does about an earlier request", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("a pending request that never resolves: after the wait it is unresolved (no automatic send)", async () => {
    installStorage();
    markPendingSend("signup", "a@b.co", 60);
    const onWaiting = vi.fn();
    const result = awaitRecentSend("signup", "a@b.co", 60, { onWaiting });
    await vi.advanceTimersByTimeAsync(PENDING_WAIT_MS + PENDING_POLL_MS);
    await expect(result).resolves.toEqual({ kind: "unresolved" });
    expect(onWaiting).toHaveBeenCalledTimes(1);
  });

  it("a pending record left by an aborted request is unresolved at once", async () => {
    installStorage();
    markPendingSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + PENDING_WAIT_MS + 1_000);
    await expect(awaitRecentSend("recovery", "a@b.co", 60)).resolves.toEqual({ kind: "unresolved" });
  });

  it("another tab's request that succeeds while waiting: its wait is shown", async () => {
    installStorage();
    markPendingSend("signup", "a@b.co", 60);
    const result = awaitRecentSend("signup", "a@b.co", 60);
    await vi.advanceTimersByTimeAsync(1_000);
    rememberSend("signup", "a@b.co", 60);
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
    await expect(result).resolves.toEqual({ kind: "sent", secondsLeft: 60 });
  });

  it("another tab's request that fails while waiting: this one proceeds", async () => {
    const mem = installStorage();
    markPendingSend("signup", "a@b.co", 60);
    const result = awaitRecentSend("signup", "a@b.co", 60);
    await vi.advanceTimersByTimeAsync(1_000);
    mem.clear();
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
    await expect(result).resolves.toEqual({ kind: "proceed" });
  });

  it("an unmounted form stops waiting and makes no request", async () => {
    installStorage();
    markPendingSend("signup", "a@b.co", 60);
    const life = new AbortController();
    const result = awaitRecentSend("signup", "a@b.co", 60, { signal: life.signal });
    await vi.advanceTimersByTimeAsync(1_000);
    life.abort();
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
    await expect(result).resolves.toEqual({ kind: "aborted" });
    const gone = new AbortController();
    gone.abort();
    await expect(awaitRecentSend("signup", "x@b.co", 60, { signal: gone.signal })).resolves.toEqual({ kind: "aborted" });
  });

  it("nothing stored: proceed", async () => {
    installStorage();
    await expect(awaitRecentSend("signup", "a@b.co", 60)).resolves.toEqual({ kind: "proceed" });
  });
});

describe("a throttled answer turns the pending record into a sent one", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rememberSend with the server's wait leaves exactly that wait", () => {
    installStorage();
    markPendingSend("signup", "a@b.co", 60);
    rememberSend("signup", "a@b.co", 60, 42);
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(42);
    expect(sentAtFor(T0, 60, 42)).toBe(T0 - 18_000);
    expect(sentAtFor(T0, 60, undefined)).toBe(T0);
    expect(sentAtFor(T0, 60, 90)).toBe(T0);
  });

  it("the resend throttle (same address, same return path) remembers the send with the named wait", () => {
    const signup = readFileSync(resolve(__dirname, "../../components/app/signup-form.tsx"), "utf8");
    expect(signup).toMatch(
      /rememberSend\("signup", mailAddress\(address\), RESEND_COOLDOWN_SECONDS, info\.retryAfterSeconds\);\s*setResendState\("idle"\);\s*setCooldown\(info\.retryAfterSeconds\)/,
    );
  });

  it("a throttled SIGNUP claims no send for its own return path (the earlier mail may carry another one)", () => {
    const signup = readFileSync(resolve(__dirname, "../../components/app/signup-form.tsx"), "utf8");
    const branch = signup.match(/if \(throttled\) \{[\s\S]*?return;\s*\}/)?.[0] ?? "";
    expect(branch).toMatch(
      /clearPendingSend\("signup", mailAddress\(address\), pendingAt\);\s*setStatus\("error"\);\s*setError\(t\("throttled_body"\)\);\s*setErrorKind\(throttled\.kind\);\s*setCooldown\(throttled\.cooldownSeconds\);/,
    );
    expect(branch).not.toMatch(/rememberSend|check_email/);
    // The server's wait is shown with the throttle message.
    expect(signup).toMatch(/errorKind === "throttled" && \([\s\S]{0,500}t\("resend_wait", \{ seconds: cooldown \}\)/);
  });

  it("a throttled signup leaves no record for the new return path", async () => {
    installStorage();
    const plain = signupGuardAddress("a@b.co", null);
    const authorize = signupGuardAddress("a@b.co", "/lt/assistant/authorize?x=1");
    // The earlier mail (another browser) carried the plain return path; this
    // submit claims the authorization one, and the server throttles it.
    const claimed = await claimRecentSend("signup", authorize, 60);
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") return;
    clearPendingSend("signup", authorize, claimed.pendingAt);
    expect(readRecentSend("signup", authorize, 60)).toBe(0);
    expect(readRecentSend("signup", plain, 60)).toBe(0);
    expect(window.localStorage.getItem("lm.auth.mail-sent.v1.signup")).toBeNull();
  });
});

describe("the forms on an unresolved or aborted wait", () => {
  const read = (rel: string) => readFileSync(resolve(__dirname, "../..", rel), "utf8");

  it("signup shows the check-email screen with send again, and makes no request", () => {
    const signup = read("components/app/signup-form.tsx");
    expect(signup).toMatch(
      /if \(recent\.kind === "aborted"\) \{\s*submittingRef\.current = false;\s*return;\s*\}\s*if \(recent\.kind === "sent" \|\| recent\.kind === "unresolved"\) \{[\s\S]{0,300}setRetryBySignUp\(recent\.kind === "unresolved"\);\s*setStatus\("check_email"\);\s*setCooldown\(recent\.kind === "sent" \? recent\.secondsLeft : 0\);\s*return;/,
    );
    // "Send again" after an unresolved request repeats the signUp itself,
    // through the same guard first: a recent send shows its wait and keeps
    // the retry, anything else sends.
    expect(signup).toMatch(
      /if \(retryBySignUp\) \{[\s\S]{0,400}if \(submittingRef\.current\) return;\s*submittingRef\.current = true;[\s\S]{0,200}const recent = await claimRecentSend\("signup", mailAddress\(address\), RESEND_COOLDOWN_SECONDS, \{\s*signal: lifeRef\.current\?\.signal,\s*claimUnresolved: true,\s*\}\);\s*const step = recent\.kind === "claimed" \? "send" : retryBySignUpStep\(recent\);/,
    );
    expect(signup).toMatch(
      /if \(step === "stop"\) return;\s*setResendState\("idle"\);\s*if \(step === "show_wait" && recent\.kind === "sent"\) \{[\s\S]{0,200}setCooldown\(recent\.secondsLeft\);\s*return;\s*\}\s*if \(recent\.kind !== "claimed"\) return;\s*setRetryBySignUp\(false\);\s*await sendSignUp\(address, recent\.pendingAt\);/,
    );
    // The wait stops when the form unmounts.
    expect(signup).toMatch(/return \(\) => life\.abort\(\);/);
    expect(signup.match(/signal: lifeRef\.current\?\.signal/g)?.length).toBe(3);
  });

  it("signup holds one signUp at a time on every path", () => {
    const signup = read("components/app/signup-form.tsx");
    expect(signup).toMatch(
      /async function sendSignUp\(address: string, pendingAt: number \| null\) \{\s*if \(submittingRef\.current\) \{\s*clearPendingSend\("signup", mailAddress\(address\), pendingAt\);\s*return;\s*\}\s*submittingRef\.current = true;\s*try \{\s*await sendSignUpRequest\(address, pendingAt\);\s*\} finally \{\s*submittingRef\.current = false;\s*\}/,
    );
    // Every signUp goes through sendSignUp: the request body is defined once and called only there.
    expect(signup.match(/sendSignUpRequest\(address/g)?.length).toBe(2);
  });

  it("forgot password shows the sent screen with send again, and makes no request", () => {
    const forgot = read("components/app/forgot-password-form.tsx");
    expect(forgot).toMatch(
      /if \(recent\.kind === "aborted"\) return;\s*if \(recent\.kind === "sent" \|\| recent\.kind === "unresolved"\) \{\s*setCooldown\(recent\.kind === "sent" \? recent\.secondsLeft : 0\);\s*setStatus\("sent"\);\s*return;/,
    );
    expect(forgot).toMatch(/return \(\) => life\.abort\(\);/);
  });
});

describe("retryBySignUpStep — \"send again\" when it repeats the signUp", () => {
  it("a link mailed meanwhile shows its wait and sends nothing", () => {
    expect(retryBySignUpStep({ kind: "sent", secondsLeft: 42 })).toBe("show_wait");
  });

  it("nothing in flight, or the earlier request still unresolved: the press sends", () => {
    expect(retryBySignUpStep({ kind: "proceed" })).toBe("send");
    expect(retryBySignUpStep({ kind: "unresolved" })).toBe("send");
  });

  it("a form that went away does nothing", () => {
    expect(retryBySignUpStep({ kind: "aborted" })).toBe("stop");
  });

  it("waits on another tab's in-flight send before deciding", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    try {
      installStorage();
      markPendingSend("signup", "a@b.co", 60);
      const result = awaitRecentSend("signup", "a@b.co", 60);
      await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
      rememberSend("signup", "a@b.co", 60);
      await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
      const recent = await result;
      expect(recent.kind).toBe("sent");
      expect(retryBySignUpStep(recent)).toBe("show_wait");
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});

describe("one record per address: a send to one address never touches another's", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("A sent, then B failed: A's record is intact", () => {
    installStorage();
    rememberSend("signup", "a@b.co", 60);
    vi.setSystemTime(T0 + 5_000);
    const pendingB = markPendingSend("signup", "b@b.co", 60);
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(55);
    clearPendingSend("signup", "b@b.co", pendingB);
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(55);
    expect(readRecentSend("signup", "b@b.co", 60)).toBe(0);
  });

  it("A sent, B sent: each keeps its own wait and expires by its own window", () => {
    installStorage();
    rememberSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + 30_000);
    rememberSend("recovery", "b@b.co", 60);
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(30);
    expect(readRecentSend("recovery", "b@b.co", 60)).toBe(60);
    vi.setSystemTime(T0 + 61_000);
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(0);
    expect(readRecentSend("recovery", "b@b.co", 60)).toBe(29);
  });

  it("forgetting one address keeps the others", () => {
    installStorage();
    rememberSend("recovery", "a@b.co", 60);
    rememberSend("recovery", "b@b.co", 60);
    forgetSend("recovery", "A@B.co ");
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(0);
    expect(readRecentSend("recovery", "b@b.co", 60)).toBe(60);
  });

  it("a new send for the same address replaces only its own record", () => {
    const one = withRecord(null, sentRecord("signup", "a@b.co", T0), T0, 60);
    const two = withRecord(one, pendingRecord("signup", "b@b.co", T0 + 1_000), T0 + 1_000, 60);
    const three = withRecord(two, sentRecord("signup", "b@b.co", T0 + 2_000), T0 + 2_000, 60);
    expect(JSON.parse(three)).toHaveLength(2);
    expect(recentSendDecision(three, "signup", "b@b.co", T0 + 3_000, 60)).toEqual({ kind: "sent", secondsLeft: 59 });
    expect(recentSendDecision(three, "signup", "a@b.co", T0 + 3_000, 60)).toEqual({ kind: "sent", secondsLeft: 57 });
  });

  it(`keeps at most ${MAX_RECORDS} addresses, the most recent ones`, () => {
    let raw: string | null = null;
    for (let i = 0; i <= MAX_RECORDS; i++) raw = withRecord(raw, sentRecord("signup", `p${i}@b.co`, T0 + i), T0 + i, 60);
    expect(JSON.parse(raw!)).toHaveLength(MAX_RECORDS);
    expect(secondsLeftForRecentSend(raw, "signup", "p0@b.co", T0 + 10, 60)).toBe(0);
    expect(secondsLeftForRecentSend(raw, "signup", `p${MAX_RECORDS}@b.co`, T0 + 10, 60)).toBe(60);
  });

  it("pruning drops only expired records, and removes the key when none is left", () => {
    const raw = withRecord(withRecord(null, sentRecord("signup", "a@b.co", T0), T0, 60), sentRecord("signup", "b@b.co", T0 + 30_000), T0 + 30_000, 60);
    expect(JSON.parse(prunedRecords(raw, T0 + 61_000, 60)!)).toHaveLength(1);
    expect(prunedRecords(raw, T0 + 91_000, 60)).toBeNull();
  });
});

describe("signup: the check-email screen speaks of the submitted address, honestly", () => {
  const signup = readFileSync(resolve(__dirname, "../../components/app/signup-form.tsx"), "utf8");

  it("the address is captured at submit; the screen, the guard and send again use it", () => {
    expect(signup).toMatch(/const address = email\.trim\(\);\s*setSentTo\(address\);/);
    expect(signup).toMatch(/async function resendConfirmation\(\) \{[\s\S]{0,120}const address = sentTo;/);
    expect(signup).toMatch(/check_email_body", \{ email: sentTo \}/);
    expect(signup).toMatch(/auth\.signUp\(\{\s*email: address,/);
    expect(signup).toMatch(/auth\.resend\(\{\s*type: "signup",\s*email: address,/);
    expect(signup).not.toMatch(/email: email\.trim\(\)/);
  });

  it("an unresolved earlier request never claims a link was sent", () => {
    expect(signup).toMatch(/\{retryBySignUp\s*\? t\("check_email_body_unresolved"\)\s*: t\("check_email_body", \{ email: sentTo \}\)\}/);
    for (const loc of ["da", "de", "en", "et", "lt", "lv", "nl", "no", "pl", "ru", "sv", "uk"]) {
      const m = JSON.parse(readFileSync(resolve(__dirname, `../../messages/${loc}.json`), "utf8"));
      expect(typeof m.auth.signup.check_email_body_unresolved, loc).toBe("string");
    }
  });
});

describe("signup: the guard keys on the address AND the link's return path", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("an ordinary signup does not hold back an authorization link to another destination", () => {
    installStorage();
    const plain = signupGuardAddress("a@b.co", null);
    const authorize = signupGuardAddress("a@b.co", "/lt/oauth/authorize?request=1");
    expect(plain).toBe("a@b.co");
    expect(authorize).not.toBe(plain);
    rememberSend("signup", plain, 60);
    vi.setSystemTime(T0 + 20_000);
    expect(readRecentSend("signup", authorize, 60)).toBe(0);
    expect(readRecentSend("signup", plain, 60)).toBe(40);
    // The same destination again is held back.
    rememberSend("signup", authorize, 60);
    expect(readRecentSend("signup", signupGuardAddress(" A@B.co", "/lt/oauth/authorize?request=1"), 60)).toBe(60);
    expect(readRecentSend("signup", signupGuardAddress("a@b.co", "/lt/oauth/authorize?request=2"), 60)).toBe(0);
  });

  it("the form keys every guard call on the address, invitation and safe return path", () => {
    const signup = readFileSync(resolve(__dirname, "../../components/app/signup-form.tsx"), "utf8");
    expect(signup).toMatch(
      /function mailAddress\(address: string\): string \{\s*return signupGuardAddress\(invitation \? `invite:\$\{invitation\.token\}` : address, nextParam \? nextPath : null\);/,
    );
    // The same return path the mailed link carries.
    expect(signup).toMatch(/buildEmailConfirmRedirectTo\(\s*origin,\s*locale,\s*nextParam \? nextPath : null,/);
  });
});

describe("the address hash is salted per browser", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("one browser keeps one salt; another browser hashes the same address differently", () => {
    installStorage();
    const salt = browserSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(browserSalt()).toBe(salt);
    const here = mailAddressKey("recovery", "a@b.co");
    expect(here).toBe(mailAddressKey("recovery", "a@b.co", salt));
    vi.unstubAllGlobals();
    installStorage();
    expect(browserSalt()).not.toBe(salt);
    expect(mailAddressKey("recovery", "a@b.co")).not.toBe(here);
  });

  it("a stored record cannot be matched by the unsalted hash of a known address", () => {
    const mem = installStorage();
    rememberSend("recovery", "a@b.co", 60);
    const stored = mem.get("lm.auth.mail-sent.v1.recovery")!;
    expect(stored).toContain(mailAddressKey("recovery", "a@b.co"));
    expect(stored).not.toContain(mailAddressKey("recovery", "a@b.co", ""));
    expect(stored).not.toContain("example");
  });
});

describe("expired records never outlive the next visit to an auth page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("a tab closed before its timer: the next read of ANY flow removes the expired record", () => {
    const mem = installStorage();
    rememberSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + 61_000);
    expect(mem.has("lm.auth.mail-sent.v1.recovery")).toBe(true);
    readRecentSend("signup", "x@b.co", 60);
    expect(mem.has("lm.auth.mail-sent.v1.recovery")).toBe(false);
  });

  it("pruneExpiredSends keeps live records and drops expired or unreadable ones", () => {
    const mem = installStorage();
    rememberSend("signup", "a@b.co", 60);
    vi.setSystemTime(T0 + 30_000);
    rememberSend("signup", "b@b.co", 60);
    mem.set("lm.auth.mail-sent.v1.recovery", "{");
    vi.setSystemTime(T0 + 70_000);
    pruneExpiredSends(60);
    expect(mem.has("lm.auth.mail-sent.v1.recovery")).toBe(false);
    expect(JSON.parse(mem.get("lm.auth.mail-sent.v1.signup")!)).toHaveLength(1);
    expect(readRecentSend("signup", "b@b.co", 60)).toBe(20);
  });

  it("loading the module removes expired records", async () => {
    const mem = installStorage();
    mem.set("lm.auth.mail-sent.v1.signup", JSON.stringify([{ k: "abc", at: T0 - 120_000 }]));
    vi.resetModules();
    await import("@/lib/auth/mail-link-guard");
    expect(mem.has("lm.auth.mail-sent.v1.signup")).toBe(false);
  });

  it("the login page prunes too (it does not otherwise use the guard)", () => {
    const login = readFileSync(resolve(__dirname, "../../components/app/login-form.tsx"), "utf8");
    expect(login).toMatch(/useEffect\(\(\) => pruneExpiredSends\(\), \[\]\);/);
  });
});

describe("recovery: one verifier per browser, so a send to B forgets A's record", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("request A, then B: retrying A sends a fresh link instead of a dead one's wait", () => {
    installStorage();
    rememberSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + 10_000);
    forgetOtherAddresses("recovery", "b@b.co");
    rememberSend("recovery", "b@b.co", 60);
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(0);
    expect(readRecentSend("recovery", "b@b.co", 60)).toBe(60);
  });

  it("the same address keeps its own record; the other flow's records go too (one verifier)", () => {
    installStorage();
    rememberSend("recovery", "b@b.co", 60);
    rememberSend("signup", "a@b.co", 60);
    rememberSend("signup", "b@b.co", 60);
    forgetOtherAddresses("recovery", "B@b.co ");
    expect(readRecentSend("recovery", "b@b.co", 60)).toBe(60);
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(0);
    // Even the same address in the other flow: its link used the verifier too.
    expect(readRecentSend("signup", "b@b.co", 60)).toBe(0);
    expect(window.localStorage.getItem("lm.auth.mail-sent.v1.signup")).toBeNull();
  });

  it("the claim before every recovery request forgets other addresses, then marks pending", async () => {
    installStorage();
    rememberSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + 10_000);
    const claimed = await claimRecentSend("recovery", "b@b.co", 60);
    expect(claimed).toEqual({ kind: "claimed", pendingAt: T0 + 10_000 });
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(0);
    expect(recentSendDecision(window.localStorage.getItem("lm.auth.mail-sent.v1.recovery"), "recovery", "b@b.co", T0 + 10_000, 60)).toEqual({ kind: "wait" });
    const guard = readFileSync(resolve(__dirname, "mail-link-guard.ts"), "utf8");
    expect(guard).toMatch(/forgetOtherAddresses\(flow, address\);\s*return \{ kind: "claimed", pendingAt: markPendingSend\(flow, address, windowSeconds\) \};/);
  });
});

describe("signup: one verifier per browser, so a send to B forgets A's record (Codex P2 on #3997)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("signup A, then B in the same browser: A's record is dropped, B is pending", async () => {
    installStorage();
    rememberSend("signup", "a@b.co", 60);
    vi.setSystemTime(T0 + 5_000);
    const claimed = await claimRecentSend("signup", "b@b.co", 60);
    expect(claimed.kind).toBe("claimed");
    // Retrying A sends a fresh link instead of showing a wait for a dead one.
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(0);
    await expect(claimRecentSend("signup", "a@b.co", 60)).resolves.toMatchObject({ kind: "claimed" });
  });

  it("recovery A, then signup B: A's recovery record is gone (the verifier is one across flows)", async () => {
    installStorage();
    rememberSend("recovery", "a@b.co", 60);
    vi.setSystemTime(T0 + 5_000);
    const claimed = await claimRecentSend("signup", "b@b.co", 60);
    expect(claimed.kind).toBe("claimed");
    expect(readRecentSend("recovery", "a@b.co", 60)).toBe(0);
    expect(window.localStorage.getItem("lm.auth.mail-sent.v1.recovery")).toBeNull();
    await expect(claimRecentSend("recovery", "a@b.co", 60)).resolves.toMatchObject({ kind: "claimed" });
  });

  it("signup A, then recovery B: A's signup record is gone too", async () => {
    installStorage();
    rememberSend("signup", "a@b.co", 60);
    await claimRecentSend("recovery", "b@b.co", 60);
    expect(readRecentSend("signup", "a@b.co", 60)).toBe(0);
  });
});

describe("claimRecentSend — check and pending mark are one step across tabs (Codex P2 on #3997)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A Web Locks stand-in: one holder at a time per name, in request order. */
  function installLocks() {
    const names: string[] = [];
    let tail: Promise<unknown> = Promise.resolve();
    const request = vi.fn((name: string, cb: () => unknown) => {
      names.push(name);
      const run = tail.then(() => cb());
      tail = run.catch(() => undefined);
      return run;
    });
    vi.stubGlobal("navigator", { locks: { request } });
    return { request, names };
  }

  it("takes the lock named lm-auth-mail-send around the check and the mark", async () => {
    installStorage();
    const { request, names } = installLocks();
    await expect(claimRecentSend("signup", "a@b.co", 60)).resolves.toEqual({ kind: "claimed", pendingAt: T0 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(names).toEqual([SEND_LOCK_NAME]);
    expect(SEND_LOCK_NAME).toBe("lm-auth-mail-send");
  });

  it("two tabs claiming at once: only one sends, the other waits for its outcome", async () => {
    installStorage();
    installLocks();
    const first = claimRecentSend("signup", "a@b.co", 60);
    const second = claimRecentSend("signup", "a@b.co", 60);
    await expect(first).resolves.toMatchObject({ kind: "claimed" });
    // The first tab's request mails a link; the second shows that wait.
    await vi.advanceTimersByTimeAsync(1_000);
    rememberSend("signup", "a@b.co", 60);
    await vi.advanceTimersByTimeAsync(PENDING_POLL_MS);
    await expect(second).resolves.toEqual({ kind: "sent", secondsLeft: 60 });
  });

  it("without the Web Locks API it still claims (the earlier behaviour)", async () => {
    installStorage();
    vi.stubGlobal("navigator", {});
    await expect(withSendLock(() => 7)).resolves.toBe(7);
    await expect(claimRecentSend("recovery", "a@b.co", 60)).resolves.toEqual({ kind: "claimed", pendingAt: T0 });
  });

  it("an unresolved record is claimed only on an explicit send again", async () => {
    installStorage();
    markPendingSend("signup", "a@b.co", 60);
    vi.setSystemTime(T0 + PENDING_WAIT_MS + 1_000);
    await expect(claimRecentSend("signup", "a@b.co", 60)).resolves.toEqual({ kind: "unresolved" });
    await expect(claimRecentSend("signup", "a@b.co", 60, { claimUnresolved: true })).resolves.toMatchObject({
      kind: "claimed",
    });
  });

  it("a form gone while claiming leaves no pending mark behind", async () => {
    installStorage();
    const life = new AbortController();
    vi.stubGlobal("navigator", {
      locks: {
        request: (_name: string, cb: () => unknown) => {
          const out = cb();
          life.abort();
          return Promise.resolve(out);
        },
      },
    });
    await expect(claimRecentSend("signup", "a@b.co", 60, { signal: life.signal })).resolves.toEqual({ kind: "aborted" });
    await expect(awaitRecentSend("signup", "a@b.co", 60)).resolves.toEqual({ kind: "proceed" });
  });
});
