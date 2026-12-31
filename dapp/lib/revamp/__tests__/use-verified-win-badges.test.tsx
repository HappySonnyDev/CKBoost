import {act, renderHook, waitFor} from "@testing-library/react";
import type {ccc} from "@ckb-ccc/connector-react";
import type {ProfileBadgeResult} from "../profile-badges";
import {QA_ACHIEVEMENTS_OWNER, QA_ACHIEVEMENTS_PROTOCOL, QA_FIRST_WIN_REGISTRY, QA_TELEGRAM_BADGE_ADDRESS,
  QA_FIRST_WIN_ADDRESS, QA_FIRST_WIN_LOCK, QA_D05_WIN_ADDRESS, QA_D05_WIN_LOCK} from "../qa-achievements-pins";
import {useBadgeEligibility, useVerifiedWinBadges} from "../use-verified-win-badges";

const mockVerify = jest.fn();
const mockTelegram = jest.fn();
const mockSubmission = jest.fn();
const mockDates = jest.fn();
jest.mock("../qa-claimed-badge-history", () => ({readClaimedBadgeDates: mockDates}));
jest.mock("../qa-first-submission-badge-eligibility", () => ({isQaFirstSubmissionVerified: mockSubmission}));
jest.mock("../qa-telegram-badge-eligibility", () => ({verifyQaTelegramBadge: mockTelegram}));
jest.mock("../qa-first-win-eligibility", () => ({verifyQaFirstWinBadge: mockVerify}));

const initial: ProfileBadgeResult = {definitionsStatus:"ready", eligibilityUnavailableReason:"Not verified", badges:[{
  id:`${QA_FIRST_WIN_REGISTRY}:1`, title:"First Quest Win", classification:"first-quest-win", claimed:false, claimedAt:null, claimable:null,
  description:null, image:{kind:"none"}, metadataNeventId:"",
}]};
const enriched: ProfileBadgeResult = {...initial, eligibilityUnavailableReason:null,
  badges:[{...initial.badges[0],earnedAt:1_797_420_000_000,claimable:true}]};
const target = {address:"ckt1-qa",lockHash:"target"};
const client = {addressPrefix:"ckt"} as ccc.Client;
const protocol = (hash: string) => ({cellOutput:{type:{hash:() => hash}}}) as unknown as ccc.Cell;
const cell = protocol(QA_ACHIEVEMENTS_PROTOCOL);
const original = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
beforeEach(() => {
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = "1";
  mockVerify.mockReset();
  mockTelegram.mockReset();
  mockSubmission.mockReset();
  mockDates.mockReset();
});
afterEach(() => {
  if (original === undefined) delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = original;
});

it.each([
  {address:QA_FIRST_WIN_ADDRESS,lockHash:QA_FIRST_WIN_LOCK},
  {address:QA_D05_WIN_ADDRESS,lockHash:QA_D05_WIN_LOCK},
])("waits for the matching First Quest Win proof and ends pending on failure or retry for $address", async identity => {
  mockVerify.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(enriched);
  const {result,rerender} = renderHook(source=>useBadgeEligibility(source,client,cell,identity), {initialProps:initial});
  expect(result.current.firstWinPending).toBe(true);
  await waitFor(()=>expect(result.current.firstWinPending).toBe(false));
  expect(result.current.result).toBe(initial);
  rerender({...initial});
  expect(result.current.firstWinPending).toBe(true);
  await waitFor(()=>expect(result.current.result).toBe(enriched));
  expect(result.current.firstWinPending).toBe(false);
});

it("clears the win check on account change and never suggests a pending claim for an existing receipt", async () => {
  let finish!:(value:ProfileBadgeResult)=>void;
  mockVerify.mockReturnValueOnce(new Promise<ProfileBadgeResult>(resolve=>{finish=resolve;})).mockResolvedValue(initial);
  const winner={address:QA_FIRST_WIN_ADDRESS,lockHash:QA_FIRST_WIN_LOCK};
  const {result,rerender}=renderHook(({source,identity})=>useBadgeEligibility(source,client,cell,identity),
    {initialProps:{source:initial,identity:winner}});
  await waitFor(()=>expect(mockVerify).toHaveBeenCalledTimes(1));
  expect(result.current.firstWinPending).toBe(true);
  rerender({source:initial,identity:{...winner,lockHash:QA_D05_WIN_LOCK}});
  expect(result.current.firstWinPending).toBe(false);
  await act(async()=>finish(enriched));
  expect(result.current.result).toBe(initial);
  const claimed={...initial,badges:[{...initial.badges[0],claimed:true,claimedAt:1797591590000,claimable:false}]};
  mockVerify.mockResolvedValueOnce(claimed);
  rerender({source:claimed,identity:winner});
  expect(result.current.firstWinPending).toBe(false);
  await act(async()=>{});
  expect(result.current.result).toBe(claimed);
});

it("keeps historical dates separate from live eligibility and clears them on a wallet change", async () => {
  const first = {...initial.badges[0], id:QA_FIRST_WIN_REGISTRY + ":0", title:"First Submission",
    classification:"first-submission" as const, claimed:true, claimedAt:1700100000000, claimable:false};
  const tg = {...first,id:QA_FIRST_WIN_REGISTRY + ":2", title:"Telegram Verification",classification:"telegram-verification" as const};
  const source = {...initial, badges:[first, initial.badges[0], tg]};
  mockDates.mockResolvedValueOnce(new Map([[first.id,1700000000000],[tg.id,1700010000000]])).mockRejectedValueOnce(Error("offline"));
  const {result,rerender} = renderHook(({address})=>useBadgeEligibility(source,client,cell,{...target,address}),
    {initialProps:{address:String(QA_TELEGRAM_BADGE_ADDRESS)}});
  expect(result.current.result?.badges[0]).toMatchObject({historyPending:true,claimed:true,claimable:false});
  await waitFor(()=>expect(result.current.result?.badges[0]).toEqual({...first,earnedAt:1700000000000}));
  expect(result.current.result?.badges[2]).toEqual({...tg,earnedAt:1700010000000});
  expect(mockTelegram).not.toHaveBeenCalled();
  expect(mockSubmission).not.toHaveBeenCalled();
  rerender({address:"another"});
  await act(async()=>{});
  expect(result.current.result).toBe(source);
});

it.each(["disabled","mainnet","unrelated protocol","no win"])("skips optional reward workflow reads for %s", async mode => {
  if (mode === "disabled") delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  const rpc = mode === "mainnet" ? {addressPrefix:"ckb"} as ccc.Client : client;
  const current = mode === "unrelated protocol" ? protocol("foreign") : cell;
  const source = mode === "no win" ? {...initial,badges:[]} : initial;
  const {result} = renderHook(() => useVerifiedWinBadges(source,rpc,current,target));
  await act(async () => {});
  expect(result.current).toBe(source);
  expect(mockVerify).not.toHaveBeenCalled();
});

it("keeps claims visible while verifying, then discards a late result on account change", async () => {
  let resolve!: (value:ProfileBadgeResult) => void;
  mockVerify.mockReturnValueOnce(new Promise<ProfileBadgeResult>(done => {resolve=done;}))
    .mockRejectedValueOnce(new Error("No canonical proof"));
  const {result,rerender} = renderHook(identity => useVerifiedWinBadges(initial,client,cell,identity), {initialProps:target});
  await waitFor(() => expect(mockVerify).toHaveBeenCalledTimes(1));
  expect(result.current).toBe(initial);
  rerender({address:"other",lockHash:"other"});
  expect(mockVerify.mock.calls[0][4].aborted).toBe(true);
  await act(async () => resolve(enriched));
  expect(mockVerify).toHaveBeenCalledTimes(2);
  expect(result.current).toBe(initial);
});

it("publishes verified history only for its original profile and source", async () => {
  mockVerify.mockResolvedValueOnce(enriched);
  const {result,rerender} = renderHook(source => useVerifiedWinBadges(source,client,cell,target), {initialProps:initial});
  await waitFor(() => expect(result.current).toBe(enriched));
  const fresh = {...initial,badges:[]};
  rerender(fresh);
  expect(result.current).toBe(fresh);
});

it("removes the Telegram action synchronously when switching accounts", async () => {
  const telegram = {address: QA_TELEGRAM_BADGE_ADDRESS, lockHash: "member"};
  const source: ProfileBadgeResult = {...initial, badges: [...initial.badges, {
    ...initial.badges[0], id: QA_FIRST_WIN_REGISTRY + ":2", classification: "telegram-verification",
  }]};
  const confirmed = {...source, badges: [source.badges[0], {...source.badges[1], claimable: true}]};
  mockTelegram.mockResolvedValueOnce(confirmed);
  mockVerify.mockResolvedValueOnce(source);
  const {result, rerender} = renderHook(identity => useVerifiedWinBadges(source, client, cell, identity),
    {initialProps: telegram as typeof target});
  await waitFor(() => expect(result.current).toBe(confirmed));
  expect(mockVerify).not.toHaveBeenCalled();
  rerender(target);
  expect(result.current).toBe(source);
  expect(mockTelegram.mock.calls[0][4].aborted).toBe(true);
});

describe("Telegram eligibility in progress", () => {
  const member = {address: QA_TELEGRAM_BADGE_ADDRESS, lockHash: "member"};
  const source: ProfileBadgeResult = {...initial, badges: [...initial.badges, {
    ...initial.badges[0], id: QA_FIRST_WIN_REGISTRY + ":2", classification: "telegram-verification",
  }]};
  const eligible = {...source, badges: [source.badges[0], {...source.badges[1], claimable: true}]};

  it.each(["verified", "unchanged", "failed"])("reports pending on the first render and settles when %s", async outcome => {
    if (outcome === "failed") mockTelegram.mockRejectedValueOnce(Error("Proof unavailable"));
    else mockTelegram.mockResolvedValueOnce(outcome === "verified" ? eligible : source);
    const {result} = renderHook(() => useBadgeEligibility(source, client, cell, member));
    expect(result.current.telegramPending).toBe(true);
    expect(result.current.result).toBe(source);
    await waitFor(() => expect(result.current.telegramPending).toBe(false));
    expect(result.current.result).toBe(outcome === "verified" ? eligible : source);
  });

  it("aborts a late check on account changes and starts fresh on return", async () => {
    let finish!: (value: ProfileBadgeResult) => void;
    mockTelegram.mockReturnValueOnce(new Promise<ProfileBadgeResult>(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(source);
    mockVerify.mockResolvedValueOnce(source);
    const {result, rerender} = renderHook(identity => useBadgeEligibility(source, client, cell, identity),
      {initialProps: member as typeof target});
    await waitFor(() => expect(mockTelegram).toHaveBeenCalledTimes(1));
    rerender(target);
    expect(result.current.telegramPending).toBe(false);
    expect(mockTelegram.mock.calls[0][4].aborted).toBe(true);
    await act(async () => finish(eligible));
    expect(result.current.result).toBe(source);
    rerender(member);
    expect(result.current.telegramPending).toBe(true);
    await waitFor(() => expect(result.current.telegramPending).toBe(false));
    expect(result.current.result).toBe(source);
  });
});

describe("First Submission on the connected contributor's own profile", () => {
  const member = {address: QA_TELEGRAM_BADGE_ADDRESS, lockHash: "member"};
  const first = {...initial.badges[0], id: QA_FIRST_WIN_REGISTRY + ":0",
    title: "First Submission", classification: "first-submission" as const};
  const source: ProfileBadgeResult = {...initial, badges: [first, ...initial.badges]};
  beforeEach(() => mockVerify.mockImplementation(async result => result));

  it.each(["claimed", "owner", "public", "mainnet", "disabled", "foreign"])("never requests the proof for %s", async mode => {
    if (mode === "disabled") delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    const profile = mode === "claimed" ? {...source, badges: [{...first, claimed: true}, ...initial.badges]} : source;
    const account = mode === "owner" ? {...target, lockHash: QA_ACHIEVEMENTS_OWNER} : target;
    const rpc = mode === "mainnet" ? {addressPrefix: "ckb"} as ccc.Client : client;
    const protocolCell = mode === "foreign" ? protocol("foreign") : cell;
    const {result} = renderHook(() => mode === "public" ?
      {result: useVerifiedWinBadges(profile, rpc, protocolCell, account), firstSubmissionPending: false} :
      useBadgeEligibility(profile, rpc, protocolCell, account));
    await act(async () => {});
    expect(result.current.firstSubmissionPending).toBe(false);
    expect(result.current.result).toBe(profile);
    expect(mockSubmission).not.toHaveBeenCalled();
  });

  it.each(["not verified", "failed"])("keeps the existing review path after a %s read", async mode => {
    if (mode === "failed") mockSubmission.mockRejectedValueOnce(Error("offline"));
    else mockSubmission.mockResolvedValueOnce(false);
    const {result} = renderHook(() => useBadgeEligibility(source, client, cell, target));
    expect(result.current.firstSubmissionPending).toBe(true);
    await waitFor(() => expect(result.current.firstSubmissionPending).toBe(false));
    expect(result.current.result).toBe(source);
  });

  it("preserves a win that resolves later without restarting the completed submission proof", async () => {
    let finish!: (value: ProfileBadgeResult) => void;
    mockVerify.mockReturnValueOnce(new Promise<ProfileBadgeResult>(resolve => { finish = resolve; }));
    mockSubmission.mockResolvedValueOnce(true);
    const {result} = renderHook(() => useBadgeEligibility(source, client, cell, target));
    await waitFor(() => expect(result.current.firstSubmissionPending).toBe(false));
    expect(result.current.result?.badges[0]).toEqual({...first, claimable: true});
    expect(result.current.result?.eligibilityUnavailableReason).toBe(source.eligibilityUnavailableReason);
    await act(async () => finish({...source, badges: [first, ...enriched.badges]}));
    expect(result.current.result?.badges).toEqual([{...first, claimable: true}, ...enriched.badges]);
    expect(result.current.result?.eligibilityUnavailableReason).toBeNull();
    expect(mockSubmission).toHaveBeenCalledTimes(1);
    expect(first.claimable).toBeNull();
  });

  it("keeps Telegram visible during and after a slower submission proof", async () => {
    const telegram = {...first, id: QA_FIRST_WIN_REGISTRY + ":2", classification: "telegram-verification" as const};
    const profile = {...source, badges: [...source.badges, telegram]};
    const verified = {...profile, badges: [...source.badges, {...telegram, claimable: true}]};
    let finish!: (eligible: boolean) => void;
    mockSubmission.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
    mockTelegram.mockResolvedValueOnce(verified);
    const {result} = renderHook(() => useBadgeEligibility(profile, client, cell, member));
    await waitFor(() => expect(result.current.telegramPending).toBe(false));
    expect(result.current.firstSubmissionPending).toBe(true);
    expect(result.current.result).toBe(verified);
    await act(async () => finish(true));
    expect(result.current.result?.badges.map(b => b.claimable)).toEqual([true, null, true]);
    expect(mockTelegram).toHaveBeenCalledTimes(1);
    expect(mockSubmission).toHaveBeenCalledTimes(1);
  });

  it.each(["identity", "registry", "client", "protocol"])("hides stale eligibility on %s change and drops a late response", async mode => {
    let finish!: (eligible: boolean) => void;
    mockSubmission.mockResolvedValueOnce(true)
      .mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; })).mockResolvedValueOnce(false);
    const props = {profile: source, rpc: client, protocolCell: cell, identity: target};
    const {result, rerender} = renderHook(({profile, rpc, protocolCell, identity}) =>
      useBadgeEligibility(profile, rpc, protocolCell, identity), {initialProps: props});
    await waitFor(() => expect(result.current.result?.badges[0].claimable).toBe(true));
    rerender({...props, identity: mode === "identity" ? {...target, lockHash: "other"} : target,
      profile: mode === "registry" ? {...source} : source, rpc: mode === "client" ? {addressPrefix: "ckt"} as ccc.Client : client,
      protocolCell: mode === "protocol" ? protocol(QA_ACHIEVEMENTS_PROTOCOL) : cell});
    expect(result.current.result?.badges[0].claimable).toBeNull();
    expect(result.current.firstSubmissionPending).toBe(true);
    await waitFor(() => expect(mockSubmission).toHaveBeenCalledTimes(2));
    rerender(props);
    expect(mockSubmission.mock.calls[1][4].aborted).toBe(true);
    await act(async () => finish(true));
    await waitFor(() => expect(result.current.firstSubmissionPending).toBe(false));
    expect(result.current.result).toBe(source);
  });
});
