"use client";

import { useEffect, useId, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { FoldedRows, FOLDED_ROWS_VISIBLE } from "@/components/app/folded-rows";
import {
  Plus,
  MessageSquare,
  ArrowRight,
} from "lucide-react";

import { CARD_LINK_CLASS } from "@/components/ui/card-link";
import { StatusChip } from "@/components/app/status-chip";
import {
  MarketEntryActions,
  MarketEntryChip,
  MarketEntryVisibility,
} from "@/components/app/market-entry-lifecycle";
import { listingAdapter } from "@/lib/market-lifecycle/adapters";
import { allowedActions, type EntryAction } from "@/lib/market-lifecycle/contract";
import { Link } from "@/lib/i18n/navigation";
import { CountrySelect } from "@/components/app/country-select";
import { getCountryMeta } from "@/lib/location/country-model";
import {
  createMarketplaceListingAction,
  updateMarketplaceListingAction,
  setMarketplaceListingStatusAction,
  applyMarketplaceListingAction,
  deleteMarketplaceListingAction,
  enquireAboutListingAction,
} from "@/lib/marketplace/listings";
import {
  ACTOR_KINDS,
  LISTING_CATEGORIES,
  LISTING_KINDS,
  type ListingKind,
  type ListingStatus,
  type MarketplaceDiscoveryRow,
  type MarketplaceListingRow,
} from "@/lib/marketplace/listings-model";
import {
  LISTING_DOMAINS,
  SUBJECTS_BY_DOMAIN,
  allowedKindsForDomain,
  domainOfSubject,
  isExpired,
  type ListingDomain,
} from "@/lib/marketplace/market-model";
import { assessPublish } from "@/lib/marketplace/publish-policy";
import { ListingPurchaseForm } from "@/components/app/listing-purchase-form";
import { isPropertySubject } from "@/lib/marketplace/listing-purchase-model";
import { parseTypedNumber } from "@/lib/numbers/number-text";
import { LAST_DATE } from "@/lib/time/last-date";

/**
 * Universal marketplace listings — work resources, goods, service needs,
 * personal and project / contract listings. Real data only — "my" rows come
 * from the caller's own RLS-scoped rows; discovery shows only active,
 * not-expired rows the SELECT policy already permits (plus active service
 * offerings, which keep their own request loop in Services). No seed rows, no
 * payment, no held funds. When the migration is not applied yet the parent passes
 * `extended = false` (work resources only, no new fields) or `needsMigration`
 * and we show a calm state, never an error and never fake rows.
 *
 * Two panels over ONE discovery: manage YOUR listings, and browse ACTIVE ones
 * and enquire (the enquiry opens the canonical conversation — no second
 * messaging).
 */

/** Test ids the walk specs already use, one per contract action. */
const LISTING_TEST_ID: Record<EntryAction, (id: string) => string> = {
  publish: (id) => `listing-activate-${id}`,
  resume: (id) => `listing-activate-${id}`,
  pause: (id) => `listing-pause-${id}`,
  complete: (id) => `listing-close-${id}`,
  withdraw: (id) => `listing-withdraw-${id}`,
  edit: (id) => `listing-edit-${id}`,
};

type Draft = {
  domain: ListingDomain;
  /** "" until the person chooses — no silent default (walk 2026-10-09). */
  listingKind: ListingKind | "";
  /** "" until the person chooses. */
  category: string;
  title: string;
  description: string;
  locationCountry: string;
  locationLabel: string;
  priceText: string;
  priceAmount: string;
  currency: string;
  quantity: string;
  unit: string;
  expiresOn: string;
  /** Publish as the governed active organization (create only; see `publisher`). */
  asOrganization: boolean;
};

const EMPTY_DRAFT: Draft = {
  domain: "work_resource",
  // A listing that nobody chose a kind or a subject for read "For rent ·
  // Home-grown food" once saved (walk 2026-10-09): the first option of each
  // select was taken as the person's answer. Both start unchosen now; a
  // select with exactly one possible value is filled (that is not a guess).
  listingKind: "",
  category: "",
  title: "",
  description: "",
  locationCountry: "",
  locationLabel: "",
  priceText: "",
  priceAmount: "",
  currency: "EUR",
  quantity: "",
  unit: "",
  expiresOn: "",
  asOrganization: true,
};

/** `null` when nothing is typed, NaN when the text is not a readable number. */
function toNumber(v: string, decimals: 2 | 3): number | null {
  return v.trim() === "" ? null : (parseTypedNumber(v, decimals) ?? Number.NaN);
}

function formatAmount(amount: number, currency: string | null, locale: string): string {
  try {
    return currency
      ? new Intl.NumberFormat(locale, { style: "currency", currency }).format(amount)
      : new Intl.NumberFormat(locale).format(amount);
  } catch {
    return `${amount} ${currency ?? ""}`.trim();
  }
}

/**
 * The entered amount as the text price. `price_text` is the only price the
 * company's public page reads, so the amount is asked for once and stored in
 * both places, never typed twice.
 */
function amountAsText(amount: number, currency: string | null): string {
  return `${amount} ${currency ?? ""}`.trim();
}

function formatDate(iso: string): string {
  // Locale-independent ISO date (no toLocaleDateString hydration risk).
  return iso.slice(0, 10);
}

export function MarketplaceListingsSection({
  myRows,
  discoveryRows,
  needsMigration,
  readUnavailable = false,
  extended,
  unavailable = [],
  publisher = null,
  purchasesAvailable = false,
  projects = [],
  category = null,
  locale,
  view = "all",
}: {
  myRows: MarketplaceListingRow[];
  discoveryRows: MarketplaceDiscoveryRow[];
  needsMigration: boolean;
  /** The platform's own listings read failed (audit 2026-10-16, M-2). */
  readUnavailable?: boolean;
  /** The universal-marketplace migration is applied. */
  extended: boolean;
  /** Federated sources that could not be read (never rendered as empty). */
  unavailable?: readonly ("vacancies" | "workforce" | "demand")[];
  /** The organization the person governs in the active workspace — offered as
   *  the publisher of a NEW listing (owner or manager only; the RPC re-checks). */
  publisher?: { id: string; name: string } | null;
  /** Goods purchases can be read (registry 6.13): only then is "Request to
   *  buy" offered on a purchasable row. */
  purchasesAvailable?: boolean;
  /** The publisher's projects, offered when it asks to rent (registry 6.25). */
  projects?: readonly { id: string; title: string }[];
  /** The one subject the page's address narrows the search to (`?category=`);
   *  `discoveryRows` were already read with it. */
  category?: string | null;
  locale: string;
  /** Which block the page shows (decision 0034: one block per screen). */
  view?: "all" | "browse" | "mine";
}) {
  const t = useTranslations("marketplaceListings");
  const tDisclosure = useTranslations("common.disclosure");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // The ONE lifecycle contract's view of a listing (lib/market-lifecycle).
  const adapter = listingAdapter({ pauseSupported: extended, closedOutcomeStored: false });
  const [mode, setMode] = useState<
    { kind: "idle" } | { kind: "create" } | { kind: "edit"; id: string }
  >({ kind: "idle" });
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [error, setError] = useState<string | null>(null);
  const [legalAck, setLegalAck] = useState(false);
  // The market row whose whole description is shown.
  const [readId, setReadId] = useState<string | null>(null);
  const [ackFor, setAckFor] = useState<string | null>(null);
  const [domainTab, setDomainTab] = useState<string>("all");
  const [actorTab, setActorTab] = useState<string>("all");
  // Canonical destination of a listing: /dashboard/listings?focus=<id>. There is
  // no per-listing route, so the section anchors and highlights that row.
  const focusId = useSearchParams().get("focus");
  useEffect(() => {
    if (!focusId) return;
    setDomainTab("all");
    const el = document.getElementById(`listing-${focusId}`);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusId]);
  const focusCls = (id: string) => (focusId === id ? " ring-2 ring-brand-blue" : "");
  // Two-step delete (G-12b): the trash icon only ARMS the row; the permanent
  // delete needs the explicit second press.

  const inputCls =
    "w-full rounded-md border border-ink-500 bg-ink-800 px-3 py-2 text-sm text-text-primary outline-none placeholder:text-text-muted focus:border-brand-blue";

  const formDomains: readonly ListingDomain[] = extended ? LISTING_DOMAINS : ["work_resource"];
  const subjects: readonly string[] =
    extended ? SUBJECTS_BY_DOMAIN[draft.domain] : LISTING_CATEGORIES;
  const allowedKinds = allowedKindsForDomain(draft.domain);
  const unitListId = useId();
  // Suggestions only. A listing keeps the publisher's unit, including custom wording.
  const housingUnits = draft.listingKind === "rental" && draft.category === "accommodation"
    ? [t("housingUnits.bed"), t("housingUnits.room"), t("housingUnits.apartment"), t("housingUnits.house")]
    : null;
  // One price (design audit 2026-12-21): the amount, or a note in words when
  // there is no amount. A note already recorded beside an amount stays
  // editable, so nothing is dropped out of sight.
  const asksPriceNote = !extended || draft.priceAmount.trim() === "" || draft.priceText !== "";
  const verdict = assessPublish({
    subject: draft.category,
    listingKind: draft.listingKind,
    title: draft.title,
    description: draft.description,
  });

  function openCreate() {
    setError(null);
    setLegalAck(false);
    setDraft(EMPTY_DRAFT);
    setMode({ kind: "create" });
  }
  function openEdit(row: MarketplaceListingRow) {
    setError(null);
    setLegalAck(false);
    setDraft({
      domain: domainOfSubject(row.category) ?? "work_resource",
      listingKind: row.listingKind,
      category: row.category,
      title: row.title,
      description: row.description ?? "",
      locationCountry: row.locationCountry ?? "",
      locationLabel: row.locationLabel ?? "",
      priceText:
        row.priceAmount != null && row.priceText === amountAsText(row.priceAmount, row.currency)
          ? ""
          : (row.priceText ?? ""),
      priceAmount: row.priceAmount != null ? String(row.priceAmount) : "",
      currency: row.currency ?? "EUR",
      quantity: row.quantity != null ? String(row.quantity) : "",
      unit: row.unit ?? "",
      expiresOn: row.expiresAt ? row.expiresAt.slice(0, 10) : "",
      asOrganization: row.organizationId !== null,
    });
    setMode({ kind: "edit", id: row.id });
  }
  function close() {
    setMode({ kind: "idle" });
    setDraft(EMPTY_DRAFT);
    setError(null);
    setLegalAck(false);
  }

  function changeDomain(domain: ListingDomain) {
    const nextSubjects = SUBJECTS_BY_DOMAIN[domain];
    const kinds = allowedKindsForDomain(domain);
    setDraft({
      ...draft,
      domain,
      category: nextSubjects.length === 1 ? nextSubjects[0] : "",
      listingKind:
        kinds.length === 1
          ? kinds[0]
          : draft.listingKind !== "" && kinds.includes(draft.listingKind)
            ? draft.listingKind
            : "",
    });
  }

  function errorFor(res: { kind: string; field?: string }): string {
    if (res.kind === "invalid" && res.field === "title") return t("errorTitleRequired");
    if (res.kind === "invalid" && res.field === "locationCountry") return t("errorCountry");
    if (res.kind === "invalid" && res.field === "price") return t("errorPrice");
    if (res.kind === "invalid" && res.field === "quantity") return t("errorQuantity");
    if (res.kind === "invalid" && res.field === "expiry") return t("errorExpiry");
    if (res.kind === "legal-check-required") return t("legalCheckFood");
    if (res.kind === "restricted") return t("errorRestricted");
    if (res.kind === "needs-migration") return t("notAvailable");
    return t("errorGeneric");
  }

  function submit() {
    setError(null);
    const priceAmount = toNumber(draft.priceAmount, 2);
    const quantity = toNumber(draft.quantity, 3);
    const chosenKind = draft.listingKind;
    if (chosenKind === "") return setError(t("errorKindRequired"));
    if (draft.category === "") return setError(t("errorCategoryRequired"));
    if (Number.isNaN(priceAmount)) return setError(t("errorPrice"));
    if (Number.isNaN(quantity)) return setError(t("errorQuantity"));
    startTransition(async () => {
      const input = {
        listingKind: chosenKind,
        category: draft.category,
        title: draft.title,
        description: draft.description || null,
        locationCountry: draft.locationCountry || null,
        locationLabel: draft.locationLabel || null,
        priceText:
          draft.priceText ||
          (extended && priceAmount !== null ? amountAsText(priceAmount, draft.currency || null) : null),
        priceAmount: extended ? priceAmount : null,
        currency: extended && priceAmount !== null ? draft.currency || null : null,
        quantity: extended ? quantity : null,
        unit: extended ? draft.unit || null : null,
        expiresAt:
          extended && draft.expiresOn
            ? new Date(`${draft.expiresOn}T23:59:59`).toISOString()
            : null,
        // The publisher is chosen once, at creation; an edit never moves a
        // listing between a person and an organization.
        organizationId:
          mode.kind === "create" && publisher && draft.asOrganization ? publisher.id : null,
      };
      const res =
        mode.kind === "edit"
          ? await updateMarketplaceListingAction(mode.id, input, legalAck)
          : await createMarketplaceListingAction(input);
      if (res.kind === "ok") {
        close();
        router.refresh();
      } else {
        setError(errorFor(res));
      }
    });
  }

  /** A lifecycle contract action from the row (`MarketEntryActions`). */
  function runAction(row: MarketplaceListingRow, action: EntryAction) {
    if (action === "edit") {
      openEdit(row);
      return;
    }
    startTransition(async () => {
      const res = await applyMarketplaceListingAction(row.id, action, row.status);
      if (res.kind === "ok") {
        setAckFor(null);
        setLegalAck(false);
        router.refresh();
      } else if (res.kind === "legal-check-required") {
        setError(null);
        setAckFor(row.id);
      } else {
        setError(errorFor(res));
      }
    });
  }

  function changeStatus(id: string, status: ListingStatus, ack = false) {
    startTransition(async () => {
      const res = await setMarketplaceListingStatusAction(id, status, ack);
      if (res.kind === "ok") {
        setAckFor(null);
        setLegalAck(false);
        router.refresh();
      } else if (res.kind === "legal-check-required") {
        setError(null);
        setAckFor(id);
      } else {
        setError(errorFor(res));
      }
    });
  }

  function remove(id: string) {
    startTransition(async () => {
      const res = await deleteMarketplaceListingAction(id);
      if (res.kind === "ok") router.refresh();
      else setError(errorFor(res));
    });
  }

  if (needsMigration || readUnavailable) {
    return (
      <section className="card-border p-4">
        <h2 className="font-display text-lg font-semibold text-text-primary">{t("title")}</h2>
        <p className="mt-2 text-sm text-text-secondary">{t("intro")}</p>
        <p
          className="mt-3 rounded-md border border-ink-500 bg-ink-800/40 p-3 text-sm text-text-muted"
          data-testid={readUnavailable ? "listings-read-unavailable" : undefined}
        >
          {readUnavailable ? t("readUnavailable") : t("notAvailable")}
        </p>
      </section>
    );
  }

  const otherRows = discoveryRows.filter((r) => !r.isMine);
  // `job` and `workforce` exist only through the federation adapters
  // (lib/marketplace/federation*.ts); `project_work` mixes listings + demand.
  // NAVIGATION GROUPS (premium structure pass 2026-10-10): nine flat domain
  // tabs read as nine products. Four groups say what the market holds; the
  // group's own domains stay one tap away as sub-chips, so no filter is lost.
  const GROUPS = {
    work: ["job", "workforce", "project_work"],
    services: ["service", "service_need"],
    goods: ["goods", "work_resource"],
    personal: ["personal"],
  } as const satisfies Record<string, readonly string[]>;
  type GroupKey = keyof typeof GROUPS;
  const groupKeys = Object.keys(GROUPS) as GroupKey[];
  const groupOf = (d: string): GroupKey | null =>
    groupKeys.find((g) => (GROUPS[g] as readonly string[]).includes(d)) ?? null;
  const activeGroup: GroupKey | null =
    domainTab === "all" ? null : ((groupKeys as string[]).includes(domainTab) ? (domainTab as GroupKey) : groupOf(domainTab));
  const groupLabel = (g: GroupKey) => (g === "personal" ? t("domains.personal") : t(`groups.${g}`));
  const domainRows =
    category || domainTab === "all"
      ? otherRows
      : (groupKeys as string[]).includes(domainTab)
        ? otherRows.filter((r) => (GROUPS[domainTab as GroupKey] as readonly string[]).includes(r.domain))
        : otherRows.filter((r) => r.domain === domainTab);
  // Actor filter: only kinds that actually occur in the current rows, so no
  // chip promises rows that do not exist.
  const actorKindsPresent = ACTOR_KINDS.filter((k) => domainRows.some((r) => r.actorKind === k));
  const shownRows =
    actorTab === "all" ? domainRows : domainRows.filter((r) => r.actorKind === actorTab);

  function subjectLabel(subject: string | null, domain: string): string {
    if (subject && domainOfSubject(subject)) return t(`categories.${subject}`);
    if (
      domain === "service" ||
      domain === "job" ||
      domain === "workforce" ||
      (LISTING_DOMAINS as readonly string[]).includes(domain)
    ) {
      return t(`domains.${domain}`);
    }
    return t(`domains.other`);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Browse first (premium structure pass 2026-10-10): the marketplace is
          for finding work, services, goods and opportunities; managing one's
          own listings follows. */}
      {/* ── Browse active listings + enquire ───────────────────────────── */}
      {view !== "mine" && (
      <section className="flex flex-col gap-3">
        {view === "all" && (
          <div>
            <h2 className="font-display text-lg font-semibold text-text-primary">{t("browseTitle")}</h2>
            <p className="text-sm text-text-secondary">{t("browseIntro")}</p>
          </div>
        )}

        {category && (
          <div role="group" aria-label={t("domainFilterLabel")} data-testid="market-category-filter" className="flex flex-wrap gap-1">
            <Link
              href={"/dashboard/listings" as "/dashboard"}
              data-testid="market-category-clear"
              className="inline-flex min-h-11 max-w-full items-center rounded-full border border-ink-500 px-3 py-2 text-sm text-text-secondary transition-colors hover:border-text-secondary"
            >
              {t("domains.all")}
            </Link>
            <span
              aria-current="true"
              data-testid={`market-category-${category}`}
              className="inline-flex min-h-11 max-w-full items-center rounded-full border border-text-primary bg-ink-700 px-3 py-2 text-sm text-text-primary"
            >
              {t(`categories.${category}`)}
            </span>
          </div>
        )}

        {extended && !category && (
          <div className="flex flex-col gap-2">
            <div
              role="tablist"
              aria-label={t("domainFilterLabel")}
              data-testid="market-group-tabs"
              className="flex flex-wrap gap-1"
            >
              {(["all", ...groupKeys] as const).map((g) => {
                const selected = g === "all" ? domainTab === "all" : activeGroup === g;
                return (
                  <button
                    key={g}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`market-group-${g}`}
                    onClick={() => setDomainTab(g)}
                    className={`inline-flex min-h-11 max-w-full items-center rounded-full border px-3 py-2 text-sm transition-colors ${
                      selected
                        ? "border-text-primary bg-ink-700 text-text-primary"
                        : "border-ink-500 text-text-secondary hover:border-text-secondary"
                    }`}
                  >
                    {g === "all" ? t("domains.all") : groupLabel(g)}
                  </button>
                );
              })}
            </div>
            {activeGroup && GROUPS[activeGroup].length > 1 ? (
              <div
                role="group"
                aria-label={groupLabel(activeGroup)}
                data-testid="market-domain-chips"
                className="flex flex-wrap gap-1"
              >
                {[activeGroup, ...GROUPS[activeGroup]].map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={domainTab === d}
                    data-testid={`market-domain-${d}`}
                    onClick={() => setDomainTab(d)}
                    className={`inline-flex min-h-11 max-w-full items-center rounded-full border px-3 py-1.5 text-meta transition-colors sm:min-h-9 ${
                      domainTab === d
                        ? "border-text-secondary text-text-primary"
                        : "border-ink-600 text-text-secondary hover:border-text-secondary"
                    }`}
                  >
                    {d === activeGroup ? t("domains.all") : t(`domains.${d}`)}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )}

        {extended && actorKindsPresent.length > 1 && (
          <div
            role="group"
            aria-label={t("actorFilterLabel")}
            data-testid="market-actor-filter"
            className="flex flex-wrap gap-1"
          >
            {(["all", ...actorKindsPresent] as const).map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={actorTab === k}
                onClick={() => setActorTab(k)}
                className={`inline-flex min-h-11 max-w-full items-center rounded-full border px-3 py-2 text-sm transition-colors ${
                  actorTab === k
                    ? "border-text-primary bg-ink-700 text-text-primary"
                    : "border-ink-500 text-text-secondary hover:border-text-secondary"
                }`}
              >
                {t(`actorKinds.${k}`)}
              </button>
            ))}
          </div>
        )}

        {unavailable.length > 0 && (
          <p
            role="status"
            data-testid="federation-partial"
            className="rounded-md border border-state-warning/40 bg-state-warning/5 p-3 text-sm text-text-secondary"
          >
            {t("federationPartial")}
          </p>
        )}

        {extended && !category && (domainTab === "job" || domainTab === "work") && (
          <Link
            href={"/jobs" as "/dashboard"}
            data-testid="marketplace-all-jobs-link"
            className="inline-flex min-h-11 w-fit items-center gap-1.5 text-sm font-medium text-text-primary underline-offset-4 hover:underline"
          >
            {t("allJobsLink")}
            <ArrowRight aria-hidden className="h-4 w-4" />
          </Link>
        )}

        {shownRows.length === 0 ? (
          <p className="rounded-md border border-ink-500 bg-ink-800/40 p-3 text-sm text-text-muted">
            {t("browseEmpty")}
          </p>
        ) : (
          // ONE SCREEN, THEN A FOLD (decision 0034, owner P0 2026-11-24): the
          // first rows show and the rest open in place, so the page is never a
          // long scroll. A row a link focuses (`?focus=`) is never folded away.
          <FoldedRows
            rows={shownRows}
            testId="market-browse-more"
            listClassName="grid grid-cols-1 gap-2 sm:grid-cols-2"
            showAll={
              focusId && shownRows.findIndex((r) => r.id === focusId) >= FOLDED_ROWS_VISIBLE
                ? undefined
                : (count) => tDisclosure("showAll", { count })
            }
            render={(row) => (
              <li
                key={`${row.sourceTable}:${row.id}`}
                id={row.sourceTable === "marketplace_listings" ? `listing-${row.id}` : undefined}
                data-testid="market-browse-row"
                data-source={row.sourceTable}
                className={`relative flex flex-col gap-2 rounded-lg border border-ink-500 bg-surface-1 p-3 hover:border-brand-blue${
                  row.sourceTable === "marketplace_listings" ? focusCls(row.id) : ""
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {/* No stated title: the row's own kind is its headline
                      ("Available workforce"), not "Title not stated" (design
                      audit 2026-11-22); the kind is then not repeated below. */}
                  {row.contactAction === "enquire" && row.description ? (
                    // A listing has no page of its own: its title opens the
                    // whole description in place.
                    <button
                      type="button"
                      aria-expanded={readId === row.id}
                      onClick={() => setReadId((id) => (id === row.id ? null : row.id))}
                      data-testid="market-row-read"
                      className={`min-h-11 min-w-0 text-left font-medium text-text-primary ${CARD_LINK_CLASS}`}
                    >
                      {row.title || subjectLabel(row.subject, row.domain) || t("titleNotStated")}
                    </button>
                  ) : (
                    <span className="font-medium text-text-primary">
                      {row.title || subjectLabel(row.subject, row.domain) || t("titleNotStated")}
                    </span>
                  )}
                  <span className="rounded-full border border-ink-500 bg-ink-800/40 px-2 py-0.5 text-meta text-text-muted">
                    {t(`directions.${row.direction}`)}
                  </span>
                  <span
                    data-testid="market-row-actor"
                    data-actor-kind={row.actorKind}
                    className="rounded-full border border-ink-500 bg-ink-800/40 px-2 py-0.5 text-meta text-text-muted"
                  >
                    {t(`actorKinds.${row.actorKind}`)}
                  </span>
                  {row.sourceTable === "public_vacancies" || row.sourceTable === "customer_requests" ? (
                    <>
                      <span
                        data-testid="market-row-visibility"
                        className="rounded-full border border-ink-500 bg-ink-800/40 px-2 py-0.5 text-meta text-text-muted"
                      >
                        {t(`visibility.${row.visibility}`)}
                      </span>
                      <span
                        data-testid="market-row-provenance"
                        className="rounded-full border border-ink-500 bg-ink-800/40 px-2 py-0.5 text-meta text-text-muted"
                      >
                        {t(`provenance.${row.provenance}`)}
                      </span>
                    </>
                  ) : null}
                </div>
                {row.publisherName && (
                  <p className="text-xs text-text-secondary">{row.publisherName}</p>
                )}
                <p className="text-xs text-text-muted">
                  {[
                    row.title ? subjectLabel(row.subject, row.domain) : null,
                    row.locationLabel || row.locationCountry
                      ? `${row.locationLabel ?? ""}${row.locationCountry ? `${row.locationLabel ? " " : ""}(${row.locationCountry})` : ""}`
                      : null,
                    row.priceAmount != null
                      ? formatAmount(row.priceAmount, row.currency, locale)
                      : row.priceText || null,
                    row.quantity != null ? `${row.quantity}${row.unit ? ` ${row.unit}` : ""}` : null,
                    row.expiresAt ? t("expiresOn", { date: formatDate(row.expiresAt) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {row.description && (
                  <p
                    className={`text-sm text-text-secondary ${
                      readId === row.id ? "whitespace-pre-line [overflow-wrap:anywhere]" : "line-clamp-3"
                    }`}
                  >
                    {row.description}
                  </p>
                )}
                {row.contactAction === "enquire" ? (
                  <form action={enquireAboutListingAction} className="relative z-20 mt-1 w-fit">
                    <input type="hidden" name="listingId" value={row.id} />
                    <input type="hidden" name="locale" value={locale} />
                    <button
                      type="submit"
                      data-testid={`listing-enquire-${row.id}`}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-ink-500 px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:border-text-secondary"
                    >
                      <MessageSquare aria-hidden className="h-4 w-4" />
                      {t("enquire")}
                    </button>
                  </form>
                ) : (
                  <Link
                    href={row.destinationPath as "/dashboard"}
                    className={`mt-1 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-md border border-ink-500 px-3 py-2 text-sm text-text-secondary transition-colors hover:border-text-secondary hover:text-text-primary ${CARD_LINK_CLASS}`}
                  >
                    {row.contactAction === "open_source" ? t("openInSource") : t("openInServices")}
                    <ArrowRight aria-hidden className="h-4 w-4" />
                  </Link>
                )}
                {purchasesAvailable && row.purchasable && !row.isMine && (
                  <ListingPurchaseForm
                    key={publisher?.id ?? "personal"}
                    listingId={row.id}
                    stock={row.quantity}
                    buyerOrganization={publisher}
                  />
                )}
                {purchasesAvailable && row.rentable && !row.isMine && (
                  <ListingPurchaseForm
                    key={publisher?.id ?? "personal"}
                    listingId={row.id}
                    stock={row.quantity}
                    buyerOrganization={publisher}
                    rental={{ property: isPropertySubject(row.subject), unit: row.unit }}
                    projects={projects}
                  />
                )}
              </li>
            )}
          />
        )}
      </section>
      )}

      {/* ── Manage my listings ─────────────────────────────────────────── */}
      {view !== "browse" && (
      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-2">
          <div>
            {view === "all" && (
              <h2 className="font-display text-lg font-semibold text-text-primary">{t("myTitle")}</h2>
            )}
            <p className="text-sm text-text-secondary">{t("intro")}</p>
          </div>
          {mode.kind === "idle" && (
            <button
              type="button"
              onClick={openCreate}
              data-testid="listing-add"
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-brand-blue bg-brand-blue px-3 py-2 text-sm font-semibold text-text-on-brand transition-colors hover:bg-brand-champagne"
            >
              <Plus aria-hidden className="h-4 w-4" />
              {t("addButton")}
            </button>
          )}
        </div>

        {!extended && (
          <p className="rounded-md border border-ink-500 bg-ink-800/40 p-3 text-sm text-text-muted">
            {t("moreTypesSoon")}
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-md border border-state-danger/40 bg-state-danger/5 p-2 text-sm text-state-danger"
          >
            {error}
          </p>
        )}

        {mode.kind !== "idle" && (
          <div className="flex flex-col gap-3 rounded-lg border border-ink-500 bg-surface-1 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {extended && (
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">{t("formDomainLabel")}</span>
                  <select
                    className={inputCls}
                    value={draft.domain}
                    data-testid="listing-form-domain"
                    onChange={(e) => changeDomain(e.target.value as ListingDomain)}
                  >
                    {formDomains.map((d) => (
                      <option key={d} value={d}>
                        {t(`domains.${d}`)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-secondary">{t("formKindLabel")}</span>
                <select
                  className={inputCls}
                  value={draft.listingKind}
                  data-testid="listing-form-kind"
                  onChange={(e) => setDraft({ ...draft, listingKind: e.target.value as ListingKind })}
                >
                  <option value="" disabled>
                    {t("formChoose")}
                  </option>
                  {LISTING_KINDS.filter((k) => allowedKinds.includes(k)).map((k) => (
                    <option key={k} value={k}>
                      {t(`kinds.${k}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-secondary">{t("formCategoryLabel")}</span>
                <select
                  className={inputCls}
                  value={draft.category}
                  data-testid="listing-form-category"
                  onChange={(e) => setDraft({ ...draft, category: e.target.value })}
                >
                  <option value="" disabled>
                    {t("formChoose")}
                  </option>
                  {subjects.map((c) => (
                    <option key={c} value={c}>
                      {t(`categories.${c}`)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {draft.domain === "service_need" && (
              <p className="text-xs text-text-muted">{t("serviceNeedHint")}</p>
            )}
            {mode.kind === "create" && publisher && (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-secondary">{t("formPublisherLabel")}</span>
                <select
                  className={inputCls}
                  value={draft.asOrganization ? "organization" : "self"}
                  data-testid="listing-form-publisher"
                  onChange={(e) => setDraft({ ...draft, asOrganization: e.target.value === "organization" })}
                >
                  <option value="organization">{publisher.name}</option>
                  <option value="self">{t("publisherSelf")}</option>
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-text-secondary">{t("formTitleLabel")}</span>
              <input
                className={inputCls}
                value={draft.title}
                maxLength={160}
                data-testid="listing-form-title"
                placeholder={t("formTitlePlaceholder")}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-text-secondary">{t("formDescriptionLabel")}</span>
              <textarea
                className={inputCls}
                value={draft.description}
                maxLength={2000}
                data-testid="listing-form-description"
                rows={3}
                placeholder={t("formDescriptionPlaceholder")}
                onChange={(e) => setDraft({ ...draft, description: e.target.value })}
              />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-secondary">{t("formCountryLabel")}</span>
                <CountrySelect
                  className={inputCls}
                  value={draft.locationCountry}
                  testId="listing-form-country"
                  locale={locale}
                  onChange={(code) => {
                    // The price currency follows the country while the person
                    // has not chosen one themselves (audit 2026-10-16, M-4):
                    // a Norwegian seller no longer publishes an EUR price by
                    // inertia. A deliberate choice is never overwritten.
                    const inherited = draft.currency === "" || draft.currency === EMPTY_DRAFT.currency;
                    const next = inherited ? (getCountryMeta(code)?.currency ?? EMPTY_DRAFT.currency) : draft.currency;
                    setDraft({ ...draft, locationCountry: code, currency: next });
                  }}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-text-secondary">{t("formLabelLabel")}</span>
                <input
                  className={inputCls}
                  value={draft.locationLabel}
                  maxLength={120}
                  placeholder={t("formLabelPlaceholder")}
                  onChange={(e) => setDraft({ ...draft, locationLabel: e.target.value })}
                />
              </label>
              {asksPriceNote && (
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">
                    {extended ? t("formPriceNoteLabel") : t("formPriceLabel")}
                  </span>
                  <input
                    className={inputCls}
                    value={draft.priceText}
                    maxLength={80}
                    data-testid="listing-form-price-note"
                    placeholder={extended ? t("formPriceNotePlaceholder") : undefined}
                    onChange={(e) => setDraft({ ...draft, priceText: e.target.value })}
                  />
                </label>
              )}
            </div>
            {extended && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">{t("formAmountLabel")}</span>
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={draft.priceAmount}
                    data-testid="listing-form-amount"
                    onChange={(e) => setDraft({ ...draft, priceAmount: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">{t("formCurrencyLabel")}</span>
                  <input
                    className={inputCls}
                    value={draft.currency}
                    maxLength={3}
                    placeholder="EUR"
                    onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase() })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">{t("formQuantityLabel")}</span>
                  <input
                    className={inputCls}
                    inputMode="decimal"
                    value={draft.quantity}
                    placeholder={t("formQuantityPlaceholder")}
                    onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="text-text-secondary">{t("formUnitLabel")}</span>
                  <input
                    className={inputCls}
                    value={draft.unit}
                    maxLength={24}
                    data-testid="listing-form-unit"
                    list={housingUnits ? unitListId : undefined}
                    placeholder={housingUnits?.[0] ?? t("formUnitPlaceholder")}
                    onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
                  />
                  {housingUnits && (
                    <datalist id={unitListId}>
                      {housingUnits.map((unit) => <option key={unit} value={unit} />)}
                    </datalist>
                  )}
                </label>
                <label className="col-span-2 flex flex-col gap-1 text-sm sm:col-span-1">
                  <span className="text-text-secondary">{t("formExpiryLabel")}</span>
                  <input
                    type="date"
                    max={LAST_DATE}
                    className={inputCls}
                    value={draft.expiresOn}
                    onChange={(e) => setDraft({ ...draft, expiresOn: e.target.value })}
                  />
                </label>
              </div>
            )}
            <p className="text-xs text-text-muted">{t("priceHint")}</p>
            {extended && <p className="text-xs text-text-muted">{t("formExpiryHint")}</p>}
            {verdict.kind === "LEGAL_CHECK_REQUIRED" && (
              <div className="flex flex-col gap-2 rounded-md border border-state-warning/40 bg-state-warning/5 p-3 text-sm text-text-secondary">
                <p>{t("legalCheckFood")}</p>
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4"
                    checked={legalAck}
                    onChange={(e) => setLegalAck(e.target.checked)}
                  />
                  <span>{t("legalCheckAck")}</span>
                </label>
              </div>
            )}
            {verdict.kind === "CHANNEL_RESTRICTED" && verdict.reasonKey === "restricted_category" && (
              <p role="alert" className="text-sm text-state-danger">
                {t("errorRestricted")}
              </p>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={submit}
                disabled={pending}
                data-testid="listing-form-save"
                className="inline-flex min-h-11 items-center rounded-md border border-brand-blue bg-brand-blue px-4 py-2 text-sm font-medium text-text-on-brand disabled:opacity-50"
              >
                {pending ? t("saving") : t("save")}
              </button>
              <button
                type="button"
                onClick={close}
                disabled={pending}
                className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-4 py-2 text-sm text-text-secondary"
              >
                {t("cancel")}
              </button>
            </div>
          </div>
        )}

        {myRows.length === 0 && mode.kind === "idle" ? (
          <p className="rounded-md border border-ink-500 bg-ink-800/40 p-3 text-sm text-text-muted">
            {t("empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {myRows.map((row) => (
              <li
                key={row.id}
                id={`listing-${row.id}`}
                data-testid="my-listing-row"
                className={`flex flex-col gap-2 rounded-lg border border-ink-500 bg-surface-1 p-3${focusCls(row.id)}`}
              >
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {allowedActions(adapter.support, adapter.facts(row)).includes("edit") ? (
                        <button
                          type="button"
                          onClick={() => openEdit(row)}
                          data-testid="my-listing-open"
                          className="min-h-11 min-w-0 text-left font-medium text-text-primary hover:text-brand-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                        >
                          {row.title}
                        </button>
                      ) : (
                        <span className="font-medium text-text-primary">{row.title}</span>
                      )}
                      <MarketEntryChip
                        facts={adapter.facts(row)}
                        visibility={{ expired: isExpired(row.expiresAt) }}
                        testId={`listing-status-${row.id}`}
                      />
                      {isExpired(row.expiresAt) && (
                        <StatusChip variant="attention" className="px-2 py-0.5 text-meta">
                          {t("expired")}
                        </StatusChip>
                      )}
                      {row.organizationId && (
                        <span
                          data-testid="my-listing-publisher"
                          className="rounded-full border border-ink-500 bg-ink-800/40 px-2 py-0.5 text-meta text-text-muted"
                        >
                          {row.organizationId === publisher?.id
                            ? t("publishedAs", { name: publisher.name })
                            : t("publishedAsOrganization")}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {t(`kinds.${row.listingKind}`)} · {subjectLabel(row.category, "other")}
                      {row.locationLabel ? ` · ${row.locationLabel}` : ""}
                      {row.locationCountry ? ` (${row.locationCountry})` : ""}
                      {row.priceAmount != null
                        ? ` · ${formatAmount(row.priceAmount, row.currency, locale)}`
                        : row.priceText
                          ? ` · ${row.priceText}`
                          : ""}
                      {row.quantity != null ? ` · ${row.quantity}${row.unit ? ` ${row.unit}` : ""}` : ""}
                      {row.expiresAt ? ` · ${t("expiresOn", { date: formatDate(row.expiresAt) })}` : ""}
                    </p>
                    {/* Whether OTHERS can find it right now, in words — the
                        ONE lifecycle contract's line, the same on every row. */}
                    <div className="mt-1">
                      <MarketEntryVisibility
                        facts={adapter.facts(row)}
                        visibility={{ expired: isExpired(row.expiresAt) }}
                        testId={`listing-visibility-${row.id}`}
                      />
                    </div>
                  </div>
                  {/* The contract's actions, in words; hiding (pause /
                      complete / remove from market) is one reversible click,
                      apart from permanent deletion, which confirms first. */}
                  {/* min-w-0, not shrink-0: an armed delete confirmation must
                      wrap inside the row, never push past the card. */}
                  <div className="min-w-0">
                    <MarketEntryActions
                      support={adapter.support}
                      facts={adapter.facts(row)}
                      onAction={(action) => runAction(row, action)}
                      pending={pending}
                      testIdFor={(action) => LISTING_TEST_ID[action](row.id)}
                      erase={{ onConfirm: () => remove(row.id), testId: `listing-remove-${row.id}` }}
                    />
                  </div>
                </div>
                {ackFor === row.id && (
                  <div className="flex flex-col gap-2 rounded-md border border-state-warning/40 bg-state-warning/5 p-3 text-sm text-text-secondary">
                    <p>{t("legalCheckFood")}</p>
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4"
                        checked={legalAck}
                        onChange={(e) => setLegalAck(e.target.checked)}
                      />
                      <span>{t("legalCheckAck")}</span>
                    </label>
                    <button
                      type="button"
                      disabled={pending || !legalAck}
                      onClick={() => changeStatus(row.id, "active", true)}
                      className="inline-flex min-h-11 w-fit items-center rounded-md border border-brand-blue bg-brand-blue px-4 py-2 text-sm font-medium text-text-on-brand disabled:opacity-50"
                    >
                      {t("activate")}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
