import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {Wallet} from "ethers";
import {ccc} from "@ckb-ccc/core";
import {ConnectedTypeID, ProtocolData, TippingData, UserData} from "../../../../packages/ssri-ckboost/src/generated/ckboost.ts";
import {getIsolatedRuntime} from "../runtime.mjs";
import {site} from "../release-scope.mjs";
import {serveSocial} from "./tipping-social.mjs";
import {socialChain,testnetClient,verifiedWallet} from "./social-chain.mjs";
import {
  SOCIAL_SITE, SOCIAL_ENDPOINT, SOCIAL_PROTOCOL, SOCIAL_TTL_MS, socialMessage,
  validSocialAction, validSocialText, validSocialState,
} from "./social-schema.mjs";

const hash = byte => "0x"+byte.repeat(32);
const id = hash("ab"), actor = hash("cd"), admin = hash("ef");
const endpoint = SOCIAL_SITE+SOCIAL_ENDPOINT;
const url = endpoint+"?id="+id;
const context = {site:{id:site},deploy:{context:"production"}};
let sequence=0;
const action = (props={}) => ({
  id,actor,nonce:(++sequence).toString(16).padStart(32,"0"),at:Date.now(),kind:"comment",text:"A comment",...props,
});
function vote(liked=true) {
  const {text,...like} = action({kind:"like",liked});
  return like;
}
function moderate(props) {
  const {text,...op} = action({actor:admin,...props});
  return op;
}
const post = (a,headers={},signature="mock",extra={}) => new Request(url,{
  method:"POST",headers:{origin:SOCIAL_SITE,"content-type":"application/json","sec-fetch-site":"same-origin",...headers},
  body:JSON.stringify({action:a,signature,...extra}),
});

function fixture(relays=null) {
  const db=new Map();
  const store={
    async getWithMetadata(key) {return structuredClone(db.get(key)??null);},
    async setJSON(key,data,options) {
      const current=db.get(key);
      if (current ? current.etag !== options.onlyIfMatch : options.onlyIfNew!==true) return {modified:false};
      db.set(key,{data:structuredClone(data),etag:"version-"+data.state.revision,metadata:options.metadata});
      return {modified:true};
    },
  };
  const chain={
    verify:async (a,sig)=>sig==="mock"?{hash:()=>a.actor}:null,
    admin:async actor=>actor===admin,
    member:async ()=>true,
    until:async tip=>tip===id?Infinity:0,
  };
  const send=(request,ctx=context)=>serveSocial(request,ctx,()=>store,()=>chain,relays);
  const write=async(a,status=200)=>{
    const res=await send(post(a));
    const data=await res.json();
    assert.equal(res.status,status,JSON.stringify(data));
    if(status===200) assert(validSocialState(data,id));
    return data;
  };
  return {db,store,chain,send,write};
}

function relayFixture() {
  const snapshots=new Map(), reads=[];
  const relay={
    async publishSocial(snapshot) {
      const eventId=(snapshots.size+1).toString(16).padStart(64,"0");
      snapshots.set(eventId,structuredClone(snapshot));
      return eventId;
    },
    async readSocial(snapshot,eventId) {
      reads.push({snapshot,eventId});
      return structuredClone(snapshots.get(eventId));
    },
  };
  const f=fixture(()=>relay);
  return {...f,snapshots,reads,relay,stored:()=>f.db.get(SOCIAL_PROTOCOL+"/"+id),read:()=>f.send(new Request(url))};
}

test("the atomic metadata pointer exposes only the committed social snapshot on both relay operations",async()=>{
  const {snapshots,reads,stored,write,read}=relayFixture();
  const comment=action();
  await write(comment);
  await write(vote());
  const state=await write(moderate({kind:"block",target:actor,blocked:true}));
  const {blocked,...publicState}=state;
  assert.deepEqual(blocked,[actor]);
  assert.deepEqual(Object.keys(stored().data),["state","receipts"]);
  const {qaRelayEventId}=stored().metadata;
  assert.deepEqual(stored().metadata,{qaRelayEventId});
  assert.deepEqual(snapshots.get(qaRelayEventId),publicState);
  for (const data of snapshots.values()) assert.deepEqual(Object.keys(data),["id","revision","likes","comments"]);
  const res=await read();
  assert.equal(res.headers.get("x-qa-storage"),"relay");
  assert.deepEqual(await res.json(),state);
  assert.deepEqual(reads,[{snapshot:publicState,eventId:qaRelayEventId}]);
  await write(comment);
  await write(vote(),403);
  assert.equal(snapshots.size,3);
});

test("missing metadata, a stale snapshot, tampered fields or a failed relay read keep the validated Blob state",async()=>{
  const {stored,write,reads,relay,read,chain}=relayFixture();
  const state=await write(vote());
  const {qaRelayEventId}=stored().metadata;
  const fallback=async()=>{
    const res=await read();
    assert.equal(res.headers.get("x-qa-storage"),"blobs");
    assert.deepEqual(await res.json(),state);
  };
  for (const metadata of [undefined,{}, {qaRelayEventId:"foreign"}]) {
    stored().metadata=metadata;
    await fallback();
  }
  assert.equal(reads.length,0);
  stored().metadata={qaRelayEventId};
  for (const change of [{revision:0},{likes:[]},{blocked:[actor]},{receipts:[]},{id:actor}]) {
    relay.readSocial=async data=>({...data,...change});
    await fallback();
  }
  relay.readSocial=async()=>{throw Error("provider details");};
  await fallback();
  chain.until=async()=>0;
  let touched=false;
  relay.readSocial=async()=>{touched=true;};
  assert.equal((await read()).status,404);
  assert.equal(touched,false);
});

test("a proposal that expires during a relay read cannot reveal its snapshot or backup",async t=>{
  const {write,relay,chain,read}=relayFixture();
  await write(action());
  let clock=Date.now();
  t.mock.method(Date,"now",()=>clock);
  const until=clock+100;
  chain.until=async()=>until;
  relay.readSocial=async data=>{clock=until; return data;};
  assert.equal((await read()).status,404);
});

test("failed, partial or expired relay publication cannot commit a receipt or a new revision",async t=>{
  const {relay,chain,write,db}=relayFixture();
  const op=action();
  relay.publishSocial=async()=>{throw Error("private diagnostic");};
  assert.doesNotMatch((await write(op,503)).error,/private diagnostic/);
  relay.publishSocial=async()=>null;
  await write(op,503);
  relay.publishSocial=async()=>{chain.until=async()=>0;return "1".repeat(64);};
  await write(op,404);
  chain.until=async()=>Infinity;
  let clock=op.at;
  t.mock.method(Date,"now",()=>clock);
  relay.publishSocial=async()=>{clock+=SOCIAL_TTL_MS;return "2".repeat(64);};
  await write(op,401);
  chain.until=async()=>op.at+SOCIAL_TTL_MS+100;
  await write(action(),404);
  assert.equal(db.size,0);
});

test("competing relay snapshots cannot publish a stale pointer after a conditional write conflict",async()=>{
  const {snapshots,stored,write,read,relay}=relayFixture();
  const publish=relay.publishSocial;
  const first=action(),second=action({actor:admin});
  relay.publishSocial=async data=>{
    const result=await publish(data);
    if (snapshots.size===1) await write(second);
    return result;
  };
  const state=await write(first);
  assert.equal(snapshots.size,3);
  assert.equal(state.revision,2);
  assert.deepEqual(state.comments.map(c=>c.id),[first.nonce,second.nonce]);
  assert.equal(stored().metadata.qaRelayEventId,[...snapshots.keys()].at(-1));
  assert.deepEqual(await (await read()).json(),state);
});

test("plain text, formatting and bounded same-origin images survive without raw HTML",()=>{
  for (const text of ["{center}++formatted++\n\t- Item\n[Link](https://example.invalid/path)","你好 ☀️", "a".repeat(2000),
    "![crop](/revamp/qa/avatar/"+"a".repeat(64)+")"]) assert(validSocialText(text),text);
  for (const text of ["","  ",null,"a".repeat(2001),"<img>","<script>alert(1)</script>","\ud800",
    "![image](https://example.invalid/x)","![crop](/revamp/qa/avatar/"+"a".repeat(64)+"?query)",
    "[bad](http://example.invalid)","[bad](https://example.invalid@other.invalid)","[bad](javascript:alert())",
    "[bad](data:text/html;base64,x)","[bad](//other.invalid)","[ref]: https://other.invalid","text\u202e"]) {
    assert(!validSocialText(text),String(text));
  }
  const sample=action({text:"Line one\nNonce: another action"});
  assert(socialMessage(sample).includes('Line one\\nNonce: another action'));
  assert(socialMessage(sample).includes(SOCIAL_PROTOCOL));
  assert.notEqual(socialMessage(sample),socialMessage({...sample,text:"Altered"}));
  assert(!validSocialAction({...sample,admin:true}));
  assert(!validSocialAction({...sample,at:Number.MAX_SAFE_INTEGER}));
});

test("reject malformed or foreign requests before opening any storage or chain client",async()=>{
  let touched=false;
  const fail=()=>{touched=true;throw Error("unexpected access");};
  const run=async(req,ctx=context)=>(await serveSocial(req,ctx,fail,fail)).status;
  assert.equal(await run(post(action()),{site:{id:"other"}}),404);
  assert.equal(await run(post(action()),{...context,deploy:{context:"deploy-preview"}}),404);
  assert.equal(await run(new Request(url.replace(SOCIAL_SITE,"https://other.invalid"))),404);
  assert.equal(await run(new Request(url+"&extra=1")),400);
  assert.equal(await run(new Request(endpoint+"?ids="+id)),400);
  assert.equal(await run(new Request(url,{method:"DELETE"})),405);
  assert.equal(await run(post(action(),{origin:"https://other.invalid"})),403);
  assert.equal(await run(post(action(),{"sec-fetch-site":"cross-site"})),403);
  assert.equal(await run(post(action(),{"content-type":"text/plain"})),415);
  assert.equal(await run(post(action({text:"x".repeat(17000)}))),413);
  assert.equal(await run(post(action({id:actor}))),422);
  assert.equal(await run(post(action({text:"<svg/>"}))),422);
  assert.equal(await run(post(action({kind:"edit"}))),422);
  assert.equal(await run(post(action(),{},"mock",{admin:true})),422);
  assert.equal(touched,false);
});

test("public only, profile and signature required, no forged actor, replay outside lifetime denied",async()=>{
  const {chain,send,write,db}=fixture();
  assert.equal((await send(post(action(),{},"invalid"))).status,401);
  await write(action({at:Date.now()-SOCIAL_TTL_MS-1}),401);
  await write(action({at:Date.now()+60_000}),401);
  chain.member=async()=>false;
  await write(vote(),403);
  chain.member=async()=>true;
  chain.until=async()=>0;
  assert.equal((await send(new Request(url))).status,404);
  await write(action(),404);
  chain.until=async()=>Infinity;
  chain.verify=async()=>({hash:()=>admin});
  await write(action(),401);
  assert.equal(db.size,0);
});

test("likes are a set, removed likes stay removed on retry, comments survive reload",async()=>{
  const {send,write,db}=fixture();
  const like=vote();
  assert.equal((await write(like)).likes.length,1);
  assert.equal((await write(vote())).likes.length,1);
  const removed=await write(vote(false));
  assert.deepEqual(removed.likes,[]);
  assert.deepEqual(await write(like),removed);
  await write({...like,liked:false},409);
  const comment=action();
  const state=await write(comment);
  assert.equal(state.comments[0].id,comment.nonce);
  assert.deepEqual(await write(comment),state);
  const current=await write(vote());
  const get=await send(new Request(url));
  assert.equal(get.headers.get("cache-control"),"no-store");
  assert.deepEqual(await get.json(),current);
  assert.equal(db.size,1);
  assert(!JSON.stringify([...db]).includes("mock"));
});

test("moderation checks the current administrator, deletion cannot be undone by stale requests",async()=>{
  const {write}=fixture();
  const comment=action(), remove=moderate({kind:"delete",commentId:comment.nonce});
  const block=moderate({kind:"block",target:actor,blocked:true});
  await write(comment);
  await write({...remove,actor},403);
  await write({...block,actor,target:admin},403);
  assert.deepEqual((await write(block)).blocked,[actor]);
  await write(action(),403);
  await write(vote(),403);
  assert.equal((await write(remove)).comments.length,0);
  assert.equal((await write(comment)).comments.length,0);
  await write(moderate({kind:"block",target:actor,blocked:false}));
  assert.equal((await write(action())).comments.length,1);
});

test("concurrent writers re-read conditional writes and never expose corrupt data",async()=>{
  const {db,write,store,send}=fixture();
  const a=action(),b=action({actor:admin});
  await Promise.all([write(a),write(b),write(a)]);
  const state=await (await send(new Request(url))).json();
  assert.deepEqual(new Set(state.comments.map(c=>c.id)),new Set([a.nonce,b.nonce]));
  assert.equal(state.revision,2);
  store.setJSON=async()=>({modified:false});
  await write(vote(),503);
  db.values().next().value.data.state.comments[0].text="<img>";
  assert.equal((await send(new Request(url))).status,503);
});

test("wallet verification binds the CCC identity to the actor without opening a wallet",async t=>{
  const client=testnetClient();
  const sig={identity:"0x"+"cd".repeat(20),signType:"EvmPersonal",signature:"invalid"};
  const address=await new ccc.SignerEvmAddressReadonly(client,sig.identity).getRecommendedAddressObj();
  const op=action({actor:address.script.hash()});
  assert.equal(await verifiedWallet(client,op,sig),null);
  const verify=t.mock.method(ccc.Signer,"verifyMessage",async(message,s)=>message===socialMessage(op)&&s===sig);
  assert((await verifiedWallet(client,op,sig)).eq(address.script));
  assert.equal(verify.mock.calls.length,1);
  verify.mock.mockImplementation(async()=>true);
  assert.equal(await verifiedWallet(client,action(),sig),null);
  assert.equal(await verifiedWallet(client,op,{...sig,signType:"Unknown"}),null);
});

function localChain(memberLock,adminLock) {
  const qa=getIsolatedRuntime(), deploy=qa.current.testnet;
  const connected=(type_id,connected_key=SOCIAL_PROTOCOL)=>ccc.hexFrom(ConnectedTypeID.encode({type_id,connected_key}));
  const script=(codeHash,args="0x")=>ccc.Script.from({codeHash,hashType:"type",args});
  const lock=memberLock ?? script(actor);
  const tipType=script(deploy.ckboostTippingType.typeHash,connected(id));
  const owner=script(deploy.ckboostProtocolLock.typeHash,connected(actor));
  const model={
    target_lock_hash:admin,proposer_lock_hash:actor,supporter_lock_hashes:[admin],
    metadata:{contribution_title:"QA",contribution_type_tags:["ckboost:expiration-seconds:60"],
      short_description:"QA",long_description:"",creation_timestamp:BigInt(Date.now())},
    rewards:{points_amount:1n,ckb_amount:0n,nft_assets:[],udt_assets:[]},status:"approved",granted_at:0n,
  };
  const cell=(index,type,lock,data)=>ccc.Cell.from({
    outPoint:{txHash:hash("ad"),index},cellOutput:{capacity:100000000000n,type,lock},outputData:data,
  });
  const proposal=()=>cell(0,tipType,owner,TippingData.encode(model));
  const profile=(protocol,ownerLock=lock,index=1)=>cell(index,script(deploy.ckboostUserType.typeHash,connected(ownerLock.hash(),protocol)),ownerLock,UserData.encode({
    verification_data:{telegram_personal_chat_id:0n,identity_verification_data:"0x"},
    total_points_earned:0n,last_activity_timestamp:10n,submission_records:[],profile_data:[],last_bonus_streak_at:0n,
  }));
  const protocol=cell(2,qa.protocol.typeScript,owner,ProtocolData.encode({
    campaigns_approved:[],tippings_approved:[],tipping_config:{approval_requirement_thresholds:[],expiration_duration:1n},
    endorsers_whitelist:[],last_updated:1n,protocol_config:{
      admin_lock_hash_vec:[adminLock?.hash()??admin],script_code_hashes:{
        ckb_boost_protocol_type_code_hash:deploy.ckboostProtocolType.typeHash,
        ckb_boost_user_type_code_hash:deploy.ckboostUserType.typeHash,
        ckb_boost_campaign_type_code_hash:deploy.ckboostCampaignType.typeHash,
        ckb_boost_protocol_lock_code_hash:deploy.ckboostProtocolLock.typeHash,
        ckb_boost_funding_lock_code_hash:deploy.ckboostFundingLock.typeHash,
        ckb_boost_tipping_type_code_hash:deploy.ckboostTippingType.typeHash,
        ckb_boost_points_udt_type_code_hash:deploy.ckboostPointsUdt.typeHash,
        ckb_boost_achievement_type_code_hash:deploy.ckboostAchievementType.typeHash,
        accepted_udt_type_scripts:[],accepted_dob_type_scripts:[],
      },streak_bonus_interval:0n,streak_bonus_amount:0n,achievement_type_hashes:[],
    },
  }));
  const bytes=Buffer.alloc(72);
  bytes.write("CKBADMIN");
  bytes.writeUInt32LE(1,8);
  bytes.set(ccc.bytesFrom(SOCIAL_PROTOCOL),12);
  bytes.writeBigUInt64LE(120n,52);
  const registry=cell(3,qa.adminRegistry.typeScript,qa.adminRegistry.typeScript,bytes);
  const entries=[proposal(),profile(),protocol,registry];
  if(adminLock) entries.push(profile(SOCIAL_PROTOCOL,adminLock,4));
  const offline=testnetClient();
  const client={
    addressPrefix:"ckt",
    getKnownScript:name=>offline.getKnownScript(name),
    async findCellsPagedNoCache(key) {
      assert.equal(key.scriptSearchMode,"exact");
      const cells=entries.filter(c=>c &&
        (key.scriptType==="lock"? c.cellOutput.lock.eq(key.script) : c.cellOutput.type.eq(key.script)));
      return {cells};
    },
    async getCellLiveNoCache(point){return entries[Number(point.index)];},
  };
  return {chain:socialChain(client),client,lock,entries,model,proposal,profile};
}

test("current profile and admin use exact QA types, canonical data and live cells", async()=>{
  const {chain,client,lock,entries,profile}=localChain();
  assert.equal(await chain.member(lock),true);
  assert.equal(await chain.admin(admin),true);
  assert.equal(await chain.admin(actor),false);
  entries[1]=profile(hash("dd"));
  assert.equal(await chain.member(lock),false);
  entries[1]=null;
  assert.equal(await chain.member(lock),false);
  client.getCellLiveNoCache=async()=>null;
  await assert.rejects(chain.admin(admin));
});

test("only live public proposals are readable, policy and grant status control expiration",async()=>{
  const {chain,client,entries,model,proposal}=localChain();
  const created=Number(model.metadata.creation_timestamp);
  assert.equal(await chain.until(id),created+60000);
  assert.equal(await chain.until(admin),0);
  model.metadata.contribution_type_tags=[];
  entries[0]=proposal();
  assert.equal(await chain.until(id),created+120000);
  model.supporter_lock_hashes=[];
  entries[0]=proposal();
  assert.equal(await chain.until(id),0);
  model.supporter_lock_hashes=[admin];
  model.status="rejected:declined";
  entries[0]=proposal();
  assert.equal(await chain.until(id),0);
  model.status="granted";
  model.granted_at=1n;
  entries[0]=proposal();
  assert.equal(await chain.until(id),Infinity);
  entries.push(proposal());
  await assert.rejects(chain.until(id));
  entries.pop();
  client.getCellLiveNoCache=async()=>null;
  await assert.rejects(chain.until(id));
});

test("ephemeral EVM member and CKB admin sign offline, including replay, identity and moderation checks",async t=>{
  const network=t.mock.method(globalThis,"fetch",async()=>{throw Error("Offline test");});
  const client=testnetClient();
  // Ephemeral identities live only for this process. No transactions or RPCs.
  const evm=Wallet.createRandom();
  class LocalEvm extends ccc.SignerEvm {
    async getEvmAccount(){return evm.address;}
    async signMessageRaw(message){return evm.signMessage(message);}
  }
  const member=new LocalEvm(client);
  const moderator=new ccc.SignerCkbPrivateKey(client,randomBytes(32));
  const lock=(await member.getRecommendedAddressObj()).script;
  const adminLock=(await moderator.getRecommendedAddressObj()).script;
  const {chain,entries}=localChain(lock,adminLock);
  const {store,db}=fixture();
  const sign=async(wallet,a)=>{
    const actor=(await wallet.getRecommendedAddressObj()).script.hash();
    const op={...a,actor};
    return {op,sig:await wallet.signMessage(socialMessage(op))};
  };
  const submit=async({op,sig},expected=200)=>{
    const response=await serveSocial(post(op,{},sig),context,()=>store,()=>chain);
    const data=await response.json();
    assert.equal(response.status,expected,data.error);
    if(expected===200) assert(validSocialState(data,id));
    return data;
  };
  const like=await sign(member,vote());
  const liked=await submit(like);
  assert.deepEqual(liked.likes.map(l=>l.actor),[lock.hash()]);
  assert.deepEqual(await submit(like),liked);
  await submit({...like,op:{...like.op,actor:adminLock.hash()}},401);
  await submit({...like,op:{...like.op,liked:false}},401);
  const removed=await submit(await sign(member,vote(false)));
  assert.deepEqual(removed.likes,[]);
  assert.deepEqual(await submit(like),removed);
  const comment=await sign(member,action({text:"**Hello**\n这是离线测试 🏆"}));
  const published=await submit(comment);
  assert.deepEqual(published.comments.map(c=>c.text),[comment.op.text]);
  assert.deepEqual(await submit(comment),published);
  await submit({...comment,op:{...comment.op,text:"Changed"}},401);
  await submit(await sign(member,action({at:Date.now()-SOCIAL_TTL_MS-1})),401);
  const remove=moderate({kind:"delete",commentId:comment.op.nonce});
  await submit(await sign(member,remove),403);
  await submit(await sign(member,moderate({kind:"block",target:adminLock.hash(),blocked:true})),403);
  const block=await sign(moderator,moderate({kind:"block",target:lock.hash(),blocked:true}));
  assert.deepEqual((await submit(block)).blocked,[lock.hash()]);
  await submit(await sign(member,action()),403);
  await submit(await sign(member,vote()),403);
  const deleted=await submit(await sign(moderator,remove));
  assert.deepEqual(deleted.comments,[]);
  assert.deepEqual(await submit(comment),deleted);
  await submit(await sign(moderator,moderate({kind:"block",target:lock.hash(),blocked:false})));
  assert.equal((await submit(await sign(member,action()))).comments.length,1);
  entries[1]=null;
  await submit(await sign(member,vote()),403);
  const raw=JSON.stringify([...db]);
  assert(!raw.includes(comment.sig.signature) && !raw.includes(comment.op.text));
  assert.equal(network.mock.calls.length,0);
});

test("BTC, DOGE and Nostr bind their disposable CCC signing identities to the exact Testnet address", async t=>{
  const network=t.mock.method(globalThis,"fetch",async()=>{throw Error("Offline test");});
  const client=testnetClient();
  const key=randomBytes(32);
  const doge=new ccc.SignerDogePrivateKey(client,key);
  const pubkey=await doge.getDogePublicKey();
  const btc=new ccc.SignerBtcPublicKeyReadonly(client,ccc.btcP2pkhAddressFromPublicKey(pubkey,0x6f),pubkey);
  // As in the QA OmniLock tests, substitute only the browser extension method.
  const {signMessageSecp256k1}=await import("@ckb-ccc/core");
  btc.signMessageRaw=async message=>{
    const sig=ccc.bytesFrom(signMessageSecp256k1(ccc.messageHashBtcEcdsa(message),key));
    return ccc.bytesTo(ccc.bytesConcat([31+sig[64]],sig.slice(0,64)),"base64");
  };
  const nostr=new ccc.SignerNostrPrivateKey(client,randomBytes(32));
  for (const signer of [btc,doge,nostr]) {
    const {script}=await signer.getRecommendedAddressObj();
    const op={...vote(),actor:script.hash()};
    const signature=await signer.signMessage(socialMessage(op));
    assert((await verifiedWallet(client,op,signature))?.eq(script),signer.signType);
    assert.equal(await verifiedWallet(client,{...op,liked:false},signature),null);
  }
  assert.equal(network.mock.calls.length,0);
});
