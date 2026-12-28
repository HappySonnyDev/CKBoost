"use client";

import {useContext, useEffect, useMemo, useState} from "react";
import {QueryClientContext, type QueryClient} from "@tanstack/react-query";
import {withProfileDeadline} from "./profile-model";
import type {ccc} from "@ckb-ccc/connector-react";
import type {CampaignDisplay} from "@/lib/utils/campaign-utils";
import {REWARD_QA_PROTOCOL} from "./reward-qa-scope";
import type {CampaignResults} from "./campaign-results";

// List cards can reuse a verified result across tab visits. Keep the two
// sides of a deadline separate, and leave detail/review reads live.
export function readListPublication(cache:QueryClient, client:ccc.Client, protocol:ccc.Cell, cell:ccc.Cell, id:string, closed:boolean) {
  const point = (item:ccc.Cell) => [item.outPoint.txHash, item.outPoint.index.toString()];
  return cache.fetchQuery({
    queryKey:["revamp-list-publication",protocol.cellOutput.type?.hash(),point(protocol),id,point(cell),closed],
    staleTime:30_000,retry:false,
    queryFn:()=>withProfileDeadline(async signal => {
      const {readPublishedPool} = await import("./campaign-results");
      return Boolean(await readPublishedPool(client,protocol,cell,id,()=>!signal.aborted,cache));
    }),
  });
}

export function usePublishedCampaign(client:ccc.Client|undefined, protocol:ccc.Cell|undefined, cell:ccc.Cell|undefined, id:string, deadlinePassed?:boolean) {
  const cache = useContext(QueryClientContext);
  const request = useMemo(() => {
    if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || client?.addressPrefix!=="ckt" ||
        protocol?.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL || !cell) return null;
    // An early publication is valid. Recheck once if the page stays open past the deadline.
    return {client, protocol, cell, id, deadlinePassed};
  }, [client,protocol,cell,id,deadlinePassed]);
  const [published,setPublished] = useState<typeof request>(null);
  useEffect(()=>{
    if (!request) return;
    let active=true;
    const read = cache && request.deadlinePassed === undefined
      ? readListPublication(cache,request.client,request.protocol,request.cell,request.id,true)
      : import("./campaign-results").then(({readPublishedPool})=>
          readPublishedPool(request.client,request.protocol,request.cell,request.id,()=>active));
    read.then(value=>{
      if (active && value) setPublished(request);
    }).catch(()=>{ /* The deadline alone cannot prove publication. */ });
    return ()=>{active=false;};
  },[request,cache]);
  return !!request && published===request;
}

export function useCampaignResults(client:ccc.Client, protocol:ccc.Cell|null|undefined, campaign?:CampaignDisplay|null, walletKey?:string) {
  const request = useMemo(() => {
    if (process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA !== "1" || client?.addressPrefix!=="ckt" ||
        protocol?.cellOutput.type?.hash()!==REWARD_QA_PROTOCOL || !campaign?.cell) return null;
    return {client, protocol, campaign, walletKey};
  }, [client,protocol,campaign,walletKey]);
  const [snapshot, setSnapshot] = useState<{request:typeof request; results:CampaignResults|null; failed:boolean}>();
  useEffect(()=>{
    if (!request) return;
    let active=true;
    let publication: Promise<number | undefined> | undefined;
    import("./campaign-results").then(({readCampaignResults})=>
      readCampaignResults(request.client,request.protocol,request.campaign,()=>active,time=>{publication=time;})
    ).then(results=>{
      if (!active) return;
      const verified = {request,results,failed:false};
      setSnapshot(verified);
      // Claims are already available. A late date can enrich only this snapshot.
      if (results) publication?.then(publishedAt=>{
        if (active && publishedAt) setSnapshot(previous=>previous===verified
          ? {...verified,results:{...results,publishedAt}} : previous);
      });
    },()=>{
      if (active) setSnapshot({request,results:null,failed:true});
    });
    return ()=>{active=false;};
  },[request]);
  const value = request && snapshot?.request===request ? snapshot : null;
  return { results:value?.results, failed:value?.failed, loading:Boolean(request && !value) };
}
