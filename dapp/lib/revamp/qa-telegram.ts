import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { COMMUNITY_RELEASE } from "@/lib/ckb/community-release-pins.mjs";
import { reviewedCommunityRevision } from "@/lib/ckb/qa-funding-upgrade-runtime.mjs";

export const MEMBER_LOCK = "0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b";
export const QA_TELEGRAM_PAGE = "/revamp/qa/telegram";

function matchesQaRelease(runtime: ReturnType<typeof getIsolatedRuntime>) {
  return Boolean(runtime?.schema === "ckboost-isolated-testnet-runtime/v6" &&
    runtime.network === "testnet" && runtime.protocol.typeHash === COMMUNITY_RELEASE.protocolHash &&
    runtime.profileHash === COMMUNITY_RELEASE.profileHash && COMMUNITY_RELEASE.verified &&
    runtime.communityAuthorization?.releaseId === COMMUNITY_RELEASE.releaseId &&
    runtime.communityAuthorization.revisionHash === "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7" &&
    runtime.communityAuthorization.revisionHash === reviewedCommunityRevision(runtime));
}

export function qaTelegramEnabled() {
  return matchesQaRelease(getIsolatedRuntime());
}

/** Navigation only. A preview can send the member to the existing QA page,
 * but cannot obtain proofs or sign QA verification transactions itself. */
export function tippingVerificationHref(
  origin: string,
  lockHash: string | null,
  scope: { network: string; protocolHash: string } | null,
) {
  if (!lockHash || !scope?.protocolHash || !origin) return null;
  try {
    const runtime = getIsolatedRuntime();
    if (runtime === null) {
      // Next sets both public values explicitly for a non-isolated build.
      // Missing flags, stale QA pins or a QA port must never enable the live bot.
      return process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA === "0" &&
        process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE === "" &&
        scope.protocolHash !== COMMUNITY_RELEASE.protocolHash &&
        !["9004", "9005", "9014"].includes(new URL(origin).port) ? "/identity" : null;
    }
    if (!matchesQaRelease(runtime) || scope.network !== "testnet" ||
        scope.protocolHash !== COMMUNITY_RELEASE.protocolHash) return null;
    if (origin === "https://ckboost-revamp-qa.netlify.app" && /^0x[0-9a-f]{64}$/.test(lockHash)) {
      return "/revamp/profile/identity";
    }
    if (lockHash !== MEMBER_LOCK) return null;
    switch (origin) {
      case "http://localhost:9004":
      case "http://127.0.0.1:9004":
        return QA_TELEGRAM_PAGE;
      case "http://localhost:9014":
        return `http://localhost:9004${QA_TELEGRAM_PAGE}` as const;
      case "http://127.0.0.1:9014":
        return `http://127.0.0.1:9004${QA_TELEGRAM_PAGE}` as const;
      default:
        return null;
    }
  } catch {
    return null;
  }
}

export function isLocalQa() {
  return typeof window !== "undefined" &&
    ["http://localhost:9004", "http://127.0.0.1:9004"].includes(window.location.origin) && qaTelegramEnabled();
}

export type TelegramProof = {chatTag:string; expiresAt:number};

/** The helper only returns the result of a private-chat challenge. It never
 * exposes the bot token, the challenge link or the Telegram account ID. */
export async function readTelegramProof(): Promise<TelegramProof> {
  if (!isLocalQa()) throw new Error("Open this page in the local QA workspace.");
  let response:Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    response = await fetch("http://127.0.0.1:19004/proof", {
      cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer",
      signal:controller.signal,
    });
  } catch {
    throw new Error("Start the local Telegram helper and keep its terminal window open.");
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 409) throw new Error("Open the link from the terminal in Telegram and press Start in the private chat.");
  if (response.ok && response.headers.get("content-type")?.startsWith("application/json")) {
    const data = await response.json();
    const now = Date.now();
    if (data?.schema === "ckboost-qa-telegram/v1" && data.profile === COMMUNITY_RELEASE.profileHash &&
        data.protocol === COMMUNITY_RELEASE.protocolHash && data.wallet === MEMBER_LOCK &&
        typeof data.chatTag === "string" && /^[1-9][0-9]{18}$/.test(data.chatTag) &&
        BigInt(data.chatTag) >= (1n << 62n) && BigInt(data.chatTag) < (1n << 63n) &&
        Number.isSafeInteger(data.expiresAt) && data.expiresAt > now && data.expiresAt <= now + 30 * 60_000) {
      return {chatTag:data.chatTag, expiresAt:data.expiresAt};
    }
  }
  throw new Error("Telegram verification is invalid or has expired. Restart the local helper.");
}
