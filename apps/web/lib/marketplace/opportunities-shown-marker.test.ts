import { beforeEach, expect, it, vi } from "vitest";

import { OpportunitiesShownMarker } from "@/components/app/marketplace/opportunities-shown-marker";
import { markOpportunitiesShownAction } from "@/lib/marketplace/worker-opportunities-actions";

// Run the component's effect only when its dependencies change, as on a re-render.
const effect = vi.hoisted(() => ({ previous: [] as readonly unknown[] }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useEffect: (run: () => void, deps: readonly unknown[]) => {
    if (deps.length === effect.previous.length && deps.every((d, i) => Object.is(d, effect.previous[i]))) return;
    effect.previous = deps;
    run();
  },
}));
vi.mock("@/lib/marketplace/worker-opportunities-actions", () => ({
  markOpportunitiesShownAction: vi.fn(),
}));

const report = vi.mocked(markOpportunitiesShownAction);
const render = (requestIds: string[]) =>
  OpportunitiesShownMarker({ surface: "journal_context", requestIds });

beforeEach(() => {
  effect.previous = [];
  report.mockReset();
});

it("contains a rejected transport without retrying or losing later impressions", async () => {
  const failed = Promise.reject<never>(new TypeError("Failed to fetch"));
  // Vitest observes mock promises to record their settled results. Its own
  // rejection handler cannot prove the marker handled a failed request.
  const catchTransportFailure = vi.spyOn(failed, "catch");
  report.mockReturnValueOnce(failed)
    .mockResolvedValueOnce({ persisted: true, available: true, marked: 1, reason: "persisted" });

  expect(render(["b", "a"])).toBeNull();
  expect(report).toHaveBeenNthCalledWith(1, "journal_context", ["a", "b"]);
  expect(catchTransportFailure).toHaveBeenCalledWith(expect.any(Function));
  await catchTransportFailure.mock.results[0].value;
  render(["a", "b"]);
  expect(report).toHaveBeenCalledTimes(1);
  render(["c"]);
  expect(report).toHaveBeenCalledTimes(2);
  expect(report).toHaveBeenLastCalledWith("journal_context", ["c"]);
});

it("ignores an empty surface and records a visible slice again on a different surface", () => {
  report.mockResolvedValue({ persisted: false, available: null, marked: 0, reason: "feature_unavailable" });
  render([]);
  expect(report).not.toHaveBeenCalled();
  render(["a"]);
  OpportunitiesShownMarker({ surface: "opportunities_board", requestIds: ["a"] });
  expect(report.mock.calls).toEqual([["journal_context", ["a"]], ["opportunities_board", ["a"]]]);
});
