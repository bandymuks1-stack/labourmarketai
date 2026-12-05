"use server";

import "server-only";

import { getLocale, getTranslations } from "next-intl/server";
import { countryOptionsForLocale } from "@/lib/location/country-options";

import { getWorkerPlayerCard, type WorkerPlayerCard } from "./player-card";
import { deriveWorkCardChecks } from "@/lib/worker/work-card-plausibility";
import { buildPlayerCardLabels } from "./labels";
import { loadOwnWorkIntelligence } from "@/lib/journal/work-intelligence-read";
import {
  getOwnThermometer,
  toThermometerView,
} from "@/lib/market/thermometer-data";
import { getOwnAvatar } from "@/lib/profile/avatar";
import {
  getPrimaryProfessionSlug,
  getWorkerCoreRow,
} from "@/lib/data/worker-core";
import { professionDisplayName } from "@/lib/worker/self-declared-profession";
import { getWorkerCard, type WorkEditorVM } from "@/lib/worker/work-card";
import { deriveWorkCardState } from "@/lib/worker/work-card-state";
import type { WorkCardLabels } from "@/components/app/work-card-editor";
import type {
  PlayerCardLabels,
  ThermometerView,
} from "@/components/app/worker-player-card";
import { viewerWorkToday } from "@/lib/time/viewer-day";
import { experienceFiguresOf } from "@/lib/journal/experience-figures";
import { readOwnExperienceRelationships } from "@/lib/journal/professional-experience-read";
import { createClient } from "@/lib/supabase/server";

/**
 * THE PLAYER CARD RESULT (W3 row 1).
 *
 * "Parodyk mano kortelę" opens the ONE canonical card — `WorkerPlayerCard`,
 * the same component the journal identity block renders — in the CONTEXT
 * PANEL. The chat explains and opens it; it no longer draws a second copy in
 * the thread, which is where this capability had two renderers.
 *
 * ONE DATA CHAIN. Everything below hangs off `getWorkerPlayerCard()`, which is
 * request-cached and is already the single canonical card model (the premium
 * hub's person block derived from the same call). Nothing here queries a table
 * of its own.
 *
 * THE EDITOR CAME WITH IT. `workEditor` is the state-aware next action plus the
 * inline availability/location/pay editor that used to be folded into the hub's
 * person block on `/dashboard/advanced` — the ONLY editor for those dimensions
 * anywhere in the product. Absorbing the card without it would have silently
 * deleted a capability, so it is derived here, from the same reads, and
 * rendered in the same result. It is `null` for any identity without a worker
 * row: a non-worker never receives worker-only editing controls, and the real
 * authorization stays where it already was — server-side, in the save RPCs the
 * editor calls.
 *
 * Honest degradation: a non-worker account (or a failed read) gets a stated
 * reason, never an empty card and never a fabricated one.
 */
export type PlayerCardResult =
  | {
      kind: "card";
      card: WorkerPlayerCard;
      labels: PlayerCardLabels;
      thermometer: ThermometerView | null;
      avatarUrl: string | null;
      /** Worker-only. `null` = this identity gets no editing controls. */
      workEditor: WorkEditorVM | null;
      /** Copy for the editor; `null` exactly when `workEditor` is null. */
      workEditorLabels: WorkCardLabels | null;
    }
  | { kind: "blocked"; message: string };

/** The person's own relationships for the experience total; null when unreadable. */
async function ownExperienceRelationships() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user ? await readOwnExperienceRelationships(supabase, user.id) : null;
  } catch {
    return null;
  }
}

export async function loadPlayerCardResult(): Promise<PlayerCardResult> {
  const t = await getTranslations("conversation.chat");
  try {
    const card = await getWorkerPlayerCard();
    if (!card) {
      return { kind: "blocked", message: t("playerCardBlocked") };
    }
    const [labels, thermometer, avatar, editor] = await Promise.all([
      // The journal's own figures for the identity stage and the per-engagement
      // hours — the ONE hour ledger; an unreadable journal yields no strip.
      Promise.all([loadOwnWorkIntelligence().catch(() => null), ownExperienceRelationships()]).then(
        ([intel, relationships]) =>
          buildPlayerCardLabels(card, {
            contexts: intel?.contexts ?? null,
            allTime: intel?.periods.find((p) => p.key === "all") ?? null,
            allTimeTruncated: intel?.coverage.truncated ?? false,
            // The decision-0025 total beside the journal (the profile hub's rule).
            ...experienceFiguresOf(intel, relationships),
          }),
      ),
      getOwnThermometer().then(toThermometerView),
      getOwnAvatar(),
      resolveWorkEditor(card),
    ]);
    return {
      kind: "card",
      card,
      labels,
      thermometer,
      avatarUrl: avatar.signedUrl,
      workEditor: editor?.vm ?? null,
      workEditorLabels: editor?.labels ?? null,
    };
  } catch {
    return { kind: "blocked", message: t("playerCardBlocked") };
  }
}

/**
 * The worker's next action + editable card values, or `null` when there is no
 * worker row to edit. Derived from the SAME counts the player card already
 * carries, so no dimension is read twice.
 */
async function resolveWorkEditor(card: WorkerPlayerCard): Promise<{
  vm: WorkEditorVM;
  labels: WorkCardLabels;
} | null> {
  const [worker, professionSlug] = await Promise.all([
    getWorkerCoreRow(),
    getPrimaryProfessionSlug(),
  ]);
  if (!worker?.id) return null;

  const tProf = await getTranslations("professions");
  // The work card said nothing at all to a person whose profession the 49-row
  // registry does not carry: the name came from the slug alone. It now goes
  // through the ONE module that decides this everywhere (onboarding, profile,
  // Living CV, ŠIANDIEN), so the card cannot disagree with the screens around
  // it. A slug the catalogue cannot name degrades to the person's own words
  // rather than rendering a raw slug at them — that module's own rule.
  const professionName = professionDisplayName(
    { slug: professionSlug, label: card.professionOwnWords },
    (slug) => (tProf.has(slug as never) ? tProf(slug as never) : null),
  );

  const data = await getWorkerCard({
    workerId: worker.id,
    name: card.displayName ?? "",
    professionName: professionName ?? null,
    skillsCount: card.skillsDeclared,
    evidenceCount: (card.unavailable ?? []).includes("evidenceEntries") ? null : card.evidenceEntries,
  });
  const derived = deriveWorkCardState(data.signals, Date.now());

  const tw = await getTranslations("auth.dashboard.workCard");
  // What the saved figures READ AS — derived from the same values the editor
  // prefills; the sentence names the figure, the person decides.
  const todayIso = (await viewerWorkToday()).todayIso;
  const checks = deriveWorkCardChecks(
    {
      salaryMin: data.values.salaryMin,
      salaryMax: data.values.salaryMax,
      availabilityStatus: data.values.availabilityStatus,
      availableFrom: data.values.availableFrom,
    },
    todayIso,
  ).map((c) => ({
    fingerprint: c.fingerprint,
    text: tw(`checks.${c.code}`, {
      min: c.salaryMin ?? "",
      max: c.salaryMax ?? "",
      date: c.availableFrom ?? "",
    }),
  }));
  return {
    vm: { state: derived.state, next: derived.next, values: data.values, checks },
    labels: {
      nextEyebrow: tw("nextEyebrow"),
      nextLabel: tw(`next.${derived.next.dim}`),
      why: tw(derived.next.whyKey),
      staleTitle: tw("stale.title"),
      staleBody: tw("stale.body"),
      yes: tw("stale.yes"),
      change: tw("stale.change"),
      staleSaved: tw("stale.saved"),
      editorOpen: tw("editor.open"),
      editorTitle: tw("editor.title"),
      availabilityLabel: tw("editor.availabilityLabel"),
      availabilityOptionAvailable: tw("editor.availabilityOption.available"),
      availabilityOptionBusy: tw("editor.availabilityOption.busy"),
      availabilityOptionUnavailable: tw("editor.availabilityOption.unavailable"),
      availabilityOptionNone: tw("editor.availabilityOption.none"),
      keepOnlyHint: tw("editor.keepOnlyHint"),
      availableFromLabel: tw("editor.availableFromLabel"),
      locationLabel: tw("editor.locationLabel"),
      locationHint: tw("editor.locationHint"),
      // The ONE country list (active markets first, then every ISO country in
      // the person's language) — the same one the company need form uses.
      locationOptions: countryOptionsForLocale(await getLocale()).map((o) => ({
        code: o.value,
        label: o.label,
      })),
      preferredLabel: tw("editor.preferredLabel"),
      preferredHint: tw("editor.preferredHint"),
      salaryMinLabel: tw("editor.salaryMinLabel"),
      salaryMaxLabel: tw("editor.salaryMaxLabel"),
      checksEyebrow: tw("checks.eyebrow"),
      checkKeep: tw("checks.keep"),
      checkCorrect: tw("checks.correct"),
      save: tw("editor.save"),
      saving: tw("editor.saving"),
      saved: tw("editor.saved"),
      errorMsg: tw("editor.error"),
      needsMigration: tw("editor.needsMigration"),
      visibilityAsk: {
        title: tw("visibilityAsk.title"),
        body: tw("visibilityAsk.body"),
        open: tw("visibilityAsk.open"),
        dismiss: tw("visibilityAsk.dismiss"),
      },
    },
  };
}
