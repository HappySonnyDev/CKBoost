"use client";

import { useRef, useState } from "react";
import { RevampIcon, RevampInput } from "./ui";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";

type WinnerSelectionProps<T extends string> = {
  quests: {
    id: number;
    title: string;
    candidates: { user: T; name: string; address?: string }[];
  }[];
  selections: T[][];
  limit?: number;
  initialSearch?: string;
  onSelect: (index: number, user: T, checked: boolean) => void;
};

export function WinnerSelection<T extends string>({
  quests,
  selections,
  limit,
  initialSearch = "",
  onSelect,
}: WinnerSelectionProps<T>) {
  const [index, setIndex] = useState(0);
  const [search, query] = useState(initialSearch);
  const input = useRef<HTMLInputElement>(null);
  const needle = search.trim().toLowerCase();
  const selected = selections[index];
  const matches = quests[index].candidates.filter((c) =>
    [c.name, c.user, c.address].some((v) => v?.toLowerCase().includes(needle))
  );
  return (
    <div className={ui.winnerSelection}>
      <div className={styles.tabs}>
        {quests.map((q, i) => (
          <button
            type="button"
            key={q.id}
            aria-pressed={i === index}
            onClick={() => {
              setIndex(i);
              query("");
            }}
          >
            <strong>
              Quest {i + 1} · {q.title}
            </strong>
            <span>{selections[i].length} selected</span>
          </button>
        ))}
      </div>
      <div className={styles.list} data-searching={!!needle || undefined}>
        <div className={ui.search}>
          <RevampIcon name="search" />
          <RevampInput
            ref={input}
            aria-label="Search contributors"
            placeholder="Search contributors"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              className={styles.clear}
              onClick={() => {
                query("");
                input.current?.focus({ preventScroll: true });
              }}
            >
              <span aria-hidden />
            </button>
          )}
        </div>
        <p role="status">
          {matches.length} {matches.length === 1 ? "result" : "results"}
        </p>
        {limit !== undefined && (
          <p role="alert">All {limit} awards are selected across quests. Deselect a winner to choose another.</p>
        )}
        <div className={ui.candidates} data-candidates="" key={index + ":" + needle}>
          {matches.map((c) => (
            <label key={c.user}>
              <input
                type="checkbox"
                checked={selected.includes(c.user)}
                disabled={limit !== undefined && !selected.includes(c.user)}
                onChange={(e) => onSelect(index, c.user, e.target.checked)}
              />
              <strong>{c.name}</strong>
              {c.address && (
                <span title={c.address}>
                  {c.address.slice(0, 6)}…{c.address.slice(-6)}
                </span>
              )}
            </label>
          ))}
          {!matches.length && (
            <p>{needle ? "No contributors match this search." : "No approved contributors for this quest."}</p>
          )}
        </div>
      </div>
    </div>
  );
}
