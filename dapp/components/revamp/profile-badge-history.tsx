"use client";

import * as Popover from "@radix-ui/react-popover";
import {useEffect, useId, useRef} from "react";
import {ClaimedIcon} from "./profile-badges";
import {useRevampTheme} from "./theme";
import {RevampText} from "./ui";
import styles from "./profile-badge-history.module.css";

/** The profile and the design preview share the read-only history layout. */
export function ProfileBadgeHistory({src, artworkSrc = src, earnedIcon = "/assets/revamp/reward-profile-badge-earned.svg",
  name, description, claimedLabel, earnedLabel, open, onOpenChange, openOnHover = false}: {
  src: string;
  artworkSrc?: string;
  earnedIcon?: string;
  openOnHover?: boolean;
  name: string;
  description?: string | null;
  claimedLabel: string;
  earnedLabel?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {portalContainer} = useRevampTheme();
  const title = useId();
  // A hover preview must not move keyboard focus. A click pins it open,
  // including when a pointer has already entered the trigger before the click.
  const preview = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelDismiss = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  // Radix restores focus asynchronously after unmount. Keep the interaction
  // type until the next open so only a click/key press restores trigger focus.
  useEffect(() => cancelDismiss, [open]);
  function dismissPreview() {
    if (!preview.current) return;
    cancelDismiss();
    timer.current = setTimeout(() => {if (preview.current) onOpenChange(false);}, 200);
  }
  const hoverProps = openOnHover ? {
    onPointerEnter: cancelDismiss,
    onPointerLeave: dismissPreview,
    onOpenAutoFocus: (event: Event) => {if (preview.current) event.preventDefault();},
    onCloseAutoFocus: (event: Event) => {if (preview.current) event.preventDefault();},
  } : {};
  return <Popover.Root open={open} onOpenChange={next => {
    if (next) preview.current = false;
    onOpenChange(next);
  }}>
    <Popover.Trigger className={styles.trigger} aria-label={`View ${name} badge`}
      onPointerEnter={event => {
        if (!openOnHover || event.pointerType !== "mouse") return;
        cancelDismiss();
        if (!open) {preview.current = true; onOpenChange(true);}
      }}
      onPointerLeave={openOnHover ? dismissPreview : undefined}
      onClick={event => {
        if (!open || !preview.current) return;
        event.preventDefault();
        cancelDismiss();
        preview.current = false;
      }}>
      <img src={src} width="64" height="64" alt={name} />
    </Popover.Trigger>
    <Popover.Portal container={portalContainer ?? undefined}>
      <Popover.Content className={styles.popover} aria-labelledby={title} data-hover-preview={openOnHover || undefined} {...hoverProps}
        side="top" sideOffset={openOnHover ? 18 : 10} align="start" alignOffset={openOnHover ? 0 : 3} collisionPadding={16}>
        <div className={styles.artwork}>
          <img src={artworkSrc} width="112" height="112" alt="" />
        </div>
        <div className={styles.details}>
          <div className={styles.intro}>
            <RevampText as="h3" variant="h3" id={title}>{name}</RevampText>
            {description && <RevampText variant="body2">{description}</RevampText>}
          </div>
          <div className={styles.divider} />
          <RevampText variant="subheader2">History</RevampText>
          <div className={styles.event}>
            <ClaimedIcon />
            <div>
              <RevampText variant="subheader2">Claimed</RevampText>
              <RevampText variant="caption">{claimedLabel}</RevampText>
            </div>
          </div>
          {earnedLabel && <div className={styles.event}>
            <img src={earnedIcon} alt="" />
            <div>
              <RevampText variant="subheader2">Earned</RevampText>
              <RevampText variant="caption">{earnedLabel}</RevampText>
            </div>
          </div>}
        </div>
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
