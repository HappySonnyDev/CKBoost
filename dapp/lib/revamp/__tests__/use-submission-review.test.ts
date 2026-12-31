import { act, renderHook, waitFor } from "@testing-library/react";
import { ccc } from "@ckb-ccc/connector-react";
import { cccA } from "@ckb-ccc/core/advanced";
import type { CampaignDataLike } from "ssri-ckboost/types";
import { assertReviewComplete, useSubmissionReview } from "../use-submission-review";
import {markReviewedDeposit,returnAfterConfirmedDeposit,startReviewFunding} from "../submission-review-feedback";
import {encodeCampaignReviewers,REVIEWER_QA_PROTOCOL} from "../reviewer-access";
import { buildReviewQueue } from "../submission-review";
import { REVIEW_AUTH_TIMEOUT_MS, REVIEW_SCAN_TIMEOUT_MS } from "../review-request";
import {clearReviewReceipt, readReviewReceipt, reviewReceiptKey} from "../review-approval-receipt";

const mockFetch = jest.fn();
const mockDirectApprove = jest.fn();
const mockProxyApprove = jest.fn();
const mockProtocol = jest.fn();
const mockCampaign = jest.fn();
const mockFundingRead=jest.fn();
let mockFundingEnabled=false;
let mockFundingMissing=false;
let mockConfirmationTarget = 1;
jest.mock("../reviewer-access-code",()=>({reviewerPermissionsEnabled:()=>mockFundingEnabled,verifyReviewerCodes:jest.fn(async()=>{})}));
jest.mock("../completion-approval-funding",()=>({readCompletionApprovalFunding:(...args:unknown[])=>mockFundingRead(...args)}));
let mockServiceSigner: ccc.Signer;
jest.mock("@ckb-ccc/connector-react", () => ({ccc: {useSigner: jest.fn(), hexFrom: (value: unknown) => value, stringify: JSON.stringify,
  Transaction: jest.requireActual("@ckb-ccc/core").ccc.Transaction,
  Cell: {from: (value: unknown) => value}}, ssri: {ExecutorJsonRpc: jest.fn()}}));
jest.mock("../../../../packages/ssri-ckboost/dist/index.js", () => ({Campaign: jest.fn()}));
jest.mock("../../../../packages/ssri-ckboost/dist/generated/index.js", () => ({
  CampaignData: {decode: (value: unknown) => value}, ProtocolData: {decode: (value: unknown) => value},
  UserData: {decode: (value: unknown) => value}, ConnectedTypeID: {encode: () => "0x00"},
}));
jest.mock("@/lib/services/protocol-service", () => ({ProtocolService: jest.fn().mockImplementation(() => ({getProtocolCell: () => mockProtocol()}))}));
jest.mock("@/lib/services/campaign-admin-service", () => ({CampaignAdminService: jest.fn().mockImplementation((serviceSigner: ccc.Signer) => {mockServiceSigner=serviceSigner;return {fetchCampaignSubmissions: mockFetch, approveCompletion: mockDirectApprove, approveCompletionViaProxy: mockProxyApprove};})}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: (...args: unknown[]) => mockCampaign(...args)}));
jest.mock("@/lib/ckb/deployment-manager", () => ({deploymentManager: {getCurrentNetwork: () => "testnet", getContractOutPoint: () => ({txHash: "0x00", index: 0}), getContractCodeHash: () => `0x${"11".repeat(32)}`}}));
jest.mock("@/lib/providers/pending-transaction-provider", () => ({usePendingTransactions: () => ({confirmationTarget: mockConfirmationTarget, explorerBaseUrl: "https://explorer.test/transaction/"})}));

const id = `0x${"aa".repeat(32)}`;
const userId = `0x${"bb".repeat(32)}`;
const reviewer = `0x${"cc".repeat(32)}`;
const protocolHash = `0x${"22".repeat(32)}`;
const campaignHash = `0x${"33".repeat(32)}`;
const campaignCode = `0x${"11".repeat(32)}`;
const lockCode = `0x${"66".repeat(32)}`;
const otherOwner = `0x${"77".repeat(32)}`;
const connected = (typeId: string, protocol = protocolHash) => `0x4c0000000c0000002c000000${typeId.slice(2)}${protocol.slice(2)}`;
const record = {campaign_type_id: id, quest_id: 0, submission_timestamp: 1000, submission_content: "Reviewed proof"};
function reviewProtocol() {
  return {
    protocol_config: {admin_lock_hash_vec: [reviewer], script_code_hashes: {
      ckb_boost_campaign_type_code_hash: campaignCode, ckb_boost_protocol_lock_code_hash: lockCode,
      ckb_boost_user_type_code_hash: `0x${"44".repeat(32)}`,
    }},
    endorsers_whitelist: [] as {endorser_lock_hash: string}[],
    campaigns_approved: [id],
  };
}
let protocol: ReturnType<typeof reviewProtocol>;
let campaign: Pick<CampaignDataLike, "starting_time" | "ending_time" | "endorser_lock_hash" | "staff_lock_hash_vec" | "quests">;
let currentHash: string;
let ownerHash: string;
let client: ReturnType<typeof reviewClient>;
let signer: NonNullable<ReturnType<typeof ccc.useSigner>>;
const currentRows = () => buildReviewQueue(campaign.quests, new Map([[0, [{...record, userTypeId: userId}]]])).byQuest.get(0)!;
const approvedCampaign = () => ({...campaign, quests: [{...campaign.quests[0], accepted_submission_user_type_ids: [userId]}]});
const receipt = (data: typeof campaign = approvedCampaign()) => ({status: "committed", transaction: {
  hash: () => "0xtx",
  inputs: [{previousOutput:{eq: (point:ccc.OutPoint) => point.txHash === `0x${"55".repeat(32)}` && point.index === 0n}}],
  outputs: [{type: {hash: () => campaignHash}, lock:{eq: () => true}}],
  outputsData: [data],
}});
function reviewClient() {
  return {
    findCellsByType: jest.fn(async function* () {yield {outputData: {submission_records: [record]}};}),
    waitTransaction: jest.fn(async () => receipt()),
    getTransactionWithHeader: jest.fn(async () => ({header: {timestamp: 123456}})),
    getTransactionNoCache: jest.fn(async ():Promise<{status:string;transaction?:{hash:()=>string}; blockHash?:string; blockNumber?:bigint} | undefined> => ({status: "pending"})),
    getHeaderByNumberNoCache: jest.fn(async (number: bigint) => ({number, hash: campaignHash, timestamp: 432100n})),
    getTipHeader: jest.fn(async () => ({number:111n})),
  };
}
const load = async () => {
  const hook = renderHook(() => useSubmissionReview(id));
  await waitFor(() => expect(hook.result.current.access).toBe("allowed"));
  return hook;
};

describe("live review authority and transaction lifecycle", () => {
  afterEach(() => jest.useRealTimers());
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfirmationTarget = 1;
    mockFundingEnabled=false;mockFundingMissing=false;
    mockFundingRead.mockImplementation(async()=>({campaignTypeId:id,questId:0,selectedCount:1,needsFunding:mockFundingMissing,assets:[{symbol:"QAUDT",decimals:0,required:"100",available:mockFundingMissing?"0":"100",shortfall:mockFundingMissing?"100":"0",suggested:mockFundingMissing?"100":"0"}],topupHref:`/revamp/campaign/${id}/funding?token=100`,campaignOutPoint:`0x${"55".repeat(32)}:0`,protocolOutPoint:`0x${"88".repeat(32)}:0`,campaignDataHex:campaign,protocolDataHex:protocol}));
    currentHash = reviewer;
    ownerHash = reviewer;
    protocol = reviewProtocol();
    campaign = {starting_time: 1, ending_time: 2, endorser_lock_hash: `0x${"00".repeat(32)}`, staff_lock_hash_vec: [], quests: [{
      quest_id: 0, accepted_submission_user_type_ids: [], sub_tasks: [], rewards_on_completion: [],
      points: 1, status: 0, completion_count: 0, completion_deadline: 2,
      metadata: {title: "Proof", short_description: "", long_description: "", requirements: "", difficulty: 1, time_estimate: 1},
    }]};
    mockProtocol.mockImplementation(async () => ({outPoint:{txHash:`0x${"88".repeat(32)}`,index:0n},outputData: protocol, cellOutput: {type: {hash: () => protocolHash}, lock:{hashType:"type"}}}));
    mockCampaign.mockImplementation(async () => ({outPoint:{txHash:`0x${"55".repeat(32)}`,index:0n},outputData: campaign, cellOutput: {type: {codeHash:campaignCode,hashType:"type",args:connected(id),hash: () => campaignHash},lock:{codeHash:lockCode,hashType:"type",args:connected(ownerHash)}}}));
    mockFetch.mockImplementation(async () => ({campaignData: campaign, submissions: new Map([[0, [{...record, userTypeId: userId}]]]), userDetails: new Map(), stats: {totalSubmissions: 1, pendingReview: 1, approved: 0}}));
    mockDirectApprove.mockResolvedValue("0xtx"); mockProxyApprove.mockResolvedValue("0xtx");
    client = reviewClient();
    signer = {client,sendTransaction:jest.fn(async()=>"0xtx"), getRecommendedAddressObj: jest.fn(async () => ({script: {hash: () => currentHash}}))} as unknown as typeof signer;
    jest.mocked(ccc.useSigner).mockReturnValue(signer);
  });

  it("runs one scan bracketed by exactly two access checks on initial Strict Mode mount", async () => {
    const {result} = renderHook(() => useSubmissionReview(id), {reactStrictMode: true});
    await waitFor(() => expect(result.current.access).toBe("allowed"));
    expect(mockProtocol).toHaveBeenCalledTimes(2);
    expect(mockCampaign).toHaveBeenCalledTimes(2);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [scan] = mockFetch.mock.invocationCallOrder;
    expect(mockCampaign.mock.invocationCallOrder[0]).toBeLessThan(scan);
    expect(mockProtocol.mock.invocationCallOrder[1]).toBeGreaterThan(scan);
  });

  it("reports scan progress without exposing submissions before the final role check", async () => {
    let finish!: () => void;
    const scan = new Promise<void>(resolve => {finish = resolve;});
    mockFetch.mockImplementationOnce(async () => {
      await scan;
      return {campaignData:campaign,submissions:new Map(),userDetails:new Map(),stats:{}};
    });
    const {result} = renderHook(() => useSubmissionReview(id));
    expect(result.current.access).toBe("loading");
    await waitFor(() => expect(result.current.access).toBe("scanning"));
    expect(result.current.dataset).toBeNull();
    expect(mockProtocol).toHaveBeenCalledTimes(1);
    protocol.protocol_config.admin_lock_hash_vec = [];
    await act(async () => finish());
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(result.current.deniedViewer).toBe(reviewer);
    expect(result.current.dataset).toBeNull();
    expect(mockProtocol).toHaveBeenCalledTimes(2);
  });

  it("drops the old queue and checks access again when a wallet reuses its signer", async () => {
    let replaced: () => void = () => {};
    const unsubscribe = jest.fn();
    Object.assign(signer, {onReplaced: (listener: () => void) => {
      replaced = listener;
      return unsubscribe;
    }});
    const {result, unmount} = await load();
    const previous = result.current;
    protocol.protocol_config.admin_lock_hash_vec = [];
    await act(async () => replaced());
    expect(result.current.dataset).toBeNull();
    await expect(previous.authorizeExport()).rejects.toThrow(/Reload/);
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    protocol = reviewProtocol();
    await act(async () => replaced());
    await waitFor(() => expect(result.current.access).toBe("allowed"));
    expect(result.current.dataset).not.toBe(previous.dataset);
    expect(signer.sendTransaction).not.toHaveBeenCalled();
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("does not scan contributor cells for a connected wallet without review permission", async () => {
    protocol.protocol_config.admin_lock_hash_vec = [];
    const {result} = renderHook(() => useSubmissionReview(id));
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.dataset).toBeNull();
  });
  it("shows a QA funding shortfall before SDK/wallet calls and permits a fresh approval after funding",async()=>{
    mockFundingEnabled=true;mockFundingMissing=true;const{result}=await load();await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.phase).toBe("error");expect(result.current.approval?.funding?.needsFunding).toBe(true);expect(result.current.approval?.funding?.topupHref).toContain("token=100");expect(result.current.busy).toBe(false);expect(mockDirectApprove).not.toHaveBeenCalled();expect(signer.sendTransaction).not.toHaveBeenCalled();
    mockFundingMissing=false;await act(async()=>result.current.approve(0,currentRows()));expect(mockDirectApprove).toHaveBeenCalledTimes(1);expect(result.current.approval?.phase).toBe("confirmed");
  });
  it("drops a stale shortfall on refresh without triggering approval or clearing a receipt", async () => {
    mockFundingEnabled = true;
    mockFundingMissing = true;
    const {result} = await load();
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval?.funding?.needsFunding).toBe(true);
    mockFundingMissing = false;
    await act(async () => result.current.refresh());
    expect(result.current.approval).toBeNull();
    expect(mockDirectApprove).not.toHaveBeenCalled();
    expect(signer.sendTransaction).not.toHaveBeenCalled();
    await act(async () => result.current.approve(0, currentRows()));
    expect(mockFundingRead).toHaveBeenCalledTimes(2);
    const receipt = result.current.approval;
    expect(receipt?.phase).toBe("confirmed");
    await act(async () => result.current.refresh());
    expect(result.current.approval).toEqual(receipt);
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
  });
  it("rejects a quote for different state and does not query the QA funding adapter by default",async()=>{
    const{result}=await load();await act(async()=>result.current.approve(0,currentRows()));expect(mockFundingRead).not.toHaveBeenCalled();
    mockFundingEnabled=true;mockFundingRead.mockResolvedValue({needsFunding:true,campaignOutPoint:"changed"});await act(async()=>result.current.approve(0,currentRows()));expect(result.current.approval?.message).toContain("changed while checking funding");expect(result.current.approval?.funding).toBeUndefined();expect(mockDirectApprove).toHaveBeenCalledTimes(1);
  });
  it("deduplicates selected contributor IDs before quoting or approving", async () => {
    mockFundingEnabled = true;
    const {result} = await load();
    const rows = currentRows();
    await act(async () => result.current.approve(0, [rows[0], rows[0]]));
    expect(mockFundingRead).toHaveBeenCalledWith(signer, id, 0, 1, expect.any(Function), 1);
    expect(mockDirectApprove).toHaveBeenCalledWith(id, 0, [userId]);
  });

  it("quotes the remaining quest queue while only approving the selected submission", async () => {
    mockFundingEnabled = true;
    const second = `0x${"72".repeat(32)}`, approved = `0x${"73".repeat(32)}`;
    campaign.quests[0].accepted_submission_user_type_ids = [approved];
    const rows = [userId, second, second, approved].map(userTypeId => ({...record, userTypeId}));
    mockFetch.mockResolvedValueOnce({campaignData:campaign, submissions:new Map([[0, rows], [1, rows]]), userDetails:new Map(), stats:{}});
    const {result} = await load();
    await act(async () => result.current.approve(0, currentRows()));
    expect(mockFundingRead).toHaveBeenCalledWith(signer, id, 0, 1, expect.any(Function), 2);
    expect(mockDirectApprove).toHaveBeenCalledWith(id, 0, [userId]);
  });

  it("rechecks revoked membership before any wallet signing", async () => {
    const {result} = await load();
    protocol.protocol_config.admin_lock_hash_vec = [];
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval?.phase).toBe("error");
    expect(result.current.access).toBe("denied");
    expect(mockDirectApprove).not.toHaveBeenCalled();
    expect(mockProxyApprove).not.toHaveBeenCalled();
  });
  it("blocks configured NFT rewards for direct admin approval before signing",async()=>{
    campaign.quests[0].rewards_on_completion=[{nft_assets:[{codeHash:campaignCode,hashType:"type",args:"0x"}],udt_assets:[],ckb_amount:0,points_amount:0}];
    const {result}=await load();await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.message).toContain("NFT reward approval is unavailable");expect(mockDirectApprove).not.toHaveBeenCalled();expect(mockProxyApprove).not.toHaveBeenCalled();expect(result.current.access).toBe("allowed");
  });

  it("rejects changed evidence and a wallet changing during the freshness check", async () => {
    const {result} = await load();
    client.findCellsByType.mockImplementationOnce(async function* () {yield {outputData: {submission_records: [{...record, submission_content: "Changed proof"}]}};});
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval?.message).toContain("updated their response");
    client.findCellsByType.mockImplementationOnce(async function* () {currentHash = `0x${"dd".repeat(32)}`; yield {outputData: {submission_records: [record]}};});
    await act(async () => result.current.approve(0, currentRows()));
    expect(mockDirectApprove).not.toHaveBeenCalled();
  });

  it("keeps a broadcast transaction pending without promoting the response or signing duplicates", async () => {
    const {result} = await load();
    client.waitTransaction.mockRejectedValue(new Error("Timed out"));
    // A committed RPC status can still be below the configured confirmation target.
    client.getTransactionNoCache.mockResolvedValue({status: "committed"});
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval?.phase).toBe("pending");
    expect(result.current.approval?.feedback).toBeUndefined();
    expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([]);
    await act(async () => result.current.approve(0, currentRows()));
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
    client.waitTransaction.mockResolvedValue(receipt());
    await act(async () => result.current.checkConfirmation());
    expect(client.waitTransaction).toHaveBeenLastCalledWith("0xtx", 1, 180000, 3000);
    expect(client.getHeaderByNumberNoCache).not.toHaveBeenCalled();
    expect(result.current.approval?.phase).toBe("confirmed");
    expect(result.current.approval?.feedback).toEqual({result:"approved",actorLockHash:reviewer,campaignTypeId:id});
    expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([userId]);
    expect(result.current.approvalTimes[`0:${userId}`]).toBe(123456);
  });

  it("routes an assigned reviewer through direct wallet approval and requires accepted IDs in the receipt", async () => {
    protocol.protocol_config.admin_lock_hash_vec = [];
    campaign.staff_lock_hash_vec = [reviewer];
    const {result} = await load();
    client.waitTransaction.mockResolvedValue(receipt(campaign));
    client.getTransactionNoCache.mockResolvedValue({status: "committed"});
    await act(async () => result.current.approve(0, currentRows()));
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
    expect(mockProxyApprove).not.toHaveBeenCalled();
    expect(result.current.approval?.phase).toBe("error");
    expect(result.current.approval?.feedback).toBeUndefined();
    expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([]);
  });

  it("uses the confirmed campaign output to resolve an earlier contributor's approval on the same quest", async () => {
    const earlier = otherOwner;
    campaign.quests[0].accepted_submission_user_type_ids = [earlier];
    const {result} = await load();
    const old = result.current.dataset!.context.campaignCell;
    const approval = receipt({...campaign, quests: [
      {...campaign.quests[0],accepted_submission_user_type_ids:[earlier,userId]},
    ]});
    const output = approval.transaction.outputs[0];
    approval.transaction.outputs.unshift({type:{hash: () => otherOwner},lock:{eq: () => false}});
    approval.transaction.outputsData.unshift(campaign);
    client.waitTransaction.mockResolvedValueOnce(approval);
    await act(async () => result.current.approve(0,currentRows()));
    expect(result.current.approval?.phase).toBe("confirmed");
    const {context,campaignData} = result.current.dataset!;
    expect(context.campaignCell).not.toBe(old);
    expect(context.campaignCell.outPoint).toEqual({txHash:"0xtx",index:1n});
    expect(context.campaignCell.cellOutput).toBe(output);
    expect(context.campaignCell.outputData).toBe(approval.transaction.outputsData[1]);
    expect(context.campaignData).toBe(campaignData);
    expect(campaignData.quests[0].accepted_submission_user_type_ids).toEqual([earlier,userId]);
    expect(result.current.approvalTimes).toEqual({[`0:${userId}`]:123456});
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each(["wrong transaction","different input","different lock","duplicate output"])(
    "keeps the existing approval history untouched for a %s", async mode => {
      const {result} = await load();
      const before = result.current.dataset;
      const approval = receipt();
      if (mode === "wrong transaction") approval.transaction.hash = () => "0xother";
      if (mode === "different input") approval.transaction.inputs[0].previousOutput.eq = () => false;
      if (mode === "different lock") approval.transaction.outputs[0].lock.eq = () => false;
      if (mode === "duplicate output") approval.transaction.outputs.push(approval.transaction.outputs[0]);
      client.waitTransaction.mockResolvedValueOnce(approval);
      await act(async () => result.current.approve(0,currentRows()));
      expect(result.current.approval?.phase).toBe("error");
      expect(result.current.dataset).toBe(before);
      expect(result.current.approvalTimes).toEqual({});
    });

  it("lets the currently granted verified owner review directly without an admin proxy", async () => {
    protocol.protocol_config.admin_lock_hash_vec=[];
    protocol.endorsers_whitelist=[{endorser_lock_hash:reviewer}];
    // Endorsement metadata is neither an ownership grant nor an extra restriction.
    campaign.endorser_lock_hash=otherOwner;
    const {result}=await load();
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.phase).toBe("confirmed");
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
    expect(mockProxyApprove).not.toHaveBeenCalled();
  });

  it("reports a direct reviewer failure without silently requesting proxy authority",async()=>{
    protocol.protocol_config.admin_lock_hash_vec=[];campaign.staff_lock_hash_vec=[reviewer];
    const {result}=await load();mockDirectApprove.mockRejectedValueOnce(new Error("Current reviewer input is no longer authorized"));
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.message).toBe("Current reviewer input is no longer authorized");
    expect(mockProxyApprove).not.toHaveBeenCalled();expect(client.waitTransaction).not.toHaveBeenCalled();
  });

  it("does not expose even the admin queue when the campaign lock belongs to another protocol",async()=>{
    const original=mockCampaign.getMockImplementation()!;
    mockCampaign.mockImplementation(async()=>{const cell=await original();cell.cellOutput.lock.args=connected(reviewer).replace(protocolHash.slice(2),"ff".repeat(32));return cell;});
    const {result}=renderHook(()=>useSubmissionReview(id));
    await waitFor(()=>expect(result.current.access).toBe("error"));
    expect(result.current.error).toContain("protocol binding is invalid");expect(mockFetch).not.toHaveBeenCalled();
  });

  it.each(["another-owner","ungranted-owner","metadata-only"])("does not scan for %s Organizer claims",async scenario=>{
    protocol.protocol_config.admin_lock_hash_vec=[];
    if(scenario!=="ungranted-owner") protocol.endorsers_whitelist=[{endorser_lock_hash:reviewer}];
    if(scenario!=="ungranted-owner") ownerHash=otherOwner;
    if(scenario==="metadata-only") campaign.endorser_lock_hash=reviewer;
    const {result}=renderHook(()=>useSubmissionReview(id));
    await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(mockFetch).not.toHaveBeenCalled();expect(mockDirectApprove).not.toHaveBeenCalled();expect(mockProxyApprove).not.toHaveBeenCalled();
  });

  it.each(["Organizer grant","reviewer assignment"])("checks revoked %s again at the actual wallet send",async role=>{
    protocol.protocol_config.admin_lock_hash_vec=[];
    if(role==="Organizer grant") protocol.endorsers_whitelist=[{endorser_lock_hash:reviewer}];
    else campaign.staff_lock_hash_vec=[reviewer];
    const {result}=await load();
    mockDirectApprove.mockImplementationOnce(async()=>{
      protocol.endorsers_whitelist=[];campaign.staff_lock_hash_vec=[];
      return mockServiceSigner.sendTransaction({} as ccc.TransactionLike);
    });
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.message).toContain("revoked before broadcast");
    expect(signer.sendTransaction).not.toHaveBeenCalled();expect(mockProxyApprove).not.toHaveBeenCalled();
  });

  it("allows retry after wallet cancellation without reporting a successful approval", async () => {
    const {result} = await load();
    mockDirectApprove.mockRejectedValueOnce(new Error("Wallet request cancelled"));
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval).toMatchObject({phase: "error", message: "You canceled the approval in your wallet."});
    expect(result.current.approval?.feedback?.result).toBe("canceled");
    expect(client.waitTransaction).not.toHaveBeenCalled();
    expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([]);
    await act(async () => result.current.approve(0, currentRows()));
    expect(result.current.approval?.phase).toBe("confirmed");
  });

  it("keeps an empty executor failure before the wallet distinct from a request to sign", async () => {
    const {result} = await load();
    let fail!: (error: Error) => void;
    mockDirectApprove.mockImplementationOnce(() => new Promise<string>((_, reject) => { fail = reject; }));
    let approval!: Promise<void>;
    act(() => { approval = result.current.approve(0, currentRows()); });
    await waitFor(() => expect(mockDirectApprove).toHaveBeenCalledTimes(1));
    expect(result.current.approval).toMatchObject({phase: "checking", message: expect.stringMatching(/Preparing the approval/)});
    await act(async () => { fail(new Error("")); await approval; });
    expect(result.current.approval).toMatchObject({phase: "error", message: expect.stringMatching(/No signature was requested/)});
    expect(signer.sendTransaction).not.toHaveBeenCalled();
    expect(result.current.busy).toBe(false);
    expect(client.waitTransaction).not.toHaveBeenCalled();
  });

  it("only reports rejection on a verified rejected status, never on a generic wallet or preparation error",async()=>{
    const {result}=await load();
    mockDirectApprove.mockRejectedValueOnce(Error("Approval request rejected by network"));
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.feedback).toBeUndefined();
    client.waitTransaction.mockRejectedValueOnce(Error("Stopped waiting"));
    client.getTransactionNoCache.mockResolvedValueOnce({status:"rejected",transaction:{hash:()=>"0xtx"}});
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval).toMatchObject({phase:"error",feedback:{result:"rejected"},message:"The network rejected this approval."});
  });

  it.each(["wrong transaction","missing transaction"])("preserves a direct approval through a rejection with %s until committed",async mismatch=>{
    const {result}=await load();
    client.waitTransaction.mockRejectedValueOnce(Error("Timed out"));
    client.getTransactionNoCache.mockResolvedValueOnce({status:"rejected",transaction:mismatch==="wrong transaction"?{hash:()=>campaignHash}:undefined});
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval).toMatchObject({phase:"pending",txHash:"0xtx"});
    expect(result.current.approval?.feedback).toBeUndefined();
    expect(result.current.busy).toBe(true);
    await act(async()=>result.current.approve(0,currentRows()));
    await act(async()=>result.current.checkConfirmation());
    expect(result.current.approval).toMatchObject({phase:"confirmed",feedback:{result:"approved"}});
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
  });

  it("checks a directly observed approval's witnesses without writing a QA receipt", async()=>{
    const tx=ccc.Transaction.from({witnesses:["0x1234"]}),other=tx.clone();
    other.witnesses=["0xab"];
    const send=jest.fn(async()=>tx.hash());
    Object.assign(client,{sendTransaction:send});
    jest.mocked(signer.sendTransaction).mockImplementationOnce(async function(this:ccc.Signer,signed){
      return this.client.sendTransaction(signed);
    });
    mockDirectApprove.mockImplementationOnce(()=>mockServiceSigner.sendTransaction(tx));
    client.waitTransaction.mockRejectedValue(Error("Timed out"));
    client.getTransactionNoCache.mockResolvedValueOnce({status:"rejected",transaction:other})
      .mockResolvedValueOnce({status:"rejected",transaction:tx});
    const {result}=await load();
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval).toMatchObject({phase:"pending",txHash:tx.hash()});
    expect(result.current.approval?.feedback).toBeUndefined();
    expect(localStorage.length).toBe(0);
    await act(async()=>result.current.checkConfirmation());
    expect(result.current.approval).toMatchObject({phase:"error",feedback:{result:"rejected"}});
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("counts unique submitted IDs only after the receipt includes the full batch",async()=>{
    const {result}=await load();
    const row=currentRows()[0];
    const batch=[row,{...row,userTypeId:otherOwner},{...row,userTypeId:campaignHash},row];
    const ids=[userId,otherOwner,campaignHash];
    client.waitTransaction.mockResolvedValueOnce(receipt({...campaign,quests:[
      {...campaign.quests[0],accepted_submission_user_type_ids:ids},
    ]}));
    await act(async()=>result.current.approve(0,batch));
    expect(result.current.approval).toMatchObject({phase:"confirmed",userTypeIds:ids,feedback:{result:"approved"}});
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
  });

  it("does not announce a previous signer's eventual confirmation after switching wallets",async()=>{
    const {result,rerender}=await load();
    client.waitTransaction.mockRejectedValueOnce(Error("Timed out"));
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.phase).toBe("pending");
    jest.mocked(ccc.useSigner).mockReturnValue({...signer} as typeof signer);
    rerender();
    await waitFor(()=>expect(result.current.access).toBe("allowed"));
    await act(async()=>result.current.checkConfirmation());
    expect(result.current.approval?.feedback).toBeUndefined();
    expect(mockDirectApprove).toHaveBeenCalledTimes(1);
  });

  it.each(["same","other-actor","other-quest","other-user","old-receipt","unconfirmed"])(
    "ties a post-deposit cancellation to a single matching approval attempt (%s)",async scenario=>{
      const {result}=await load();
      const selection={campaignTypeId:id,actorLockHash:reviewer,questId:scenario==="other-quest"?9:0,
        userTypeIds:[scenario==="other-user"?otherOwner:userId]};
      const deposit={campaignTypeId:id,actorLockHash:scenario==="other-actor"?otherOwner:reviewer,transactionHash:campaignHash};
      startReviewFunding(signer,selection);
      if(scenario!=="old-receipt")markReviewedDeposit(signer,deposit);
      if(scenario!=="unconfirmed")returnAfterConfirmedDeposit(signer,deposit);
      mockDirectApprove.mockRejectedValueOnce({code:4001}).mockRejectedValueOnce({code:4001});
      await act(async()=>result.current.approve(0,currentRows()));
      expect(result.current.approval?.feedback?.result).toBe(scenario==="same"?"funded-canceled":"canceled");
      expect(result.current.approval?.message).toBe(scenario==="same"
        ? "Your deposit was confirmed. You canceled the approval. Review the pending submissions before retrying."
        : "You canceled the approval in your wallet.");
      await act(async()=>result.current.approve(0,currentRows()));
      expect(result.current.approval?.feedback?.result).toBe("canceled");
      expect(result.current.approval?.message).not.toContain("deposit");
      expect(client.waitTransaction).not.toHaveBeenCalled();
    });

  it("hides an old queue immediately when a different signer connects", async () => {
    const {result, rerender} = await load();
    const oldSigner = signer;
    signer = {...oldSigner, getRecommendedAddressObj: jest.fn(async () => ({script: {hash: () => `0x${"ee".repeat(32)}`}}))} as unknown as typeof signer;
    jest.mocked(ccc.useSigner).mockReturnValue(signer);
    rerender();
    expect(result.current.dataset).toBeNull();
    await waitFor(() => expect(result.current.access).toBe("denied"));
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("rejects a changed account even when the connector keeps the same signer object",async()=>{
    const {result}=await load();const next=`0x${"dd".repeat(32)}`;protocol.protocol_config.admin_lock_hash_vec.push(next);currentHash=next;
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.dataset).toBeNull();expect(mockDirectApprove).not.toHaveBeenCalled();
    expect(result.current.approval?.message).toContain("account changed");
  });

  it("checks review permission again when SDK construction reaches the actual wallet send",async()=>{
    const {result}=await load();
    mockDirectApprove.mockImplementationOnce(async()=>{protocol.protocol_config.admin_lock_hash_vec=[];return await mockServiceSigner.sendTransaction({} as ccc.TransactionLike);});
    await act(async()=>result.current.approve(0,currentRows()));
    expect(result.current.approval?.message).toContain("revoked before broadcast");
    expect(signer.sendTransaction).not.toHaveBeenCalled();expect(result.current.access).toBe("denied");
  });

  it("does not let an older in-flight refresh roll back a confirmed approval",async()=>{
    const {result}=await load();let complete!: (value: unknown)=>void;
    const stale=new Promise(resolve=>{complete=resolve;});mockFetch.mockReturnValueOnce(stale);
    let refresh!:Promise<void>;act(()=>{refresh=result.current.refresh();});await waitFor(()=>expect(mockFetch).toHaveBeenCalledTimes(2));
    await act(async()=>result.current.approve(0,currentRows()));expect(result.current.approval?.phase).toBe("confirmed");
    await act(async()=>{complete({campaignData:campaign,submissions:new Map(),userDetails:new Map(),stats:{}});await refresh;});
    expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([userId]);
  });

  it("does not let an old account's late denial erase a newly authorized account's queue",async()=>{
    const {result,rerender}=await load();let complete!: (value: unknown)=>void;const slow=new Promise(resolve=>{complete=resolve;});mockProtocol.mockReturnValueOnce(slow);
    let approval!:Promise<void>;act(()=>{approval=result.current.approve(0,currentRows());});await waitFor(()=>expect(result.current.busy).toBe(true));
    const previous=signer;signer={...previous} as unknown as typeof signer;jest.mocked(ccc.useSigner).mockReturnValue(signer);rerender();
    await waitFor(()=>expect(result.current.dataset?.signer).toBe(signer));
    await act(async()=>{complete({outputData:{...protocol,protocol_config:{...protocol.protocol_config,admin_lock_hash_vec:[]}},cellOutput:{type:{hash:()=>protocolHash}}});await approval;});
    expect(result.current.access).toBe("allowed");expect(result.current.dataset?.signer).toBe(signer);expect(result.current.busy).toBe(false);
  });

  it("ends a hung permission read with Retry and ignores its late result after a successful retry", async () => {
    jest.useFakeTimers();
    let complete!: (value: unknown) => void;
    mockProtocol.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const { result } = renderHook(() => useSubmissionReview(id));
    await act(async () => { await Promise.resolve(); });
    expect(mockProtocol).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(REVIEW_AUTH_TIMEOUT_MS); });
    expect(result.current.access).toBe("error");
    expect(result.current.error).toMatch(/access check timed out.*Try again/);
    expect(mockFetch).not.toHaveBeenCalled();
    await act(async () => { await result.current.refresh(true); });
    expect(result.current.access).toBe("allowed");
    const retried = result.current.dataset;
    expect(mockCampaign).toHaveBeenCalledTimes(2);
    await act(async () => {
      complete({ outputData: { ...protocol, protocol_config: { ...protocol.protocol_config, admin_lock_hash_vec: [] } }, cellOutput: { type: { hash: () => protocolHash } } });
    });
    expect(mockCampaign).toHaveBeenCalledTimes(2);
    expect(result.current.dataset).toBe(retried);
    expect(result.current.access).toBe("allowed");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("ends a hung initial contributor scan at 30 seconds and prevents the late old scope from overwriting the next wallet", async () => {
    jest.useFakeTimers();
    let complete!: (value: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
    const { result, rerender } = renderHook(() => useSubmissionReview(id));
    await act(async () => { await Promise.resolve(); });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await act(async () => { jest.advanceTimersByTime(REVIEW_SCAN_TIMEOUT_MS); });
    expect(result.current.access).toBe("error");
    expect(result.current.refreshing).toBe(false);
    expect(result.current.error).toMatch(/scan timed out after 30 seconds.*Try again/);
    signer = { ...signer } as unknown as typeof signer;
    jest.mocked(ccc.useSigner).mockReturnValue(signer);
    await act(async () => { rerender(); });
    expect(result.current.access).toBe("allowed");
    const next = result.current.dataset;
    await act(async () => { complete({ campaignData: campaign, submissions: new Map(), userDetails: new Map(), stats: {} }); });
    expect(result.current.dataset).toBe(next);
    expect(result.current.dataset?.signer).toBe(signer);
    expect(result.current.error).toBeNull();
  });
  function setQaReviewer(accepted: boolean, permission: "view" | "edit" = "view") {
    ownerHash=otherOwner;protocol.protocol_config.admin_lock_hash_vec=[];
    campaign.staff_lock_hash_vec=encodeCampaignReviewers([{lock:reviewer,permission,accepted}]);
    mockProtocol.mockImplementation(async()=>({outPoint:{txHash:`0x${"88".repeat(32)}`,index:0n},outputData:protocol,cellOutput:{type:{hash:()=>REVIEWER_QA_PROTOCOL},lock:{hashType:"type"}}}));
    mockCampaign.mockImplementation(async()=>({outPoint:{txHash:`0x${"55".repeat(32)}`,index:0n},outputData:campaign,cellOutput:{type:{codeHash:campaignCode,hashType:"type",args:connected(id,REVIEWER_QA_PROTOCOL),hash:()=>campaignHash},lock:{codeHash:lockCode,hashType:"type",args:connected(otherOwner,REVIEWER_QA_PROTOCOL)}}}));
  }
  describe("isolated QA direct approval receipts", () => {
    const tx = ccc.Transaction.from({witnesses:["0x1234abcd"]});
    const hash = tx.hash();
    const send = jest.fn<Promise<ccc.Hex>, [ccc.TransactionLike]>(async () => hash);
    const confirmed = () => {
      const response = receipt();
      response.transaction.hash = () => hash;
      return {...response, blockNumber:106n, blockHash:campaignHash, transaction:{...response.transaction,hashFull:()=>tx.hashFull()}};
    };
    const storageKey = () => reviewReceiptKey(signer.client, REVIEWER_QA_PROTOCOL, id, reviewer)!;
    beforeEach(() => {
      mockFundingEnabled = true;
      mockConfirmationTarget = 6;
      setQaReviewer(true, "edit");
      campaign.ending_time = Math.ceil(Date.now()/1000) + 3600;
      Object.assign(client, {
        addressPrefix:"ckt",
        async sendTransaction(this:ccc.Client, signed:ccc.TransactionLike) {return this.sendTransactionNoCache(signed);},
        sendTransactionNoCache:send,
      });
      jest.mocked(signer.sendTransaction).mockImplementation(async function(this:ccc.Signer, signed) {
        return this.client.sendTransaction(signed);
      });
      mockDirectApprove.mockImplementation(async () => mockServiceSigner.sendTransaction(tx));
      client.waitTransaction.mockResolvedValue(confirmed());
      client.getTransactionNoCache.mockResolvedValue(confirmed());
    });
    afterEach(() => {localStorage.clear();});

    it("prompts only at wallet dispatch and never claims no signature after dispatch", async () => {
      const {result} = await load();
      let rejectRequest!: (error: Error) => void;
      jest.mocked(signer.sendTransaction).mockImplementationOnce(() =>
        new Promise<ccc.Hex>((_, reject) => { rejectRequest = reject; }));
      let approval!: Promise<void>;
      act(() => { approval = result.current.approve(0, currentRows()); });
      await waitFor(() => expect(result.current.approval?.phase).toBe("signing"));
      await act(async () => { rejectRequest(new Error()); await approval; });
      expect(result.current.approval).toMatchObject({phase:"error", message: expect.stringMatching(/Check your wallet/)});
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).not.toHaveBeenCalled();
    });

    it.each(["lost response", "wrong hash"])("keeps the original approval through %s, reload and a newer campaign cell", async scenario => {
      let savedAtDispatch: string | null = null;
      send.mockImplementationOnce(async () => {
        savedAtDispatch = localStorage.getItem(storageKey());
        if (scenario === "lost response") throw Error("RPC timed out");
        return campaignHash as ccc.Hex;
      });
      const first = await load();
      await act(async () => first.result.current.approve(0, currentRows()));
      expect(savedAtDispatch).toContain(hash);
      expect(savedAtDispatch).not.toContain("1234abcd");
      expect(mockDirectApprove).toHaveBeenCalledWith(id, 0, [userId], {allowFeeRetry:false});
      expect(first.result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      expect(first.result.current.approval?.feedback).toBeUndefined();
      expect(first.result.current.busy).toBe(true);
      expect(client.waitTransaction).not.toHaveBeenCalled();
      await act(async () => first.result.current.approve(0, currentRows()));
      first.unmount();
      const original = mockCampaign.getMockImplementation()!;
      mockCampaign.mockImplementation(async () => ({...await original(), outPoint:{txHash:campaignHash,index:1n}}));
      campaign.quests[0].accepted_submission_user_type_ids = [userId,otherOwner];
      const {result} = await load();
      expect(result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      await act(async () => result.current.approve(0, currentRows()));
      await act(async () => result.current.checkConfirmation());
      expect(client.waitTransaction).toHaveBeenCalledWith(hash, 5, 180000, 3000);
      expect(result.current.approval?.phase).toBe("confirmed");
      expect(result.current.dataset?.context.campaignCell.outPoint.txHash).toBe(campaignHash);
      expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([userId,otherOwner]);
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).toHaveBeenCalledTimes(1);
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
      expect(mockDirectApprove).toHaveBeenCalledTimes(1);
    });

    it("only releases a lost response after a matching rejection, never an unknown or mismatched status", async () => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      client.waitTransaction.mockResolvedValueOnce(receipt()).mockRejectedValue(Error("Timed out"));
      client.getTransactionNoCache.mockRejectedValueOnce(Error("Offline"))
        .mockResolvedValueOnce({status:"rejected", transaction:{hash:() => campaignHash}})
        .mockResolvedValueOnce({status:"rejected", transaction:tx});
      for (let i=0; i<2; i++) {
        await act(async () => result.current.checkConfirmation());
        expect(result.current.approval?.phase).toBe("pending");
        expect(result.current.approval?.feedback).toBeUndefined();
        expect(localStorage.getItem(storageKey())).toContain(hash);
        await act(async () => result.current.approve(0, currentRows()));
      }
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"error",feedback:{result:"rejected"}});
      expect(result.current.busy).toBe(false);
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).toHaveBeenCalledTimes(1);
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it("preserves a saved approval across reload and rejection of other witnesses with the same hash", async () => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const first=await load();
      await act(async()=>first.result.current.approve(0,currentRows()));
      first.unmount();
      const {result}=await load();
      const other=tx.clone();
      other.witnesses=["0xab"];
      expect(other.hash()).toBe(hash);
      expect(other.hashFull()).not.toBe(tx.hashFull());
      client.waitTransaction.mockRejectedValueOnce(Error("Timed out")).mockRejectedValueOnce(Error("Timed out"));
      client.getTransactionNoCache.mockResolvedValueOnce({status:"rejected",transaction:other})
        .mockResolvedValueOnce({status:"rejected",transaction:tx});
      await act(async()=>result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      expect(result.current.approval?.feedback).toBeUndefined();
      expect(result.current.busy).toBe(true);
      const saved=localStorage.getItem(storageKey());
      expect(saved).toContain(tx.hashFull());
      expect(saved).not.toContain("1234abcd");
      await act(async()=>result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"error",feedback:{result:"rejected"}});
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).toHaveBeenCalledTimes(1);
    });

    function restoreFixture() {
      const key = storageKey();
      const saved = JSON.stringify({key, txHash: hash, signedHash: tx.hashFull(), questId: 0,
        userTypeIds: [userId], input: {txHash: `0x${"55".repeat(32)}`, index:"0"}});
      localStorage.setItem(key, saved);
      return {key, saved};
    }

    it("never clears another tab's changed witness digest for the same transaction ID",()=>{
      const {key,saved}=restoreFixture();
      const old=readReviewReceipt(key)!;
      const replacement=JSON.stringify({...JSON.parse(saved),signedHash:"0x"+"98".repeat(32)});
      localStorage.setItem(key,replacement);
      clearReviewReceipt(old);
      expect(localStorage.getItem(key)).toBe(replacement);
      clearReviewReceipt(readReviewReceipt(key)!);
      expect(localStorage.getItem(key)).toBeNull();
    });

    it("rejects malformed signed digests but still reads older hash-only receipts",()=>{
      const {key,saved}=restoreFixture();
      const legacy=JSON.parse(saved);
      delete legacy.signedHash;
      localStorage.setItem(key,JSON.stringify(legacy));
      expect(readReviewReceipt(key)).toEqual(legacy);
      localStorage.setItem(key,JSON.stringify({...legacy,signedHash:"0x00"}));
      expect(()=>readReviewReceipt(key)).toThrow(/saved approval/);
    });

    it.each([1, 6, 9])("counts the inclusion block once and enforces the QA minimum for target %i", async target => {
      mockConfirmationTarget = target;
      const required = Math.max(6, target);
      const {key, saved} = restoreFixture();
      const {result} = await load();
      // Even if the waiter is stale or returns early, a tip at 110 gives block
      // 106 only five confirmations. A tip at 111 gives it exactly six.
      client.getTipHeader.mockResolvedValueOnce({number:104n + BigInt(required)})
        .mockResolvedValueOnce({number:105n + BigInt(required)});
      await act(async () => result.current.checkConfirmation());
      expect(client.waitTransaction).toHaveBeenCalledWith(hash, required - 1, 180000, 3000);
      expect(result.current.approval).toMatchObject({phase:"pending", txHash:hash});
      expect(result.current.approval?.feedback).toBeUndefined();
      expect(result.current.approvalTimes).toEqual({});
      expect(result.current.busy).toBe(true);
      expect(localStorage.getItem(key)).toBe(saved);
      await act(async () => result.current.checkConfirmation());
      expect(client.getHeaderByNumberNoCache).toHaveBeenCalledWith(106n);
      expect(client.getTransactionNoCache).toHaveBeenCalledWith(hash);
      expect(result.current.approval).toMatchObject({phase:"confirmed", confirmedAt:432100, feedback:{result:"approved"}});
      expect(result.current.approvalTimes).toEqual({[`0:${userId}`]:432100});
      expect(localStorage.getItem(key)).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(signer.sendTransaction).not.toHaveBeenCalled();
    });

    it("resolves at the same six-confirmation tip as funding using the real CCC waiter", async () => {
      const {key, saved} = restoreFixture();
      const {result} = await load();
      const {Client} = jest.requireActual("@ckb-ccc/core").ccc;
      let tip = 110n;
      client.getTipHeader.mockImplementation(async () => ({number:tip}));
      // Only the waiter's depth calculation is real. Use an in-memory client
      // and an immediate timeout instead of polling an endpoint or sleeping.
      client.waitTransaction.mockImplementation(async (...args: unknown[]) =>
        Client.prototype.waitTransaction.call({
          getTransaction: async () => confirmed(),
          getTipHeader: client.getTipHeader,
        }, args[0], args[1], 0, 1));
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval?.phase).toBe("pending");
      expect(localStorage.getItem(key)).toBe(saved);
      tip = 111n;
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval?.phase).toBe("confirmed");
      expect(localStorage.getItem(key)).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(signer.sendTransaction).not.toHaveBeenCalled();
    });

    it.each(["reorg", "wrong header height", "wrong transaction block", "other witnesses", "missing", "no block", "pending again", "RPC error"])(
      "retains an approval until an uncached canonical read recovers from %s", async failure => {
        const {key, saved} = restoreFixture();
        const {result} = await load();
        const fresh = confirmed();
        if (failure === "reorg") client.getHeaderByNumberNoCache.mockResolvedValueOnce({number:106n,hash:otherOwner,timestamp:432100n});
        if (failure === "wrong header height") client.getHeaderByNumberNoCache.mockResolvedValueOnce({number:105n,hash:campaignHash,timestamp:432100n});
        if (failure === "wrong transaction block") client.getTransactionNoCache.mockResolvedValueOnce({...fresh,blockHash:otherOwner});
        if (failure === "other witnesses") {
          fresh.transaction.hashFull = () => otherOwner as ccc.Hex;
          client.getTransactionNoCache.mockResolvedValueOnce(fresh);
        }
        if (failure === "missing") client.getTransactionNoCache.mockResolvedValueOnce(undefined);
        if (failure === "no block") client.getTransactionNoCache.mockResolvedValueOnce({...fresh,blockNumber:undefined});
        if (failure === "pending again") client.getTransactionNoCache.mockResolvedValueOnce({...fresh,status:"pending"});
        if (failure === "RPC error") client.getTipHeader.mockRejectedValueOnce(Error("offline"));
        await act(async () => result.current.checkConfirmation());
        expect(result.current.approval).toMatchObject({phase:"pending", txHash:hash});
        expect(result.current.approval?.feedback).toBeUndefined();
        expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([]);
        expect(result.current.busy).toBe(true);
        expect(localStorage.getItem(key)).toBe(saved);
        await act(async () => result.current.checkConfirmation());
        expect(result.current.approval?.phase).toBe("confirmed");
        expect(localStorage.getItem(key)).toBeNull();
        expect(send).not.toHaveBeenCalled();
        expect(signer.sendTransaction).not.toHaveBeenCalled();
      });

    it("keeps the original approval when the wallet changes during the canonical header read", async () => {
      const {key, saved} = restoreFixture();
      const {result} = await load();
      client.getHeaderByNumberNoCache.mockImplementationOnce(async number => {
        currentHash = otherOwner;
        return {number, hash:campaignHash, timestamp:432100n};
      });
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval).toBeNull();
      expect(result.current.dataset).toBeNull();
      expect(result.current.approvalTimes).toEqual({});
      expect(localStorage.getItem(key)).toBe(saved);
      expect(signer.sendTransaction).not.toHaveBeenCalled();
    });

    it.each(["rejected", "confirmed"] as const)("keeps a restored approval locked through unproven RPC rejections until %s", async outcome => {
      const {key, saved} = restoreFixture();
      const {result} = await load();
      const rpc = cccA.JsonRpcTransformers;
      const rejected = (candidate: ccc.Transaction | null) => rpc.transactionResponseTo({
        transaction: candidate && rpc.transactionFrom(candidate),
        tx_status: {status:"rejected", reason:"offline fixture"},
      });
      const other = tx.clone();
      other.witnesses = ["0xab"];
      const missing = rejected(null);
      expect(missing).toBeUndefined();
      const mismatch = rejected(other);
      expect(mismatch?.transaction.hash()).toBe(hash);
      expect(mismatch?.transaction.hashFull()).not.toBe(tx.hashFull());
      for (const response of [missing, mismatch]) {
        client.waitTransaction.mockRejectedValueOnce(Error("Timed out"));
        client.getTransactionNoCache.mockResolvedValueOnce(response);
        await act(async () => result.current.checkConfirmation());
        expect(result.current.approval).toMatchObject({phase:"pending", txHash: hash});
        expect(result.current.approval?.feedback).toBeUndefined();
        expect(result.current.busy).toBe(true);
        expect(localStorage.getItem(key)).toBe(saved);
        await act(async () => result.current.approve(0, currentRows()));
        expect(mockDirectApprove).not.toHaveBeenCalled();
      }
      if (outcome === "rejected") {
        client.waitTransaction.mockRejectedValueOnce(Error("Timed out"));
        client.getTransactionNoCache.mockResolvedValueOnce(rejected(tx));
      }
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject(outcome === "rejected"
        ? {phase:"error", feedback:{result:"rejected"}}
        : {phase:"confirmed", feedback:{result:"approved"}});
      expect(result.current.busy).toBe(false);
      expect(localStorage.getItem(key)).toBeNull();
      await act(async () => result.current.checkConfirmation());
      expect(client.waitTransaction).toHaveBeenCalledTimes(3);
      expect(send).not.toHaveBeenCalled();
      expect(signer.sendTransaction).not.toHaveBeenCalled();
    });

    it("recovers a legacy hash-only receipt after missing responses without releasing it on a witness-unverified rejection", async()=>{
      const key=storageKey();
      const legacy=JSON.stringify({key,txHash:hash,questId:0,userTypeIds:[userId],input:{txHash:`0x${"55".repeat(32)}`,index:"0"}});
      localStorage.setItem(key,legacy);
      const {result}=await load();
      client.waitTransaction.mockRejectedValueOnce(Error("Offline")).mockRejectedValueOnce(Error("Timed out"));
      client.getTransactionNoCache.mockRejectedValueOnce(Error("Offline")).mockResolvedValueOnce({status:"rejected",transaction:tx});
      for(let i=0;i<2;++i){
        await act(async()=>result.current.checkConfirmation());
        expect(result.current.approval).toMatchObject({phase:"pending",txHash:hash});
        expect(result.current.approval?.feedback).toBeUndefined();
        expect(localStorage.getItem(key)).toBe(legacy);
      }
      await act(async()=>result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"confirmed",feedback:{result:"approved"}});
      expect(localStorage.getItem(key)).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(signer.sendTransaction).not.toHaveBeenCalled();
    });

    it("waits for the exact approval witnesses after an unverified commitment",async()=>{
      const {result}=await load();
      const other=confirmed();
      other.transaction.hashFull=()=>campaignHash as ccc.Hex;
      client.waitTransaction.mockResolvedValueOnce(other);
      await act(async()=>result.current.approve(0,currentRows()));
      expect(result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      expect(localStorage.getItem(storageKey())).toContain(hash);
      expect(result.current.approval?.feedback).toBeUndefined();
      await act(async()=>result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"confirmed",feedback:{result:"approved"}});
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).toHaveBeenCalledTimes(1);
    });

    it("blocks simultaneous review prompts before the first wallet has returned a hash", async () => {
      const first = await load(), second = await load();
      let resolve!: (hash:ccc.Hex) => void;
      const signature = new Promise<ccc.Hex>(done => {resolve = done;});
      jest.mocked(signer.sendTransaction).mockReturnValueOnce(signature);
      let action!: Promise<void>;
      act(() => {action = first.result.current.approve(0, currentRows());});
      await waitFor(() => expect(signer.sendTransaction).toHaveBeenCalledTimes(1));
      await act(async () => second.result.current.approve(0, currentRows()));
      expect(second.result.current.approval?.message).toContain("already in progress");
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
      await act(async () => {resolve(hash); await action;});
      expect(first.result.current.approval?.phase).toBe("confirmed");
    });

    it("does not bypass an unreadable receipt or access storage outside the isolated QA protocol", async () => {
      localStorage.setItem(storageKey(), "unreadable");
      const {result} = await load();
      expect(result.current.error).toContain("saved approval");
      await act(async () => result.current.approve(0, currentRows()));
      expect(mockDirectApprove).not.toHaveBeenCalled();
      expect(reviewReceiptKey(signer.client, protocolHash, id, reviewer)).toBeUndefined();
      mockFundingEnabled = false;
      expect(reviewReceiptKey(signer.client, REVIEWER_QA_PROTOCOL, id, reviewer)).toBeUndefined();
    });

    it("keeps a second mounted queue from reopening the wallet and protects the receipt across a wallet change", async () => {
      const first = await load(), second = await load();
      send.mockRejectedValueOnce(Error("Node lost response"));
      await act(async () => first.result.current.approve(0, currentRows()));
      await act(async () => second.result.current.approve(0, currentRows()));
      expect(second.result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
      currentHash = otherOwner;
      protocol.protocol_config.admin_lock_hash_vec = [otherOwner];
      const next = {...signer} as typeof signer;
      jest.mocked(ccc.useSigner).mockReturnValue(next);
      second.rerender();
      await waitFor(() => expect(second.result.current.dataset?.signer).toBe(next));
      expect(second.result.current.approval).toBeNull();
      expect(second.result.current.busy).toBe(false);
      expect(localStorage.getItem(storageKey())).toContain(hash);
      expect(client.waitTransaction).not.toHaveBeenCalled();
    });

    it.each(["account", "permission"])("revalidates the current %s before recovering another tab's approval", async change => {
      const first = await load(), second = await load();
      send.mockRejectedValueOnce(Error("Node lost response"));
      await act(async () => first.result.current.approve(0, currentRows()));
      // The connector may keep the same signer object during an account change.
      if (change === "account") currentHash = otherOwner;
      else setQaReviewer(false, "edit");
      await act(async () => second.result.current.approve(0, currentRows()));
      expect(second.result.current.approval?.txHash).toBeUndefined();
      expect(second.result.current.dataset).toBeNull();
      expect(localStorage.getItem(storageKey())).toContain(hash);
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it.each(["committed", "rejected"])("retains a saved %s result for the original wallet if the account changes during confirmation", async status => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      client.waitTransaction.mockImplementationOnce(async () => {
        currentHash = otherOwner;
        if (status === "rejected") throw Error("Rejected");
        return confirmed();
      });
      client.getTransactionNoCache.mockResolvedValueOnce({status,transaction:tx});
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval?.feedback).toBeUndefined();
      expect(result.current.dataset).toBeNull();
      expect(localStorage.getItem(storageKey())).toContain(hash);
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it.each(["wallet switch and RPC timeout", "receipt read failure"])("hides the stale queue and recovers the original approval after %s", async failure => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      const saved = localStorage.getItem(storageKey());
      expect(saved).toContain(hash);
      if (failure === "wallet switch and RPC timeout") {
        currentHash = otherOwner;
        mockProtocol.mockRejectedValueOnce(Error("Protocol RPC timed out"));
      }
      const storage = failure === "receipt read failure"
        ? jest.spyOn(Storage.prototype, "getItem").mockImplementationOnce(() => {throw Error("Storage unavailable");})
        : undefined;
      try {await act(async () => result.current.checkConfirmation());} finally {storage?.mockRestore();}
      expect(result.current.access).toBe("error");
      expect(result.current.error).toContain("Could not verify review access");
      expect(result.current.dataset).toBeNull();
      expect(result.current.approval).toBeNull();
      expect(result.current.busy).toBe(false);
      expect(localStorage.getItem(storageKey())).toBe(saved);
      currentHash = reviewer;
      await act(async () => result.current.refresh(true));
      expect(result.current.access).toBe("allowed");
      expect(result.current.approval).toMatchObject({phase:"pending",txHash:hash});
      expect(result.current.busy).toBe(true);
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval?.phase).toBe("confirmed");
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
      expect(send).toHaveBeenCalledTimes(1);
    });

    it.each(["pending", "rejected"])("keeps an Edit to View downgrade when the original approval is %s", async status => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      setQaReviewer(true, "view");
      client.waitTransaction.mockRejectedValueOnce(Error("Wait ended"));
      client.getTransactionNoCache.mockResolvedValueOnce({status,transaction:tx});
      await act(async () => result.current.checkConfirmation());
      expect(result.current.dataset?.context.capabilities.canViewSubmissions).toBe(true);
      expect(result.current.dataset?.context.capabilities.canReviewSubmissions).toBe(false);
      expect(result.current.approval?.phase).toBe(status === "pending" ? "pending" : "error");
      expect(result.current.busy).toBe(status === "pending");
      if (status === "pending") expect(localStorage.getItem(storageKey())).toContain(hash);
      else expect(localStorage.getItem(storageKey())).toBeNull();
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it("keeps a newer quest pending when an older confirmation returns late in another tab", async () => {
      campaign.quests.push({...campaign.quests[0], quest_id:1});
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      const key = storageKey();
      const next = {...JSON.parse(localStorage.getItem(key)!), txHash:campaignHash, questId:1, input:{txHash:hash,index:"0"}};
      client.waitTransaction.mockImplementationOnce(async () => {
        // The other tab confirmed quest 0, then started quest 1.
        localStorage.setItem(key, JSON.stringify(next));
        return confirmed();
      });
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval).toMatchObject({phase:"pending", questId:1, txHash:campaignHash});
      expect(result.current.busy).toBe(true);
      expect(localStorage.getItem(key)).toContain(campaignHash);
      expect(signer.sendTransaction).toHaveBeenCalledTimes(1);
    });

    it("does not roll back a later approval or permission downgrade while confirming an older receipt", async () => {
      send.mockRejectedValueOnce(Error("RPC timeout"));
      const {result} = await load();
      await act(async () => result.current.approve(0, currentRows()));
      setQaReviewer(true, "view");
      const next = {...campaign, quests:[{...campaign.quests[0],accepted_submission_user_type_ids:[userId,otherOwner]}]};
      const latest = mockCampaign.getMockImplementation()!;
      mockCampaign.mockImplementation(async () => ({...await latest(), outputData:next, outPoint:{txHash:campaignHash,index:1n}}));
      await act(async () => result.current.checkConfirmation());
      expect(result.current.approval?.phase).toBe("confirmed");
      expect(result.current.dataset?.context.capabilities.canReviewSubmissions).toBe(false);
      expect(result.current.dataset?.context.campaignCell.outPoint.txHash).toBe(campaignHash);
      expect(result.current.dataset?.campaignData.quests[0].accepted_submission_user_type_ids).toEqual([userId,otherOwner]);
      expect(localStorage.getItem(storageKey())).toBeNull();
    });

    it("prevents a broadcast on quota failure and never records an unsubmitted wallet cancellation", async () => {
      const {result} = await load();
      jest.mocked(signer.sendTransaction).mockRejectedValueOnce(Error("Wallet request cancelled"));
      await act(async () => result.current.approve(0, currentRows()));
      expect(result.current.approval?.feedback?.result).toBe("canceled");
      expect(localStorage.getItem(storageKey())).toBeNull();
      const storage = jest.spyOn(Storage.prototype,"setItem").mockImplementationOnce(() => {throw Error("Quota exceeded");});
      try {await act(async () => result.current.approve(0, currentRows()));} finally {storage.mockRestore();}
      expect(result.current.approval?.message).toContain("Nothing was broadcast");
      expect(result.current.busy).toBe(false);
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).not.toHaveBeenCalled();
    });
    it("checks a revoked Edit grant before saving the receipt or submitting to the RPC", async () => {
      const {result} = await load();
      jest.mocked(signer.sendTransaction).mockImplementationOnce(async function(this:ccc.Signer, signed) {
        setQaReviewer(true, "view");
        return this.client.sendTransaction(signed);
      });
      await act(async () => result.current.approve(0, currentRows()));
      expect(result.current.access).toBe("denied");
      expect(localStorage.getItem(storageKey())).toBeNull();
      expect(send).not.toHaveBeenCalled();
    });
  });
  it("rechecks the whole campaign queue, deadline, and Edit permission before publishing",async()=>{
    mockFundingEnabled=true;setQaReviewer(true,"edit");
    const {result}=await load(),data=result.current.dataset!;
    const verify=()=>assertReviewComplete(data,()=>true);
    await expect(verify()).rejects.toThrow("Review all pending");
    expect(mockFetch).toHaveBeenLastCalledWith(id,false,true);
    mockFetch.mockResolvedValue({submissions:new Map()});
    await expect(verify()).resolves.toBeUndefined();
    campaign.ending_time=Math.ceil(Date.now()/1000)+3600;
    await expect(verify()).rejects.toThrow("Campaign status");
    campaign.ending_time=2;
    setQaReviewer(true,"view");
    await expect(verify()).rejects.toThrow("Campaign status");
    expect(signer.sendTransaction).not.toHaveBeenCalled();
  });
  it.each([true,false])("pending access never scans submissions, QA enabled = %s", async enabled => {
    mockFundingEnabled=enabled;
    setQaReviewer(false);
    const {result,rerender}=renderHook(()=>useSubmissionReview(id));
    await waitFor(()=>expect(result.current.access).toBe(enabled?"invited":"denied"));
    expect(result.current.dataset).toBeNull();
    await expect(result.current.authorizeExport()).rejects.toThrow(/before exporting/);
    currentHash=userId;
    jest.mocked(ccc.useSigner).mockReturnValue({...signer} as typeof signer);
    rerender();
    expect(result.current.access).not.toBe("invited");
    await waitFor(()=>expect(result.current.access).toBe("denied"));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(signer.sendTransaction).not.toHaveBeenCalled();
  });
  it("drops scanned data when a new invitation supersedes access mid-scan",async()=>{
    mockFundingEnabled=true;
    setQaReviewer(true);
    mockFetch.mockImplementationOnce(async()=>{
      setQaReviewer(false);
      return {campaignData:campaign,submissions:new Map(),userDetails:new Map(),stats:{}};
    });
    const {result}=renderHook(()=>useSubmissionReview(id));
    await waitFor(()=>expect(result.current.access).toBe("invited"));
    expect(result.current.dataset).toBeNull();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    await expect(result.current.authorizeExport()).rejects.toThrow(/before exporting/);
  });
  it.each([true, false])("blocks download when View changes to pending Edit and only shows the QA invitation if enabled = %s", async enabled => {
    mockFundingEnabled = enabled;
    setQaReviewer(true);
    const {result} = await load();
    const authorize = result.current.authorizeExport;
    const download = jest.fn();
    await authorize();
    setQaReviewer(false, "edit");
    await act(async () => {await expect(authorize().then(download)).rejects.toThrow(/permission changed/);});
    expect(download).not.toHaveBeenCalled();
    expect(result.current.dataset).toBeNull();
    expect(result.current.access).toBe(enabled ? "invited" : "denied");
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(signer.sendTransaction).not.toHaveBeenCalled();
  });

  it.each(["wallet", "protocol", "unavailable"])("does not offer an invitation for an unverified export scope (%s)", async scenario => {
    mockFundingEnabled = true;
    if (scenario !== "protocol") setQaReviewer(true);
    const {result} = await load();
    setQaReviewer(false, "edit");
    if (scenario === "wallet") {
      currentHash = userId;
      campaign.staff_lock_hash_vec = encodeCampaignReviewers([{lock: userId, permission: "edit", accepted: false}]);
    }
    if (scenario === "unavailable") mockProtocol.mockRejectedValueOnce(new Error("RPC unavailable"));
    await act(async () => {await expect(result.current.authorizeExport()).rejects.toThrow();});
    expect(result.current.access).toBe("error");
    expect(result.current.dataset).toBeNull();
  });

  it("discards a refresh already scanning when export discovers a new invitation", async () => {
    mockFundingEnabled = true;
    setQaReviewer(true);
    const {result} = await load();
    const oldData = result.current.dataset!;
    let finish!: (value: unknown) => void;
    mockFetch.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    let refresh!: Promise<void>;
    act(() => {refresh = result.current.refresh();});
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    setQaReviewer(false, "edit");
    await act(async () => {await expect(result.current.authorizeExport()).rejects.toThrow(/permission changed/);});
    expect(result.current.refreshing).toBe(false);
    const reads = mockProtocol.mock.calls.length;
    await act(async () => {finish(oldData); await refresh;});
    expect(mockProtocol).toHaveBeenCalledTimes(reads);
    expect(result.current.access).toBe("invited");
    expect(result.current.dataset).toBeNull();
  });

  it("does not let a previous wallet's delayed export replace a new authorized queue", async () => {
    mockFundingEnabled = true;
    setQaReviewer(true);
    const {result, rerender} = await load();
    const authorize = result.current.authorizeExport;
    const before = await mockProtocol.getMockImplementation()!();
    let finish!: (value: unknown) => void;
    mockProtocol.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
    const pending = authorize();
    currentHash = userId;
    campaign.staff_lock_hash_vec = encodeCampaignReviewers([
      {lock: reviewer, permission: "edit", accepted: false},
      {lock: userId, permission: "view", accepted: true},
    ]);
    signer = {...signer} as typeof signer;
    jest.mocked(ccc.useSigner).mockReturnValue(signer);
    rerender();
    await waitFor(() => expect(result.current.dataset?.signer).toBe(signer));
    await act(async () => {
      finish(before);
      await expect(pending).rejects.toThrow();
      await expect(authorize()).rejects.toThrow(/before exporting/);
    });
    expect(result.current.access).toBe("allowed");
    expect(result.current.dataset?.context.lockHash).toBe(userId);
  });

  it.each(["before checking", "after checking", "before broadcast"])("returns to the pending invitation on approval access loss %s", async phase => {
    mockFundingEnabled = true;
    setQaReviewer(true, "edit");
    const {result} = await load();
    if (phase === "before checking") setQaReviewer(false, "view");
    if (phase === "after checking") client.findCellsByType.mockImplementationOnce(async function* () {
      setQaReviewer(false, "view");
      yield {outputData: {submission_records: [record]}};
    });
    if (phase === "before broadcast") mockDirectApprove.mockImplementationOnce(async () => {
      setQaReviewer(false, "view");
      return mockServiceSigner.sendTransaction({} as ccc.TransactionLike);
    });
    await act(async () => {await result.current.approve(0, currentRows());});
    expect(result.current.access).toBe("invited");
    expect(result.current.dataset).toBeNull();
    expect(result.current.approval?.phase).toBe("error");
    expect(result.current.busy).toBe(false);
    expect(mockDirectApprove).toHaveBeenCalledTimes(phase === "before broadcast" ? 1 : 0);
    expect(signer.sendTransaction).not.toHaveBeenCalled();
    expect(client.waitTransaction).not.toHaveBeenCalled();
  });
  it("accepted View can read/export but cannot approve; revocation blocks the next export",async()=>{
    mockFundingEnabled = true;
    setQaReviewer(true);
    const {result}=await load();expect(result.current.dataset?.context.capabilities.canReviewSubmissions).toBe(false);
    await expect(result.current.authorizeExport()).resolves.toBeUndefined();
    expect(mockDirectApprove).not.toHaveBeenCalled();
    campaign.staff_lock_hash_vec=encodeCampaignReviewers([]);
    await act(async()=>{await expect(result.current.authorizeExport()).rejects.toThrow(/permission changed/);});
    expect(result.current.dataset).toBeNull();expect(result.current.access).toBe("denied");
  });

});
