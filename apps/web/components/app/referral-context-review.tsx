"use client";

import { useMemo, useState, useTransition } from "react";

import { Link } from "@/lib/i18n/navigation";
import { reviewReferralContextAction } from "@/lib/invitations/actions";
import {
  reviewResultOfOutcome,
  type DeclaredContextItem,
  type ReviewDecision,
  type ReviewResult,
} from "@/lib/invitations/model";
import { foldText } from "@/lib/structuring/normalize";

/**
 * WHAT WAS DECLARED ABOUT YOU — the worker confirmation boundary (universal
 * network v1, requirement R).
 *
 * An approved source referred this person and declared professions, sectors,
 * skills, languages, destinations. Every line is DECLARED INPUT: the person
 * accepts it, rejects it, or corrects it, and the decision is recorded on
 * their own acceptance row with provenance (`review_referral_context_v1`).
 *
 * WHAT CONFIRMING DOES (Nonstop referral P2, 2026-12-01): a confirmed or
 * corrected trade, skill or language is added to the person's profile by the
 * server, through the canonical profile writers, after the decision is
 * recorded — so search and matching see it. A rejected line is never written.
 * A trade line names, before it is confirmed, the registry trade(s) a confirm
 * writes; a CORRECTION is kept as the person's own words unless they pick a
 * registry trade from the chips (decision 0023).
 * A language asks for the person's level first; nothing is invented.
 * Residence country and the countries to work in reach the work card (owner
 * 2026-12-02) and never replace a value the profile already holds. Sectors,
 * work status, the city and years of experience are recorded as answers only.
 */
type ReviewState = {
  decision: ReviewDecision;
  correction?: string | null;
  /** What the line did to the profile (owner 2026-12-02: the person sees
   *  which data were added and which the profile kept). */
  result?: ReviewResult | null;
};

/**
 * Every word this component renders, resolved on the SERVER page. The
 * /invite tree ships only the error-boundary messages to the client
 * (client-messages-allowlist), so a `useTranslations` here would resolve
 * to raw keys; the page passes the strings instead.
 */
export type ReferralReviewLabels = {
  title: string;
  intro: string;
  groups: Record<DeclaredContextItem["group"] | "freeText", string>;
  decisions: Record<ReviewDecision, string>;
  accept: string;
  reject: string;
  correct: string;
  save: string;
  cancel: string;
  correctionPlaceholder: string;
  failed: { not_enabled: string; error: string; profile: string; changed: string };
  /** One short word per result of a confirmed line. */
  results: Record<ReviewResult, string>;
  /** Registry trades in the language on screen: the chips a corrected trade
   *  line offers, and the names of what a confirm writes. */
  professions: readonly { slug: string; label: string }[];
  /** The level picker a language asks for before it is confirmed. */
  level: string;
  levels: readonly { value: string; label: string }[];
  boundary: string;
  toProfile: string;
  /** Country names in the language on screen, by ISO-2 code. */
  countries: Readonly<Record<string, string>>;
  /** The declared work statuses in the language on screen. */
  workStatuses: Readonly<Record<string, string>>;
};

/** A line as the person reads it: country and work-status codes named. */
function displayOf(item: DeclaredContextItem, labels: ReferralReviewLabels): string {
  const country = (code: string) => labels.countries[code.toUpperCase()] ?? code;
  switch (item.group) {
    case "destinations":
      return country(item.label);
    case "residence":
      return [item.city, item.code ? country(item.code) : null].filter(Boolean).join(", ");
    case "work_status":
      return labels.workStatuses[item.code ?? item.label] ?? item.label;
    default:
      return item.label;
  }
}

export function ReferralContextReview({
  invitationId,
  sourceName,
  items,
  freeText,
  initialReviews,
  acceptTrades,
  labels,
}: {
  invitationId: string;
  sourceName: string;
  items: readonly DeclaredContextItem[];
  freeText: string | null;
  /** The person's earlier decisions, keyed by item key. */
  initialReviews?: Record<string, ReviewState>;
  /** Per trade line: the registry trades a CONFIRM writes, shown in the row
   *  before the person confirms (`acceptedTrades`). */
  acceptTrades?: Readonly<Record<string, readonly string[]>>;
  labels: ReferralReviewLabels;
}) {
  const [reviews, setReviews] = useState<Record<string, ReviewState>>(initialReviews ?? {});
  const [correcting, setCorrecting] = useState<string | null>(null);
  const [correction, setCorrection] = useState("");
  const [failed, setFailed] = useState<"not_enabled" | "error" | "profile" | "changed" | null>(null);
  const [leveling, setLeveling] = useState<string | null>(null);
  const [level, setLevel] = useState("");
  const [pending, startTransition] = useTransition();

  const tradeName = useMemo(
    () => new Map(labels.professions.map((p) => [p.slug, p.label])),
    [labels.professions],
  );
  /** Registry trades whose name contains what is being typed — SUGGESTIONS
   *  the person may pick, exactly as in onboarding; the typed words are
   *  saved as they stand otherwise. */
  const correctionChips = useMemo(() => {
    const q = foldText(correction).trim();
    if (q.length < 2) return [];
    return labels.professions.filter((p) => foldText(p.label).includes(q)).slice(0, 6);
  }, [correction, labels.professions]);

  function decide(
    item: DeclaredContextItem,
    decision: ReviewDecision,
    text?: string,
    languageLevel?: string,
    professionSlug?: string,
  ) {
    setFailed(null);
    startTransition(async () => {
      const r = await reviewReferralContextAction({
        invitationId,
        itemKey: item.key,
        decision,
        correction: decision === "corrected" ? (text ?? "") : null,
        languageLevel: languageLevel ?? null,
        professionSlug: professionSlug ?? null,
      });
      if (r.status === "ok" && r.outcome === "recorded" && r.profile === "failed") {
        // "Decision recorded" is not "applied to the profile" (Codex P2 on
        // #3888): the line stays open — its buttons, its correction or level
        // still filled in — so saving again retries the write. After a
        // reload the server offers it again the same way: a confirmation
        // whose effect the profile lacks is never shown as settled.
        setFailed("profile");
      } else if (r.status === "ok" && r.outcome === "recorded" && r.profile === "not_written_profile_changed") {
        // The profile changed while this was saved (also after one re-read):
        // nothing was written and the line stays open to try again.
        setFailed("changed");
      } else if (r.status === "ok" && r.outcome === "recorded") {
        setReviews((prev) => ({
          ...prev,
          [item.key]: {
            decision,
            correction: decision === "corrected" ? text ?? null : null,
            result: decision === "rejected" ? null : reviewResultOfOutcome(r.profile),
          },
        }));
        setCorrecting(null);
        setCorrection("");
        setLeveling(null);
        setLevel("");
      } else {
        setFailed(r.status === "needs-migration" ? "not_enabled" : "error");
      }
    });
  }

  const groups = Array.from(new Set(items.map((i) => i.group)));

  return (
    <section
      className="flex flex-col gap-3 rounded-md border border-ink-600 bg-ink-800/30 p-4"
      data-testid="referral-context-review"
    >
      <header className="flex flex-col gap-1">
        <h2 className="font-display text-base font-bold text-text-primary">
          {labels.title.replace("{source}", sourceName)}
        </h2>
        <p className="text-xs text-text-secondary">{labels.intro}</p>
      </header>

      {groups.map((group) => (
        <div key={group} className="flex flex-col gap-1.5">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.groups[group]}
          </p>
          <ul className="flex flex-col gap-1">
            {items
              .filter((i) => i.group === group)
              .map((item) => {
                const state = reviews[item.key];
                const shown = displayOf(item, labels);
                return (
                  <li
                    key={item.key}
                    className="flex flex-wrap items-center gap-2 rounded border border-ink-600 px-2.5 py-1.5 text-sm"
                    data-testid={`referral-item-${item.key}`}
                    data-decision={state?.decision ?? "undecided"}
                  >
                    <span className="min-w-0 break-words text-text-primary">
                      {state?.decision === "corrected" && state.correction ? (
                        <>
                          <s className="text-text-muted">{shown}</s>{" "}
                          <span>{state.correction}</span>
                        </>
                      ) : (
                        shown
                      )}
                      {!state && (acceptTrades?.[item.key]?.length ?? 0) > 0 && (
                        <span className="text-text-muted" data-testid="referral-accept-trades">
                          {" → "}
                          {acceptTrades![item.key].map((slug) => tradeName.get(slug) ?? slug).join(", ")}
                        </span>
                      )}
                    </span>
                    {state ? (
                      <span
                        className={`ml-auto font-mono text-meta uppercase tracking-label ${
                          state.decision === "rejected" ? "text-state-danger" : "text-state-success"
                        }`}
                      >
                        {labels.decisions[state.decision]}
                        {state.result && (
                          <span className="text-text-muted" data-testid="referral-item-result" data-result={state.result}>
                            {" · "}
                            {labels.results[state.result]}
                          </span>
                        )}
                      </span>
                    ) : leveling === item.key ? (
                      <span className="ml-auto flex items-center gap-1.5">
                        <select
                          value={level}
                          onChange={(e) => setLevel(e.target.value)}
                          aria-label={labels.level}
                          data-testid="referral-language-level"
                          className="min-h-8 rounded border border-ink-500 bg-ink-800/40 px-2 text-xs text-text-primary"
                        >
                          <option value="">{labels.level}</option>
                          {labels.levels.map((l) => (
                            <option key={l.value} value={l.value}>
                              {l.label}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={pending || level === ""}
                          onClick={() => decide(item, "accepted", undefined, level)}
                          data-testid="referral-language-save"
                          className="rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
                        >
                          {labels.save}
                        </button>
                        <button
                          type="button"
                          onClick={() => setLeveling(null)}
                          className="rounded px-2 py-1 text-meta text-text-muted hover:text-text-primary"
                        >
                          {labels.cancel}
                        </button>
                      </span>
                    ) : correcting === item.key ? (
                      <span className="ml-auto flex items-center gap-1.5">
                        <input
                          value={correction}
                          onChange={(e) => setCorrection(e.target.value)}
                          maxLength={200}
                          placeholder={labels.correctionPlaceholder}
                          data-testid="referral-correction"
                          className="min-h-8 rounded border border-ink-500 bg-ink-800/40 px-2 text-xs text-text-primary"
                        />
                        {item.group === "professions" &&
                          correctionChips.map((p) => (
                            <button
                              key={p.slug}
                              type="button"
                              disabled={pending}
                              onClick={() => decide(item, "corrected", p.label, undefined, p.slug)}
                              data-testid="referral-correction-trade"
                              className="rounded-full border border-dashed border-ink-500 px-2 py-0.5 text-meta text-text-secondary hover:border-text-muted hover:text-text-primary disabled:opacity-50"
                            >
                              {p.label}
                            </button>
                          ))}
                        <button
                          type="button"
                          disabled={pending || correction.trim().length === 0}
                          onClick={() => decide(item, "corrected", correction.trim())}
                          data-testid="referral-correction-save"
                          className="rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
                        >
                          {labels.save}
                        </button>
                        <button
                          type="button"
                          onClick={() => setCorrecting(null)}
                          className="rounded px-2 py-1 text-meta text-text-muted hover:text-text-primary"
                        >
                          {labels.cancel}
                        </button>
                      </span>
                    ) : (
                      <span className="ml-auto flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            item.group === "languages" ? setLeveling(item.key) : decide(item, "accepted")
                          }
                          data-testid="referral-accept"
                          className="rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-state-success hover:text-text-primary disabled:opacity-50"
                        >
                          {labels.accept}
                        </button>
                        {/* A language is confirmed with a level; a wrong one is
                            rejected and added in the profile's language list. */}
                        {item.group !== "languages" && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => {
                              setCorrecting(item.key);
                              setCorrection(shown);
                            }}
                            data-testid="referral-correct"
                            className="rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-brand-blue hover:text-text-primary disabled:opacity-50"
                          >
                            {labels.correct}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => decide(item, "rejected")}
                          data-testid="referral-reject"
                          className="rounded border border-ink-500 px-2 py-1 text-meta text-text-secondary hover:border-state-danger hover:text-text-primary disabled:opacity-50"
                        >
                          {labels.reject}
                        </button>
                      </span>
                    )}
                  </li>
                );
              })}
          </ul>
        </div>
      ))}

      {freeText && (
        <div className="flex flex-col gap-1">
          <p className="font-mono text-meta uppercase tracking-label text-text-muted">
            {labels.groups.freeText}
          </p>
          <p className="whitespace-pre-wrap rounded border border-ink-600 px-2.5 py-1.5 text-xs text-text-secondary">
            {freeText}
          </p>
        </div>
      )}

      {failed && (
        <p role="status" className="text-xs text-state-danger" data-testid="referral-review-failed">
          {failed === "not_enabled"
            ? labels.failed.not_enabled
            : failed === "profile"
              ? labels.failed.profile
              : failed === "changed"
                ? labels.failed.changed
                : labels.failed.error}
        </p>
      )}

      <p className="text-meta text-text-muted" data-testid="referral-review-boundary">
        {labels.boundary}{" "}
        <Link href="/dashboard/profile" className="underline hover:text-text-primary">
          {labels.toProfile}
        </Link>
      </p>
    </section>
  );
}
