import {test} from "node:test";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {setupProposal} from "./proposal-plugin.mjs";

test("QA creation discloses publication before signing and only reads remote descriptions for display", () => {
  let load;
  setupProposal({onLoad({filter}, transform) {
    load = file => {
      const path = fileURLToPath(new URL("../../../" + file, import.meta.url));
      assert.match(path, filter);
      return transform({path}).contents;
    };
  }});
  const form = load("components/revamp/community-tip-form.tsx");
  assert.match(form, /public on this QA site before the transaction, even if you cancel it/);
  assert.match(form, /Sign and publish description/);
  assert.match(form, /Sign and publish revision/);
  assert.match(form, /readProposalDescription\(reference, \{actor, draft\}\)/);
  assert.doesNotMatch(form, /readHostedDescription/);
  const authorization = load("lib/revamp/qa-proposal-description.ts");
  assert.doesNotMatch(authorization, /window\.confirm|localhost:90/);
  assert.match(authorization, /Publish the full description and empty comments list on this QA site/);
  assert.match(authorization, /sharePair\(description.id, raw\)/);
  assert.match(load("lib/revamp/use-tipping-description.ts"), /return readHostedDescription\(text\)/);
});
