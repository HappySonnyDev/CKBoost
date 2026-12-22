"use client";

import {createContext, useContext, useState, type ReactNode} from "react";
import {createPortal} from "react-dom";
import styles from "./creation-launch-dock.module.css";

// Keep progress outside page-specific overflow, stacking and transform rules.
// Several independently recoverable transactions may be pending at once.
const SigningContainer = createContext<HTMLDivElement | null>(null);

export function SigningPortal({children}: {children: ReactNode}) {
  const container = useContext(SigningContainer);
  return container ? createPortal(children, container) : children;
}

export function SigningTray({children}: {children: ReactNode}) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return <SigningContainer.Provider value={container}>
    {children}
    <div className={styles.tray} ref={setContainer}/>
  </SigningContainer.Provider>;
}
