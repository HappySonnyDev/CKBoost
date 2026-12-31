"use client";

import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { avatarFrame, decodeAvatar, drawAvatar, exportAvatar, type AvatarFrame } from "@/lib/revamp/avatar-crop";
import styles from "./avatar-crop.module.css";

export type CropPosition = Omit<AvatarFrame, "image">;
export type RenderCrop = () => Promise<{preview: string; position: CropPosition}>;

type Props = {
  source: File;
  initial?: CropPosition;
  onReady: (render: RenderCrop | null) => void;
  onError: (message: string) => void;
};

const PREVIEW_DIAMETER = 544; // 2× the largest displayed circle

export function AvatarCrop({ source, initial, onReady, onError }: Props) {
  const preview = useRef<HTMLCanvasElement>(null);
  const circle = useRef<HTMLDivElement>(null);
  const frame = useRef<AvatarFrame | null>(null);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const [loaded, setLoaded] = useState<File | null>(null);
  const [loadedZoom, setZoom] = useState(125);
  const ready = loaded === source;
  const zoom = ready ? loadedZoom : initial?.zoom ?? 125;
  const reportReady = useEffectEvent(onReady);
  const reportError = useEffectEvent(onError);

  useEffect(() => {
    let active = true;
    reportReady(null);
    decodeAvatar(source).then(image => {
      if (!active || !preview.current) { image.close(); return; }
      frame.current = initial ? {image, ...initial} : avatarFrame(image);
      drawAvatar(preview.current, frame.current, PREVIEW_DIAMETER);
      setZoom(frame.current.zoom);
      setLoaded(source);
      reportReady(async () => {
        if (!active || !frame.current) throw new Error("Please choose your photo again.");
        const {x, y, size, zoom} = frame.current;
        return {preview: exportAvatar(frame.current), position: {x, y, size, zoom}};
      });
    }).catch(error => {
      if (active) reportError(error instanceof Error ? error.message : "Try another photo.");
    });
    return () => {
      active = false;
      drag.current = null;
      frame.current?.image.close();
      frame.current = null;
      reportReady(null);
    };
  }, [source, initial]);

  function adjust(dx: number, dy: number, nextZoom?: number) {
    const current = frame.current;
    const diameter = circle.current?.getBoundingClientRect().width;
    if (!current || !preview.current || !diameter) return;
    const { image, x, y, size } = current;
    const next = avatarFrame(image, nextZoom ?? current.zoom,
      x + size / 2 - dx * size / diameter,
      y + size / 2 - dy * size / diameter);
    frame.current = next;
    drawAvatar(preview.current, next, PREVIEW_DIAMETER);
    if (next.zoom !== current.zoom) setZoom(next.zoom);
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || event.pointerId !== start.id) return;
    adjust(event.clientX - start.x, event.clientY - start.y);
    start.x = event.clientX;
    start.y = event.clientY;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!ready || event.ctrlKey || event.metaKey || event.altKey) return;
    const step = event.shiftKey ? 16 : 4;
    switch (event.key) {
      case "ArrowLeft": adjust(-step, 0); break;
      case "ArrowRight": adjust(step, 0); break;
      case "ArrowUp": adjust(0, -step); break;
      case "ArrowDown": adjust(0, step); break;
      case "+": case "=": adjust(0, 0, Math.min(zoom + 5, 200)); break;
      case "-": adjust(0, 0, Math.max(zoom - 5, 100)); break;
      default: return;
    }
    event.preventDefault();
  }

  return <div className={styles.crop}>
    <div className={styles.stage} role="group" aria-label="Drag or use arrow keys to position your photo. Use plus or minus to zoom."
      tabIndex={ready ? 0 : -1} onKeyDown={keyDown}
      onPointerDown={event => {
        if (!ready || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
      }}
      onPointerMove={move}
      onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}>
      <div ref={circle} className={styles.circle} aria-hidden="true">
        <canvas ref={preview} width={PREVIEW_DIAMETER * 2} height={PREVIEW_DIAMETER * 1.5} hidden={!ready} />
      </div>
    </div>
    <label className={styles.zoom}>
      Zoom
      <span className={styles.range} style={{ "--progress": (zoom - 100) + "%" } as CSSProperties}>
        <input type="range" min="100" max="200" value={zoom} disabled={!ready}
          aria-label="Zoom" aria-valuetext={zoom + "%"} onChange={event => adjust(0, 0, event.target.valueAsNumber)} />
      </span>
      <span>{zoom}%</span>
    </label>
  </div>;
}
