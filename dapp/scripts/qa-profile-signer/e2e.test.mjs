// Offline only. Two ephemeral wallets, no Keychain, network or broadcast.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {join} from "node:path";
import {test} from "node:test";
import {compileFunction} from "node:vm";
import {Wallet} from "ethers";
import proxy from "../qa-host/profile-proxy.mjs";
import runtime from "../qa-host/public-runtime.json" with {type:"json"};

const require = createRequire(import.meta.url);
const {build} = require(process.env.QA_ESBUILD_MODULE || "../qa-host/ci-tools/node_modules/esbuild");
const core = require("@ckb-ccc/core");
const {ccc} = core;
const dapp = join(import.meta.dirname, "../..");
const code = runtime.current.testnet.ckboostUserType;
const origin = "https://ckboost-revamp-qa.netlify.app";
const endpoint = "https://ckboost-qa-profile-signer.netlify.app/profile";
const context = {site:{id:"f48d3813-307f-4e4c-90e1-d7df15f1ea4b"}, deploy:{context:"production"}};
const host = {site:{id:"0666e979-ff70-45ab-8ad2-cc385406114b"}, deploy:{context:"production"}};

// Keep mocks outside the signer bundle. Intercept only the client's chain
// reads and the digest for the bytecode fixture. Use real Molecule, wallet
// preparation, both signatures and the verifier on both sides.
async function load(offline) {
  const {outputFiles} = await build({
    absWorkingDir:dapp, tsconfig:"tsconfig.json", write:false, bundle:true, platform:"node", format:"cjs",
    stdin:{resolveDir:dapp, contents:`
      export {default as profile} from "./scripts/qa-profile-signer/profile.mjs";
      export {adminUsersFixture} from "./lib/revamp/__tests__/admin-users-fixtures";
      export {ProtocolData, UserData} from "ssri-ckboost/types";
      export {prepareQaOnboarding, signQaOnboarding, cosignQaOnboarding, verifyQaOnboarding}
        from "./lib/revamp/qa-onboarding-transactions";
      export {QA_ACHIEVEMENTS_OWNER} from "./lib/revamp/qa-achievements-pins";
    `},
    external:["@ckb-ccc/core","@ckb-ccc/connector-react","ethers"],
    // Match the hosting and signer builds on a clean checkout, before any
    // local contract package has a compiled dist directory.
    alias:{"ssri-ckboost/types":join(dapp,"../packages/ssri-ckboost/src/generated"),
      "ssri-ckboost":join(dapp,"../packages/ssri-ckboost/src"),
      "ckb-claimable-pool-lock":join(dapp,"../contracts/contracts/claimable-pool-lock/ts/src")},
    define:{"process.env.NODE_ENV":'"production"',"process.env.NEXT_PUBLIC_QA_PROFILE_AUTO":'"1"',
      "process.env.QA_PROFILE_SIGNER_RUNTIME":'"1"'},
    plugins:[{name:"isolated-fixture",setup(b){
      b.onResolve({filter:/\/deployments\.json$/},()=>({path:"unused",namespace:"legacy"}));
      b.onLoad({filter:/.*/,namespace:"legacy"},()=>({contents:"export default {};"}));
      b.onResolve({filter:/\/(isolated-runtime\.mjs|reviewed-qa-deployment)$/},()=>({path:join(dapp,"scripts/qa-host/runtime.mjs")}));
      b.onLoad({filter:/\/qa-onboarding-transactions\.ts$/},async ({path})=>({
        contents:(await readFile(path,"utf8")).replace("http://127.0.0.1:9091/","/api/qa/ssri"), loader:"ts",
      }));
    }}],
  });
  const module = {exports:{}};
  const mockCore = {...core, ccc:{...ccc, ClientPublicTestnet:offline,
    hashCkb:data=>data === "0xab" ? code.dataHash : ccc.hashCkb(data)}};
  const local = name => ["@ckb-ccc/core","@ckb-ccc/connector-react"].includes(name) ? mockCore : require(name);
  compileFunction(outputFiles[0].text, ["module","exports","require"])(module,module.exports,local);
  return module.exports;
}

test("one wallet prompt creates and then updates a profile through the proxy and the real co-signer", async t => {
  const live = [], transactions = new Map();
  const header = {number:20n,hash:"0x"+"98".repeat(32)};
  class Offline extends ccc.ClientPublicTestnet {
    constructor(options) {
      super(options);
      this.getHeaderByNumberNoCache = async n => Number(n) ? header :
        {hash:"0x10639e0895502b5688a6be8cf69460d76541bfa4821629d86d62ba0aae3f9606"};
      this.getTransactionNoCache = async hash => transactions.get(hash);
      this.findCellsPagedNoCache = async ({script,scriptType,filter}) => ({
        cells:live.filter(({cellOutput:{type,lock}}) => scriptType === "type" ? type?.eq(script) :
          lock.eq(script) && (filter?.script ? type?.codeHash === code.typeHash : !type)),
      });
    }
    async getCellLiveNoCache(point) {return live.find(cell => cell.outPoint.eq(point));}
    async findSingletonCellByType() {return undefined;} // use CCC's static OmniLock dependencies
    async sendTransactionNoCache() {assert.fail("no broadcasts");}
  }
  const api = await load(Offline);
  const member = Wallet.createRandom(), service = Wallet.createRandom();
  let prompts = 0;
  class User extends ccc.SignerEvm {
    async getEvmAccount() {return member.address.toLowerCase();}
    async signMessageRaw(message) {prompts++; return member.signMessage(message);}
  }
  const user = new User(new Offline({url:runtime.rpcUrl,fallbacks:[]}));
  const owner = (await user.getRecommendedAddressObj()).script;
  const admin = ccc.Script.from({...owner,args:"0x12"+service.address.slice(2).toLowerCase()+"00"});
  const {protocol} = api.adminUsersFixture();
  protocol.protocol_config.admin_lock_hash_vec = [api.QA_ACHIEVEMENTS_OWNER,admin.hash()];
  protocol.protocol_config.script_code_hashes.ckb_boost_user_type_code_hash = code.typeHash;
  function commit(tx) {
    transactions.set(tx.hash(),{transaction:tx,status:"committed",blockHash:header.hash,blockNumber:header.number});
    for (const [index,cellOutput] of tx.outputs.entries())
      live.push(ccc.Cell.from({outPoint:{txHash:tx.hash(),index},cellOutput,outputData:tx.outputsData[index]}));
  }
  commit(ccc.Transaction.from({
    outputs:[{lock:runtime.sources.protocolManifest.protocolLockScript,type:runtime.protocol.typeScript,capacity:250000000000n},
      {lock:admin,capacity:10000000000n},{lock:owner,capacity:100000000000n}],
    outputsData:[ccc.hexFrom(api.ProtocolData.encode(protocol)),"0x","0x"],
  }));
  live.push(ccc.Cell.from({outPoint:{txHash:code.transactionHash,index:code.index},outputData:"0xab",
    cellOutput:{lock:admin,type:code.typeScript,capacity:100000000000n}}));
  globalThis.Netlify = {env:{get:key => key === "QA_PROFILE_SIGNING_KEY" ? service.privateKey : undefined}};
  t.after(() => {delete globalThis.Netlify;});
  t.mock.method(globalThis,"fetch",async (path,options) => {
    if (path === endpoint) return api.profile(new Request(endpoint,options),context);
    assert.equal(path,"/api/qa/profile-signer");
    const request = new Request(origin+path,options);
    request.headers.set("origin",origin);
    return proxy(request,host);
  });
  const post = plan => api.profile(new Request(endpoint,{method:"POST",
    headers:{origin,"content-type":"application/json"},body:JSON.stringify(plan)}),context);
  const ok = () => true;
  assert.equal((await api.profile(new Request(endpoint),context)).status,403);
  assert.equal((await api.profile(new Request(endpoint,{headers:{origin}}),
    {...context,deploy:{context:"deploy-preview"}})).status,404);
  // An independent client can supply a perfectly valid member signature
  // over a nonconforming transaction. The service must still reject it.
  class IndependentClient extends User {
    async signMessageRaw(message) {return member.signMessage(message);}
  }
  const independent = new IndependentClient(user.client);
  for (const [mode,name] of [["create","Yuqi"],["update","QA User"]]) {
    const plan = await api.prepareQaOnboarding(user,name,"kai",ok);
    assert.equal(plan.mode,mode);
    const signed = await api.signQaOnboarding(user,plan,ok);
    assert.equal(signed.phase,"owner-signed");
    assert.equal((await post(plan)).status,400);
    assert.equal((await post({...signed, name:"Changed"})).status,422);
    assert.equal((await post({...plan,phase:"owner-signed"})).status,422);
    const partial = ccc.Transaction.fromBytes(signed.transactionHex);
    const invalid = partial.clone();
    const memberProof = ccc.WitnessArgs.fromBytes(invalid.witnesses[0]);
    memberProof.lock = memberProof.lock.slice(0,42) + "00".repeat(65);
    invalid.setWitnessArgs(0,memberProof);
    assert.equal((await post({...signed,transactionHex:ccc.hexFrom(invalid.toBytes())})).status,422);
    const tampered = ccc.Transaction.fromBytes(plan.transactionHex);
    tampered.outputs[1].capacity -= 1n;
    tampered.outputs[2].capacity += 1n;
    for (const input of tampered.inputs) {
      const cell = live.find(c => c.outPoint.eq(input.previousOutput));
      input.cellOutput = cell.cellOutput.clone();
      input.outputData = cell.outputData;
    }
    const resigned = await independent.signOnlyTransaction(tampered);
    assert.notEqual(resigned.witnesses[0],partial.witnesses[0]);
    assert.equal((await post({...signed,transactionHash:resigned.hash(),
      adminRefundShannons:String(resigned.outputs[1].capacity),transactionHex:ccc.hexFrom(resigned.toBytes())})).status,422);
    const result = await api.cosignQaOnboarding(user,signed,ok);
    assert.equal(result.phase,"signed");
    await api.verifyQaOnboarding(user.client,result);
    const tx = ccc.Transaction.fromBytes(result.transactionHex);
    assert.deepEqual(tx.rawToBytes(),partial.rawToBytes());
    assert.equal(tx.witnesses[0],partial.witnesses[0]);
    assert.notEqual(tx.witnesses[1],partial.witnesses[1]);
    assert.equal(tx.outputs[1].capacity,10000000000n);
    assert.equal(api.UserData.decode(tx.outputsData[0]).profile_data.length,mode === "create" ? 1 : 2);
    assert.equal(prompts,mode === "create" ? 1 : 2);
    for (const input of tx.inputs) {
      const index = live.findIndex(c => c.outPoint.eq(input.previousOutput));
      assert.notEqual(index,-1);
      live.splice(index,1);
    }
    commit(tx);
    assert.equal((await post(signed)).status,422);
  }
});
