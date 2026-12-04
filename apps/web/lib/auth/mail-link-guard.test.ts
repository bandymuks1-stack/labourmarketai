import { describe, expect, it } from "vitest";

import {
  keepVerifierOnFailure,
  mailAddressKey,
  secondsLeftForRecentSend,
  sentRecord,
  verifierStoreOf,
  type VerifierStore,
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

/** A storage that behaves like auth-js on a refused request: the call writes
 *  a new verifier, then removes the fixed key again on failure. */
function fakeStore(initial: string | null) {
  const map = new Map<string, string>();
  const KEY = "sb-x-auth-token-code-verifier";
  if (initial !== null) map.set(KEY, initial);
  const store: VerifierStore = {
    getItem: async (k) => map.get(k) ?? null,
    setItem: async (k, v) => {
      map.set(k, v);
    },
  };
  return { map, store, KEY };
}

describe("keepVerifierOnFailure — a refused repeat keeps the mailed link's verifier", () => {
  it("puts the earlier verifier back after a refused call that deleted it", async () => {
    const { map, store, KEY } = fakeStore('"first"');
    const result = await keepVerifierOnFailure(
      store,
      KEY,
      async () => {
        map.set(KEY, '"second"');
        map.delete(KEY);
        return { error: { status: 429 } };
      },
      (r) => Boolean(r.error),
    );
    expect(result.error).toEqual({ status: 429 });
    expect(map.get(KEY)).toBe('"first"');
  });

  it("puts it back after a call that throws, and rethrows", async () => {
    const { map, store, KEY } = fakeStore('"first"');
    await expect(
      keepVerifierOnFailure(
        store,
        KEY,
        async () => {
          map.set(KEY, '"second"');
          throw new Error("network");
        },
        () => false,
      ),
    ).rejects.toThrow("network");
    expect(map.get(KEY)).toBe('"first"');
  });

  it("leaves a successful call's new verifier in place (the new mail needs it)", async () => {
    const { map, store, KEY } = fakeStore('"first"');
    await keepVerifierOnFailure(
      store,
      KEY,
      async () => {
        map.set(KEY, '"second"');
        return { error: null };
      },
      (r) => Boolean(r.error),
    );
    expect(map.get(KEY)).toBe('"second"');
  });

  it("writes nothing when there was no earlier verifier", async () => {
    const { map, store, KEY } = fakeStore(null);
    await keepVerifierOnFailure(store, KEY, async () => ({ error: true }), (r) => r.error);
    expect(map.has(KEY)).toBe(false);
  });

  it("just runs the call without a store", async () => {
    await expect(keepVerifierOnFailure(null, null, async () => 7, () => true)).resolves.toBe(7);
  });
});

describe("verifierStoreOf — the auth client's own adapter", () => {
  it("uses the client's storage and fixed verifier key", () => {
    const storage = { getItem: () => null, setItem: () => undefined };
    const { store, key } = verifierStoreOf({ storage, storageKey: "sb-ref-auth-token" });
    expect(store).toBe(storage);
    expect(key).toBe("sb-ref-auth-token-code-verifier");
  });

  it("gives nothing when the client does not expose them", () => {
    expect(verifierStoreOf({})).toEqual({ store: null, key: null });
    expect(verifierStoreOf(null)).toEqual({ store: null, key: null });
  });
});
