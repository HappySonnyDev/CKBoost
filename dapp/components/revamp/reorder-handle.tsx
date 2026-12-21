"use client";

import { useEffect, useRef, type PointerEvent } from "react";
import { ThemeIcon } from "./theme-icon";
import styles from "./creation-workspace.module.css";

export function moveItem<T>(items: T[], from: number, to: number) {
  if (from === to || from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

type Props = {
  label: string;
  index: number;
  count: number;
  disabled?: boolean;
  onMove: (to: number) => void;
};

export function ReorderHandle({ label, index, count, disabled, onMove }: Props) {
  const drag = useRef<{ pointer: number; y: number; cancel: () => void; drop: (y: number) => number } | null>(null);
  useEffect(() => () => drag.current?.cancel(), [disabled, index, count]);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    const button = event.currentTarget;
    const item = button.closest<HTMLElement>("[data-reorder-item]");
    const list = item?.parentElement;
    if (!item || !list) return;
    const source = item;
    // Only siblings belong to this list. Nested subtasks never become quest targets.
    const rows = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-reorder-item]"));
    if (rows[index] !== item || rows.length !== count) return;
    const pointer = event.pointerId;
    const startY = event.clientY;
    let frame = 0;
    let marker: HTMLElement | undefined;
    let edge = "";
    let destination = index;

    function update(y: number) {
      if (!source.dataset.dragging) {
        if (Math.abs(y - startY) < 4) return;
        source.dataset.dragging = "true";
      }
      const before = rows.findIndex(row => {
        const rect = row.getBoundingClientRect();
        return y < rect.top + rect.height / 2;
      });
      const slot = before < 0 ? count : before;
      destination = slot > index ? slot - 1 : slot;
      const after = slot > index;
      const target = rows[after ? slot - 1 : slot];
      const direction = after ? "after" : "before";
      if (marker === target && edge === direction) return;
      if (marker) delete marker.dataset.dropEdge;
      marker = target;
      edge = direction;
      marker.dataset.dropEdge = edge;
    }

    function tick() {
      if (!drag.current) return;
      const { y } = drag.current;
      update(y);
      if (source.dataset.dragging) {
        const speed = y < 96 ? y - 96 : Math.max(0, y - window.innerHeight + 64);
        if (speed) window.scrollBy(0, Math.max(-18, Math.min(18, speed / 3)));
      }
      frame = requestAnimationFrame(tick);
    }

    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") cancel();
    }
    function cancel() {
      drag.current = null;
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      delete source.dataset.dragging;
      if (marker) delete marker.dataset.dropEdge;
      if (button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
    }
    button.setPointerCapture(pointer);
    drag.current = { pointer, y: startY, cancel, drop: y => {
      update(y);
      cancel();
      return destination;
    }};
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    frame = requestAnimationFrame(tick);
  }

  if (count < 2) return null;
  return <button type="button" className={styles.dragHandle} disabled={disabled}
    aria-label={`Move ${label}`} title="Drag to reorder or use the up and down arrow keys"
    aria-keyshortcuts="ArrowUp ArrowDown"
    onPointerDown={start}
    onPointerMove={e => { if (drag.current?.pointer === e.pointerId) drag.current.y = e.clientY; }}
    onPointerCancel={() => drag.current?.cancel()}
    onLostPointerCapture={() => drag.current?.cancel()}
    onPointerUp={e => {
      if (drag.current?.pointer !== e.pointerId) return;
      const to = drag.current.drop(e.clientY);
      if (!disabled && to !== index) onMove(to);
    }}
    onKeyDown={e => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      const to = index + (e.key === "ArrowUp" ? -1 : 1);
      if (!drag.current && to >= 0 && to < count) onMove(to);
    }}>
    <ThemeIcon name="creation-drag" size={16}/>
  </button>;
}
