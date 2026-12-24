"use client";

import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/Button";
import {
  loadMyAgencyProposalChoicesAction,
  setMyAgencyProposalChoiceAction,
  type MyAgencyProposalChoicesData,
} from "@/lib/company/team-offer-actions";

/**
 * WHICH AGENCY MAY PROPOSE ME (OI-198, 20261210110000). The person decides in
 * advance, per agency, that it may not propose them to companies, and may
 * allow it again at any time. The database enforces it on every proposing
 * path. Proposals and bookings already made stay as they are. Renders nothing
 * for a person with no agency.
 */
export function MyAgencyProposalChoices() {
  const t = useTranslations("teamDemandOffer.agencyChoice");
  const tRefusal = useTranslations("teamDemandOffer.refusal");
  const [pending, startTransition] = useTransition();
  const [data, setData] = useState<MyAgencyProposalChoicesData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const reload = async () => setData(await loadMyAgencyProposalChoicesAction());
  useEffect(() => {
    startTransition(reload);
  }, []);

  if (data === null || data.status !== "ok" || data.rows.length === 0) return null;

  function choose(agencyCompanyId: string, forbidden: boolean) {
    setMsg(null);
    startTransition(async () => {
      const r = await setMyAgencyProposalChoiceAction({ agencyCompanyId, forbidden });
      if (r.status === "ok") {
        setMsg({ ok: true, text: forbidden ? t("savedForbidden") : t("savedAllowed") });
        await reload();
      } else {
        setMsg({ ok: false, text: tRefusal.has(r.status) ? tRefusal(r.status) : tRefusal("error") });
      }
    });
  }

  return (
    <section className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/40 p-4 text-sm" data-testid="my-agency-proposal-choices">
      <h2 className="font-mono text-meta uppercase tracking-label text-text-muted">{t("heading")}</h2>
      <p className="text-xs text-text-muted">{t("intro")}</p>
      <ul className="flex flex-col gap-2">
        {data.rows.map((a) => (
          <li
            key={a.agencyCompanyId}
            className="flex flex-wrap items-center gap-2 rounded-md border border-ink-600 p-2"
            data-testid={`my-agency-proposal-choice-${a.agencyCompanyId}`}
          >
            <span className="font-semibold text-text-primary">{a.agencyName}</span>
            <span className="text-text-secondary">{a.forbidden ? t("forbidden") : t("allowed")}</span>
            <Button
              className="min-h-11"
              type="button"
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => choose(a.agencyCompanyId, !a.forbidden)}
              data-testid={`my-agency-proposal-choice-toggle-${a.agencyCompanyId}`}
            >
              {a.forbidden ? t("allow") : t("forbid")}
            </Button>
          </li>
        ))}
      </ul>
      {msg ? <p className={msg.ok ? "text-state-success" : "text-state-danger"} role="status">{msg.text}</p> : null}
    </section>
  );
}
