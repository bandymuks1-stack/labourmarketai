/**
 * Where "this page in another language" lives, read from the page's own hreflang
 * alternates (absolute URLs, `/<locale>/...`). Pages whose path differs per
 * language — an answer has a translated slug — declare it there; without this the
 * switcher kept the current slug and landed on a 404. Returns the path WITHOUT
 * the locale prefix (what the locale-aware Link expects), or null when the page
 * declares no alternate for that locale, in which case the current path is kept.
 */
export function alternatePathFor(
  locale: string,
  alternates: ReadonlyArray<{ hreflang: string | null; href: string }>,
): string | null {
  const hit = alternates.find((a) => a.hreflang === locale);
  if (!hit) return null;
  let path: string;
  try {
    path = new URL(hit.href, "https://labourmarket.ai").pathname;
  } catch {
    return null;
  }
  const prefix = `/${locale}`;
  if (path === prefix) return "/";
  return path.startsWith(`${prefix}/`) ? path.slice(prefix.length) : null;
}

/**
 * Page families that exist in only SOME locales and have one parent page in
 * every locale. A worker guide is written in one content language (RU under
 * /ru, TR under /en) and lists only its own language cluster in hreflang, so
 * keeping its slug under another locale is a 404 (Codex review on #3178).
 */
const PARTIAL_CLUSTER_PARENTS: readonly string[] = ["/work-abroad"];

/**
 * Where the language switcher sends a reader who picks `locale` on the page
 * at `pathname` (locale-less): the page's own alternate when it declares one;
 * for a partial-cluster page without that locale, its parent page; otherwise
 * the same path, as before.
 */
export function localeSwitchPath(
  locale: string,
  alternates: ReadonlyArray<{ hreflang: string | null; href: string }>,
  pathname: string,
): string {
  const own = alternatePathFor(locale, alternates);
  if (own !== null) return own;
  if (alternates.length > 0) {
    // The page already lives under this locale (a Turkish guide under /en):
    // choosing that locale keeps the reader on it.
    const here = `/${locale}${pathname}`;
    const servedHere = alternates.some((a) => {
      try {
        return new URL(a.href, "https://labourmarket.ai").pathname === here;
      } catch {
        return false;
      }
    });
    if (servedHere) return pathname;
    for (const parent of PARTIAL_CLUSTER_PARENTS) {
      if (pathname.startsWith(`${parent}/`)) return parent;
    }
  }
  return pathname;
}
