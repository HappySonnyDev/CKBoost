"use client";

import {LoadingSkeleton} from "@/components/ui/loading-skeleton";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CardWithIndents } from "@/components/ui/card-with-indents";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { TippingCommentsSection } from "./tipping-comments-section";
import { ThumbsUp, Users, Clock, Eye, Plus, Wallet, Gift } from "lucide-react";
import { TippingInfo } from "@/lib/providers/tipping-provider";
import { useProtocol } from "@/lib/providers/protocol-provider";
import { ccc } from "@ckb-ccc/connector-react";
import { useNostrFetch } from "@/hooks/use-nostr-fetch";
import {
  CommentListReplaceableKey,
  useTippingComments,
} from "@/hooks/use-tipping-comments";
import { createScopedLogger } from "ssri-ckboost";
import { registerPendingTransaction } from "@/lib/pending-transactions";

import { SocialInteractions } from "@/hooks/use-social-interactions";

const log = createScopedLogger("TippingCard");

interface TippingCardProps {
  tipping: TippingInfo;
  canApprove?: boolean;
  viewerLockHash?: string | null;
  isViewerAdmin?: boolean;
  isViewerEndorser?: boolean;
  onApprove?: (tipping: TippingInfo) => Promise<void>;
  onLike?: (tippingId: string) => void;
  onComment?: (tippingId: string, comment: string) => void;
  onAdditionalTip?: (
    tippingId: string,
    tipData: { amount: number; message?: string; txHash?: string },
  ) => void;
  initialStats?: SocialInteractions;
}

export function TippingCard({
  tipping,
  canApprove = false,
  viewerLockHash,
  isViewerAdmin = false,
  isViewerEndorser = false,
  onApprove,
  onLike,
  onComment,
  onAdditionalTip,
  initialStats,
}: TippingCardProps) {
  const [isApproving, setIsApproving] = useState(false);
  const [approveError, setApproveError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [isAdditionalTipModalOpen, setIsAdditionalTipModalOpen] =
    useState(false);
  const [additionalTipAmount, setAdditionalTipAmount] = useState("");
  const [additionalTipMessage, setAdditionalTipMessage] = useState("");
  const [isSendingTip, setIsSendingTip] = useState(false);
  const { protocolData, resolveEndorser, isAdmin } = useProtocol();
  const tippingConfig = protocolData?.tipping_config;
  const { fetchSubmission } = useNostrFetch();
  const [resolvedLongDescription, setResolvedLongDescription] =
    useState<string>(tipping.data.metadata.long_description || "");
  const [isResolvingLongDescription, setIsResolvingLongDescription] =
    useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [commentListReplaceableKey, setCommentListReplaceableKey] = useState<
    CommentListReplaceableKey | undefined
  >(undefined);
  const signer = ccc.useSigner();

  const {
    comments,
    tipComments,
    visibleTipComments,
    hasMoreTipComments,
    loadMoreTipComments,
    error: commentsError,
    postComment,
    postLike,
    deleteComment,
    blacklistSender,
    likesCount,
    isLiked,
    hasMore,
    loadMore,
    isLoading: isCommentsLoading,
    totalComments,
    totalTipAmountCkb,
  } = useTippingComments(
    tipping.typeId,
    commentListReplaceableKey,
    isAdmin || isViewerAdmin,
  );

  const proposerLockHash = useMemo(() => {
    try {
      return ccc.hexFrom(tipping.data.proposer_lock_hash).toLowerCase();
    } catch {
      try {
        const stringValue = tipping.data.proposer_lock_hash?.toString?.();
        return stringValue ? stringValue.toLowerCase() : "";
      } catch {
        return "";
      }
    }
  }, [tipping.data.proposer_lock_hash]);

  const proposerInfo = useMemo(
    () =>
      proposerLockHash ? (resolveEndorser(proposerLockHash) ?? null) : null,
    [resolveEndorser, proposerLockHash],
  );

  const proposerDisplayName =
    proposerInfo?.name ?? (proposerLockHash || "Unknown proposer");

  const proposerShortHash =
    proposerLockHash && proposerLockHash.startsWith("0x")
      ? `${proposerLockHash.slice(0, 8)}...${proposerLockHash.slice(-6)}`
      : proposerLockHash || null;

  const extractHtmlFromContent = (raw: string) => {
    if (!raw) {
      return "";
    }

    try {
      const parsed = JSON.parse(raw) as unknown;
      if (
        parsed &&
        typeof parsed === "object" &&
        ((parsed as { format?: string }).format ===
          "ckboost-tipping-long-description" ||
          (parsed as { format?: string }).format ===
            "ckboost-tipping-metadata") &&
        typeof (parsed as { contentHtml?: unknown }).contentHtml === "string"
      ) {
        setCommentListReplaceableKey(
          (parsed as { commentListReplaceableKey?: CommentListReplaceableKey })
            .commentListReplaceableKey || undefined,
        );
        return (parsed as { contentHtml: string }).contentHtml;
      }
    } catch {
      // Raw content was not JSON, fall back to original string
    }

    return raw;
  };

  useEffect(() => {
    const current = tipping.data.metadata.long_description || "";

    if (!current.startsWith("nevent1")) {
      setResolvedLongDescription(extractHtmlFromContent(current));
      setResolveError(null);
      setIsResolvingLongDescription(false);
      return;
    }

    let cancelled = false;

    const resolveFromNostr = async () => {
      setIsResolvingLongDescription(true);
      setResolveError(null);

      try {
        const result = await fetchSubmission(current);
        if (cancelled) {
          return;
        }

        if (result?.content) {
          setResolvedLongDescription(extractHtmlFromContent(result.content));
          setResolveError(null);
        } else {
          setResolvedLongDescription("");
          setResolveError("Unable to load description from Nostr.");
        }
      } catch (error) {
        if (cancelled) {
          return;
        }
        log.warn("Failed to fetch tipping description from Nostr", error);
        setResolvedLongDescription("");
        setResolveError("Unable to load description from Nostr.");
      } finally {
        if (!cancelled) {
          setIsResolvingLongDescription(false);
        }
      }
    };

    resolveFromNostr();

    return () => {
      cancelled = true;
    };
  }, [tipping.data.metadata.long_description, fetchSubmission]);

  const formatLongDescription = (content: string) => {
    if (!content) {
      return "";
    }

    const hasHtmlTags = /<[a-z][\s\S]*>/i.test(content);
    if (hasHtmlTags) {
      return content;
    }

    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

    return `<p>${escapeHtml(content).replace(/\n/g, "<br />")}</p>`;
  };
  const formattedLongDescription = useMemo(
    () => formatLongDescription(resolvedLongDescription),
    [resolvedLongDescription],
  );
  const tipStatus = tipping.data.status?.toLowerCase?.() ?? "pending";
  const supportersCount = tipping.data.supporter_lock_hashes.length;
  const viewerSupportIndex = useMemo(() => {
    if (!viewerLockHash) {
      return -1;
    }
    const lockLower = viewerLockHash.toLowerCase();
    return tipping.data.supporter_lock_hashes.findIndex(
      (hash) => ccc.hexFrom(hash).toLowerCase() === lockLower,
    );
  }, [tipping.data.supporter_lock_hashes, viewerLockHash]);
  const hasViewerApproved = viewerSupportIndex !== -1;

  const isAlreadyApproved = supportersCount > 0;
  const viewerCanApprove = isViewerAdmin;
  const viewerCanEndorse = isViewerEndorser && isAlreadyApproved;
  const supportMode: "none" | "approve" | "endorse" = useMemo(() => {
    if (
      !canApprove ||
      tipStatus === "granted" ||
      (!viewerCanApprove && !viewerCanEndorse)
    ) {
      return "none";
    }

    if (viewerCanApprove && !isAlreadyApproved) {
      return "approve";
    }

    if (viewerCanApprove && isAlreadyApproved) {
      return "endorse";
    }

    if (!viewerCanApprove && viewerCanEndorse) {
      return "endorse";
    }

    return "none";
  }, [
    canApprove,
    tipStatus,
    viewerCanApprove,
    viewerCanEndorse,
    isAlreadyApproved,
  ]);
  const isEndorseAction = supportMode === "endorse";
  const actionLabel = isEndorseAction ? "Endorse Proposal" : "Approve Proposal";
  const actionInProgressLabel = isEndorseAction
    ? "Endorsing..."
    : "Approving...";
  const viewerWasFirstApprover = viewerSupportIndex === 0;
  const actionCompleteLabel = viewerWasFirstApprover
    ? "You Approved"
    : "You Endorsed";

  const grantingTxHash = (() => {
    const txHash = tipping.cell?.outPoint?.txHash;
    if (!txHash) {
      return null;
    }
    try {
      return ccc.hexFrom(txHash);
    } catch {
      return typeof txHash === "string" ? txHash : null;
    }
  })();

  const getExplorerUrl = (hash: string | null) => {
    if (!hash) return null;
    const network = process.env.NEXT_PUBLIC_CKB_NETWORK || "mainnet";
    const base =
      network === "testnet"
        ? "https://pudge.explorer.nervos.org/transaction/"
        : "https://explorer.nervos.org/transaction/";
    return `${base}${hash}`;
  };

  const formatTxHash = (hash: string | null) => {
    if (!hash) return null;
    if (hash.length <= 18) return hash;
    return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
  };

  const handleApprove = async () => {
    if (!canApprove || !onApprove) {
      return;
    }
    if (tipStatus === "granted" || hasViewerApproved) {
      return;
    }

    setIsApproving(true);
    setApproveError(null);
    try {
      await onApprove(tipping);
    } catch (error) {
      log.error("Failed to approve tipping", error);
      setApproveError(
        error instanceof Error
          ? error.message
          : "Failed to approve tipping proposal.",
      );
    } finally {
      setIsApproving(false);
    }
  };

  const resolveLockScript = async (lockHash: string): Promise<ccc.Script> => {
    const url = new URL("/api/resolve-lock-script", window.location.origin);
    url.searchParams.set("hash", lockHash);

    const response = await fetch(url.toString(), {
      headers: {
        accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(
        `Failed to resolve lock script (status ${response.status})`,
      );
    }

    const lockScript = (await response.json()) as {
      code_hash: string;
      hash_type: "data" | "type" | "data1";
      args: string;
    };

    return ccc.Script.from({
      codeHash: lockScript.code_hash,
      hashType: lockScript.hash_type,
      args: lockScript.args,
    });
  };

  const handleAdditionalTip = async () => {
    if (!additionalTipAmount || Number.parseFloat(additionalTipAmount) <= 0)
      return;

    if (!signer) {
      setApproveError("Please connect your wallet to send a tip.");
      return;
    }

    setIsSendingTip(true);
    setApproveError(null);

    try {
      // 1. Resolve the target lock script
      const targetLockHash = ccc.hexFrom(tipping.data.target_lock_hash);
      const targetScript = await resolveLockScript(targetLockHash);

      // 2. Build and send transaction
      const amountShannons = ccc.fixedPointFrom(additionalTipAmount);
      const tx = ccc.Transaction.from({
        outputs: [
          {
            lock: targetScript,
            capacity: amountShannons,
          },
        ],
      });

      // Complete transaction
      await tx.completeInputsByCapacity(signer);
      await tx.completeFeeBy(signer);

      // Send transaction
      const txHash = await signer.sendTransaction(tx);
      log.info("Personal tip sent", { txHash, amount: additionalTipAmount });

      registerPendingTransaction(txHash, {
        label: "Personal tip",
        description: `Tip to ${targetLockHash}`,
        context: "tipping-card",
      });

      // 3. Post comment with tip metadata
      try {
        await postComment(additionalTipMessage || "Sent a tip", {
          txHash,
          amount: additionalTipAmount,
        });
      } catch (e) {
        log.error("Failed to post tip comment", e);
      }

      onAdditionalTip?.(tipping.typeId ?? "", {
        amount: Number.parseFloat(additionalTipAmount),
        message: additionalTipMessage || undefined,
        txHash,
      });
    } catch (error) {
      console.error("Failed to send personal tip", error);
      setApproveError(
        error instanceof Error ? error.message : "Failed to send tip",
      );
    } finally {
      setIsSendingTip(false);
      setIsAdditionalTipModalOpen(false);
      setAdditionalTipAmount("");
      setAdditionalTipMessage("");
    }
  };

  const getStatusBadge = () => {
    switch (tipping.data.status) {
      case "created":
        return (
          <Badge className="bg-yellow-100 dark:bg-yellow-900 text-yellow-800 dark:text-yellow-200 whitespace-nowrap">
            ⏳ Pending Approval
          </Badge>
        );
      case "approved":
        return (
          <Badge className="bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 whitespace-nowrap">
            ✅ Approved
          </Badge>
        );
      case "granted":
        return (
          <Badge className="bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-200 whitespace-nowrap">
            🎉 Granted
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="whitespace-nowrap">
            {tipping.data.status}
          </Badge>
        );
    }
  };

  const getTypeIcon = (type: string) => {
    switch (type) {
      case "analysis":
        return "📊";
      case "tutorial":
        return "📚";
      case "proposal":
        return "📋";
      case "comment":
        return "💬";
      default:
        return "📝";
    }
  };

  const getTypeColor = (type: string) => {
    switch (type) {
      case "analysis":
        return "bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200";
      case "tutorial":
        return "bg-green-100 dark:bg-green-900 text-green-800 dark:text-green-200";
      case "proposal":
        return "bg-purple-100 dark:bg-purple-900 text-purple-800 dark:text-purple-200";
      case "comment":
        return "bg-orange-100 dark:bg-orange-900 text-orange-800 dark:text-orange-200";
      default:
        return "bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-200";
    }
  };

  const SHANNON_FACTOR = 10n ** 8n;

  const formatCkbAmount = (
    shannons: ccc.NumLike | undefined | null,
  ): string => {
    try {
      const value = shannons ? BigInt(ccc.numFrom(shannons)) : 0n;
      const integer = value / SHANNON_FACTOR;
      const fractional = value % SHANNON_FACTOR;
      if (fractional === 0n) {
        return integer.toString();
      }
      const fractionalStr = fractional
        .toString()
        .padStart(8, "0")
        .replace(/0+$/, "");
      return `${integer}.${fractionalStr}`;
    } catch {
      return "0";
    }
  };

  const formatPointsAmount = (
    points: ccc.NumLike | undefined | null,
  ): string => {
    try {
      const value = points ? BigInt(ccc.numFrom(points)) : 0n;
      return value.toString();
    } catch {
      return "0";
    }
  };

  const basePointsAmount = formatPointsAmount(
    tipping.data.rewards.points_amount,
  );
  const hasGrantedStatus = tipStatus === "granted" || tipStatus === "completed";

  const matchedThresholds =
    tippingConfig?.approval_requirement_thresholds.filter(
      (threshold) => threshold <= ccc.numFrom(tipping.data.rewards.ckb_amount),
    ) ?? [];
  const approvalRequirement = Math.max(1, matchedThresholds.length + 1);

  const approvalsNeeded = Math.max(
    approvalRequirement - tipping.data.supporter_lock_hashes.length,
    0,
  );
  const progressPercentage =
    (tipping.data.supporter_lock_hashes.length / approvalRequirement) * 100;
  const allTipComments =
    (tipComments?.length ? tipComments : comments.filter((c) => c.isTip)) ?? [];
  const tipCommentsPage =
    visibleTipComments?.length && visibleTipComments.length > 0
      ? visibleTipComments
      : allTipComments.slice(0, 5);
  const totalAdditionalTips =
    totalTipAmountCkb ||
    tipping.additionalTips.reduce((sum, tip) => sum + tip.amount, 0);
  const creationDate = useMemo(() => {
    const timestamp = tipping.data.metadata.creation_timestamp;
    if (!timestamp) {
      return "";
    }

    return new Date(Number(ccc.numFrom(timestamp))).toLocaleDateString();
  }, [tipping.data.metadata.creation_timestamp]);

  // Don't render if commentListReplaceableKey is not available
  if (!commentListReplaceableKey) {
    return null;
  }

  return (
    <CardWithIndents>
      <CardHeader className="pb-4 bg-[#F2FAF4] dark:bg-[#1b1b1b]">
        {/* Header */}
        <div className="flex items-stretch justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="text-3xl">
              {getTypeIcon(tipping.data.metadata.contribution_type_tags[0])}
            </div>
            <div className="flex-1">
              <h3 className="text-xl font-bold mb-2 text-gray-900 dark:text-white">
                {tipping.data.metadata.contribution_title}
              </h3>
              <div className="flex items-center gap-2 mb-2">
                <Badge
                  variant="outline"
                  className={`${getTypeColor(
                    tipping.data.metadata.contribution_type_tags[0],
                  )} whitespace-nowrap border-gray-300 dark:border-gray-700`}
                >
                  {tipping.data.metadata.contribution_type_tags[0]}
                </Badge>
              </div>
              <p className="text-gray-600 dark:text-gray-400 mb-3">
                {tipping.data.metadata.short_description}
              </p>
            </div>
          </div>
          <div className="text-right flex flex-col items-end h-full">
            <div className="text-2xl font-bold text-yellow-400 whitespace-nowrap">
              {formatCkbAmount(tipping.data.rewards.ckb_amount)} CKB +{" "}
              {basePointsAmount} Points
            </div>
            <div className="mt-1">{getStatusBadge()}</div>
          </div>
        </div>

        {/* Recipient & Proposer Info */}
        <div className="flex items-center justify-between p-3 bg-white dark:bg-gray-800 rounded-lg border border-gray-300 dark:border-gray-700">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-gradient-to-br from-purple-400 to-blue-400 flex items-center justify-center font-semibold text-white">
              {ccc
                .hexFrom(tipping.data.target_lock_hash)
                .charAt(0)
                .toUpperCase()}
            </div>
            <div>
              <div className="font-semibold text-gray-900 dark:text-white">
                {ccc.hexFrom(tipping.data.target_lock_hash)}
              </div>
              <div className="text-sm text-gray-600 dark:text-gray-400 font-mono">
                {ccc.hexFrom(tipping.data.target_lock_hash).slice(0, 8)}...
                {ccc.hexFrom(tipping.data.target_lock_hash).slice(-6)}
              </div>
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 bg-[#F2FAF4] dark:bg-[#1b1b1b]">
        {/* Justification */}
        <div className="p-4 bg-white dark:bg-gray-800 rounded-lg border border-gray-300 dark:border-gray-700">
          <div className="text-sm font-medium mb-2 text-gray-900 dark:text-white">
            Justification:
          </div>
          {isResolvingLongDescription ? (
            <div className="text-sm text-muted-foreground italic">
              <LoadingSkeleton label="Loading description from Nostr…" lines={3} />
            </div>
          ) : resolveError ? (
            <div className="text-sm text-muted-foreground italic">
              {resolveError}
            </div>
          ) : formattedLongDescription ? (
            <div
              className="prose prose-sm dark:prose-invert max-w-none text-muted-foreground"
              dangerouslySetInnerHTML={{ __html: formattedLongDescription }}
            />
          ) : (
            <div className="text-sm text-muted-foreground italic">
              No detailed justification provided.
            </div>
          )}
        </div>
        <div className="text-left flex justify-between text-xs text-muted-foreground">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span>
                Proposed by{" "}
                <span className="font-medium text-foreground">
                  {proposerDisplayName}
                </span>
                {proposerShortHash &&
                  proposerShortHash !== proposerDisplayName && (
                    <span className="ml-1 font-mono text-muted-foreground">
                      {proposerShortHash}
                    </span>
                  )}
              </span>
              {proposerInfo?.verified && (
                <Badge
                  variant="outline"
                  className="text-[10px] uppercase tracking-wide"
                >
                  Verified
                </Badge>
              )}
            </div>
            {proposerInfo?.description && (
              <span className="text-[11px] text-muted-foreground">
                {proposerInfo.description}
              </span>
            )}
          </div>
          {creationDate && (
            <div className="mt-auto flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="w-3 h-3" />
              {creationDate}
            </div>
          )}
        </div>

        {/* Community Tip Progress */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">
              <Users className="w-4 h-4 text-gray-900 dark:text-white" />
              Community Tipping Progress
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowDetails(!showDetails)}
              className="text-xs text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
            >
              <Eye className="w-3 h-3 mr-1" />
              {showDetails ? "Hide" : "Show"} Details
            </Button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-600 dark:text-gray-400">
                {tipping.data.status === "pending" && approvalsNeeded > 0
                  ? `Needs ${approvalsNeeded} more approval${
                      approvalsNeeded !== 1 ? "s" : ""
                    }`
                  : tipping.data.status === "pending"
                    ? "Ready for execution"
                    : `${tipping.data.supporter_lock_hashes.length}/${approvalRequirement} approvals`}
              </span>
              <span className="font-medium text-gray-900 dark:text-white">
                {tipping.data.supporter_lock_hashes.length}/
                {approvalRequirement}
              </span>
            </div>
            <Progress value={progressPercentage} className="h-2" />
          </div>

          {/* Approvers */}
          {tipping.data.supporter_lock_hashes.length > 0 && (
            <div className="space-y-2">
              {showDetails ? (
                <div className="space-y-2">
                  {tipping.data.supporter_lock_hashes.map((approval, index) => (
                    <div
                      key={index}
                      className="flex items-center gap-2 bg-white dark:bg-gray-900 px-3 py-2 rounded border border-gray-200 dark:border-gray-700 text-sm"
                    >
                      <Avatar className="w-6 h-6">
                        <AvatarFallback className="text-xs bg-gradient-to-br from-green-200 to-blue-200">
                          {ccc.hexFrom(approval).charAt(0).toUpperCase()}
                        </AvatarFallback>
                      </Avatar>
                      <span className="font-medium text-gray-900 dark:text-white">
                        {ccc.hexFrom(approval)}
                      </span>
                      <div className="flex items-center gap-1 text-gray-600 dark:text-muted-foreground ml-auto">
                        <Clock className="w-3 h-3" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-gray-600 dark:text-muted-foreground">
                    Endorsed by:
                  </span>
                  <div className="flex gap-1">
                    {tipping.data.supporter_lock_hashes
                      .slice(0, 5)
                      .map((approval, index) => (
                        <Avatar key={index} className="w-6 h-6">
                          <AvatarFallback className="text-xs bg-gradient-to-br from-green-200 to-blue-200">
                            {ccc.hexFrom(approval).charAt(0).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                      ))}
                    {tipping.data.supporter_lock_hashes.length > 5 && (
                      <div className="w-6 h-6 rounded-full bg-muted flex items-center justify-center text-xs">
                        +{tipping.data.supporter_lock_hashes.length - 5}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Additional Tips Section */}
        {(tipCommentsPage.length > 0 ||
          tipping.additionalTips.length > 0 ||
          totalAdditionalTips > 0) && (
          <div className="space-y-3">
            <Separator />
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">
                <Gift className="w-4 h-4 text-green-400" />
                Additional Tips ({totalAdditionalTips} CKB)
              </div>
            </div>
            <div className="space-y-2">
              {(tipCommentsPage.length
                ? tipCommentsPage
                : tipping.additionalTips
              ).map((tip) => {
                const amount =
                  "tipAmount" in tip && tip.tipAmount
                    ? tip.tipAmount
                    : "amount" in tip
                      ? String(tip.amount)
                      : "0";
                const from =
                  "author" in tip
                    ? tip.author
                    : "from" in tip
                      ? tip.from
                      : "Unknown";
                const timestamp =
                  "timestamp" in tip ? tip.timestamp : undefined;
                const key = "neventId" in tip ? tip.neventId : (tip.id ?? from);
                return (
                  <div
                    key={key}
                    className="flex items-center gap-3 p-3 bg-green-900/20 rounded-lg border border-green-700"
                  >
                    <Avatar className="w-8 h-8">
                      <AvatarFallback className="text-sm bg-gradient-to-br from-green-400 to-emerald-400 text-white">
                        {from.charAt(0).toUpperCase()}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-sm break-all text-gray-900 dark:text-white">
                          {from}
                        </span>
                        <span className="text-green-400 font-semibold text-sm">
                          {amount} CKB
                        </span>
                        {timestamp && (
                          <span className="text-xs text-gray-400">
                            {timestamp}
                          </span>
                        )}
                      </div>
                      {"content" in tip && tip.content && (
                        <div className="text-sm text-muted-foreground italic break-words">
                          &quot;{tip.content}&quot;
                        </div>
                      )}
                      {"message" in tip && tip.message && (
                        <div className="text-sm text-muted-foreground italic break-words">
                          &quot;{tip.message}&quot;
                        </div>
                      )}
                      {"tipTxHash" in tip && tip.tipTxHash && (
                        <div className="text-xs text-muted-foreground">
                          Tx: {tip.tipTxHash}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {hasMoreTipComments && (
              <div className="flex justify-center">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={loadMoreTipComments}
                  className="text-xs"
                >
                  Load more tips
                </Button>
              </div>
            )}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-3 pt-2">
          {supportMode !== "none" && (
            <Button
              onClick={handleApprove}
              disabled={isApproving || hasViewerApproved || !onApprove}
              size="sm"
              className="rounded-full text-white font-semibold shadow-lg border-0 hover:opacity-90 transition-opacity disabled:opacity-50 bg-[#FF4D00] hover:bg-[#E64500] active:bg-[#CC3D00] dark:bg-[#3300FF] dark:hover:bg-[#2A00CC] dark:active:bg-[#220099]"
              style={{
                backgroundColor: hasViewerApproved ? "#10B981" : undefined,
              }}
            >
              {isApproving ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                  {actionInProgressLabel}
                </>
              ) : hasViewerApproved ? (
                <>
                  <ThumbsUp className="w-4 h-4 mr-2 fill-current" />
                  {actionCompleteLabel}
                </>
              ) : (
                <>
                  <ThumbsUp className="w-4 h-4 mr-2" />
                  {actionLabel}
                </>
              )}
            </Button>
          )}
          {approveError && (
            <div className="text-xs text-red-500">{approveError}</div>
          )}

          <Button
            onClick={() => setIsAdditionalTipModalOpen(true)}
            size="sm"
            className="rounded-full text-white font-semibold shadow-lg border-0 hover:opacity-90 transition-opacity"
            style={{ backgroundColor: "#10B981" }}
          >
            <Plus className="w-4 h-4 mr-2" />
            Add Personal Tip
          </Button>
        </div>

        {/* Completion Status */}
        {tipStatus === "granted" && (
          <div className="text-center p-4 bg-green-100 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
            <div className="text-green-800 dark:text-green-200 font-medium">
              🎉 Community tip of{" "}
              {formatCkbAmount(tipping.data.rewards.ckb_amount)} CKB sent to{" "}
              {ccc.hexFrom(tipping.data.target_lock_hash)}!
            </div>
            {totalAdditionalTips > 0 && (
              <div className="text-sm text-green-600 dark:text-green-300 mt-1">
                Plus {totalAdditionalTips} CKB in additional tips from the
                community
              </div>
            )}
            {tipping.data.granted_at && (
              <div className="text-sm text-green-600 dark:text-green-300 mt-1">
                Granted on{" "}
                {new Date(
                  Number(ccc.numFrom(tipping.data.granted_at)),
                ).toLocaleDateString()}
              </div>
            )}
            {grantingTxHash && (
              <div className="text-xs text-muted-foreground mt-3">
                Granting Tx:{" "}
                {(() => {
                  const url = getExplorerUrl(grantingTxHash);
                  const label = formatTxHash(grantingTxHash) ?? grantingTxHash;
                  return url ? (
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-green-600 dark:hover:text-green-400 break-all"
                    >
                      {label}
                    </a>
                  ) : (
                    <span className="font-mono break-all">
                      {grantingTxHash}
                    </span>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* Social Interactions */}
        <Separator />
        <div className="pt-4">
          <TippingCommentsSection
            tippingTypeId={tipping.typeId}
            comments={comments}
            error={commentsError}
            postComment={postComment}
            postLike={postLike}
            likesCount={likesCount || initialStats?.likesCount || 0}
            isLiked={isLiked}
            onLike={() => onLike?.(tipping.typeId ?? "")}
            onComment={(comment) => onComment?.(tipping.typeId ?? "", comment)}
            hasMore={hasMore}
            loadMore={loadMore}
            isLoading={isCommentsLoading}
            totalComments={totalComments}
            isViewerAdmin={isViewerAdmin}
            isCommentListInitialized={!!commentListReplaceableKey}
          />
        </div>
      </CardContent>

      {/* Additional Tip Modal */}
      <Dialog
        open={isAdditionalTipModalOpen}
        onOpenChange={setIsAdditionalTipModalOpen}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Wallet className="w-5 h-5 text-green-600" />
              Send Additional Tip
            </DialogTitle>
            <DialogDescription className="break-all">
              Send a personal tip to{" "}
              {ccc.hexFrom(tipping.data.target_lock_hash)} for this contribution
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800">
              <div className="text-sm text-green-800 dark:text-green-200 break-all">
                <div className="font-medium mb-1">Personal Tip</div>
                <div className="text-xs">
                  This tip will be sent directly from your wallet to{" "}
                  {ccc.hexFrom(tipping.data.target_lock_hash)}. No approvals
                  needed.
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="amount" className="text-sm font-medium">
                Tip Amount (CKB) *
              </label>
              <Input
                id="amount"
                type="number"
                placeholder="Enter amount in CKB"
                value={additionalTipAmount}
                onChange={(e) => setAdditionalTipAmount(e.target.value)}
                min="0.1"
                step="0.1"
                required
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="message" className="text-sm font-medium">
                Personal Message (Optional)
              </label>
              <Textarea
                id="message"
                placeholder="Add a personal note with your tip..."
                value={additionalTipMessage}
                onChange={(e) => setAdditionalTipMessage(e.target.value)}
                rows={3}
              />
            </div>

            <div className="p-3 bg-muted rounded-lg">
              <div className="flex items-center justify-between text-sm">
                <span>Estimated network fee:</span>
                <span className="font-medium">~0.001 CKB</span>
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              className="rounded-lg"
              onClick={() => setIsAdditionalTipModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={handleAdditionalTip}
              disabled={
                isSendingTip ||
                !additionalTipAmount ||
                Number.parseFloat(additionalTipAmount) <= 0
              }
              className="rounded-lg text-white font-semibold shadow-lg border-0 hover:opacity-90 transition-opacity disabled:opacity-50"
              style={{ backgroundColor: "#10B981" }}
            >
              {isSendingTip ? (
                <>
                  <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                  Sending...
                </>
              ) : (
                <>
                  <Wallet className="w-4 h-4 mr-2" />
                  Send Tip
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </CardWithIndents>
  );
}
