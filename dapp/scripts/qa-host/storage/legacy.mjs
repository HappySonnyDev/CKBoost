import {verifyEvent} from "nostr-tools/pure";
import {KIND, QA_PROTOCOL, checkContent, fields} from "./event.mjs";

// Read-only references from independent Testnet protocol tx
// 0xabdc4de0b6a6da8a6dbc89abbe1a1e41a2685050dda36c7f6ed1f3611bafa542 (2026-12-29).
// Early events lack a protocol tag. Pin their exact IDs and signed draft IDs
// to this protocol, even if a future QA deployment changes its protocol.
const snapshotProtocol = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
const references = new Map();
for (const {campaign, draft, description, quest, answer, tagged} of [
  {
    campaign: "0x13ae74f60d1590eec6c026d8ac10fd249a91e15031ff7db74dacd3143c601fea",
    draft: "draft-6ca2a0e7-069d-4790-9bfd-b8ee1d526015",
    description: "48c1996834fb1883ba3129e117a544abdb59b55f134b5348a5929822aa829bd8",
    quest: "3545f760b01205497cda8b6ee7788ce5cf78efb5da56e82ccf8962de7c170e77",
  },
  {
    campaign: "0x8a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad32",
    description: "e39133a907f6b527368654343b2f9118a2e3f2990ba4907fefdca9b354d60979",
    quest: "aa3d9ea73afad49c5fc91e227ef706317098250461fc3d188e2334208052070f",
    answer: "5b5ba51e56dc44be84c2bcfe27cdd74387912b4f11fbc3ef92cb879c2ce8c104",
  },
  {
    campaign: "0x4fc1297563a3df21a7c485172305a12ea00ab6f42e83019b050f9a0b3d578be1",
    draft: "draft-7540b9ee-2256-41d5-8c72-2ccd89b6a4dd",
    description: "1a2233f52659cd059548a537d46541b27bc5ce6c9269e8cb964c05541c1c8702",
    quest: "e65b56d111ede2dadc2ebcf13adf6def1dbe3e8177ff716a1add41aa7833606a",
  },
  {
    campaign: "0xff295d5a660349f418520e155912226932d7d7da7e7b8950e49815557e2c4dd4",
    draft: "draft-37582d62-09dd-4266-9725-8da8306b2fa3",
    description: "ea891aea3407895e84f18a796cdcfb724d082a858653ee2f9fa825839a9efb51",
    quest: "d9142447333c6a6e5beb892a377da06b388f9f287b1daae73720744b34719638",
    answer: "dfeb0d9be0fb8183d4e823948551473e906124c532d3e2555a17725d62e2344d",
  },
  {
    campaign: "0x5d1df7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b",
    draft: "draft-53275a76-0a7a-4bb0-b8ed-bd2d808dfa8d",
    quest: "d3584a34b51877b3307349db415108517ba0ead28fb5aad00dc74b0c163dd3c7",
    answer: "3d1477de6444f2d9f0af1fd4bd7104f34daee39b0ef89b029d7500431350cfad",
  },
  {
    campaign: "0x60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f37e81e6a0b22755",
    draft: "draft-3fbbd59a-ba43-443f-bdac-5d9027dbae94",
    description: "30a9f26479951a9129d5f009166bebcca875e50310f9aa7d9177fdcd5207bfdd",
    quest: "1acd956f3a5153e52fc5d24ee7fd7fe169fcb027a89c82bc028b5b1e3a9127a9",
  },
  {
    campaign: "0x6cd8be1821a7d2467aa40b682ca7893dd141eb3bac4d79040e70a0c1f74f770b",
    answer: "a0b3fe852ccfdc610160dc8ea6a3383eceda331c4561751c23f433320d9363b8",
    tagged: true,
  },
]) {
  // Every recovered quest or answer in this snapshot belongs to quest 1.
  if (description) references.set(description, Object.freeze({campaign, draft, type: "long_description"}));
  if (quest) references.set(quest, Object.freeze({campaign, draft, quest: 1, type: "quest_content"}));
  if (answer) references.set(answer, Object.freeze({campaign, tagged, quest: 1, type: "submission"}));
}

export const legacyIds = Object.freeze([...references.keys()]);

export function legacyReference(id) {
  return QA_PROTOCOL === snapshotProtocol ? references.get(id) ?? null : null;
}

function matchesTags({campaign, draft, type, quest, tagged}, tags, time) {
  const common = [["client", "ckboost-dapp"], ["timestamp", String(time)]];
  if (type === "submission") {
    // The address is authenticated by the pinned event ID. Never use it to
    // identify a contributor or grant access.
    const user = tags[3]?.[1];
    if (typeof user !== "string" || !/^ckt1[ac-hj-np-z02-9]{96}$/.test(user)) return false;
    return JSON.stringify(tags) === JSON.stringify([
      ["d", `ckboost-submission-${campaign}-${quest}`], ["campaign", campaign], ["quest", String(quest)],
      ["user", user], ...common, ...(tagged ? [["qa-protocol", QA_PROTOCOL]] : []),
    ]);
  }
  const source = draft ?? campaign;
  const metadata = type === "long_description"
    ? [["meta-format", "html"], ["meta-type", type]]
    : [["meta-format", "json"], ["meta-type", type], ["meta-content_format", "ckboost-campaign-quest-content"],
      ["meta-version", "1"], ["meta-quest_id", String(quest)]];
  return JSON.stringify(tags) === JSON.stringify([
    ["d", `ckboost-campaign-${source}-${type}-${time}`], ["campaign", source], ["type", type], ...common, ...metadata,
  ]);
}

// GET only. Keep the current upload and verification rules separate.
export function validLegacyEvent(event, id) {
  try {
    const ref = legacyReference(id);
    if (!ref || !fields(event, ["id", "pubkey", "sig", "kind", "created_at", "content", "tags"]) ||
        event.id !== id || event.kind !== KIND || !Array.isArray(event.tags) ||
        typeof event.pubkey !== "string" || !/^[a-f0-9]{64}$/.test(event.pubkey) ||
        typeof event.sig !== "string" || !/^[a-f0-9]{128}$/.test(event.sig)) return false;
    const {pubkey, sig, kind, created_at, tags, content} = event;
    const time = Number(tags[ref.type === "submission" ? 5 : 4]?.[1]);
    if (!Number.isSafeInteger(time) || time <= 0 || Math.floor(time / 1000) !== created_at ||
        !matchesTags(ref, tags, time) || !checkContent(ref.type, content, ref.quest) ||
        (ref.type === "submission" && JSON.parse(content).timestamp !== time)) return false;
    // Exclude the caller's cached verification symbol when verifying the ID and signature.
    return verifyEvent({id, pubkey, sig, kind, created_at, tags, content});
  } catch {
    return false;
  }
}
