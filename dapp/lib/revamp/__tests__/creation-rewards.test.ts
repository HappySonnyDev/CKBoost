import {CREATION_CKB,CREATION_TOKEN_MAX,creationQuestRewardAssets,formatCreationReward,summarizeCreationRewards} from "../creation-rewards";
import {newCreationModel,validateCreation} from "../creation-model";
import {applyCreationTemplate} from "../creation-model";
import {creationStorageKey,readCreationStore,saveCreationDraft,saveCreationTemplate} from "../creation-store";
const token={id:"qaudt",symbol:"QAUDT",decimals:0,max:CREATION_TOKEN_MAX},assets=[CREATION_CKB,token];
const quests=[{id:1,rewards:[{id:1,asset:"ckb",amount:"100.00000001",count:"20"},{id:2,asset:"qaudt",amount:"3",count:"7"}]},{id:2,rewards:[{id:1,asset:"qaudt",amount:"9007199254740993",count:"2"}]}];
test("multiple quests and assets retain exact amounts beyond Number precision",()=>{const s=summarizeCreationRewards(quests,assets);expect(s.valid).toBe(true);expect(s.totals.get("ckb")).toBe(200000000020n);expect(s.totals.get("qaudt")).toBe(18014398509482007n);expect(formatCreationReward(s.totals.get("ckb")!,8)).toBe("2,000.0000002");});
test.each(["-1","1e3","1,000"," 100","100.","100.000000001","NaN"])("rejects incomplete or imprecise native amount %s",amount=>expect(summarizeCreationRewards([{id:1,rewards:[{id:1,asset:"ckb",amount,count:"1"}]}],assets).valid).toBe(false));
test("rejects duplicate/unavailable assets, token fractions, invalid counts, total overflow and unspendable native payouts",()=>{for(const rows of [
  [{id:1,asset:"ckb",amount:"100",count:"1"},{id:2,asset:"ckb",amount:"100",count:"1"}],
  [{id:1,asset:"mainnet",amount:"100",count:"1"}],
  [{id:1,asset:"qaudt",amount:"0.1",count:"1"}],
  [{id:1,asset:"qaudt",amount:"1",count:"4294967296"}],
  [{id:1,asset:"qaudt",amount:CREATION_TOKEN_MAX.toString(),count:"2"}],
  [{id:1,asset:"ckb",amount:"62.99999999",count:"1"}],
])expect(summarizeCreationRewards([{id:1,rewards:rows}],assets).valid).toBe(false);});
test("zero upfront submissions preserve the fixed reward without promising funded balance",()=>{const s=summarizeCreationRewards([{id:1,rewards:[{id:1,asset:"qaudt",amount:"3",count:"0"}]}],assets);expect(s.valid).toBe(true);expect(s.totals.get("qaudt")).toBe(0n);const script={codeHash:`0x${"12".repeat(32)}` as const,hashType:"type" as const,args:"0x" as const};expect(creationQuestRewardAssets(1,s,new Map([["qaudt",script]]))).toEqual([{points_amount:0n,ckb_amount:0n,nft_assets:[],udt_assets:[{udt_script:script,amount:3n}]}]);});
test.each(["63","72.99999999"])("flags %s tCKB upfront on the count field before review",amount=>{
  const model=newCreationModel(),quest=model.quests[0];
  quest.rewards=[{id:7,asset:"ckb",amount,count:"1"}];
  const errors=validateCreation(model,assets);
  expect(errors[`quest.${quest.id}.reward.7.count`]).toMatch(/73 tCKB/);
  expect(errors[`quest.${quest.id}.reward.7.amount`]).toBeUndefined();
});
test("rechecks the combined native minimum after removal without counting QAUDT or zero-funded rows",()=>{
  const native={id:1,asset:"ckb",amount:"63",count:"1"};
  const mixed={id:1,rewards:[{...native,count:"0"},{id:2,asset:"qaudt",amount:"100",count:"1"}]};
  const funded={id:2,rewards:[native]};
  const combined=summarizeCreationRewards([mixed,funded,{id:3,rewards:[native]}],assets);
  expect(combined.valid).toBe(true);
  expect(combined.totals.get("ckb")).toBe(12600000000n);
  const remaining=summarizeCreationRewards([mixed,funded],assets);
  expect(remaining.errors).toEqual({"quest.2.reward.1.count":expect.stringMatching(/73 tCKB/)});
  expect(summarizeCreationRewards([mixed,{id:2,rewards:[{...native,count:"2"}]}],assets).valid).toBe(true);
  const deferred=summarizeCreationRewards([mixed],assets);
  expect(deferred.valid).toBe(true);
  expect(deferred.totals.get("ckb")).toBe(0n);
  expect(deferred.totals.get("qaudt")).toBe(100n);
});
test("reward drafts and templates retain only settings, remain scoped, and do not retain original funds or reviewers",()=>{
  const model=newCreationModel();model.title="Funded template";model.staff=[`0x${"33".repeat(32)}`];model.quests[0].rewards=quests[0].rewards;
  const key=creationStorageKey({network:"testnet",protocol:`0x${"11".repeat(32)}`,wallet:`0x${"22".repeat(32)}`});
  Object.defineProperty(crypto,"randomUUID",{configurable:true,value:()=>"reward-template"});localStorage.clear();saveCreationDraft(key,"draft",model,true);expect(readCreationStore(key).drafts[0].saved?.quests[0].rewards).toEqual(quests[0].rewards);
  const saved=saveCreationTemplate(key,"Template",model);expect(saved.model.staff).toEqual([]);expect(saved.model.original).toBeUndefined();expect(saved.model.quests[0].rewards).toEqual(quests[0].rewards);
  const applied=applyCreationTemplate(newCreationModel(),saved.model);expect(applied.quests[0].rewards).toEqual(quests[0].rewards);expect(readCreationStore(key+"other").templates).toEqual([]);
  expect(Object.keys(validateCreation(model)).some(k=>k.endsWith(".asset"))).toBe(true);expect(Object.keys(validateCreation(model,assets)).some(k=>k.endsWith(".asset"))).toBe(false);
});
