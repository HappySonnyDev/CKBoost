"use client";

import {useCallback, useEffect, useId, useRef, useState, type ReactNode} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {avatarPresets, identifyCrop, isPhoto} from "@/lib/profile/avatar";
import {useRevampTheme} from "./theme";
import {RevampButton, RevampInput} from "./ui";
import {validOnboardingName} from "@/lib/revamp/onboarding-name";
import {AvatarCrop, type CropPosition, type RenderCrop} from "./avatar-crop";
import {ProfileAvatar} from "./profile-avatar";
import styles from "./onboarding.module.css";

export interface OnboardingDraft {name: string; avatar: string; photo?: Uint8Array}
// Keep the original in this dialog only. The review receives just the cropped JPEG.
type DraftPhoto = {id: string; preview?: string; bytes?: Uint8Array; source?: File; position?: CropPosition};

export function OnboardingDialog({initial, draft = initial, onClose, onReview, busy, error, review, avatarOnly, localOnly}: {
  avatarOnly?: boolean; localOnly?: boolean;
  initial: Omit<OnboardingDraft, "photo">;
  draft?: Omit<OnboardingDraft, "photo">;
  onClose: () => void;
  onReview: (draft: OnboardingDraft) => void;
  busy: boolean;
  error?: string;
  review?: ReactNode;
}) {
  const {portalContainer} = useRevampTheme();
  const [name, setName] = useState(draft.name);
  const [avatar, setAvatar] = useState(draft.avatar || avatarPresets[0].id);
  const [custom, setCustom] = useState<DraftPhoto | null>(
    isPhoto(draft.avatar) ? {id: draft.avatar} : null);
  const [photo, setPhoto] = useState<File>();
  const [issue, setIssue] = useState("");
  const [render, setRender] = useState<RenderCrop | null>(null);
  const [applying, setApplying] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const uploaded = useRef<HTMLButtonElement>(null);
  const photoTrigger = useRef<HTMLButtonElement>(null);
  const nameHint = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const page = useRef<HTMLElement | null>(null);
  const returnFocus = useRef<"trigger" | "choice" | "name" | null>(null);
  const ready = useCallback((fn: RenderCrop | null) => setRender(() => fn), []);
  const invalid = useCallback((message: string) => {setRender(null); setIssue(message);}, []);
  const trimmed = name.trim();
  const unchanged = trimmed === initial.name && avatar === initial.avatar;
  const valid = localOnly || validOnboardingName(trimmed);
  const showNameError = Boolean(trimmed && !valid);
  const showReview = Boolean(review);
  const usingCustom = avatar === custom?.id;
  const choices = custom ? [avatarPresets[0], avatarPresets[4], ...avatarPresets.slice(1, 4)] : avatarPresets;

  // A restored review can focus its title before Radix fires onOpenAutoFocus.
  // Retain the original page only, so navigation never focuses a different route.
  useEffect(() => {
    page.current = document.getElementById("revamp-main");
  }, []);

  useEffect(() => {
    if (showReview || photo) {
      if (showReview) returnFocus.current = "name";
      heading.current?.focus();
    } else if (!busy && (returnFocus.current || error)) {
      const target = returnFocus.current === "choice" ? uploaded :
        returnFocus.current === "trigger" ? photoTrigger : input;
      returnFocus.current = null;
      target.current?.focus();
    }
  }, [showReview, photo, busy, error]);

  function close() {
    if (busy || applying) return;
    if (photo) {setPhoto(undefined); setIssue("");}
    else onClose();
  }
  async function apply() {
    if (!photo || !render || applying) return;
    setApplying(true);
    try {
      const {preview, position} = await render();
      const crop = await identifyCrop(preview);
      returnFocus.current = "choice";
      setCustom({preview, bytes: crop.bytes, id: crop.avatar, source: photo, position});
      setAvatar(crop.avatar);
      setIssue("");
      setPhoto(undefined);
    } catch {setIssue("Could not crop this photo. Try a different image.");}
    finally {setApplying(false);}
  }
  function choice(id: string, label: string, preview?: string) {
    const editSource = custom?.id === id && avatar === id ? custom.source : undefined;
    return <button key={id} type="button" ref={custom?.id === id ? uploaded : undefined} className={styles.choice} aria-pressed={avatar === id}
      aria-label={label} title={editSource ? "Edit crop" : undefined} onClick={() => {
        if (!editSource) {setAvatar(id); return;}
        returnFocus.current = "choice";
        setIssue("");
        setRender(null);
        setPhoto(editSource);
      }}>
      <span className={styles.picture}><ProfileAvatar value={id} preview={preview} fallback="?" /></span>
      {avatar === id && <span className={styles.tick} aria-hidden />}
    </button>;
  }
  return <Dialog.Root open onOpenChange={open => {if (!open) close();}}>
    <Dialog.Portal container={portalContainer ?? undefined}>
      <Dialog.Overlay className={styles.overlay} />
      <Dialog.Content className={styles.modal} aria-busy={busy || applying}
        onOpenAutoFocus={event => {
          // A restored co-signing request can open without an invoking button.
          previous.current = document.activeElement === document.body ? null : document.activeElement as HTMLElement;
          event.preventDefault();
          heading.current?.focus();
        }}
        onCloseAutoFocus={event => {
          const target = previous.current?.isConnected ? previous.current : page.current;
          if (target?.isConnected) {event.preventDefault(); target.focus({preventScroll: true});}
        }}>
        <div className={styles.heading}>
          <div className={styles.row}>
            <Dialog.Title ref={heading} tabIndex={-1}>{photo ? "Adjust your avatar" : review ? "Review profile" : avatarOnly ? "Edit avatar" : "Welcome back to CKBoost"}</Dialog.Title>
            <Dialog.Close className={styles.close} disabled={busy || applying} aria-label="Close modal" />
          </div>
          <Dialog.Description>{photo ? "Drag the photo to reposition it. Only the area inside the circle will show."
            : review ? "Independent Testnet QA · Public profile"
            : avatarOnly ? "Choose an avatar or upload a photo." : "Choose a public nickname and avatar so others can recognize you."}</Dialog.Description>
        </div>
        <input ref={upload} hidden type="file" aria-label="Choose a photo" accept="image/jpeg,image/png,image/webp"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file && file !== photo) {
              if (!photo) returnFocus.current = "trigger";
              setIssue(""); setRender(null); setPhoto(file);
            }
          }} />
        {review ?? (photo ? <>
          <AvatarCrop source={photo} initial={custom?.source === photo ? custom.position : undefined}
            onReady={ready} onError={invalid} />
          {issue && <p role="alert">{issue}</p>}
          <div className={styles.actions}>
            <RevampButton variant="secondary" disabled={applying} onClick={() => upload.current?.click()}>Upload another</RevampButton>
            <RevampButton variant="secondary" disabled={applying} onClick={close}>Cancel</RevampButton>
            <RevampButton disabled={!render} loading={applying} onClick={apply}>Use avatar</RevampButton>
          </div>
        </> : <form className={styles.form} onSubmit={event => {
          event.preventDefault();
          if (!busy && valid && !unchanged) onReview({name: trimmed, avatar, photo: usingCustom ? custom.bytes : undefined});
        }}>
          <fieldset disabled={busy} className={styles.picker} aria-label="Avatar">
            <div className={styles.row}>Avatar
              {custom && <button ref={photoTrigger} className={styles.change} type="button" onClick={() => upload.current?.click()}>Change photo</button>}
            </div>
            <div className={styles.choices}>
              {choices.map(({id, label}) => choice(id, label))}
              {custom ? choice(custom.id, "Uploaded photo", custom.preview) :
                <button ref={photoTrigger} className={styles.upload} type="button" aria-label="Upload image" onClick={() => upload.current?.click()} />}
            </div>
          </fieldset>
          {!avatarOnly && <label className={styles.label}>Display name
            <RevampInput ref={input} value={name} onChange={e => setName(e.target.value)}
              aria-invalid={showNameError || undefined} aria-describedby={showNameError ? nameHint : undefined}
              placeholder="Enter a name or nickname" maxLength={80} disabled={busy} autoComplete="nickname" />
          </label>}
          {showNameError && <p id={nameHint} role="alert">Remove hidden control or formatting characters from your display name.</p>}
          {busy && !localOnly && <p role="status">Checking your wallet and Testnet profile. You’ll review the transaction before signing.</p>}
          {error && <p role="alert">{error}</p>}
          <div className={styles.footer}>
            <span>{localOnly ? "Saved in this browser only." : avatarOnly ? "Saving your avatar requires an on-chain transaction." : "Saving your name requires an on-chain transaction."}</span>
            <RevampButton type="submit" disabled={!valid || unchanged} loading={busy}>{localOnly ? "Save avatar" : "Continue to wallet"}</RevampButton>
          </div>
        </form>)}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function ProfileSavedNotice() {
  return <div className={styles.success} role="status">Your display name and avatar have been saved.</div>;
}
