import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  isStaleRecord,
  mailAddressKey,
  secondsLeftForRecentSend,
  sentRecord,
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
    expect(forgot).toMatch(/if \(err\) throw err;\s*rememberSend\("recovery"/);
  });
});
