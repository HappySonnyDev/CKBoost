import {readFileSync} from "node:fs";

const notice = "The proposal description, empty comments list, wallet lock hash and draft hash will be public on this QA site before the transaction, even if you cancel it. Use only public test data.";
const remote = `
async function sharePair(id: string, raw?: string) {
  qaOrigin();
  const response = await fetch("/.netlify/functions/qa-proposal?id=" + id, {
    method: raw ? "POST" : "GET", headers: raw ? {"Content-Type":"application/json"} : {},
    body: raw, redirect:"error", cache:"no-store", credentials:"omit", mode:"same-origin",
    signal: AbortSignal.timeout(12000),
  });
  check(response.ok, "Could not access the public QA proposal description.");
  return response.text();
}

// Display only. Never hydrate local signing or draft recovery from a network response.
export async function readHostedDescription(reference: string) {
  const origin = qaOrigin(), id = localProposalEventId(reference);
  check(id, invalidDescription);
  if (window.localStorage.getItem(storagePrefix + reference) !== null) return readProposalDescription(reference);
  const raw = await sharePair(id);
  check(qaOrigin() === origin, invalidDescription);
  return verifyPair(raw, id, origin);
}
`;

export function setupProposal(build) {
  build.onLoad({filter:/\/revamp\/(qa-proposal-description|use-tipping-description|community-tip-form)\.tsx?$/}, ({path}) => {
    let source = readFileSync(path, "utf8");
    function change(before, after) {
      if (source.split(before).length !== 2) throw Error("Review QA proposal adapter for " + path);
      source = source.replace(before, () => after);
    }
    if (path.endsWith("community-tip-form.tsx")) {
      change("Comments and the signed description stay in this browser. Submitting the proposal later makes the summary and event ID public on CKB Testnet.", notice);
      change("Sign comments request", "Sign and publish description");
      change("Sign new version", "Sign and publish revision");
      change("The signed description stays in this browser.", "The signed description is public on the QA site.");
      change("a separate local comments list", "a separate public QA comments list");
      change("to initialize comments for this proposal on this device", "to initialize public QA comments for this proposal");
      return {contents: source, loader: "tsx"};
    }
    if (path.endsWith("use-tipping-description.ts")) {
      change("const {readProposalDescription}", "const {readHostedDescription}");
      change("return readProposalDescription(text);", "return readHostedDescription(text);");
      return {contents: source, loader: "ts"};
    }
    change('"http://localhost:9004", "http://127.0.0.1:9004",\n  "http://localhost:9014", "http://127.0.0.1:9014",',
      '"https://ckboost-revamp-qa.netlify.app",');
    // The form shows the publication notice next to the explicit signing
    // action. Repeat its scope inside the wallet without another native modal.
    change("Authorize one local comments list for this proposal only.",
      "Publish the full description and empty comments list on this QA site before the proposal transaction.");
    change("const raw = window.localStorage.getItem(storagePrefix + reference);", `
      return verifyPair(window.localStorage.getItem(storagePrefix + reference), eventId, origin, expected);
    }
    function verifyPair(raw: string | null, eventId: string, origin: string,
      expected?: {actor: ccc.Hex; draft: CommunityTipDraft}) {`);
    change("return {reference, text};", `
      secret.fill(0);
      check(storage.getItem(key) === raw, invalidDescription);
      const ack = JSON.parse(await sharePair(description.id, raw));
      await checkWallet(authorization, session, guard);
      qaOrigin();
      check(ack.id === description.id && storage.getItem(key) === raw, invalidDescription);
      return {reference, text};`);
    return {contents: source + remote, loader: "ts"};
  });
}
