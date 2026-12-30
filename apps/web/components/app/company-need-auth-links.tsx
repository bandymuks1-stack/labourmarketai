"use client";

import { useState, type MouseEvent } from "react";
import { InlineConfirmBar } from "@/components/ui/InlineConfirm";
import { saveNeedText } from "@/lib/staffing/company-need-return-draft";

import { buttonLinkClassName } from "@/components/ui/Button";
import { companyNeedReturnPath } from "@/lib/staffing/company-need-prefill";

type Door = "signup" | "login";

/**
 * Sign up / sign in from the public need form, and come back to it (employer
 * path P0 2026-11-15). Signing in mid-form used to land on the dashboard and
 * the typed need was gone.
 *
 * Plain links to the auth pages (a full-page boundary, like `AuthCtaLink`),
 * each with `next` = this form. Without JavaScript that is all they carry. With
 * it, only bounded selections and a reference to a tab draft travel.
 */
export function CompanyNeedAuthLinks({
  locale,
  signup,
  login,
  draftUnavailable,
  stay,
}: {
  locale: string;
  signup: string;
  login: string;
  draftUnavailable: string;
  stay: string;
}) {
  const [warning, setWarning] = useState<{ door: Door; target: string } | null>(null);
  const href = (door: Door, next: string) =>
    `/${locale}/auth/${door}?next=${encodeURIComponent(next)}`;

  // Never put free text into an href, even if tab storage is unavailable.
  const carry = (door: Door) => (event: MouseEvent<HTMLAnchorElement>) => {
    const form = document.querySelector<HTMLFormElement>('form[data-testid="company-need-form"]');
    if (!form) return;
    const data = new FormData(form);
    const read = (name: string) => {
      const value = data.get(name);
      return typeof value === "string" ? value : "";
    };
    const next = companyNeedReturnPath(locale, read, window.location.search);
    const saved = saveNeedText(read, next);
    event.currentTarget.href = href(door, saved ?? next);
    if (!saved) {
      event.preventDefault();
      setWarning({ door, target: href(door, next) });
    }
  };

  if (warning) {
    return (
      <InlineConfirmBar
        question={draftUnavailable}
        confirmLabel={warning.door === "signup" ? signup : login}
        cancelLabel={stay}
        testId="need-draft-unavailable"
        onCancel={() => {
          setWarning(null);
          requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-testid="need-bridge-' + warning.door + '"]')?.focus());
        }}
        onConfirm={() => window.location.assign(warning.target)}
      />
    );
  }
  const plain = `/${locale}/company-need`;
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <a
        href={href("signup", plain)}
        onClick={carry("signup")}
        onAuxClick={carry("signup")}
        className={buttonLinkClassName()}
        data-testid="need-bridge-signup"
      >
        {signup} →
      </a>
      <a
        href={href("login", plain)}
        onClick={carry("login")}
        onAuxClick={carry("login")}
        className={buttonLinkClassName("secondary")}
        data-testid="need-bridge-login"
      >
        {login}
      </a>
    </div>
  );
}
