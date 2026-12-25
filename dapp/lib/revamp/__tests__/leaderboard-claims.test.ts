import {ccc} from "@ckb-ccc/connector-react";
import {getIsolatedRuntime} from "@/lib/ckb/isolated-runtime.mjs";
import {
  makeLeaderboardClaimLock, leaderboardClaimRecipient, readPublicLeaderboardSettlement,
  verifyLeaderboardClaimCode, prepareLeaderboardClaim, signAndSubmitLeaderboardClaim,
  readLeaderboardClaimReceipt, confirmLeaderboardClaim, submitLeaderboardClaim, leaderboardClaimReceiptKey,
  type LeaderboardClaimPin, type LeaderboardClaimReceipt,
} from "../leaderboard-claims";
import {makeProfileReadScope,readProfilePages,type ProfileReadScope} from "../profile-model";
import {adminUsersFixture} from "./admin-users-fixtures";
import {readDiscoveryProtocol} from "../discovery-cells";
import {reviewedQaDeploymentReaders} from "../reviewed-qa-deployment";
import {getRewardSettlementBinding,verifyRewardSettlementCode,type RewardSettlementBinding} from "../reward-settlement-binding";
import {encodeRewardSettlementLedger,rewardSettlementPeriodKey,rewardSettlementRequiredStorage} from "../reward-settlement-codec";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("../reviewed-qa-deployment",()=>({reviewedQaDeploymentReaders:jest.fn()}));
jest.mock("../discovery-cells",()=>({...jest.requireActual("../discovery-cells"),readDiscoveryProtocol:jest.fn()}));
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

// Synthetic parents and independent plain fee inputs. No provider, RPC or keys.
function dualAllocation() {
  const {client,protocolCell,scope,address,targetAddress,lock:recipient,targetLock} = adminUsersFixture();
  const {protocolHash} = scope;
  const code = `0x${"ab".repeat(80)}` as ccc.Hex;
  const deployment = ccc.Transaction.from({outputs: [{lock: recipient, type: pin.typeScript}], outputsData: [code]});
  const deployedPin = {...pin, protocolHash, outPoint: {txHash: deployment.hash(), index: 0}, dataHash: ccc.hashCkb(code), byteLength: 80};
  const claimCode = ccc.Cell.from({outPoint: deployedPin.outPoint, cellOutput: deployment.outputs[0], outputData: code});
  const registryTypeScript = ccc.Script.from({...recipient, args: h("8")});
  const ledgerTypeScript = ccc.Script.from({...recipient, args: h("9")});
  const registryTypeHash = registryTypeScript.hash();
  const periodId = "qa-claim";
  const periodKey = rewardSettlementPeriodKey(protocolHash, registryTypeHash, periodId);
  const payouts = [recipient,targetLock].map((lock,i)=>{
    const fullLock = makeLeaderboardClaimLock(deployedPin,periodKey,lock);
    const amount = i===0 ? 40_000_000n : 25_000_000n;
    const storageCkbShannons = rewardSettlementRequiredStorage({assetKind:0,assetScript:null},{fullLock,amount});
    return {rank:i+1, fullLock, amount, storageCkbShannons, outIndex:i+1};
  });
  const ledgerData = encodeRewardSettlementLedger({
    protocolHash, registryTypeHash, revision: 1n,
    records: [{
      periodId, configHash: h("a"), evidenceHash: h("b"), anchorHash: h("c"), anchorHeight: 8n,
      anchorTimeMs: 2000n, startAtMs: 1000n, endAtMs: 2000n, assetKind: 0, assetScript: null,
      totalAmount: 100_000_000n, awardedAmount: 65_000_000n, remainderAmount: 35_000_000n, payouts,
    }],
  });
  const settlement = ccc.Transaction.from({
    outputs: [{lock: ledgerTypeScript, type: ledgerTypeScript},
      ...payouts.map(p=>({lock:p.fullLock,capacity:p.amount+p.storageCkbShannons}))],
    outputsData: [ledgerData, "0x", "0x"],
  });
  const funds = ccc.Transaction.from({
    outputs: [recipient,targetLock].map(lock=>({lock,capacity:100_000_000_000n})), outputsData:["0x","0x"],
  });
  const cell = (tx:ccc.Transaction,index:number)=>ccc.Cell.from({
    outPoint:{txHash:tx.hash(),index},cellOutput:tx.outputs[index],outputData:tx.outputsData[index],
  });
  const ledger=cell(settlement,0), payout=cell(settlement,1), otherPayout=cell(settlement,2);
  const all=[ledger,claimCode,payout,otherPayout,cell(funds,0),cell(funds,1)];
  const find=(point:ccc.OutPointLike)=>all.find(c=>c.outPoint.eq(point));
  const spent=new Set<ccc.Cell>(), reserved=new Set<ccc.Cell>();
  const parents=new Map([settlement,funds].map(tx=>[tx.hash(),tx]));
  const readParent=jest.fn(async(hash:ccc.Hex)=>{
    const transaction=parents.get(hash);
    return transaction ? {transaction,status:"committed",blockNumber:11n,blockHash:h("d")} : undefined;
  });
  const getLive=jest.fn(async(point:ccc.OutPointLike,_withData:boolean,includeTxPool:boolean)=>{
    const found=find(point);
    if(!found)throw new Error("Unexpected cell read");
    return spent.has(found)||includeTxPool&&reserved.has(found)?undefined:found;
  });
  const send=jest.fn(async(tx:ccc.Transaction)=>tx.hash());
  Object.assign(client,{
    getKnownScript:jest.fn(async()=>({codeHash:h("e"),hashType:"type",cellDeps:[]})),
    getCellLiveNoCache:getLive,getCell:jest.fn(async(point:ccc.OutPointLike)=>find(point)),
    getTransaction:readParent,getTransactionNoCache:readParent,sendTransaction:send,
    getHeaderByNumberNoCache: jest.fn(async (number: bigint) => ({hash: h("d"), number})),
    getTipHeader: jest.fn(async () => ({number: 17n})),
  });
  const runtime = {schema: "ckboost-isolated-testnet-runtime/v6", network:"testnet",profileHash: pin.profileHash, protocol: {typeHash: protocolHash}, leaderboardClaim: deployedPin};
  jest.mocked(readDiscoveryProtocol).mockResolvedValue(protocolCell);
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as unknown as ReturnType<typeof getIsolatedRuntime>);
  jest.mocked(getRewardSettlementBinding).mockReturnValue({ledgerTypeScript, registryTypeScript} as RewardSettlementBinding);
  jest.mocked(verifyRewardSettlementCode).mockResolvedValue(claimCode);
  jest.mocked(readProfilePages).mockResolvedValue([ledger]);
  jest.mocked(reviewedQaDeploymentReaders).mockReturnValue(new Map([[deployment.hash(), async () => ({transaction: deployment, blockNumber: 10n})]]));

  function wallet(owner:ccc.Address,index:number){
    const ownerScope=makeProfileReadScope(client,protocolCell,owner,"testnet");
    const sign=jest.fn(async(tx:ccc.Transaction)=>{
      const signed=tx.clone();
      signed.witnesses=["0x","0x1234"];
      return signed;
    });
    const signer={
      client,getRecommendedAddressObj:jest.fn(async()=>owner),
      findCells:async function*(){yield cell(funds,index);},
      prepareTransaction:jest.fn(async(tx:ccc.Transaction)=>tx.clone()),
      signOnlyTransaction:sign,
    } as unknown as ccc.Signer;
    const prepare=()=>prepareLeaderboardClaim(ownerScope,signer,periodId);
    const saved=()=>readLeaderboardClaimReceipt(ownerScope,periodId,ownerScope.lockHash);
    return {scope:ownerScope,signer,sign,prepare,saved};
  }
  return {periodId,payout,otherPayout,spent,reserved,getLive,send,parents,first:wallet(address,0),second:wallet(targetAddress,1)};
}

afterEach(()=>{localStorage.clear();jest.restoreAllMocks();});
const canLeave=()=>window.dispatchEvent(new Event("beforeunload",{cancelable:true}));

async function savedClaim() {
  const {first,send,periodId,payout}=dualAllocation();
  const {scope,signer,sign,saved}=first;
  const tx=(await first.prepare()).transaction.clone();
  tx.witnesses=["0x","0x1234"];
  const receipt:LeaderboardClaimReceipt={
    schema:"ckboost-leaderboard-claim-receipt/v1",protocolHash:scope.protocolHash,periodId,actor:scope.lockHash,
    pool:{txHash:payout.outPoint.txHash,index:ccc.numToHex(payout.outPoint.index)},
    transactionHash:tx.hash(),transactionHex:ccc.hexFrom(tx.toBytes()),phase:"signed",
  };
  const key=leaderboardClaimReceiptKey(scope,periodId,scope.lockHash);
  localStorage.setItem(key,JSON.stringify(receipt));
  return {scope,signer,sign,send,saved,key,receipt,tx};
}

it.each([
  [undefined,"not-found"],["unknown","unknown"],["pending","pending"],["proposed","pending"],
  ["sent","pending"],["committed","confirming"],["rejected","rejected"],
] as const)("distinguishes a %s lookup without signing, submitting or clearing a receipt",async(status,expected)=>{
  const {scope,signer,sign,send,saved,receipt,tx}=await savedClaim();
  Object.assign(scope.client,{getTransactionNoCache:async()=>status?
    {status,transaction:tx,blockHash:h("d"),blockNumber:13n}:undefined});
  const report=jest.fn();
  const checking=confirmLeaderboardClaim(scope,receipt,report);
  if(status==="rejected")await expect(checking).rejects.toThrow(/rejected/);
  else await expect(checking).resolves.toBe(false);
  expect(report.mock.calls).toEqual([[expected]]);
  if(status){
    report.mockClear();
    const submitting=submitLeaderboardClaim(scope,signer,receipt,report);
    if(status==="rejected"||status==="unknown")await expect(submitting).rejects.toThrow(/rejected|unknown/);
    else await expect(submitting).resolves.toEqual(receipt);
    expect(report.mock.calls).toEqual([[expected]]);
  }
  expect(saved()).toEqual(receipt);
  expect(send).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("ignores an in-flight response with different witnesses even when its transaction hash matches",async()=>{
  const {scope,signer,sign,send,saved,receipt,tx}=await savedClaim();
  tx.witnesses=["0x","0xabcd"];
  expect(tx.hash()).toBe(receipt.transactionHash);
  Object.assign(scope.client,{getTransactionNoCache:async()=>({status:"pending",transaction:tx})});
  const report=jest.fn();
  await expect(confirmLeaderboardClaim(scope,receipt,report)).rejects.toThrow(/body/);
  await expect(submitLeaderboardClaim(scope,signer,receipt,report)).rejects.toThrow(/body/);
  expect(report).not.toHaveBeenCalled();
  expect(saved()).toEqual(receipt);
  expect(send).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("reports an absent attempted transaction without treating it as permission to send",async()=>{
  const {scope,signer,sign,send,saved,key,receipt}=await savedClaim();
  const attempted={...receipt,phase:"broadcast-attempted" as const};
  localStorage.setItem(key,JSON.stringify(attempted));
  const report=jest.fn();
  await expect(submitLeaderboardClaim(scope,signer,attempted,report)).rejects.toThrow(/outcome is unknown/);
  expect(report.mock.calls).toEqual([["not-found"]]);
  expect(saved()).toEqual(attempted);
  expect(send).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it.each(["check","submit"])("discards a late %s status if another tab updates the receipt",async action=>{
  const {scope,signer,sign,send,saved,key,receipt,tx}=await savedClaim();
  const attempted={...receipt,phase:"broadcast-attempted" as const};
  Object.assign(scope.client,{getTransactionNoCache:async()=>{
    localStorage.setItem(key,JSON.stringify(attempted));
    return {status:"pending",transaction:tx};
  }});
  const report=jest.fn();
  const result=action==="check"?confirmLeaderboardClaim(scope,receipt,report):submitLeaderboardClaim(scope,signer,receipt,report);
  await expect(result).rejects.toThrow(/receipt changed/);
  expect(report).not.toHaveBeenCalled();
  expect(saved()).toEqual(attempted);
  expect(send).not.toHaveBeenCalled();
  expect(sign).not.toHaveBeenCalled();
});

it("cannot broadcast after a submission check times out, even when its final wallet read returns late",async()=>{
  const {scope,signer,sign,send,saved,receipt}=await savedClaim();
  const actor=await signer.getRecommendedAddressObj();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  jest.mocked(signer.getRecommendedAddressObj).mockResolvedValueOnce(actor).mockImplementationOnce(async()=>{
    await gate;
    return actor;
  });
  const report=jest.fn();
  jest.useFakeTimers();
  try{
    const pending=expect(submitLeaderboardClaim(scope,signer,receipt,report)).rejects.toThrow(/timed out/);
    await jest.advanceTimersByTimeAsync(20_000);
    await pending;
    release();
    await jest.advanceTimersByTimeAsync(0);
    expect(saved()).toEqual(receipt);
    expect(report).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    await expect(submitLeaderboardClaim(scope,signer,receipt)).resolves.toMatchObject({phase:"broadcast-attempted"});
    expect(send).toHaveBeenCalledTimes(1);
    expect(sign).not.toHaveBeenCalled();
  }finally{release();jest.useRealTimers();}
});

it("marks an allocation claimed only when the payout output is spent on chain", async () => {
  const {first:{scope},periodId,payout,reserved,spent,getLive}=dualAllocation();
  reserved.add(payout);
  await expect(readPublicLeaderboardSettlement(scope, periodId)).resolves.toMatchObject({claims: [{claimed: false},{claimed:false}]});
  spent.add(payout);
  await expect(readPublicLeaderboardSettlement(scope, periodId)).resolves.toMatchObject({claims: [{claimed: true},{claimed:false}]});
  const payoutReads = getLive.mock.calls.filter(([point]) => payout.outPoint.eq(point));
  expect(payoutReads).toEqual([[payout.outPoint, true, false], [payout.outPoint, true, false]]);
});

it("reports wallet only after validation, saves the signature before submit and broadcasts once",async()=>{
  const {first,send,payout}=dualAllocation();
  const prepared=await first.prepare(),phases:string[]=[];
  expect(prepared.pool.outPoint.eq(payout.outPoint)).toBe(true);
  expect(prepared.claim.payout.amount).toBe(40_000_000n);
  expect(prepared.transaction.outputs[0].capacity).toBe(18_800_000_000n);
  expect(prepared.transaction.outputs[0].lock.eq(first.scope.walletLock)).toBe(true);
  send.mockImplementationOnce(async tx=>{
    expect(first.saved()).toMatchObject({phase:"broadcast-attempted",transactionHex:ccc.hexFrom(tx.toBytes())});
    return tx.hash();
  });
  const result=await signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared,phase=>{
    phases.push(phase);
    expect(send).not.toHaveBeenCalled();
    if(phase==="wallet"){
      expect(canLeave()).toBe(false);
      expect(first.sign).not.toHaveBeenCalled();
      expect(first.saved()).toBeNull();
    }else{
      expect(canLeave()).toBe(true);
      expect(first.sign).toHaveBeenCalledTimes(1);
      expect(first.saved()).toMatchObject({phase:"signed",transactionHash:prepared.transaction.hash()});
    }
  });
  expect(phases).toEqual(["wallet","submit"]);
  expect(first.saved()).toEqual(result);
  expect(localStorage.length).toBe(1);
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared)).rejects.toThrow(/saved claim/);
  expect(first.sign).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledTimes(1);
});

it("blocks a changed fee before the wallet phase",async()=>{
  const {first,send}=dualAllocation(),phase=jest.fn();
  const prepared=await first.prepare();
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,{...prepared,fee:prepared.fee+1n},phase))
    .rejects.toThrow(/fee changed/);
  expect(phase).not.toHaveBeenCalled();
  expect(first.sign).not.toHaveBeenCalled();
  expect(first.saved()).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("does not submit or persist a rejected signature and releases that owner's lock",async()=>{
  const {first,send}=dualAllocation(),phase=jest.fn();
  const prepared=await first.prepare();
  first.sign.mockRejectedValueOnce(new Error("User rejected the signature"));
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared,phase)).rejects.toThrow(/User rejected/);
  expect(canLeave()).toBe(true);
  expect(phase.mock.calls).toEqual([["wallet"]]);
  expect(first.saved()).toBeNull();
  expect(send).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  await signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared);
  expect(send).toHaveBeenCalledTimes(1);
});

it("keeps only an ID if the wallet reply is lost and checks both the transaction and the live allocation",async()=>{
  const {first,second,parents,send,payout,reserved}=dualAllocation();
  const reviewed=await first.prepare();
  first.sign.mockRejectedValueOnce(new Error("Lost connection"));
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,reviewed)).rejects.toThrow("Lost connection");
  const hash=reviewed.transaction.hash();
  expect(localStorage.length).toBe(1);
  expect(localStorage.getItem(localStorage.key(0)!)).toBe(hash);
  expect(first.saved()).toBeNull();
  expect((await second.prepare()).interruptedHash).toBeUndefined();
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,reviewed)).rejects.toThrow(/needs review/);
  reserved.add(payout);
  await expect(first.prepare()).rejects.toThrow(/reserved or spent/);
  reserved.clear();
  const retry=await first.prepare();
  expect(retry.interruptedHash).toBe(hash);
  first.sign.mockRejectedValueOnce({code:4001});
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,retry)).rejects.toEqual({code:4001});
  expect((await first.prepare()).interruptedHash).toBe(hash);
  parents.set(hash,reviewed.transaction);
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,retry)).rejects.toThrow(/previous claim was found/);
  expect(first.sign).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();
});

it("blocks the same owner concurrently while another claimant can sign and confirm independently",async()=>{
  const {first,second,parents,send,otherPayout}=dualAllocation();
  const a=await first.prepare(),b=await second.prepare();
  expect(a.periodId).toBe(b.periodId);
  expect(b.pool.outPoint.eq(otherPayout.outPoint)).toBe(true);
  expect(b.claim.payout.amount).toBe(25_000_000n);
  expect(b.transaction.outputs[0].lock.eq(second.scope.walletLock)).toBe(true);
  expect(b.transaction.outputs[0].capacity).toBe(18_800_000_000n);
  let release!:()=>void,opened!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  const ready=new Promise<void>(resolve=>{opened=resolve;});
  const mockSign=first.sign.getMockImplementation()!;
  first.sign.mockImplementationOnce(async tx=>{opened();await wait;return mockSign(tx);});
  const pending=signAndSubmitLeaderboardClaim(first.scope,first.signer,a);
  await Promise.race([ready,pending]);
  const duplicate=jest.fn();
  try{
    await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,a,duplicate)).rejects.toThrow(/in progress/);
    expect(duplicate).not.toHaveBeenCalled();
    expect(first.sign).toHaveBeenCalledTimes(1);
    expect(send).not.toHaveBeenCalled();
    await signAndSubmitLeaderboardClaim(second.scope,second.signer,b);
    expect(second.saved()).toMatchObject({actor:b.actor,pool:{index:"0x2"}});
    expect(first.saved()).toBeNull();
  }finally{release();}
  const receipt=await pending;
  expect(receipt).toMatchObject({actor:a.actor,pool:{index:"0x1"}});
  expect(send).toHaveBeenCalledTimes(2);
  parents.set(receipt.transactionHash,ccc.Transaction.fromBytes(receipt.transactionHex));
  await expect(confirmLeaderboardClaim(first.scope,receipt)).resolves.toBe(true);
  expect(first.saved()).toBeNull();
  expect(second.saved()?.transactionHash).toBe(b.transaction.hash());
});

it("detects insufficient storage before requesting a signature",async()=>{
  const {first,send}=dualAllocation(),phase=jest.fn();
  const prepared=await first.prepare();
  jest.spyOn(Storage.prototype,"setItem").mockImplementationOnce(()=>{throw new Error("Storage quota exceeded");});
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared,phase)).rejects.toThrow(/before signing/);
  expect(phase).not.toHaveBeenCalled();
  expect(first.sign).not.toHaveBeenCalled();
  expect(first.saved()).toBeNull();
  expect(canLeave()).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

it("stops before submit if the signed receipt cannot be stored after a successful probe",async()=>{
  const {first,send}=dualAllocation(),phase=jest.fn(p=>{
    if(p==="wallet"){
      expect(localStorage.length).toBe(1);
      expect(localStorage.getItem(localStorage.key(0)!)).toBe(prepared.transaction.hash());
      jest.spyOn(Storage.prototype,"setItem").mockImplementationOnce(()=>{throw new Error("Storage quota exceeded");});
    }
  });
  const prepared=await first.prepare();
  await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared,phase)).rejects.toThrow(/quota/);
  expect(canLeave()).toBe(true);
  expect(phase.mock.calls).toEqual([["wallet"]]);
  expect(first.sign).toHaveBeenCalledTimes(1);
  expect(first.saved()).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it("does not ask for a signature when another tab owns the claim lock",async()=>{
  const {first,send}=dualAllocation(),phase=jest.fn();
  const prepared=await first.prepare();
  const descriptor=Object.getOwnPropertyDescriptor(navigator,"locks");
  const request=jest.fn(async(_key:string,_options:LockOptions,callback:(lock:null)=>unknown)=>callback(null));
  Object.defineProperty(navigator,"locks",{configurable:true,value:{request}});
  try{
    await expect(signAndSubmitLeaderboardClaim(first.scope,first.signer,prepared,phase)).rejects.toThrow(/in progress/);
    expect(request).toHaveBeenCalledWith(expect.stringContaining(prepared.actor),{ifAvailable:true},expect.any(Function));
    expect(phase).not.toHaveBeenCalled();
    expect(first.sign).not.toHaveBeenCalled();
    expect(first.saved()).toBeNull();
    expect(send).not.toHaveBeenCalled();
  }finally{
    if(descriptor)Object.defineProperty(navigator,"locks",descriptor);
    else Reflect.deleteProperty(navigator,"locks");
  }
});

it.each(["missing block", "rejection", "wrong height", "wrong output", "changed receipt"])(
  "keeps the saved reward claim when confirmation has %s", async kind => {
    const {first, parents, send} = dualAllocation();
    const receipt = await signAndSubmitLeaderboardClaim(first.scope, first.signer, await first.prepare());
    const tx = ccc.Transaction.fromBytes(receipt.transactionHex);
    parents.set(receipt.transactionHash, tx);
    const key = leaderboardClaimReceiptKey(first.scope, receipt.periodId, receipt.actor);
    if (kind === "missing block") Object.assign(first.scope.client, {
      getTransactionNoCache: async () => ({status:"committed", blockNumber:11n, transaction:tx}),
      getHeaderByNumberNoCache: async () => undefined,
    });
    if (kind === "rejection") Object.assign(first.scope.client, {
      getTransactionNoCache: async () => ({status:"rejected"}),
    });
    if (kind === "wrong height") Object.assign(first.scope.client, {
      getHeaderByNumberNoCache: async () => ({hash:h("d"),number:10n}),
    });
    if (kind === "wrong output") localStorage.setItem(key,JSON.stringify({...receipt,pool:{...receipt.pool,index:"0x2"}}));
    if (kind === "changed receipt") Object.assign(first.scope.client, {
      getTipHeader: async () => {
        localStorage.setItem(key,JSON.stringify({...receipt, phase:"signed"}));
        return {number:17n};
      },
    });
    await expect(confirmLeaderboardClaim(first.scope, receipt)).rejects.toThrow(/canonical|receipt/i);
    expect(localStorage.getItem(key)).toBeTruthy();
    expect(first.sign).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  }
);

it("ignores a late confirmation after timeout and allows a read-only retry", async () => {
  const {first, parents, send} = dualAllocation();
  const receipt = await signAndSubmitLeaderboardClaim(first.scope, first.signer, await first.prepare());
  parents.set(receipt.transactionHash, ccc.Transaction.fromBytes(receipt.transactionHex));
  let release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const read = first.scope.client.getTransactionNoCache;
  Object.assign(first.scope.client, {
    getTransactionNoCache: async (hash: ccc.Hex) => { await waiting; return read(hash); },
  });
  jest.useFakeTimers();
  try {
    const attempt = expect(confirmLeaderboardClaim(first.scope, receipt)).rejects.toThrow("Claim confirmation timed out");
    await jest.advanceTimersByTimeAsync(20_000);
    await attempt;
    release();
    await jest.advanceTimersByTimeAsync(0);
    expect(first.saved()).toEqual(receipt);
    await expect(confirmLeaderboardClaim(first.scope, receipt)).resolves.toBe(true);
    expect(first.saved()).toBeNull();
    expect(first.sign).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  } finally { release(); jest.useRealTimers(); }
});
