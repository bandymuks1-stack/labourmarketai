"use client";

import { useContext, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/Button";
import { KeptOfferAnswersContext } from "@/components/app/offer-answers-kept";
import {
  confirmShownOfferTermsAction,
  loadOfferProgressAction,
  loadOfferTermsAction,
  proposeOfferTermsAction,
  respondToTeamOfferAction,
  type OfferTermsData,
} from "@/lib/company/team-offer-actions";
import {
  answerableTerms,
  confirmableTerms,
  offerCrewReference,
  offerCrewToken,
  withShownConfirmations,
  type OfferProgress,
  type OfferTermsVersion,
  type TeamOfferRefusal,
  type TeamOfferStatus,
} from "@/lib/market/team-offer-model";
import { isSupportedCountry } from "@/lib/labour-market/country-evidence";
import { countryDisplayName } from "@/lib/location/country-model";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { NumberInput, reportUnreadableNumbers } from "@/components/ui/NumberInput";

/**
 * The NEGOTIATION of one offer (20261011200000): every version of the terms
 * either side proposed, newest first, and — while the offer is open — a form
 * to propose the next version. The side that did NOT write the open version
 * may agree to it (agreed in principle — never a signed contract). Rendered
 * for both parties; the database decides who is a party and which side.
 * Opens lazily (a folded section) so a list of offers costs nothing.
 */
export function TeamOfferTerms({
  offerId,
  offerStatus,
  canAgree,
  readOnly = false,
  workCountry,
  openSignal = 0,
  onProgressChange,
  onShown,
}: {
  offerId: string;
  /** offered: propose + the preliminary yes; accepted (after the client's
   *  preliminary yes): keep proposing, and BOTH sides confirm one version
   *  (20261209230000); anything else: history only. */
  offerStatus: TeamOfferStatus;
  /** This reader may agree to the OTHER side's open version. */
  canAgree: boolean;
  readOnly?: boolean;
  /** The need's work country (ISO-2): what that country requires opens beside
   *  the terms, where its page exists (/labour-market/[country]). Required:
   *  a caller that does not know the country says null. */
  workCountry: string | null;
  /** Raised by the caller to unfold the box and read the versions again. */
  openSignal?: number;
  /** Refresh the project choices for this offer after a terms change. */
  onProgressChange?: () => void;
  /** The OTHER side's open version now on screen (null = none). */
  onShown?: (version: number | null) => void;
}) {
  const offerOpen = offerStatus === "offered";
  const canPropose = offerStatus === "offered" || offerStatus === "accepted";
  const t = useTranslations("teamDemandOffer.terms");
  const tRefusal = useTranslations("teamDemandOffer.refusal");
  const tProgress = useTranslations("teamDemandOffer.progress");
  const locale = useLocale();
  const country = workCountry?.trim().toUpperCase() ?? "";
  const router = useRouter();
  const kept = useContext(KeptOfferAnswersContext);
  const uid = useId();
  const [pending, startTransition] = useTransition();
  const [data, setData] = useState<OfferTermsData | null>(null);
  // The crew the confirmation is for, as this box shows it. Null = not read:
  // then there is nothing to confirm on.
  const [crew, setCrew] = useState<OfferProgress | null>(null);
  const EMPTY = { capacity: "", rateText: "", startDate: "", endDate: "", scopeText: "", conditionsText: "", placeText: "" };
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [open, setOpen] = useState(false);
  // Only the newest read may land: one started before the status changed
  // carries no crew.
  const newestRead = useRef(0);
  const reload = async () => {
    const read = ++newestRead.current;
    const [next, progress] = await Promise.all([
      loadOfferTermsAction({ offerId }),
      !readOnly && offerStatus === "accepted" ? loadOfferProgressAction({ offerId }) : null,
    ]);
    if (read !== newestRead.current) return;
    setCrew(progress?.status === "ok" ? progress.progress : null);
    setData(next);
    if (next.status === "ok") onShown?.(answerableTerms(next.versions)?.version ?? null);
  };
  useEffect(() => {
    if (openSignal === 0) return;
    setOpen(true);
    load();
    // Only the caller's signal unfolds and re-reads; `load` is per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal]);
  // The box stays mounted when the offer is answered: what it read before is
  // read again (now, or when it is next unfolded).
  const readFor = useRef(offerStatus);
  useEffect(() => {
    if (readFor.current === offerStatus) return;
    readFor.current = offerStatus;
    if (open) startTransition(reload);
    else {
      newestRead.current += 1;
      setData(null);
    }
    // Only a changed status re-reads; `reload` and `open` are per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offerStatus]);
  const refusal = (s: TeamOfferRefusal) => tRefusal(s);

  function load() {
    // The other party may have changed the assignment while this stayed
    // mounted. Do not display or act on a previous read during a retry.
    setData(null);
    setCrew(null);
    setMsg(null);
    startTransition(reload);
  }

  const rootRef = useRef<HTMLDetailsElement>(null);
  function propose() {
    if (reportUnreadableNumbers(rootRef.current)) return;
    setMsg(null);
    startTransition(async () => {
      const r = await proposeOfferTermsAction({ offerId, terms: form });
      if (r.status === "ok") {
        setMsg({ ok: true, text: t("proposed", { version: r.version }) });
        setForm(EMPTY);
        onProgressChange?.();
        await reload();
        router.refresh();
      } else {
        setMsg({ ok: false, text: refusal(r.status) });
      }
    });
  }

  function agree() {
    setMsg(null);
    // Where the answered offer leaves the list, this box leaves with it.
    kept?.answering(offerId);
    startTransition(async () => {
      // Agree to the version ON THE SCREEN — a newer one refuses, and the
      // list reloads so the person sees what changed.
      const r = await respondToTeamOfferAction({
        offerId,
        decision: "accept",
        expectedVersion: answerable?.version ?? null,
      });
      if (r.status === "ok") {
        setMsg({ ok: true, text: t("agreed") });
        kept?.say(offerId, true, t("agreed"));
        await reload();
        router.refresh();
      } else {
        setMsg({ ok: false, text: refusal(r.status) });
        kept?.say(offerId, false, refusal(r.status));
        if (r.status === "terms_changed") await reload();
      }
    });
  }

  function confirm() {
    const crewToken = crew && offerCrewToken(crew);
    if (!confirmable || !crewToken || crew?.latestVersion !== confirmable.version) return;
    setMsg(null);
    startTransition(async () => {
      // Confirm the version AND the crew ON THE SCREEN — a newer version or
      // another crew refuses and reloads.
      const r = await confirmShownOfferTermsAction({
        offerId,
        expectedVersion: confirmable.version,
        crewToken,
      });
      if (r.status === "ok") {
        onProgressChange?.();
        setMsg({ ok: true, text: r.outcome === "agreed" ? t("agreedBoth", { version: r.version }) : t("confirmedMine") });
        await reload();
        router.refresh();
      } else if (r.status === "crew_changed") {
        setMsg({ ok: false, text: tRefusal("crew_changed") });
        await reload();
        onProgressChange?.();
      } else {
        setMsg({ ok: false, text: refusal(r.status) });
        if (r.status === "terms_changed") await reload();
      }
    });
  }

  const versions: readonly OfferTermsVersion[] = data?.status === "ok" ? data.versions : [];
  const answerable = answerableTerms(versions);
  // The confirmations as the progress read has them, not as once stored.
  const latest = offerStatus === "accepted" ? confirmableTerms(versions) : null;
  const confirmable = latest && withShownConfirmations(latest, crew);
  // The shared Input/Textarea carry the field look; this only adds the phone floor.
  const input = "min-h-11 max-sm:text-base";

  return (
    <details
      ref={rootRef}
      className="rounded-md border border-ink-600 bg-ink-800/30 p-3"
      data-testid={`team-offer-terms-${offerId}`}
      open={open}
      onToggle={(e) => {
        const now = (e.currentTarget as HTMLDetailsElement).open;
        setOpen(now);
        if (now && !open) load();
        if (!now) {
          newestRead.current += 1;
          setData(null);
          setCrew(null);
        }
      }}
    >
      <summary className="cursor-pointer text-xs font-medium text-text-secondary">{t("heading")}</summary>
      {isSupportedCountry(country) ? (
        // A new tab: a half-written proposal stays on this page.
        <Link href={`/${locale}/labour-market/${country.toLowerCase()}`} target="_blank" rel="noopener noreferrer" prefetch={false}
          className="inline-flex min-h-11 items-center text-xs font-medium text-brand-blue underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-cyan"
          data-testid={`team-offer-terms-country-${offerId}`}>
          {t("countryRequirements", { country: countryDisplayName(country, locale) })}
        </Link>
      ) : null}
      <div className="flex flex-col gap-3 pt-3">
        {data === null ? (
          <p className="text-xs text-text-muted">{t("loading")}</p>
        ) : data.status === "needs_migration" ? (
          <p className="text-xs text-text-muted">{t("notYet")}</p>
        ) : data.status !== "ok" ? (
          <p className="text-xs text-text-muted">{t("unavailable")}</p>
        ) : (
          <>
            {versions.length === 0 ? (
              <p className="text-xs text-text-muted">{t("none")}</p>
            ) : (
              <ol className="flex flex-col gap-2" data-testid={`team-offer-terms-history-${offerId}`}>
                {versions.map((v) => (
                  <li
                    key={v.version}
                    className={`flex flex-col gap-1 rounded-md border p-2 text-xs ${
                      v.status === "proposed" ? "border-brand-blue/50" : "border-ink-600"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-meta text-text-muted">v{v.version}</span>
                      <span className="text-text-secondary">{v.mine ? t("byYou") : t("byOther")}</span>
                      <span className="rounded-full border border-ink-500 bg-ink-800 px-2 py-0.5 font-mono text-meta uppercase tracking-label text-text-muted">
                        {t(`status.${v.status}`)}
                      </span>
                    </div>
                    <dl className="grid gap-1 sm:grid-cols-2">
                      {v.capacity !== null ? <Row k={t("capacity")} v={String(v.capacity)} /> : null}
                      {v.rateText ? <Row k={t("rate")} v={v.rateText} /> : null}
                      {v.startDate || v.endDate ? (
                        <Row k={t("period")} v={`${v.startDate ?? "?"} – ${v.endDate ?? "?"}`} />
                      ) : null}
                      {v.scopeText ? <Row k={t("scope")} v={v.scopeText} wide /> : null}
                      {v.placeText ? <Row k={t("place")} v={v.placeText} wide /> : null}
                      {v.conditionsText ? <Row k={t("conditions")} v={v.conditionsText} wide /> : null}
                    </dl>
                  </li>
                ))}
              </ol>
            )}

            {answerable && canAgree && offerOpen ? (
              <div className="flex flex-col gap-1">
                <p className="text-meta text-text-muted">{t("agreeNote")}</p>
                <div>
                  <Button className="min-h-11" type="button" size="sm" disabled={pending} onClick={agree} data-testid={`team-offer-terms-agree-${offerId}`}>
                    {t("agree", { version: answerable.version })}
                  </Button>
                </div>
              </div>
            ) : null}

            {!readOnly && offerStatus === "accepted" ? (
              <div className="flex flex-col gap-1" data-testid={`team-offer-terms-confirm-${offerId}`}>
                {confirmable === null ? (
                  <p className="text-meta text-text-muted">{t("confirmNeedsTerms")}</p>
                ) : confirmable.supplierConfirmed && confirmable.receiverConfirmed ? (
                  <p className="text-xs text-state-success">{t("agreedBoth", { version: confirmable.version })}</p>
                ) : (
                  <>
                    <p className="text-meta text-text-muted">{t("confirmNote")}</p>
                    <p className="text-xs text-text-secondary">
                      {confirmable.confirmedByMe ? t("confirmedByYou", { version: confirmable.version }) : t("notConfirmedByYou", { version: confirmable.version })}
                      {" · "}
                      {otherConfirmed(confirmable) ? t("otherConfirmed") : t("otherNotConfirmed")}
                    </p>
                    {crew?.offerKind === "organization" ? (
                      <p className="text-xs text-text-primary" data-testid={`team-offer-terms-crew-${offerId}`}>
                        {crew.unitNamed
                          ? tProgress("crew", { name: crew.unitName ?? "-", count: crew.unitMemberCount })
                          : crew.mySide === "supplier"
                            ? tProgress("crewNotNamedSupplier")
                            : tProgress("crewNotNamedReceiver")}
                        {offerCrewReference(crew) ? <bdi className="whitespace-nowrap"> · #{offerCrewReference(crew)}</bdi> : null}
                      </p>
                    ) : null}
                    {!confirmable.confirmedByMe && (!crew?.crewToken || crew.latestVersion !== confirmable.version) ? (
                      <p className="text-xs text-text-muted">{t("unavailable")}</p>
                    ) : !confirmable.confirmedByMe ? (
                      <div>
                        <Button className="min-h-11" type="button" size="sm" disabled={pending} onClick={confirm}
                          data-testid={`team-offer-terms-confirm-submit-${offerId}`}>
                          {t("confirm", { version: confirmable.version })}
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}

            {canPropose && !readOnly ? (
              <fieldset className="flex flex-col gap-2" data-testid={`team-offer-terms-form-${offerId}`}>
                <legend className="text-xs font-medium text-text-secondary">
                  {versions.length === 0 ? t("proposeFirst") : t("proposeNext")}
                </legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-cap`}>
                    {t("capacity")}
                    <NumberInput id={`${uid}-cap`} decimals={0} min={1} max={500} value={form.capacity}
                      onValueChange={(capacity) => setForm((f) => ({ ...f, capacity }))} className={input} />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-rate`}>
                    {t("rate")}
                    <Input id={`${uid}-rate`} type="text" maxLength={200} value={form.rateText}
                      onChange={(e) => setForm((f) => ({ ...f, rateText: e.target.value }))} className={input} />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-start`}>
                    {t("start")}
                    <Input id={`${uid}-start`} type="date" value={form.startDate}
                      onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} className={input} />
                  </label>
                  <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-end`}>
                    {t("end")}
                    <Input id={`${uid}-end`} type="date" value={form.endDate}
                      onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} className={input} />
                  </label>
                </div>
                <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-scope`}>
                  {t("scope")}
                  <Textarea id={`${uid}-scope`} rows={2} maxLength={2000} value={form.scopeText}
                    onChange={(e) => setForm((f) => ({ ...f, scopeText: e.target.value }))} className={input} />
                </label>
                <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-place`}>
                  {t("place")}
                  <Input id={`${uid}-place`} type="text" maxLength={300} value={form.placeText} placeholder={t("placePlaceholder")}
                    onChange={(e) => setForm((f) => ({ ...f, placeText: e.target.value }))} className={input} />
                </label>
                <label className="flex flex-col gap-1 text-meta text-text-muted" htmlFor={`${uid}-cond`}>
                  {t("conditions")}
                  <Textarea id={`${uid}-cond`} rows={2} maxLength={2000} value={form.conditionsText}
                    onChange={(e) => setForm((f) => ({ ...f, conditionsText: e.target.value }))} className={input} />
                </label>
                <div>
                  <Button className="min-h-11" type="button" size="sm" variant="ghost" disabled={pending} onClick={propose}
                    data-testid={`team-offer-terms-propose-${offerId}`}>
                    {t("propose")}
                  </Button>
                </div>
              </fieldset>
            ) : null}
          </>
        )}

        {msg ? (
          <p className={`text-xs ${msg.ok ? "text-state-success" : "text-state-danger"}`} role="status">
            {msg.text}
          </p>
        ) : null}
      </div>
    </details>
  );
}

/** Whether the OTHER party confirmed this version: the reader's side is the
 *  author's when the version is `mine`, the opposite side otherwise. */
function otherConfirmed(v: OfferTermsVersion): boolean {
  const mySide = v.mine ? v.proposedSide : v.proposedSide === "supplier" ? "receiver" : "supplier";
  return mySide === "supplier" ? v.receiverConfirmed : v.supplierConfirmed;
}

function Row({ k, v, wide }: { k: string; v: string; wide?: boolean }) {
  return (
    <div className={`flex flex-col gap-0.5 ${wide ? "sm:col-span-2" : ""}`}>
      <dt className="font-mono text-meta uppercase tracking-label text-text-muted">{k}</dt>
      <dd className="whitespace-pre-line text-text-primary">{v}</dd>
    </div>
  );
}
