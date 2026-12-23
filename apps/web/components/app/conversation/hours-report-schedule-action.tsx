"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { ChatAction, ChatActionRow } from "@/components/app/conversation/chat/chat-action";
import { saveHoursReportFromChatAction, type HoursReportContext } from "@/lib/conversation/hours-report-chat";
import type { HoursReportDraft } from "@/lib/conversation/hours-report-statement";

/**
 * THE REPORT SCHEDULE THE SENTENCE ASKED FOR — check, change, save.
 *
 * What the sentence said is filled in; the rest is the person's saved setting
 * or the form's own default. The consent line, the recipients and the button
 * are the timesheets form's, and nothing is saved before the press.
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
      definitionId: templates.find((d) => d.id === saved?.definitionId)?.id ?? templates[0]?.id ?? "",
      frequency: draft.frequency ?? saved?.frequency ?? "weekly",
      weekday: draft.weekday ?? saved?.weekday ?? 1,
      localTime: draft.localTime ?? saved?.localTime ?? "09:00",
      timeZone: saved?.timeZone ?? context.timeZone,
    };
  };
  const [form, setForm] = useState(() => settingsFor(context.defaultOrganizationId));
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [dismissed, setDismissed] = useState(false);

  const templates = organizations.find((o) => o.id === form.organizationId)?.templates ?? [];
  const set = (change: Partial<typeof form>) => setForm((f) => ({ ...f, ...change }));

  function save() {
    start(async () => {
      try {
        setResult(await saveHoursReportFromChatAction(form));
      } catch {
        setResult({ ok: false, text: labels.error });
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
              onChange={(e) => setForm(settingsFor(e.target.value))}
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
        {templates.length > 0 ? (
          <>
            <label className="flex flex-col gap-1 text-meta text-text-muted">
              {labels.frequency}
              <select
                value={form.frequency}
                disabled={pending}
                onChange={(e) => set({ frequency: e.target.value as (typeof FREQUENCIES)[number] })}
                className={FIELD}
                data-testid="conversation-hours-report-frequency"
              >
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
                value={form.definitionId}
                disabled={pending}
                onChange={(e) => set({ definitionId: e.target.value })}
                className={FIELD}
                data-testid="conversation-hours-report-recipients"
              >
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
            disabled={!form.localTime || !form.timeZone.trim()}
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
