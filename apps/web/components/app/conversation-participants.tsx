"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Link } from "@/lib/i18n/navigation";
import { addConversationParticipants, removeConversationParticipant } from "@/lib/communication/actions";

type Participant = { profileId: string; name: string | null; isSelf: boolean; isCreator: boolean };
type Candidate = { profileId: string; name: string };

const ERROR_KEYS: Record<string, "notAuthorized" | "noPermission" | "cap" | "failed"> = {
  not_authorized: "notAuthorized",
  no_permission: "noPermission",
  participant_cap: "cap",
};

function PersonName({ name, href, className }: { name: string; href?: string; className: string }) {
  if (!href) return <span className={className}>{name}</span>;
  return (
    <Link
      href={href as "/dashboard"}
      className={`${className} inline-flex min-h-11 min-w-0 items-center [overflow-wrap:anywhere] underline-offset-4 hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue`}
      data-testid="conversation-participant-open"
    >
      {name}
    </Link>
  );
}

/**
 * The thread's participants, for the creator or a platform admin only (the
 * page renders it for no one else). Add = the server's contact-gated path;
 * remove = the existing revoke RPC. Both are decided again on the server.
 */
export function ConversationParticipants({
  conversationId,
  locale,
  participants,
  former = [],
  candidates,
  personHrefs = {},
}: {
  conversationId: string;
  locale: string;
  participants: Participant[];
  /** Removed participants (row kept): each can be added again. */
  former?: Participant[];
  candidates: Candidate[];
  /** Profile id → that person's page, only where the viewer may open it. */
  personHrefs?: Readonly<Record<string, string>>;
}) {
  const t = useTranslations("communication.participants");
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [selected, setSelected] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function fail(code: string) {
    setError(t(`errors.${ERROR_KEYS[code] ?? "failed"}`));
  }

  function add(profileId: string) {
    setError(null);
    startTransition(async () => {
      const r = await addConversationParticipants({ conversationId, participantProfileIds: [profileId], locale });
      if (!r.ok) return fail(r.code);
      setSelected("");
      router.refresh();
    });
  }

  function onAdd() {
    if (selected) add(selected);
  }

  function onRemove(profileId: string) {
    setError(null);
    startTransition(async () => {
      const r = await removeConversationParticipant({ conversationId, profileId, locale });
      setConfirming(null);
      if (!r.ok) return fail(r.code);
      router.refresh();
    });
  }

  return (
    <section className="card-border p-3 text-xs" data-testid="conversation-participants" aria-label={t("title")}>
      <h2 className="mb-2 font-mono text-meta uppercase tracking-label text-text-muted">
        {t("title")} · {participants.length}
      </h2>
      <ul className="flex flex-col gap-1">
        {participants.map((p) => (
          <li
            key={p.profileId}
            className="flex items-center justify-between gap-2"
            data-testid="conversation-participant"
            data-profile-id={p.profileId}
          >
            <PersonName
              name={p.isSelf ? t("you") : (p.name ?? t("unnamed"))}
              href={personHrefs[p.profileId]}
              className="text-text-secondary"
            />
            {!p.isSelf && !p.isCreator &&
              (confirming === p.profileId ? (
                <span className="flex gap-2">
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => onRemove(p.profileId)}
                    className="min-h-11 text-state-danger hover:underline disabled:opacity-50"
                    data-testid="conversation-participant-remove-confirm"
                  >
                    {t("confirmRemove")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => setConfirming(null)}
                    className="min-h-11 text-text-muted hover:underline"
                  >
                    {t("cancel")}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => setConfirming(p.profileId)}
                  className="min-h-11 text-text-muted hover:text-state-danger disabled:opacity-50"
                  data-testid="conversation-participant-remove"
                >
                  {t("remove")}
                </button>
              ))}
          </li>
        ))}
      </ul>
      {former.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1 border-t border-ink-600/40 pt-2">
          {former.map((p) => (
            <li
              key={p.profileId}
              className="flex items-center justify-between gap-2"
              data-testid="conversation-participant-former"
              data-profile-id={p.profileId}
            >
              <PersonName
                name={p.name ?? t("unnamed")}
                href={personHrefs[p.profileId]}
                className="text-text-muted line-through"
              />
              <button
                type="button"
                disabled={pending}
                onClick={() => add(p.profileId)}
                className="text-brand-blue hover:underline disabled:opacity-50"
                data-testid="conversation-participant-readd"
              >
                {t("readd")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {(candidates.length > 0 || former.length > 0) && (
        <p className="mt-2 text-text-muted">{t("historyNote")}</p>
      )}
      {candidates.length > 0 && (
        <div className="mt-3 flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              disabled={pending}
              aria-label={t("addLabel")}
              className="min-w-0 flex-1 rounded-md border border-ink-600 bg-transparent px-2 py-1 text-text-primary"
              data-testid="conversation-participant-candidate"
            >
              <option value="">{t("choose")}</option>
              {candidates.map((c) => (
                <option key={c.profileId} value={c.profileId}>
                  {c.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onAdd}
              disabled={pending || !selected}
              className="rounded-md border border-brand-blue/40 px-3 py-1 font-mono text-meta uppercase tracking-label text-brand-blue hover:border-brand-blue disabled:opacity-50"
              data-testid="conversation-participant-add"
            >
              {t("add")}
            </button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-state-danger" data-testid="conversation-participants-error">
          {error}
        </p>
      )}
    </section>
  );
}
