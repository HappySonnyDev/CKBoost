/** @jest-environment-options {"url":"http://localhost:9004/"} */
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { COMMUNITY_RELEASE } from "@/lib/ckb/community-release-pins.mjs";
import { isLocalQa, MEMBER_LOCK, readTelegramProof, tippingVerificationHref } from "../qa-telegram";

jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:jest.fn()}));
const revisionHash = "0x0673ed0f54bb51f7f2a0d711e30206707d2d657eabb549d23618972fa00963f7";
const runtime = {
  network:"testnet",schema:"ckboost-isolated-testnet-runtime/v6",profileHash:COMMUNITY_RELEASE.profileHash,
  protocol:{typeHash:COMMUNITY_RELEASE.protocolHash},revisionHash,
  communityAuthorization:{releaseId:COMMUNITY_RELEASE.releaseId,revisionHash},
};
const proof = {schema:"ckboost-qa-telegram/v1",profile:runtime.profileHash,protocol:runtime.protocol.typeHash,
  wallet:MEMBER_LOCK,chatTag:String(2n**62n),expiresAt:Date.now()+60_000};
const fetchProof = jest.fn();
const original = global.fetch;
beforeEach(()=>{
  (getIsolatedRuntime as jest.Mock).mockReturnValue(runtime);
  global.fetch = fetchProof;
  fetchProof.mockReset();
});
afterEach(()=>{global.fetch = original;jest.restoreAllMocks();});
const send = (body:unknown) => fetchProof.mockResolvedValue({ok:true,status:200,headers:{get:()=>"application/json"},json:async()=>body});
test("the public deployment cannot query the local verification helper",async()=>{
  for (const r of [null,{...runtime, network:"mainnet"},{...runtime,revisionHash:"changed"},
    {...runtime,protocol:{typeHash:"other"}},{...runtime,communityAuthorization:null}]) {
    (getIsolatedRuntime as jest.Mock).mockReturnValue(r);
    expect(isLocalQa()).toBe(false);
    await expect(readTelegramProof()).rejects.toThrow("local QA");
  }
  expect(fetchProof).not.toHaveBeenCalled();
});
test("reads only a current verification bound to the exact QA contributor",async()=>{
  send(proof);
  await expect(readTelegramProof()).resolves.toEqual({chatTag:proof.chatTag, expiresAt:proof.expiresAt});
  expect(fetchProof).toHaveBeenCalledWith("http://127.0.0.1:19004/proof",expect.objectContaining({credentials:"omit",redirect:"error",cache:"no-store"}));
  for (const change of [{wallet:"other"},{protocol:"other"},{profile:"other"},{expiresAt:1},{expiresAt:Date.now()+3_600_000},{chatTag:"1234"},{chatTag:String(2n**63n)}]){
    send({...proof,...change});
    await expect(readTelegramProof()).rejects.toThrow("invalid or has expired");
  }
});

const qaScope = {network:"testnet",protocolHash:COMMUNITY_RELEASE.protocolHash};
test("the dedicated hosted site opens verification for any QA wallet only on the pinned protocol",()=>{
  const site = "https://ckboost-revamp-qa.netlify.app";
  const wallet = "0x" + "e".repeat(64);
  for (const hash of [MEMBER_LOCK,wallet]) {
    expect(tippingVerificationHref(site,hash,qaScope)).toBe("/revamp/profile/identity");
    expect(tippingVerificationHref(site,hash,{...qaScope,network:"mainnet"})).toBeNull();
    expect(tippingVerificationHref(site,hash,{...qaScope,protocolHash:"other"})).toBeNull();
    expect(tippingVerificationHref(site+".invalid",hash,qaScope)).toBeNull();
  }
  expect(tippingVerificationHref(site,"bad",qaScope)).toBeNull();
  expect(tippingVerificationHref("http://localhost:9004",wallet,qaScope)).toBeNull();
});
test.each(["localhost","127.0.0.1"])("the %s preview only links to the existing isolated workspace",host=>{
  expect(tippingVerificationHref(`http://${host}:9004`, MEMBER_LOCK,qaScope)).toBe("/revamp/qa/telegram");
  expect(tippingVerificationHref(`http://${host}:9014`, MEMBER_LOCK,qaScope)).toBe(`http://${host}:9004/revamp/qa/telegram`);
  expect(fetchProof).not.toHaveBeenCalled();
});

test("no verification destination for untrusted QA origins, other wallets or mismatched pins",()=>{
  const origin="http://localhost:9014";
  for (const other of ["https://localhost:9014","http://localhost:9005","http://localhost.example:9014","https://example.org"]) {
    expect(tippingVerificationHref(other,MEMBER_LOCK,qaScope)).toBeNull();
  }
  expect(tippingVerificationHref(origin,null,qaScope)).toBeNull();
  expect(tippingVerificationHref(origin,"other",qaScope)).toBeNull();
  expect(tippingVerificationHref(origin,MEMBER_LOCK,null)).toBeNull();
  expect(tippingVerificationHref(origin,MEMBER_LOCK,{...qaScope,network:"mainnet"})).toBeNull();
  expect(tippingVerificationHref(origin,MEMBER_LOCK,{...qaScope,protocolHash:"other"})).toBeNull();
  for(const change of [{profileHash:"other"},{schema:"old"},{revisionHash:"changed"},{communityAuthorization:null}]) {
    (getIsolatedRuntime as jest.Mock).mockReturnValue({...runtime,...change});
    expect(tippingVerificationHref(origin,MEMBER_LOCK,qaScope)).toBeNull();
  }
  expect(fetchProof).not.toHaveBeenCalled();
});

test("only explicit non-isolated builds without a QA scope can use the live identity route",()=>{
  const scope={network:"testnet",protocolHash:"public"};
  const origin="https://example.org";
  const env = {...process.env,NEXT_PUBLIC_CKBOOST_ISOLATED_QA:"0",NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE:""};
  jest.replaceProperty(process,"env",env);
  (getIsolatedRuntime as jest.Mock).mockReturnValue(null);
  expect(tippingVerificationHref(origin,"user",scope)).toBe("/identity");
  expect(tippingVerificationHref(origin,"user",qaScope)).toBeNull();
  for(const port of ["9004","9005","9014"]) {
    expect(tippingVerificationHref(`http://localhost:${port}`,"user",scope)).toBeNull();
  }
  (getIsolatedRuntime as jest.Mock).mockImplementationOnce(()=>{throw Error("bad profile");});
  expect(tippingVerificationHref(origin,"user",scope)).toBeNull();
  env.NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE="stale";
  expect(tippingVerificationHref(origin,"user",scope)).toBeNull();
  env.NEXT_PUBLIC_CKBOOST_ISOLATED_RUNTIME_PROFILE="";
  for (const flag of ["1","", "invalid"]) {
    env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=flag;
    expect(tippingVerificationHref(origin,"user",scope)).toBeNull();
  }
  expect(fetchProof).not.toHaveBeenCalled();
});
