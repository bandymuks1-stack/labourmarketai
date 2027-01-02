"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Languages, Mic, Square } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useBrowserDictation } from "@/lib/voice/browser-dictation";
import { DICTATION_LANGUAGES, localSpeechLanguage, type SpeechLanguageChoice } from "@/lib/voice/capture-model";
import { displayLanguageName } from "@/lib/i18n/language-name";

import { watchDictationField } from "./local-dictation-field";

type FieldProps = {
  fieldId: string;
  onChange?: (value: string) => void;
  language?: string;
};
type Preview = { kind: "live"; text: string } |
  { kind: "partial" | "overflow"; text: string; remaining: number | null; singleLine: boolean };

export function LocalDictationButton(props: FieldProps) {
  return <Suspense fallback={null}><RoutedField {...props} /></Suspense>;
}

function RoutedField(props: FieldProps) {
  const path = usePathname();
  const search = useSearchParams();
  // App Router can retain a form while switching workspaces on the same path.
  const key = JSON.stringify([props.fieldId, path, search?.toString()]);
  return <FieldDictation key={key} {...props} />;
}

/** Audio callbacks can arrive in the same tick, before React renders the partial. */
export function captureFieldTranscript(
  field: HTMLInputElement | HTMLTextAreaElement,
  onChange: FieldProps["onChange"],
  show: (preview: Preview | null) => void,
  cancel: () => void,
) {
  const capture = watchDictationField(field, cancel);
  const singleLine = field.tagName === "INPUT";
  const normalize = (text: string) => singleLine ? text.replace(/[\r\n]+/gu, " ") : text;
  let reviewing = false;
  let latest = "";
  let ended = false;
  function close() {
    capture.close();
    latest = "";
    ended = true;
    reviewing = false;
  }
  function review(kind: "partial" | "overflow", text: string) {
    reviewing = true;
    show({ kind, text, remaining: capture.remaining(), singleLine });
  }
  return {
    close,
    appendEdited(text: string) {
      if (!reviewing) return;
      const edited = normalize(text);
      if (!edited.trim()) return;
      if (capture.apply(edited, onChange) === "too-long") {
        review("overflow", edited);
        return;
      }
      close();
      show(null);
    },
    onTranscript(text: string) {
      if (ended) return;
      if (text.trim()) latest = text;
      show(text ? { kind: "live", text } : null);
    },
    onEnd({ text, error }: { text: string; error: string | null }) {
      if (ended) return;
      ended = true;
      const result = normalize(error && !text.trim() ? latest : text);
      if (error && error !== "aborted" && result.trim() && capture.isCurrent()) {
        review("partial", result);
      } else if (!error && capture.apply(result, onChange) === "too-long") {
        review("overflow", result);
      } else {
        close();
        show(null);
      }
      latest = "";
    },
  };
}

function FieldDictation({ fieldId, onChange, language }: FieldProps) {
  const t = useTranslations("commandFinder");
  const common = useTranslations("common");
  const locale = useLocale();
  const [override, setOverride] = useState<SpeechLanguageChoice>();
  const spokenLanguage = override ?? localSpeechLanguage(language ?? "auto");
  const target = useRef<ReturnType<typeof captureFieldTranscript> | null>(null);
  const [disclosure, setDisclosure] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);

  const release = useCallback(() => {
    target.current?.close();
    target.current = null;
  }, []);

  const discard = useCallback(() => {
    release();
    setPreview(null);
  }, [release]);

  const voice = useBrowserDictation({
    onTranscript(text) { target.current?.onTranscript(text); },
    onEnd(result) { target.current?.onEnd(result); },
    onWithdrawn: discard,
    onReviewWithdrawn: discard,
  }, "local");

  useEffect(() => release, [release]);
  // Another local surface may withdraw permission after this recording has ended.
  useEffect(() => {
    if (!voice.consented && target.current) discard();
  }, [voice.consented, discard]);
  if (!voice.supported) return null;

  function begin() {
    release();
    const field = document.getElementById(fieldId);
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) ||
        field.disabled || field.readOnly) return;
    setPreview(null);
    setDisclosure(false);
    target.current = captureFieldTranscript(field, onChange, setPreview, () => {
      discard();
      voice.abort();
    });
    voice.start({ language: spokenLanguage, fallbackLanguage: locale });
  }

  function toggle() {
    if (voice.listening) {
      if (voice.preparing) { discard(); voice.abort(); }
      else voice.stop();
    } else if (voice.consented) begin();
    else setDisclosure(true);
  }

  const control = "inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm text-text-secondary hover:text-text-primary focus-visible:ring-2 focus-visible:ring-brand-blue";
  const overLimit = preview && preview.kind !== "live" && preview.remaining !== null &&
    preview.text.trim().length > preview.remaining;
  const languageLabel = common("localeSwitch");
  const languagePicker = (
    <label className="flex min-h-11 flex-wrap items-center gap-2 text-sm text-text-secondary">
      {languageLabel}
      <select
        className="min-h-11 max-w-full rounded-md border border-border-subtle bg-surface-1 px-2 text-text-primary"
        value={spokenLanguage}
        disabled={voice.listening}
        onChange={(event) => setOverride(localSpeechLanguage(event.target.value))}
      >
        <option value="auto">{t("voiceLocalAuto")}</option>
        {DICTATION_LANGUAGES.map((code) => <option key={code} value={code}>{displayLanguageName(code, locale)}</option>)}
      </select>
    </label>
  );

  return (
    <div className="flex min-w-0 flex-col items-start">
      {disclosure ? (
        <div className="max-w-prose text-sm text-text-secondary">
          <p>{t("voiceLocalConsent")}</p>
          {languagePicker}
          <button type="button" className={control} onClick={() => { voice.setConsent(true); begin(); }}>
            {t("voiceLocalUse")}
          </button>
          <button type="button" className={control} onClick={() => setDisclosure(false)}>{t("voiceConsentCancel")}</button>
        </div>
      ) : (
        <div className="flex max-w-full flex-wrap items-start gap-x-1">
          <button type="button" aria-controls={fieldId} aria-pressed={voice.listening} className={control} onClick={toggle}>
            {voice.listening ? <Square size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
            {t(voice.listening ? "voiceStop" : "voiceLocalStart")}
          </button>
          {voice.consented && (
            <details className="min-w-0 max-w-full">
              <summary className={`${control} min-w-11 cursor-pointer justify-center`} aria-label={languageLabel} title={languageLabel}>
                <Languages size={16} aria-hidden />
              </summary>
              {languagePicker}
              <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm text-text-secondary">
                <input type="checkbox" checked={voice.consented} onChange={(event) => {
                  voice.setConsent(event.target.checked);
                  discard();
                }} />
                {t("voiceLocalUse")}
              </label>
            </details>
          )}
        </div>
      )}
      {voice.preparing && <p role="status" className="text-sm text-text-secondary">{t("voiceLocalPreparing")}</p>}
      {voice.failed && !preview && <p role="status" className="text-sm text-state-danger">{t(voice.busy ? "voiceMicBusy" : "voiceLocalFailed")}</p>}
      {voice.consented && preview && (preview.kind === "live" ? (
        <p className="max-w-prose whitespace-pre-wrap break-words text-sm text-text-secondary">{preview.text}</p>
      ) : (
        <div className="flex w-full max-w-prose flex-col items-start gap-1">
          <label className="flex w-full flex-col gap-1 text-sm text-text-secondary">
            {t(preview.kind === "partial" ? "voiceLocalPartial" : "voiceLocalReview")}
            <textarea value={preview.text} rows={2} autoComplete="off" spellCheck={false}
              aria-invalid={Boolean(overLimit)}
              onChange={(event) => {
                const text = event.currentTarget.value;
                setPreview({ ...preview, text: preview.singleLine ? text.replace(/[\r\n]+/gu, " ") : text });
              }}
              className="w-full rounded-md border border-border-subtle bg-surface-1 p-2 text-base text-text-primary" />
          </label>
          {preview.remaining !== null && (
            <p role="status" className={overLimit ? "text-sm text-state-danger" : "text-sm text-text-secondary"}>
              {overLimit && t("voiceLocalTooLong")} {preview.text.trim().length} / {preview.remaining}
            </p>
          )}
          <div className="flex flex-wrap gap-1">
            <button type="button" className={control + " border border-border-subtle disabled:opacity-50"}
              aria-controls={fieldId} disabled={!preview.text.trim() || Boolean(overLimit)}
              onClick={() => {
                if (!voice.consented) return;
                target.current?.appendEdited(preview.text);
                voice.clearFailure();
              }}>
              {t("voiceLocalAppend")}
            </button>
            <button type="button" className={control} onClick={() => { discard(); voice.clearFailure(); }}>
              {t("voiceLocalDiscard")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
