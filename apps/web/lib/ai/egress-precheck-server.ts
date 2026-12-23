import "server-only";

import { readRequestHost } from "@/lib/config/request-host";
import { getAiProviderStates, getAiRuntimeConfig } from "./runtime/config";
import { taskEgressPossible } from "./runtime/egress-precheck";
import { sharedProviderCooldown } from "./runtime/provider-cooldown";
import { translationPair } from "./runtime/providers/mt-envelope";
import { SECONDARY_TRANSLATION_PROVIDERS, engineCooldownKey } from "./runtime/run-core";
import type { AiTaskType } from "./runtime/task-routing";

/**
 * Server boundary of the egress pre-check (audit 2026-10-16, AI-1): the pure
 * rule in `runtime/egress-precheck.ts` evaluated against the providers the
 * operator actually configured for THIS request. Call sites that read many
 * items per view ask this before `runAiAgent` and degrade honestly with zero
 * ledger IO when no provider may receive the task. The dedicated translation
 * engines are counted only while the runtime is live: under `disabled` or
 * `mock` the dispatcher never reaches them. Tests mock this module.
 *
 * `languages`: the text's own language (null when unknown) and the reader's, so
 * a pair no engine has is answered here and not by a run. `evenIfResting`
 * answers whether the function exists at all, for a caller that offers it: an
 * engine resting after a timeout is still switched on.
 */
export async function aiTaskServableNow(
  task: AiTaskType,
  languages?: { readonly source: string | null | undefined; readonly target: string },
  opts: { readonly evenIfResting?: boolean } = {},
): Promise<boolean> {
  const ctx = { requestHost: await readRequestHost() };
  const engines =
    getAiRuntimeConfig(ctx).state === "live" ? SECONDARY_TRANSLATION_PROVIDERS : [];
  return taskEgressPossible(
    task,
    getAiProviderStates(ctx),
    undefined,
    engines,
    languages && translationPair(languages.source, languages.target),
    (engineId) =>
      !opts.evenIfResting &&
      sharedProviderCooldown.activeFor(engineCooldownKey(engineId, task), Date.now()) !== null,
  );
}
