import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * SAFETY PROOFS for the request-scoped client and resolutions (DB load,
 * 2026-12-02). Behavioural where it can be: the real `lib/supabase/server.ts`
 * and `lib/supabase/request-scope.ts` run against a fake cookie store and a
 * fake Supabase client that count constructions and network validations.
 */

type Listener = (event: string) => void;
const fake = vi.hoisted(() => ({
  built: 0,
  network: 0,
  listeners: [] as Array<(event: string) => void>,
  setAll: null as null | ((cookies: { name: string; value: string; options?: unknown }[]) => void),
  store: null as null | {
    cookies: { name: string; value: string }[];
    getAll(): { name: string; value: string }[];
    set(name: string, value: string): void;
  },
}));

function newRequestStore(token = "token-a") {
  const store = {
    cookies: [{ name: "sb-proj-auth-token", value: token }],
    getAll() {
      return this.cookies;
    },
    // A server action's cookie store: a write replaces the cookie for the
    // rest of the request, exactly what `@supabase/ssr` relies on.
    set(name: string, value: string) {
      this.cookies = [...this.cookies.filter((c) => c.name !== name), { name, value }];
    },
  };
  fake.store = store;
  return store;
}

vi.mock("next/headers", () => ({ cookies: async () => fake.store }));
vi.mock("@/lib/env", () => ({ requireSupabaseClientEnv: () => ({ url: "http://x", anonKey: "k" }) }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: { name: string; value: string; options?: unknown }[]) => void } }) => {
    fake.built += 1;
    fake.setAll = opts.cookies.setAll;
    const listeners: Listener[] = [];
    fake.listeners = listeners;
    return {
      auth: {
        getUser: async () => {
          fake.network += 1;
          return { data: { user: { id: "user-1" } }, error: null };
        },
        onAuthStateChange: (fn: Listener) => {
          listeners.push(fn);
          return { data: { subscription: { unsubscribe() {} } } };
        },
      },
    };
  },
}));

import { createClient } from "./server";
import {
  forgetReadOnlyScope,
  inReadOnlyScope,
  memoOnRequest,
  readOnlyScoped,
  sessionFingerprint,
  withReadOnlyScope,
} from "./request-scope";

beforeEach(() => {
  fake.built = 0;
  fake.network = 0;
  fake.listeners = [];
});

describe("one client and one validation per request — also in a server action", () => {
  it("every reader of ONE request shares one client and one network validation", async () => {
    newRequestStore();
    const a = await createClient();
    const b = await createClient();
    await a.auth.getUser();
    await b.auth.getUser();
    await (await createClient()).auth.getUser();
    expect(a).toBe(b);
    expect(fake.built).toBe(1);
    expect(fake.network).toBe(1);
  });

  it("two different requests never share a client or a user result", async () => {
    newRequestStore();
    const first = await createClient();
    await first.auth.getUser();
    newRequestStore(); // a new request: a new cookies() store object
    const second = await createClient();
    await second.auth.getUser();
    expect(second).not.toBe(first);
    expect(fake.built).toBe(2);
    expect(fake.network).toBe(2);
  });

  it("a server action request validates the user at least once", async () => {
    newRequestStore();
    await (await createClient()).auth.getUser();
    expect(fake.network).toBe(1);
  });

  it.each(["SIGNED_OUT", "TOKEN_REFRESHED", "USER_UPDATED", "SIGNED_IN", "PASSWORD_RECOVERY"])(
    "%s inside the request clears the memoised user",
    async (event) => {
      newRequestStore();
      const client = await createClient();
      await client.auth.getUser();
      for (const fn of fake.listeners) fn(event);
      await client.auth.getUser();
      expect(fake.network).toBe(2);
    },
  );

  it("the initial-session event alone does not clear it", async () => {
    newRequestStore();
    const client = await createClient();
    await client.auth.getUser();
    for (const fn of fake.listeners) fn("INITIAL_SESSION");
    await client.auth.getUser();
    expect(fake.network).toBe(1);
  });

  it("a sign-in / refresh written through the client's own setAll gives a fresh client", async () => {
    newRequestStore("token-a");
    const before = await createClient();
    await before.auth.getUser();
    // `@supabase/ssr` persists a new session through the cookie adapter the
    // server client was built with — the same path a real refresh takes.
    fake.setAll?.([{ name: "sb-proj-auth-token", value: "token-after-sign-in" }]);
    const after = await createClient();
    await after.auth.getUser();
    expect(after).not.toBe(before);
    expect(fake.network).toBe(2);
  });

  it("new session cookies written inside the request give a fresh client", async () => {
    const store = newRequestStore("token-a");
    const before = await createClient();
    store.cookies = [{ name: "sb-proj-auth-token", value: "token-b" }]; // sign-in / refresh rewrote them
    const after = await createClient();
    expect(after).not.toBe(before);
    expect(fake.built).toBe(2);
  });
});

describe("memoOnRequest is keyed on the request's store, never module-wide", () => {
  it("separate store objects get separate values; the same store, the same value", () => {
    const s1 = { getAll: () => [] };
    const s2 = { getAll: () => [] };
    let n = 0;
    const make = () => ++n;
    expect(memoOnRequest(s1, "x", make)).toBe(1);
    expect(memoOnRequest(s1, "x", make)).toBe(1);
    expect(memoOnRequest(s2, "x", make)).toBe(2);
  });

  it("the key never holds the session token itself", () => {
    const fp = sessionFingerprint({ getAll: () => [{ name: "sb-p-auth-token", value: "secret-token-value" }] });
    expect(fp).toMatch(/^[0-9a-f]{32}$/);
    expect(fp).not.toContain("secret");
  });

  it("the module keeps only a WeakMap keyed on the store and an empty AsyncLocalStorage", () => {
    const src = readFileSync(join(__dirname, "request-scope.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const topLevel = src.split("\n").filter((l) => /^(const|let|var) /.test(l));
    expect(topLevel).toEqual([
      "const perRequest = new WeakMap<object, Map<string, unknown>>();",
      "const readOnlyScope = new AsyncLocalStorage<ScopeState>();",
    ]);
    const server = readFileSync(join(__dirname, "server.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    expect(server.split("\n").filter((l) => /^(let|var) /.test(l) || /^const \w+ = new (Map|Set|WeakMap)/.test(l))).toEqual([]);
  });
});

describe("the read-only action scope", () => {
  it("outside a scope the resolver runs every time", async () => {
    let n = 0;
    const read = readOnlyScoped("t", async () => ++n);
    await read();
    await read();
    expect(n).toBe(2);
    expect(inReadOnlyScope()).toBe(false);
  });

  it("inside one scope it runs once; two scopes never share", async () => {
    let n = 0;
    const read = readOnlyScoped("t", async () => ++n);
    const first = await withReadOnlyScope(async () => [await read(), await read()]);
    const second = await withReadOnlyScope(async () => read());
    expect(first).toEqual([1, 1]);
    expect(second).toBe(2);
  });

  it("overlapping scopes whose reads finish in the opposite order stay apart", async () => {
    // The memo key is the name plus the (empty) argument list, so both scopes ask the
    // SAME question. The first call is slow, the second fast: scope B gets
    // its answer before scope A does.
    let calls = 0;
    const read = readOnlyScoped("who", async () => {
      const n = ++calls;
      await new Promise((r) => setTimeout(r, n === 1 ? 30 : 0));
      return n;
    });
    const [a, b] = await Promise.all([
      withReadOnlyScope(async () => [await read(), await read()]),
      withReadOnlyScope(async () => [await read(), await read()]),
    ]);
    // Each scope memoised its OWN first answer; neither saw the other's,
    // although the second finished before the first.
    expect(a).toEqual([1, 1]);
    expect(b).toEqual([2, 2]);
    expect(calls).toBe(2);
  });

  it("the scope ends with the call: inReadOnlyScope() is false afterwards", async () => {
    let inside = false;
    await withReadOnlyScope(async () => {
      inside = inReadOnlyScope();
    });
    expect(inside).toBe(true);
    expect(inReadOnlyScope()).toBe(false);
  });

  it("a writer inside the scope forgets every memo and turns memoising off", async () => {
    let n = 0;
    const read = readOnlyScoped("t", async () => ++n);
    await withReadOnlyScope(async () => {
      expect(await read()).toBe(1);
      expect(await read()).toBe(1);
      forgetReadOnlyScope(); // e.g. setActiveRoleCore / a workspace switch
      expect(await read()).toBe(2);
      expect(await read()).toBe(3);
    });
    expect(() => forgetReadOnlyScope()).not.toThrow(); // outside: a no-op
  });

  it("every writer of the role, the workspace or the pointer forgets the scope", () => {
    const APP = join(__dirname, "..", "..");
    const code = (rel: string) =>
      readFileSync(join(APP, rel), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
    const role = code("lib/auth/active-role-core.ts");
    expect(role.slice(role.indexOf("export async function setActiveRoleCore"))).toMatch(
      /\): Promise<SetActiveRoleResult> \{\s*forgetReadOnlyScope\(\);/,
    );
    const sw = code("lib/company/workspace-switch-core.ts");
    expect(sw.slice(sw.indexOf("export async function switchActiveWorkspaceCore"))).toMatch(
      /\): Promise<WorkspaceSwitchCoreResult> \{\s*forgetReadOnlyScope\(\);/,
    );
    const pointer = code("lib/company/organization-actions.ts");
    const writes = [...pointer.matchAll(/jar\.set\(\s*ACTIVE_WORKSPACE_COOKIE[\s\S]*?\);\s*forgetReadOnlyScope\(\);/g)];
    expect(writes).toHaveLength((pointer.match(/jar\.set\(\s*ACTIVE_WORKSPACE_COOKIE/g) ?? []).length);
    expect(writes.length).toBeGreaterThan(0);
    // The add_role RPC flips active_role too: both of its callers forget.
    const auth = code("lib/auth/actions.ts");
    for (const fn of ["completeOnboarding(formData: FormData)", "addRole(role: Role, formData?: FormData)"]) {
      expect(auth.slice(auth.indexOf(`export async function ${fn}`))).toMatch(/\): Promise<void> \{\s*forgetReadOnlyScope\(\);/);
    }
    expect((auth.match(/rpc\("add_role"/g) ?? []).length).toBe(2);
  });

  it("a rejected read is not kept", async () => {
    let n = 0;
    const read = readOnlyScoped("t", async () => {
      n += 1;
      if (n === 1) throw new Error("first fails");
      return n;
    });
    await withReadOnlyScope(async () => {
      await expect(read()).rejects.toThrow("first fails");
      await expect(read()).resolves.toBe(2);
    });
  });

  it("only read-only loader actions open the scope: no workspace switch, role or auth action does", () => {
    const APP = join(__dirname, "..", "..");
    const users: string[] = [];
    const walk = (dir: string) => {
      // Dirent types come with the listing itself: no separate stat call
      // between the check and the read (CodeQL js/file-system-race).
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name === ".next") continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.isFile() && /\.(ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p)) {
          if (/withReadOnlyScope\(/.test(readFileSync(p, "utf8"))) users.push(relative(APP, p).replaceAll("\\", "/"));
        }
      }
    };
    for (const d of ["app", "lib", "components"]) walk(join(APP, d));
    // Each is a read-only loader a client component calls on mount.
    expect(users.sort()).toEqual([
      "lib/conversation/opening-brief.ts",
      "lib/supabase/request-scope.ts",
      "lib/world-state/context-actions.ts",
    ]);
  }, 30_000); // a whole-tree scan: slow on a loaded disk

  it("the three resolutions are scoped only through readOnlyScoped, and stay request-cached for the render", () => {
    const APP = join(__dirname, "..", "..");
    const read = (rel: string) => readFileSync(join(APP, rel), "utf8");
    expect(read("lib/company/active-organization.ts")).toMatch(/export const getWorkspaceContext = cache\(readOnlyScoped\("workspace-context",/);
    expect(read("lib/company/employer-company-context.ts")).toMatch(/export const resolveEmployerCompanyContext = cache\(readOnlyScoped\("employer-company-context",/);
    expect(read("lib/auth/session-profile.ts")).toMatch(/export const getSessionProfile = cache\(readOnlyScoped\("session-profile",/);
  });
});
