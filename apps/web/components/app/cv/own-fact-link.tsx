import type { ComponentProps } from "react";

import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * A fact on the person's OWN CV as the door to where it is kept or recorded.
 * On paper it is the same plain text as before: no underline, no extra height.
 */
export function OwnFactLink({
  href,
  className,
  stack = false,
  ...rest
}: Omit<ComponentProps<typeof Link>, "href"> & {
  readonly href: string;
  /** Lines under each other, as on a skill chip. */
  readonly stack?: boolean;
}) {
  return (
    <Link
      href={href as "/dashboard"}
      prefetch={false}
      className={cn(
        stack ? "flex-col items-start justify-center" : "items-center",
        className?.includes("rounded") ? null : "rounded-control",
        "inline-flex min-h-11 min-w-0 underline-offset-4 transition-colors hover:text-brand-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue print:min-h-0 print:no-underline",
        className,
      )}
      {...rest}
    />
  );
}
