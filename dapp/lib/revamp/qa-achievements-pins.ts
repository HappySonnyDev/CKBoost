// Isolated testnet identifiers shared by server route guards and wallet checks.
export const QA_ACHIEVEMENTS_PROFILE = "0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06";
export const QA_ACHIEVEMENTS_PROTOCOL = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export const QA_ACHIEVEMENTS_OWNER = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
export const QA_FIRST_WIN_REGISTRY = "0x93659d32bbee9960bf3449f66c6eb23f8a050262355efbc6733d27242e5d3a1e";
// This QA publication has one verified winner. Never accept a URL override for it.
export const QA_FIRST_WIN_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgj0hec53w6jkq0z95xxwny7lez0wjr63p8qq38dxn0";
export const QA_FIRST_WIN_LOCK = "0xa8f9f2571e2e5880225907b2ea1b03a2a74d062f10c3922f768d6a2c92ee6f38";
// Separate QA completion award. Match both the reviewed recipient and its chain evidence.
export const QA_D05_WIN_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjx4q36p9k3djw764hqtqw9wh65f96rywsqqvccj38";
export const QA_D05_WIN_LOCK = "0x3cbd9e0faea4ee297be2cf5290196ca2526fd9eeea812cd495246d757bb3cb5e";
export const QA_D08_WIN_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgj8xxeuztmzge3c6vkjepr90qyu8mueccdqq4daesl";
export const QA_D08_WIN_LOCK = "0xf74ff55f7a1ad6e323d59cfd74cd984440b710a4b15820324e39c38671d398e9";
export const QA_WIN_TARGETS = Object.freeze({
  win: Object.freeze({ address: QA_FIRST_WIN_ADDRESS, lockHash: QA_FIRST_WIN_LOCK }),
  d05: Object.freeze({ address: QA_D05_WIN_ADDRESS, lockHash: QA_D05_WIN_LOCK }),
  d08: Object.freeze({ address: QA_D08_WIN_ADDRESS, lockHash: QA_D08_WIN_LOCK }),
});
export function isQaFirstWinTarget(address:string, lockHash:string) {
  return Object.values(QA_WIN_TARGETS).some(target => target.address === address && target.lockHash === lockHash);
}
export const QA_TELEGRAM_BADGE_ADDRESS = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjrmks598gejx4lq0z4q4tcn50wz78wt2yqqsjgp89";
