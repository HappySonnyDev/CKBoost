"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { readCreationStore, type CreationTemplateRecord } from "@/lib/revamp/creation-store";
import { useRevampTheme } from "./theme";
import { RevampButton } from "./ui";
import styles from "./home-create-menu.module.css";

const createPath = "/revamp/campaigns/new";

function savedTemplates(scope: string) {
  return readCreationStore(scope).templates.filter(item =>
    typeof item?.id === "string" && typeof item.name === "string" &&
    Array.isArray(item.model?.rules) && Array.isArray(item.model.quests));
}

// Mounted with the current account/protocol key so no pending choice crosses accounts.
export function HomeCreateMenu({scope}: {scope: string}) {
  const [templates, setTemplates] = useState(() => savedTemplates(scope));
  useEffect(() => {
    const refresh = () => setTemplates(savedTemplates(scope));
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === scope) refresh();
    };
    window.addEventListener("storage", sync);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener("focus", refresh);
    };
  }, [scope]);

  if (!templates.length) return <RevampButton asChild className={styles.create}>
    <Link href={createPath + "#blank"} prefetch={false}>Create campaign</Link>
  </RevampButton>;
  return <TemplateMenu templates={templates} />;
}

function TemplateMenu({templates}: {templates: CreationTemplateRecord[]}) {
  const {portalContainer} = useRevampTheme();
  const trigger = useRef<HTMLButtonElement>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const selected = templates.find(item => item.id === selection);
  return <>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <RevampButton ref={trigger} className={styles.menuTrigger}>Create campaign
          <img alt="" width="18" height="18" src="/assets/revamp/home-create-caret.svg" />
        </RevampButton>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal container={portalContainer ?? undefined}>
        <DropdownMenu.Content className={styles.menu} align="end" sideOffset={8} collisionPadding={{left:16,right:16,top:8,bottom:8}}
          onCloseAutoFocus={event => { if (selection !== null) event.preventDefault(); }}>
          <DropdownMenu.Item asChild>
            <Link href={createPath + "#blank"} prefetch={false}>Blank campaign</Link>
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => setSelection(templates[0].id)}>From template</DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
    <Dialog.Root open={selection !== null} onOpenChange={open => { if (!open) setSelection(null); }}>
      <Dialog.Portal container={portalContainer ?? undefined}>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content className={styles.modal} onCloseAutoFocus={event => {event.preventDefault(); trigger.current?.focus();}}>
          <div>
            <div className={styles.heading}>
              <Dialog.Title>Choose a campaign template</Dialog.Title>
              <Dialog.Close aria-label="Close modal"><span aria-hidden="true" /></Dialog.Close>
            </div>
            <Dialog.Description>Start with saved campaign details, rules, and quests.</Dialog.Description>
          </div>
          <div role="radiogroup" aria-label="Saved templates" className={styles.templates}>
            <strong>Saved templates</strong>
            {templates.map(({id, name, model}) => <label key={id}>
              <input type="radio" name="campaign-template" checked={selection === id} onChange={() => setSelection(id)} />
              <span>
                <strong>{name}</strong>
                <small>{model.quests.length} {model.quests.length === 1 ? "quest" : "quests"} · {model.rules.length} {model.rules.length === 1 ? "rule" : "rules"}</small>
              </span>
            </label>)}
          </div>
          {/* Only the local record ID crosses routes, in a browser-only fragment. */}
          {selected ? <RevampButton asChild>
            <Link href={createPath + "#template=" + encodeURIComponent(selected.id)} prefetch={false}>Use template</Link>
          </RevampButton> : <RevampButton disabled>Use template</RevampButton>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
