import { getTranslations } from "next-intl/server";

import { Card } from "@/components/ui/Card";
import { Link } from "@/lib/i18n/navigation";
import { requirementNameResolvers } from "@/lib/education/recognition-requirements";
import { requirementLabel } from "@/lib/education/recognition-requirements-model";
import { getOwnRecognitionRows } from "@/lib/qualification/capability-evidence";
import {
  deriveRecognitionsView,
  type RecognitionItemState,
} from "@/lib/qualification/recognitions-view";

const STATE_KEY: Record<RecognitionItemState, string> = {
  current: "stateCurrent",
  lapsed: "stateLapsed",
  not_recognised: "stateNotRecognised",
  revoked: "stateRevoked",
  not_yet_valid: "stateNotYetValid",
};

const KIND_KEY = {
  document_type: "kindDocument",
  skill: "kindSkill",
  profession: "kindProfession",
} as const;

/**
 * SKL-9 — the person's OWN recognitions, read-only. A recognition is an
 * independent assessor's decision; it is distinct from declared, evidenced and
 * qualified (SEP-6) and is never labelled "verified" here. Empty and
 * unavailable are different sentences (SEP-7): `getOwnRecognitionRows` answers
 * `[]` while the register is absent and `null` when the read failed.
 */
export async function OwnRecognitionsBlock({ profileId }: { readonly profileId: string }) {
  const t = await getTranslations("qualificationRecognitions");
  const rows = await getOwnRecognitionRows(profileId).catch(() => null);
  const view = deriveRecognitionsView(rows, new Date().toISOString().slice(0, 10));
  // The requirement by its name in the person's language (the same name files
  // the Living CV uses); a key with no name is still shown as recorded.
  const names = await requirementNameResolvers();
  const current = view.kind === "rows" ? view.items.filter((i) => i.state === "current") : [];
  // Next steps exist only for what is current: the CV shows current skill and
  // profession recognitions (RecognisedByBlock), and a current profession
  // recognition opens the public work board for that profession.
  const onCv = current.some((i) => i.requirementKind === "skill" || i.requirementKind === "profession");
  const profession = current.find((i) => i.requirementKind === "profession");

  return (
    <Card compact>
      <section className="flex flex-col gap-3" data-testid="own-recognitions" aria-labelledby="own-recognitions-title">
        <header className="flex flex-col gap-1">
          <h2 id="own-recognitions-title" className="font-display text-base font-semibold text-text-primary">
            {t("title")}
          </h2>
          <p className="text-xs leading-relaxed text-text-secondary">{t("subtitle")}</p>
        </header>
        {view.kind === "unavailable" ? (
          <p className="text-xs leading-relaxed text-text-muted" data-testid="own-recognitions-unavailable">
            {t("unavailable")}
          </p>
        ) : view.kind === "empty" ? (
          <p className="text-xs leading-relaxed text-text-muted" data-testid="own-recognitions-empty">
            {t("empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2" data-testid="own-recognitions-list">
            {view.items.map((i) => (
              <li key={i.id} className="flex flex-col gap-0.5 rounded-md border border-ink-600 p-2 text-xs">
                <span className="text-text-primary">
                  {t(KIND_KEY[i.requirementKind])}: {requirementLabel(i.requirementKind, i.requirementKey, names)}
                </span>
                <span className="text-text-secondary">
                  {t(STATE_KEY[i.state])}
                  {i.validFrom ? ` · ${t("validFrom", { date: i.validFrom })}` : ""}
                  {i.validUntil ? ` · ${t("validUntil", { date: i.validUntil })}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        {onCv || profession ? (
          <div className="flex flex-wrap gap-x-4" data-testid="own-recognitions-next">
            {onCv ? (
              <Link
                href="/cv?tab=reviews#cv-recognitions"
                className="inline-flex min-h-11 items-center text-xs text-brand-blue hover:underline"
                data-testid="own-recognitions-cv-link"
              >
                {t("seeOnCv")}
              </Link>
            ) : null}
            {profession ? (
              <Link
                href={`/jobs?profession=${encodeURIComponent(profession.requirementKey)}`}
                className="inline-flex min-h-11 items-center text-xs text-brand-blue hover:underline"
                data-testid="own-recognitions-jobs-link"
              >
                {t("seeWork", { profession: requirementLabel("profession", profession.requirementKey, names) })}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </Card>
  );
}
