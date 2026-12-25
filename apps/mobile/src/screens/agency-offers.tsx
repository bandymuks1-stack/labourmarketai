import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { useAuth } from "../auth-context";
import type {
  ClientAgencyOffer,
  ClientOffersData,
  ClientTeamOffer,
  OfferTermsData,
  OfferTermsVersion,
  RespondPrepareData,
} from "../capability-shapes";
import { capability, type DomainFailure } from "../domain";
import { useLocale } from "../i18n/locale-context";
import type { MessageKey } from "../i18n/messages";
import { Body, Button, Divider, NotAvailable } from "../ui/primitives";
import { theme } from "../ui/theme";
import { useCapability } from "../use-capability";
import { useReloadOnReturn } from "../use-reload-on-return";
import { CapabilityFailureNotice } from "./capability-failure";
import { CapabilityGate } from "./capability-gate";

/**
 * AGENCY OFFERS — the employer's answer to the candidates agencies offered and
 * the brigades / companies that offered themselves for its open needs. The web
 * chat's own capabilities, nothing new on the server:
 *
 *   client.agency_offers.get              → the same rows the scouting page renders
 *   company.respond-offer.prepare         → token for accept / decline (agency candidate)
 *   company.respond-team-offer.prepare    → token for agree / decline (brigade or company)
 *   organization_offer.terms.get          → the terms an agreement is about, shown
 *                                            BEFORE the confirm; their version goes
 *                                            into the prepare, or no token is given
 *   … .confirm (the prepare's own input + token) → the canonical write
 *
 * No worker name reaches the phone: the read never returns one.
 */
const NO_ARGS = {} as const;

type Decision = "accepted" | "declined";
type Answer =
  | { readonly kind: "agency"; readonly offer: ClientAgencyOffer; readonly decision: Decision }
  | { readonly kind: "team"; readonly offer: ClientTeamOffer; readonly decision: Decision };

type Flow =
  | { readonly kind: "listing" }
  | { readonly kind: "preparing"; readonly answer: Answer }
  | { readonly kind: "prepare_failed"; readonly answer: Answer; readonly failure: DomainFailure }
  | {
      readonly kind: "ready";
      readonly answer: Answer;
      readonly prepared: RespondPrepareData;
      readonly terms: OfferTermsVersion | null;
      /** The terms moved while the person was answering: these are the new ones. */
      readonly changed: boolean;
    }
  | {
      readonly kind: "sending";
      readonly answer: Answer;
      readonly prepared: RespondPrepareData;
      readonly terms: OfferTermsVersion | null;
    }
  | {
      readonly kind: "send_failed";
      readonly answer: Answer;
      readonly prepared: RespondPrepareData;
      readonly terms: OfferTermsVersion | null;
      readonly failure: DomainFailure;
    }
  | { readonly kind: "done"; readonly answer: Answer };

const capabilityOf = (answer: Answer) =>
  answer.kind === "agency" ? "company.respond-offer" : "company.respond-team-offer";

function doneText(answer: Answer): MessageKey {
  if (answer.kind === "agency") {
    return answer.decision === "accepted" ? "agencyOffers.accepted" : "agencyOffers.declined";
  }
  return answer.decision === "accepted" ? "agencyOffers.teamAgreed" : "agencyOffers.teamDeclined";
}

function previewTitle(answer: Answer): MessageKey {
  if (answer.decision === "declined") return "agencyOffers.decline";
  return answer.kind === "agency" ? "agencyOffers.accept" : "agencyOffers.agree";
}

export function AgencyOffersScreen() {
  const { t, locale } = useLocale();
  const { accessToken } = useAuth();
  const offers = useCapability<ClientOffersData>("client.agency_offers.get", NO_ARGS);
  const [flow, setFlow] = useState<Flow>({ kind: "listing" });

  const reload = offers.reload;
  useReloadOnReturn(reload, () => flow.kind === "listing");

  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const refusalText = useCallback(
    (code: string) => code === "awaiting_other_side" ? t("agencyOffers.termsAwaitOther") : (/stale|already|expired|not_found|not_open|closed/.test(code) ? t("agencyOffers.failed") : null),
    [t],
  );

  const prepare = useCallback(
    async (answer: Answer, changed = false) => {
      setFlow({ kind: "preparing", answer });
      // Agreeing is agreeing to terms the person can SEE: read them first and
      // name their version, so the confirm below them is for exactly those.
      let terms: OfferTermsVersion | null = null;
      if (answer.kind === "team" && answer.decision === "accepted") {
        const read = await capability<OfferTermsData>({
          name: "organization_offer.terms.get",
          args: { offerId: answer.offer.offerId },
          accessToken,
          locale,
        });
        if (!live.current) return;
        if (!read.ok) {
          setFlow({ kind: "prepare_failed", answer, failure: read.failure });
          return;
        }
        const { versions, answerableVersion } = read.data;
        terms = versions.find((v) => v.version === answerableVersion) ?? null;
      }
      const result = await capability<RespondPrepareData>({
        name: `${capabilityOf(answer)}.prepare`,
        args: {
          offerId: answer.offer.offerId,
          decision: answer.decision,
          ...(terms !== null ? { expectedVersion: terms.version } : {}),
        },
        accessToken,
        locale,
      });
      if (!live.current) return;
      setFlow(
        result.ok
          ? { kind: "ready", answer, prepared: result.data, terms, changed }
          : { kind: "prepare_failed", answer, failure: result.failure },
      );
    },
    [accessToken, locale],
  );

  const confirm = useCallback(
    async (answer: Answer, prepared: RespondPrepareData, terms: OfferTermsVersion | null) => {
      setFlow({ kind: "sending", answer, prepared, terms });
      const result = await capability<unknown>({
        name: `${capabilityOf(answer)}.confirm`,
        // The PREPARE's own input — the token is bound to it.
        args: { input: prepared.input, confirmationToken: prepared.confirmationToken },
        accessToken,
        locale,
      });
      if (!live.current) return;
      // Newer terms: nothing was agreed. Show them and ask again.
      if (!result.ok && result.failure.kind === "capability_refused" && result.failure.code === "terms_changed") {
        await prepare(answer, true);
        return;
      }
      setFlow(
        result.ok
          ? { kind: "done", answer }
          : { kind: "send_failed", answer, prepared, terms, failure: result.failure },
      );
    },
    [accessToken, locale, prepare],
  );

  const backToList = useCallback(() => {
    setFlow({ kind: "listing" });
    reload();
  }, [reload]);

  const describe = (answer: Answer) =>
    answer.kind === "agency" ? <AgencyOfferSummary offer={answer.offer} /> : <TeamOfferSummary offer={answer.offer} />;

  if (flow.kind === "done") {
    return (
      <View style={styles.stack} testID="agency-offers-done">
        {describe(flow.answer)}
        <Body>{t(doneText(flow.answer))}</Body>
        <Button testID="agency-offers-back" label={t("offers.backToList")} onPress={backToList} />
      </View>
    );
  }

  if (flow.kind !== "listing") {
    const preparing = flow.kind === "preparing" || flow.kind === "prepare_failed";
    const busy = flow.kind === "preparing" || flow.kind === "sending";
    return (
      <View style={styles.stack} testID="agency-offers-preview">
        <NotAvailable title={t(previewTitle(flow.answer))} body={t("offers.previewBody")}>
          {describe(flow.answer)}
        </NotAvailable>
        {flow.kind === "ready" && flow.changed ? <Body>{t("agencyOffers.termsChanged")}</Body> : null}
        {"terms" in flow && flow.terms !== null ? <OfferTerms terms={flow.terms} /> : null}
        {flow.kind === "prepare_failed" || flow.kind === "send_failed" ? (
          <CapabilityFailureNotice
            failure={flow.failure}
            title={flow.kind === "prepare_failed" ? "offers.prepareFailedTitle" : "offers.confirmFailedTitle"}
            refusalText={refusalText}
            retry={
              flow.kind === "prepare_failed"
                ? () => void prepare(flow.answer)
                : () => void confirm(flow.answer, flow.prepared, flow.terms)
            }
            testID="agency-offers-failure"
          />
        ) : null}
        {!preparing ? (
          <Button
            testID="agency-offers-confirm"
            label={t("offers.confirm")}
            busy={busy}
            onPress={() => {
              if (flow.kind === "ready" || flow.kind === "send_failed") void confirm(flow.answer, flow.prepared, flow.terms);
            }}
          />
        ) : null}
        <Button
          variant="quiet"
          testID="agency-offers-cancel"
          label={t("offers.cancel")}
          disabled={flow.kind === "sending"}
          onPress={() => setFlow({ kind: "listing" })}
        />
      </View>
    );
  }

  return (
    <CapabilityGate state={offers.state} reload={offers.reload} refusalText={refusalText}>
      {(data) => {
        // A read that did not answer is not "nobody offered" (decision 0022):
        // say which part could not be read, the web chat's own lines.
        const unread = [
          ...(data.offersUnreadable === true ? (["agencyOffers.candidatesUnavailable"] as const) : []),
          ...(data.teamOffersUnreadable === true ? (["agencyOffers.teamsUnavailable"] as const) : []),
        ];
        const unreadNotes = unread.map((key) => (
          <View key={key} testID={`agency-offers-unread-${key === "agencyOffers.teamsUnavailable" ? "teams" : "candidates"}`}>
            <Body muted>{t(key)}</Body>
          </View>
        ));
        if (data.offers.length === 0 && data.teamOffers.length === 0 && unread.length > 0) {
          return <View style={styles.stack} testID="agency-offers-unavailable">{unreadNotes}</View>;
        }
        if (data.offers.length === 0 && data.teamOffers.length === 0) {
          return (
            <View testID="agency-offers-none">
              <Body muted>{t("agencyOffers.none")}</Body>
            </View>
          );
        }
        return (
          <View style={styles.stack} testID="agency-offers-list">
            {data.offers.length > 0 ? <Body>{t("agencyOffers.candidatesIntro")}</Body> : null}
            {data.offers.map((offer) => (
              <View key={offer.offerId} style={styles.row} testID={`agency-offer-${offer.offerId}`}>
                <AgencyOfferSummary offer={offer} />
                <Button
                  testID={`agency-offer-accept-${offer.offerId}`}
                  label={t("agencyOffers.accept")}
                  onPress={() => void prepare({ kind: "agency", offer, decision: "accepted" })}
                />
                <Button
                  variant="quiet"
                  testID={`agency-offer-decline-${offer.offerId}`}
                  label={t("agencyOffers.decline")}
                  onPress={() => void prepare({ kind: "agency", offer, decision: "declined" })}
                />
                <Divider />
              </View>
            ))}
            {data.teamOffers.length > 0 ? <Body>{t("agencyOffers.teamsIntro")}</Body> : null}
            {data.teamOffers.map((offer) => (
              <View key={offer.offerId} style={styles.row} testID={`team-offer-${offer.offerId}`}>
                <TeamOfferSummary offer={offer} />
                {offer.status === "offered" ? (
                  <>
                    <Button
                      testID={`team-offer-agree-${offer.offerId}`}
                      label={t("agencyOffers.agree")}
                      onPress={() => void prepare({ kind: "team", offer, decision: "accepted" })}
                    />
                    <Button
                      variant="quiet"
                      testID={`team-offer-decline-${offer.offerId}`}
                      label={t("agencyOffers.decline")}
                      onPress={() => void prepare({ kind: "team", offer, decision: "declined" })}
                    />
                  </>
                ) : (
                  <Body muted>{t("agencyOffers.teamStatusAgreed")}</Body>
                )}
                <Divider />
              </View>
            ))}
            {unreadNotes}
          </View>
        );
      }}
    </CapabilityGate>
  );
}

function AgencyOfferSummary({ offer }: { offer: ClientAgencyOffer }) {
  return (
    <View style={styles.row}>
      <Body>{offer.demandTitle}</Body>
      <Body muted>{offer.agencyName}</Body>
      {offer.note !== null ? <Body muted>{offer.note}</Body> : null}
    </View>
  );
}

/** The other side's open terms, as written: what "agree" is agreeing to. */
function OfferTerms({ terms }: { terms: OfferTermsVersion }) {
  const { t } = useLocale();
  const period = terms.startDate !== null || terms.endDate !== null ? `${terms.startDate ?? "?"} – ${terms.endDate ?? "?"}` : null;
  const rows: readonly (readonly [MessageKey, string | number | null])[] = [
    ["agencyOffers.termsCapacity", terms.capacity],
    ["agencyOffers.termsRate", terms.rateText],
    ["agencyOffers.termsPeriod", period],
    ["agencyOffers.termsPlace", terms.placeText],
    ["agencyOffers.termsScope", terms.scopeText],
    ["agencyOffers.termsConditions", terms.conditionsText],
  ];
  return (
    <View style={styles.row} testID="agency-offers-terms">
      <Body>
        {t("agencyOffers.termsByOther")} · v{terms.version}
      </Body>
      {rows.map(([key, value]) =>
        value !== null && value !== "" ? (
          <Body key={key}>
            {t(key)}: {value}
          </Body>
        ) : null,
      )}
      <Body muted>{t("agencyOffers.termsAgreeNote")}</Body>
    </View>
  );
}

function TeamOfferSummary({ offer }: { offer: ClientTeamOffer }) {
  return (
    <View style={styles.row}>
      <Body>{offer.demandTitle}</Body>
      <Body muted>
        {offer.teamName} · {offer.memberCount}
      </Body>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: theme.space.md },
  row: { gap: theme.space.xs },
});
