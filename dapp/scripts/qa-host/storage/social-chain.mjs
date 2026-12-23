import {ccc} from "@ckb-ccc/core";
import {ConnectedTypeID, ProtocolData, TippingData, UserData} from "../../../../packages/ssri-ckboost/src/generated/ckboost.ts";
import {getIsolatedRuntime} from "../runtime.mjs";
import {SOCIAL_PROTOCOL, fields, socialMessage} from "./social-schema.mjs";

const runtime = getIsolatedRuntime();
const deployments = runtime.current.testnet;
const protocolType = ccc.Script.from(runtime.protocol.typeScript);
const registryType = ccc.Script.from(runtime.adminRegistry.typeScript);
if (runtime.network !== "testnet" || runtime.rpcUrl !== "https://testnet.ckbapp.dev/" ||
    protocolType.hash() !== SOCIAL_PROTOCOL || runtime.protocol.typeHash !== SOCIAL_PROTOCOL ||
    registryType.hash() !== runtime.adminTipping.registryTypeHash) throw Error("Unexpected QA runtime.");

export const testnetClient = () => new ccc.ClientPublicTestnet({
  url:runtime.rpcUrl, fallbacks:[], timeout:5000, maxConcurrent:8,
});

// A valid signature for an arbitrary identity is not proof of the supplied
// actor. Derive the exact canonical Testnet lock with the same CCC wallet type.
export async function verifiedWallet(client, action, sig) {
  if (!fields(sig,["identity","signature","signType"]) || typeof sig.identity !== "string" ||
      sig.identity.length > 200 || typeof sig.signature !== "string" || !sig.signature || sig.signature.length > 1024) return null;
  try {
    const id = sig.identity;
    let wallet;
    switch (sig.signType) {
      case "EvmPersonal":
        if (!/^0x[0-9a-f]{40}$/i.test(id)) return null;
        wallet = new ccc.SignerEvmAddressReadonly(client,id);
        break;
      case "CkbSecp256k1":
        if (!/^0x0[23][0-9a-f]{64}$/i.test(id)) return null;
        wallet = new ccc.SignerCkbPublicKey(client,id);
        break;
      case "BtcEcdsa":
        if (!/^0[23][0-9a-f]{64}$/i.test(id)) return null;
        wallet = new ccc.SignerBtcPublicKeyReadonly(client,"","0x"+id);
        break;
      case "DogeEcdsa":
        if (!/^[1-9A-HJ-NP-Za-km-z]{25,36}$/.test(id)) return null;
        wallet = new ccc.SignerDogeAddressReadonly(client,id);
        break;
      case "NostrEvent":
        if (!/^npub1[a-z0-9]{58}$/.test(id)) return null;
        wallet = new ccc.SignerNostrPublicKeyReadonly(client,id);
        break;
      default: return null;
    }
    if (!await ccc.Signer.verifyMessage(socialMessage(action),sig)) return null;
    const address = await wallet.getRecommendedAddressObj();
    return address.prefix === "ckt" && address.script.hash() === action.actor ? address.script : null;
  } catch { return null; }
}

const connected = id => ccc.hexFrom(ConnectedTypeID.encode({type_id:id, connected_key:SOCIAL_PROTOCOL}));
function requireValid(value) {
  if (!value) throw Error("QA chain data could not be verified.");
}
function decode(codec,cell) {
  const data = codec.decode(cell.outputData);
  requireValid(ccc.hexFrom(codec.encode(data)) === cell.outputData);
  return data;
}

async function live(client, cell) {
  const current = await client.getCellLiveNoCache(cell.outPoint,true,true);
  requireValid(current && current.outPoint.eq(cell.outPoint) && current.cellOutput.eq(cell.cellOutput) &&
    current.outputData === cell.outputData);
  return cell;
}

async function uniqueType(client, script) {
  const {cells} = await client.findCellsPagedNoCache({script,scriptType:"type",scriptSearchMode:"exact",withData:true},"desc",2);
  if (!cells.length) return null;
  requireValid(cells.length === 1 && cells[0].cellOutput.type?.eq(script));
  return live(client,cells[0]);
}

async function hasProfile(client, lock) {
  const codeHash = deployments.ckboostUserType.typeHash;
  const {cells} = await client.findCellsPagedNoCache({
    script:lock,scriptType:"lock",scriptSearchMode:"exact",withData:true,
    filter:{script:{codeHash,hashType:"type",args:"0x"}},
  },"desc",16);
  requireValid(cells.length < 16);
  const matching = cells.filter(cell=>{
    const type = cell.cellOutput.type;
    requireValid(cell.cellOutput.lock.eq(lock) && type?.codeHash === codeHash && type.hashType === "type");
    const {type_id, connected_key} = ConnectedTypeID.decode(type.args);
    return ccc.hexFrom(connected_key) === SOCIAL_PROTOCOL && connected(type_id) === type.args;
  });
  if (matching.length !== 1) return false;
  decode(UserData,await live(client,matching[0]));
  return true;
}

async function currentAdmin(client, actor) {
  const cell = await uniqueType(client,protocolType);
  requireValid(cell);
  const {protocol_config:config} = decode(ProtocolData,cell);
  const codes = config.script_code_hashes;
  requireValid(ccc.hexFrom(codes.ckb_boost_user_type_code_hash) === deployments.ckboostUserType.typeHash &&
    ccc.hexFrom(codes.ckb_boost_tipping_type_code_hash) === deployments.ckboostTippingType.typeHash &&
    ccc.hexFrom(codes.ckb_boost_protocol_lock_code_hash) === deployments.ckboostProtocolLock.typeHash);
  return config.admin_lock_hash_vec.some(hash=>ccc.hexFrom(hash) === actor);
}

// Only pre-duration-tag proposals need the current registry policy. Read
// the fixed v1 prefix of the verified registry cell (admin-registry-model.ts).
async function defaultDuration(client) {
  const cell = await uniqueType(client,registryType);
  requireValid(cell?.cellOutput.lock.eq(registryType));
  const data = Buffer.from(ccc.bytesFrom(cell.outputData));
  requireValid(data.length >= 72 && data.length <= 131072 && data.subarray(0,8).toString() === "CKBADMIN" &&
    data.readUInt32LE(8) === 1 && ccc.hexFrom(data.subarray(12,44)) === SOCIAL_PROTOCOL);
  const seconds = data.readBigUInt64LE(52);
  requireValid(seconds <= 3650n * 86400n);
  return seconds;
}

async function publicUntil(client,id) {
  const cell = await uniqueType(client,ccc.Script.from({
    codeHash:deployments.ckboostTippingType.typeHash,hashType:"type",args:connected(id),
  }));
  if (!cell) return 0;
  const data = decode(TippingData,cell);
  const {status,metadata,supporter_lock_hashes:supporters} = data;
  requireValid(cell.cellOutput.lock.eq({
    codeHash:deployments.ckboostProtocolLock.typeHash,hashType:"type",args:connected(data.proposer_lock_hash),
  }));
  if (!supporters.length || new Set(supporters.map(h=>ccc.hexFrom(h))).size !== supporters.length) return 0;
  if (status === "granted" && data.granted_at > 0n) return Infinity;
  if (status !== "approved" || data.granted_at !== 0n) return 0;
  const prefix="ckboost:expiration-seconds:";
  const tags = metadata.contribution_type_tags.filter(t=>t.startsWith(prefix)).map(t=>t.slice(prefix.length));
  requireValid(tags.length <= 1 && tags.every(t=>/^\d{1,10}$/.test(t)));
  const seconds = tags.length ? BigInt(tags[0]) : await defaultDuration(client);
  const created = metadata.creation_timestamp;
  const millis = created > 1_000_000_000_000n ? created : created * 1000n;
  requireValid(millis > 0n && millis <= BigInt(Number.MAX_SAFE_INTEGER));
  return seconds ? Number(millis + seconds * 1000n) : Infinity;
}

// New instance per request. Never accept a client-supplied RPC, role,
// proposal status, profile name, owner or expiration date.
export function socialChain(client = testnetClient()) {
  return {
    verify:(action,sig)=>verifiedWallet(client,action,sig),
    member:lock=>hasProfile(client,lock),
    admin:actor=>currentAdmin(client,actor),
    until:id=>publicUntil(client,id),
  };
}
