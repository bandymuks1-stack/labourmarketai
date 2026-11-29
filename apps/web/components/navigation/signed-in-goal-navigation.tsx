import { getTranslations } from "next-intl/server";

import { DashboardGoalRail } from "./dashboard-goal-choices";
import type { PublicIntentId } from "@/lib/navigation/public-intents";
import { GoalNavigation, type OwnGoalFunction } from "@/components/navigation/goal-navigation";
import { signedInGoals } from "@/lib/navigation/signed-in-goals";
import { goalCardGroups } from "@/lib/navigation/goal-card-groups";
import { loadGoalAdmission } from "@/lib/navigation/signed-in-goals-server";

/** Menu summaries use the same admitted, ordered functions as the category. */
export async function loadSignedInGoalGroups() {
  const [admission, t] = await Promise.all([loadGoalAdmission(), getTranslations()]);
  return Object.fromEntries(signedInGoals(admission).flatMap(goal => {
    const overflow = goalCardGroups(goal.functions.map(fn => ({ label: t(fn.labelKey as never) }))).slice(1);
    return overflow.length ? [[goal.id, overflow] as const] : [];
  }));
}

/**
 * THE SIGNED-IN HOMES' GOALS (owner P0 2026-11-23; CAROUSEL_NAVIGATION_SPEC
 * OD-1 (a), step N4): the public home's navigator, the same six goals for
 * every role, each opening the functions this person may use. The admission
 * read goes through the request-cached readers the layout gate already ran;
 * the labels are the keys those functions already carry elsewhere.
 */
export async function SignedInGoalNavigation({
  selectedGoal,
  requestedGroup,
}: { selectedGoal?: PublicIntentId; requestedGroup?: string | string[] } = {}) {
  if (!selectedGoal) return <DashboardGoalRail />;
  const [admission, t] = await Promise.all([loadGoalAdmission(selectedGoal), getTranslations()]);
  const own = new Map<string, readonly OwnGoalFunction[]>(
    signedInGoals(admission).filter((goal) => goal.id === selectedGoal).map((goal) => [
      goal.id,
      goal.functions.map((fn) => ({
        id: fn.id,
        href: fn.href,
        label: t(fn.labelKey as never),
        iconKey: fn.iconKey,
      })),
    ]),
  );
  return <GoalNavigation ownFunctions={own} selectedGoal={selectedGoal} requestedGroup={requestedGroup} />;
}
