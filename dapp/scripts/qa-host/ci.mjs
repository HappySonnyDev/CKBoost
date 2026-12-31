// Netlify runs this only with dapp/scripts/qa-host as the project's base.
import {execFileSync} from "node:child_process";
import {cpSync, readFileSync, readdirSync} from "node:fs";
import {dirname, join} from "node:path";
import {fileURLToPath} from "node:url";
import {branch, checkNetlify, checkRevision, repo} from "./release-scope.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "../../..");
const git = (...args) => execFileSync("git", args, {cwd: root, encoding:"utf8", timeout:30000}).trim();
const commit = git("rev-parse","HEAD");
checkNetlify(process.env,commit);
// The QA site's plan also makes runtime secrets available to its builds.
// Never pass relay credentials to installers, tests or the browser bundler.
delete process.env.QA_RELAY_TOKEN_A;
delete process.env.QA_RELAY_TOKEN_B;
const assertCurrent = () => checkRevision(commit,git("ls-remote","--exit-code",repo,"refs/heads/" + branch));
assertCurrent();
console.log("Building independent Testnet QA",branch,commit);

const run = (bin,args) => execFileSync(bin,args,{cwd:here,stdio:"inherit"});
const tools = join(here,"ci-tools");
run("npm",["ci","--prefix",tools,"--ignore-scripts","--no-audit","--no-fund"]);
run("npm",["ci","--prefix",join(here,"../qa-profile-signer"),"--ignore-scripts","--no-audit","--no-fund"]);
for (const project of ["packages/ssri-ckboost","dapp"]) {
  run(join(tools,"node_modules/.bin/pnpm"),["--dir",join(root,project),"install",
    "--frozen-lockfile","--ignore-scripts","--reporter=append-only"]);
}
// The runtime tests import the compiled Molecule codec. A fresh checkout
// contains its generated TS source, but no workstation dist directory.
const sdk = join(root,"packages/ssri-ckboost");
run(join(tools,"node_modules/.bin/esbuild"),[join(sdk,"src/generated/ckboost.ts"),
  "--platform=node","--format=esm","--outfile=" + join(sdk,"dist/generated/ckboost.js")]);
run(process.execPath,["--test","release-scope.test.mjs","runtime.test.mjs",
  ...["storage","executor"].flatMap(dir => readdirSync(join(here,dir))
    .filter(name => name.endsWith(".test.mjs")).map(name => join(dir,name))),
  "../ssri-compat-bridge.test.cjs","../qa-profile-signer/e2e.test.mjs","../qa-profile-signer/telegram.test.mjs",
  "../qa-profile-signer/bundle.test.mjs"]);

const build = JSON.parse(execFileSync(process.execPath,["build.mjs"],{
  cwd:here,encoding:"utf8",stdio:["ignore","pipe","inherit"],
  env:{...process.env,CKBOOST_QA_OCI:"1",QA_ESBUILD_MODULE:join(tools,"node_modules/esbuild")},
}));
const version = JSON.parse(readFileSync(join(build.out,"public/qa-version.json"),"utf8"));
if (build.preview || build.commit !== commit || version.branch !== branch || version.commit !== commit ||
    version.local !== false || version.network !== "testnet" ||
    version.protocol !== "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034") {
  throw Error("Unexpected QA release identity.");
}
const functions = readdirSync(join(build.out,"functions")).sort();
if (functions.join(",") !== "qa-avatar.mjs,qa-content.mjs,qa-profile.mjs,qa-proposal.mjs,qa-resolve.mjs,qa-ssri.mjs,qa-telegram.mjs,qa-tipping-social.mjs") {
  throw Error("Unexpected QA function set.");
}
for (const dir of ["public","functions"]) {
  cpSync(join(build.out,dir),join(here,dir),{recursive:true,force:false,errorOnExist:true});
}
assertCurrent();
console.log("Verified Testnet build",commit,build.pages,"routes",functions.length,"functions");
