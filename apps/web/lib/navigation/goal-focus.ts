/** The opener belongs to the current browser entry, including after a document is discarded. */
export function rememberGoalOpener(id: string, location: "home" | "menu" | "menu-group" | "menu-area", page?: number) {
  window.history.replaceState({ ...window.history.state, goalOpener: { id, location, page } }, "");
}

export function focusWhenRendered(find: () => HTMLElement | undefined) {
  const changes = new MutationObserver(restore);
  const timeout = window.setTimeout(stop, 4000);
  const frame = requestAnimationFrame(restore);

  function stop() {
    changes.disconnect();
    window.clearTimeout(timeout);
    cancelAnimationFrame(frame);
  }

  function restore() {
    const target = find();
    if (!target) return;
    stop();
    target.focus({ preventScroll: true });
  }

  changes.observe(document.body, { childList: true, subtree: true });
  return stop;
}
