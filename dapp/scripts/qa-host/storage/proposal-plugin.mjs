import {readFileSync} from "node:fs";

const notice = "The proposal description, empty comments list, wallet lock hash and draft hash will be public on this QA site before the transaction, even if you cancel it. Use only public test data.";
const remote = `
async function sharePair(id: string, raw?: string) {
  qaOrigin();
  return fetch("/.netlify/functions/qa-proposal?id=" + id, {
    method: raw ? "POST" : "GET", headers: raw ? {"Content-Type":"application/json"} : {},
    body: raw, redirect:"error", cache:"no-store", credentials:"omit", mode:"same-origin",
    signal: AbortSignal.timeout(12000),
  });
}

// Display only. Never hydrate local signing or draft recovery from a network response.
export async function readHostedDescription(reference: string) {
  const origin = qaOrigin(), id = localProposalEventId(reference);
  check(id, invalidDescription);
  if (window.localStorage.getItem(storagePrefix + reference) !== null) return readProposalDescription(reference);
  const response = await sharePair(id);
  check(response.ok, "Could not access the public QA proposal description.");
  const raw = await response.text();
  check(qaOrigin() === origin, invalidDescription);
  return verifyPair(raw, id, origin).description.content;
}
`;

export function setupProposal(build) {
  build.onLoad({filter:/\/revamp\/(qa-proposal-description|use-tipping-description|community-tip-form|proposal-progress)\.tsx?$/}, ({path}) => {
    let source = readFileSync(path, "utf8");
    function change(before, after) {
      if (source.split(before).length !== 2) throw Error("Review QA proposal adapter for " + path);
      source = source.replace(before, () => after);
    }
    if (path.endsWith("proposal-progress.tsx")) {
      change("Initialize proposal comments", "Authorize the QA description and comments");
      change("Sign the comments request in your wallet", "Sign a message in your wallet. No network fee.");
      change("Store and verify the description", "Publish and verify the QA description");
      change("Storing and checking the description…", "Publishing and checking the QA description…");
      return {contents: source, loader: "tsx"};
    }
    if (path.endsWith("community-tip-form.tsx")) {
      change("Comments and the signed description stay in this browser. Submitting the proposal later makes the summary and event ID public on CKB Testnet.", notice);
      change("Sign comments request", "Sign and publish description");
      change("Sign new version", "Sign and publish revision");
      change("Verified local Nostr event", "Verified public QA event ID");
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
    change("const publication: PublicationTransport | null = null;", "const publication: PublicationTransport = sharePair;");
    return {contents: source + remote, loader: "ts"};
  });
}
