import {strict as assert} from "node:assert";
import test from "node:test";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {branch,checkNetlify,checkRevision,isFork,site,url,repo} from "./release-scope.mjs";

const sha = "a".repeat(40);
const context = {NETLIFY:"true",CONTEXT:"production",SITE_ID:site,URL:url,HEAD:branch,
  BRANCH:branch,PULL_REQUEST:"false",REPOSITORY_URL:repo,COMMIT_REF:sha};

test("the dedicated project accepts only a direct release from the fork",()=>{
  checkNetlify(context,sha);
  assert(isFork("git@github.com:HappySonnyDev/CKBoost.git"));
  for (const change of [
    {SITE_ID:"another-site"},{URL:"https://other.invalid"},{NETLIFY:"false"},
    {REPOSITORY_URL:"https://github.com/Alive24/CKBoost"},{COMMIT_REF:"b".repeat(40)},
    {BRANCH:"main"},{BRANCH:branch+"-other"},{HEAD:"other"},{PULL_REQUEST:"true"},
    {CONTEXT:"deploy-preview"},{CONTEXT:"branch-deploy"},{REVIEW_ID:"1"},
    {NETLIFY_PREVIEW_SERVER:"true"},{INCOMING_HOOK_URL:"hook"}
  ]) assert.throws(()=>checkNetlify({...context,...change},sha),/Refusing/);
});

test("skip unrelated Git builds before installing dependencies",()=>{
  const command = readFileSync(new URL("./netlify.toml",import.meta.url),"utf8").match(/^  ignore = '(.+)'$/m)[1];
  const ignore = env => spawnSync("bash",["-c",command],{env:{...context,...env}}).status;
  assert.equal(ignore({}),1);
  for (const change of [{BRANCH:"main"},{BRANCH:branch+"2"},{CONTEXT:"deploy-preview"},{CONTEXT:"branch-deploy"}]) {
    assert.equal(ignore(change),0);
  }
});

test("reject outdated or ambiguous branch tips",()=>{
  const remote = sha + "\trefs/heads/" + branch;
  checkRevision(sha,remote+"\n");
  assert.throws(()=>checkRevision(sha,remote.replace(sha,"b".repeat(40))),/branch changed from a{12} to b{12}/);
  for (const value of ["",remote+"2",remote+"\n"+remote,remote.replace(sha,"invalid"),remote+"\tother"]) {
    assert.throws(()=>checkRevision(sha,value),/Cannot verify/);
  }
});
