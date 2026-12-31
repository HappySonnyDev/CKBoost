import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "./runtime.mjs";
import {makeProfileReadScope,PROFILE_PAGE_SIZE} from "@/lib/revamp/profile-model";
import {tipPoolLock} from "@/lib/revamp/admin-tipping-model";
import {createTipPoolCheckpoint} from "@/lib/revamp/tipping-pool-history";
import type {AdminRegistryPin} from "@/lib/revamp/admin-registry-service";
import {readDiscoveryProtocol} from "@/lib/revamp/discovery-cells";
import {createPointsCheckpoint} from "@/lib/revamp/public-leaderboard-model";
import {pointsCheckpointDigest,pointsCheckpointFile} from "@/lib/revamp/leaderboard-checkpoint";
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
  const [checkpoint,tipPool] = await Promise.all([
    // Only the build walks all old Points transactions. Give that walk its
    // own deadline without extending the other readers or shipping a prefix
    // from an interrupted scan.
    createPointsCheckpoint(scope, AbortSignal.timeout(360_000)).catch(() => {
      console.error("QA Points checkpoint unavailable. Using the full live reader.");
      return undefined;
    }),
    // Recent deposits can leave the live balance ahead of the six-confirmation
    // chart. Ship the usual live reader when no verified checkpoint is ready.
    createTipPoolCheckpoint(scope, signal).catch(error => {
      console.error("QA pool checkpoint unavailable:",error.message);
      return undefined;
    }),
  ]);
  if (tipPool) console.error("Verified QA tipping pool",tipPool.count,"transactions at block",tipPool.height);
  let index;
  if (checkpoint) {
    const body = JSON.stringify(checkpoint);
    const digest = pointsCheckpointDigest(body);
    index = {body,digest,file:pointsCheckpointFile(digest)};
    console.error("Verified QA Points index",checkpoint.count,"transactions,",checkpoint.mints.length,"credits at block",checkpoint.height);
  }
  // Only the RPC parameters ship with the early loader. Fetch fresh data in
  // the browser, and let the normal SDK consume matching responses.
  const claim = getLeaderboardClaimPin(scope);
  const deployment = runtime.communityAuthorization;
  if (!claim || claim.outPoint.txHash !== deployment.transactionHash) throw Error("Unexpected QA claim pin.");
  const cells = (code_hash: string, args = "0x", exact = false, script_type = "type", limit = PROFILE_PAGE_SIZE) => ({
    method: "get_cells",
    params: [{script:{code_hash,hash_type:"type",args},script_type,
      script_search_mode:exact ? "exact" : "prefix",with_data:true},"asc",ccc.numToHex(limit),null],
  });
  const live = (tx_hash:string,index:string) => ({
    method: "get_live_cell", params: [{index,tx_hash},true,true],
  });
  const scripts = scope.protocol.protocol_config.script_code_hashes;
  const protocol = cells(runtime.protocol.typeScript.codeHash,runtime.protocol.typeScript.args,true,"type",1);
  const tip = {method:"get_tip_header",params:[]};
  const people = cells(ccc.hexFrom(scripts.ckb_boost_user_type_code_hash));
  const campaigns = cells(ccc.hexFrom(scripts.ckb_boost_campaign_type_code_hash));
  const pool = tipPoolLock(scope);
  const registry = runtime.adminRegistry as unknown as AdminRegistryPin;
  const policy = [registry.codeTypeScript,registry.typeScript].map(script => ({
    ...cells(ccc.hexFrom(script.codeHash),ccc.hexFrom(script.args),true), checkLive:true,
  }));
  const pages = {
    "/revamp":[protocol,campaigns],
    "/revamp/tipping":[protocol,...policy,cells(ccc.hexFrom(scripts.ckb_boost_tipping_type_code_hash)),
      people,cells(pool.codeHash,pool.args,true,"lock"),tip],
    "/revamp/leaderboard":[protocol,tip,people,campaigns,
    {method:"get_transaction",params:[deployment.transactionHash]},
    {method:"get_header_by_number",params:[deployment.blockNumber]},
    live(deployment.transactionHash,ccc.numToHex(claim.outPoint.index)),
    ...poolCodesFor(runtime).map(pin => live(pin.transactionHash,pin.index)),
    ],
  };
  return {index, tipPool, pages};
}
