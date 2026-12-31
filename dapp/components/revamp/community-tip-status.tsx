import type {AdminTipRow} from "@/lib/revamp/admin-tipping-model";
import {RevampTag} from "./ui";

export function CommunityTipStatus({row}: {row: AdminTipRow}) {
  switch (row.status) {
    case "pending": return <RevampTag pill tone="amber">Pending review</RevampTag>;
    case "endorsing":
      // Publication is the first approval. This label counts only subsequent endorsements.
      return <RevampTag pill tone="blue">Endorsing {row.supporters.length - 1} / {row.requiredApprovals - 1}</RevampTag>;
    case "granted": return <RevampTag pill tone="green">Granted</RevampTag>;
    case "rejected": return <RevampTag pill tone="rose">Rejected</RevampTag>;
    case "expired": return <RevampTag pill tone="neutral">Expired</RevampTag>;
  }
}
