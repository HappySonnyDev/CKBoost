import { ccc } from "@ckb-ccc/core";
import { COMMUNITY_RELEASE, COMMUNITY_POOL_MAX_TRANSACTION_BYTES, COMMUNITY_POOL_TRANSACTION_OVERHEAD } from "./community-release-pins.mjs";
import { QA_FUNDING_RELEASE as release } from "./qa-funding-release-pins.mjs";

const V6 = "ckboost-isolated-testnet-runtime/v6";
const OWNER = {
  codeHash: "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
  hashType: "type", args: "0x1270de01d042a23bfab1dc06375138b48ea03d006900",
};
const TYPE_ID = "0x00000000000000000000000000000000000000000000000000545950455f4944";
const deps = [
  { outPoint: { txHash: "0xf8de3bb47d055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d37", index: 0 }, depType: "depGroup" },
  { outPoint: { txHash: "0xec18bf0d857c981c3d1f4e17999b9b90c484b303378e94de1a57b0872f5d4602", index: 0 }, depType: "code" },
];
const hash = value => typeof value === "string" && /^0x[0-9a-f]{64}$/.test(value) && BigInt(value) !== 0n;
const uint = (value, bits = 64) => typeof value === "string" && /^(?:0|[1-9][0-9]{0,19}|0x(?:0|[1-9a-f][0-9a-f]{0,15}))$/.test(value)
  && BigInt(value) < (1n << BigInt(bits));
const check = (ok, reason) => { if (!ok) throw new Error("Independent QA funding upgrade: " + reason); };
function same(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return a === b;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => Object.hasOwn(b,k) && same(a[k],b[k]));
}


function exactFields(value, fields) {
  check(value && typeof value === "object" && !Array.isArray(value)
    && same(Object.keys(value).sort(), fields.sort()), "unexpected bundle fields");
}

function reviewedParent(base) {
  check(release.verified && hash(release.dataHash) && Number.isSafeInteger(release.byteLength) && release.byteLength > 0
    && release.byteLength < COMMUNITY_POOL_MAX_TRANSACTION_BYTES, "release is not reviewed");
  check(base?.schema === V6 && base.network === "testnet" && base.revisionHash === release.parentRevisionHash
    && !Object.hasOwn(base, "fundingReclaim") && !Object.hasOwn(base.sources, "fundingUpgradeBundle"),
    "only the reviewed community v6 parent may be upgraded");
  const proof = base.communityAuthorization;
  const old = base.current.testnet.ckboostFundingLock;
  const origin = proof.codes[2];
  const pin = COMMUNITY_RELEASE.codes.ckboostFundingLock;
  check(COMMUNITY_RELEASE.verified && proof.revisionHash === release.parentRevisionHash
    && proof.releaseId === COMMUNITY_RELEASE.releaseId && origin.name === "ckboostFundingLock"
    && old.transactionHash === proof.transactionHash && old.index === "0x2" && old.isTypeId
    && old.typeScript?.codeHash === TYPE_ID && old.typeScript.hashType === "type" && ccc.Script.from(old.typeScript).hash() === old.typeHash
    && old.dataHash === pin.dataHash && old.contractSize === pin.byteLength && old.dataHash !== release.dataHash
    && same(origin.lockScript, OWNER) && same(origin.typeScript, old.typeScript), "invalid previous code lineage");
  return { old, origin };
}

function checkTransaction(bundle, old, origin, executable) {
  const { funds, transactionSkeletonHex: hex } = bundle;
  exactFields(funds, ["outPoint", "cellOutput", "outputData"]);
  exactFields(funds.outPoint, ["txHash", "index"]);
  exactFields(funds.cellOutput, ["capacity", "lock"]);
  check(hash(funds.outPoint.txHash) && uint(funds.outPoint.index, 32) && uint(funds.cellOutput.capacity)
    && same(funds.cellOutput.lock, OWNER) && funds.outputData === "0x", "only plain Account 1 funds are allowed");
  check(typeof hex === "string" && hex.length < 8192, "invalid signed skeleton");
  const tx = ccc.Transaction.fromBytes(hex);
  check(ccc.hexFrom(tx.toBytes()) === hex && tx.version === 0n && tx.headerDeps.length === 0
    && tx.inputs.length === 2 && tx.outputs.length === 2 && tx.outputsData.length === 2 && tx.outputsData.every(data => data === "0x")
    && tx.inputs.every(input => input.since === 0n)
    && tx.inputs[0].previousOutput.eq({ txHash: old.transactionHash, index: old.index })
    && tx.inputs[1].previousOutput.eq(funds.outPoint) && !tx.inputs[0].previousOutput.eq(funds.outPoint),
    "wrong input order, code cell or transaction shape");
  check(tx.cellDeps.length === deps.length && deps.every((d,i) => tx.cellDeps[i].depType === d.depType && tx.cellDeps[i].outPoint.eq(d.outPoint))
    && tx.witnesses.length === 2 && tx.witnesses[1] === "0x", "unexpected wallet deps or witnesses");
  const witness = ccc.WitnessArgs.fromBytes(tx.witnesses[0]);
  check(witness.lock && ccc.bytesFrom(witness.lock).length === 85
    && tx.witnesses[0] === ccc.hexFrom(ccc.WitnessArgs.from({ lock: witness.lock }).toBytes()), "invalid OmniLock witness shape");
  const prior = BigInt(origin.capacityShannons);
  const occupied = ccc.CellOutput.from({ lock: OWNER, type: old.typeScript }, new Uint8Array(release.byteLength)).capacity;
  const capacity = occupied > prior ? occupied : prior;
  const change = prior + BigInt(funds.cellOutput.capacity) - capacity - 1_000_000n;
  check(tx.outputs[0].eq(ccc.CellOutput.from({ lock: OWNER, type: old.typeScript, capacity }))
    && change >= ccc.CellOutput.from({ lock: OWNER }, "0x").capacity
    && tx.outputs[1].eq(ccc.CellOutput.from({ lock: OWNER, capacity: change })), "wrong TypeID, owner, storage, fee or change");
  check(tx.toBytes().length + release.byteLength + COMMUNITY_POOL_TRANSACTION_OVERHEAD <= COMMUNITY_POOL_MAX_TRANSACTION_BYTES,
    "replacement exceeds the reviewed Testnet transaction size limit");
  // The compact public profile omits the ELF. Confirmation checks the full
  // transaction and the deployment reader repeats that check before use.
  if (executable !== undefined) {
    check(executable instanceof Uint8Array && executable.length === release.byteLength && ccc.hashCkb(executable) === release.dataHash,
      "replacement bytes differ from the reviewed executable");
    tx.outputsData[0] = ccc.hexFrom(executable);
    check(tx.hash() === bundle.transactionHash, "signed transaction hash changed");
  }
}

/** Offline validation only. Canonical inclusion and current liveness are
 * established by the independent confirmer, never by profile selection. */
export function verifyFundingUpgradeProof(base, bundle, executable) {
  const { old, origin } = reviewedParent(base);
  exactFields(bundle, ["schema", "network", "parentRevisionHash", "profileHash", "protocolHash", "transactionHash",
    "blockNumber", "transactionSkeletonHex", "funds", "dataHash", "byteLength"]);
  check(bundle.schema === "ckboost-qa-funding-upgrade-confirmed/v1" && bundle.network === "testnet"
    && bundle.parentRevisionHash === base.revisionHash && bundle.profileHash === base.profileHash && bundle.protocolHash === base.protocol.typeHash
    && hash(bundle.transactionHash) && bundle.transactionHash !== old.transactionHash && bundle.transactionHash !== bundle.funds?.outPoint?.txHash
    && uint(bundle.blockNumber) && BigInt(bundle.blockNumber) > BigInt(origin.blockNumber)
    && bundle.dataHash === release.dataHash && bundle.byteLength === release.byteLength, "wrong release, deployment or parent scope");
  checkTransaction(bundle, old, origin, executable);
  return old;
}
