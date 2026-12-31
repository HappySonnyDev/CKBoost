"use client";

import {useId} from "react";
import styles from "./submission-review.module.css";

export type QueueSort = {field: "contributor" | "submitted"; direction: "ascending" | "descending"};

type Entry = {key: string; name: string; title: string; timestamp: number; submitted: string};

export function nextQueueSort(current: QueueSort | undefined, field: QueueSort["field"]): QueueSort {
  const direction = current?.field === field && current.direction === "ascending" ? "descending" : "ascending";
  return {field, direction};
}

export function ReviewQueueList({entries, selectedKey, sort, onSort, onSelect, sharedOffset}: {
  entries: readonly Entry[];
  selectedKey: string;
  sort?: QueueSort;
  sharedOffset?: string | null;
  onSort: (field: QueueSort["field"]) => void;
  onSelect: (key: string) => void;
}) {
  const sortDescription = useId();
  // Never reorder the underlying approval or export queue.
  const visible = sort ? [...entries].sort((a, b) => {
    const compared = sort.field === "contributor"
      ? a.name.localeCompare(b.name, "en", {numeric: true, sensitivity: "base"})
      : a.timestamp - b.timestamp;
    return sort.direction === "ascending" ? compared : -compared;
  }) : entries;
  function heading(field: QueueSort["field"], label: string) {
    const direction = sort?.field === field ? sort.direction : undefined;
    return <button type="button" onClick={() => onSort(field)} aria-pressed={Boolean(direction)}
      aria-label={field === "contributor" ? "Sort by contributor" : "Sort by submission time"}
      aria-describedby={direction ? sortDescription : undefined} data-direction={direction}>
      <span>{label}</span><span className={styles.sortIcon} aria-hidden="true"/>
    </button>;
  }
  return <div className={styles.queue}>
    {sort && <span id={sortDescription} hidden>Sorted {sort.direction}</span>}
    <div className={styles.tableHeading}>
      {heading("contributor", "Contributor")}
      {heading("submitted", sharedOffset ? `Submitted at (${sharedOffset})` : "Submitted at")}
    </div>
    <ul className={styles.rowList} aria-label="Contributors">{visible.map(({key, name, title, submitted}) => <li key={key}>
      <button type="button" className={`${styles.submissionRow} ${selectedKey === key ? styles.selectedRow : ""}`}
        aria-pressed={selectedKey === key} onClick={() => onSelect(key)}>
        <code title={title}>{name}</code>
        <span>{submitted}</span>
      </button>
    </li>)}</ul>
  </div>;
}
