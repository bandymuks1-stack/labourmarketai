import assert from "node:assert/strict";
import test from "node:test";
import { evaluateAdmission, readClaims } from "./work-in-progress.mjs";

const owner = "owner";
const sha = "a".repeat(40);
const context = {
  owner, item: "OI-12", branch: "fix/one", coordination: "| OI-12 | One |",
  functions: "| 2.13 | Existing function |", now: Date.parse("2026-12-05T11:00:00Z"),
};
const claim = { item: "OI-12", branch: "fix/one", session: "s1", state: "ACTIVE" };
const headRepo = { full_name: "bandymuks1-stack/labourmarketai" };
const openedAt = "2026-12-05T10:00:00Z";
const pr = { number: 4023, head: { ref: claim.branch, sha, repo: headRepo },
  body: "Work item: OI-12", created_at: openedAt };
const check = (options = {}) => evaluateAdmission({ ...context, pulls: [], claims: [claim], ...options });
const backlog = Array.from({ length: 10 }, (_, n) => ({
  number: n + 1, draft: true, head: { ref: "fix/old-" + n },
}));
const active = backlog.slice(0, 5).map((_, n) => ({
  item: "OI-" + (n + 40), branch: "fix/other-" + n, session: "s" + n, state: "ACTIVE",
}));
const comment = (body, login = owner, updated = "2026-12-05T10:00:00Z") => ({
  user: { id: 265228753, login, type: "User" }, performed_via_github_app: null,
  body, created_at: "2026-12-05T10:00:00Z", updated_at: updated,
});

const foreign = (body) => ({ ...comment(body), user: { id: 7, login: "other", type: "User" } });

test("nine open PRs admit the tenth; all drafts count", () => {
  assert.deepEqual(check({ pulls: [...backlog.slice(0, 9), pr], pull: pr, action: "opened" }), []);
  assert.match(check({ pulls: [...backlog, pr], pull: pr, action: "opened" }).join(), /10 open/);
});
test("four active slots admit a fifth reservation; a sixth is rejected", () => {
  assert.deepEqual(check({ claims: active.slice(0, 4), reserving: true }), []);
  assert.match(check({ claims: active, reserving: true }).join(), /5 active/);
  assert.deepEqual(check({ claims: [...active.slice(0, 4), claim] }), []);
  assert.match(check({ claims: [...active, claim] }).join(), /5 active/);
});
test("waiting work frees its active slot and keeps its open PR", () => {
  const waiting = { ...active[0], state: "WAITING" };
  assert.deepEqual(check({ claims: [waiting, ...active.slice(1), claim] }), []);
  assert.match(check({ pulls: backlog, claims: [waiting, claim] }).join(), /10 open/);
});
test("register, claim and duplicate branch or item checks", () => {
  assert.match(check({ item: "OI-13", claims: [] }).join(), /existing register/);
  assert.match(check({ claims: [] }).join(), /one ACTIVE/);
  assert.match(check({ pulls: [{ ...pr, number: 88 }] }).join(), /existing open PR/);
  assert.match(check({ claims: [claim, { ...claim, branch: "fix/other" }] }).join(), /coordination claim/);
  assert.match(check({ claims: [claim, claim] }).join(), /one ACTIVE/);
  assert.deepEqual(check({ item: "FN-2.13", claims: [{ ...claim, item: "FN-2.13" }] }), []);
});
test("legacy repairs and admitted remediation continue; reopening must qualify", () => {
  const old = { ...pr, number: 3900 };
  assert.deepEqual(check({ pulls: backlog, claims: active, pull: old, action: "synchronize" }), []);
  assert.match(check({ pulls: backlog, pull: old, action: "reopened" }).join(), /10 open/);
  assert.deepEqual(check({ pulls: backlog, claims: [{ ...claim, state: "WAITING", pull: pr.number, openedAt }], pull: pr, action: "synchronize" }), []);
});
test("incident exception requires an unedited owner comment scoped to the claim and SHA", () => {
  const approval = "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z";
  const inputs = { pull: pr, action: "opened", pulls: backlog, claims: [...active, claim] };
  assert.deepEqual(check({ ...inputs, comments: [comment(approval)] }), []);
  for (const bad of [comment(approval, "other"), comment(approval, owner, "2026-12-05T10:05:00Z"),
    comment(approval.replace(sha, "b".repeat(40))), comment(approval.replace("12:00", "10:30"))]) {
    assert.match(check({ ...inputs, comments: [bad] }).join(), /10 open/);
  }
  assert.deepEqual(check({ pulls: backlog, claims: active, reserving: true,
    comments: [comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z")] }), []);
});
test("only the configured owner can publish lane claims", () => {
  assert.deepEqual(readClaims([
    comment("WIP: OI-12 fix/one s1 ACTIVE #4023@2026-12-05T10:00:00Z"),
    comment("WIP: OI-13 fix/two s2 DONE"),
    foreign("WIP: OI-14 fix/three s3 ACTIVE"),
    { ...comment("WIP: OI-15 fix/four s4 ACTIVE"), user: { id: 41898282, login: "github-actions[bot]", type: "Bot" } },
  ], owner), [{ ...claim, pull: 4023, openedAt }]);
});

test("the fifth ACTIVE slot is counted even when a foreign account posts claims, and a hidden one stops the check", () => {
  const four = active.slice(0, 4).map((c) => comment(`WIP: ${c.item} ${c.branch} ${c.session} ACTIVE`));
  const claims = readClaims([...four, foreign("WIP: OI-60 fix/foreign s9 ACTIVE")], owner);
  assert.equal(claims.length, 4);
  assert.deepEqual(check({ claims, reserving: true, claim: undefined }).filter((p) => /active slots/.test(p)), []);
  const five = [...claims, { item: "OI-61", branch: "fix/fifth", session: "s8", state: "ACTIVE" }];
  assert.match(check({ claims: five, reserving: true }).join(), /All 5 active slots/);
  const hidden = { ...comment("WIP: OI-61 fix/fifth s8 ACTIVE"), performed_via_github_app: { id: 9 }, id: 5 };
  assert.throws(() => readClaims([...four, hidden], owner), /WIP_UNVERIFIED_OWNER_CLAIM comment=5 line=1/);
});

test("owner claims and both forms of incident approval require the same direct User identity", () => {
  const direct = comment("WIP: OI-12 fix/one s1 ACTIVE");
  const unverified = [
    { ...direct, user: { ...direct.user, id: 999 } },
    { ...direct, user: { ...direct.user, id: "265228753" } },
    { ...direct, user: { login: owner, type: "User" } },
    { ...direct, user: { ...direct.user, login: "renamed" } },
    { ...direct, performed_via_github_app: { id: 451 } },
    { ...direct, performed_via_github_app: undefined },
  ];
  for (const invalid of [...unverified, { ...direct, user: { ...direct.user, type: "Bot" } }]) {
    if (unverified.includes(invalid)) {
      // Looks like the owner but is not a direct User comment: fail closed, never skip.
      assert.throws(() => readClaims([{ ...invalid, id: 77 }], owner), {
        message: "Unverified owner identity on a coordination claim. WIP_UNVERIFIED_OWNER_CLAIM comment=77 line=1",
      });
    } else {
      assert.deepEqual(readClaims([invalid], owner), []);
    }
    const reserve = { ...invalid, body: "owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z" };
    const incident = { ...invalid, body: "owner-wip-incident OI-12 " + sha + " 2026-12-05T12:00:00Z" };
    assert.match(check({ pulls: backlog, reserving: true, claims: [], comments: [reserve] }).join(), /10 open/);
    assert.match(check({ pulls: backlog, action: "opened", pull: pr, comments: [incident] }).join(), /10 open/);
  }
});

test("malformed owner claims fail closed with a safe comment ID, physical line and fixed code", () => {
  const ignored = { ...foreign("WIP: not-a-claim"), id: 321 };
  const prefix = "heading\r\n\r\nWIP: OI-12 fix/one s1 ACTIVE\n";
  for (const [line, reason] of [
    ["WIP: private-content", "Malformed claim in the coordination issue. WIP_MALFORMED_CLAIM"],
    ["WIP: private-item fix/one s2 WAITING", "Invalid register item or branch in the coordination claim. WIP_INVALID_ITEM_OR_BRANCH"],
    ["WIP: OI-12 !private-branch s2 DONE", "Invalid register item or branch in the coordination claim. WIP_INVALID_ITEM_OR_BRANCH"],
  ]) {
    const invalid = { ...comment(prefix + line), id: 9876543210 };
    assert.throws(() => readClaims([ignored, invalid], owner), {
      message: `${reason} comment=9876543210 line=4`,
    });
  }
  for (const id of [undefined, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, "42\n::warning::private"]) {
    assert.throws(() => readClaims([{ ...comment("WIP: private"), id }], owner), {
      message: "Malformed claim in the coordination issue. WIP_MALFORMED_CLAIM comment=unknown line=1",
    });
  }
});

test("reopened PRs cannot rely on stale admission and forks cannot borrow a claim", () => {
  const reopenedAt = "2026-12-05T11:01:00Z";
  const old = { ...pr, number: 3900 };
  assert.match(check({ pulls: backlog, pull: old, action: "synchronize", reopened: true, openedAt: reopenedAt,
    claims: [{ ...claim, pull: old.number, openedAt }] }).join(), /10 open/);
  const fork = { ...pr, head: { ...pr.head, repo: { full_name: "someone/fork" } } };
  assert.match(check({ pull: fork, action: "opened" }).join(), /project repository/);
  assert.deepEqual(check({ pulls: [{ ...fork, number: 4024 }] }), []);
});

test("resuming work keeps the open backlog unblocked and uses the next active slot", () => {
  const legacy = { ...pr, number: 3900 };
  const waiting = { ...claim, pull: legacy.number, state: "WAITING", openedAt };
  const inputs = { pull: legacy, pulls: backlog, resuming: true };
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, 4), waiting] }), []);
  assert.match(check({ ...inputs, claims: [...active, waiting] }).join(), /5 active/);
  assert.deepEqual(check({ ...inputs, claims: [...active.slice(0, 4), { ...waiting, state: "ACTIVE" }] }), []);
  assert.match(check({ ...inputs, reopened: true, openedAt: "2026-12-05T12:00:00Z", claims: [waiting] }).join(), /completed admission/);
  assert.match(check({ pull: pr, resuming: true }).join(), /completed admission/);
  assert.deepEqual(check({ pull: pr, resuming: true, claims: [{ ...waiting, pull: pr.number }] }), []);
});


test("unopened reservations consume capacity once and only their session can use them", () => {
  const reserved = { ...active[0], branch: "fix/reserved" };
  assert.match(check({ pulls: backlog.slice(0, 9), claims: [reserved], reserving: true }).join(), /10 open/);
  const ownPull = { number: 22, head: { ref: reserved.branch, repo: headRepo }, body: "Work item: " + reserved.item };
  assert.deepEqual(check({ pulls: [...backlog.slice(0, 8), ownPull], claims: [reserved], reserving: true }), []);
  assert.match(check({ session: "unrelated" }).join(), /different session/);
  assert.deepEqual(check({ session: claim.session }), []);
  assert.throws(() => readClaims([comment("WIP: invalid")], owner), /Malformed claim/);
});

test("only the assigned session can resume a waiting claim and the fifth active slot cannot be reused", () => {
  const waiting = { ...claim, state: "WAITING", pull: pr.number, openedAt };
  const resume = { pull: pr, resuming: true, session: claim.session, pulls: backlog };
  assert.deepEqual(check({ ...resume, claims: [...active.slice(0, 4), waiting] }), []);
  assert.match(check({ ...resume, claims: [waiting], session: "other" }).join(), /different session/);
  assert.match(check({ ...resume, claims: [...active, waiting] }).join(), /5 active/);
  assert.match(check({ claims: [waiting], session: claim.session }).join(), /one ACTIVE/);
});

test("an incident cannot transfer a claim or excuse a duplicate branch", () => {
  const approval = comment("owner-wip-reserve OI-12 fix/one 2026-12-05T12:00:00Z");
  const inputs = { pulls: backlog, comments: [approval] };
  assert.match(check({ ...inputs, session: "other" }).join(), /different session/);
  assert.match(check({ ...inputs, claims: [{ ...claim, item: "OI-13" }] }).join(), /coordination claim/);
});
