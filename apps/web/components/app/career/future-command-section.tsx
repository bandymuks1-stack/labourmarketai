import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { CAREER_STATE_CHIP } from "@/components/app/career/career-universe-section";
import { CompassNextSteps, CompassRecommendations } from "@/components/app/learning-compass-section";
import { CAREER_EVIDENCE_STATES, heldByState } from "@/lib/career/career-universe-model";
import type { FutureAction, FutureCommand } from "@/lib/career/future-command-model";

/**
 * FUTURE COMMAND — the person's forward view (vision §1.15 XVIII, FN-11.3):
 * the goal they set and what moves them towards it. Every line is a door to
 * where its step is done: the conversation's prepared work-log flow, the
 * public advertisements, the world map on the goal's vacancies. Nothing is
 * written here. Server component over the pure `buildFutureCommand` model.
 *
 * The Learning Compass's next steps and recommendations are NOT re-worded
 * here: they are the compass's own components and strings. A person whose
 * profile overview already shows the compass (`compassOnOverview`) gets one
 * link to it instead of a second copy.
 */
export async function FutureCommandSection({
  command,
  compassOnOverview,
}: {
  readonly command: FutureCommand;
  readonly compassOnOverview: boolean;
}) {
  const [t, tCompass, tSkill, tProf, tMap] = await Promise.all([
    getTranslations("careerUniverse"),
    getTranslations("learningCompass"),
    getTranslations("skillNames"),
    getTranslations("professions"),
    getTranslations("marketMap"),
  ]);
  const skillLabel = (slug: string) =>
    tSkill.has(slug as never) ? tSkill(slug as never) : slug.replace(/[-_]/g, " ");
  const professionLabel = (slug: string) =>
    tProf.has(slug as never) ? tProf(slug as never) : slug.replace(/[-_]/g, " ");

  const actionText = (a: FutureAction): { label: string; meta: string } => {
    switch (a.kind) {
      case "evidence":
        return { label: t("actionEvidence", { skill: skillLabel(a.skillSlug) }), meta: t("whyPotential") };
      case "explore":
        return {
          label: t("actionExplore", { profession: professionLabel(a.professionSlug) }),
          meta: t("openDemand", { count: a.openDemand }),
        };
    }
  };

  const { goal, steps, recommendations, actions } = command;
  const held = goal.kind === "profession" ? heldByState(goal.profession) : null;

  return (
    <Card compact>
      <section
        id="future-command"
        className="flex flex-col gap-4 scroll-mt-4"
        data-testid="future-command"
        aria-labelledby="future-command-title"
      >
        <div className="flex flex-col gap-1" data-testid="future-goal" data-goal={goal.kind}>
          <h2 id="future-command-title" className="font-mono text-meta uppercase tracking-label text-text-muted">
            {t("goalTitle")}
          </h2>
          {goal.kind === "profession" && held ? (
            <>
              <p className="font-display text-lg font-semibold text-text-primary">
                {professionLabel(goal.profession.professionSlug)}
              </p>
              {/* One count per evidence state, in words — a declared skill is
                  never added to a confirmed one (decision 0023). */}
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {CAREER_EVIDENCE_STATES.map((state) =>
                  held[state].length > 0 ? (
                    <li
                      key={state}
                      className={`rounded-full border px-2 py-0.5 ${CAREER_STATE_CHIP[state]}`}
                      data-testid="future-goal-held"
                      data-evidence-state={state}
                    >
                      {t(`count_${state}`, { count: held[state].length })}
                    </li>
                  ) : null,
                )}
                {goal.profession.missingTotal > 0 ? (
                  <li
                    className={`rounded-full border px-2 py-0.5 ${CAREER_STATE_CHIP.missing}`}
                    data-testid="future-goal-missing"
                  >
                    {t("missing", { count: goal.profession.missingTotal })}
                  </li>
                ) : null}
                <li className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 text-text-secondary" data-testid="future-goal-demand">
                  {goal.profession.openDemand === null
                    ? t("demandUnknown")
                    : t("openDemand", { count: goal.profession.openDemand })}
                </li>
              </ul>
              {goal.alsoDeclared.length > 0 ? (
                <p className="text-xs text-text-secondary" data-testid="future-goal-also">
                  {t("alsoDeclared", { professions: goal.alsoDeclared.map(professionLabel).join(", ") })}
                </p>
              ) : null}
              {/* Where the goal's measured demand is: the one map. */}
              {goal.mapHref ? (
                <Link
                  href={goal.mapHref as "/dashboard"}
                  className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-text-primary underline-offset-4 hover:underline"
                  data-testid="future-goal-map"
                >
                  {tMap("pageTitle")} →
                </Link>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-text-secondary">{t("goalNone")}</p>
          )}
        </div>

        {actions.length > 0 ? (
          <ul className="flex flex-col divide-y divide-ink-600" data-testid="future-actions">
            {actions.map((a, i) => {
              const { label, meta } = actionText(a);
              return (
                <li key={`${a.kind}-${i}`} data-testid={`future-action-${a.kind}`}>
                  <Link
                    href={a.href as "/dashboard/journal"}
                    className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm text-text-primary underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="min-w-0">{label}</span>
                      <span className="text-xs text-text-muted">{meta}</span>
                    </span>
                    <span aria-hidden className="shrink-0 text-text-muted">→</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : null}

        {compassOnOverview ? (
          <Link
            href={"/dashboard/profile#learning-compass" as "/dashboard/profile"}
            className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-text-primary underline-offset-4 hover:underline"
            data-testid="future-compass-link"
          >
            {tCompass("title")} →
          </Link>
        ) : (
          <>
            {steps.length > 0 ? (
              <div className="flex flex-col gap-1" data-testid="future-steps">
                <CompassNextSteps steps={steps} />
              </div>
            ) : null}
            <CompassRecommendations recommendations={recommendations} />
          </>
        )}
      </section>
    </Card>
  );
}
