import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "./runtime.mjs";
import {makeProfileReadScope} from "@/lib/revamp/profile-model";
import {readDiscoveryProtocol} from "@/lib/revamp/discovery-cells";
import {createPointsCheckpoint} from "@/lib/revamp/public-leaderboard-model";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";
import {poolCodesFor} from "@/lib/revamp/reward-pool-deployment";
import {getLeaderboardClaimPin} from "@/lib/revamp/leaderboard-claims";

/** Run only during the independent QA build. Never export raw transactions,
 * wallet data, user cells or an unverified partial index. */
export async function buildPointsIndex() {
  const runtime = getIsolatedRuntime();
  if (runtime.network !== "testnet" || runtime.profileHash !== REWARD_QA_PROFILE ||
      runtime.protocol.typeHash !== REWARD_QA_PROTOCOL) throw Error("Unexpected QA Points deployment.");
  const client = new ccc.ClientPublicTestnet({
    url:runtime.rpcUrl, fallbacks:["https://testnet.ckb.dev/"], timeout:8_000,
  });
  const signal = AbortSignal.timeout(120_000);
  const cell = await readDiscoveryProtocol(client, runtime.protocol.typeScript, signal);
  const scope = makeProfileReadScope(client, cell, ccc.Address.fromScript(cell.cellOutput.lock,client), "testnet");
  const index = await createPointsCheckpoint(scope, signal);
  console.error("Verified QA Points index",index.count,"transactions,",index.mints.length,"credits at block",index.height);
  // Only the RPC parameters ship with the early loader. Fetch fresh data in
  // the browser, and let the normal SDK consume matching responses.
  const claim = getLeaderboardClaimPin(scope);
  const deployment = runtime.communityAuthorization;
  if (!claim || claim.outPoint.txHash !== deployment.transactionHash) throw Error("Unexpected QA claim pin.");
  const cells = (code_hash: string, args = "0x", exact = false) => ({
    method: "get_cells",
    params: [{script:{code_hash,hash_type:"type",args},script_type:"type",
      script_search_mode:exact ? "exact" : "prefix",with_data:true},"asc",exact ? "0x1" : "0x64",null],
  });
  const live = (tx_hash:string,index:string) => ({
    method: "get_live_cell", params: [{index,tx_hash},true,true],
  });
  const scripts = scope.protocol.protocol_config.script_code_hashes;
  const requests = [
    cells(runtime.protocol.typeScript.codeHash,runtime.protocol.typeScript.args,true),
    {method:"get_tip_header",params:[]},
    cells(ccc.hexFrom(scripts.ckb_boost_user_type_code_hash)),
    cells(ccc.hexFrom(scripts.ckb_boost_campaign_type_code_hash)),
    {method:"get_transaction",params:[deployment.transactionHash]},
    {method:"get_header_by_number",params:[deployment.blockNumber]},
    live(deployment.transactionHash,ccc.numToHex(claim.outPoint.index)),
    ...poolCodesFor(runtime).map(pin => live(pin.transactionHash,pin.index)),
  ];
  return {index, requests};
}
