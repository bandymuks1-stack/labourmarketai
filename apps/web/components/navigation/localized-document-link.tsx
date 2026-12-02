import type { ComponentPropsWithRef } from "react";
import { useLocale } from "next-intl";
import { getPathname } from "@/lib/i18n/navigation";

/** A document entry lets browser Back restore the previous screen before the reloaded page hydrates. */
export function LocalizedDocumentLink({ href, ...rest }: ComponentPropsWithRef<"a"> & { href: string }) {
  const locale = useLocale();
  return <a {...rest} href={getPathname({ href, locale })} />;
}
