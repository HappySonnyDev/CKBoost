"use client";

import {useId, useRef, useState, type KeyboardEvent} from "react";
import * as Popover from "@radix-ui/react-popover";
import * as Select from "@radix-ui/react-select";
import type {CommunityTipDraft} from "@/lib/revamp/community-tipping-transactions";
import {communityContributionTags, communityContributionTypes, proposalDescriptionOverflow} from "@/lib/revamp/community-tip-fields";
import {RichTextEditor} from "./rich-text-editor";
import {useRevampTheme} from "./theme";
import {RevampIcon, RevampInput, RevampTag, RevampTextarea} from "./ui";
import categories from "./creation-categories.module.css";
import ui from "./revamp.module.css";
import styles from "./proposal-contribution-fields.module.css";

type Props = {
  fields: Omit<CommunityTipDraft, "descriptionNevent">;
  update: (key: "contributionType" | "additionalTags" | "recipientMode" | "recipient" | "summary" | "fullDescription", value: string | string[]) => void;
  errors: Record<string, string>;
  busy: boolean;
};

const types = communityContributionTypes.map(label => ({label, value: label}));
const methods = [{label: "CKB address", value: "address"}, {label: "Lock hash", value: "lockHash"}];
const suggestions = ["Fiber", "Payments", "Education"];
const normalized = (tag: string) => tag.trim().normalize("NFKC").toLowerCase();

// Attach the form's error and focus target to the actual combobox. Ignore
// empty native select events when Radix is populating an existing draft.
function FieldSelect({label, options, value, onChange, busy, error}: {
  label: string;
  options: {label: string; value: string}[];
  value: string;
  onChange: (value: string) => void;
  busy: boolean;
  error?: string;
}) {
  const {portalContainer} = useRevampTheme();
  const errorId = useId();
  return <div className={styles.field}>
    <span>{label} <b>*</b></span>
    <Select.Root value={value} disabled={busy} onValueChange={next => {
      if (options.some(item => item.value === next)) onChange(next);
    }}>
      <Select.Trigger className={ui.selectTrigger + " " + styles.select} aria-label={label}
        aria-required="true" aria-invalid={!!error} aria-describedby={error ? errorId : undefined}>
        <Select.Value placeholder="Select a type"/>
        <Select.Icon asChild><RevampIcon name="caret-down"/></Select.Icon>
      </Select.Trigger>
      <Select.Portal container={portalContainer ?? undefined}>
        <Select.Content position="popper" sideOffset={4} collisionPadding={16} className={ui.selectContent + " " + styles.options}>
          <Select.Viewport className={ui.selectViewport}>
            {options.map(option => <Select.Item key={option.value} value={option.value} className={ui.selectItem}>
              <Select.ItemText>{option.label}</Select.ItemText>
              <Select.ItemIndicator aria-hidden="true" className={ui.selectCheck}/>
            </Select.Item>)}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
    {error && <small role="alert" id={errorId}>{error}</small>}
  </div>;
}

function AdditionalTags({fields, update, errors, busy}: Props) {
  const {portalContainer} = useRevampTheme();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const tags = fields.additionalTags ?? [];
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const [error, setError] = useState("");
  const selected = new Set(tags.map(normalized));
  const options = new Map([...suggestions, ...tags].map(tag => [normalized(tag), tag]));
  const matches = [...options.values()].filter(tag => normalized(tag).includes(normalized(query)));
  const custom = query.trim() && !options.has(normalized(query));
  const choices = editing !== null ? [query.trim()] : custom ? [query.trim(), ...matches] : matches;

  function filter(value: string) {
    setQuery(value);
    setActive(-1);
    setError("");
  }
  function show(next: boolean, index: number | null = null) {
    filter(index === null ? "" : tags[index]);
    setEditing(index);
    setOpen(next);
  }
  function remove(index: number) {
    update("additionalTags", tags.filter((_, position) => position !== index));
    show(false);
    trigger.current?.focus();
  }
  function choose(index: number) {
    const value = choices[index];
    if (busy || !value) return;
    if (editing === null && selected.has(normalized(value))) {
      update("additionalTags", tags.filter(tag => normalized(tag) !== normalized(value)));
      filter("");
    } else {
      const additions = value.split(",").map(tag => tag.trim()).filter(Boolean);
      if (!additions.length || (editing !== null && additions.length !== 1)) return setError("Enter one tag.");
      const next = [...tags];
      const used = new Set(tags.filter((_, i) => i !== editing).map(normalized));
      for (const tag of additions) {
        const key = normalized(tag);
        if (key === normalized(fields.contributionType ?? "")) return setError("This is already the contribution type.");
        if (used.has(key)) {
          if (editing !== null) return setError("This tag is already selected.");
          continue;
        }
        used.add(key);
        if (editing === null) next.push(options.get(key) ?? tag);
        else next[editing] = tag;
      }
      try {
        communityContributionTags({recipient: fields.recipient, additionalTags: next});
      } catch (reason) {
        return setError(reason instanceof Error ? reason.message : "Check the selected tags.");
      }
      update("additionalTags", next);
      if (editing !== null) return show(false);
      filter("");
    }
    search.current?.focus();
  }
  function navigate(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      if (active >= 0 || query.trim()) choose(Math.max(0, active));
    }
    if (!choices.length || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? (active + 1) % choices.length : (active <= 0 ? choices.length : active) - 1;
    setActive(next);
    document.getElementById(id + "-" + next)?.scrollIntoView?.({block: "nearest"});
  }

  return <div className={styles.field}>
    <span>Additional tags</span>
    <Popover.Root open={open && !busy} onOpenChange={next => show(next)}>
      <Popover.Anchor asChild><div className={categories.control + " " + styles.tagControl} data-disabled={busy}>
        <Popover.Trigger asChild>
          <button ref={trigger} type="button" role="combobox" aria-expanded={open && !busy} aria-controls={id + "-popup"}
            className={styles.tagTrigger} disabled={busy}
            aria-label="Additional tags" aria-invalid={!!errors.additionalTags}
            aria-describedby={id + "-selected" + (errors.additionalTags ? " " + id + "-error" : "")}
            onKeyDown={event => {
              if (event.key === "ArrowDown") {event.preventDefault(); show(true);}
            }}>
            <span className={categories.caret} aria-hidden="true"/>
          </button>
        </Popover.Trigger>
        <div id={id + "-selected"} className={categories.tags}>
          {!tags.length && "Select or add tags"}
          {tags.map((tag, index) => <RevampTag key={tag} className={categories.chip}
            tone={normalized(tag) === "fiber" ? "cyan" : "teal"}>
            <button type="button" disabled={busy} className={styles.editTag} aria-label={"Edit tag " + tag}
              onClick={() => show(true, index)}>{tag}</button>
            <button type="button" disabled={busy} className={categories.remove} aria-label={"Remove tag " + tag}
              onClick={() => remove(index)}/>
          </RevampTag>)}
        </div>
      </div></Popover.Anchor>
      <Popover.Portal container={portalContainer ?? undefined}>
        <Popover.Content id={id + "-popup"} className={categories.panel} align="start" sideOffset={4} collisionPadding={8}
          aria-label="Choose additional tags" onOpenAutoFocus={event => {
            event.preventDefault();
            search.current?.focus({preventScroll: true});
            if (editing !== null) search.current?.select();
          }}>
          <div className={categories.search}>
            <RevampIcon name="search"/>
            <RevampInput ref={search} role="combobox" aria-controls={id} aria-expanded="true" aria-autocomplete="list"
              aria-label={editing === null ? "Search or add tags" : "Edit tag"} autoComplete="off"
              aria-activedescendant={active >= 0 ? id + "-" + active : undefined}
              placeholder={editing === null ? "Search or add tags" : "Edit tag"}
              value={query} onChange={event => filter(event.target.value)} onKeyDown={navigate}/>
          </div>
          {error && <small className={styles.error} role="alert">{error}</small>}
          <div id={id} role="listbox" aria-label="Available tags" aria-multiselectable="true" className={categories.options}>
            {choices.map((tag, index) => <button key={tag} type="button" role="option" tabIndex={-1}
              id={id + "-" + index} aria-selected={selected.has(normalized(tag))} disabled={!tag}
              data-active={index === active} onMouseMove={() => setActive(index)}
              onMouseDown={event => event.preventDefault()} onClick={() => choose(index)}>
              <span>{editing !== null ? "Save tag" : custom && index === 0 ? "Add “" + tag + "”" : tag}</span>
            </button>)}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
    {errors.additionalTags && <small role="alert" id={id + "-error"}>{errors.additionalTags}</small>}
  </div>;
}

export function ProposalContributionFields(props: Props) {
  const {fields, update, busy, errors} = props;
  const hash = fields.recipientMode === "lockHash";
  const id = useId();
  const bodyError = errors.fullDescription || proposalDescriptionOverflow(fields.fullDescription?.trim() ?? "");
  const description = (key: string) => errors[key] ? id + "-" + key : undefined;
  const error = (key: string) => errors[key] && <small role="alert" id={description(key)}>{errors[key]}</small>;
  return <div className={styles.fields}>
    <div className={styles.row}>
      <FieldSelect label="Contribution type" busy={busy} options={types} value={fields.contributionType ?? ""}
        error={errors.contributionType} onChange={value => update("contributionType", value)}/>
      <AdditionalTags {...props}/>
    </div>
    <div className={styles.row}>
      <FieldSelect label="Input method" options={methods} value={fields.recipientMode ?? "address"} busy={busy}
        error={errors.recipientMode} onChange={value => update("recipientMode", value)}/>
      <label className={styles.field}>
        <span>{hash ? "Recipient lock hash" : "Recipient address"} <b>*</b></span>
        <RevampTextarea rows={1} className={styles.single} aria-label={hash ? "Recipient lock hash" : "Recipient CKB address"}
          aria-required="true" aria-describedby={description("recipient")} aria-invalid={!!errors.recipient}
          spellCheck={false} autoCapitalize="none" disabled={busy} value={fields.recipient}
          placeholder={hash ? "Enter recipient’s lock hash" : "Enter recipient’s CKB address"}
          onChange={event => update("recipient", event.target.value)}/>
        {error("recipient")}
      </label>
    </div>
    <label className={styles.field}>
      <span>Short description <b>*</b></span>
      <RevampTextarea rows={1} className={styles.single} aria-label="Short description" aria-required="true"
        aria-invalid={!!errors.summary} aria-describedby={description("summary")} maxLength={4000} value={fields.summary}
        disabled={busy} onChange={event => update("summary", event.target.value)}/>
      {error("summary")}
    </label>
    <div className={styles.field}>
      <label htmlFor={id + "-full"}>Full description <b>*</b></label>
      <RichTextEditor imagesAsLinks id={id + "-full"} aria-label="Full description" aria-required="true"
        aria-invalid={!!bodyError} aria-describedby={bodyError ? id + "-fullDescription" : undefined}
        value={fields.fullDescription ?? ""} disabled={busy} onValueChange={value => update("fullDescription", value)}/>
      {bodyError && <small role="alert" id={id + "-fullDescription"}>{bodyError}</small>}
    </div>
  </div>;
}
