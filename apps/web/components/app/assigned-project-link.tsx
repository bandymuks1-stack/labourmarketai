"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { loadAssignedProjectAction } from "@/lib/company/team-offer-actions";

/**
 * The way from an offer whose work has started to the project it runs on
 * (the client's own project; read under the reader's own rights, so nothing
 * is shown to anyone who cannot open it).
 */
export function AssignedProjectLink({ assignmentId }: { assignmentId: string }) {
  const t = useTranslations("teamDemandOffer.progress");
  const locale = useLocale();
  const [projectId, setProjectId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void loadAssignedProjectAction({ assignmentId })
      .then((id) => live && setProjectId(id))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [assignmentId]);
  if (!projectId) return null;
  return (
    <Link
      href={`/${locale}/dashboard/projects/${projectId}`}
      className="inline-flex min-h-11 items-center self-start text-xs font-semibold text-brand-blue underline-offset-2 hover:underline sm:min-h-9"
      data-testid={`assigned-project-link-${assignmentId}`}
    >
      {t("openProject")}
    </Link>
  );
}
