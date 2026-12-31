"use client";

import { useId, useState, type RefObject } from "react";
import { useRouter } from "next/navigation";
import type { CampaignDisplay } from "@/lib/utils/campaign-utils";
import { RevampIcon, RevampInput } from "./ui";
import styles from "./home.module.css";

const limit = 5;
const maxLength = 128;
type Suggestion = { label: string; campaignId?: string };

function readRecent(scope: string | null): string[] {
  if (!scope) return [];
  try {
    const saved: unknown = JSON.parse(window.sessionStorage.getItem(scope) ?? "[]");
    if (!Array.isArray(saved)) return [];
    return saved.filter(value => typeof value === "string" && value.trim() && value.length <= maxLength).slice(0, limit);
  } catch {
    return [];
  }
}

export function HomeSearch({ inputRef, scope, search, matches, onChange, onClear }: {
  inputRef: RefObject<HTMLInputElement | null>;
  scope: string | null;
  search: string;
  matches: readonly CampaignDisplay[];
  onChange: (text: string) => void;
  onClear: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [recent, setRecent] = useState<{ scope: string | null; terms: string[] }>();
  const [active, setActive] = useState<string>();
  const query = search.trim();
  const options: Suggestion[] = query
    ? matches.filter(item => item.typeId || item.typeHash).slice(0, limit)
      .map(item => ({ label: item.title, campaignId: item.typeId || item.typeHash }))
    : recent?.scope === scope ? recent.terms.map(label => ({ label })) : [];
  const expanded = open && options.length > 0;
  const selected = options.findIndex(item => (item.campaignId ?? item.label) === active);

  function show() {
    setRecent({ scope, terms: readRecent(scope) });
    setOpen(true);
  }
  function close() {
    setActive(undefined);
    setOpen(false);
  }
  function submit(item?: Suggestion) {
    close();
    const term = item?.label ?? query;
    if (scope && term && term.length <= maxLength) {
      const terms = [term, ...readRecent(scope).filter(text => text.toLowerCase() !== term.toLowerCase())].slice(0, limit);
      setRecent({ scope, terms });
      try {
        window.sessionStorage.setItem(scope, JSON.stringify(terms));
      } catch {
        // Disabled or full browser storage must not block search or navigation.
      }
    }
    if (item?.campaignId) router.push(`/revamp/campaign/${encodeURIComponent(item.campaignId)}`);
    else if (item) onChange(item.label);
  }

  return <div className={styles.search}>
    <RevampIcon name="search" />
    <RevampInput ref={inputRef} className={styles.searchInput} type="search" value={search}
      placeholder="Search campaigns…" aria-label="Search campaigns" autoComplete="off"
      aria-autocomplete="list" aria-haspopup="listbox" aria-controls={expanded ? id : undefined}
      aria-activedescendant={expanded && selected >= 0 ? `${id}-${selected}` : undefined}
      onFocus={show} onClick={show} onBlur={close}
      onChange={event => {
        setActive(undefined);
        setOpen(true);
        onChange(event.target.value);
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        } else if (event.key === "Enter") {
          event.preventDefault();
          submit(expanded ? options[selected] : undefined);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          if (!open) show();
          if (!options.length) return;
          const next = event.key === "ArrowDown" ? (selected + 1) % options.length
            : selected <= 0 ? options.length - 1 : selected - 1;
          setActive(options[next].campaignId ?? options[next].label);
        }
      }} />
    {search && <button type="button" className={styles.resetSearch} aria-label="Clear search text"
      onClick={() => { setActive(undefined); onClear(); show(); }}><span aria-hidden="true" /></button>}
    {expanded && <div className={styles.suggestions} onMouseDown={event => event.preventDefault()}>
      <div id={`${id}-title`}>{query ? "Matching campaigns" : "Recent searches"}</div>
      <div role="listbox" id={id} aria-labelledby={`${id}-title`}>
        {options.map((item, index) => <div key={index} id={`${id}-${index}`} role="option"
          aria-selected={selected === index} onClick={() => submit(item)}>{item.label}</div>)}
      </div>
    </div>}
  </div>;
}
