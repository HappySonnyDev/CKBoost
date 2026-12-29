"use client";
import { SigningProgress, type SigningStage } from "./signing-progress";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import * as Menu from "@radix-ui/react-dropdown-menu";
import type { ReviewDataset } from "@/lib/revamp/use-submission-review";
import { isReviewerCloseCase } from "@/lib/revamp/campaign-mutation";
import { withReviewDeadline, REVIEW_SCAN_TIMEOUT_MS } from "@/lib/revamp/review-request";
import {
  readConclusionScope,
  readCampaignWinners,
  prepareCampaignResults,
  publishCampaignResults,
  confirmCampaignResults,
  type ConclusionScope,
  type CampaignPublication,
} from "@/lib/revamp/campaign-conclusion-action";
import {
  displayPrize,
  newQuestWinners,
  summarizeWinners,
  type CampaignQuest,
  type CampaignSummary,
  type CampaignWinners,
} from "@/lib/revamp/campaign-conclusion";
import { useRevampTheme } from "./theme";
import { RevampButton, RevampIcon } from "./ui";
import { RewardActionDialog, RewardConclusionSteps } from "./reward-conclusion-dialog";
import { WinnerPicker, AwardEditor } from "./reward-conclusion-awards";
import ui from "./reward-workflow-preview.module.css";
import styles from "./reward-conclusion.module.css";

type Props = { data: ReviewDataset; publicationBlocked?: boolean; onRefresh: () => void; onConfirmed?: () => void };
type Mode = "winners" | "empty";
const message = (error: unknown) => (error instanceof Error ? error.message : "Unable to verify reward results.");

export default function CampaignConclusionActions({ data, publicationBlocked, onRefresh, onConfirmed }: Props) {
  const { portalContainer } = useRevampTheme();
  const [result, setResult] = useState<{
    data: ReviewDataset; scope?: ConclusionScope; error?: string; mode?: Mode; opener?: HTMLButtonElement | null;
  }>();
  const options = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let active = true;
    withReviewDeadline(
      (current) => readConclusionScope(data, current),
      REVIEW_SCAN_TIMEOUT_MS,
      "The reward pool check timed out.",
      () => active
    ).then(
      (scope) => {
        if (active) setResult({ data, scope });
      },
      (error) => {
        if (active) setResult({ data, error: message(error) });
      }
    );
    return () => {
      active = false;
    };
  }, [data]);
  if (result?.data !== data) return <span role="status">Checking reward pool…</span>;
  if (result.error)
    return (
      <span role="status" className={styles.unavailable}>
        {result.error}
      </span>
    );
  const { scope, mode } = result;
  const setMode = (mode?: Mode, opener?: HTMLButtonElement | null) =>
    setResult((previous) => (previous?.data === data ? { ...previous, mode, opener } : previous));
  if (!scope) return null;
  if (scope.saved || scope.concluded)
    return <Link href={scope.href}>{scope.concluded ? "Published results" : "Check saved results"} →</Link>;
  // The direct pool lookup does not cover other seeds. A failed or pending
  // campaign-wide check must still allow read-only links above.
  if (publicationBlocked) return null;
  if (!scope.canPublish) return <span>Reward pool is read only.</span>;
  const noWinnersOnly = isReviewerCloseCase(data.campaignTypeId, data.context?.protocolCell?.cellOutput?.type?.hash());
  return (
    <>
      {noWinnersOnly ? (
        <RevampButton onClick={(event) => setMode("empty", event.currentTarget)}>Conclude without winners</RevampButton>
      ) : <div className={styles.split}>
        <RevampButton onClick={(event) => setMode("winners", event.currentTarget)}>
          Conclude campaign
        </RevampButton>
        {!scope.mixed && <Menu.Root>
          <Menu.Trigger asChild>
            <RevampButton ref={options} aria-label="Conclude campaign options">
              <RevampIcon name="caret-down" />
            </RevampButton>
          </Menu.Trigger>
          <Menu.Portal container={portalContainer ?? undefined}>
            <Menu.Content
              align="end"
              sideOffset={8}
              collisionPadding={16}
              className={styles.menu}
              onCloseAutoFocus={(event) => {
                if (mode) event.preventDefault();
              }}
            >
              <Menu.Item onSelect={() => setMode("winners", options.current)}>Select winners</Menu.Item>
              <Menu.Item onSelect={() => setMode("empty", options.current)}>Conclude without winners</Menu.Item>
            </Menu.Content>
          </Menu.Portal>
        </Menu.Root>}
      </div>}
      {mode && (
        <ConclusionWizard
          data={data}
          scope={scope}
          mode={mode}
          returnFocus={result.opener}
          onConfirmed={onConfirmed}
          onClose={(refresh) => {
            setMode(undefined);
            if (refresh) onRefresh();
          }}
        />
      )}
    </>
  );
}

export function ConclusionWizard({
  data,
  scope,
  mode,
  returnFocus,
  onConfirmed,
  onClose,
}: {
  data: ReviewDataset;
  scope: ConclusionScope;
  mode: Mode;
  returnFocus?: HTMLElement | null;
  onConfirmed?: () => void;
  onClose: (refresh: boolean) => void;
}) {
  const empty = mode === "empty";
  const [step, go] = useState(1);
  const [quests, setQuests] = useState<CampaignQuest[]>([]);
  const [choices, setChoices] = useState<CampaignWinners[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(!empty);
  const [busy, setBusy] = useState(false);
  const [prepared, setPrepared] = useState<CampaignPublication>();
  const [stage, setStage] = useState<SigningStage>("preparing");
  const [attempted, setAttempted] = useState(false);
  const [progress, setProgress] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const lock = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (!empty)
      withReviewDeadline(
        (current) => readCampaignWinners(data, scope, current),
        REVIEW_SCAN_TIMEOUT_MS,
        "Loading approved contributors timed out.",
        () => active
      )
        .then(
          (rows) => {
            if (!active) return;
            setQuests(rows);
            setChoices(rows.map(() => newQuestWinners(scope.asset)));
            if (!rows.length) setError("This pool has no matching quests.");
          },
          (e) => {
            if (active) setError(message(e));
          }
        )
        .finally(() => {
          if (active) setLoading(false);
        });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [data, scope, empty]);
  const current = () => mounted.current;
  const total = choices.reduce((sum, c) => sum + c.selected.length, 0);
  let summary: CampaignSummary | null = null,
    invalid = "";
  if (!empty && step > 1) {
    try {
      summary = summarizeWinners(quests, choices, scope.asset);
    } catch (e) {
      invalid = message(e);
    }
  }
  function changeStep(value: number) {
    if (!lock.current && !attempted) {
      go(value);
      setPrepared(undefined);
      setError("");
    }
  }
  const common = {
    quests,
    choices,
    asset: scope.asset,
    update: (index: number, value: CampaignWinners) => {
      if (lock.current || step === 3) return;
      setError("");
      setPrepared(undefined);
      setChoices((rows) => rows.map((r, i) => (i === index ? value : r)));
    },
  };
  async function act() {
    if (lock.current || confirmed) return;
    if (step === 1 && !empty) {
      if (total) changeStep(2);
      return;
    }
    if (!empty && !summary) return;
    if (summary?.total.points && scope.asset !== "points" && !scope.mixed) {
      changeStep(3);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!prepared) {
        const result = await withReviewDeadline(
          (guard) => prepareCampaignResults(data, scope, summary, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "Preparing the publication timed out. Refresh submissions.",
          current
        );
        if (current()) {
          setPrepared(result);
          go(3);
        }
      } else if (!attempted) {
        setAttempted(true);
        await publishCampaignResults(data, prepared, current, next => {
          if (current()) setStage(next);
        });
        if (current())
          setProgress("Results submitted. Check confirmation before continuing.");
      } else {
        const result = await withReviewDeadline(
          guard => confirmCampaignResults(data, prepared, guard),
          REVIEW_SCAN_TIMEOUT_MS,
          "Checking results timed out. Your receipt is saved. Check confirmation again.",
          current
        );
        if (!current()) return;
        setConfirmed(result.status === "confirmed");
        setProgress(
          result.status === "confirmed"
            ? "Reward results confirmed on Testnet."
            : result.status === "pending"
            ? "Waiting for confirmation · " + result.confirmations + "/6"
            : "Confirmation unavailable. Check your saved transaction."
        );
        if (result.status === "confirmed") onConfirmed?.();
      }
    } catch (e) {
      if (current()) setError(message(e));
    } finally {
      lock.current = false;
      if (current()) setBusy(false);
    }
  }
  if (attempted) {
    return <SigningProgress title="Publish reward results"
      stage={confirmed ? "confirmed" : progress ? "confirming" : stage}
      detail={busy && progress ? "Checking confirmation…" : progress || undefined}
      paused={!!progress && !busy && !confirmed} error={error}
      txHash={progress ? prepared?.transactionHash : undefined}
      onClose={busy ? undefined : () => onClose(true)}>
      {!busy && !confirmed && <Link href={scope.href}>Check or recover saved transaction →</Link>}
      <div className={ui.modalActions}>
        {error && !progress ? (
          <RevampButton onClick={() => onClose(true)}>Refresh results</RevampButton>
        ) : confirmed ? (
          <RevampButton onClick={() => onClose(true)}>Done</RevampButton>
        ) : progress ? (
          <RevampButton disabled={busy} loading={busy} onClick={act}>Check confirmation</RevampButton>
        ) : null}
      </div>
    </SigningProgress>;
  }
  const description = empty
    ? "This will publish the campaign results with no winners. Contributors can still claim rewards they’ve already earned. Once concluded, the campaign can’t be edited."
    : step === 1
    ? "Choose winners from approved submissions for each quest."
    : step === 2
    ? scope.asset === "points"
      ? "Assign bonus points from each quest’s funded balance."
      : "Expand a quest to set bonus points and token awards."
    : "Expand each quest to check its awards before publishing all campaign results.";
  return (
    <RewardActionDialog
      title={empty ? "Conclude without winners?" : "Conclude campaign"}
      description={description}
      busy={busy}
      wide={!empty}
      returnFocus={returnFocus}
      onClose={() => onClose(false)}
    >
      {!empty && (
        <>
          <RewardConclusionSteps step={step} locked={busy} onStep={changeStep} />
          {loading ? (
            <p><LoadingSkeleton label="Loading approved contributors…"/></p>
          ) : (
            !!quests.length && (
              <fieldset className={styles.content} disabled={busy}>
                {step === 1 ? (
                  <WinnerPicker {...common} />
                ) : (
                  <AwardEditor {...common} summary={summary} review={step === 3} />
                )}
              </fieldset>
            )
          )}
        </>
      )}
      {(error || invalid) && (
        <p role="alert" className={ui.error}>
          {error || invalid}
        </p>
      )}
      <div className={ui.modalActions}>
        {prepared && (
          <p className={styles.cost}>
            Concluding locks the Testnet reward pool. Storage {displayPrize(BigInt(prepared.addedStorageShannons))} tCKB
            · Network fee {displayPrize(BigInt(prepared.feeShannons))} tCKB
          </p>
        )}
        {!empty && step > 1 && (
          <RevampButton variant="secondary" disabled={busy} onClick={() => changeStep(step - 1)}>
            Back
          </RevampButton>
        )}
        <RevampButton
          loading={busy}
          disabled={loading || (!empty && !total) || !!invalid || (step === 3 && !prepared)}
          onClick={act}
        >
          {prepared && !empty && (scope.asset === "points" || scope.mixed)
            ? "Publish results"
            : prepared || step === 3
            ? "Continue to wallet"
            : empty
            ? "Conclude without winners"
            : step === 1
            ? "Continue"
            : "Review rewards"}
        </RevampButton>
      </div>
    </RewardActionDialog>
  );
}
