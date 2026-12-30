type TextField = HTMLInputElement | HTMLTextAreaElement;

/** Capture one actual field, draft and destination before microphone access.
 * A manual edit, submission or departure invalidates the pending recording. */
export function watchDictationField(field: TextField, cancel: () => void) {
  const page = field.ownerDocument;
  const href = page.location.href;
  const initial = field.value;
  const events = new AbortController();
  const options = { signal: events.signal };
  field.addEventListener("input", cancel, options);
  field.form?.addEventListener("submit", cancel, { ...options, capture: true });
  const details = field.closest("details");
  details?.addEventListener("toggle", () => { if (!details.open) cancel(); }, options);
  page.defaultView?.addEventListener("pagehide", cancel, options);
  return {
    close: () => events.abort(),
    apply(text: string, onChange?: (next: string) => void) {
      if (events.signal.aborted || page.location.href !== href || !field.isConnected ||
          page.getElementById(field.id) !== field || field.value !== initial ||
          field.disabled || field.readOnly || (details && !details.open)) return;
      events.abort();
      const phrase = text.trim();
      if (!phrase) return;
      const next = initial + (initial && !/\s$/u.test(initial) ? " " : "") + phrase;
      if (field.maxLength >= 0 && next.length > field.maxLength) return "too-long";
      if (onChange) onChange(next);
      else field.value = next; // Plain HTML GET search field; submission stays with the person.
    },
  };
}
