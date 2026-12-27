import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The terms box stays mounted while the offer goes from "offered" to
 * "accepted" (router.refresh only changes its props). The crew the
 * confirmation needs must then be read without a page reload. The suite has
 * no DOM, so the component runs on a minimal set of hooks.
 */
const said = vi.hoisted(() => vi.fn());
const answering = vi.hoisted(() => vi.fn());
const answer = vi.hoisted(() => vi.fn());
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], at: 0, effects: [] as (() => void)[] }));
vi.mock("react", async (orig) => {
  const cell = <T,>(init: () => T) => {
    const i = hooks.at++;
    if (!(i in hooks.cells)) hooks.cells[i] = init();
    return i;
  };
  return {
    ...(await orig<typeof import("react")>()),
    useId: () => "id",
    useContext: () => ({ answering, say: said }),
    useRef: (v: unknown) => hooks.cells[cell(() => ({ current: v }))],
    useState: (v: unknown) => {
      const i = cell(() => v);
      return [hooks.cells[i], (n: unknown) => { hooks.cells[i] = typeof n === "function" ? n(hooks.cells[i]) : n; }];
    },
    useTransition: () => [false, (f: () => void) => f()],
    useEffect: (f: () => void, deps: unknown[]) => {
      const first = !(hooks.at in hooks.cells);
      const i = cell<unknown[]>(() => deps);
      if (first || (hooks.cells[i] as unknown[]).some((d, k) => d !== deps[k])) hooks.effects.push(f);
      hooks.cells[i] = deps;
    },
  };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next-intl", () => ({ useLocale: () => "en", useTranslations: () => (key: string) => key }));
const terms = vi.hoisted(() => vi.fn());
const progress = vi.hoisted(() => vi.fn());
const confirmShown = vi.hoisted(() => vi.fn());
vi.mock("@/lib/company/team-offer-actions", () => ({
  loadOfferTermsAction: terms,
  loadOfferProgressAction: progress,
  confirmShownOfferTermsAction: confirmShown,
  proposeOfferTermsAction: vi.fn(),
  respondToTeamOfferAction: answer,
}));

import { OfferProgressPanel } from "@/components/app/offer-progress-panel";
import { TeamOfferTerms } from "@/components/app/team-offer-terms";
import { OfferAnswerStatus } from "@/components/app/offer-answers-kept";

type El = { props?: Record<string, unknown> & { children?: unknown } };
const render = (offerStatus: "offered" | "accepted", readOnly = false) => {
  hooks.at = 0;
  const el = TeamOfferTerms({ offerId: "o1", offerStatus, canAgree: !readOnly, readOnly, workCountry: null }) as unknown as El;
  for (const f of hooks.effects.splice(0)) f();
  return el;
};
const find = (node: unknown, id: string): El | null => {
  if (Array.isArray(node)) return node.map((n) => find(n, id)).find(Boolean) ?? null;
  const el = node as El | null;
  if (!el?.props) return null;
  return el.props["data-testid"] === id ? el : find(el.props.children, id);
};
const toggle = (el: El, open: boolean) =>
  (el.props!.onToggle as (e: unknown) => void)({ currentTarget: { open } });
const settle = () => new Promise((r) => setTimeout(r, 0));
const CONFIRM = "team-offer-terms-confirm-submit-o1";

beforeEach(() => {
  hooks.cells = [];
  hooks.effects = [];
  terms.mockReset().mockResolvedValue({
    status: "ok",
    versions: [{ version: 1, status: "accepted", mine: false, proposedSide: "supplier", capacity: null, rateText: "x", startDate: null, endDate: null,
      scopeText: null, conditionsText: null, placeText: null, supplierConfirmed: false, receiverConfirmed: false, confirmedByMe: false }],
  });
  progress.mockReset().mockResolvedValue({
    status: "ok",
    progress: { mySide: "receiver", offerKind: "organization", unitNamed: true, unitName: "North crew", unitMemberCount: 5, latestVersion: 1, crewToken: "a".repeat(64) },
  });
});

describe("the terms box, mounted before the offer was accepted", () => {
  it.each([["left open", true], ["folded meanwhile", false]])("%s: Confirm is there once it is accepted", async (_n, stayOpen) => {
    toggle(render("offered"), true);
    await settle();
    let el = render("offered");
    expect(find(el, CONFIRM)).toBeNull();
    if (!stayOpen) toggle(el, false);

    render("accepted");
    await settle();
    el = render("accepted");
    if (!stayOpen) toggle(el, true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it.each([[" de ", "/en/labour-market/de"], ["GE", null], [null, null]])("the need's work country %s opens its requirements page only where one exists (6.12)", (workCountry, href) => {
    hooks.at = 0;
    const el = TeamOfferTerms({ offerId: "o1", offerStatus: "offered", canAgree: true, workCountry }) as unknown as El;
    expect(find(el, "team-offer-terms-country-o1")?.props?.href ?? null).toBe(href);
  });

  it("a read still running when it is accepted does not win over the new one", async () => {
    let late: (v: unknown) => void = () => {};
    terms.mockImplementationOnce(() => new Promise((r) => { late = r; }));
    toggle(render("offered"), true);
    render("offered");
    render("accepted");
    await settle();
    late({ status: "ok", versions: [] });
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it.each([{ latestVersion: 1, crewToken: null }, { latestVersion: 2, crewToken: "a".repeat(64) }])(
    "cannot confirm unmatched progress and terms: %o", async (snapshot) => {
      progress.mockResolvedValue({ status: "ok", progress: { ...snapshot, offerKind: "organization", unitNamed: false } });
      toggle(render("accepted"), true);
      await settle();
      expect(find(render("accepted"), CONFIRM)).toBeNull();
    },
  );

  it.each([
    { status: "unavailable" },
    { status: "ok", progress: { latestVersion: 2, crewToken: "a".repeat(64), unitNamed: false } },
  ])("reopening retries unmatched or absent progress without a page refresh: %o", async (snapshot) => {
    progress.mockResolvedValueOnce(snapshot);
    toggle(render("accepted"), true);
    await settle();
    const first = render("accepted");
    expect(find(first, CONFIRM)).toBeNull();
    toggle(first, false);
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
    expect(terms).toHaveBeenCalledTimes(2);
    expect(progress).toHaveBeenCalledTimes(2);
  });

  it("reopening discovers a previously confirmed decision was cleared without a status change", async () => {
    terms.mockResolvedValueOnce({ status: "ok", versions: [{
      version: 1, status: "accepted", mine: false, proposedSide: "supplier", confirmedByMe: true, receiverConfirmed: true, supplierConfirmed: false,
    }] });
    progress.mockResolvedValueOnce({ status: "ok", progress: {
      mySide: "receiver", offerKind: "organization", latestVersion: 1, crewToken: "a".repeat(64), receiverConfirmed: true, supplierConfirmed: false,
    } });
    toggle(render("accepted"), true);
    await settle();
    const first = render("accepted");
    expect(find(first, CONFIRM)).toBeNull();
    toggle(first, false);
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it("a confirmation given for an earlier crew summary can be given again at once", async () => {
    // The terms list still stores it; the progress read no longer shows it.
    terms.mockResolvedValue({ status: "ok", versions: [{
      version: 1, status: "accepted", mine: false, proposedSide: "supplier", confirmedByMe: true, receiverConfirmed: true, supplierConfirmed: false,
    }] });
    progress.mockResolvedValue({ status: "ok", progress: {
      mySide: "receiver", offerKind: "organization", unitNamed: true, unitName: "Renamed crew", unitMemberCount: 4,
      latestVersion: 1, crewToken: "b".repeat(64), receiverConfirmed: false, supplierConfirmed: false,
    } });
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it("an agreement undone by a new crew is not shown as agreed", async () => {
    // Terms read just before the crew was replaced, progress just after.
    terms.mockResolvedValue({ status: "ok", versions: [{
      version: 1, status: "accepted", mine: false, proposedSide: "supplier", confirmedByMe: true, receiverConfirmed: true, supplierConfirmed: true,
    }] });
    progress.mockResolvedValue({ status: "ok", progress: {
      mySide: "receiver", offerKind: "organization", unitNamed: true, unitName: "Other crew", unitMemberCount: 3,
      latestVersion: 1, crewToken: "c".repeat(64), receiverConfirmed: false, supplierConfirmed: false,
    } });
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it("a delayed read from a previous opening cannot replace the retry", async () => {
    let finish: (v: unknown) => void = () => {};
    progress.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    toggle(render("accepted"), true);
    toggle(render("accepted"), false);
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
    finish({ status: "unavailable" });
    await settle();
    expect(find(render("accepted"), CONFIRM)).not.toBeNull();
  });

  it("a crew that cannot be read is never confirmed on", async () => {
    progress.mockResolvedValue({ status: "unavailable" });
    toggle(render("accepted"), true);
    await settle();
    expect(find(render("accepted"), CONFIRM)).toBeNull();
  });
});

it("the list the offer leaves is told before it is answered, and then the answer", async () => {
  terms.mockResolvedValue({ status: "ok", versions: [{ version: 1, status: "proposed", mine: false, proposedSide: "supplier", rateText: "x" }] });
  toggle(render("offered"), true);
  await settle();
  const agree = () => (find(render("offered"), "team-offer-terms-agree-o1")!.props!.onClick as () => void)();
  answer.mockResolvedValueOnce({ status: "terms_changed" });
  agree();
  await settle();
  expect(said).toHaveBeenLastCalledWith("o1", false, "terms_changed");
  answer.mockResolvedValueOnce({ status: "ok", outcome: "accepted" });
  answering.mockClear();
  agree();
  // The card goes in the very response: its place is kept before that.
  expect(answering).toHaveBeenCalledWith("o1");
  await settle();
  expect(said).toHaveBeenLastCalledWith("o1", true, "agreed");
});

it("the answer's status line takes the focus once per answer, and none while nothing is said", () => {
  const focus = vi.fn();
  const page = { activeElement: null as unknown };
  vi.stubGlobal("document", page);
  const line = (saidText: string | null, answerState: unknown) => {
    hooks.at = 0;
    const el = OfferAnswerStatus({ said: saidText, ok: true, answer: answerState }) as unknown as { props: { ref: { current: unknown } } };
    el.props.ref.current = { focus, closest: () => ({ contains: (at: unknown) => at === "own button" }) };
    for (const f of hooks.effects.splice(0)) f();
  };
  const [first, second] = [{}, {}];
  line(null, null);
  expect(focus).not.toHaveBeenCalled();
  line("Offer declined.", first);
  line("Offer declined.", first);
  expect(focus).toHaveBeenCalledTimes(1);
  line("Offer declined.", second);
  expect(focus).toHaveBeenCalledTimes(2);
  // The person is already on the next offer's button: it keeps the focus.
  page.activeElement = { matches: () => true };
  line("Offer declined.", {});
  expect(focus).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});

it("a supplier on the receiver card can read the open terms history without answering or confirming", async () => {
  toggle(render("accepted", true), true);
  await settle();
  const el = render("accepted", true);
  expect(find(el, "team-offer-terms-history-o1")).not.toBeNull();
  for (const id of [CONFIRM, "team-offer-terms-form-o1", "team-offer-terms-agree-o1"])
    expect(find(el, id)).toBeNull();
  expect(progress).not.toHaveBeenCalled();
});

it("the last confirmation unlocks the existing project picker on the same screen", async () => {
  let revision = 0;
  let agreed = false;
  confirmShown.mockImplementationOnce(async () => {
    agreed = true;
    return { status: "ok", outcome: "agreed", version: 1 };
  });
  progress.mockImplementation(async ({ requestId }: { requestId?: string }) => ({
    status: "ok", crews: [], projects: requestId === "r1" ? [{ id: "a1", title: "Buyer" }] : [],
    progress: { status: "accepted", offerKind: "organization", mySide: "receiver", unitNamed: true,
      unitName: "North crew", unitMemberCount: 5, agreed, supplierConfirmed: true, receiverConfirmed: agreed,
      latestVersion: 1, crewToken: "a".repeat(64) },
  }));
  const screen = () => {
    hooks.at = 0;
    const box = TeamOfferTerms({ offerId: "o1", offerStatus: "accepted", workCountry: null,
      canAgree: true, onProgressChange: () => { revision++; } });
    const panel = OfferProgressPanel({ offerId: "o1", side: "receiver", requestId: "r1", revision });
    for (const f of hooks.effects.splice(0)) f();
    return { box, panel };
  };
  toggle(screen().box, true);
  await settle();
  const before = screen();
  expect(find(before.panel, "offer-progress-blocked-o1")).not.toBeNull();
  (find(before.box, CONFIRM)!.props!.onClick as () => void)();
  await settle();
  screen();
  await settle();
  const after = screen();
  expect(confirmShown).toHaveBeenCalledTimes(1);
  expect(find(after.panel, "offer-progress-blocked-o1")).toBeNull();
  expect(find(after.panel, "offer-progress-project-o1")).not.toBeNull();
});

it.each([{ updated: null }, { updated: [] }])("a project that cannot be reread never turns into a new one (%j)", async ({ updated }) => {
  let revision = 0;
  let projects: { id: string; title: string }[] | null = [{ id: "buyer1", title: "Buyer" }];
  progress.mockImplementation(async () => ({
    status: "ok", crews: [], projects,
    progress: { status: "accepted", offerKind: "organization", mySide: "receiver", unitNamed: true, agreed: true, latestVersion: 1 },
  }));
  const renderPanel = () => {
    hooks.at = 0;
    const el = OfferProgressPanel({ offerId: "o1", side: "receiver", requestId: "r1", expectedWorkspaceId: "workspace1",
      needTitle: "Do not create a duplicate", revision });
    for (const f of hooks.effects.splice(0)) f();
    return el;
  };
  const pick = (value: string) => {
    const field = find(renderPanel(), "offer-progress-project-o1")!;
    (field.props!.onChange as (e: unknown) => void)({ target: { value } });
  };
  renderPanel();
  await settle();
  pick("buyer1");
  projects = updated;
  revision++;
  renderPanel();
  await settle();
  const stale = renderPanel();
  expect(find(stale, "offer-progress-title-o1")).toBeNull();
  expect(find(stale, "offer-progress-start-submit-o1")!.props!.disabled).toBe(true);
  expect(find(stale, "offer-progress-project-o1")!.props!.value).toBe("buyer1");
  expect(progress).toHaveBeenLastCalledWith({ offerId: "o1", requestId: "r1", expectedWorkspaceId: "workspace1" });
  projects = [{ id: "buyer1", title: "Buyer" }];
  revision++;
  renderPanel();
  await settle();
  expect(find(renderPanel(), "offer-progress-project-o1")!.props!.value).toBe("buyer1");
  expect(find(renderPanel(), "offer-progress-start-submit-o1")!.props!.disabled).toBe(false);
  pick("");
  expect(find(renderPanel(), "offer-progress-title-o1")).not.toBeNull();
});

it.each([false, true])("project hand-off on the receiver card follows agreement, independently of negotiation side (%s)", async (agreed) => {
  progress.mockResolvedValue({
    status: "ok", crews: [], projects: [],
    progress: { status: "accepted", offerKind: "organization", mySide: "supplier", unitNamed: true, agreed, latestVersion: 1 },
  });
  const panel = () => {
    hooks.at = 0;
    const el = OfferProgressPanel({ offerId: "o1", side: "receiver", requestId: "r1" });
    for (const f of hooks.effects.splice(0)) f();
    return el;
  };
  panel();
  await settle();
  const el = panel();
  expect(Boolean(find(el, "offer-progress-start-submit-o1"))).toBe(agreed);
  expect(Boolean(find(el, "offer-progress-blocked-o1"))).toBe(!agreed);
  expect(Boolean(find(el, "offer-progress-terms-o1"))).toBe(agreed);
  expect(find(el, "offer-progress-crew-submit-o1")).toBeNull();
});
