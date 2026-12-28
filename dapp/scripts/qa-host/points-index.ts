import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "./runtime.mjs";
import {makeProfileReadScope} from "@/lib/revamp/profile-model";
import {readDiscoveryProtocol} from "@/lib/revamp/discovery-cells";
import {createPointsCheckpoint} from "@/lib/revamp/public-leaderboard-model";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "@/lib/revamp/reward-qa-scope";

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
  return index;
}
