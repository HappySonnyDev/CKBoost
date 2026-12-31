import { ccc } from "@ckb-ccc/connector-react";
import { readCreationAuthorization } from "./creation-authorization";
import { openCommunityReceiptStorage } from "./community-receipt-storage";
import { verifyQaAchievementClaimSignature } from "./qa-achievements-claim-transactions";
import { assertRewardQaRuntime, assertRewardQaScope, REWARD_QA_PROFILE, REWARD_QA_PROTOCOL } from "./reward-qa-scope";
import { createWorkflowSignedAction, type WorkflowSignedStorage } from "./reward-workflow-signed-action";
import { workflowOperatorLock, workflowCheck as check, workflowCurrent as current, workflowWalletDeps, sameWorkflowCell } from "./reward-workflow-code";

// This one deployment creates an independent code cell. Existing pools keep their
// original script and code dependency. Never auto-select another funding input.
export const REVIEWER_RELEASE = {
  codeHash: "0x06909bd2028651548302660d2021b31aff206a37b48316f44fc4187dbdcc6cd3",
  bytes: 65112,
  transactionHash: "0x799560787b91aeaf58b867c4a44809033e727bdeb852a8c64accf5837dd934b5",
  input: {txHash: "0xd17e077b38c14cc1ef0cae126dcfdd499311da94a7cf4c3fbe02806fdc06787a", index: 2},
  inputCapacity: 7256747857496n,
  codeCapacity: 6524000000000n,
  fee: 200000n,
} as const;
const pin = REVIEWER_RELEASE;
const GENESIS = "0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606";
const key = () => ["ckboost", "qa-reviewer-release", REWARD_QA_PROFILE, pin.transactionHash].join(":");
type Guard = () => boolean;
export interface ReviewerReleaseReview {
  schema: "ckboost-qa-reviewer-review/v2";
  campaignTypeId: string;
  actorLockHash: ccc.Hex;
  transactionHash: ccc.Hex;
  transactionHex: ccc.Hex;
  growthShannons: string;
  feeShannons: string;
}
export interface ReviewerReleaseReceipt extends Omit<ReviewerReleaseReview, "schema"> {
  schema: "ckboost-qa-reviewer-receipt/v2";
  phase: "signed" | "broadcast-attempted";
}
type Value = ReviewerReleaseReview | ReviewerReleaseReceipt;

function bind(client: ccc.Client) {
  const r = assertRewardQaRuntime();
  check(r.revisionHash === "0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44" &&
    client.addressPrefix === "ckt" && client.url.replace(/\/$/,"") === "https://testnet.ckbapp.dev" &&
    (typeof window === "undefined" || window.location.origin === "http://localhost:9014"),
    "Open the independent Testnet QA release on localhost:9014.");
}
function build(bytes: ccc.HexLike) {
  check(ccc.bytesFrom(bytes).length === pin.bytes && ccc.hashCkb(bytes) === pin.codeHash,
    "The executable differs from the verified V2 release.");
  const lock = workflowOperatorLock();
  const input = ccc.CellInput.from({ previousOutput: pin.input });
  const type = ccc.Script.from({
    codeHash: "0x00000000000000000000000000000000000000000000000000545950455f4944",
    hashType: "type", args: ccc.hashTypeId(input, 0),
  });
  const code = ccc.CellOutput.from({ lock, type }, bytes);
  const tx = ccc.Transaction.from({
    inputs: [input], cellDeps: workflowWalletDeps(),
    outputs: [code, {lock, capacity: pin.inputCapacity - code.capacity - pin.fee}],
    outputsData: [ccc.hexFrom(bytes), "0x"],
    witnesses: [ccc.hexFrom(ccc.WitnessArgs.from({lock: ccc.hexFrom(new Uint8Array(85))}).toBytes())],
  });
  check(code.capacity === pin.codeCapacity && tx.hash() === pin.transactionHash,
    "The deployment amount or destination changed.");
  return tx;
}
export function validateReviewerRelease(value: Value) {
  check(value.transactionHash === pin.transactionHash && value.actorLockHash === workflowOperatorLock().hash() &&
    value.campaignTypeId === REWARD_QA_PROTOCOL && value.growthShannons === String(pin.codeCapacity) &&
    value.feeShannons === String(pin.fee) && typeof value.transactionHex === "string" && value.transactionHex.length < 140000,
    "The reviewed release, fee or account changed.");
  const tx = ccc.Transaction.fromBytes(value.transactionHex);
  const expected = build(tx.outputsData[0]);
  check(ccc.hexFrom(tx.toBytes()) === value.transactionHex && tx.hash() === expected.hash() && tx.witnesses.length === 1,
    "Unexpected V2 deployment body.");
  const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[0]);
  check(!witness.inputType && !witness.outputType && witness.lock && ccc.bytesFrom(witness.lock).length === 85 &&
    ("phase" in value ? value.schema === "ckboost-qa-reviewer-receipt/v2" :
      value.schema === "ckboost-qa-reviewer-review/v2" && tx.witnesses[0] === expected.witnesses[0]),
    "The reviewed V2 witness changed.");
  return {tx};
}
async function fresh(signer: ccc.Signer, value: Value, guard: Guard) {
  current(guard);
  const client = signer.client;
  bind(client);
  const {tx} = validateReviewerRelease(value);
  const lock = workflowOperatorLock();
  const funds = ccc.Cell.from({outPoint: pin.input, cellOutput: {lock,capacity: pin.inputCapacity},outputData:"0x"});
  const [genesis, live, known, wallet, auth] = await Promise.all([
    client.getHeaderByNumberNoCache(0), client.getCellLiveNoCache(pin.input,true,true),
    client.getTransactionNoCache(pin.transactionHash), signer.getRecommendedAddressObj(),
    readCreationAuthorization(signer,undefined,guard),
  ]);
  current(guard);
  assertRewardQaScope(auth);
  check(client === signer.client && genesis?.hash === GENESIS && wallet.script.eq(lock) &&
    auth.lockHash === lock.hash() && auth.capabilities.roles.admin,
    "Switch to the current QA administrator Account 1 (…2rlz).");
  check(!known && sameWorkflowCell(live,funds),
    "This deployment is already known or its input is no longer available. Check the original transaction.");
  if ("phase" in value) await verifyQaAchievementClaimSignature(tx,[funds],lock,0);
  current(guard);
  return tx;
}
const action = createWorkflowSignedAction<ReviewerReleaseReview,ReviewerReleaseReceipt>({
  receiptSchema:"ckboost-qa-reviewer-receipt/v2",key,label:"Deploy isolated QA reviewer code",
  validate: validateReviewerRelease, fresh,
  receipt:(value,transactionHex)=>({...value,transactionHex,schema:"ckboost-qa-reviewer-receipt/v2",phase:"signed"}),
});
export const reviewerRelease = {
  ...action,
  async confirmation(client: ccc.Client, receipt: ReviewerReleaseReceipt, guard: Guard = () => true) {
    bind(client);
    const result = await action.confirmation(client,receipt,guard);
    if (result.status === "confirmed") {
      const live = await client.getCellLiveNoCache({txHash:pin.transactionHash,index:0},true,true);
      current(guard);
      const {tx} = validateReviewerRelease(receipt);
      check(live?.cellOutput.eq(tx.outputs[0]) && live.outputData === tx.outputsData[0],
        "The reviewed QA code cell is not live.");
    }
    return result;
  },
};
export function reviewerReleaseStorage() {
  return openCommunityReceiptStorage(key(),raw=>{
    reviewerRelease.read(REWARD_QA_PROTOCOL,workflowOperatorLock().hash(),{getItem:()=>raw});
  });
}
export async function reviewReviewerRelease(signer: ccc.Signer, guard: Guard, storage: WorkflowSignedStorage, executable?: Uint8Array) {
  bind(signer.client);
  current(guard);
  const actor = workflowOperatorLock().hash();
  check(!reviewerRelease.read(REWARD_QA_PROTOCOL,actor,storage),"Check the saved QA release first.");
  const bytes = executable ?? await fetch("/qa/reward-workflow/v2.elf",{cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)})
    .then(async response=>{check(response.ok,"Could not load the reviewed code.");return new Uint8Array(await response.arrayBuffer());});
  check(bytes, "Could not read the QA executable.");
  const tx = build(bytes);
  const value: ReviewerReleaseReview = {
    schema:"ckboost-qa-reviewer-review/v2", campaignTypeId:REWARD_QA_PROTOCOL, actorLockHash:actor,
    transactionHex:ccc.hexFrom(tx.toBytes()), transactionHash:tx.hash(),
    growthShannons:String(pin.codeCapacity), feeShannons:String(pin.fee),
  };
  await fresh(signer,value,guard);
  return value;
}
