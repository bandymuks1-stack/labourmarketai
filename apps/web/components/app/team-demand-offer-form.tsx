"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Explain } from "@/components/app/premium/grammar";
import { MessageSquare } from "lucide-react";

import { Button } from "@/components/ui/Button";
import {
  loadTeamOfferPanelAction,
  offerTeamToDemandAction,
  withdrawTeamOfferAction,
  type TeamOfferPanelData,
} from "@/lib/company/team-offer-actions";
import type { TeamOfferRefusal } from "@/lib/market/team-offer-model";
import { openTeamOfferConversationAction } from "@/lib/company/team-offer-conversation";
import { DisplayedWorkspaceField, useDisplayedWorkspaceId } from "@/components/app/workspace/displayed-workspace-field";
import { TeamOfferTerms } from "@/components/app/team-offer-terms";
import { OfferProgressPanel } from "@/components/app/offer-progress-panel";
import { OfferCandidatesPanel } from "@/components/app/offer-candidates-panel";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Textarea } from "@/components/ui/Textarea";
import { NumberInput, reportUnreadableNumbers } from "@/components/ui/NumberInput";

/**
 * E6 - offer this team / brigade as ONE unit against ONE open demand.
 *
 * What the company that owns the demand will see is stated here, before the
 * button: team-level facts only (size, skills, availability), never a member.
 * Members appear on a project only after the company accepts and assigns the
 * team there - the same disclosure a team assignment has always had.
 *
 * No payment, no extra confirmation step: the manager's own offer IS the
 * authorization the database records. Opens lazily (a folded section).
 */
export function TeamDemandOfferForm({
  teamId,
  memberCount,
  kind = "team",
  defaultOpen = false,
  initialRequestId,
}: {
  teamId: string;
  memberCount: number;
  /** "organization" = a company / agency offers ITSELF (no brigade needed). */
  kind?: "team" | "organization";
  /** Opened and loaded at once — the conversation shows it because it was
   *  asked for ("Noriu pasiūlyti savo komandą"), not folded on a page. */
  defaultOpen?: boolean;
  /** Opened on ONE need (the company home's "Offer our company" door). It is
   *  only a preselection: kept when that need is in the list and not offered
   *  yet, cleared otherwise — the offer itself is still the person's click. */
  initialRequestId?: string;
}) {
  const t = useTranslations("teamDemandOffer");
  const tStart = useTranslations("opportunities.urgency");
  const tSkill = useTranslations("skillNames");
  const tDisclosure = useTranslations("common.disclosure");
  const tKind = useTranslations("structuredDemand");
  const locale = useLocale();
  const router = useRouter();
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [data, setData] = useState<TeamOfferPanelData | null>(null);
  const [requestId, setRequestId] = useState(initialRequestId ?? "");
  const [note, setNote] = useState("");
  const [terms, setTerms] = useState({ capacity: "", rateText: "", startDate: "", scopeText: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // THE ORGANIZATION THIS FORM ACTS FOR (PR #4077). An organization offering
  // itself was rendered for `teamId` — the page's own read — so that id is
  // the workspace the offer is checked against; a brigade's form carries the
  // workspace the shell displays. The action refuses a stale screen (a switch
  // made in another tab) before anything is sent.
  const shellWorkspaceId = useDisplayedWorkspaceId();
  const expectedWorkspaceId = kind === "organization" ? teamId : shellWorkspaceId;

  function load() {
    if (data) return;
    startTransition(async () => {
      setData(await loadTeamOfferPanelAction({ teamId, kind }));
    });
  }

  // A preselected need the list does not offer (gone, or already offered) is
  // never kept: the select would show the placeholder while the id stayed.
  useEffect(() => {
    if (!initialRequestId || data === null) return;
    const ok = data.status === "ok" && data.demands.some((d) => d.requestId === initialRequestId && d.openOfferId === null);
    if (!ok) setRequestId((v) => (v === initialRequestId ? "" : v));
  }, [data, initialRequestId]);

  useEffect(() => {
    if (defaultOpen) load();
    // Once, on mount: `load` reads nothing that changes before it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A stored start code reads as its label; anything else is the client's
  // own words and is shown as written. Skill and tool slugs read as labels.
  const startLabel = (v: string) => (tStart.has(v) ? tStart(v) : v);
  const skillLabel = (slug: string) => (tSkill.has(slug) ? tSkill(slug) : slug);

  function refusalText(status: TeamOfferRefusal): string {
    return t(`refusal.${status}`);
  }

  const rootRef = useRef<HTMLDetailsElement>(null);
  function submit() {
    if (!requestId || reportUnreadableNumbers(rootRef.current)) return;
    setMsg(null);
    startTransition(async () => {
      const r = await offerTeamToDemandAction({ teamId, requestId, note, terms, kind, expectedWorkspaceId });
      if (r.status === "ok") {
        setMsg({ ok: true, text: t(`outcome.${r.outcome}`) });
        setRequestId("");
        setNote("");
        setTerms({ capacity: "", rateText: "", startDate: "", scopeText: "" });
        setData(await loadTeamOfferPanelAction({ teamId, kind }));
        router.refresh();
      } else {
        setMsg({ ok: false, text: refusalText(r.status) });
      }
    });
  }

  function withdraw(offerId: string) {
    setMsg(null);
    startTransition(async () => {
      const r = await withdrawTeamOfferAction({ offerId });
      if (r.status === "ok") {
        setMsg({ ok: true, text: t(`outcome.${r.outcome}`) });
        setData(await loadTeamOfferPanelAction({ teamId, kind }));
        router.refresh();
      } else {
        setMsg({ ok: false, text: refusalText(r.status) });
      }
    });
  }

  const org = kind === "organization";

  return (
    <details
      ref={rootRef}
      open={defaultOpen || undefined}
      className="rounded-md border border-ink-600 bg-ink-800/30 p-3"
      data-testid={`team-demand-offer-section-${teamId}`}
      onToggle={(e) => {
        if ((e.currentTarget as HTMLDetailsElement).open) load();
      }}
    >
      <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-text-secondary">
        {org ? t("orgHeading") : t("heading")}
      </summary>
      <div className="flex flex-col gap-3 pt-3">
        {/* One row, the detail one tap away (coordinator decision 2026-11-22, item 5). */}
        <Explain summary={tDisclosure("details")} testId="team-demand-offer-explain">
          <p>{org ? t("orgPrivacy") : t("privacy")}</p>
        </Explain>

        {!org && memberCount < 2 ? (
          <p className="text-xs text-text-muted" data-testid={`team-offer-too-small-${teamId}`}>
            {t("tooSmall")}
          </p>
        ) : data === null ? (
          <p className="text-xs text-text-muted">{t("loading")}</p>
        ) : data.status === "needs_migration" ? (
          <p className="text-xs text-text-muted" data-testid={org ? `team-offer-org-not-yet-${teamId}` : undefined}>
            {org ? t("orgNotYet") : t("refusal.needs_migration")}
          </p>
        ) : data.status !== "ok" ? (
          <p className="text-xs text-text-muted">{t("unavailable")}</p>
        ) : (
          <>
            {data.demands.length === 0 ? (
              <p className="text-xs text-text-muted" data-testid={`team-offer-no-demand-${teamId}`}>
                {t("noDemand")}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                <label className="text-xs text-text-secondary" htmlFor={`${uid}-demand`}>
                  {t("demandLabel")}
                </label>
                <Select
                  id={`${uid}-demand`}
                  value={requestId}
                  onChange={(e) => setRequestId(e.target.value)}
                  className="min-h-11 sm:min-h-9 max-sm:text-base"
                  data-testid={`team-offer-demand-${teamId}`}
                >
                  <option value="">{t("demandPlaceholder")}</option>
                  {data.demands.map((d) => (
                    <option key={d.requestId} value={d.requestId} disabled={d.openOfferId !== null}>
                      {[
                        d.roleText ?? "-",
                        d.country ?? "-",
                        d.startPeriod ? startLabel(d.startPeriod) : null,
                        d.opportunityType ? tKind(`opportunityType.${d.opportunityType}`) : null,
                      ]
                        .filter(Boolean)
                        .join(" / ")}
                      {d.teamSize ? ` (${d.teamSize})` : ""}
                      {d.openOfferId ? ` - ${t("alreadyOffered")}` : ""}
                    </option>
                  ))}
                </Select>
                {(() => {
                  // WHAT the chosen need asks for — never whose it is.
                  const d = data.demands.find((x) => x.requestId === requestId);
                  if (!d) return null;
                  const rows: Array<[string, string]> = [];
                  // The need's kind (v3): closed vocabularies, so a subcontract
                  // need is told apart from a hiring need.
                  if (d.opportunityType) rows.push([tKind("opportunityTypeLabel"), tKind(`opportunityType.${d.opportunityType}`)]);
                  if (d.targetSupply) rows.push([tKind("targetSupplyLabel"), tKind(`targetSupply.${d.targetSupply}`)]);
                  if (d.engagementForm) rows.push([tKind("engagementFormLabel"), tKind(`engagementForm.${d.engagementForm}`)]);
                  if (d.teamSize) rows.push([t("need.people"), String(d.teamSize)]);
                  if (d.startPeriod) rows.push([t("need.start"), startLabel(d.startPeriod)]);
                  if (d.duration) rows.push([t("need.duration"), d.duration]);
                  if (d.languageRequirement) rows.push([t("need.language"), d.languageRequirement]);
                  if (d.needSkillSlugs.length) rows.push([t("need.skills"), d.needSkillSlugs.map(skillLabel).join(", ")]);
                  if (d.requiredTools.length) rows.push([t("need.tools"), d.requiredTools.map(skillLabel).join(", ")]);
                  return rows.length ? (
                    <dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[auto_1fr]" data-testid={`team-offer-need-facts-${teamId}`}>
                      {rows.map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="text-text-muted">{k}</dt>
                          <dd className="text-text-primary">{v}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null;
                })()}
                <label className="text-xs text-text-secondary" htmlFor={`${uid}-note`}>
                  {t("noteLabel")}
                </label>
                <Textarea
                  id={`${uid}-note`}
                  value={note}
                  maxLength={500}
                  rows={2}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("notePlaceholder")}
                  className="max-sm:text-base"
                  data-testid={`team-offer-note-${teamId}`}
                />
                <fieldset className="grid gap-2 sm:grid-cols-2">
                  <legend className="text-xs text-text-secondary">{t("termsLegend")}</legend>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-cap`}>
                    {t("terms.capacity")}
                    <NumberInput id={`${uid}-cap`} decimals={0} min={1} max={500} value={terms.capacity}
                      onValueChange={(capacity) => setTerms((v) => ({ ...v, capacity }))}
                      className="min-h-11 sm:min-h-9 max-sm:text-base" />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-rate`}>
                    {t("terms.rate")}
                    <Input id={`${uid}-rate`} type="text" maxLength={200} value={terms.rateText}
                      onChange={(e) => setTerms((v) => ({ ...v, rateText: e.target.value }))}
                      className="min-h-11 sm:min-h-9 max-sm:text-base" />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-start`}>
                    {t("terms.start")}
                    <Input id={`${uid}-start`} type="date" value={terms.startDate}
                      onChange={(e) => setTerms((v) => ({ ...v, startDate: e.target.value }))}
                      className="min-h-11 sm:min-h-9 max-sm:text-base" />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted sm:col-span-2" htmlFor={`${uid}-scope`}>
                    {t("terms.scope")}
                    <Textarea id={`${uid}-scope`} rows={2} maxLength={2000} value={terms.scopeText}
                      onChange={(e) => setTerms((v) => ({ ...v, scopeText: e.target.value }))}
                      className="max-sm:text-base" />
                  </label>
                </fieldset>
                <div>
                  <Button
                    className="min-h-11"
                    type="button"
                    size="sm"
                    disabled={pending || !requestId}
                    onClick={submit}
                    data-testid={`team-offer-submit-${teamId}`}
                  >
                    {pending ? t("submitting") : org ? t("orgSubmit") : t("submit")}
                  </Button>
                </div>
                {/* What the need's owner will see of this offer (owner request 2026-12-03). */}
                <p className="text-meta text-text-secondary" data-testid={`team-offer-profile-disclosure-${teamId}`}>
                  {t("profileDisclosure")}
                </p>
              </div>
            )}

            <div className="flex flex-col gap-1">
              <span className="font-mono text-meta uppercase tracking-label text-text-muted">{t("sent.heading")}</span>
              {data.sent.length === 0 ? (
                <p className="text-xs text-text-muted">{t("sent.none")}</p>
              ) : (
                <ul className="flex flex-col gap-1.5" data-testid={`team-offer-sent-${teamId}`}>
                  {data.sent.map((o) => (
                    <li key={o.offerId} className="flex flex-col gap-2 text-xs text-text-primary">
                      <div className="flex flex-wrap items-center gap-2">
                      {/* The client is named only once it answered yes (the database decides). */}
                      <span>{[o.roleText ?? "-", o.country ?? "-", o.companyName].filter(Boolean).join(" / ")}</span>
                      <span className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
                        {t(`status.${o.status}`)}
                      </span>
                      {o.status === "offered" || o.status === "accepted" || o.status === "assigned" ? (
                        // The negotiation thread with the need's owner — the action
                        // re-proves this caller manages the offering team.
                        <form action={openTeamOfferConversationAction}>
                          <DisplayedWorkspaceField />
                          <input type="hidden" name="offerId" value={o.offerId} />
                          <input type="hidden" name="locale" value={locale} />
                          <Button
                            type="submit"
                            data-testid={`team-offer-sent-message-${o.offerId}`}
                            variant="secondary" size="sm" className="min-h-11 gap-1"
                          >
                            <MessageSquare className="h-3.5 w-3.5" aria-hidden /> {t("sent.message")}
                          </Button>
                        </form>
                      ) : null}
                      {o.status === "offered" || o.status === "accepted" ? (
                        <Button className="min-h-11" type="button" size="sm" variant="ghost" disabled={pending} onClick={() => withdraw(o.offerId)}>
                          {t("sent.withdraw")}
                        </Button>
                      ) : null}
                      </div>
                      {o.status === "offered" || o.status === "accepted" || o.status === "assigned" ? (
                        <TeamOfferTerms offerId={o.offerId} offerStatus={o.status} workCountry={o.country} canAgree />
                      ) : null}
                      {org && (o.status === "offered" || o.status === "accepted" || o.status === "assigned") ? (
                        // A company offer: name the crew that will do the work,
                        // and see where the agreement and the start stand.
                        <OfferProgressPanel offerId={o.offerId} side="supplier" />
                      ) : null}
                      {org && (o.status === "offered" || o.status === "accepted") ? (
                        // An agency names specific workers on its company offer.
                        <OfferCandidatesPanel offerId={o.offerId} side="supplier" />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {msg ? (
          <p
            className={`text-xs ${msg.ok ? "text-state-success" : "text-state-danger"}`}
            role="status"
            data-testid={`team-offer-msg-${teamId}`}
          >
            {msg.text}
          </p>
        ) : null}
      </div>
    </details>
  );
}
