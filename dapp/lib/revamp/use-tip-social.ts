"use client";

import {useLayoutEffect, useMemo, useRef, useState} from "react";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {COMMUNITY_RELEASE} from "@/lib/ckb/community-release-pins.mjs";
import {
  isSocialHash, SOCIAL_ENDPOINT, SOCIAL_PROTOCOL, SOCIAL_SITE, SOCIAL_TTL_MS,
  socialMessage, validSocialAction, validSocialState, type SocialAction, type SocialState,
} from "@/scripts/qa-host/storage/social-schema.mjs";
import {qaTelegramEnabled} from "./qa-telegram";
import {withProfileDeadline} from "./profile-model";
import {walletRequestCanceled} from "./submission-review-feedback";

export function tipSocialEnabled(): boolean {
  try {
    // Reuse the isolated release check only. No Telegram login or proof is involved.
    return typeof window !== "undefined" && window.location.origin === SOCIAL_SITE &&
      COMMUNITY_RELEASE.protocolHash === SOCIAL_PROTOCOL && qaTelegramEnabled();
  } catch {
    return false;
  }
}

type Options = {id:string | null; actor:string | null; enabled:boolean};
type Intent = {kind:"like"; liked:boolean} | {kind:"comment"; text:string} |
  {kind:"delete"; commentId:string} | {kind:"block"; target:string; blocked:boolean};
type Signed = {intent:string; action:SocialAction; body:string};
type Session = {scope:object; controller:AbortController; busy:boolean; pending:Map<string, Signed>};
class SocialError extends Error {}
class RejectedRequest extends SocialError {}
const rejected: Record<number, string> = {
  401: "The wallet authorization is invalid or expired. Refresh and try again.",
  403: "This wallet cannot perform that action on this proposal.",
  404: "Interactions are unavailable for this proposal.",
  409: "This interaction has changed. Refresh before trying again.",
  422: "The interaction is invalid. Check your input and try again.",
  429: "This discussion has reached a limit. Please try again later.",
};
const unavailable = "Could not load likes and comments. Refresh to try again.";
const uncertain = "Could not confirm this interaction. Refresh or retry the same action.";
const changed = "The wallet or network changed. Reconnect your CKB Testnet wallet.";

async function request(id:string, signal:AbortSignal, body?:string):Promise<SocialState> {
  if (!tipSocialEnabled() || !isSocialHash(id)) throw new SocialError(unavailable);
  return withProfileDeadline(async active => {
    const response = await fetch(SOCIAL_ENDPOINT + "?id=" + id, {
      method:body ? "POST" : "GET", signal:active, mode:"same-origin", credentials:"omit",
      // Same-origin POSTs require the QA Origin header, without the proposal path.
      cache:"no-store", redirect:"error", referrerPolicy:"strict-origin",
      ...(body && {body, headers:{"Content-Type":"application/json"}}),
    });
    if (!response.ok) {
      if (rejected[response.status]) throw new RejectedRequest(rejected[response.status]);
      throw new Error();
    }
    const value:unknown = await response.json();
    if (!validSocialState(value, id)) throw new Error();
    return value;
  }, signal);
}

function postedComment(data:SocialState | undefined, action:SocialAction) {
  return action.kind === "comment" && data?.comments.some(c =>
    c.id === action.nonce && c.actor === action.actor && c.text === action.text);
}

export function useTipSocial({id, actor, enabled}:Options) {
  const signer = ccc.useSigner(), client = signer?.client;
  const cache = useQueryClient();
  const active = enabled && tipSocialEnabled() && isSocialHash(id);
  const key = ["revamp-tip-social", SOCIAL_PROTOCOL, id, actor];
  const query = useQuery({
    queryKey:key, enabled:active, retry:false, staleTime:15_000, refetchOnWindowFocus:true,
    queryFn:({signal}) => request(id!, signal),
    // A GET started before the write may complete after the POST.
    structuralSharing:(previous, next) => id && validSocialState(previous, id) &&
      validSocialState(next, id) && previous.revision > next.revision ? previous : next,
  });
  const [revision, newWallet] = useState(0);
  const scope = useMemo(() => ({active, id, actor, signer, client, revision}),
    [active, id, actor, signer, client, revision]);
  const current = useRef<Session | null>(null);
  const [status, setStatus] = useState<{scope:object; busy:boolean; error:string | null} | null>(null);

  useLayoutEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    current.current = {scope, controller, busy:false, pending:new Map()};
    function clear() {
      if (current.current?.controller !== controller) return;
      controller.abort();
      current.current.pending.clear();
      current.current = null;
    }
    const unsubscribe = signer?.onReplaced?.(() => { clear(); newWallet(n => n + 1); });
    return () => { unsubscribe?.(); clear(); };
  }, [scope, active, signer]);

  async function submit(intent:Intent):Promise<boolean> {
    const session = current.current;
    if (!session || session.scope !== scope || session.busy || !active) return false;
    session.busy = true;
    setStatus({scope, busy:true, error:null});
    let error:string | null = null;
    const intentKey = JSON.stringify(intent);
    // A changed toggle supersedes an uncertain toggle for the same target.
    // Unrelated actions must not lose the retry key of an uncertain comment.
    const slot = intent.kind === "like" ? "like" : intent.kind === "block" ? intent.target : intentKey;
    try {
      if (!signer || !client || !isSocialHash(actor)) throw new SocialError("Connect your CKB Testnet wallet.");
      if (!query.data || query.isError) throw new SocialError(unavailable);
      if (!["EvmPersonal", "CkbSecp256k1", "BtcEcdsa", "DogeEcdsa", "NostrEvent"].includes(signer.signType))
        throw new SocialError("This wallet does not support signing interactions.");
      const guard = () => {
        if (current.current !== session || !tipSocialEnabled() || signer.client !== client ||
            client.addressPrefix !== "ckt" || !/^(?:https:\/\/testnet\.ckb(?:app)?\.dev\/?|wss:\/\/testnet\.ckb(?:app)?\.dev\/ws)$/.test(client.url))
          throw new SocialError(changed);
      };
      const checkWallet = async () => {
        guard();
        const address = await signer.getRecommendedAddressObj();
        guard();
        if (address.prefix !== "ckt" || address.script.hash() !== actor) throw new SocialError(changed);
      };
      await checkWallet();
      guard();
      // Keep uncertain submissions only in this mounted wallet/proposal session.
      // An explicit retry reuses the exact signature and nonce, never a new comment.
      let signed = session.pending.get(slot);
      if (signed && postedComment(cache.getQueryData<SocialState>(key), signed.action)) {
        session.pending.delete(slot);
        return true;
      }
      if (signed && Date.now() - signed.action.at >= SOCIAL_TTL_MS) {
        const fresh = await query.refetch();
        guard();
        if (fresh.isError) throw new SocialError(unavailable);
        session.pending.delete(slot);
        if (postedComment(fresh.data, signed.action)) return true;
        throw new SocialError("The authorization expired. Check the refreshed result before signing again.");
      }
      if (!signed || signed.intent !== intentKey) {
        const nonce = ccc.hexFrom(crypto.getRandomValues(new Uint8Array(16))).slice(2);
        const action:SocialAction = {id, actor, at:Date.now(), nonce, ...intent};
        if (!validSocialAction(action)) throw new SocialError(intent.kind === "comment"
          ? "Enter a comment of up to 2,000 characters with supported formatting."
          : "Check the selected interaction and try again.");
        const message = socialMessage(action);
        const signature = await signer.signMessage(message);
        guard();
        if (signature.signType !== signer.signType || !await signer.verifyMessage(message, signature))
          throw new SocialError("The wallet signature could not be verified.");
        await checkWallet();
        guard();
        if (Date.now() - action.at >= SOCIAL_TTL_MS) throw new SocialError(rejected[401]);
        signed = {action, intent:intentKey, body:JSON.stringify({action, signature})};
      }
      session.pending.set(slot, signed);
      const result = await request(id, session.controller.signal, signed.body);
      guard();
      session.pending.delete(slot);
      cache.setQueryData(key, result);
      void cache.invalidateQueries({queryKey:key.slice(0, 3), predicate:q => q.queryKey[3] !== actor, refetchType:"none"});
      return true;
    } catch (reason) {
      if (reason instanceof SocialError) {
        if (reason instanceof RejectedRequest) session.pending.delete(slot);
        error = reason.message;
      } else if (walletRequestCanceled(reason)) error = "Signature canceled. Nothing was submitted.";
      else error = session.pending.has(slot) ? uncertain : "Could not verify your wallet. Please try again.";
      return false;
    } finally {
      session.busy = false;
      if (current.current === session) setStatus({scope, busy:false, error});
    }
  }

  return {
    data:active && !(query.error instanceof RejectedRequest) ? query.data ?? null : null,
    loading:active && query.isLoading,
    busy:status?.scope === scope && status.busy,
    error:(status?.scope === scope ? status.error : null) ??
      (active && query.isError ? query.error instanceof SocialError ? query.error.message : unavailable : null),
    refresh:() => {
      if (!active || current.current?.scope !== scope || current.current.busy) return;
      setStatus(null);
      void query.refetch();
    },
    like:(liked:boolean) => submit({kind:"like", liked}),
    comment:(text:string) => submit({kind:"comment", text:text.trim()}),
    remove:(commentId:string) => submit({kind:"delete", commentId}),
    block:(target:string, blocked:boolean) => submit({kind:"block", target, blocked}),
  };
}

export type TipSocial = ReturnType<typeof useTipSocial>;
