"use client";
import {useMemo} from "react";
import {useQuery} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {currentDeployment,getCurrentProtocolTypeScript} from "@/lib/ckb/current-deployment";
import {getDiscoveryReadClient} from "./discovery-read-client";
import {readDiscoveryProtocol} from "./discovery-cells";
import {makeProfileReadScope,withProfileDeadline} from "./profile-model";

/** Public reads do not depend on a connected wallet or grant its role. The
 * protocol lock is only an inert read scope; all writes resolve the signer. */
export function usePublicProtocol(){
  const config=useMemo(()=>{try{const network=currentDeployment.getCurrentNetwork(),client=getDiscoveryReadClient(network),script=getCurrentProtocolTypeScript();return {network,client,script,error:null};}catch(error){return {network:null,client:null,script:null,error:error instanceof Error?error:new Error(String(error))};}},[]);
  const query=useQuery({queryKey:["revamp-public-protocol",config.network,config.script?ccc.Script.from(config.script).hash():null],enabled:Boolean(config.client&&config.script),retry:false,staleTime:30_000,refetchOnWindowFocus:false,queryFn:({signal})=>withProfileDeadline(async active=>{
    const cell=await readDiscoveryProtocol(config.client!,config.script!,active),address=await ccc.Address.fromScript(cell.cellOutput.lock,config.client!);
    return makeProfileReadScope(config.client!,cell,address,config.network!);
  },signal,20_000)});
  return {scope:query.data??null,loading:!config.error&&query.isPending,error:config.error??query.error,refresh:query.refetch};
}
