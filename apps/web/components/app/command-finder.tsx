"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, Search } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Link, useRouter } from "@/lib/i18n/navigation";
import { useAuth } from "@/lib/auth/context";
import { activeLocales, type ActiveLocale } from "@/lib/i18n/config";
import {
  COMMAND_REGISTRY,
  matchCommands,
  type CommandAudience,
  type CommandEntry,
} from "@/lib/navigation/command-registry";
import {
  DASHBOARD_SEARCH_MAX_QUERY_CHARS,
  DASHBOARD_SEARCH_MIN_QUERY_CHARS,
  type DashboardSearchGroup,
} from "@/lib/search/dashboard-search-model";
import {
  useBrowserDictation,
  useDictationSources,
  type DictationMode,
} from "@/lib/voice/browser-dictation";

/**
 * Universal finder (WAGON 3 → control room PR K) — type a normal term
 * ("cv", "kortelė", "žurnalas", "brigada", "kainos", "gdpr" …) and get:
 *
 *  1. REGISTRY-FIRST command results — links to the right EXISTING page from
 *     the one curated registry (lib/navigation/command-registry.ts). No free
 *     navigation invention, no AI, plain normalized substring matching.
 *  2. The caller's OWN objects (control room PR K) — grouped results fetched
 *     from /api/dashboard-search (authenticated; the SAME RLS-scoped reads
 *     the pages use; bounded; exact existing destinations). Rendered AFTER
 *     the command results — commands first, objects second, always.
 *     NO people search — finding people stays the deterministic scouting flow.
 *  3. Recent commands — the last few chosen command IDS (ids only, no query
 *     text, no PII) from localStorage, shown while the input is empty.
 *
 * Audience filtering uses ONLY server-derived signals passed through the
 * dashboard layout's AuthProvider (isAdmin + roles resolved server-side in
 * app/[locale]/dashboard/layout.tsx). Display convenience only — every
 * destination page keeps its own server-side auth / role / superadmin gate,
 * and the object search API authenticates + RLS-scopes on the server.
 *
 * Keyboard accessible by construction: a labelled search input followed by
 * plain lists of links (native tab order). Ctrl/Cmd+K focuses the inline
 * input from anywhere on the page — no modal palette. The object fetch is
 * debounced (hand-rolled, no dependency) and timeout-bounded (AbortController)
 * so a dead network can never hang the pending state.
 */

const RECENT_COMMANDS_STORAGE_KEY = "lm.commandFinder.recentCommandIds";

/**
 * The canonical destinations offered to a person with no command history.
 * Ids only — labels, routes and audience gating stay in COMMAND_REGISTRY, so
 * this list can never point somewhere the registry's own guard has not already
 * proven to exist. Order = the core work loop (journal → calendar → messages),
 * then the two spatial/relational surfaces, then the person's own profile.
 * Audience filtering happens at render, so a worker never sees a company-only
 * row and vice versa.
 */
const STARTER_COMMAND_IDS: readonly string[] = [
  "work_journal",
  "planning",
  "messages",
  "market_map",
  "profile",
];
const RECENT_COMMANDS_MAX = 5;
const OBJECT_SEARCH_DEBOUNCE_MS = 300;
const OBJECT_SEARCH_TIMEOUT_MS = 8000;

type ObjectSearchState = "idle" | "loading" | "ok" | "error" | "rate-limited";

/* ── Voice adapter (unified-text-navigation v1, Phase 3 rules) ──────────
 * The ONE browser-dictation adapter (lib/voice/browser-dictation.ts): the
 * disclosure first, then listening. The transcript feeds the SAME setQuery
 * state as typing, so voice → text → the one search → the user clicks a
 * result. Nothing is auto-executed and no transcript is persisted (local
 * component state only). When the browser cannot dictate the mic button is
 * NOT rendered at all — honest absence, no dead button, no "coming soon". */

/** Parse the stored recent-command ids — ids only, anything else discarded. */
function parseRecentIds(rawJson: string | null): string[] {
  if (!rawJson) return [];
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is string => typeof v === "string")
      .slice(0, RECENT_COMMANDS_MAX);
  } catch {
    return [];
  }
}

export function CommandFinder() {
  const t = useTranslations("commandFinder");
  const tAuthErrors = useTranslations("auth.errors");
  const tErrorBoundary = useTranslations("errorBoundary");
  const router = useRouter();
  const rawLocale = useLocale();
  const locale: ActiveLocale = (activeLocales as readonly string[]).includes(
    rawLocale,
  )
    ? (rawLocale as ActiveLocale)
    : "lt";
  const { isAdmin, roles } = useAuth();
  const [query, setQuery] = useState("");
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [objectGroups, setObjectGroups] = useState<
    readonly DashboardSearchGroup[]
  >([]);
  const [objectState, setObjectState] = useState<ObjectSearchState>("idle");
  const [objectRetry, setObjectRetry] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  // Voice adapter — the button renders ONLY when the browser really supports
  // speech recognition (client effect, SSR-safe). The ONE pipeline: the
  // transcript feeds the same setQuery state as typing — registry match +
  // object search run exactly as if typed.
  const sources = useDictationSources();
  const [chosenMode, setChosenMode] = useState<DictationMode | null>(null);
  const mode = chosenMode ?? (sources?.local ? "local" : "browser");
  const [partial, setPartial] = useState("");
  const [voiceDraft, setVoiceDraft] = useState<string | null>(null);
  const {
    supported: voiceSupported,
    consented,
    preparing,
    listening,
    failed: voiceFailed,
    busy,
    clearFailure,
    setConsent,
    start,
    stop: stopListening,
  } = useBrowserDictation({
    // Local speech stays a draft until the person presses Search. The ordinary
    // search field may be edited independently, even during recognition.
    onTranscript: (text) => mode === "local" ? setPartial(text) : setQuery(text),
    onEnd: ({ text }) => {
      setPartial("");
      if (mode === "local" && text.trim()) {
        setVoiceDraft(previous => [previous?.trim(), text.trim()].filter(Boolean).join(" "));
      }
    },
    onWithdrawn: () => setPartial(""),
  }, mode);
  const [consentOpen, setConsentOpen] = useState(false);

  const startListening = () => start({ language: mode === "local" ? "auto" : locale, fallbackLanguage: locale });

  /** The mic button: disclosure first (until accepted), then listen. */
  const requestListening = () => {
    clearFailure();
    if (consented) {
      startListening();
      return;
    }
    setConsentOpen(true);
  };

  const acceptSpeechConsent = () => {
    setConsent(true);
    setConsentOpen(false);
    startListening();
  };

  // Ctrl/Cmd+K focuses the finder input (progressive enhancement — the
  // finder stays a plain labelled input either way, no modal).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // Recent command ids (client-only; localStorage; ids only — no query text).
  useEffect(() => {
    try {
      setRecentIds(
        parseRecentIds(
          window.localStorage.getItem(RECENT_COMMANDS_STORAGE_KEY),
        ),
      );
    } catch {
      // storage unavailable (private mode) — the finder works without recents
    }
  }, []);

  const rememberCommand = (id: string) => {
    setRecentIds((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(
        0,
        RECENT_COMMANDS_MAX,
      );
      try {
        window.localStorage.setItem(
          RECENT_COMMANDS_STORAGE_KEY,
          JSON.stringify(next),
        );
      } catch {
        // storage unavailable — display-only feature, nothing breaks
      }
      return next;
    });
  };

  const allowedAudiences = useMemo(() => {
    const a = new Set<CommandAudience>(["public"]);
    if (roles.includes("worker")) a.add("worker");
    if (roles.includes("company") || roles.includes("agency")) a.add("company");
    if (isAdmin) {
      // Admin sees everything — including the admin-only entries. Non-admins
      // NEVER get audience:"admin" rows (guard-tested).
      a.add("worker");
      a.add("company");
      a.add("admin");
    }
    return a;
  }, [roles, isAdmin]);

  const results = useMemo(
    () => matchCommands(query, locale, allowedAudiences),
    [query, locale, allowedAudiences],
  );

  // Object search (PR K): debounced, timeout-bounded fetch of the caller's
  // own objects. Runs alongside the registry match — never instead of it.
  useEffect(() => {
    const q = query.trim();
    if (q.length < DASHBOARD_SEARCH_MIN_QUERY_CHARS) {
      setObjectGroups([]);
      setObjectState("idle");
      return;
    }
    setObjectState("loading");
    setObjectGroups([]);
    let cancelled = false;
    const controller = new AbortController();
    const debounce = setTimeout(() => {
      const timeout = setTimeout(
        () => controller.abort(),
        OBJECT_SEARCH_TIMEOUT_MS,
      );
      fetch(
        `/api/dashboard-search?q=${encodeURIComponent(
          q.slice(0, DASHBOARD_SEARCH_MAX_QUERY_CHARS),
        )}`,
        { signal: controller.signal },
      )
        .then(async (res) => {
          if (res.status === 429) {
            if (!cancelled) setObjectState("rate-limited");
            return;
          }
          if (!res.ok) throw new Error("search-failed");
          const data = (await res.json()) as {
            ok: boolean;
            groups?: readonly DashboardSearchGroup[];
          };
          if (cancelled) return;
          setObjectGroups(data.ok && data.groups ? data.groups : []);
          setObjectState("ok");
        })
        .catch(() => {
          // Dedicated ERROR state — a failed read is never folded into the
          // empty state (groups were already cleared when loading began).
          if (cancelled) return;
          setObjectState("error");
        })
        .finally(() => clearTimeout(timeout));
    }, OBJECT_SEARCH_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(debounce);
      controller.abort();
    };
  }, [query, objectRetry]);

  const recentEntries = useMemo(() => {
    if (query.trim().length > 0) return [];
    return recentIds
      .map((id) => COMMAND_REGISTRY.find((e) => e.id === id))
      .filter(
        (e): e is CommandEntry =>
          e !== undefined && allowedAudiences.has(e.audience),
      );
  }, [recentIds, query, allowedAudiences]);

  /**
   * STARTERS — the canonical destinations, shown only to someone who has no
   * recents yet and has typed nothing.
   *
   * Why this exists (UX audit 2026-08-07). `/dashboard` deliberately carries
   * no tab row: `conversation-header.tsx` records the owner ruling that the
   * journal, calendar, messages and the card are PROJECTIONS opened from the
   * conversation — "chips, commands, the opening brief, the command search" —
   * never from a parallel tab system. That ruling stands and this change does
   * not touch it.
   *
   * But the measured state was that NONE of those four channels named a
   * calendar, an inbox or a map for a first-time person: the opening brief
   * offers three worker chips, the account menu four items (profile, card, CV,
   * settings), and this finder opened as a bare input — because recents come
   * from localStorage and a first session has none. So the surface the ruling
   * relies on to make projections reachable was empty exactly when it was
   * needed most, and the product's own home offered no visible route to a
   * calendar, an inbox or a map at all.
   *
   * These are the SAME registry rows the finder already serves — no second
   * navigation model, no new route, no catalogue edit. They disappear the
   * moment the person has a real history or starts typing.
   */
  const starterEntries = useMemo(() => {
    if (query.trim().length > 0 || recentEntries.length > 0) return [];
    return STARTER_COMMAND_IDS.map((id) =>
      COMMAND_REGISTRY.find((e) => e.id === id),
    ).filter(
      (e): e is CommandEntry =>
        e !== undefined && allowedAudiences.has(e.audience),
    );
  }, [query, recentEntries, allowedAudiences]);

  const objectResultCount = objectGroups.reduce(
    (n, g) => n + g.results.length,
    0,
  );
  const showNoResults =
    query.trim().length > 0 &&
    results.length === 0 &&
    objectState !== "loading" &&
    objectResultCount === 0;

  const rowClass =
    "flex items-center justify-between gap-3 rounded-md border border-ink-500 bg-ink-800/40 px-3 py-2 text-sm text-text-primary transition-colors hover:border-brand-blue";

  // KEYBOARD SELECTION (production audit 2026-10-22: Enter did nothing). The
  // registry commands first, then the caller's own objects — the order they
  // render in. ArrowUp/Down move the highlight; Enter opens it. The first
  // result is selected by default, so "type, Enter" opens the top hit.
  const navigable = useMemo(
    () => [
      ...results.map((entry) => ({ key: `result-${entry.id}`, href: entry.route, commandId: entry.id as string | null })),
      ...(objectState === "ok"
        ? objectGroups.flatMap((g) =>
            g.results.map((r) => ({ key: `object-${g.source}-${r.id}`, href: r.href, commandId: null as string | null })),
          )
        : []),
    ],
    [results, objectGroups, objectState],
  );
  const [activeIndex, setActiveIndex] = useState(0);
  useEffect(() => setActiveIndex(0), [query]);
  const selected = navigable[Math.min(activeIndex, navigable.length - 1)] ?? null;
  const optionId = (key: string) => `command-finder-option-${key}`;
  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (navigable.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((i) => (Math.min(i, navigable.length - 1) + step + navigable.length) % navigable.length);
    } else if (e.key === "Enter" && selected) {
      e.preventDefault();
      if (selected.commandId) rememberCommand(selected.commandId);
      router.push(selected.href as "/dashboard");
    }
  };
  const activeClass = (key: string) =>
    selected?.key === key ? " border-brand-blue bg-ink-700/60" : "";

  return (
    <section
      role="search"
      data-testid="command-finder"
      className="flex flex-col gap-2 rounded-md border border-ink-600 bg-ink-800/30 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="command-finder-input"
          className="font-mono text-meta uppercase tracking-label text-text-muted"
        >
          {t("title")}
        </label>
        {/* Shortcut hint — decorative for pointer users, so hidden from AT
            (the input itself stays fully labelled + focusable). */}
        <span
          aria-hidden
          data-testid="command-finder-shortcut-hint"
          className="hidden rounded border border-ink-500 bg-ink-800/60 px-1.5 py-0.5 font-mono text-meta text-text-muted sm:inline-flex"
        >
          {t("shortcutHint")}
        </span>
      </div>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted"
        />
        <input
          ref={inputRef}
          id="command-finder-input"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("placeholder")}
          aria-label={t("inputLabel")}
          onKeyDown={onInputKeyDown}
          aria-activedescendant={selected ? optionId(selected.key) : undefined}
          data-testid="command-finder-input"
          className={`w-full rounded-md border border-ink-500 bg-ink-800/60 py-2 pl-9 text-sm text-text-primary placeholder:text-text-muted focus:border-brand-blue focus:outline-none ${
            voiceSupported ? "pr-10" : "pr-3"
          }`}
        />
        {/* Mic renders ONLY when the browser really supports speech input —
            honest absence otherwise (no dead button, no "coming soon"). */}
        {voiceSupported && (
          <button
            type="button"
            onClick={listening ? stopListening : requestListening}
            aria-label={listening ? t("voiceStop") : t("voiceStart")}
            aria-pressed={listening}
            data-testid="command-finder-voice"
            className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue ${
              listening
                ? "text-brand-blue"
                : "text-text-muted hover:text-text-primary"
            }`}
          >
            {listening ? (
              <MicOff aria-hidden className="h-4 w-4" />
            ) : (
              <Mic aria-hidden className="h-4 w-4" />
            )}
          </button>
        )}
      </div>
      {sources?.local && sources.browser && !listening && voiceDraft === null && (
        <button type="button" className="self-start text-xs text-text-secondary" onClick={() => {
          clearFailure();
          setConsentOpen(true);
          setChosenMode(mode === "local" ? "browser" : "local");
        }} data-testid="command-finder-voice-mode">
          {t(mode === "local" ? "voiceUseBrowser" : "voiceLocalUse")}
        </button>
      )}
      {consentOpen && (
        <div
          role="group"
          aria-label={t("voiceStart")}
          data-testid="command-finder-voice-consent"
          className="rounded-md border border-ink-500 bg-ink-800/60 p-3 text-xs leading-relaxed text-text-secondary"
        >
          <p>{t(mode === "local" ? "voiceLocalConsent" : "voiceConsentText")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={acceptSpeechConsent}
              data-testid="command-finder-voice-consent-allow"
              className="min-h-9 rounded-md bg-brand-blue px-3 text-xs font-medium text-text-on-brand"
            >
              {t("voiceConsentAllow")}
            </button>
            <button
              type="button"
              onClick={() => setConsentOpen(false)}
              data-testid="command-finder-voice-consent-cancel"
              className="min-h-9 rounded-md border border-ink-500 px-3 text-xs text-text-secondary"
            >
              {t("voiceConsentCancel")}
            </button>
          </div>
        </div>
      )}
      {voiceFailed && !listening && (
        <p
          role="status"
          data-testid="command-finder-voice-failed"
          className="text-xs leading-relaxed text-text-muted"
        >
          {t(busy ? "voiceMicBusy" : mode === "local" ? "voiceLocalFailed" : "voiceFailed")}
        </p>
      )}
      {listening && (
        <p
          data-testid="command-finder-voice-listening"
          className="text-xs leading-relaxed text-text-muted"
          aria-live="polite"
        >
          {preparing ? t("voiceLocalPreparing") : t("voiceListening")}
        </p>
      )}

      {mode === "local" && listening && partial && <p data-testid="command-finder-partial">{partial}</p>}

      {mode === "local" && voiceDraft !== null && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm text-text-secondary">
            {t("voiceLocalSearchDraft")}
            <textarea value={voiceDraft} data-testid="command-finder-voice-draft"
              onChange={event => setVoiceDraft(event.target.value)} rows={2}
              className="rounded border border-ink-500 bg-ink-800 px-3 py-2 text-text-primary" />
          </label>
          <div className="flex gap-2">
            <button type="button" disabled={listening || !voiceDraft.trim()} data-testid="command-finder-voice-search"
              onClick={() => {
                setQuery(voiceDraft.trim());
                setVoiceDraft(null);
                inputRef.current?.focus();
              }} className="min-h-11 rounded px-3 text-brand-blue">
              {t("voiceLocalSearch")}
            </button>
            <button type="button" disabled={listening} onClick={() => setVoiceDraft(null)}
              className="min-h-11 rounded px-3 text-text-secondary">{t("voiceConsentCancel")}</button>
          </div>
        </div>
      )}

      {/* Recent commands — shown only while the input is empty. Ids only. */}
      {recentEntries.length > 0 && (
        <nav aria-label={t("recentLabel")}>
          <p className="mb-1 font-mono text-meta uppercase tracking-label text-text-muted">
            {t("recentLabel")}
          </p>
          <ul
            data-testid="command-finder-recent"
            className="flex flex-col gap-1"
          >
            {recentEntries.map((entry) => (
              <li key={entry.id}>
                <Link
                  href={entry.route as "/dashboard"}
                  onClick={() => rememberCommand(entry.id)}
                  data-testid={`command-finder-recent-${entry.id}`}
                  className={rowClass}
                >
                  <span className="min-w-0 truncate font-medium">
                    {entry.labels[locale]}
                  </span>
                  <span className="shrink-0 font-mono text-meta text-text-muted">
                    {entry.route}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* Starters — only for a person with no recents and no query. Same
          registry rows, same audience gating; they vanish on first keystroke
          and are permanently replaced by real recents. */}
      {starterEntries.length > 0 && (
        <nav aria-label={t("startersLabel")}>
          <p className="mb-1 font-mono text-meta uppercase tracking-label text-text-muted">
            {t("startersLabel")}
          </p>
          <ul
            data-testid="command-finder-starters"
            className="flex flex-col gap-1"
          >
            {starterEntries.map((entry) => (
              <li key={entry.id}>
                <Link
                  href={entry.route as "/dashboard"}
                  onClick={() => rememberCommand(entry.id)}
                  data-testid={`command-finder-starter-${entry.id}`}
                  className={rowClass}
                >
                  <span className="min-w-0 truncate font-medium">
                    {entry.labels[locale]}
                  </span>
                  <span className="shrink-0 font-mono text-meta text-text-muted">
                    {entry.route}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* 1 — registry commands FIRST (the curated navigation truth). */}
      {results.length > 0 && (
        <nav aria-label={t("resultsLabel")}>
          <ul
            data-testid="command-finder-results"
            className="flex flex-col gap-1"
          >
            {results.map((entry) => (
              <li key={entry.id}>
                <Link
                  href={entry.route as "/dashboard"}
                  onClick={() => rememberCommand(entry.id)}
                  id={optionId(`result-${entry.id}`)}
                  data-testid={`command-finder-result-${entry.id}`}
                  data-active={selected?.key === `result-${entry.id}` ? "true" : undefined}
                  className={rowClass + activeClass(`result-${entry.id}`)}
                >
                  <span className="min-w-0 truncate font-medium">
                    {entry.labels[locale]}
                  </span>
                  <span className="shrink-0 font-mono text-meta text-text-muted">
                    {entry.route}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* 2 — the caller's own objects, AFTER the commands (PR K). */}
      {objectState === "loading" && (
        <p
          data-testid="command-finder-objects-loading"
          className="text-xs leading-relaxed text-text-muted"
          aria-live="polite"
        >
          {t("objectsLoading")}
        </p>
      )}
      {(objectState === "error" || objectState === "rate-limited") && (
        <div className="flex flex-col items-start gap-1">
          <p
            data-testid="command-finder-objects-error"
            data-rate-limited={objectState === "rate-limited" || undefined}
            className="text-xs leading-relaxed text-text-muted"
            aria-live="polite"
          >
            {objectState === "rate-limited"
              ? tAuthErrors("rateLimited")
              : t("objectsError")}
          </p>
          <button
            type="button"
            data-testid="command-finder-objects-retry"
            onClick={() => {
              setObjectRetry((attempt) => attempt + 1);
              inputRef.current?.focus();
            }}
            className="inline-flex min-h-11 items-center text-support font-medium text-text-primary underline underline-offset-4 hover:text-text-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
          >
            {tErrorBoundary("retry")}
          </button>
        </div>
      )}
      {objectState === "ok" && objectResultCount > 0 && (
        <nav
          aria-label={t("objectsLabel")}
          data-testid="command-finder-objects"
        >
          <ul className="flex flex-col gap-2">
            {objectGroups.map((group) => (
              <li key={group.source} className="flex flex-col gap-1">
                <p className="font-mono text-meta uppercase tracking-label text-text-muted">
                  {t(`groups.${group.source}`)}
                </p>
                <ul className="flex flex-col gap-1">
                  {group.results.map((r) => (
                    <li key={r.id}>
                      <Link
                        href={r.href as "/dashboard"}
                        id={optionId(`object-${group.source}-${r.id}`)}
                        data-testid={`command-finder-object-${group.source}-${r.id}`}
                        data-active={selected?.key === `object-${group.source}-${r.id}` ? "true" : undefined}
                        className={rowClass + activeClass(`object-${group.source}-${r.id}`)}
                      >
                        <span className="min-w-0 truncate font-medium">
                          {r.label}
                        </span>
                        <span className="shrink-0 font-mono text-meta text-text-muted">
                          {t(`groups.${group.source}`)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {showNoResults && (
        <p
          data-testid="command-finder-no-results"
          className="text-xs leading-relaxed text-text-muted"
          aria-live="polite"
        >
          {t("noResults")}
        </p>
      )}
    </section>
  );
}
