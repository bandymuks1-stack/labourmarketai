"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { LocalDictationButton } from "@/components/app/voice/local-dictation-button";
import { Wrench } from "lucide-react";
import { statedDateLabel } from "@/lib/cv/period-dates";
import { useSavedRows } from "@/lib/hooks/use-saved-rows";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { WORK_EXPERIENCE_ID } from "@/lib/worker/editor-anchor";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { Select } from "@/components/ui/Select";
import { SELF_DECLARED_RELATIONSHIPS } from "@/lib/player-card/work-history-model";
import type { ProfileSkillClaimRow } from "@/lib/profile/profile-skill-claims";
import type { SkillPresentation } from "@/lib/cv-export/skill-presentation";
import {
  deleteProfileSkillClaimAction,
  saveProfileSkillClaimsAction,
} from "@/lib/profile/profile-skill-claims-actions";
import {
  confirmCvWorkHistoryAction,
  removeSelfDeclaredWorkHistoryAction,
} from "@/lib/profile/cv-section-import-actions";
import type {
  EngagementCard,
  SkillDot,
} from "@/components/app/cv-engagement-cards";
import {
  groupSkillsByFunction,
  skillGroupLabelKey,
} from "@/lib/skills/skill-groups";
import { formatUtcDate } from "@/lib/time/display";
import { localizeCapabilityLabel } from "@/lib/structuring/capability-labels";
import { skillClaimChips, visibleSkillClaims } from "@/lib/profile/visible-skill-claims";
import { NumberInput } from "@/components/ui/NumberInput";
import { parseTypedInteger } from "@/lib/numbers/number-text";

/**
 * Unified CV / capability surface (replaces the disconnected
 * ProfileSkillClaimsSection card on top + the worker-only
 * CvEngagementCards below).
 *
 * Product rule from PLATFORM_DOCTRINE: a user is never locked into one
 * category. Profile-text-derived self-declared skills belong to the
 * person, not to whichever work category they currently surface in.
 * This component reflects that:
 *
 *   1. The self-declared skill claims render FIRST, as the canonical
 *      "Įgūdžiai" / "Skills" sub-section of the user's capability
 *      profile. Always visible when the user has any saved claims,
 *      regardless of whether they have a worker row.
 *
 *   2. Work history (engagement cards) renders BELOW the skills when the
 *      user has worker engagements — it's a CONTEXT for the capabilities
 *      above, not a gate that hides them.
 *
 *   3. Worker skill dots (worker_skills, confidence-binned) render
 *      inside the primary engagement card as before.
 *
 *   4. The chip list carries ONE plain-language honesty line (the
 *      disclaimer) so the user cannot mistake these for externally
 *      confirmed claims. No "verified" / "confirmed" / "patvirtinta"
 *      wording for these chips, ever — and no system-internal status
 *      fragments ("source: …") either.
 */
/** A skill's name; with recorded work behind it, the way to that work. */
function SkillName({
  slug,
  records,
  magnitude,
  className,
  children,
}: {
  slug: string;
  records: boolean;
  magnitude: string;
  className: string;
  children: ReactNode;
}) {
  if (!records) {
    return (
      <span className={className} data-magnitude={magnitude}>
        {children}
      </span>
    );
  }
  return (
    <Link
      href={`/dashboard/journal?skill=${encodeURIComponent(slug)}#journal-entries` as "/dashboard"}
      prefetch={false}
      className={cn(
        className,
        "min-h-11 rounded-control underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue",
      )}
      data-magnitude={magnitude}
      data-testid={`capability-skill-records-${slug}`}
    >
      {children}
    </Link>
  );
}

export function CapabilityProfileSection({
  claims,
  engagements = [],
  workerSkillDots = [],
  skillPresentation = null,
  professionIconSlug = null,
}: {
  /** Owner-only `profile_skill_claims` rows, newest first. */
  claims: ProfileSkillClaimRow[];
  /** The ONE skill presentation (lib/cv-export/skill-presentation): free
   *  labels folded into the catalogued skill they already are, case and
   *  diacritic variants folded into one item. Null for non-workers — the
   *  raw claims then render one chip each, as before. */
  skillPresentation?: SkillPresentation | null;
  /** Worker engagement-context cards. Empty for non-workers. */
  engagements?: EngagementCard[];
  /** Worker_skills confidence dots. Empty for non-workers. */
  workerSkillDots?: SkillDot[];
  /** Worker profession glyph slug. */
  professionIconSlug?: string | null;
}) {
  const t = useTranslations("capabilityProfile");
  const tEng = useTranslations("journal.cv");
  const tTier = useTranslations("evidenceTier");
  // The confirmed-hours sentence is the CV's own (cvExport.skillHoursConfirmed)
  // so the profile and the Living CV say it in the same words.
  const tCv = useTranslations("cvExport");
  const tRel = useTranslations("relationshipTypes");
  const tGroups = useTranslations();
  const locale = useLocale();
  const fmtHours = (h: number) =>
    new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(h);

  const router = useRouter();
  // Derived from the prop on every render (lib/profile/visible-skill-claims):
  // a refresh after an add must show the new chip. Only the ids removed in
  // this session are local state, hidden until the refresh drops them.
  // A claim the save CONFIRMED shows at once (useSavedRows, as the experience
  // rows below): the refreshed page commits as one piece after its slowest
  // read, so a chip that waited for it could miss 30 s (P-13, run 44637832323).
  const { rows: claimsWithSaved, showSaved: showSavedClaim } = useSavedRows(claims);
  const [removedClaimIds, setRemovedClaimIds] = useState<ReadonlySet<string>>(() => new Set());
  const savedClaims: ProfileSkillClaimRow[] = visibleSkillClaims(claimsWithSaved, removedClaimIds);
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, startDelete] = useTransition();
  const [manualLabel, setManualLabel] = useState("");
  const [isAdding, startAdd] = useTransition();

  function removeClaim(id: string) {
    setError(null);
    startDelete(() => {
      deleteProfileSkillClaimAction(id)
        .then(() =>
          setRemovedClaimIds((prev) => new Set(prev).add(id)),
        )
        .catch((e: unknown) => {
          console.error("[capability-profile] delete failed", e);
          setError(t("deleteError"));
        });
    });
  }

  // The chips this section shows: with a presentation, one per folded
  // group (the group's ids travel with it so removal covers every variant
  // the person saved under that spelling — an explicit act, never silent);
  // without one, the raw rows. Claims already folded INTO a catalogued
  // skill are not repeated here — they are that skill, shown above with
  // its figures. A claim saved after the presentation was built shows as its
  // own chip until the refresh folds it (lib/profile/visible-skill-claims).
  const claimItems = skillClaimChips(skillPresentation, savedClaims);
  const foldedIntoSkills = skillPresentation
    ? skillPresentation.claimsFoldedIntoSkills
    : 0;

  function removeClaimGroup(ids: string[]) {
    for (const id of ids) removeClaim(id);
  }

  // Manual-add path for pilot users (Work Package D1). The extractor
  // remains the primary way to surface chips, but users must be able
  // to add a capability that the dictionary missed without editing
  // their profile text. Save path is identical (same
  // saveProfileSkillClaimsAction → profile_skill_claims), so the
  // honest status posture is preserved.
  function addManual() {
    const label = manualLabel.trim();
    if (label.length === 0) return;
    setError(null);
    startAdd(() => {
      saveProfileSkillClaimsAction([label])
        .then((stored) => {
          setManualLabel("");
          // router.refresh() re-fetches the server-rendered claims
          // list so the new chip appears in this section without a
          // page reload. The UNIQUE (profile_id, normalized_label)
          // constraint + `ignoreDuplicates: true` in the server
          // action handle the no-duplicate guarantee for us.
          router.refresh();
          // The refreshed page commits only after its slowest read, so the
          // rows the server read back after the insert show the new claim now.
          const shown = new Set(claims.map((c) => c.id));
          for (const row of stored) if (!shown.has(row.id)) showSavedClaim(row);
        })
        .catch((e: unknown) => {
          console.error("[capability-profile] add failed", e);
          setError(t("addError"));
        });
    });
  }

  // ── Manual work-experience entry (Worker Launch Readiness v1) ─────────────
  // A worker WITHOUT a CV file had no way to type a job + month/year period —
  // work history could only arrive from a CV import or the journal. This small
  // form writes through the SAME already-applied canonical RPC the CV import
  // uses (save_self_declared_work_history_v1, via confirmCvWorkHistoryAction),
  // so it is a pure UI wrapper — no new table, no new RPC, no migration.
  const [expTitle, setExpTitle] = useState("");
  const [expStartYear, setExpStartYear] = useState("");
  const [expStartMonth, setExpStartMonth] = useState("");
  const [expEndYear, setExpEndYear] = useState("");
  const [expEndMonth, setExpEndMonth] = useState("");
  const [expCurrent, setExpCurrent] = useState(false);
  // What the engagement WAS. The form used to send nothing, so a study
  // placement or volunteering typed here was stored as employment. Same
  // closed list the chat form and the save function use.
  const [expKind, setExpKind] = useState<string>("employee");
  const [expError, setExpError] = useState<string | null>(null);
  const [isSavingExp, startSaveExp] = useTransition();

  // ── Taking a stated entry back (2026-09-14) ───────────────────────────────
  // The form above could add a work-experience entry and nothing could remove
  // one. `removeSelfDeclaredWorkHistoryAction` wraps an RPC applied since
  // migration 20260714161000 that no surface had ever called. It refuses
  // anything but the person's OWN self-declared, non-primary entry, and
  // answers `conflict` rather than destroying one that journal records point
  // at — that refusal is shown, not swallowed.
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [isRemoving, startRemove] = useTransition();

  const {
    rows: engagementRows,
    showSaved,
    hideRemoved,
  } = useSavedRows(engagements);

  function removeExperience(id: string) {
    setRemoveError(null);
    setRemovingId(id);
    startRemove(() => {
      void removeSelfDeclaredWorkHistoryAction(id)
        .then((res) => {
          setRemovingId(null);
          if (res.ok) {
            hideRemoved(id);
            return;
          }
          setRemoveError(
            res.code === "conflict" ? t("expRemoveInUse") : t("expRemoveError"),
          );
        })
        .catch((e: unknown) => {
          console.error("[capability-profile] remove failed", e);
          setRemovingId(null);
          setRemoveError(t("expRemoveError"));
        });
    });
  }

  function toYear(v: string): number | null {
    const n = parseTypedInteger(v);
    return n !== null && n >= 1900 && n <= 2100 ? n : null;
  }
  function toMonth(v: string): number | null {
    const n = parseTypedInteger(v);
    return n !== null && n >= 1 && n <= 12 ? n : null;
  }

  function addExperience() {
    const title = expTitle.trim();
    setExpError(null);
    if (title.length < 3) {
      setExpError(t("expInvalid"));
      return;
    }
    const startYear = toYear(expStartYear);
    if (startYear === null) {
      setExpError(t("expInvalid"));
      return;
    }
    const endYear = expCurrent ? null : toYear(expEndYear);
    if (!expCurrent && endYear === null) {
      setExpError(t("expInvalid"));
      return;
    }
    // A month that is typed but unreadable is said, not dropped.
    const months = expCurrent ? [expStartMonth] : [expStartMonth, expEndMonth];
    if (months.some((m) => m.trim() !== "" && toMonth(m) === null)) {
      setExpError(t("expInvalid"));
      return;
    }
    const startPart = { year: startYear, month: toMonth(expStartMonth), day: null };
    const endPart = expCurrent
      ? null
      : { year: endYear as number, month: toMonth(expEndMonth), day: null };
    startSaveExp(() => {
      confirmCvWorkHistoryAction({
        title,
        startYear,
        endYear,
        start: startPart,
        end: endPart,
        isCurrent: expCurrent,
        relationship: expKind,
      })
        .then((res) => {
          if (res.ok) {
            // The server's confirmed row, on screen while the page catches up.
            if (res.id) {
              showSaved({
                id: res.id,
                orgName: title,
                relationship: expKind,
                startedAt: res.startedAt ?? null,
                endedAt: res.endedAt ?? null,
                title,
                isPrimary: false,
                selfDeclared: true,
              });
            }
            setExpTitle("");
            setExpStartYear("");
            setExpStartMonth("");
            setExpEndYear("");
            setExpEndMonth("");
            setExpCurrent(false);
            setExpKind("employee");
          } else if (res.code === "needs_migration") {
            setExpError(t("expNeedsMigration"));
          } else if (res.code === "invalid") {
            setExpError(t("expInvalid"));
          } else {
            setExpError(t("expError"));
          }
        })
        .catch((e: unknown) => {
          console.error("[capability-profile] add experience failed", e);
          setExpError(t("expError"));
        });
    });
  }

  const hasClaims = savedClaims.length > 0;
  const hasEngagements = engagementRows.length > 0;
  // Always render — the manual-add form needs to be available even
  // when the user has no claims yet. The original "return null when
  // empty" preserved the slim-display invariant but blocked manual
  // entry; the form's small footprint is acceptable to always show.

  const fmt = (d: string | null) =>
    formatUtcDate(d, locale, { year: "numeric", month: "short" });
  const hasProfIcon = professionIconSlug
    ? PROFESSION_ICON_SLUGS.has(professionIconSlug)
    : false;

  return (
    <section
      aria-labelledby="capability-profile-title"
      className="flex flex-col gap-4"
    >
      <header className="flex flex-col gap-1">
        <h2
          id="capability-profile-title"
          className="font-display text-lg font-semibold text-text-primary"
        >
          {t("title")}
        </h2>
      </header>

      {/* Manual-add row — always rendered when the user has any saved
          claims OR when they're going to use this surface as a manual
          entry point. The form sits ABOVE the chip list for keyboard
          flow: type label, press Enter or click Pridėti, the new chip
          appears below. */}
      <form
        className="card-border flex flex-wrap items-end gap-2 p-3"
        data-testid="capability-profile-manual-add"
        onSubmit={(e) => {
          e.preventDefault();
          addManual();
        }}
      >
        <div className="flex min-w-[10rem] flex-1 flex-col gap-1.5">
          <Label htmlFor="capability-manual-skill">{t("manualAddLabel")}</Label>
          <Input
            id="capability-manual-skill"
            type="text"
            value={manualLabel}
            onChange={(e) => setManualLabel(e.target.value)}
            placeholder={t("manualAddPlaceholder")}
            data-testid="capability-profile-manual-input"
            disabled={isAdding}
            maxLength={80}
          />
        </div>
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          className="min-h-11"
          loading={isAdding}
          disabled={isAdding || manualLabel.trim().length === 0}
          data-testid="capability-profile-manual-add-button"
        >
          {isAdding ? t("manualAdding") : t("manualAddButton")}
        </Button>
      </form>

      {hasClaims && (
        <div
          className="card-border flex flex-col gap-3 p-4"
          data-testid="capability-profile-self-declared"
        >
          <header className="flex flex-col gap-1">
            <h3 className="font-display text-sm font-semibold text-text-primary">
              {t("skillsTitle")}
            </h3>
            {/* ONE plain-language honesty line (human-first profile pass).
                The old triple status chain ("Laukia peržiūros · Dar
                nepagrįsta darbo įrašais · Šaltinis: profilio tekstas") read
                like system internals; the single disclaimer sentence carries
                the same honest meaning in human words. */}
            <p className="text-xs text-text-secondary">{t("disclaimer")}</p>
          </header>
          <ul
            className="flex flex-wrap gap-2"
            data-testid="capability-profile-claims"
          >
            {claimItems.map((c) => (
              <li
                key={c.key}
                className="flex min-h-11 items-center gap-2 rounded-md border border-dashed border-ink-500 px-2 text-sm text-text-primary"
                data-variants={c.variants.length}
                data-testid="capability-profile-claim"
              >
                <span>{localizeCapabilityLabel(c.label, locale)}</span>
                {c.variants.length > 1 ? (
                  <span
                    className="text-meta text-text-muted"
                    title={c.variants.join(" · ")}
                    data-testid="capability-profile-claim-variants"
                  >
                    · {t("variantsFolded", { count: c.variants.length })}
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => removeClaimGroup(c.ids)}
                  disabled={isDeleting}
                  className="flex items-center self-stretch px-2 text-xs text-text-muted hover:text-state-danger"
                  aria-label={t("removeLabel")}
                  data-testid="capability-profile-claim-remove"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {foldedIntoSkills > 0 ? (
            <p
              className="text-xs text-text-muted"
              data-testid="capability-profile-claims-folded"
            >
              {t("foldedIntoSkills", { count: foldedIntoSkills })}
            </p>
          ) : null}
          {error && (
            <p role="alert" className="text-xs text-state-danger">
              {error}
            </p>
          )}
        </div>
      )}

      {hasEngagements && (
        <div id={WORK_EXPERIENCE_ID} className="flex scroll-mt-20 flex-col gap-3">
          <h3 className="font-display text-sm font-semibold text-text-primary">
            {t("experienceTitle")}
          </h3>
          <ul className="flex flex-col gap-3">
            {engagementRows.map((c) => {
              const start = c.selfDeclared ? statedDateLabel(c.startedAt, "start", locale, "month") : fmt(c.startedAt);
              const end = !c.endedAt
                ? tEng("present")
                : c.selfDeclared
                  ? statedDateLabel(c.endedAt, "end", locale, "month")
                  : fmt(c.endedAt);
              return (
                <li key={c.id} className="card-border p-4" data-testid="capability-experience-row">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-display text-sm font-semibold text-text-primary">
                        {hasProfIcon && (
                          <Wrench
                            aria-hidden
                            strokeWidth={1.75}
                            className="mr-1.5 inline h-3.5 w-3.5 text-text-muted"
                          />
                        )}
                        {c.orgName}
                      </p>
                      <p className="mt-0.5 text-meta text-text-secondary">
                        {tRel(c.relationship)}
                        {/* A job with no organization already carries its title as
                            the heading (orgName falls back to it): never twice. */}
                        {c.title && c.title !== c.orgName ? ` · ${c.title}` : ""}
                      </p>
                    </div>
                    {c.isPrimary && (
                      <span className="flex-none rounded-sm px-1 font-mono text-meta uppercase tracking-label text-text-muted">
                        {tEng("primary")}
                      </span>
                    )}
                    {c.selfDeclared && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="min-h-11 flex-none"
                        onClick={() => removeExperience(c.id)}
                        loading={isRemoving && removingId === c.id}
                        disabled={isRemoving && removingId === c.id}
                        data-testid={`capability-experience-remove-${c.id}`}
                      >
                        {t("expRemove")}
                      </Button>
                    )}
                  </div>
                  {start && (
                    <p className="mt-1 font-mono text-meta uppercase tracking-label text-text-muted">
                      {start} — {end}
                    </p>
                  )}

                  {/* Worker skill dots — grouped by functional taxonomy
                      (systemic-ux-skills-v1) so a profession, a specific task
                      skill, a general ability and a business ability are no
                      longer dumped in one flat list. */}
                  {c.isPrimary && workerSkillDots.length > 0 && (
                    <div
                      className="mt-3 flex flex-col gap-3 border-t border-ink-600 pt-3"
                      data-testid="capability-worker-skill-groups"
                    >
                      {/* W6 slice 1: the dots finally carry their meaning —
                          an EVIDENCE-assurance legend, never a person
                          reputation. The numeric score stays unrendered. */}
                      <ul
                        className="flex flex-wrap items-center gap-x-4 gap-y-1"
                        data-testid="confidence-bin-legend"
                        aria-label={tTier("binLegendTitle")}
                      >
                        {([
                          ["red", "binLegendRed"],
                          ["green", "binLegendGreen"],
                          ["yellow", "binLegendYellow"],
                        ] as const).map(([bin, key]) => (
                          <li
                            key={bin}
                            className="flex items-center gap-1.5 text-meta leading-relaxed text-text-muted"
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "inline-block size-2 flex-none rounded-full",
                                BIN_DOT[bin],
                              )}
                            />
                            {tTier(key)}
                          </li>
                        ))}
                      </ul>
                      {groupSkillsByFunction(workerSkillDots).map(
                        ({ group, items }) => (
                          <div key={group} className="flex flex-col gap-1.5">
                            <p
                              className="font-mono text-meta uppercase tracking-label text-text-muted"
                              data-skill-group={group}
                            >
                              {tGroups(skillGroupLabelKey(group))}
                            </p>
                            <ul className="flex flex-col gap-1.5">
                              {items.map((s) => (
                                <li
                                  key={s.slug}
                                  className="flex items-center justify-between gap-2 text-sm text-text-primary"
                                >
                                  <span className="flex min-w-0 flex-col">
                                    <SkillName
                                      slug={s.slug}
                                      records={(s.practice?.entries ?? 0) > 0}
                                      className={cn(
                                        "flex items-center gap-2",
                                        s.magnitude === "major" && "text-base font-medium",
                                        (s.magnitude === "none" || s.magnitude === "trace") &&
                                          "text-text-secondary",
                                      )}
                                      magnitude={s.magnitude ?? "unknown"}
                                    >
                                      <span
                                        aria-hidden
                                        className={cn(
                                          "inline-block size-2 flex-none rounded-full",
                                          BIN_DOT[s.bin] ?? "bg-ink-500",
                                        )}
                                      />
                                      {s.name}
                                    </SkillName>
                                    {/* The journal's own figures for the skill (owner
                                        defect C): hours, confirmed hours, entries and
                                        share — so 0.5 h never looks like 100 h. Unknown
                                        (journal unread) says so; none says "no records". */}
                                    <span
                                      className="pl-4 text-meta text-text-muted tabular-nums"
                                      data-testid={`capability-skill-practice-${s.slug}`}
                                    >
                                      {s.magnitude === "unknown"
                                        ? t("skillUnknown")
                                        : s.practice && s.practice.attributedHours > 0
                                          ? `${
                                              s.practice.confirmedHours > 0
                                                ? `${tCv("skillHoursConfirmed", {
                                                    hours: fmtHours(s.practice.attributedHours),
                                                    confirmed: fmtHours(s.practice.confirmedHours),
                                                  })} · ${t("skillEntries", { count: s.practice.entries })}`
                                                : t("skillPractice", {
                                                    hours: fmtHours(s.practice.attributedHours),
                                                    count: s.practice.entries,
                                                  })
                                            }${
                                              s.practice.recordedShare !== undefined && s.practice.recordedShare > 0
                                                ? ` · ${t("skillShare", {
                                                    share: Math.round(s.practice.recordedShare * 100),
                                                  })}`
                                                : ""
                                            }`
                                          : s.practice && s.practice.entries > 0
                                            ? t("skillEntries", { count: s.practice.entries })
                                            : t("skillNoRecords")}
                                    </span>
                                  </span>
                                  {s.isCore && (
                                    <span className="flex-none rounded-sm px-1 font-mono text-meta uppercase tracking-label text-text-muted">
                                      {tEng("primary")}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {removeError && (
            <p className="text-meta text-state-danger" role="alert" data-testid="capability-experience-remove-error">
              {removeError}
            </p>
          )}
        </div>
      )}

      {/* Manual work-experience entry — always available so a worker with no
          CV file can still record a job with a month/year period. Writes via
          the same canonical RPC as the CV import (no migration). */}
      <details
        id={hasEngagements ? undefined : WORK_EXPERIENCE_ID}
        className="flex scroll-mt-20 flex-col gap-3 rounded-md border border-border-subtle bg-surface-1/40"
      >
        <summary
          className="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 py-2 font-mono text-meta uppercase tracking-label text-text-secondary hover:text-text-primary"
          data-testid="add-experience-open"
        >
          <span aria-hidden>+</span>
          {t("addExperienceTitle")}
        </summary>
        <div className="flex flex-col gap-3 px-3 pb-3" data-testid="add-experience-form">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-experience-title">{t("expTitleLabel")}</Label>
            <Input
              id="add-experience-title"
              type="text"
              value={expTitle}
              maxLength={200}
              onChange={(e) => setExpTitle(e.target.value)}
              placeholder={t("expTitlePlaceholder")}
              data-testid="add-experience-title"
            />
            {!isSavingExp && <LocalDictationButton fieldId="add-experience-title" onChange={setExpTitle} />}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-experience-kind">{t("expKindLabel")}</Label>
            <Select
              id="add-experience-kind"
              value={expKind}
              onChange={(e) => setExpKind(e.target.value)}
              data-testid="add-experience-kind"
            >
              {SELF_DECLARED_RELATIONSHIPS.map((slug) => (
                <option key={slug} value={slug}>
                  {tRel(slug)}
                </option>
              ))}
            </Select>
          </div>
          {/* One column on a phone, so a year field is never squeezed to a
              letter; two from the small breakpoint up. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label id="add-experience-start-label">{t("expStartLabel")}</Label>
              {/* The shared Input is full width, so each field's width is its
                  wrapper's: a fixed slot for the month, the rest for the year. */}
              <div className="flex gap-2" role="group" aria-labelledby="add-experience-start-label">
                <div className="w-20 flex-none">
                  <NumberInput
                    decimals={0}
                    min={1}
                    max={12}
                    value={expStartMonth}
                    onValueChange={setExpStartMonth}
                    placeholder={t("expMonthPlaceholder")}
                    aria-label={`${t("expStartLabel")}: ${t("expMonthPlaceholder")}`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <NumberInput
                    decimals={0}
                    min={1900}
                    max={2100}
                    value={expStartYear}
                    onValueChange={setExpStartYear}
                    placeholder={t("expYearPlaceholder")}
                    aria-label={`${t("expStartLabel")}: ${t("expYearPlaceholder")}`}
                    data-testid="add-experience-start-year"
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label id="add-experience-end-label">{t("expEndLabel")}</Label>
              {/* The shared Input is full width, so each field's width is its
                  wrapper's: a fixed slot for the month, the rest for the year. */}
              <div className="flex gap-2" role="group" aria-labelledby="add-experience-end-label">
                <div className="w-20 flex-none">
                  <NumberInput
                    decimals={0}
                    min={1}
                    max={12}
                    value={expEndMonth}
                    disabled={expCurrent}
                    onValueChange={setExpEndMonth}
                    placeholder={t("expMonthPlaceholder")}
                    aria-label={`${t("expEndLabel")}: ${t("expMonthPlaceholder")}`} className="disabled:opacity-40"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <NumberInput
                    decimals={0}
                    min={1900}
                    max={2100}
                    value={expEndYear}
                    disabled={expCurrent}
                    onValueChange={setExpEndYear}
                    placeholder={t("expYearPlaceholder")}
                    aria-label={`${t("expEndLabel")}: ${t("expYearPlaceholder")}`} className="disabled:opacity-40"
                  />
                </div>
              </div>
            </div>
          </div>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm text-text-secondary">
            <input
              type="checkbox"
              className="size-5"
              checked={expCurrent}
              onChange={(e) => setExpCurrent(e.target.checked)}
              data-testid="add-experience-current"
            />
            {t("expOngoing")}
          </label>
          {expError && (
            <p role="alert" className="text-xs text-state-danger" data-testid="add-experience-error">
              {expError}
            </p>
          )}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="min-h-11 w-fit"
            loading={isSavingExp}
            disabled={isSavingExp}
            onClick={addExperience}
            data-testid="add-experience-save"
          >
            {isSavingExp ? t("expSaving") : t("expSave")}
          </Button>
        </div>
      </details>
    </section>
  );
}

// Reusing the worker-CV bin colour map. The constants are tiny and live
// only in CvEngagementCards today; copying keeps the new component
// self-contained without an extra import cycle. Source of truth still
// lives next to the worker CV component.
const BIN_DOT: Record<string, string> = {
  red: "bg-state-danger",
  green: "bg-state-success",
  yellow: "bg-state-warning",
};

// Profession/skill icon slugs the M1 registry recognises. Rendered as a
// neutral lucide outline icon (no emoji); a richer asset set is M3.
const PROFESSION_ICON_SLUGS = new Set<string>(["icon.tile"]);
