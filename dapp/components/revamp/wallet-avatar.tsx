"use client";

import {useState, useSyncExternalStore, type ReactNode} from "react";
import {isProfileAvatar} from "@/lib/profile/avatar";
import {ProfileAvatar} from "./profile-avatar";
import {OnboardingDialog} from "./onboarding-dialog";
import styles from "./profile-workspace.module.css";

const changed = "ckboost:avatar-changed";
function subscribe(listener: () => void) {
  window.addEventListener(changed, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(changed, listener);
    window.removeEventListener("storage", listener);
  };
}

function readLocal(key: string) {
  try {return localStorage.getItem(key) ?? "";} catch {return "";}
}

// Bind browser-only changes to the profile they were made against. A later
// on-chain change supersedes that preference. Also read pre-rebase presets.
function preference(raw:string, published?:string | null):string {
  if (!raw.startsWith("{")) return published ? "" : raw;
  try {
    const {base, choice}=JSON.parse(raw);
    return base === (published || "") && typeof choice==="string" ? choice : "";
  } catch {return "";}
}
export function WalletAvatar({lockHash, value, fallback, editable, onEdit}: {
  lockHash: string; value?: string | null; fallback: ReactNode; editable?: boolean; onEdit?: () => void;
}) {
  const key = "ckboost:profile-avatar:" + lockHash;
  const raw = useSyncExternalStore(subscribe, () => lockHash ? readLocal(key) : "", () => "");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const stored = preference(raw,value);
  const local = /^data:image\/(webp|png|jpeg);base64,/.test(stored) ? stored : undefined;
  const preset = !local && isProfileAvatar(stored.toLowerCase()) ? stored.toLowerCase() : "";
  const current = preset || (local ? "" : value || "");
  const image = <ProfileAvatar value={current} preview={local} fallback={fallback}/>;
  if (!editable) return image;
  return <>
    <button className={styles.avatar} type="button" aria-label="Edit avatar" aria-haspopup="dialog"
      onClick={onEdit ?? (()=>setOpen(true))}>
      {image}<span className={styles.avatarOverlay}>Edit</span>
    </button>
    {open && <OnboardingDialog avatarOnly localOnly initial={{name:"",avatar:current}}
      busy={false} error={error} onClose={()=>setOpen(false)} onReview={draft=>{
        try {
          const next = draft.photo ? "data:image/jpeg;base64," + btoa(Array.from(draft.photo, b=>String.fromCharCode(b)).join("")) : draft.avatar;
          localStorage.setItem(key,JSON.stringify({base:value || "",choice:next}));
          window.dispatchEvent(new Event(changed));
          setOpen(false);
        } catch {setError("Could not save this avatar in your browser.");}
      }}/>}
  </>;
}
