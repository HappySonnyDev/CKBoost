import {communityContributionTags, communityContributionTypes, validateCommunityFields} from "../community-tip-fields";

const draft = {recipient: "0x" + "Ab".repeat(32), recipientMode: "lockHash" as const};

test("legacy fields and each new category are accepted", () => {
  expect(validateCommunityFields({recipient: "ckt1…"})).toEqual({});
  expect(communityContributionTypes).toEqual(["Analysis", "Tutorial", "Proposal", "Comment"]);
  for (const contributionType of communityContributionTypes) {
    expect(validateCommunityFields({...draft, contributionType, fullDescription: "a".repeat(4000)})).toEqual({});
  }
});

test("the category comes first and additional tags keep their first spelling in input order", () => {
  const fields = {...draft, contributionType: "Analysis", additionalTags: [" CKB ", "技术", "ckb", "analysis", "ＣＫＢ", "Tools"]};
  expect(communityContributionTags(fields)).toEqual(["Analysis", "CKB", "技术", "Tools"]);
  expect(validateCommunityFields(fields)).toEqual({});
  const additionalTags = Array.from({length: 10}, (_, i) => String(i).repeat(32));
  expect(validateCommunityFields({...fields, additionalTags})).toEqual({});
  expect(validateCommunityFields({...fields, additionalTags: [...additionalTags, "extra"]}).additionalTags).toBeTruthy();
});

test.each(["", "  ", "x".repeat(33), "new\nline", "a\u200Bb", "ckboost:expiration-seconds:60",
  " CKBOOST:other ", "ｃｋｂｏｏｓｔ：reserved"])("rejects malformed or reserved tag %j", tag => {
  expect(validateCommunityFields({...draft, additionalTags: [tag]}).additionalTags).toBeTruthy();
});

test.each(["", "0xAA", "0x" + "0".repeat(64), "a".repeat(64), "0x" + "g".repeat(64),
  draft.recipient + "0"])("rejects an incomplete, zero or malformed lock hash %j", recipient => {
  expect(validateCommunityFields({...draft, recipient}).recipient).toMatch(/nonzero/);
});

test.each(["", "   ", "<p>&nbsp;<br></p>", "<p><strong> </strong></p>", "a".repeat(4001)])("invalid full description and type are reported separately %#", fullDescription => {
  expect(validateCommunityFields({...draft, fullDescription, contributionType: "Other"})).toMatchObject({
    fullDescription: expect.any(String), contributionType: expect.any(String),
  });
});
