import { verifyEvent } from "nostr-tools/pure";

export const SITE = "https://ckboost-revamp-qa.netlify.app";
export const ENDPOINT = "/.netlify/functions/qa-content";
export const MAX_BYTES = 3 * 1024 * 1024;
export const KIND = 30078;
const protocol = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
export {protocol as QA_PROTOCOL, checkContent, fields};
const hash = /^0x[0-9a-f]{64}$/;
const draft = /^draft-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const id = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();
const uint = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;
const text = s => typeof s === "string" && !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(s);
const fields = (o, keys, optional = []) => o && typeof o === "object" && !Array.isArray(o) &&
  keys.every(k => Object.hasOwn(o, k)) && Object.keys(o).every(k => keys.includes(k) || optional.includes(k));

// Identity here is a Nostr content ID. Contributor identity and permissions
// must always come from the Testnet cell referencing it, never from tags.
export function tagsFor(campaign, type, time, quest) {
  const tags = [
    ["d", `ckboost-qa-${campaign}-${type}-${time}`], ["campaign", campaign], ["type", type],
    ["client", "ckboost-dapp"], ["timestamp", String(time)], ["qa-protocol", protocol],
  ];
  if (type === "quest_content" || type === "submission") tags.push(["quest", String(quest)]);
  return tags;
}

function isQuest(value, quest) {
  if (!fields(value, ["format", "version", "quest_id", "metadata", "sub_tasks"]) ||
      value.format !== "ckboost-campaign-quest-content" || value.version !== 1 || value.quest_id !== quest) return false;
  const m = value.metadata, strings = ["title", "short_description", "long_description", "requirements"];
  return fields(m, [...strings, "difficulty", "time_estimate"]) && strings.every(k => text(m[k])) &&
    !!m.title.trim() && [1, 2, 3].includes(m.difficulty) && /^(0|[1-9]\d{0,9})$/.test(String(m.time_estimate)) &&
    ["string", "number"].includes(typeof m.time_estimate) && uint(Number(m.time_estimate)) &&
    Array.isArray(value.sub_tasks) && value.sub_tasks.length <= 255 &&
    value.sub_tasks.every(t => fields(t, ["id", "title", "type", "description", "proof_required"], ["required_response"]) &&
      Number.isInteger(t.id) && t.id > 0 && t.id <= 255 && [t.title, t.type, t.description, t.proof_required].every(text) &&
      (t.required_response === undefined || typeof t.required_response === "boolean")) &&
    new Set(value.sub_tasks.map(t => t.id)).size === value.sub_tasks.length;
}

// TinyMCE can embed a pasted raster in the answer. Keep the 192 KiB
// event ceiling and reject file envelopes and all other data attachments.
function validAnswerImages(response) {
  if (/ckboost-file/i.test(response)) return false;
  const rest = response.replace(/<img\s[^<>]*?>/gi, tag => {
    const src = /\ssrc=(["'])(data:image\/[^"']+)\1/i.exec(tag);
    if (!src || !isCover(src[2])) return tag;
    return tag.replace(src[0], "");
  });
  return !/data:[^,\s]*;base64,/i.test(rest);
}

function isSubmission(value) {
  return fields(value, ["format", "version", "timestamp", "subtasks"]) && value.format === "json" &&
    value.version === "1.0" && Number.isSafeInteger(value.timestamp) && value.timestamp > 0 &&
    Array.isArray(value.subtasks) && value.subtasks.length > 0 && value.subtasks.length <= 255 &&
    value.subtasks.every(t => fields(t, ["title", "response"], ["description", "type", "proof_required"]) &&
      Object.values(t).every(text) && validAnswerImages(t.response)) &&
    value.subtasks.some(t => !!t.response.trim());
}

function isCover(content) {
  const parts = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(content);
  if (!parts || parts[2].length % 4) return false;
  const bytes = atob(parts[2]);
  if (bytes.length > 2 * 1024 * 1024 || bytes.length < 16) return false;
  switch (parts[1]) {
    case "png": return bytes.startsWith("\x89PNG\r\n\x1a\n") && bytes.slice(12, 16) === "IHDR";
    case "jpeg": return bytes.startsWith("\xff\xd8\xff") && bytes.endsWith("\xff\xd9");
    case "gif": return /^GIF8[79]a/.test(bytes) && bytes.endsWith(";");
    case "webp": return bytes.startsWith("RIFF") && bytes.slice(8, 15) === "WEBPVP8";
  }
}

function checkContent(type, content, quest) {
  if (!text(content) || !content.trim()) return false;
  if (type === "cover_image") return isCover(content);
  if (encoder.encode(content).length > 192 * 1024 ||
      /<(?:script|iframe|object|embed|svg|style)\b|\son[a-z]+\s*=|javascript:|-----BEGIN [^\n]*PRIVATE KEY-----|\bnsec1[a-z0-9]{58}\b/i.test(content)) return false;
  if (type === "long_description") return true;
  if (type === "quest_content") return isQuest(JSON.parse(content), quest);
  return type === "submission" && isSubmission(JSON.parse(content));
}

export function validEvent(event, expectedId) {
  try {
    if (!fields(event, ["id", "pubkey", "sig", "kind", "created_at", "content", "tags"]) ||
        typeof expectedId !== "string" || !id.test(expectedId) || expectedId !== event.id ||
        typeof event.pubkey !== "string" || !id.test(event.pubkey) ||
        typeof event.sig !== "string" || !/^[a-f0-9]{128}$/.test(event.sig) ||
        event.kind !== KIND || !Number.isSafeInteger(event.created_at) || !Array.isArray(event.tags)) return false;
    const {tags, created_at, content, kind, pubkey, sig} = event;
    const campaign = tags[1]?.[1], type = tags[2]?.[1], time = Number(tags[4]?.[1]), quest = Number(tags[6]?.[1]);
    if (typeof campaign !== "string" || !(hash.test(campaign) || (type !== "submission" && draft.test(campaign))) ||
        typeof type !== "string" || !Number.isSafeInteger(time) || time <= 0 || Math.floor(time / 1000) !== created_at ||
        ((type === "quest_content" || type === "submission") && !uint(quest)) ||
        JSON.stringify(tags) !== JSON.stringify(tagsFor(campaign, type, time, quest)) ||
        !checkContent(type, content, quest)) return false;
    // Never inherit a cached validation symbol from the caller.
    return verifyEvent({id: expectedId, pubkey, sig, kind, created_at, tags, content});
  } catch {
    return false;
  }
}
