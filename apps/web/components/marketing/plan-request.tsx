"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";

import { TrackedCta } from "@/components/app/tracked-cta";
import { Button } from "@/components/ui/Button";
import { submitRequestDoorAction, type RequestDoorResult } from "@/lib/staffing/request-door-actions";
import type { OrderPlanSlug } from "@/lib/staffing/request-doors";

export type PlanRequestLabels = {
  readonly company: string;
  readonly email: string;
  readonly phone: string;
  readonly optional: string;
  readonly country: string;
  readonly countryChoose: string;
  readonly send: string;
  readonly sending: string;
  readonly receivedTitle: string;
  readonly receivedBody: string;
  readonly invalid: string;
  readonly limited: string;
  readonly unavailable: string;
  readonly close: string;
  readonly signUp: string;
};

const FIELD =
  "w-full min-h-11 rounded-md border border-border-default bg-surface-1 px-3 py-2 text-sm text-text-primary outline-none focus:border-brand-blue";
const LABEL = "flex flex-col gap-1 text-xs font-medium text-text-secondary";

/**
 * The paid card's button while online payment is closed, and its second action (pay by
 * invoice) once the card can be ordered online. It opens the order request in
 * the card itself: the company and a contact, sent with the plan through the existing
 * request intake
 * (lib/staffing/request-doors.ts, `planOrderIntake`). `onSubmit`, not a form `action`:
 * React resets a form after an action, and a failed send must keep what was typed.
 */
export function PlanRequest({
  plan,
  trigger,
  labels,
  countries,
  notice,
  signUpHref,
  secondary = false,
}: {
  plan: OrderPlanSlug;
  trigger: string;
  labels: PlanRequestLabels;
  countries: readonly { readonly code: string; readonly label: string }[];
  notice: ReactNode;
  /** The card's own sign-up door: the plan is given to an organization account. */
  signUpHref: string;
  secondary?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<RequestDoorResult | null>(null);
  const [pending, start] = useTransition();
  const openedAt = useRef(0);
  const firstRef = useRef<HTMLInputElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  // The button gives way to the form and back, so focus follows it both ways.
  const moved = useRef(false);
  useEffect(() => {
    if (open) firstRef.current?.focus();
    else if (moved.current) openRef.current?.focus();
    moved.current = open;
  }, [open]);
  // The answer replaces the form that held focus.
  const receivedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (result === "received") receivedRef.current?.focus();
  }, [result]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    data.set("started", String(openedAt.current));
    start(async () => {
      let answer: RequestDoorResult;
      try {
        answer = await submitRequestDoorAction(data);
      } catch {
        answer = "unavailable";
      }
      setResult(answer);
    });
  }

  const problem =
    result === "invalid" ? labels.invalid : result === "limited" ? labels.limited : result === "unavailable" ? labels.unavailable : null;

  if (!open) {
    return (
      <Button
        ref={openRef}
        type="button"
        variant={secondary ? "ghost" : "primary"}
        className="min-h-11 w-full rounded-xl"
        aria-expanded={false}
        data-testid={`plan-request-open-${plan}`}
        onClick={() => {
          openedAt.current = Date.now();
          setResult(null);
          setOpen(true);
        }}
      >
        {trigger}
      </Button>
    );
  }

  if (result === "received") {
    return (
      <div ref={receivedRef} tabIndex={-1} role="status" className="outline-none" data-testid="plan-request-received">
        <p className="font-display text-base font-semibold text-text-primary">{labels.receivedTitle}</p>
        <p className="mt-1 text-sm leading-relaxed text-text-secondary">{labels.receivedBody}</p>
        <TrackedCta
          href={signUpHref}
          ctaId="pricing_plan_request_signup"
          audience="companies"
          className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-brand-blue hover:underline"
          data-testid="plan-request-signup"
        >
          {labels.signUp}
        </TrackedCta>
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-3 border-t border-ink-600 pt-4"
      aria-labelledby={`${id}-title`}
      data-testid="plan-request-form"
    >
      <p id={`${id}-title`} className="font-display text-base font-semibold text-text-primary">
        {trigger}
      </p>
      <input type="hidden" name="door" value="plan" />
      <input type="hidden" name="plan" value={plan} />
      {/* Left empty by a person: out of sight, out of the tab order, not autofilled. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
      <label className={LABEL}>
        {labels.company}
        <input
          ref={firstRef}
          name="name"
          required
          minLength={2}
          maxLength={200}
          autoComplete="organization"
          className={FIELD}
        />
      </label>
      <label className={LABEL}>
        {labels.email}
        <input name="email" type="email" required maxLength={254} autoComplete="email" className={FIELD} />
      </label>
      <label className={LABEL}>
        <span>
          {labels.phone} <span className="font-normal text-text-muted">({labels.optional})</span>
        </span>
        <input name="phone" type="tel" maxLength={40} autoComplete="tel" className={FIELD} />
      </label>
      <label className={LABEL}>
        {labels.country}
        <select name="country" required defaultValue="" className={FIELD}>
          <option value="" disabled>
            {labels.countryChoose}
          </option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs leading-relaxed text-text-muted">{notice}</p>
      {problem ? (
        <p role="alert" className="text-sm text-state-danger" data-testid="plan-request-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" className="min-h-11 flex-auto" disabled={pending} data-testid="plan-request-send">
          {pending ? labels.sending : labels.send}
        </Button>
        <Button type="button" variant="secondary" size="sm" className="min-h-11" disabled={pending} onClick={() => setOpen(false)}>
          {labels.close}
        </Button>
      </div>
    </form>
  );
}
