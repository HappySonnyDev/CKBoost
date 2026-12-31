import { ccc } from "@ckb-ccc/connector-react";
import config from "@/config/reward-workflow-unranked-test.json";
import { readCreationAuthorization } from "./creation-authorization";
import { REWARD_QA_PROFILE, assertRewardQaScope } from "./reward-qa-scope";
import { assertWorkflowBinding, readConfirmedRewardWorkflowCode, rewardWorkflowPoolScript, workflowCheck as check, workflowCurrent as current, workflowUnrankedOwner } from "./reward-workflow-code";
import type { WorkflowDeploymentStorage } from "./reward-workflow-deployment";
import { readWorkflowPool, unrankedInitialization, workflowCampaignFacts, type WorkflowInitializationPrepared } from "./reward-workflow-initialization";
import { readWorkflowReviewers } from "./reward-workflow-reviewers";
import { createWorkflowSignedAction } from "./reward-workflow-signed-action";

export const WORKFLOW_UNRANKED_TEST = config;
const actor = config.ownerLockHash as ccc.Hex;
const preparedSchema = "ckboost-workflow-unranked-test-initialize-prepared/v1";
const receiptSchema = "ckboost-workflow-unranked-test-initialize-receipt/v1";
type Guard = () => boolean;

export interface WorkflowUnrankedTestPrepared extends Omit<WorkflowInitializationPrepared, "schema"> {
  schema: typeof preparedSchema;
  actorLockHash: ccc.Hex;
}
export interface WorkflowUnrankedTestReceipt extends Omit<WorkflowUnrankedTestPrepared, "schema"> {
  schema: typeof receiptSchema;
  phase: "signed" | "broadcast-attempted";
}
type Review = WorkflowUnrankedTestPrepared | WorkflowUnrankedTestReceipt;

function asInitialization(value: Review): WorkflowInitializationPrepared {
  check((value.schema === preparedSchema || value.schema === receiptSchema) &&
    value.profileHash === REWARD_QA_PROFILE && value.campaignTypeId === config.campaignTypeId &&
    value.ownerLockHash === actor && value.actorLockHash === actor && value.stateTypeHash === config.stateTypeHash,
  "The unranked initialization does not match the reviewed QA campaign, pool or organizer.");
  return { ...value, schema: "ckboost-workflow-initialize-prepared/v1" };
}

export function validateWorkflowUnrankedTest(value: Review) {
  return unrankedInitialization.validate(asInitialization(value));
}

export async function readWorkflowUnrankedTest(signer: ccc.Signer, guard: Guard = () => true) {
  current(guard);
  assertWorkflowBinding();
  check(signer.client.addressPrefix === "ckt", "Use the independent QA Testnet client.");
  const snapshot = await readCreationAuthorization(signer, config.campaignTypeId, guard);
  assertRewardQaScope(snapshot);
  const campaign = snapshot.campaignCell;
  check(snapshot.signer === signer && snapshot.client === signer.client && snapshot.campaignTypeId === config.campaignTypeId &&
    campaign?.cellOutput.type?.hash() === config.campaignTypeHash, "The dedicated QA campaign changed.");
  const facts = workflowCampaignFacts(snapshot.protocolCell, campaign, config.campaignTypeId);
  check(facts.ownership.ownerLockHash === actor, "The dedicated QA campaign owner changed.");
  await readConfirmedRewardWorkflowCode(signer.client, guard);
  const pool = await readWorkflowPool(signer.client, campaign, guard);
  current(guard);
  const confirmed = pool ? await readWorkflowReviewers(signer, config.campaignTypeId, guard) : null;
  const seed = pool ? null : await signer.client.getCellLiveNoCache(config.initializationSeed, true, true);
  current(guard);
  const roles = snapshot.capabilities.roles;
  const canInitialize = !pool && snapshot.lockHash === actor && roles.owner && roles.organizer &&
    !!seed && seed.outPoint.eq(config.initializationSeed) && !seed.cellOutput.type && seed.outputData === "0x" &&
    seed.cellOutput.lock.eq(workflowUnrankedOwner()) && seed.cellOutput.capacity.toString() === config.seedCapacityShannons;
  return {
    title: facts.campaignData.metadata.title, ownerLockHash: actor, canInitialize,
    stateTypeHash: rewardWorkflowPoolScript(campaign.cellOutput.type!).hash(),
    pool: confirmed ? { outPoint: confirmed.pool.outPoint, state: confirmed.state } : null,
  };
}

export async function prepareWorkflowUnrankedTest(signer: ccc.Signer, guard: Guard = () => true): Promise<WorkflowUnrankedTestPrepared> {
  const prepared = await unrankedInitialization.prepare(signer, guard);
  const value: WorkflowUnrankedTestPrepared = { ...prepared, schema: preparedSchema, actorLockHash: actor };
  validateWorkflowUnrankedTest(value);
  return value;
}

export const workflowUnrankedTestReceiptKey = (id: string, signerHash: ccc.Hex) =>
  `ckboost:reward-workflow:unranked-test-initialize:${REWARD_QA_PROFILE}:${config.purpose}:${id}:${signerHash}:${config.stateTypeHash}`;

const action = createWorkflowSignedAction<WorkflowUnrankedTestPrepared, WorkflowUnrankedTestReceipt>({
  receiptSchema,
  key: workflowUnrankedTestReceiptKey,
  label: "Initialize QA unranked winner rewards",
  validate: validateWorkflowUnrankedTest,
  fresh: (signer, value, guard) => unrankedInitialization.fresh(signer, asInitialization(value), guard),
  receipt: (value, transactionHex) => ({ ...value, schema: receiptSchema, phase: "signed", transactionHex }),
});

export const readWorkflowUnrankedTestReceipt = (storage?: WorkflowDeploymentStorage) =>
  action.read(config.campaignTypeId, actor, storage);
export const signWorkflowUnrankedTest = action.sign;
export const broadcastWorkflowUnrankedTest = (signer: ccc.Signer, guard?: Guard, storage?: WorkflowDeploymentStorage) =>
  action.broadcast(signer, config.campaignTypeId, actor, guard, storage);
export const checkWorkflowUnrankedTest = action.confirmation;
