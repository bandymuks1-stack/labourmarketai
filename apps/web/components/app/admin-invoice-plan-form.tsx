"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  setOrganizationInvoicePlanAction,
  type InvoicePlanOrganization,
} from "@/lib/admin/billing-actions";
import { LAST_DATE } from "@/lib/time/last-date";

const FIELD = "rounded-md border border-ink-500 bg-ink-900 px-2 py-1 text-xs text-text-primary";
const LABEL = "flex flex-col gap-1 text-meta text-text-muted";

/** The plan of an organization that pays by invoice: give it until a date, or end it. */
export function AdminInvoicePlanForm({
  locale,
  organizations,
  plans,
  labels,
}: {
  locale: string;
  organizations: InvoicePlanOrganization[];
  plans: { key: string; name: string }[];
  labels: {
    organization: string;
    plan: string;
    until: string;
    invoice: string;
    grant: string;
    end: string;
    saving: string;
    done: string;
    error: string;
    refusal: Record<string, string>;
  };
}) {
  const router = useRouter();
  const [organizationId, setOrganizationId] = useState("");
  const [planKey, setPlanKey] = useState(plans[0]?.key ?? "");
  const [validUntil, setValidUntil] = useState("");
  const [invoice, setInvoice] = useState("");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const held = organizations.find((o) => o.id === organizationId && o.planKey);
  const planName = (key: string | null) => plans.find((p) => p.key === key)?.name ?? null;
  const heldPlan = held ? planName(held.planKey) : null;

  function save(end: boolean) {
    setResult(null);
    startTransition(async () => {
      const res = await setOrganizationInvoicePlanAction({
        locale,
        organizationId,
        planKey: end && held?.planKey ? held.planKey : planKey,
        validUntil: end ? null : validUntil,
        invoiceReference: invoice,
      });
      setResult(res.ok ? { ok: true, text: labels.done } : { ok: false, text: labels.refusal[res.reason] ?? labels.error });
      if (res.ok) router.refresh();
    });
  }

  return (
    <form
      className="card-border flex flex-col gap-3 p-4"
      data-testid="admin-invoice-plan"
      onSubmit={(e) => {
        e.preventDefault();
        save(false);
      }}
    >
      <div className="flex flex-wrap gap-3">
        <label className={`${LABEL} min-w-0 flex-1 basis-56`}>
          {labels.organization}
          <select required value={organizationId} onChange={(e) => {
              setOrganizationId(e.target.value);
              // Extending starts from the plan it holds, not from the first one.
              const own = organizations.find((o) => o.id === e.target.value)?.planKey;
              if (own) setPlanKey(own);
            }} className={`${FIELD} w-full`}>
            <option value="" />
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {/* Plan and end date in the list: what to renew is seen without opening each one. */}
                {[o.name, planName(o.planKey), o.validUntil?.slice(0, 10)].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          {labels.plan}
          <select value={planKey} onChange={(e) => setPlanKey(e.target.value)} className={FIELD}>
            {plans.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          {labels.until}
          <input required type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} max={LAST_DATE} className={FIELD} />
        </label>
        <label className={LABEL}>
          {labels.invoice}
          <input required maxLength={64} value={invoice} onChange={(e) => setInvoice(e.target.value)} className={FIELD} />
        </label>
      </div>
      {heldPlan && held?.validUntil ? (
        <p className="text-sm text-text-primary" data-testid="admin-invoice-plan-current">
          {heldPlan} · {held.validUntil.slice(0, 10)}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md border border-state-success/50 px-3 py-1 text-xs text-state-success hover:bg-state-success/10 disabled:opacity-50"
        >
          {pending ? labels.saving : labels.grant}
        </button>
        {held ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => save(true)}
            className="rounded-md border border-ink-500 px-3 py-1 text-xs text-text-secondary hover:bg-ink-700 disabled:opacity-50"
          >
            {labels.end}
          </button>
        ) : null}
        {result ? (
          <span role="status" className={`text-meta ${result.ok ? "text-state-success" : "text-state-danger"}`}>
            {result.text}
          </span>
        ) : null}
      </div>
    </form>
  );
}
