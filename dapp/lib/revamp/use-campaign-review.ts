"use client";

import {useEffect, useMemo, useState} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import {REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import {campaignRejectionFor} from "./admin-registry-model";
import {makeProfileReadScope, withProfileDeadline} from "./profile-model";

export type CampaignReview =
  | {status:"checking"}
  | {status:"rejected"; reason:string}
  | {status:"unavailable"; retry:()=>void};

/** Rejection lives in the registry, not in the protocol's approval list.
 * This read never grants an admin role or changes submission eligibility. */
export function useCampaignReview(client:ccc.Client, protocol:ccc.Cell|null|undefined, unapproved:CampaignDisplay|null):CampaignReview|undefined {
  const [revision, refresh] = useState(0);
  const request = useMemo(() => {
    if (!unapproved?.typeId || process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" ||
        !process.env.NEXT_PUBLIC_CKBOOST_ADMIN_REGISTRY || client?.addressPrefix !== "ckt" ||
        protocol?.cellOutput.type?.hash() !== REWARD_QA_PROTOCOL) return null;
    return {client, protocol, record:{id:unapproved.typeId, cell:unapproved.cell}, revision};
  }, [client, protocol, unapproved, revision]);
  const [result, setResult] = useState<{request:typeof request; review?:CampaignReview}>();

  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const retry = () => refresh(v => v + 1);
    // The admin may have recorded the decision in another tab.
    const onVisible = () => { if (document.visibilityState === "visible") retry(); };
    document.addEventListener("visibilitychange", onVisible);
    void withProfileDeadline(async signal => {
      const {readProtocolAdminRegistry} = await import("./admin-registry-service");
      const address = await ccc.Address.fromScript(request.protocol.cellOutput.lock, request.client);
      const scope = makeProfileReadScope(request.client, request.protocol, address, "testnet");
      const registry = await readProtocolAdminRegistry(scope, signal);
      if (!registry.available || !registry.cell || !registry.data) throw Error("Campaign review unavailable");
      return campaignRejectionFor(registry.data.campaignRejections, request.record);
    }, controller.signal).then(decision => {
      if (!controller.signal.aborted) setResult({request, review:decision && {status:"rejected", reason:decision.reason}});
    }).catch(() => {
      if (!controller.signal.aborted) setResult({request, review:{status:"unavailable", retry}});
    });
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [request]);
  if (!request) return;
  return result?.request === request ? result.review : {status:"checking"};
}
