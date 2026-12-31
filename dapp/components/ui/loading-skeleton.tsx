import styles from "./loading-skeleton.module.css";

/** Inline-safe for balances, table cells and headings. Multiple lines fill a section. */
export function LoadingSkeleton({label, lines = 1}: {label?: string; lines?: number}) {
  return <span className={lines === 1 ? styles.inline : styles.block} role={label ? "status" : undefined} aria-hidden={!label || undefined} aria-busy="true">
    {label && <span className={styles.label}>{label}</span>}
    {Array.from({length: lines}, (_, i) => <span key={i} aria-hidden="true" className={styles.bar} />)}
  </span>;
}
