"use client";

import {useState, type ReactNode} from "react";
import {avatarPresets, avatarUrl, isProfileAvatar} from "@/lib/profile/avatar";

export function ProfileAvatar({value, fallback, preview}: {
  value?: string | null;
  fallback?: ReactNode;
  preview?: string;
}) {
  const [failed, setFailed] = useState<string>();
  const preset = avatarPresets.find(item => item.id === value);
  const url = preview ?? (isProfileAvatar(value) ? avatarUrl(value) : undefined);
  if (!url || failed === url) return <>{fallback}</>;
  return <span style={{display: "grid", placeItems: "center", width: "100%", height: "100%",
    borderRadius: "50%", overflow: "hidden", background: preset?.background}}>
    <img alt="" src={url} onError={() => setFailed(url)}
      style={{width: "100%", height: "100%", objectFit: "cover", transform: preset ? "scale(1.125)" : undefined}} />
  </span>;
}
