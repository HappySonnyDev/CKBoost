import Link from "next/link";
import {Fragment, type ReactNode} from "react";
import styles from "./breadcrumb.module.css";

type Parent = {label: string} & ({href: string} | {onClick: () => void});

export function Breadcrumb({parents, current, className}: {
  parents: Parent[];
  current: ReactNode;
  className?: string;
}) {
  return (
    <nav aria-label="Breadcrumb" className={[styles.trail, className].filter(Boolean).join(" ")}>
      {parents.map(parent => (
        <Fragment key={parent.label}>
          {"href" in parent
            ? <Link prefetch={false} href={parent.href}>{parent.label}</Link>
            : <button type="button" onClick={parent.onClick}>{parent.label}</button>}
          <span className={styles.chevron} aria-hidden="true" />
        </Fragment>
      ))}
      <span aria-current="page">{current}</span>
    </nav>
  );
}
