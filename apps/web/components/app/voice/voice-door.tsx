"use client";

import { useEffect, useState, type ReactNode } from "react";

import { isBrowserDictationSupported } from "@/lib/voice/browser-dictation";

/** Renders the way into the voice journal only when it leads to a panel that
 *  works: a configured speech server, or a browser that can dictate. */
export function VoiceDoor({
  serviceConfigured,
  children,
}: {
  serviceConfigured: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(serviceConfigured);
  useEffect(() => {
    setOpen(serviceConfigured || isBrowserDictationSupported());
  }, [serviceConfigured]);
  return open ? children : null;
}
