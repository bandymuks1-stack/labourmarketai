import "server-only";

import { readRequestHost } from "@/lib/config/request-host";
import { getAiProviderStates, getAiRuntimeConfig } from "./runtime/config";
import { taskEgressPossible } from "./runtime/egress-precheck";
import { SECONDARY_TRANSLATION_PROVIDERS } from "./runtime/run-core";
import type { AiTaskType } from "./runtime/task-routing";

/**
 * Server boundary of the egress pre-check (audit 2026-10-16, AI-1): the pure
 * rule in `runtime/egress-precheck.ts` evaluated against the providers the
 * operator actually configured for THIS request. Call sites that read many
 * items per view ask this before `runAiAgent` and degrade honestly with zero
 * ledger IO when no provider may receive the task. The dedicated translation
 * engines are counted only while the runtime is live: under `disabled` or
 * `mock` the dispatcher never reaches them. Tests mock this module.
 */
export async function aiTaskServableNow(task: AiTaskType): Promise<boolean> {
  const ctx = { requestHost: await readRequestHost() };
  const engines =
    getAiRuntimeConfig(ctx).state === "live" ? SECONDARY_TRANSLATION_PROVIDERS : [];
  return taskEgressPossible(task, getAiProviderStates(ctx), undefined, engines);
}
