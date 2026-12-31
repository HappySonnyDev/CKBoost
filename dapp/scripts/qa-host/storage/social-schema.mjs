// Shared by the isolated browser and the QA function. No wallet or storage dependencies.
export const SOCIAL_SITE = "https://ckboost-revamp-qa.netlify.app";
export const SOCIAL_PROTOCOL = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export const SOCIAL_ENDPOINT = "/.netlify/functions/qa-tipping-social";
export const SOCIAL_TTL_MS = 300_000;

export const isSocialHash = value => typeof value === "string" && /^0x[0-9a-f]{64}$/.test(value);
export const isNonce = value => typeof value === "string" && /^[0-9a-f]{32}$/.test(value);
const timestamp = n => Number.isSafeInteger(n) && n > 0 && n <= 8_640_000_000_000_000;
export const fields = (obj, keys) => obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
const unique = (array, predicate, key = x => x) =>
  Array.isArray(array) && array.every(predicate) && new Set(array.map(key)).size === array.length;

// Render as text with opt-in formatting. Never accept HTML, arbitrary images,
// data URLs, embedded credentials, URL escapes via backslashes or reference links.
export function validSocialText(text) {
  if (typeof text !== "string" || !text.trim() || text.length > 2000 ||
      /[<>\x00-\x08\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(text) ||
      /\b(?:data|javascript|vbscript|file)\s*:|^\s*\[[^\]\n]+\]:/im.test(text) ||
      /[\ud800-\udfff]/u.test(text)) return false;
  const rest = text.replace(/(!?)\[([^\[\]\n]*)\]\(([^()\s\\]+)\)/g, (_, image, label, href) => {
    if (image) return /^\/revamp\/qa\/avatar\/[0-9a-f]{64}$/.test(href) ? "" : "![";
    if (/^https:\/\/[^/]/i.test(href)) {
      try {
        const url = new URL(href);
        if (!url.username && !url.password && url.protocol === "https:") return "";
      } catch { /* Invalid URL */ }
    }
    return "](";
  });
  return !/!\[|\]\s*\(|\]\s*\[/.test(rest);
}

export function validSocialAction(action) {
  if (!isSocialHash(action?.id) || !isSocialHash(action.actor) || !isNonce(action.nonce) || !timestamp(action.at)) return false;
  const base = ["id","actor","nonce","at","kind"];
  switch (action.kind) {
    case "like": return fields(action,[...base,"liked"]) && typeof action.liked === "boolean";
    case "comment": return fields(action,[...base,"text"]) && validSocialText(action.text);
    case "delete": return fields(action,[...base,"commentId"]) && isNonce(action.commentId);
    case "block": return fields(action,[...base,"target","blocked"]) && isSocialHash(action.target) &&
      action.target !== action.actor && typeof action.blocked === "boolean";
    default: return false;
  }
}

// Explicit field order and JSON quoting prevent a comment from injecting a
// second action or changing the wallet-visible meaning of the signature.
export function socialMessage(action) {
  if (!validSocialAction(action)) throw Error("Invalid QA interaction.");
  const operation = action.kind === "like" ? (action.liked ? "Like proposal" : "Remove my like") :
    action.kind === "comment" ? "Post public comment " + JSON.stringify(action.text) :
    action.kind === "delete" ? "Delete comment " + action.commentId :
    (action.blocked ? "Block " : "Unblock ") + action.target;
  return [
    "CKBoost QA · Tipping · CKB Testnet",
    "Authorize one public interaction. No transaction or transfer.",
    "Origin: " + SOCIAL_SITE, "Protocol: " + SOCIAL_PROTOCOL, "Proposal: " + action.id,
    "Wallet: " + action.actor, "Action: " + operation, "Time (ms): " + action.at,
    "Nonce: " + action.nonce,
  ].join("\n");
}

export function validSocialState(value,expectedId) {
  return Boolean(fields(value,["id","revision","likes","comments","blocked"]) && isSocialHash(expectedId) &&
    value.id === expectedId && Number.isSafeInteger(value.revision) && value.revision >= 0 &&
    unique(value.likes,like=>fields(like,["actor","at"]) && isSocialHash(like.actor) && timestamp(like.at),like=>like.actor) &&
    unique(value.comments,c=>fields(c,["id","actor","at","text"]) && isNonce(c.id) && isSocialHash(c.actor) &&
      timestamp(c.at) && validSocialText(c.text),c=>c.id) && unique(value.blocked,isSocialHash));
}
