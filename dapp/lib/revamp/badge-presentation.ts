/** Local design assets only. A matching title never grants a claim. */
export const badgeArtwork = {
  "telegram-verification": {
    profile: "/assets/revamp/profile-telegram-64.svg",
    card: "/assets/revamp/profile-telegram-80.svg",
    admin: "/assets/revamp/admin-users-telegram-112.svg",
    description: "Recognizes a verified Telegram account linked to this CKBoost profile.",
  },
  "first-submission": {
    profile: "/assets/revamp/profile-first-submission-64.svg",
    card: "/assets/revamp/profile-first-submission-80.svg",
    admin: "/assets/revamp/admin-users-first-submission-112.svg",
    description: "Recognizes the first quest response submitted on CKBoost.",
  },
  "first-quest-win": {
    profile: "/assets/revamp/reward-profile-first-win.svg",
    card: "/assets/revamp/reward-first-win.svg",
    admin: "/assets/revamp/reward-profile-first-win.svg",
    description: "Awarded when you win your first quest.",
  },
} as const;

export type BadgeClassification = keyof typeof badgeArtwork | "other";

// Keep the profile and Claimed tab in the same milestone order regardless
// of the registry's deployment sequence. Never reorder the registry itself.
const milestoneOrder: Record<BadgeClassification, number> = {
  "telegram-verification": 0,
  "first-submission": 1,
  "first-quest-win": 2,
  other: 3,
};

export function claimedMilestones<T extends { claimed: boolean; classification: BadgeClassification }>(badges: readonly T[]): T[] {
  return badges.filter(badge => badge.claimed)
    .sort((a, b) => milestoneOrder[a.classification] - milestoneOrder[b.classification]);
}

export function classifyBadge(title: string): BadgeClassification {
  switch (title) {
    case "Telegram Verification": return "telegram-verification";
    case "First Submission": return "first-submission";
    case "First Quest Win": return "first-quest-win";
    default: return "other";
  }
}
