"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/Button";
import { turnOnPersonProfileAction } from "@/lib/profile/person-identity-actions";

/**
 * The non-person notice's one way out. Pending while the role is added; a
 * refused write says so in place (role="alert") instead of looking done. On
 * success the action's layout revalidation re-renders the page as the
 * person's own profile, so the notice itself disappears.
 */
export function TurnOnPersonProfileButton({
  label,
  failedLabel,
}: {
  label: string;
  failedLabel: string;
}) {
  const [pending, start] = useTransition();
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex flex-col gap-1">
      <Button
        type="button"
        variant="primary"
        size="sm"
        className="min-h-11 w-fit"
        loading={pending}
        disabled={pending}
        aria-busy={pending || undefined}
        data-testid="profile-identity-turn-on-person"
        onClick={() =>
          start(async () => {
            setFailed(false);
            try {
              await turnOnPersonProfileAction();
            } catch {
              setFailed(true);
            }
          })
        }
      >
        {label}
      </Button>
      {failed ? (
        <p role="alert" className="text-xs text-state-danger" data-testid="profile-identity-turn-on-failed">
          {failedLabel}
        </p>
      ) : null}
    </div>
  );
}
