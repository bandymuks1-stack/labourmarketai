/**
 * BACK BEFORE THE ROUTER IS READY (#3908 review, the case #3850 fixed).
 *
 * The dashboard's menu entries are client navigations, so their history
 * entries belong to the router. If the person reloads a screen and presses
 * Back at once, the browser may traverse to such an entry inside the SAME
 * document while the page is still hydrating. The router listens to
 * `popstate` only from its own effect, after hydration: an earlier `popstate`
 * is lost, the address bar shows the previous screen and the page keeps the
 * current one.
 *
 * Back can also arrive before a streamed <head> is parsed. On a dashboard
 * reload the navigation entry still names the requested category, even if
 * Back already restored the menu URL and router state. Reload that menu once.
 *
 * This script runs in <head>, before any application module. It remembers the
 * browser's own `history.pushState`; the router replaces it in the same
 * effect that subscribes to `popstate`. So "pushState is still the native one"
 * means "nobody is listening yet". A router entry (`state.__NA`, the router's
 * own marker) reached in that window is loaded as a document instead: the
 * person lands on the previous screen, exactly as with a full page load.
 * Once the router is ready the script does nothing; a non-router entry (a
 * hash change, `state` null) is never touched.
 *
 * Plain ES2015, no build step, like the shims beside it. `w` is the window,
 * passed in so a test can run the script against its own object.
 */
export const EARLY_BACK_GUARD_SCRIPT = `(function (w) {
  var h = w.history;
  if (!h || !w.addEventListener) return;
  var entry = w.performance && w.performance.getEntriesByType &&
    w.performance.getEntriesByType("navigation")[0];
  if (entry && entry.type === "reload" && h.state && h.state.__NA && w.URL && w.URLSearchParams) {
    var loaded = new w.URL(entry.name);
    var current = new w.URL(w.location.href);
    var category = loaded.searchParams.get("category");
    if (loaded.origin === current.origin && loaded.pathname === current.pathname &&
        current.pathname.endsWith("/dashboard") && category && category !== "menu" &&
        current.searchParams.get("category") === "menu") {
      w.location.reload();
      return;
    }
  }
  var nativePush = h.pushState;
  w.addEventListener("popstate", function (event) {
    if (h.pushState !== nativePush) return;
    var state = event && event.state;
    if (!state || !state.__NA) return;
    w.location.reload();
  });
})(window);`;
