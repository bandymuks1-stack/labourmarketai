"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

/** Only wraps an action the current workspace already offers. A pricing link
 * may point at a form, never pick its buyer, check a box or submit it. */
export function PricingPlanOption({
  code,
  title,
  children,
}: {
  code: string | null;
  title: string;
  children: ReactNode;
}) {
  const params = useSearchParams();
  const values = params?.getAll("plan");
  const pointed = !!code && values?.length === 1 && values[0] === code &&
    !params?.has("org") && !params?.has("billing");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const target = heading.current;
    if (!pointed || !target || window.location.hash) return;
    // Do not steal focus from someone already interacting with the account.
    if (document.activeElement !== document.body) return;
    target.focus({ preventScroll: true });
    const group = target.parentElement?.getBoundingClientRect();
    if (!group || group.top < 80 || group.bottom > window.innerHeight) {
      target.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }, [pointed]);

  return (
    <div
      role="group"
      aria-label={title}
      aria-current={pointed ? "true" : undefined}
      data-pricing-target={pointed ? code : undefined}
      className={`min-w-0 rounded-xl border p-3 sm:p-4 ${pointed
        ? "border-brand-blue bg-brand-blue/5 ring-1 ring-brand-blue"
        : "border-ink-500/50"}`}
    >
      <h3
        ref={heading}
        tabIndex={pointed ? -1 : undefined}
        className="mb-2 scroll-mt-24 text-base font-semibold leading-snug text-text-primary"
      >
        {pointed ? <span aria-hidden="true" className="me-2 text-brand-blue">→</span> : null}
        {title}
      </h3>
      {children}
    </div>
  );
}
