import {formatRewardPreviewAmount, parseRewardPreviewAmount, readRewardCreationDraft, rewardCreationExample, summarizeRewardCreation} from "../reward-creation";

describe("Reward creation UI amounts", () => {
  it("keeps large and fractional amounts exact without Number conversion", () => {
    expect(parseRewardPreviewAmount("9007199254740993.00000001","rusd")).toBe(900719925474099300000001n);
    expect(formatRewardPreviewAmount(900719925474099300000001n)).toBe("9,007,199,254,740,993.00000001");
    expect(parseRewardPreviewAmount("0.00000001","ckb")).toBe(1n);
  });
  it.each(["", "-1", "1e3", "Infinity", "1,000", "0", "0.000000001"])("rejects invalid or inexact amount %s", value => {
    expect(() => parseRewardPreviewAmount(value,"ckb")).toThrow();
  });
  it("separates assets and excludes Points from upfront funding", () => {
    const draft = rewardCreationExample();
    draft.quests[0].rewards.push({id:2,asset:"rusd",amount:"5",count:"20"});
    draft.quests.push({...draft.quests[0],id:2,points:"50",rewards:[{id:1,asset:"rusd",amount:"10",count:"10"}]});
    const result = summarizeRewardCreation(draft);
    expect(result.valid).toBe(true);expect(result.points).toBe(150n);
    expect([...result.totals]).toEqual([["ckb",200000000000n],["rusd",20000000000n]]);
    expect(result.perApproval.get("rusd")).toBe(1500000000n);
  });
  it("allows zero upfront funding without removing the configured reward", () => {
    const draft = rewardCreationExample();draft.quests[0].rewards[0].count="0";
    const result = summarizeRewardCreation(draft);
    expect(result.valid).toBe(true);expect(result.totals.get("ckb")).toBe(0n);expect(result.perApproval.get("ckb")).toBe(10000000000n);
  });
  it("rejects duplicate assets, fractional counts, and native aggregate overflow", () => {
    const draft = rewardCreationExample();draft.quests[0].rewards.push({...draft.quests[0].rewards[0],id:2});
    expect(summarizeRewardCreation(draft).errors["quest.1.reward.2.asset"]).toBeTruthy();
    draft.quests[0].rewards=[{id:1,asset:"ckb",amount:"184467440737.09551615",count:"2"}];
    expect(summarizeRewardCreation(draft).valid).toBe(false);
    draft.quests[0].rewards[0].count="1.5";
    expect(summarizeRewardCreation(draft).errors["quest.1.reward.1.count"]).toBeTruthy();
  });
  it("restores only a valid local draft envelope", () => {
    const draft = rewardCreationExample(), savedAt = "2026-12-05T01:00:00.000Z";
    expect(readRewardCreationDraft(JSON.stringify({draft,savedAt}))).toEqual({draft,savedAt});
    expect(readRewardCreationDraft('{"transaction":"0x123"}')).toBeNull();
    draft.quests.push(draft.quests[0]);
    expect(readRewardCreationDraft(JSON.stringify({draft,savedAt}))).toBeNull();
    expect(readRewardCreationDraft("bad json")).toBeNull();
  });
});
