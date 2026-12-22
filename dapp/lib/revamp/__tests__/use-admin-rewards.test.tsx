import React from "react";
import {act,renderHook,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {useAdminRewards} from "../use-admin-rewards";
import {confirmAdminActivityBonus,saveAdminActivityBonus} from "../admin-rewards-transactions";
import {readAdminAchievements,readAdminRewardsAssets,type AdminAchievement} from "../admin-rewards-model";
import {readAdminRewardPeriods,saveAdminRewardPeriod} from "../admin-registry-service";
import {rewardsFixture} from "@/test/fixtures/admin-rewards";
let mockSigner:ccc.Signer|undefined,mockSignerInfo:object|undefined,mockWalletClient:object,mockProtocolCell:ccc.Cell;
let mockClient:ccc.Client;const mockRefresh=jest.fn().mockResolvedValue(undefined);
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockWalletClient,signerInfo:mockSignerInfo,open:jest.fn()})}}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>({protocolCell:mockProtocolCell,isLoading:false,error:null,isAdmin:true,refreshProtocolData:mockRefresh})}));
jest.mock("@/lib/providers/nostr-provider",()=>({useNostr:()=>({nostr:{}}),DEFAULT_NOSTR_RELAYS:[]}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:1})}));
jest.mock("@/lib/ckb/current-deployment",()=>({currentDeployment:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("../discovery-read-client",()=>({getDiscoveryReadClient:()=>mockClient}));
jest.mock("../admin-rewards-model",()=>({...jest.requireActual("../admin-rewards-model"),readAdminAchievements:jest.fn(),readAdminRewardsAssets:jest.fn()}));
jest.mock("../admin-registry-service",()=>({readAdminRewardPeriods:jest.fn(),saveAdminRewardPeriod:jest.fn()}));
jest.mock("../admin-rewards-transactions",()=>({saveAdminActivityBonus:jest.fn(),confirmAdminActivityBonus:jest.fn()}));
function deferred<T>(){let resolve!:(value:T)=>void;return{promise:new Promise<T>(yes=>resolve=yes),resolve};}
function setup(){const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});const wrapper=({children}:{children:React.ReactNode})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;return {...renderHook(()=>useAdminRewards(),{wrapper}),client};}
beforeEach(()=>{jest.clearAllMocks();const f=rewardsFixture();mockClient=f.client;mockWalletClient={};mockProtocolCell=f.protocolCell;mockSigner={getRecommendedAddressObj:jest.fn().mockResolvedValue(f.address)} as unknown as ccc.Signer;mockSignerInfo={signer:mockSigner};jest.mocked(readAdminAchievements).mockResolvedValue([]);jest.mocked(readAdminRewardsAssets).mockResolvedValue([{id:"ckb",kind:"ckb",symbol:"CKB",decimals:8}]);jest.mocked(readAdminRewardPeriods).mockResolvedValue({available:false,unavailableReason:"Registry deployment pending",periods:[]});});
describe("Rewards independent reads and actual wallet scope",()=>{
 it("queries no Admin data when disconnected or the actual wallet is not an Admin",async()=>{mockSigner=undefined;const disconnected=setup();expect(disconnected.result.current.access).toBe("disconnected");expect(readAdminAchievements).not.toHaveBeenCalled();disconnected.unmount();const f=rewardsFixture();mockSigner={getRecommendedAddressObj:jest.fn().mockResolvedValue(ccc.Address.fromScript({...f.lock,args:"0x33"},f.client))} as unknown as ccc.Signer;const denied=setup();await waitFor(()=>expect(denied.result.current.access).toBe("denied"));expect(readAdminAchievements).not.toHaveBeenCalled();});
 it("keeps an unconfigured period registry unknown without blocking real published achievements",async()=>{const {result}=setup();await waitFor(()=>expect(result.current.achievements.data).toEqual([]));await waitFor(()=>expect(result.current.registryAvailable).toBe(false));expect(result.current.periods.data).toBeNull();expect(result.current.registryUnavailableReason).toBe("Registry deployment pending");expect(result.current.access).toBe("allowed");});
 it("rejects a late Admin read after the same Signer begins returning a different account",async()=>{const pending=deferred<AdminAchievement[]>();jest.mocked(readAdminAchievements).mockReturnValue(pending.promise);const {result}=setup();await waitFor(()=>expect(readAdminAchievements).toHaveBeenCalledTimes(1));const f=rewardsFixture();jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(ccc.Address.fromScript({...f.lock,args:"0x33"},f.client));await act(async()=>pending.resolve([f.achievement]));await waitFor(()=>expect(result.current.access).toBe("denied"));expect(result.current.achievements.data).toBeNull();expect(result.current.achievement).toBeNull();expect(result.current.periods.data).toBeNull();});
 it("hides records immediately when protocol/client identity is replaced, and discards the old late result",async()=>{const pending=deferred<AdminAchievement[]>();jest.mocked(readAdminAchievements).mockReturnValueOnce(pending.promise);const {result,rerender}=setup();await waitFor(()=>expect(readAdminAchievements).toHaveBeenCalledTimes(1));mockSigner=undefined;mockSignerInfo=undefined;mockWalletClient={};rerender();expect(result.current.achievements.data).toBeNull();await act(async()=>pending.resolve([rewardsFixture().achievement]));expect(result.current.access).toBe("disconnected");expect(result.current.achievements.data).toBeNull();});
 it("does not replace independent definition errors with an empty list",async()=>{jest.mocked(readAdminAchievements).mockRejectedValue(new Error("Published registry incomplete"));const {result}=setup();await waitFor(()=>expect(result.current.achievements.error).toBe("Published registry incomplete"));expect(result.current.achievements.data).toBeNull();await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));});
 it("keeps a delayed Registry read loading after assets are ready instead of calling storage unavailable",async()=>{
  const pending=deferred<Awaited<ReturnType<typeof readAdminRewardPeriods>>>();jest.mocked(readAdminRewardPeriods).mockReturnValue(pending.promise);
  const {result}=setup();await waitFor(()=>expect(result.current.access).toBe("allowed"));await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));
  expect(result.current.assets.loading).toBe(false);expect(result.current.registryLoading).toBe(true);expect(result.current.registryAvailable).toBeNull();expect(result.current.registryError).toBeNull();expect(result.current.registryUnavailableReason).toBeNull();
  expect(saveAdminRewardPeriod).not.toHaveBeenCalled();
  await act(async()=>pending.resolve({available:true,unavailableReason:null,periods:[]}));
  await waitFor(()=>expect(result.current.registryAvailable).toBe(true));expect(result.current.registryLoading).toBe(false);expect(result.current.registryError).toBeNull();
 });
 it("exposes the actual Registry read failure separately from a successful undeployed capability result",async()=>{
  jest.mocked(readAdminRewardPeriods).mockRejectedValue(new Error("The reviewed registry state or executable is no longer live. Reload current policy."));
  const {result}=setup();await waitFor(()=>expect(result.current.registryError).toBe("The reviewed registry state or executable is no longer live. Reload current policy."));
  expect(result.current.access).toBe("allowed");expect(result.current.registryLoading).toBe(false);expect(result.current.registryAvailable).toBeNull();expect(result.current.registryUnavailableReason).toBeNull();
  expect(result.current.periods.error).toBe(result.current.registryError);expect(result.current.periods.data).toBeNull();expect(saveAdminRewardPeriod).not.toHaveBeenCalled();
 });
 it("configuration retry refetches Registry and assets without changing form scope, refreshing access or submitting",async()=>{
  const pending=deferred<Awaited<ReturnType<typeof readAdminRewardPeriods>>>();
  jest.mocked(readAdminRewardPeriods).mockRejectedValueOnce(new Error("Public RPC timed out")).mockReturnValueOnce(pending.promise);
  const {result}=setup();await waitFor(()=>expect(result.current.registryError).toBe("Public RPC timed out"));await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));
  const scopeKey=result.current.scopeKey,lock=result.current.currentLockHash,assets=result.current.assets.data;
  await act(async()=>result.current.onRetryConfiguration());await waitFor(()=>expect(result.current.registryLoading).toBe(true));
  expect(result.current.scopeKey).toBe(scopeKey);expect(result.current.currentLockHash).toBe(lock);expect(mockRefresh).not.toHaveBeenCalled();expect(readAdminAchievements).toHaveBeenCalledTimes(1);expect(readAdminRewardPeriods).toHaveBeenCalledTimes(2);expect(readAdminRewardsAssets).toHaveBeenCalledTimes(2);
  await act(async()=>pending.resolve({available:true,unavailableReason:null,periods:[]}));await waitFor(()=>expect(result.current.registryAvailable).toBe(true));
  expect(result.current.registryLoading).toBe(false);expect(result.current.registryError).toBeNull();expect(result.current.scopeKey).toBe(scopeKey);expect(result.current.assets.data).toEqual(assets);expect(result.current.currentLockHash).toBe(lock);expect(saveAdminRewardPeriod).not.toHaveBeenCalled();expect(mockRefresh).not.toHaveBeenCalled();
 });
 it("only a successful available:false read exposes an unavailable capability reason",async()=>{
  const {result}=setup();await waitFor(()=>expect(result.current.registryAvailable).toBe(false));
  expect(result.current.registryUnavailableReason).toBe("Registry deployment pending");expect(result.current.registryLoading).toBe(false);expect(result.current.registryError).toBeNull();expect(result.current.access).toBe("allowed");
 });
});

it("reopens the submitted bonus values on timeout and confirms the same receipt without signing again",async()=>{
  const {result,rerender}=setup();
  await waitFor(()=>expect(result.current.access).toBe("allowed"));
  const receipt={transactionHash:ccc.hexFrom(new Uint8Array(32).fill(5)),seconds:"259200",points:"321"};
  jest.mocked(saveAdminActivityBonus).mockImplementationOnce(async input=>{
    input.onBroadcast(receipt);
    throw new Error("Confirmation timeout");
  });
  await act(async()=>{await expect(result.current.onSaveBonus("3","321")).rejects.toThrow("Confirmation timeout");});
  rerender();
  expect(result.current.bonusOperation).toMatchObject({phase:"error",transactionHash:receipt.transactionHash});
  expect([result.current.bonusDays,result.current.bonusPoints]).toEqual(["3","321"]);
  await expect(result.current.onSaveBonus("2","200")).rejects.toThrow(/previous activity bonus/);
  const checkedCallback=result.current.onSaveBonus;
  await act(async()=>{await result.current.onSaveBonus(result.current.bonusDays,result.current.bonusPoints);});
  await expect(checkedCallback("3","321")).rejects.toThrow(/already been checked/);
  expect(saveAdminActivityBonus).toHaveBeenCalledTimes(1);
  expect(confirmAdminActivityBonus).toHaveBeenCalledTimes(1);
  expect(jest.mocked(confirmAdminActivityBonus).mock.calls[0][2]).toEqual(receipt);
  expect(result.current.bonusOperation).toMatchObject({phase:"confirmed",transactionHash:receipt.transactionHash});
});

it("does not turn a verified bonus into a new signing request when refreshing the page data fails",async()=>{
  const {result}=setup();
  await waitFor(()=>expect(result.current.access).toBe("allowed"));
  const receipt={transactionHash:ccc.hexFrom(new Uint8Array(32).fill(4)),seconds:"259200",points:"321"};
  mockRefresh.mockRejectedValueOnce(new Error("Refresh unavailable"));
  jest.mocked(saveAdminActivityBonus).mockImplementationOnce(async input=>{
    input.onBroadcast(receipt);
    return receipt;
  });
  const submit=result.current.onSaveBonus;
  await act(async()=>{await submit("3","321");});
  await waitFor(()=>expect(result.current.bonusOperation).toMatchObject({phase:"confirmed",transactionHash:receipt.transactionHash}));
  await expect(submit("3","321")).rejects.toThrow(/wallet or protocol changed/);
  expect(saveAdminActivityBonus).toHaveBeenCalledTimes(1);
});

it("keeps a period attempt on timeout and exposes a confirmation-only retry for the same wallet",async()=>{
  const {result}=setup();
  await waitFor(()=>expect(result.current.access).toBe("allowed"));
  const value={id:"dual-qa"} as Parameters<typeof saveAdminRewardPeriod>[2];
  const hash=ccc.hexFrom(new Uint8Array(32).fill(3));
  const pending=deferred<void>(),attempted=deferred<void>();
  jest.mocked(saveAdminRewardPeriod).mockImplementationOnce(async(_scope,_signer,_value,_guard,options)=>{
    options?.onPending?.(hash);
    options?.onStage?.("confirming");
    attempted.resolve();
    await pending.promise;
    throw new Error("Receipt status unavailable");
  }).mockResolvedValueOnce({transactionHash:hash});
  let saving!:Promise<unknown>;
  await act(async()=>{
    saving=result.current.onSavePeriod(value).catch(error=>error);
    await attempted.promise;
  });
  expect(result.current.periodOperation).toMatchObject({phase:"confirming",transactionHash:hash});
  await act(async()=>{pending.resolve();await saving;});
  expect(result.current.periodOperation).toMatchObject({phase:"error",transactionHash:hash});
  await expect(result.current.onSavePeriod(value)).rejects.toThrow(/original reward period/);
  await act(async()=>{
    await expect(result.current.onCheckPeriod()).resolves.toEqual({transactionHash:hash,periodId:value.id});
  });
  expect(saveAdminRewardPeriod).toHaveBeenCalledTimes(2);
  expect(jest.mocked(saveAdminRewardPeriod).mock.calls[1][4]?.confirmOnly).toBe(hash);
  expect(result.current.periodOperation.phase).toBe("confirmed");
  await expect(result.current.onCheckPeriod()).rejects.toThrow(/No saved/);
});

describe("Reward period owner changes",()=>{
  const first={id:"dual-qa",name:"First admin period"} as Parameters<typeof saveAdminRewardPeriod>[2];
  const second={...first,id:"other-qa",name:"Second admin period"};
  const hash=ccc.hexFrom(new Uint8Array(32).fill(3));
  const otherHash=ccc.hexFrom(new Uint8Array(32).fill(4));
  async function switchOwner(view:ReturnType<typeof setup>,address:ccc.Address){
    // Same Signer and client objects, as on a focus refetch after a silent change.
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(address);
    await act(async()=>{await view.client.invalidateQueries({predicate:q=>q.queryKey.at(-1)==="scope"});});
    await waitFor(()=>expect(view.result.current.currentLockHash).toBe(address.script.hash()));
    await waitFor(()=>expect(view.result.current.assets.data).toHaveLength(1));
  }
  it("rejects stale validated drafts, including after switching back to the original owner",async()=>{
    const view=setup(),f=rewardsFixture(),{result}=view;
    await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));
    const stale=result.current.onSavePeriod,scope=result.current.scopeKey;
    await switchOwner(view,f.targetAddress);
    expect(result.current.scopeKey).not.toBe(scope);
    await expect(stale(first)).rejects.toThrow(/wallet or protocol changed/);
    await switchOwner(view,f.address);
    await expect(stale(first)).rejects.toThrow(/wallet or protocol changed/);
    expect(saveAdminRewardPeriod).not.toHaveBeenCalled();
    expect(result.current.periodOperation.phase).toBe("idle");
  });
  it("stops a pending preparation when the form unmounts",async()=>{
    const view=setup();
    await waitFor(()=>expect(view.result.current.assets.data).toHaveLength(1));
    const address=deferred<ccc.Address>();
    jest.mocked(mockSigner!.getRecommendedAddressObj).mockReturnValueOnce(address.promise);
    let saving!:Promise<unknown>;
    act(()=>{saving=view.result.current.onSavePeriod(first);});
    view.unmount();
    address.resolve(rewardsFixture().address);
    await expect(saving).rejects.toThrow(/wallet or protocol changed/);
    expect(saveAdminRewardPeriod).not.toHaveBeenCalled();
  });
  it("restores each owner's submitted values and receipt when a different owner is active during failure",async()=>{
    const view=setup(),f=rewardsFixture(),{result}=view;
    await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));
    const started=deferred<void>(),finish=deferred<void>();
    jest.mocked(saveAdminRewardPeriod)
      .mockImplementationOnce(async(_scope,_signer,_value,_guard,options)=>{
        options?.onPending?.(hash);
        started.resolve();
        await finish.promise;
        throw new Error("Confirmation timed out");
      }).mockImplementationOnce(async(_scope,_signer,_value,_guard,options)=>{
        options?.onPending?.(otherHash);
        throw new Error("Second receipt pending");
      }).mockResolvedValueOnce({transactionHash:hash});
    let saving!:Promise<unknown>;
    await act(async()=>{saving=result.current.onSavePeriod(first).catch(error=>error);await started.promise;});
    await switchOwner(view,f.targetAddress);
    expect(result.current.periodInput).toBeNull();
    expect(result.current.periodOperation.phase).toBe("idle");
    await expect(result.current.onCheckPeriod()).rejects.toThrow(/No saved/);
    await act(async()=>{await expect(result.current.onSavePeriod(second)).rejects.toThrow(/Second receipt/);});
    await act(async()=>{finish.resolve();await saving;});
    expect(result.current.periodOperation).toMatchObject({phase:"error",transactionHash:otherHash});
    expect(result.current.periodInput).toEqual(second);
    await switchOwner(view,f.address);
    expect(result.current.periodOperation).toMatchObject({phase:"error",transactionHash:hash,error:"Confirmation timed out"});
    expect(result.current.periodInput).toEqual(first);
    await expect(result.current.onSavePeriod(second)).rejects.toThrow(/original reward period/);
    await act(async()=>{await expect(result.current.onCheckPeriod()).resolves.toEqual({periodId:first.id,transactionHash:hash});});
    const calls=jest.mocked(saveAdminRewardPeriod).mock.calls;
    expect(calls).toHaveLength(3);
    expect(calls[2][0].lockHash).toEqual(f.lock.hash());
    expect(calls[2][2]).toEqual(first);
    expect(calls[2][4]?.confirmOnly).toBe(hash);
  });
  it("rechecks the actual address after service success and recovers without resubmitting a cleared receipt",async()=>{
    const view=setup(),f=rewardsFixture(),{result}=view;
    await waitFor(()=>expect(result.current.assets.data).toHaveLength(1));
    jest.mocked(saveAdminRewardPeriod).mockImplementationOnce(async(_scope,_signer,_value,_guard,options)=>{
      options?.onPending?.(hash);
      jest.mocked(mockSigner!.getRecommendedAddressObj).mockResolvedValue(f.targetAddress);
      return {transactionHash:hash};
    });
    await act(async()=>{await expect(result.current.onSavePeriod(first)).rejects.toThrow(/wallet account changed/);});
    await waitFor(()=>expect(result.current.currentLockHash).toBe(f.targetLock.hash()));
    expect(result.current.periodOperation.phase).toBe("idle");
    expect(result.current.periodInput).toBeNull();
    await switchOwner(view,f.address);
    expect(result.current.periodOperation).toMatchObject({phase:"error",transactionHash:hash});
    await expect(result.current.onSavePeriod(first)).rejects.toThrow(/original reward period/);
    await act(async()=>{await expect(result.current.onCheckPeriod()).resolves.toEqual({periodId:first.id,transactionHash:hash});});
    expect(result.current.periodOperation.phase).toBe("confirmed");
    await expect(result.current.onSavePeriod(first)).rejects.toThrow(/original reward period/);
    expect(saveAdminRewardPeriod).toHaveBeenCalledTimes(1);
  });
});
