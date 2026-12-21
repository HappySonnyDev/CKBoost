"use client";

import {useId, useState} from "react";

/** Hover previews the numbers. A click keeps them visible after the pointer leaves. */
export function useFundingCalculation(initiallyOpen = false) {
  const id = useId();
  const [mode, setMode] = useState<"preview" | "pinned" | null>(initiallyOpen ? "pinned" : null);
  const close = () => setMode(null);
  function preview() {
    // Compact dialogs expand inline. Wait for a click there so that centering
    // the larger dialog cannot move the trigger between pointer-down and up.
    if (window.innerWidth >= 640 && window.innerHeight >= 480) {
      setMode(previous => previous ?? "preview");
    }
  }
  return {
    id,
    open: mode !== null,
    close,
    onMouseLeave: () => setMode(previous => previous === "preview" ? null : previous),
    onEscapeKeyDown(event: KeyboardEvent) {
      if (mode) {
        event.preventDefault();
        close();
      }
    },
    trigger: {
      "aria-label": "Funding calculation",
      "aria-expanded": mode !== null,
      "aria-controls": mode ? id : undefined,
      "aria-describedby": mode ? id : undefined,
      onBlur: close,
      onMouseEnter: preview,
      onFocus: preview,
      onClick: () => setMode(previous => previous === "pinned" ? null : "pinned"),
    },
  };
}
