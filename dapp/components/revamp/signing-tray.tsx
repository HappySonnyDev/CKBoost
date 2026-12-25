"use client";

import {createContext, useContext, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode} from "react";
import {createPortal} from "react-dom";
import type {DockProps} from "./signing-progress";
import styles from "./creation-launch-dock.module.css";

// Only mounted flows own actions and live data. The durable ledger contains
// hashes and short labels, never callbacks, drafts or signing material.
export type LiveProgress = DockProps & {id: string; createdAt: number; scope: string; showInline: (hash: string) => void};
const empty: LiveProgress[] = [];
function createTray() {
  let scope: string | null = null;
  let rows = empty;
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach(fn => fn());
  return {
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    scope: () => scope,
    rows: () => rows,
    attach(next: string | null) {
      if (next === scope) return;
      rows = empty;
      scope = next;
      notify();
    },
    publish(id: string, owner: string, props: DockProps, showInline: LiveProgress["showInline"]) {
      if (owner !== scope) return;
      const prev = rows.find(row => row.id === id);
      const entry = {...props, id, scope: owner, showInline, createdAt: prev?.createdAt ?? Date.now()};
      rows = prev ? rows.map(row => row === prev ? entry : row) : [entry, ...rows];
      notify();
    },
    remove(id: string) {
      if (!rows.some(row => row.id === id)) return;
      rows = rows.filter(row => row.id !== id);
      notify();
    },
  };
}

const Tray = createContext<ReturnType<typeof createTray> | null>(null);
const noop = () => () => {};
const noScope = () => null;
const noRows = () => empty;

export function useSigningRows(scope: string | null) {
  const tray = useContext(Tray);
  useLayoutEffect(() => {
    tray?.attach(scope);
    return () => tray?.attach(null);
  }, [scope, tray]);
  return useSyncExternalStore(tray?.subscribe ?? noop, tray?.rows ?? noRows, noRows);
}

export function useProgressOutlet(props: DockProps) {
  const tray = useContext(Tray);
  const scope = useSyncExternalStore(tray?.subscribe ?? noop, tray?.scope ?? noScope, noScope);
  const owner = useRef<string | null>(null);
  const id = useId();
  // Keep the original page's recovery controls available even when the ledger
  // retires an older receipt. A new hash in the same flow uses the header again.
  const [inlineHash, showInline] = useState<string>();
  const inline = Boolean(scope && scope === owner.current && inlineHash && inlineHash === props.txHash?.toLowerCase());
  useLayoutEffect(() => {
    if (!scope) return;
    owner.current ??= scope;
    if (owner.current !== scope) return;
    if (inline) tray?.remove(id);
    else tray?.publish(id, scope, props, showInline);
  }, [tray, id, scope, props, inline]);
  useLayoutEffect(() => () => tray?.remove(id), [tray, id]);
  // Once registered, never fall back to showing another account's receipt.
  if (inline) return "inline";
  return scope || owner.current ? "monitor" : "standalone";
}

const SigningContainer = createContext<HTMLDivElement | null>(null);
export function SigningPortal({children}: {children: ReactNode}) {
  const container = useContext(SigningContainer);
  return container ? createPortal(children, container) : children;
}

export function SigningTray({children}: {children: ReactNode}) {
  const [tray] = useState(createTray);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  return <Tray.Provider value={tray}>
    <SigningContainer.Provider value={container}>
      {children}
      <div className={styles.tray} ref={setContainer}/>
    </SigningContainer.Provider>
  </Tray.Provider>;
}
