"use client";

import {ProfileBadgeHistory} from "./profile-badge-history";

const artwork = ["profile-telegram-64.svg", "profile-first-submission-64.svg", "reward-profile-first-win.png"];

/** Read-only claimed badge history for Reward preview 5068:173246. */
export function RewardProfileBadgePreview({index, name, description, open, onOpenChange}: {
  index: number;
  name: string;
  description: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return <ProfileBadgeHistory
    src={`/assets/revamp/${artwork[index]}`}
    name={name}
    description={description}
    claimedLabel={`Nov 18, 2026, ${index === 2 ? "09:20" : "09:25"} (UTC+08:00)`}
    earnedLabel={index === 2 ? "Nov 18, 2026, 09:18 (UTC+08:00)" : undefined}
    open={open}
    onOpenChange={onOpenChange}
  />;
}
