import { describe, expect, it, vi } from "vitest";
import { captureFieldTranscript } from "@/components/app/voice/local-dictation-button";
import { watchDictationField } from "@/components/app/voice/local-dictation-field";

function mount(initial = "Manual", maxLength = 120) {
  const page = { location: { href: "https://example.test/a" }, defaultView: new EventTarget(), getElementById: vi.fn() };
  const details = Object.assign(new EventTarget(), { open: true });
  const form = new EventTarget();
  const field = Object.assign(new EventTarget(), {
    id: "draft", value: initial, ownerDocument: page, form, isConnected: true,
    disabled: false, readOnly: false, maxLength, closest: () => details,
  });
  page.getElementById.mockReturnValue(field);
  const cancel = vi.fn(() => session.close());
  const session = watchDictationField(field as unknown as HTMLInputElement, cancel);
  return { page, form, details, field, cancel, session };
}

describe("dictating into an existing text field", () => {
  it("appends only a completed local result and never submits the search", () => {
    const { field, form, session } = mount();
    const submit = vi.fn();
    form.addEventListener("submit", submit);
    session.apply("   title.  ");
    session.apply("duplicate");
    expect(field.value).toBe("Manual title.");
    expect(submit).not.toHaveBeenCalled();
  });

  it("updates a React-controlled draft once, preserving existing whitespace", () => {
    const { field, session } = mount("Earlier line.\n");
    const update = vi.fn();
    session.apply("Нове речення.", update);
    session.apply("again", update);
    expect(update).toHaveBeenCalledExactlyOnceWith("Earlier line.\nНове речення.");
    expect(field.value).toBe("Earlier line.\n");
  });

  it("keeps the existing draft and exposes overflow for copying", () => {
    const { field, session } = mount("Manual", 7);
    expect(session.apply("longer")).toBe("too-long");
    expect(field.value).toBe("Manual");
  });

  it("drops a stale result after editing even if the user reverts the draft", () => {
    const { field, cancel, session } = mount();
    field.value = "changed";
    field.dispatchEvent(new Event("input"));
    field.value = "Manual";
    session.apply("late");
    expect(cancel).toHaveBeenCalledOnce();
    expect(field.value).toBe("Manual");
  });

  it.each(["submit", "details closed", "page hidden", "new destination", "replaced", "unmounted", "changed draft", "read-only", "disabled"] as const)(
    "keeps the old transcript out of another draft after %s", (reason) => {
      const { field, details, page, form, session } = mount();
      switch (reason) {
        case "submit": form.dispatchEvent(new Event("submit")); break;
        case "details closed": details.open = false; details.dispatchEvent(new Event("toggle")); break;
        case "page hidden": page.defaultView.dispatchEvent(new Event("pagehide")); break;
        case "new destination": page.location.href += "?org=another"; break;
        case "replaced": page.getElementById.mockReturnValue(null); break;
        case "unmounted": field.isConnected = false; break;
        case "changed draft": field.value = "New draft"; break;
        case "read-only": field.readOnly = true; break;
        case "disabled": field.disabled = true; break;
      }
      const update = vi.fn();
      session.apply("late", update);
      expect(update).not.toHaveBeenCalled();
      expect(field.value).toBe(reason === "changed draft" ? "New draft" : "Manual");
    },
  );
});

describe("interrupted field recognition", () => {
  it.each(["audio-capture", "timeout"])("recovers selectable local text on %s without writing or submitting", (error) => {
    const { field, form } = mount();
    const submit = vi.fn();
    form.addEventListener("submit", submit);
    const change = vi.fn();
    const show = vi.fn();
    const recording = captureFieldTranscript(field as unknown as HTMLInputElement, change, show, vi.fn());
    recording.onTranscript("Recognized before interruption.");
    recording.onEnd({ text: "", error });
    expect(show).toHaveBeenLastCalledWith({ kind: "partial", text: "Recognized before interruption." });
    expect(field.value).toBe("Manual");
    expect(change).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    recording.close();
  });

  it.each(["aborted", "new destination", "replaced field", "discarded capture"])("suppresses late private text after %s", (reason) => {
    const { field, page } = mount();
    const show = vi.fn();
    const recording = captureFieldTranscript(field as unknown as HTMLInputElement, undefined, show, vi.fn());
    recording.onTranscript("Private partial");
    show.mockClear();
    if (reason === "new destination") page.location.href += "?org=another";
    if (reason === "replaced field") page.getElementById.mockReturnValue(null);
    if (reason === "discarded capture") recording.close();
    recording.onEnd({ text: "Private final", error: reason === "aborted" ? "aborted" : "audio-capture" });
    expect(show.mock.calls.flat().filter(Boolean)).toEqual([]);
    expect(field.value).toBe("Manual");
    recording.close();
  });
});
