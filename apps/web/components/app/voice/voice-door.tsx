"use client";

import { useEffect, useState, type ReactNode } from "react";

import { isClientDictationSupported } from "@/lib/voice/browser-dictation";

/** Renders the way into the voice journal only when it leads to a panel that
 *  works: on-device, through the browser, or through a configured speech server. */
export function VoiceDoor({
  serviceConfigured,
  children,
}: {
  serviceConfigured: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(serviceConfigured);
  useEffect(() => {
    setOpen(serviceConfigured || isClientDictationSupported());
  }, [serviceConfigured]);
  return open ? children : null;
}
