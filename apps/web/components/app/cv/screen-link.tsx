import type { ReactNode } from "react";

import { Link } from "@/lib/i18n/navigation";

/**
 * A LINK ON A PAGE THAT IS ALSO PRINTED. The screen gets the link; paper gets
 * the same words without an address. A browser writes every visible link into
 * the PDF as a pressable address whatever its style, and the person's own
 * editors, records and filing days are not for whoever receives the CV.
 */
export function ScreenLink({
  href,
  raw = false,
  className = "",
  paperClassName = "print:inline",
  children,
  ...rest
}: {
  readonly href: string;
  /** The address already names its locale, or is an anchor of this page. */
  readonly raw?: boolean;
  readonly className?: string;
  /** How the words stand on paper; a `print:` display class, always. */
  readonly paperClassName?: string;
  readonly children: ReactNode;
  readonly prefetch?: false;
  readonly "aria-label"?: string;
  readonly "data-testid"?: string;
}) {
  const screen = `${className} print:hidden`.trim();
  const { prefetch, ...attributes } = rest;
  return (
    <>
      {raw ? (
        <a href={href} className={screen} {...attributes}>
          {children}
        </a>
      ) : (
        <Link href={href as "/cv"} prefetch={prefetch} className={screen} {...attributes}>
          {children}
        </Link>
      )}
      <span className={`hidden ${paperClassName}`}>{children}</span>
    </>
  );
}
