"use client";

import { createContext, useContext, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { radii, spacing, themeColors, type RevampTheme } from "./tokens";
import styles from "./revamp.module.css";
import {SigningTray} from "./signing-tray";

const STORAGE_KEY = "ckboost-revamp-theme";
const subscribeToClient = () => () => {};
function savedTheme(): RevampTheme {
  try {
    if (typeof window !== "undefined" && localStorage.getItem(STORAGE_KEY) === "light") return "light";
  } catch { /* Storage is optional. */ }
  return "dark";
}
const ThemeContext = createContext<{
  theme: RevampTheme;
  toggleTheme: () => void;
  portalContainer: HTMLDivElement | null;
} | null>(null);

/** Local theme only: never sets html classes or next-themes' legacy preference. */
export function RevampThemeProvider({ children }: { children: ReactNode }) {
  // Match the server snapshot during Next hydration. Client-only QA can use
  // the saved preference on its very first render.
  const client = useSyncExternalStore(subscribeToClient, () => true, () => false);
  const [preference, setTheme] = useState(savedTheme);
  const theme = client ? preference : "dark";
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* Optional persistence. */ }
  }

  const variables = {
    ...themeColors(theme),
    ...Object.fromEntries([
      ...spacing.map(value => [`--ckb-space-${value}`, `${value}px`]),
      ...radii.map(value => [`--ckb-radius-${value}`, `${value}px`]),
    ]),
    colorScheme: theme,
  } as CSSProperties;

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, portalContainer }}>
      <div className={styles.root} data-ckboost-revamp data-theme={theme} style={variables}>
        <SigningTray>
          {children}
          <div ref={setPortalContainer} />
        </SigningTray>
      </div>
    </ThemeContext.Provider>
  );
}

export function useRevampTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("Revamp components need RevampThemeProvider");
  return context;
}
