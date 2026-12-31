import "@testing-library/jest-dom";
import {act,fireEvent,render,renderHook,screen,waitFor} from "@testing-library/react";
import {ccc} from "@ckb-ccc/connector-react";
import {useRewardPeriodSettlement} from "../use-reward-period-settlement";
import {rewardPeriodPools} from "../reward-period-pools";
import {getLeaderboardClaimPin,readPublicLeaderboardSettlement,type PublicLeaderboardSettlement} from "../leaderboard-claims";
import {rewardsFixture} from "@/test/fixtures/admin-rewards";
import {readDiscoveryProtocol} from "../discovery-cells";
import {readAdminRegistry} from "../admin-registry-service";
import {getRewardSettlementBinding,readRewardSettlementBinding} from "../reward-settlement-binding";
import {prepareRewardSettlementTransaction,sendPreparedRewardSettlement,submitSignedRewardSettlement,readRewardSettlementLedger,readRewardSettlementReceipt,confirmRewardSettlement} from "../reward-settlement-transactions";
import {readRewardSettlementSnapshot} from "../reward-settlement-history";
import {buildRewardSettlementPreview,rewardSettlementConfigDigest,rewardSettlementPeriodKey,type RewardSettlementSnapshot} from "../reward-settlement-model";
import {encodeAdminRegistry} from "../admin-registry-model";
import type {AdminRewardPeriod} from "../admin-rewards-model";
import {RewardPeriodSettlementContainer} from "@/components/revamp/reward-period-settlement-container";

let mockSigner:ccc.Signer|undefined,mockWalletClient:ccc.Client,mockClient:ccc.Client,mockProtocolCell:ccc.Cell,mockSignerInfo:object,mockRuntime:unknown;
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockWalletClient,signerInfo:mockSignerInfo})}}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>({protocolCell:mockProtocolCell,isLoading:false,error:null})}));
jest.mock("@/lib/ckb/current-deployment",()=>({currentDeployment:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("../discovery-read-client",()=>({getDiscoveryReadClient:()=>mockClient}));
jest.mock("../discovery-cells",()=>({readDiscoveryProtocol:jest.fn()}));
jest.mock("../admin-registry-service",()=>({readAdminRegistry:jest.fn()}));
jest.mock("../reward-settlement-binding",()=>({getRewardSettlementBinding:jest.fn(),readRewardSettlementBinding:jest.fn()}));
jest.mock("../reward-settlement-history",()=>({readRewardSettlementSnapshot:jest.fn()}));
jest.mock("../leaderboard-claims",()=>({getLeaderboardClaimPin:jest.fn(),readPublicLeaderboardSettlement:jest.fn()}));
jest.mock("../reward-settlement-transactions",()=>({prepareRewardSettlementTransaction:jest.fn(),sendPreparedRewardSettlement:jest.fn(),submitSignedRewardSettlement:jest.fn(),readRewardSettlementLedger:jest.fn(),readRewardSettlementReceipt:jest.fn(),confirmRewardSettlement:jest.fn()}));
const h=(n:number)=>`0x${n.toString(16).padStart(64,"0")}` as ccc.Hex;
let f:ReturnType<typeof rewardsFixture>,period:AdminRewardPeriod,snapshot:RewardSettlementSnapshot,binding:NonNullable<ReturnType<typeof getRewardSettlementBinding>>,ledger:Awaited<ReturnType<typeof readRewardSettlementLedger>>,prepared:Awaited<ReturnType<typeof prepareRewardSettlementTransaction>>,receipt:NonNullable<ReturnType<typeof readRewardSettlementReceipt>>;
const mockSign=jest.fn(),mockSend=jest.fn();
let consoleError:jest.SpyInstance;
beforeEach(()=>{
  jest.resetAllMocks();jest.mocked(getLeaderboardClaimPin).mockReturnValue({profileHash:"offline-fixture"} as ReturnType<typeof getLeaderboardClaimPin>);consoleError=jest.spyOn(console,"error");localStorage.clear();f=rewardsFixture();mockClient=f.client;mockWalletClient={addressPrefix:"ckt"} as ccc.Client;mockSignerInfo={};mockProtocolCell=f.protocolCell;
  mockSigner={client:mockWalletClient,getRecommendedAddressObj:jest.fn().mockResolvedValue(f.address),onReplaced:()=>()=>{}} as unknown as ccc.Signer;
  mockRuntime={network:"testnet",profileHash:h(70),protocol:{typeHash:f.scope.protocolHash},claimablePool:{typeHash:h(9),transactionHash:h(10),index:"0x0",dataHash:h(11),contractSize:100}};
  const asset=ccc.Script.from({codeHash:ccc.hexFrom(f.scope.protocol.protocol_config.script_code_hashes.ckb_boost_points_udt_type_code_hash),hashType:"type",args:f.scope.protocolHash});
  period={id:"controller-offline-period",name:"Offline controller test",startAtMs:1800000000000,endAtMs:1800000010000,timeZone:"UTC",asset:{id:asset.hash(),kind:"points",symbol:"Points",decimals:0,typeScript:{codeHash:asset.codeHash,hashType:asset.hashType,args:asset.args}},totalAmount:"100",tiers:[{fromRank:1,toRank:1,shareBps:4000},{fromRank:2,toRank:2,shareBps:2500},{fromRank:3,toRank:3,shareBps:1500},{fromRank:4,toRank:10,shareBps:2000}],eligibility:{minimumPoints:"1",minimumApprovedQuests:1,verification:"manual"}};
  const registryType=ccc.Script.from({codeHash:h(40),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h(41),f.scope.protocolHash))});
  const data={schema:"ckboost-admin-registry/v1" as const,protocolTypeHash:f.scope.protocolHash,revision:"1",tipping:{expirationSeconds:"0",approverLockHashes:[],thresholdsShannons:[]},attestations:[],periods:[period]};
  const registryCell=ccc.Cell.from({outPoint:{txHash:h(42),index:0},cellOutput:{lock:registryType,type:registryType},outputData:encodeAdminRegistry(data)});
  const ledgerType=ccc.Script.from({codeHash:h(50),hashType:"type",args:ccc.hexFrom(ccc.bytesConcat(h(51),f.scope.protocolHash))});
  binding={network:"testnet",profileHash:h(70),protocolHash:f.scope.protocolHash,registryTypeScript:registryType,ledgerTypeScript:ledgerType} as typeof binding;
  const ledgerCell=ccc.Cell.from({outPoint:{txHash:h(52),index:0},cellOutput:{lock:ledgerType,type:ledgerType},outputData:"0x"});
  ledger={cell:ledgerCell,data:{protocolHash:f.scope.protocolHash,registryTypeHash:registryType.hash(),revision:0n,records:[]}};
  snapshot={schema:"ckboost-reward-settlement-snapshot/v1",protocolHash:f.scope.protocolHash,registryTypeHash:registryType.hash(),period,periodKey:rewardSettlementPeriodKey(f.scope.protocolHash,registryType.hash(),period.id),configDigest:rewardSettlementConfigDigest(period),anchor:{number:"14",hash:h(14),timestampMs:period.endAtMs+1000,tipNumber:"20",confirmationTarget:6},participants:[{lockHash:f.targetLock.hash(),lockScript:f.targetLock,points:"2",approvedQuests:1,telegram:false,manual:true,userTypeId:h(60),userTypeHash:h(61)}],coverage:{historyComplete:true,eligibility:"current-records-at-confirmed-anchor",historicalApprovalTimeProven:false,transactionsScanned:1,mintTransactions:1,excludedSettlementTransactions:0,userCells:1,campaignCells:1,limitations:[]}};
  prepared={schema:"ckboost-reward-settlement-prepared/v1",beforeLedger:ledgerCell,storageCkbShannons:14400000000n,ledgerIncreaseShannons:1000000000n,feeShannons:1000n} as typeof prepared;
  receipt={schema:"ckboost-reward-settlement-pending/v1",transactionHash:h(80),periodId:period.id,phase:"broadcast-attempted"} as unknown as typeof receipt;
  jest.mocked(readDiscoveryProtocol).mockResolvedValue(mockProtocolCell);jest.mocked(readAdminRegistry).mockResolvedValue({available:true,unavailableReason:null,cell:registryCell,data,transactionHash:registryCell.outPoint.txHash});
  jest.mocked(getRewardSettlementBinding).mockReturnValue(binding);jest.mocked(readRewardSettlementBinding).mockReturnValue({available:true,binding,unavailableReason:null});
  jest.mocked(readRewardSettlementLedger).mockResolvedValue(ledger);jest.mocked(readRewardSettlementReceipt).mockReturnValue(null);jest.mocked(readRewardSettlementSnapshot).mockResolvedValue(snapshot);jest.mocked(prepareRewardSettlementTransaction).mockResolvedValue(prepared);
  jest.mocked(sendPreparedRewardSettlement).mockImplementation(async options=>{await options.revalidate?.();mockSign();await options.revalidate?.();await options.onBroadcast?.(receipt);mockSend();return receipt;});
  jest.mocked(confirmRewardSettlement).mockResolvedValue({status:"pending",transactionHash:receipt.transactionHash,message:"Awaiting six confirmations."});
});
afterEach(()=>{try{expect(consoleError).not.toHaveBeenCalled();}finally{consoleError.mockRestore();}});
const useController=({sessionKey="parent-session",enabled=true}:{sessionKey?:string;enabled?:boolean}={})=>useRewardPeriodSettlement({period,sessionKey,enabled});
async function prepare(result:{current:ReturnType<typeof useController>}){await waitFor(()=>expect(result.current.setupReady).toBe(true));await act(async()=>result.current.onPrepare());expect(result.current.phase).toBe("review");}

test("initialization and explicit preparation perform reads only; the prepared review has exact separate costs",async()=>{
  const {result}=renderHook(()=>useController());await prepare(result);
  expect(result.current).not.toHaveProperty("key");
  expect(result.current.preview?.payouts[0].amount).toBe("40");expect(result.current.storageCkbShannons).toBe("14400000000");expect(result.current.ledgerIncreaseShannons).toBe("1000000000");expect(result.current.feeShannons).toBe("1000");
  expect(mockSign).not.toHaveBeenCalled();expect(mockSend).not.toHaveBeenCalled();expect(sendPreparedRewardSettlement).not.toHaveBeenCalled();
  expect(readRewardSettlementSnapshot).toHaveBeenCalledWith(expect.objectContaining({ledgerType:binding.ledgerTypeScript,claimablePool:expect.objectContaining({codeHash:h(9)})}));
});
test("unconfigured setup allows a read-only snapshot but never constructs or signs a transaction",async()=>{
  jest.mocked(getRewardSettlementBinding).mockReturnValue(null);jest.mocked(readRewardSettlementBinding).mockReturnValue({available:false,binding:null,unavailableReason:"No reviewed ledger is deployed."});
  const {result}=renderHook(()=>useController());await waitFor(()=>expect(result.current.setupUnavailableReason).toContain("No reviewed"));await act(async()=>result.current.onPrepare());
  expect(result.current.phase).toBe("review");expect(result.current.preview).not.toBeNull();expect(result.current.setupReady).toBe(false);await act(async()=>result.current.onConfirm());expect(prepareRewardSettlementTransaction).not.toHaveBeenCalled();expect(mockSign).not.toHaveBeenCalled();
});
test("rebuilds the same anchored snapshot before sign and broadcast, then retains a pending hash without resending",async()=>{
  const {result}=renderHook(()=>useController());await prepare(result);await act(async()=>result.current.onConfirm());
  expect(mockSign).toHaveBeenCalledTimes(1);expect(mockSend).toHaveBeenCalledTimes(1);expect(readRewardSettlementSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({anchor:snapshot.anchor}));
  expect(result.current.transactionHash).toBe(receipt.transactionHash);expect(result.current.phase).toBe("awaiting");expect(result.current.error).toBeNull();expect(result.current.confirmationNotice).toContain("Awaiting six");
  await act(async()=>result.current.onConfirm());expect(mockSign).toHaveBeenCalledTimes(1);expect(mockSend).toHaveBeenCalledTimes(1);
});
test("changed scoring before signature rejects the review without opening the wallet",async()=>{
  const {result}=renderHook(()=>useController());await prepare(result);jest.mocked(readRewardSettlementSnapshot).mockResolvedValue({...snapshot,participants:snapshot.participants.map(row=>({...row,points:"3"}))});
  await act(async()=>result.current.onConfirm());expect(result.current.error).toContain("ranking, eligibility");expect(mockSign).not.toHaveBeenCalled();expect(mockSend).not.toHaveBeenCalled();
});
test("restores a durable receipt after reload and only checks confirmation",async()=>{
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);const {result}=renderHook(()=>useController());await waitFor(()=>expect(result.current.transactionHash).toBe(receipt.transactionHash));
  expect(confirmRewardSettlement).not.toHaveBeenCalled();expect(readRewardSettlementSnapshot).not.toHaveBeenCalled();await act(async()=>result.current.onConfirm());expect(mockSign).not.toHaveBeenCalled();
  await act(async()=>result.current.onCheckConfirmation());expect(confirmRewardSettlement).toHaveBeenCalledTimes(1);expect(result.current.transactionHash).toBe(receipt.transactionHash);expect(mockSend).not.toHaveBeenCalled();
});
test("a lost acknowledgement keeps the helper's saved transaction and never automatically retries",async()=>{
  const {result}=renderHook(()=>useController());await prepare(result);
  jest.mocked(sendPreparedRewardSettlement).mockImplementation(async options=>{await options.revalidate?.();mockSign();await options.onBroadcast?.(receipt);jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);mockSend();throw new Error("The acknowledgement was lost.");});
  await act(async()=>result.current.onConfirm());expect(result.current.transactionHash).toBe(receipt.transactionHash);expect(result.current.error).toContain("acknowledgement");await act(async()=>result.current.onConfirm());expect(mockSign).toHaveBeenCalledTimes(1);expect(mockSend).toHaveBeenCalledTimes(1);
});
test("a settled record blocks preparation and signing after local reload",async()=>{
  const record={periodId:period.id,awardedAmount:40n,remainderAmount:60n} as typeof ledger.data.records[number];jest.mocked(readRewardSettlementLedger).mockResolvedValue({...ledger,data:{...ledger.data,records:[record]}});
  const {result}=renderHook(()=>useController());await waitFor(()=>expect(result.current.phase).toBe("confirmed"));await act(async()=>result.current.onPrepare());await act(async()=>result.current.onConfirm());expect(result.current.settledRecord?.awardedAmount).toBe("40");expect(readRewardSettlementSnapshot).not.toHaveBeenCalled();expect(mockSign).not.toHaveBeenCalled();
});
function settledFixture(historical=false) {
  const record={
    periodId:period.id,configHash:rewardSettlementConfigDigest(period),evidenceHash:h(73),
    awardedAmount:40n,remainderAmount:60n,
  } as typeof ledger.data.records[number];
  const records=historical?[record,{...record,periodId:"later-period",evidenceHash:h(74)}]:[record];
  jest.mocked(readRewardSettlementLedger).mockResolvedValue({...ledger,data:{...ledger.data,records}});
  return {record,transactionHash:h(75),claims:[],finalPreview:null} satisfies PublicLeaderboardSettlement;
}

test("reload shows the verified latest append transaction without another ledger scan",async()=>{
  settledFixture();
  render(<RewardPeriodSettlementContainer period={period} enabled sessionKey="settled"/>);
  expect(await screen.findByText(ledger.cell.outPoint.txHash)).toBeInTheDocument();
  expect(screen.getByText("40 Points")).toBeInTheDocument();
  expect(screen.getByText("60 Points")).toBeInTheDocument();
  expect(screen.queryByRole("button",{name:/sign|confirmation|prepare/i})).not.toBeInTheDocument();
  expect(readPublicLeaderboardSettlement).not.toHaveBeenCalled();
  expect(confirmRewardSettlement).not.toHaveBeenCalled();
});

test("an older period shows its totals first, then its own verified transaction",async()=>{
  const source=settledFixture(true);
  let resolve!:(value:PublicLeaderboardSettlement)=>void;
  jest.mocked(readPublicLeaderboardSettlement).mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("confirmed"));
  expect(result.current.settledRecord?.awardedAmount).toBe("40");
  expect(result.current.settledRecord?.txHash).toBeUndefined();
  expect(result.current.transactionHash).toBeNull();
  expect(readPublicLeaderboardSettlement).toHaveBeenCalledWith(expect.anything(),period.id,expect.anything());
  await act(async()=>resolve(source));
  expect(result.current.settledRecord?.txHash).toBe(source.transactionHash);
  expect(result.current.transactionHash).toBe(source.transactionHash);
  expect(result.current.transactionHash).not.toBe(ledger.cell.outPoint.txHash);
  expect(result.current.preview).toBeNull();
});

test.each(["unavailable","different evidence"])("historical hash lookup with %s preserves the settlement lock",async reason=>{
  const source=settledFixture(true);
  if(reason==="unavailable")jest.mocked(readPublicLeaderboardSettlement).mockRejectedValue(new Error("offline"));
  else jest.mocked(readPublicLeaderboardSettlement).mockResolvedValue({...source,record:{...source.record,evidenceHash:h(99)}});
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("confirmed"));
  await act(async()=>result.current.onConfirm());
  expect(result.current.transactionHash).toBeNull();
  expect(result.current.settledRecord?.txHash).toBeUndefined();
  expect(result.current.settledRecord?.remainderAmount).toBe("60");
  expect(result.current.error).toBeNull();
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test("a late original transaction cannot appear after switching reward periods",async()=>{
  const first=settledFixture(true);
  let resolve!:(value:PublicLeaderboardSettlement)=>void;
  jest.mocked(readPublicLeaderboardSettlement).mockImplementationOnce(()=>new Promise(done=>{resolve=done;}));
  const {result,rerender}=renderHook(()=>useController());
  await waitFor(()=>expect(readPublicLeaderboardSettlement).toHaveBeenCalledTimes(1));
  const registry=await jest.mocked(readAdminRegistry).mock.results[0].value;
  period={...period,id:"later-period"};
  jest.mocked(readAdminRegistry).mockResolvedValue({...registry,data:{...registry.data,periods:[period]}});
  settledFixture();
  rerender();
  await waitFor(()=>expect(result.current.settledRecord?.periodId).toBe(period.id));
  await act(async()=>resolve(first));
  expect(result.current.transactionHash).toBe(ledger.cell.outPoint.txHash);
  expect(result.current.settledRecord?.periodId).toBe(period.id);
  expect(result.current.error).toBeNull();
});
test("a retained Signer whose actual account changes cannot sign the old Admin review",async()=>{
  const {result}=renderHook(()=>useController());await prepare(result);jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(f.targetAddress);await act(async()=>result.current.onConfirm());expect(mockSign).not.toHaveBeenCalled();expect(mockSend).not.toHaveBeenCalled();
});
test("late history results from an old client/session cannot repopulate the new review",async()=>{
  let resolve!:(value:RewardSettlementSnapshot)=>void;jest.mocked(readRewardSettlementSnapshot).mockImplementation(()=>new Promise(done=>{resolve=done;}));
  const {result,rerender}=renderHook(({sessionKey})=>useController({sessionKey}),{initialProps:{sessionKey:"first"}});await waitFor(()=>expect(result.current.setupReady).toBe(true));let pending!:Promise<void>|void;act(()=>{pending=result.current.onPrepare();});await waitFor(()=>expect(readRewardSettlementSnapshot).toHaveBeenCalled());
  mockWalletClient={addressPrefix:"ckt"} as ccc.Client;(mockSigner as unknown as {client:ccc.Client}).client=mockWalletClient;rerender({sessionKey:"next"});
  await act(async()=>{resolve(snapshot);await pending;});expect(result.current.preview).toBeNull();expect(mockSign).not.toHaveBeenCalled();expect(mockSend).not.toHaveBeenCalled();
});
test("a client replacement alone immediately invalidates the unsigned review",async()=>{
  const {result,rerender}=renderHook(()=>useController());await prepare(result);
  mockWalletClient={addressPrefix:"ckt"} as ccc.Client;(mockSigner as unknown as {client:ccc.Client}).client=mockWalletClient;rerender();
  expect(result.current.preview).toBeNull();expect(result.current.error).toBeNull();await act(async()=>result.current.onConfirm());expect(mockSign).not.toHaveBeenCalled();
});
test("rejected confirmation keeps the recorded hash and never prepares a replacement",async()=>{
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);jest.mocked(confirmRewardSettlement).mockResolvedValue({status:"rejected",transactionHash:receipt.transactionHash,message:"The node rejected this transaction. Inspect the saved evidence."});
  const {result}=renderHook(()=>useController());await waitFor(()=>expect(result.current.transactionHash).toBe(receipt.transactionHash));await act(async()=>result.current.onCheckConfirmation());
  expect(result.current.error).toContain("rejected");expect(result.current.transactionHash).toBe(receipt.transactionHash);expect(prepareRewardSettlementTransaction).not.toHaveBeenCalled();expect(mockSign).not.toHaveBeenCalled();expect(mockSend).not.toHaveBeenCalled();
});
test("a bounded setup read cannot resume further reads or overwrite its timeout after returning late",async()=>{
  jest.useFakeTimers();let resolve!:(cell:ccc.Cell)=>void;jest.mocked(readDiscoveryProtocol).mockImplementation(()=>new Promise(done=>{resolve=done;}));
  try{
    const {result}=renderHook(()=>useController());await act(async()=>{});expect(readDiscoveryProtocol).toHaveBeenCalledTimes(1);
    await act(async()=>{jest.advanceTimersByTime(45_001);});expect(result.current.phase).toBe("error");expect(result.current.error).toMatch(/timed out/i);
    await act(async()=>{resolve(mockProtocolCell);});expect(readAdminRegistry).not.toHaveBeenCalled();expect(result.current.phase).toBe("error");expect(mockSign).not.toHaveBeenCalled();
  }finally{jest.useRealTimers();}
});
describe("saved settlements in other assets",()=>{
  function withPools() {
    const preview=buildRewardSettlementPreview(snapshot);
    period.additionalPools=[
      {asset:{id:"ckb",symbol:"CKB",kind:"ckb",decimals:8},tiers:period.tiers,totalAmount:"100000000"},
      {asset:{id:h(71),symbol:"QAUDT",kind:"udt",decimals:0},tiers:period.tiers,totalAmount:"20"},
    ];
    const [,second,third]=rewardPeriodPools(period);
    const saved={...receipt,periodId:third.id,preview:{...preview,period:third,configDigest:rewardSettlementConfigDigest(third)}};
    return {second,third,saved};
  }
  it.each(["signed","broadcast-attempted"] as const)("shows only a verified sibling ID for a %s receipt and clears on wallet change",async phase=>{
    const {second,third,saved}=withPools();
    const read=jest.mocked(readRewardSettlementReceipt).mockImplementation((scope,pin,id)=>{
      if(id===second.id)throw new Error("Unrelated damaged receipt");
      return id===third.id ? {...saved,phase} : null;
    });
    const {result,rerender}=renderHook(({sessionKey})=>useController({sessionKey}),{initialProps:{sessionKey:"wallet1"}});
    expect(result.current.pendingPoolIds).toBeUndefined();
    await waitFor(()=>expect(result.current.pendingPoolIds).toEqual([third.id]));
    expect(read).toHaveBeenCalledWith(expect.objectContaining({lockHash:f.scope.lockHash}),binding,third.id);
    expect(read.mock.calls.map(call=>call[2])).toEqual([period.id,second.id,third.id]);
    expect(result.current.error).toBeNull();
    expect(result.current.transactionHash).toBeNull();
    read.mockReturnValue(null);
    rerender({sessionKey:"wallet2"});
    expect(result.current.pendingPoolIds).toBeUndefined();
    await waitFor(()=>expect(result.current.pendingPoolIds).toEqual([]));
    for(const action of [prepareRewardSettlementTransaction,confirmRewardSettlement,submitSignedRewardSettlement,sendPreparedRewardSettlement])
      expect(action).not.toHaveBeenCalled();
  });
  it.each(["outside QA","unverified binding","wrong config"])("omits untrusted sibling notices for %s",async cause=>{
    const {third,saved}=withPools();
    if(cause==="outside QA")mockRuntime=null;
    if(cause==="unverified binding")jest.mocked(readRewardSettlementBinding).mockReturnValue({available:false,binding:null,unavailableReason:"Unavailable"});
    saved.preview.configDigest=h(89);
    const read=jest.mocked(readRewardSettlementReceipt).mockImplementation((_scope,_pin,id)=>id===third.id?saved:null);
    const {result}=renderHook(()=>useController());
    await waitFor(()=>expect(result.current.phase).toBe("idle"));
    expect(result.current.pendingPoolIds??[]).toEqual([]);
    if(cause!=="wrong config")expect(read.mock.calls.map(call=>call[2])).toEqual([period.id]);
  });
});
test("the actual container exposes signing only after review and switches a saved pending result to check-only UI",async()=>{
  render(<RewardPeriodSettlementContainer period={period} enabled sessionKey="container-offline"/>);
  await waitFor(()=>expect(screen.getByRole("button",{name:"Prepare read-only review"})).toBeEnabled());expect(mockSign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Prepare read-only review"}));await waitFor(()=>expect(screen.getByRole("button",{name:"Confirm & sign"})).toBeEnabled());expect(mockSign).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button",{name:"Confirm & sign"}));await waitFor(()=>expect(screen.getByRole("button",{name:"Check confirmation"})).toBeEnabled());expect(screen.queryByRole("button",{name:"Confirm & sign"})).not.toBeInTheDocument();expect(mockSign).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(screen.getByText("Awaiting six confirmations.")).toHaveAttribute("role","status");
});
test("keeps the unsigned review, wallet request and persisted receipt distinct during confirmation",async()=>{
  let release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  let callbacks!:Parameters<typeof sendPreparedRewardSettlement>[0];
  jest.mocked(sendPreparedRewardSettlement).mockImplementation(async options=>{
    callbacks=options;await pending;await options.onBroadcast?.(receipt);return receipt;
  });
  const {result}=renderHook(()=>useController());await prepare(result);
  let operation!:Promise<void>|void;
  act(()=>{operation=result.current.onConfirm();});
  await waitFor(()=>expect(result.current.phase).toBe("validating"));
  expect(result.current.transactionHash).toBeNull();
  act(()=>callbacks.onSigning?.());
  expect(result.current.phase).toBe("signing");
  act(()=>callbacks.onSigned?.(receipt.transactionHash));
  expect(result.current.phase).toBe("signed");
  expect(result.current.transactionHash).toBe(receipt.transactionHash);
  await act(async()=>{release();await operation;});
  expect(result.current.phase).toBe("awaiting");
  expect(sendPreparedRewardSettlement).toHaveBeenCalledTimes(1);
});
test("leaving the page while the wallet request is outstanding rejects the later broadcast boundary",async()=>{
  let resolve!:()=>void;const wallet=new Promise<void>(done=>{resolve=done;});
  jest.mocked(sendPreparedRewardSettlement).mockImplementation(async options=>{await options.revalidate?.();mockSign();await wallet;await options.isCurrent();mockSend();return receipt;});
  const {result,unmount}=renderHook(()=>useController());await prepare(result);let pending!:Promise<void>|void;act(()=>{pending=result.current.onConfirm();});await waitFor(()=>expect(mockSign).toHaveBeenCalledTimes(1));
  unmount();await act(async()=>{resolve();await pending;});expect(mockSend).not.toHaveBeenCalled();
});

test("the isolated QA review and its rechecks allow a complete slow history read", async () => {
  const {result} = renderHook(() => useController());
  await waitFor(() => expect(result.current.setupReady).toBe(true));
  jest.useFakeTimers();
  try {
    jest.mocked(readRewardSettlementSnapshot).mockImplementation(
      () => new Promise(resolve => setTimeout(() => resolve(snapshot), 50_000)),
    );
    await act(async () => {
      const review = result.current.onPrepare();
      await jest.advanceTimersByTimeAsync(50_001);
      await review;
    });
    expect(result.current.phase).toBe("review");
    expect(mockSign).not.toHaveBeenCalled();
    await act(async () => {
      const send = result.current.onConfirm();
      await jest.advanceTimersByTimeAsync(100_010);
      await send;
    });
    expect(readRewardSettlementSnapshot).toHaveBeenCalledTimes(3);
    expect(mockSign).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
  } finally { jest.useRealTimers(); }
});

test("an expired review explains which step to retry and rejects the late result", async () => {
  const {result} = renderHook(() => useController());
  await waitFor(() => expect(result.current.setupReady).toBe(true));
  jest.useFakeTimers();
  try {
    let finish!: (value: RewardSettlementSnapshot) => void;
    jest.mocked(readRewardSettlementSnapshot).mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    await act(async () => {
      const review = result.current.onPrepare();
      await jest.advanceTimersByTimeAsync(120_001);
      await review;
    });
    expect(result.current.error).toMatch(/timed out while checking Points history and eligibility.*Retry the read-only review/);
    await act(async () => {finish(snapshot);});
    expect(result.current.phase).toBe("error");
    expect(result.current.preview).toBeNull();
    expect(prepareRewardSettlementTransaction).not.toHaveBeenCalled();
    await act(async () => result.current.onPrepare());
    expect(result.current.phase).toBe("review");
    expect(mockSign).not.toHaveBeenCalled();
    expect(mockSend).not.toHaveBeenCalled();
  } finally { jest.useRealTimers(); }
});

test("a slow QA receipt proof can finish beyond both former confirmation timeouts", async () => {
  const {record}=settledFixture(true);
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);
  jest.mocked(confirmRewardSettlement).mockImplementationOnce(async ({isCurrent})=>{
    await new Promise(resolve=>setTimeout(resolve,55_000));
    expect(await isCurrent()).toBe(true);
    return {status:"confirmed",transactionHash:receipt.transactionHash,record,ledger:ledger.cell,message:"Confirmed"};
  });
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("awaiting"));
  jest.useFakeTimers();
  try {
    await act(async()=>{
      const request=result.current.onCheckConfirmation();
      await jest.advanceTimersByTimeAsync(55_100);
      await request;
    });
    expect(result.current.phase).toBe("confirmed");
    expect(result.current.settledRecord?.txHash).toBe(receipt.transactionHash);
    expect(sendPreparedRewardSettlement).not.toHaveBeenCalled();
  } finally {jest.useRealTimers();}
});

test("expired QA confirmation leaves a check-only receipt and rejects late proof work", async () => {
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);
  let expired!:Parameters<typeof confirmRewardSettlement>[0];
  jest.mocked(confirmRewardSettlement).mockImplementationOnce(options=>{
    expired=options;
    return new Promise(()=>{});
  });
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("awaiting"));
  jest.useFakeTimers();
  try {
    await act(async()=>{
      const request=result.current.onCheckConfirmation();
      await jest.advanceTimersByTimeAsync(120_001);
      await request;
    });
    expect(expired.signal?.aborted).toBe(true);
    await expect(expired.isCurrent()).rejects.toThrow(/cancelled or expired/);
    expect(result.current.phase).toBe("awaiting");
    expect(result.current.transactionHash).toBe(receipt.transactionHash);
    expect(result.current.confirmationNotice).toMatch(/timed out.*No new signature/);
    expect(result.current.error).toBeNull();
    await act(async()=>result.current.onConfirm());
    expect(sendPreparedRewardSettlement).not.toHaveBeenCalled();
  } finally {jest.useRealTimers();}
});

test.each(["signed","broadcast-attempted"] as const)("restores a %s receipt without assuming network inclusion or resending",async phase=>{
  jest.mocked(readRewardSettlementReceipt).mockReturnValue({...receipt,phase});
  jest.mocked(confirmRewardSettlement).mockResolvedValueOnce({status:"unknown",transactionHash:receipt.transactionHash,message:"The node cannot find this transaction yet."});
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("awaiting"));
  expect(result.current.confirmationNotice).toContain(phase==="signed"?"No submission attempt":"Submission was attempted");
  await act(async()=>result.current.onCheckConfirmation());
  expect(result.current.confirmationNotice).toContain("cannot find");
  expect(result.current.confirmationNotice?.includes("No submission attempt")).toBe(phase==="signed");
  expect(result.current.transactionHash).toBe(receipt.transactionHash);
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test.each(["unchanged","changed inputs","attempted","pending"])("signed-only recovery after a reload: %s",async scenario=>{
  const preview=buildRewardSettlementPreview(snapshot);
  const saved={...receipt,phase:"signed" as const,preview};
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(saved);
  jest.mocked(confirmRewardSettlement).mockResolvedValueOnce({
    status:scenario==="pending"?"pending":"unknown",transactionHash:receipt.transactionHash,message:"Check status."
  });
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("awaiting"));
  expect(result.current.onReviewSigned).toBeUndefined();
  await act(async()=>result.current.onCheckConfirmation());
  expect(result.current.onSubmitSigned).toBeUndefined();
  if(scenario==="pending"){
    expect(result.current.onReviewSigned).toBeUndefined();
    return;
  }
  expect(result.current.onReviewSigned).toBeDefined();
  if(scenario==="attempted")jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);
  prepared.transaction={hash:()=>scenario==="changed inputs"?h(99):saved.transactionHash} as ccc.Transaction;
  await act(async()=>result.current.onReviewSigned!());
  expect(mockSign).not.toHaveBeenCalled();
  expect(submitSignedRewardSettlement).not.toHaveBeenCalled();
  if(scenario!=="unchanged"){
    expect(result.current.phase).toBe("error");
    expect(result.current.onSubmitSigned).toBeUndefined();
    expect(result.current.transactionHash).toBe(saved.transactionHash);
    return;
  }
  expect(readRewardSettlementSnapshot).toHaveBeenCalledWith(expect.objectContaining({anchor:saved.preview.anchor}));
  expect(result.current.phase).toBe("review");
  expect(result.current.onSubmitSigned).toBeDefined();
  jest.mocked(submitSignedRewardSettlement).mockImplementation(async options=>{
    await options.revalidate();
    expect(options.receipt).toEqual(saved);
    return receipt;
  });
  await act(async()=>result.current.onConfirm());
  expect(submitSignedRewardSettlement).not.toHaveBeenCalled();
  await act(async()=>result.current.onSubmitSigned!());
  expect(submitSignedRewardSettlement).toHaveBeenCalledTimes(1);
  expect(sendPreparedRewardSettlement).not.toHaveBeenCalled();
  expect(mockSign).not.toHaveBeenCalled();
  expect(result.current.phase).toBe("awaiting");
  expect(result.current.onSubmitSigned).toBeUndefined();
  expect(result.current.onReviewSigned).toBeUndefined();
});

test("a local receipt needs exact confirmation even when the period already appears on the Ledger", async () => {
  const record=settledFixture(true).record;
  record.awardedAmount=8n;
  record.remainderAmount=12n;
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);
  jest.mocked(confirmRewardSettlement)
    .mockResolvedValueOnce({status:"unknown",transactionHash:receipt.transactionHash,message:"The node cannot find this transaction yet."})
    .mockResolvedValueOnce({status:"confirmed",transactionHash:receipt.transactionHash,record,ledger:ledger.cell,message:"Confirmed"});
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.phase).toBe("awaiting"));
  expect(result.current.settledRecord).toBeNull();
  expect(readPublicLeaderboardSettlement).not.toHaveBeenCalled();
  expect(result.current.error).toBeNull();
  expect(confirmRewardSettlement).not.toHaveBeenCalled();
  await act(async()=>result.current.onCheckConfirmation());
  expect(result.current.phase).toBe("awaiting");
  expect(result.current.confirmationNotice).toContain("cannot find");
  expect(result.current.transactionHash).toBe(receipt.transactionHash);
  expect(result.current.error).toBeNull();
  await act(async()=>result.current.onCheckConfirmation());
  expect(result.current.phase).toBe("confirmed");
  expect(result.current.confirmationNotice).toBeNull();
  expect(result.current.settledRecord).toMatchObject({txHash:receipt.transactionHash,awardedAmount:"8",remainderAmount:"12"});
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test.each(["prepare","confirm"])("an existing receipt discovered at %s only permits a status check",async step=>{
  const {result}=renderHook(()=>useController());
  await waitFor(()=>expect(result.current.setupReady).toBe(true));
  if(step==="confirm")await prepare(result);
  jest.mocked(readRewardSettlementReceipt).mockReturnValue(receipt);
  await act(async()=>step==="prepare"?result.current.onPrepare():result.current.onConfirm());
  expect(result.current.phase).toBe("awaiting");
  expect(result.current.error).toBeNull();
  expect(result.current.transactionHash).toBe(receipt.transactionHash);
  expect(mockSign).not.toHaveBeenCalled();
  expect(mockSend).not.toHaveBeenCalled();
});

test("an aborted setup read cannot replace the new in-flight review with a cancellation alert",async()=>{
  let finish!:()=>void;
  const active=new Promise<void>(resolve=>{finish=resolve;});
  jest.mocked(readDiscoveryProtocol).mockImplementationOnce(async()=>{await active;return mockProtocolCell;});
  const {result}=renderHook(()=>useController(),{reactStrictMode:true});
  await waitFor(()=>expect(readDiscoveryProtocol).toHaveBeenCalled());
  expect(result.current.error).toBeNull();
  expect(result.current.phase).toBe("preparing");
  await act(async()=>finish());
  await waitFor(()=>expect(result.current.setupReady).toBe(true));
  expect(result.current.error).toBeNull();
  expect(mockSign).not.toHaveBeenCalled();
});
