"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { ChatAction, ChatActionRow } from "@/components/app/conversation/chat/chat-action";
import { saveHoursReportFromChatAction, type HoursReportContext } from "@/lib/conversation/hours-report-chat";
import type { HoursReportDraft } from "@/lib/conversation/hours-report-statement";

/**
 * THE REPORT SCHEDULE THE SENTENCE ASKED FOR — check, change, save.
 *
 * How often, which day and at what time are filled in only when the sentence
 * said them; otherwise the person chooses, and until then nothing can be
 * saved. The recipients and time zone start from the saved schedule; one that
 * is on is shown, because saving replaces it. The consent line, the recipients
 * and the button are the timesheets form's, and nothing is saved before the
 * press.
 */

const FIELD =
  "min-h-11 rounded-control border border-ink-500 bg-ink-800 px-3 text-support text-text-primary disabled:opacity-60";
const FREQUENCIES = ["daily", "weekly", "monthly"] as const;

export function HoursReportScheduleAction({
  draft,
  context,
}: {
  draft: HoursReportDraft;
  context: HoursReportContext;
}) {
  const { labels, organizations } = context;
  const tLeave = useTranslations("conversation.leave");
  const [pending, start] = useTransition();
  const settingsFor = (id: string) => {
    const org = organizations.find((o) => o.id === id) ?? organizations[0];
    const { saved, templates } = org;
    return {
      organizationId: org.id,
      // A missing saved template is not consent to switch recipients.
      definitionId: saved ? saved.definitionId : (templates[0]?.id ?? ""),
      timeZone: saved?.timeZone ?? context.timeZone,
    };
  };
  const [form, setForm] = useState(() => ({
    ...settingsFor(context.defaultOrganizationId),
    frequency: draft.frequency ?? "",
    weekday: draft.weekday ?? 0,
    localTime: draft.localTime ?? "",
  }));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const organization = organizations.find((o) => o.id === form.organizationId);
  const templates = organization?.templates ?? [];
  const active = organization?.saved?.active;
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));

  const recipients = templates.find((d) => d.id === form.definitionId);
  const complete =
    recipients !== undefined &&
    form.frequency !== "" &&
    (form.frequency !== "weekly" || form.weekday > 0) &&
    form.localTime !== "" &&
    form.timeZone.trim() !== "";

  function save() {
    if (!complete || pending) return;
    start(async () => {
      try {
        // The weekday is stored with every frequency and used only weekly.
        setResult(await saveHoursReportFromChatAction({ ...form, weekday: form.weekday || 1 }));
      } catch {
        setResult({ ok: false, text: labels.unconfirmed });
      }
    });
  }

  if (dismissed) return null;
  if (result?.ok) {
    return (
      <p
        role="status"
        className="max-w-xl rounded-card border border-state-success/40 bg-state-success/5 px-4 py-3 text-support text-state-success"
        data-testid="conversation-hours-report-done"
      >
        {result.text}
      </p>
    );
  }

  return (
    <div
      className="flex max-w-xl flex-col gap-3 rounded-card border border-ink-500 bg-ink-800/40 p-3"
      data-testid="conversation-hours-report"
    >
      <div className="flex flex-wrap items-end gap-2">
        {organizations.length > 1 ? (
          <label className="flex min-w-0 flex-col gap-1 text-meta text-text-muted">
            {labels.organization}
            <select
              value={form.organizationId}
              disabled={pending}
              onChange={(e) => set(settingsFor(e.target.value))}
              className={FIELD}
              data-testid="conversation-hours-report-organization"
            >
              {organizations.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <p className="w-full text-basis font-semibold text-text-primary">{organizations[0].name}</p>
        )}
        {active ? (
          <p className="w-full text-support text-text-primary" data-testid="conversation-hours-report-active">
            {active}
          </p>
        ) : null}
        {templates.length > 0 ? (
          <>
            <label className="flex flex-col gap-1 text-meta text-text-muted">
              {labels.frequency}
              <select
                value={form.frequency}
                disabled={pending}
                onChange={(e) => set({ frequency: e.target.value as typeof form.frequency })}
                className={FIELD}
                data-testid="conversation-hours-report-frequency"
              >
                {form.frequency ? null : <option value="">—</option>}
                {FREQUENCIES.map((f) => (
                  <option key={f} value={f}>
                    {labels[f]}
                  </option>
                ))}
              </select>
            </label>
            {form.frequency === "weekly" ? (
              <label className="flex flex-col gap-1 text-meta text-text-muted">
                {labels.weekday}
                <select
                  value={form.weekday}
                  disabled={pending}
                  onChange={(e) => set({ weekday: Number(e.target.value) })}
                  className={FIELD}
                  data-testid="conversation-hours-report-weekday"
                >
                  {form.weekday ? null : <option value={0}>—</option>}
                  {context.weekdays.map((name, i) => (
                    <option key={name} value={i + 1}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="flex flex-col gap-1 text-meta text-text-muted">
              {labels.time}
              <input
                type="time"
                value={form.localTime}
                disabled={pending}
                onChange={(e) => set({ localTime: e.target.value })}
                className={FIELD}
                data-testid="conversation-hours-report-time"
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-meta text-text-muted">
              {labels.zone}
              <input
                value={form.timeZone}
                maxLength={64}
                disabled={pending}
                onChange={(e) => set({ timeZone: e.target.value })}
                className={FIELD}
              />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-meta text-text-muted">
              {labels.recipients}
              <select
                value={recipients?.id ?? ""}
                disabled={pending}
                onChange={(e) => set({ definitionId: e.target.value })}
                className={FIELD}
                data-testid="conversation-hours-report-recipients"
              >
                {!recipients && <option value="">{labels.selectTemplate}</option>}
                {templates.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : null}
      </div>
      <p className="text-support text-text-secondary" data-testid="conversation-hours-report-note">
        {templates.length > 0 ? labels.consent : labels.noTemplate}
      </p>
      <ChatActionRow>
        {templates.length > 0 ? (
          <ChatAction
            tone="primary"
            loading={pending}
            disabled={!complete}
            onClick={save}
            testId="conversation-hours-report-save"
          >
            {labels.save}
          </ChatAction>
        ) : null}
        <ChatAction onClick={() => setDismissed(true)} disabled={pending} testId="conversation-hours-report-later">
          {tLeave("later")}
        </ChatAction>
      </ChatActionRow>
      {result ? (
        <p className="text-support text-state-danger" role="alert">
          {result.text}
        </p>
      ) : null}
    </div>
  );
}
