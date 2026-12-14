import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {makeLeaderboardClaimLock,leaderboardClaimRecipient,readPublicLeaderboardSettlement,verifyLeaderboardClaimCode,type LeaderboardClaimPin} from "../leaderboard-claims";
import {readProfilePages,type ProfileReadScope} from "../profile-model";
import {reviewedQaDeploymentReaders} from "../reviewed-qa-deployment";
import {getRewardSettlementBinding,verifyRewardSettlementCode,type RewardSettlementBinding} from "../reward-settlement-binding";
import {encodeRewardSettlementLedger,rewardSettlementPeriodKey} from "../reward-settlement-codec";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("../reviewed-qa-deployment",()=>({reviewedQaDeploymentReaders:jest.fn()}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({...jest.requireActual("@/lib/ckb/isolated-runtime.mjs"),getIsolatedRuntime:jest.fn()}));
jest.mock("../profile-model",()=>({...jest.requireActual("../profile-model"),readProfilePages:jest.fn()}));
jest.mock("../reward-settlement-binding",()=>({...jest.requireActual("../reward-settlement-binding"),getRewardSettlementBinding:jest.fn(),verifyRewardSettlementCode:jest.fn()}));
const h=(n:string)=>`0x${n.repeat(64)}` as ccc.Hex;
const pin:LeaderboardClaimPin={profileHash:h("1"),protocolHash:h("2"),typeScript:{codeHash:"0x00000000000000000000000000000000000000000000000000545950455f4944",hashType:"type",args:h("3")},outPoint:{txHash:h("4"),index:0},dataHash:h("5"),byteLength:31264};
it("binds the full recipient lock to the complete protocol and reward period",()=>{const target=ccc.Script.from({codeHash:h("6"),hashType:"type",args:h("7")}),lock=makeLeaderboardClaimLock(pin,h("8"),target);expect(leaderboardClaimRecipient(pin,lock,h("8"))?.eq(target)).toBe(true);expect(()=>leaderboardClaimRecipient(pin,lock,h("9"))).toThrow(/another protocol or reward period/);expect(leaderboardClaimRecipient(pin,ccc.Script.from({...lock,codeHash:h("a")}),h("8"))).toBeNull();});

it("uses the reviewed deployment read and still requires the live pin, exact output and six confirmations", async () => {
  const lock = ccc.Script.from({codeHash: h("6"), hashType: "type", args: h("7")});
  const code = `0x${"ab".repeat(80)}` as ccc.Hex;
  const transaction = ccc.Transaction.from({
    outputs: [...Array.from({length: 3}, () => ({lock})), {lock, type: pin.typeScript}],
    outputsData: ["0x", "0x", "0x", code],
  });
  const deployedPin = {
    ...pin,
    outPoint: {txHash: transaction.hash(), index: 3},
    dataHash: ccc.hashCkb(code),
    byteLength: 80,
  };
  const live = ccc.Cell.from({outPoint: deployedPin.outPoint, cellOutput: transaction.outputs[3], outputData: code});
  const client = {
    getCellLiveNoCache: jest.fn(async () => live),
    getTransactionNoCache: jest.fn(async () => { throw new Error("Full deployment read was used"); }),
    getTipHeader: jest.fn(async () => ({number: 15n})),
  };
  const scope = {network: "testnet", protocolHash: deployedPin.protocolHash, client} as unknown as ProfileReadScope;
  const signal = new AbortController().signal;
  const readReviewed = jest.fn(async () => ({transaction, blockNumber: 10n}));
  jest.mocked(reviewedQaDeploymentReaders).mockReturnValue(new Map([[transaction.hash(), readReviewed]]));

  await expect(verifyLeaderboardClaimCode(scope, deployedPin, signal)).resolves.toBe(live);
  expect(reviewedQaDeploymentReaders).toHaveBeenCalledWith(scope, signal);
  expect(client.getCellLiveNoCache).toHaveBeenCalledWith(deployedPin.outPoint, true, true);
  expect(readReviewed).toHaveBeenCalledTimes(1);

  client.getTipHeader.mockResolvedValueOnce({number: 14n});
  await expect(verifyLeaderboardClaimCode(scope, deployedPin)).rejects.toThrow(/six canonical confirmations/);
  client.getCellLiveNoCache.mockResolvedValueOnce(ccc.Cell.from({
    outPoint: live.outPoint,
    cellOutput: {...live.cellOutput, capacity: live.cellOutput.capacity + 1n},
    outputData: code,
  }));
  await expect(verifyLeaderboardClaimCode(scope, deployedPin)).rejects.toThrow(/no matching committed deployment/);
  await expect(verifyLeaderboardClaimCode(scope, {...deployedPin, dataHash: h("5")})).rejects.toThrow(/reviewed live pin/);
  expect(client.getTransactionNoCache).not.toHaveBeenCalled();
});

it("marks an allocation claimed only when the payout output is spent on chain", async () => {
  const recipient = ccc.Script.from({codeHash: h("6"), hashType: "type", args: h("7")});
  const code = `0x${"ab".repeat(80)}` as ccc.Hex;
  const deployment = ccc.Transaction.from({outputs: [{lock: recipient, type: pin.typeScript}], outputsData: [code]});
  const deployedPin = {...pin, outPoint: {txHash: deployment.hash(), index: 0}, dataHash: ccc.hashCkb(code), byteLength: 80};
  const claimCode = ccc.Cell.from({outPoint: deployedPin.outPoint, cellOutput: deployment.outputs[0], outputData: code});
  const registryTypeScript = ccc.Script.from({...recipient, args: h("8")});
  const ledgerTypeScript = ccc.Script.from({...recipient, args: h("9")});
  const registryTypeHash = registryTypeScript.hash();
  const periodId = "qa-claim";
  const fullLock = makeLeaderboardClaimLock(deployedPin, rewardSettlementPeriodKey(pin.protocolHash, registryTypeHash, periodId), recipient);
  const amount = 30_000_000_000n;
  const ledgerData = encodeRewardSettlementLedger({
    protocolHash: pin.protocolHash, registryTypeHash, revision: 1n,
    records: [{
      periodId, configHash: h("a"), evidenceHash: h("b"), anchorHash: h("c"), anchorHeight: 8n,
      anchorTimeMs: 2000n, startAtMs: 1000n, endAtMs: 2000n, assetKind: 0, assetScript: null,
      totalAmount: amount, awardedAmount: amount, remainderAmount: 0n,
      payouts: [{rank: 1, fullLock, amount, storageCkbShannons: 0n, outIndex: 1}],
    }],
  });
  const settlement = ccc.Transaction.from({
    outputs: [{lock: ledgerTypeScript, type: ledgerTypeScript}, {lock: fullLock, capacity: amount}],
    outputsData: [ledgerData, "0x"],
  });
  const ledger = ccc.Cell.from({outPoint: {txHash: settlement.hash(), index: 0}, cellOutput: settlement.outputs[0], outputData: ledgerData});
  const payout = ccc.Cell.from({outPoint: {txHash: settlement.hash(), index: 1}, cellOutput: settlement.outputs[1], outputData: "0x"});
  let spentOnChain = false;
  const client = {
    getCellLiveNoCache: jest.fn(async (point: ccc.OutPointLike, _withData: boolean, includeTxPool: boolean) => {
      const outPoint = ccc.OutPoint.from(point);
      if (outPoint.eq(ledger.outPoint)) return ledger;
      if (outPoint.eq(claimCode.outPoint)) return claimCode;
      if (outPoint.eq(payout.outPoint)) return includeTxPool || spentOnChain ? undefined : payout;
      throw new Error("Unexpected cell read");
    }),
    getTransactionNoCache: jest.fn(async () => ({transaction: settlement, status: "committed", blockNumber: 11n, blockHash: h("d")})),
    getHeaderByNumberNoCache: jest.fn(async () => ({hash: h("d")})),
    getTipHeader: jest.fn(async () => ({number: 17n})),
  };
  const scope = {network: "testnet", protocolHash: pin.protocolHash, client} as unknown as ProfileReadScope;
  const runtime = {schema: "ckboost-isolated-testnet-runtime/v6", profileHash: pin.profileHash, protocol: {typeHash: pin.protocolHash}, leaderboardClaim: deployedPin};
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as unknown as ReturnType<typeof getIsolatedRuntime>);
  jest.mocked(getRewardSettlementBinding).mockReturnValue({ledgerTypeScript, registryTypeScript} as RewardSettlementBinding);
  jest.mocked(verifyRewardSettlementCode).mockResolvedValue(claimCode);
  jest.mocked(readProfilePages).mockResolvedValue([ledger]);
  jest.mocked(reviewedQaDeploymentReaders).mockReturnValue(new Map([[deployment.hash(), async () => ({transaction: deployment, blockNumber: 10n})]]));

  await expect(readPublicLeaderboardSettlement(scope, periodId)).resolves.toMatchObject({claims: [{claimed: false}]});
  spentOnChain = true;
  await expect(readPublicLeaderboardSettlement(scope, periodId)).resolves.toMatchObject({claims: [{claimed: true}]});
  const payoutReads = client.getCellLiveNoCache.mock.calls.filter(([point]) => payout.outPoint.eq(point));
  expect(payoutReads).toEqual([[payout.outPoint, true, false], [payout.outPoint, true, false]]);
});
