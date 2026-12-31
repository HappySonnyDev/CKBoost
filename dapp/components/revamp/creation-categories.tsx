"use client";

import * as Popover from "@radix-ui/react-popover";
import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRevampTheme } from "./theme";
import type { TagTone } from "./tokens";
import { RevampIcon, RevampInput, RevampTag } from "./ui";
import styles from "./creation-categories.module.css";

// The protocol accepts free-form labels. These are suggestions, not a whitelist.
const topics = new Map<string, TagTone>([
  ["AI", "violet"], ["Development", "blue"], ["Education", "teal"],
  ["Fiber", "cyan"], ["Hackathon", "amber"],
]);
const keyOf = (value: string) => value.trim().toLowerCase();

interface Props {
  values: string[];
  suggestions: string[];
  disabled: boolean;
  onChange: (categories: string[]) => void;
}

export function CreationCategories({values, suggestions, disabled, onChange}: Props) {
  const {portalContainer} = useRevampTheme();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const selected = new Set(values.map(keyOf));
  const choices = useMemo(() => {
    const labels = new Map<string, string>();
    for (const value of [...topics.keys(), ...suggestions, ...values]) {
      if (typeof value !== "string" || !value.trim() || labels.has(keyOf(value))) continue;
      labels.set(keyOf(value), value.trim());
    }
    return labels;
  }, [suggestions, values]);
  const matches = [...choices.values()].filter(label => keyOf(label).includes(keyOf(query)));
  // Keep pasted comma-separated labels available as a single Add option.
  const additions = new Map<string, string>();
  if (!matches.length) {
    for (const value of query.split(",")) {
      const key = keyOf(value);
      if (key && !selected.has(key)) additions.set(key, choices.get(key) ?? value.trim());
    }
  }
  const options = additions.size ? [`Add “${[...additions.values()].join(", ")}”`] : matches;

  function filter(text: string) {
    setQuery(text);
    setActive(-1);
    if (list.current) list.current.scrollTop = 0;
  }
  function changeOpen(next: boolean) {
    filter("");
    setOpen(next);
  }
  function toggle(label: string) {
    const key = keyOf(label);
    onChange(selected.has(key) ? values.filter(value => keyOf(value) !== key) : [...values, label]);
  }
  function choose(index: number) {
    if (disabled || !options[index]) return;
    if (additions.size) onChange([...values, ...additions.values()]);
    else toggle(options[index]);
    changeOpen(false);
  }
  function commitTags(text: string) {
    const next = [...values];
    const seen = new Set(selected);
    for (const token of text.split(/[,\s]+/)) {
      const key = keyOf(token);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      next.push(choices.get(key) ?? token);
    }
    if (next.length !== values.length) onChange(next);
    filter("");
  }
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "," || event.key === " ") {
      event.preventDefault();
      commitTags(query);
      return;
    }
    if (!options.length) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (active >= 0 || query.trim()) choose(active < 0 ? 0 : active);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = event.key === "ArrowDown" ? (active + 1) % options.length
      : (active <= 0 ? options.length : active) - 1;
    setActive(index);
    list.current?.children[index]?.scrollIntoView?.({block: "nearest"});
  }

  return <Popover.Root open={open && !disabled} onOpenChange={changeOpen}>
    <div className={styles.control} data-disabled={disabled}>
      <Popover.Trigger asChild>
        <button ref={trigger} type="button" className={styles.trigger} disabled={disabled}
          aria-label="Campaign categories" aria-describedby={id + "-selected"}
          onKeyDown={event => {
            if (event.key === "ArrowDown" && !disabled) {
              event.preventDefault();
              changeOpen(true);
            }
          }} />
      </Popover.Trigger>
      <div id={id + "-selected"} className={styles.tags}>
        {!values.length && "Select categories"}
        {values.map((value, index) => <RevampTag key={value} className={styles.chip}
          tone={topics.get(choices.get(keyOf(value)) ?? value) ?? (index % 2 ? "teal" : "cyan")}>
          <span>{value}</span>
          {!disabled && <button type="button" aria-label={`Remove category ${value}`}
            className={styles.remove} onClick={() => {
              toggle(value);
              changeOpen(false);
              trigger.current?.focus();
            }}/>}
        </RevampTag>)}
      </div>
      <span className={styles.caret} aria-hidden="true"/>
    </div>
    <Popover.Portal container={portalContainer ?? undefined}>
      <Popover.Content className={styles.panel} align="start" sideOffset={4} collisionPadding={8}
        aria-label="Select categories" onOpenAutoFocus={event => {
          event.preventDefault();
          search.current?.focus({preventScroll:true});
        }}>
        <div className={styles.search}>
          <RevampIcon name="search"/>
          <RevampInput ref={search} role="combobox" autoComplete="off" aria-autocomplete="list"
            aria-expanded="true" aria-controls={id} aria-label="Search categories" placeholder="Search or add categories"
            aria-activedescendant={options[active] ? id + "-" + active : undefined}
            value={query} onChange={event => {
              const text = event.target.value;
              if (!(event.nativeEvent as InputEvent).isComposing && /[, ]$/.test(text)) commitTags(text);
              else filter(text);
            }} onKeyDown={navigate}/>
          {query && <button type="button" aria-label="Clear category search" className={styles.clear}
            onClick={() => {filter(""); search.current?.focus();}}/>}
        </div>
        {!matches.length && <span role="status" className={styles.empty}>
          {additions.size ? "No matching categories" : "No new categories to add"}
        </span>}
        <div ref={list} id={id} role="listbox" aria-label="Available categories" aria-multiselectable="true" className={styles.options}>
          {options.map((label, index) => <button key={label} type="button" role="option" tabIndex={-1}
            id={id + "-" + index} aria-selected={!additions.size && selected.has(keyOf(label))}
            data-active={index === active} onMouseMove={() => setActive(index)}
            onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>
            <span>{label}</span>
          </button>)}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
