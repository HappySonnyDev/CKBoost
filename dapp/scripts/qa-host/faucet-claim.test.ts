/** @jest-environment node */
import {createHash, generateKeyPairSync, randomBytes, sign, webcrypto} from "node:crypto";
import {Wallet} from "ethers";
import {ccc} from "@ckb-ccc/connector-react";
import {JOY_ID_EMPTY, joyIdDeps} from "@/lib/revamp/qa-joyid";
import {QA_UDT_CODE_PIN, QA_UDT_TYPE_SCRIPT} from "@/lib/revamp/qa-udt-setup";
import {workflowOperatorLock, workflowWalletDeps} from "@/lib/revamp/reward-workflow-code";
import {buildClaim, verifyClaimSignature} from "./faucet-claim";
import {CELL_CKB, FAUCET_CODE, FEE} from "./faucet-config";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("@/lib/ckb/isolated-runtime.mjs", () => ({getIsolatedRuntime: () => undefined}));

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, "crypto", {value: webcrypto});
const CKB = 100_000_000n;
const tokenData = (n: bigint) => ccc.hexFrom(ccc.numLeToBytes(n, 16));
const source = {codeHash: FAUCET_CODE.dataHash, hashType: "data2" as const, args: "0x"};
function pool(balance = 800n) {
  return ccc.Cell.from({
    outPoint: {txHash: ccc.hashCkb("0x01"), index: 0},
    cellOutput: {lock: source, type: QA_UDT_TYPE_SCRIPT, capacity: CELL_CKB * CKB},
    outputData: tokenData(balance),
  });
}

async function fixture(amounts: bigint[], kind: "secp" | "omni" | "joy" = "secp") {
  const client = new ccc.ClientPublicTestnet({url:"http://127.0.0.1:1", fallbacks:[]});
  let signer: ccc.Signer;
  if (kind === "omni") {
    const wallet = Wallet.createRandom();
    signer = new ccc.SignerEvmAddressReadonly(client, wallet.address);
    signer.signMessageRaw = msg => wallet.signMessage(typeof msg === "string" ? msg : ccc.bytesFrom(msg));
  } else if (kind === "joy") {
    const {privateKey, publicKey} = generateKeyPairSync("ec", {namedCurve:"prime256v1"});
    const {x,y} = publicKey.export({format:"jwk"});
    const key = Buffer.concat([Buffer.from(x!, "base64url"), Buffer.from(y!, "base64url")]);
    const address = await ccc.Address.fromKnownScript(client, ccc.KnownScript.JoyId, "0x0001"+ccc.hashCkb(key).slice(2,42));
    signer = {
      client, signType: ccc.SignerSignType.JoyId,
      getRecommendedAddressObj: async () => address,
      getIdentity: async () => JSON.stringify({keyType:"main_key", publicKey:key.toString("hex")}),
      // Offline main-key WebAuthn fixture following the JoyID challenge format.
      async signOnlyTransaction(tx: ccc.Transaction) {
        const rp = "testnet.joyid.dev";
        tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({lock:ccc.hexFrom(new Uint8Array(129))}));
        const info = await tx.getSignHashInfo(address.script, client);
        const challenge = Buffer.from(info!.message.slice(2)).toString("base64url");
        const response = Buffer.from(JSON.stringify({type:"webauthn.get",origin:"https://"+rp,
          challenge}));
        const auth = Buffer.concat([createHash("sha256").update(rp).digest(),Buffer.from([5,0,0,0,1])]);
        const payload = Buffer.concat([auth,createHash("sha256").update(response).digest()]);
        const signature = sign("sha256",payload,{key:privateKey,dsaEncoding:"ieee-p1363"});
        tx.setWitnessArgsAt(0, ccc.WitnessArgs.from({lock:ccc.hexFrom(Buffer.concat([Buffer.from([1]),key,signature,auth,response]))}));
        return tx;
      },
    } as unknown as ccc.Signer;
  } else signer = new ccc.SignerCkbPrivateKey(client, randomBytes(32));
  const address = await signer.getRecommendedAddressObj();
  const cells = amounts.map((capacity,index) => ccc.Cell.from({
    outPoint: {txHash: ccc.hashCkb("0x02"), index},
    cellOutput: {lock: address.script, capacity}, outputData: "0x",
  }));
  jest.spyOn(client,"findCellsPagedNoCache").mockResolvedValue({cells,lastCursor:"0x"});
  return {signer,address,cells};
}

test.each(["secp","omni"] as const)("a %s wallet signs only its ordinary inputs and receives exactly 25 QAUDT", async kind => {
  const {signer,address,cells} = await fixture([150n*CKB, 100n*CKB],kind);
  const grant = pool();
  const {tx,inputs,storage,changeCapacity} = await buildClaim(signer,grant);
  expect(storage).toBe((kind === "secp" ? 142n : 144n) * CKB);
  expect(changeCapacity).toBe(250n*CKB - storage - FEE);
  expect(inputs).toEqual([...cells, grant]);
  expect(tx.outputs).toHaveLength(3);
  expect(tx.outputs[0].lock.eq(address.script)).toBe(true);
  expect(tx.outputs[0].type?.eq(QA_UDT_TYPE_SCRIPT)).toBe(true);
  expect(tx.outputs[0].capacity).toBe(storage);
  expect(tx.outputs[1].lock.eq(address.script)).toBe(true);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(tx.outputs[1].capacity).toBe(changeCapacity);
  expect(tx.outputs[2].eq(grant.cellOutput)).toBe(true);
  expect(tx.outputsData).toEqual([tokenData(25n),"0x",tokenData(775n)]);
  expect(tx.cellDeps[0].outPoint.eq(QA_UDT_CODE_PIN.outPoint)).toBe(true);
  expect(tx.cellDeps[1].outPoint.eq(FAUCET_CODE.outPoint)).toBe(true);
  expect(tx.cellDeps.slice(2)).toEqual(workflowWalletDeps().slice(0,kind === "secp" ? 1 : 2).map(d=>ccc.CellDep.from(d)));
  const signed = await signer.signOnlyTransaction(tx.clone());
  await expect(verifyClaimSignature(signed,inputs,address)).resolves.toBeUndefined();
  signed.witnesses[1] = "0xab";
  await expect(verifyClaimSignature(signed,inputs,address)).rejects.toThrow();
  signed.witnesses[1] = "0x";
  signed.outputs[0].capacity++;
  await expect(verifyClaimSignature(signed,inputs,address)).rejects.toThrow();
});

test("JoyID requires the original passkey, its verified deps and its challenge witness", async () => {
  const {signer,address} = await fixture([400n*CKB],"joy");
  const {tx,storage,inputs} = await buildClaim(signer,pool());
  expect(storage).toBe(144n*CKB);
  expect(tx.getWitnessArgsAt(0)?.lock).toBe(JOY_ID_EMPTY);
  expect(tx.cellDeps.slice(2)).toEqual(joyIdDeps().map(d=>ccc.CellDep.from(d)));
  await expect(verifyClaimSignature(tx,inputs,address)).rejects.toThrow(/JoyID/);
  const signed = await signer.signOnlyTransaction(tx.clone());
  await expect(verifyClaimSignature(signed,inputs,address)).resolves.toBeUndefined();
  signed.outputsData[0] = tokenData(50n);
  await expect(verifyClaimSignature(signed,inputs,address)).rejects.toThrow(/challenge/);
  signer.getIdentity = async () => JSON.stringify({keyType:"sub_key"});
  await expect(buildClaim(signer,pool())).rejects.toThrow(/original JoyID/);
});

test("only uses the smallest adequate ordinary cell when the wallet has several", async () => {
  const {signer,cells} = await fixture([5000n*CKB,150n*CKB,220n*CKB]);
  const grant = pool();
  const {inputs,changeCapacity} = await buildClaim(signer,grant);
  expect(inputs).toEqual([cells[2],grant]);
  expect(changeCapacity).toBe(78n*CKB-FEE);
});

test("the final claim refunds the full original deposit capacity, with no dust or residual tokens", async () => {
  const {signer,cells} = await fixture([500n*CKB,142n*CKB+FEE]);
  const grant = pool(25n);
  const {tx,inputs,changeCapacity} = await buildClaim(signer,grant);
  expect(inputs).toEqual([cells[1],grant]);
  expect(changeCapacity).toBe(0n);
  expect(tx.outputs).toHaveLength(2);
  expect(tx.outputs[1].lock.eq(workflowOperatorLock())).toBe(true);
  expect(tx.outputs[1].type).toBeUndefined();
  expect(tx.outputs[1].capacity).toBe(grant.cellOutput.capacity);
  expect(tx.outputsData).toEqual([tokenData(25n),"0x"]);
});

test("unrelated locks, data, tokens, repeated inputs and dust cannot fund a claim", async () => {
  const {signer,cells} = await fixture([150n*CKB,500n*CKB,500n*CKB,500n*CKB]);
  cells[1].outputData = "0x00";
  cells[2].cellOutput.type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
  cells[3].cellOutput.lock = workflowOperatorLock();
  await expect(buildClaim(signer,pool())).rejects.toThrow(/Insufficient/);
  cells.push(cells[0]);
  await expect(buildClaim(signer,pool())).rejects.toThrow(/Duplicate/);
});

test("rejects foreign, malformed and exhausted faucet inputs before wallet signing", async () => {
  const {signer} = await fixture([400n*CKB]);
  for (const n of [0n, 24n, 26n, 825n]) await expect(buildClaim(signer,pool(n))).rejects.toThrow(/faucet input/);
  const altered = [pool(),pool(),pool(),pool()];
  altered[0].cellOutput.lock.args = "0x01";
  altered[1].cellOutput.capacity++;
  altered[2].cellOutput.type = undefined;
  altered[3].outputData = "0x19";
  for (const cell of altered) await expect(buildClaim(signer,cell)).rejects.toThrow(/faucet input/);
});
