"use client";

import * as Toast from "@radix-ui/react-toast";
import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEventHandler } from "react";
import { RevampText } from "./ui";
import styles from "./snackbar.module.css";

type Tone = "success" | "warning" | "error" | "info";
type Notice = { tone: Tone; message: string };

// The leading X is the error glyph. The entire surface is the dismiss target.
export function SnackbarButton({ tone, message, label, onClick }: Notice & {
  label: string;
  onClick: MouseEventHandler<HTMLButtonElement>;
}) {
  return <button type="button" className={styles.snackbar} data-tone={tone} aria-label={label} onClick={onClick}
    style={{
      "--snackbar-surface": `var(--ckb-status-${tone}-surface)`,
      "--snackbar-border": `var(--ckb-status-${tone}-border)`,
      "--snackbar-text": `var(--ckb-status-${tone}-text)`,
    } as CSSProperties}>
    <span aria-hidden="true" className={styles.icon} />
    <RevampText as="span" variant="body2">{message}</RevampText>
  </button>;
}

function Snackbar({ notice, dismiss }: { notice: Notice; dismiss: () => void }) {
  const viewport = useRef<HTMLOListElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // Radix routes Tab through focus proxies beside the viewport, and F8 to the viewport itself.
    const region = viewport.current?.parentElement;
    if (!region) return;
    const remember = (event: FocusEvent) => {
      const from = event.relatedTarget;
      if (from instanceof Node && region.contains(from)) return;
      previous.current = from instanceof HTMLElement ? from : null;
    };
    region.addEventListener("focusin", remember, true);
    return () => region.removeEventListener("focusin", remember, true);
  }, []);

  const restoreFocus = () => {
    const target = previous.current;
    if (viewport.current?.contains(document.activeElement) && target?.isConnected &&
      !target.closest(':disabled, [aria-disabled="true"], [hidden], [inert]')) {
      target.focus({ preventScroll: true });
    }
  };
  const handleEnter = (event: KeyboardEvent) => {
    // The F8 viewport and toast item are focusable but have no native Enter action.
    if (event.key !== "Enter" || event.target !== event.currentTarget || event.defaultPrevented) return;
    event.preventDefault();
    restoreFocus();
    dismiss();
  };

  useLayoutEffect(() => {
    const node = viewport.current;
    const footer = node?.closest("main")?.parentElement?.querySelector(":scope > footer");
    if (!node || !footer) return;
    // Keep 32px clear of the footer, including when it wraps on a narrow screen.
    const update = () => {
      const overlap = Math.max(0, window.innerHeight - footer.getBoundingClientRect().top);
      node.style.setProperty("--footer-overlap", `${overlap}px`);
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(footer.parentElement!);
    return () => {
      observer?.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return <Toast.Provider duration={5000}>
    <Toast.Root open onOpenChange={open => { if (!open) dismiss(); }} onEscapeKeyDown={restoreFocus} onKeyDown={handleEnter}
      type={notice.tone === "error" ? "foreground" : "background"} tabIndex={-1} className={styles.toast}>
      <SnackbarButton {...notice} label={`Dismiss notification · ${notice.message}`} onClick={event => {
        if (event.detail === 0) restoreFocus();
        dismiss();
      }} />
    </Toast.Root>
    <Toast.Viewport ref={viewport} className={styles.viewport} onKeyDown={handleEnter} />
  </Toast.Provider>;
}

/** Mount the returned snackbar inside the page's main element. */
export function useRevampSnackbar() {
  const sequence = useRef(0);
  const [notice, setNotice] = useState<(Notice & { id: number }) | null>(null);
  const show = useCallback((tone: Tone, message: string) => {
    setNotice({ id: ++sequence.current, tone, message });
  }, []);
  const clear = useCallback(() => setNotice(null), []);
  const snackbar = notice && <Snackbar notice={notice} key={notice.id}
    dismiss={() => setNotice(current => current?.id === notice.id ? null : current)} />;
  return { show, clear, snackbar };
}
