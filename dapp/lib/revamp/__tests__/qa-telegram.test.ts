/** @jest-environment-options {"url":"http://localhost:9004/"} */
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs";
import { COMMUNITY_RELEASE } from "@/lib/ckb/community-release-pins.mjs";
import { isLocalQa, MEMBER_LOCK, readTelegramProof } from "../qa-telegram";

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
afterEach(()=>{global.fetch = original;});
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
