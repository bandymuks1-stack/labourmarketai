"use client";

import { useLayoutEffect, type RefObject } from "react";

/**
 * WHAT A SIGN-IN FORM ALREADY HOLDS WHEN REACT ATTACHES.
 *
 * The form is in the server HTML, so a person (or a password manager) can
 * fill it before React attaches. React keeps that text in the field but its
 * state is still "", and the next re-render would write "" back. This takes
 * what is already in the fields, once, before any re-render.
 *
 * The page-wide early script (lib/compat/early-input-script.ts) does this for
 * every other field but never reads a password, so a form with a password uses
 * this. One mechanism for all of them: sign-in and sign-up.
 */
export function useTypedEarly(
  ...fields: ReadonlyArray<readonly [field: RefObject<HTMLInputElement | null>, take: (typed: string) => void]>
): void {
  useLayoutEffect(() => {
    for (const [field, take] of fields) {
      const typed = field.current?.value;
      if (typed) take(typed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when React attaches
  }, []);
}
