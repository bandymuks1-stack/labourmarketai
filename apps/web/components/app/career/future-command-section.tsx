import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import type { FutureAction, FutureCommand } from "@/lib/career/future-command-model";

/**
 * FUTURE COMMAND — the person's forward view (vision §1.15 XVIII, FN-11.3):
 * the goal they set and the next actions that move them. Every action is a
 * link to the existing place where it is done; this block does nothing itself.
 * Server component over the pure `buildFutureCommand` model.
 */
export async function FutureCommandSection({ command }: { readonly command: FutureCommand }) {
  const [t, tSkill, tProf] = await Promise.all([
    getTranslations("careerUniverse"),
    getTranslations("skillNames"),
    getTranslations("professions"),
  ]);
  const skillLabel = (slug: string) =>
    tSkill.has(slug as never) ? tSkill(slug as never) : slug.replace(/[-_]/g, " ");
  const professionLabel = (slug: string) =>
    tProf.has(slug as never) ? tProf(slug as never) : slug.replace(/[-_]/g, " ");

  const actionText = (a: FutureAction): { label: string; meta: string | null } => {
    switch (a.kind) {
      case "step":
        return { label: t(`step_${a.step}`), meta: null };
      case "opportunities":
        return { label: t("actionOpportunities", { count: a.count }), meta: null };
      case "learn":
        return {
          label: t("actionLearn", { skill: skillLabel(a.skillSlug) }),
          meta: a.basis === "demand_missing" ? t("whyDemand") : t("whyDirection"),
        };
      case "evidence":
        return {
          label: t("actionEvidence", { skill: skillLabel(a.skillSlug) }),
          meta: a.basis === "potential" ? t("whyPotential") : t("whyWeak"),
        };
      case "explore":
        return {
          label: t("actionExplore", { profession: professionLabel(a.professionSlug) }),
          meta: t("openDemand", { count: a.openDemand }),
        };
    }
  };

  const { goal, actions } = command;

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
          {goal.kind === "profession" ? (
            <>
              <p className="font-display text-lg font-semibold text-text-primary">
                {professionLabel(goal.profession.professionSlug)}
              </p>
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {goal.profession.registryTotal > 0 ? (
                  <li className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 text-text-primary" data-testid="future-goal-held">
                    {t("registryHeld", { held: goal.profession.held.length, total: goal.profession.registryTotal })}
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
            </>
          ) : (
            <p className="text-sm text-text-secondary">{t("goalNone")}</p>
          )}
        </div>

        <div className="flex flex-col gap-1" data-testid="future-actions">
          <h3 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("actionsTitle")}</h3>
          {actions.length === 0 ? (
            <p className="text-xs text-text-muted">{t("actionsNone")}</p>
          ) : (
            <ol className="flex flex-col divide-y divide-ink-600">
              {actions.map((a, i) => {
                const { label, meta } = actionText(a);
                return (
                  <li key={`${a.kind}-${i}`} data-testid={`future-action-${a.kind}`}>
                    <Link
                      href={a.href as "/dashboard/profile"}
                      className="flex min-h-11 items-center justify-between gap-3 py-1.5 text-sm text-text-primary underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-blue"
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="min-w-0">{label}</span>
                        {meta ? <span className="text-xs text-text-muted">{meta}</span> : null}
                      </span>
                      <span aria-hidden className="shrink-0 text-text-muted">→</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </section>
    </Card>
  );
}
