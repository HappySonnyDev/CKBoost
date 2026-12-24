import type { DescriptionReadError } from "@/lib/revamp/campaign-description-error";
import { RevampButton } from "./ui";

export function CampaignDescriptionError({ error, summary, onRetry, retryLabel }: {
  error: DescriptionReadError;
  summary: string;
  onRetry: () => void;
  retryLabel: string;
}) {
  if (typeof error !== "string") {
    return <>
      {summary && <p>{summary}</p>}
      <p role="status">The full description is unavailable on this QA site.{summary && " Only the on-chain summary is shown."}</p>
    </>;
  }
  return <>
    <p role="alert">{error}</p>
    <RevampButton variant="secondary" size="small" onClick={onRetry}>{retryLabel}</RevampButton>
  </>;
}
