// Build only the current fork branch. Never upload the checkout to a hosting
// provider. The output is a fresh, self-contained Netlify site outside git.
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {existsSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import {setupOnboarding} from "./onboarding.mjs";
import {getIsolatedRuntime, isolatedRuntimeEnvironment} from "./runtime.mjs";
import {branch, checkNetlify, isFork} from "./release-scope.mjs";
import {ADMIN_NAVIGATION} from "../../lib/revamp/admin-navigation.ts";
const here = dirname(fileURLToPath(import.meta.url));
const root = join(here,"../../..");
const git = (...args) => execFileSync("git",args,{cwd:root,encoding:"utf8"}).trim();
const preview = process.argv[2] === "--local";
const commit = git("rev-parse","HEAD");
if (process.env.NETLIFY) {
  checkNetlify(process.env, commit);
  if (preview) throw Error("Cannot publish a local preview.");
} else {
  if (git("branch","--show-current") !== branch || !isFork(git("remote","get-url","origin"))) {
    throw Error("Build only HappySonnyDev/CKBoost on " + branch);
  }
  if (!preview && git("rev-parse","origin/" + branch) !== commit) throw Error("Publish only the pushed QA host revision.");
}
if (!preview && git("status","--porcelain","--","dapp/scripts/qa-host")) throw Error("Uncommitted QA build files.");
const tmp = mkdtempSync(join(tmpdir(),"ckboost-qa-"));
const out = join(tmp,"site"), web = join(out,"public"), functions = join(out,"functions");
const dapp = join(tmp,"dapp"), sdk = join(tmp,"packages/ssri-ckboost"), source = join(dapp,"scripts/qa-host");
const require = createRequire(import.meta.url);
const {build} = require(process.env.QA_ESBUILD_MODULE || "esbuild");
const archive = execFileSync("git",["archive",commit,"dapp","packages/ssri-ckboost/src","contracts/admin-tipping/release-pins.mjs","contracts/contracts/claimable-pool-lock/ts/src"],{cwd:root,maxBuffer:160*1024*1024});
execFileSync("tar",["-xf","-","-C",tmp],{input:archive});
for (const dir of ["dapp","packages/ssri-ckboost"]) symlinkSync(join(root,dir,"node_modules"),join(tmp,dir,"node_modules"),"dir");
if (preview) {
  // Iterating on the standalone renderer never includes uncommitted changes
  // to application components or contracts from another worktree task.
  mkdirSync(source,{recursive:true});
  if(existsSync(join(here,"storage/proposal.mjs"))) {mkdirSync(join(source,"storage"),{recursive:true});copyFileSync(join(here,"storage/proposal.mjs"),join(source,"storage/proposal.mjs"));}
  for (const file of ["faucet-config.ts","faucet-model.ts","faucet-claim.ts","qaudt-faucet.tsx","qaudt-faucet.module.css","app.jsx","history.mjs","resolve.mjs","storage/avatar.mjs","navigation.jsx","site.css","index.html","public-preload.mjs","runtime.mjs","public-runtime.json","storage/client.mjs","storage/event.mjs","storage/function.mjs",
    "storage/legacy.mjs","storage/legacy-store.mjs","storage/relay-client.mjs","storage/tipping-social.mjs","storage/social-schema.mjs","storage/social-chain.mjs","release-scope.mjs"]) {
    mkdirSync(dirname(join(source,file)),{recursive:true});
    copyFileSync(join(here,file),join(source,file));
  }
}
mkdirSync(web,{recursive:true});
mkdirSync(functions);
const read = file => readFileSync(file,"utf8");
const env = isolatedRuntimeEnvironment();
const filenames = git("ls-tree","-r","--name-only",commit,"dapp/app/revamp").split("\n");
// QA ships one bundle. Resolve the tab components synchronously so switching
// tabs never suspends for a dynamic import of code already in that bundle.
const tabPaths = ["/revamp","/revamp/leaderboard","/revamp/tipping",...ADMIN_NAVIGATION.map(tab => tab.href)];
const tabImports = tabPaths.map((path,i) => 'import Tab'+i+' from "@/app'+path+'/page";').join("\n");
const tabEntries = tabPaths.map((path,i) => '["'+path+'",Tab'+i+']').join(",");
const routes = filenames.filter(file => file.endsWith("/page.tsx")).map(f=>f.slice("dapp/app".length,-"/page.tsx".length))
  .filter(path => !tabPaths.includes(path))
  .filter(path => /^\/revamp(\/(admin|profile|campaign|campaigns|contributors|tipping|leaderboard)(\/|$)|\/rewards\/qa\/\[campaignTypeId\](\/|$)|$)/.test(path))
  .filter(path => !/(?:setup|\/d05$|\/first-win$)/.test(path))
  .map(path => {
    if (!/^\/[a-zA-Z/\[\]0-9-]+$/.test(path)) throw Error("Invalid route");
    const pattern = path.replace(/\[([a-zA-Z]+)\]/g,"(?<$1>0x[0-9a-f]{64})");
    return "[new RegExp('^"+pattern+"$','i'),()=>import('@/app"+path+"/page')]";
  });
const hosted = file => join(source,file);
const proposal = (preview && !existsSync(join(here,"storage/proposal-plugin.mjs")))
  ? null : await import("./storage/proposal-plugin.mjs");
const isolated = {name:"qa-runtime",setup(b){
  b.onResolve({filter:/\/(isolated-runtime\.mjs|reviewed-qa-deployment)$/},()=>({path:hosted("runtime.mjs")}));
  b.onResolve({filter:/\/deployments\.json$/},()=>({path:"empty",namespace:"qa-deployments"}));
  b.onLoad({filter:/.*/,namespace:"qa-deployments"},()=>({contents:"export default {};"}));
}};
const shared = {
  absWorkingDir:dapp, tsconfig:"tsconfig.json", bundle:true, jsx:"automatic",target:"es2022",
  nodePaths:[join(dapp,"node_modules"),join(sdk,"node_modules")],
  define:{"process.env.NODE_ENV":'"production"',"process.env":"{}","global":"globalThis",
    "process.env.NEXT_PUBLIC_QA_PROFILE_AUTO":'"1"',
    ...Object.fromEntries(Object.entries(env).map(([k,v])=>["process.env."+k,JSON.stringify(v)]))},
  alias:{"next/navigation":hosted("navigation.jsx"),"ssri-ckboost/types":join(sdk,"src/generated"),
    "ssri-ckboost":join(sdk,"src"),"ckb-claimable-pool-lock":join(tmp,"contracts/contracts/claimable-pool-lock/ts/src")},
};
// Generate the read-only index from the same verifier the browser uses.
// The build helper stays outside the published site and contains no wallet.
const helper = join(tmp,"points-index.cjs");
await build({
  ...shared, entryPoints:[hosted("points-index.ts")], platform:"node", format:"cjs", outfile:helper,
  plugins:[isolated],
});
const {index,tipPool,pages} = await require(helper).buildPointsIndex();
// Keep historical credits out of the main JS bundle. Only readers that need
// public Points history fetch this same-origin, content-addressed asset.
if (index) {
  if (!/^0x[0-9a-f]{64}$/.test(index.digest) || index.file !== "qa-points-"+index.digest+".json") {
    throw Error("Invalid QA Points asset identity.");
  }
  writeFileSync(join(web,index.file), index.body);
}
const app = await build({
  ...shared, entryPoints:[hosted("app.jsx")],
  format:"iife",write:false,minify:true,legalComments:"eof",metafile:true,
  outfile:"app.js",external:["/assets/*","/placeholder*"],
  define:{...shared.define,"process.env.NEXT_PUBLIC_CKBOOST_QA_POINTS_DIGEST":JSON.stringify(index?.digest ?? null),
    "process.env.NEXT_PUBLIC_CKBOOST_QA_TIP_POOL_INDEX":JSON.stringify(tipPool ?? null)},
  plugins:[isolated,{name:"hosted-qa", setup(b){
    setupOnboarding(b);
    proposal?.setupProposal(b);
    // Keep every Testnet read on the two explicit HTTPS endpoints, even
    // during the wallet connector's initial render before it gets its client.
    b.onResolve({filter:/^isomorphic-ws$/},()=>({path:"no-ws",namespace:"transport"}));
    b.onLoad({filter:/.*/,namespace:"transport"},()=>({contents:"export default undefined;"}));
    b.onLoad({filter:/\/revamp\/profile-model\.ts$/},({path})=>{
      const source=read(path);
      const signature="fetcher: typeof fetch = fetch";
      if(source.split(signature).length!==2) throw Error("Review QA history adapter.");
      return {contents:'import {rewardHistory} from "@/scripts/qa-host/history.mjs";\n'+source.replace(signature,"fetcher: typeof fetch = rewardHistory"),loader:"ts"};
    });
    b.onResolve({filter:/\/(nostr-provider|use-nostr-storage|use-nostr-fetch|nostr\/browser-fetch)$/},
      () => ({path:hosted("storage/client.mjs")}));
    b.onResolve({filter:/^(next\/(link|dynamic)|qa-routes)$/},({path})=>({path,namespace:"qa"}));
    b.onLoad({filter:/.*/,namespace:"qa"},({path})=>({
      contents:path==="qa-routes" ? tabImports+"\nexport const tabs=new Map(["+tabEntries+"]);export default ["+routes.join(",")+"];"
        : 'export {'+(path==="next/link"?"Link":"dynamic")+' as default} from "./navigation";',
      resolveDir:source,
    }));
    b.onLoad({filter:/\/(contributor-delete|contributor-submission-receipt|contributor-transaction|submission-evidence|creation-launch-dock)\.tsx?$/},({path})=>{
      const contents=read(path)
        .replace('["http://localhost:9004", "http://127.0.0.1:9004"].includes(window.location.origin)','window.location.origin === "https://ckboost-revamp-qa.netlify.app"')
        .replace('!["localhost","127.0.0.1"].includes(location.hostname)','location.origin!=="https://ckboost-revamp-qa.netlify.app"')
        .replace('"http://127.0.0.1:9091/"','"/api/qa/ssri"')
        .replace(/<a href=\{`https:\/\/njump\.me\/[^\n]*View on Nostr<\/a>/g,"")
        .replace('{/^nevent1[0-9a-z]+$/i.test(event.neventId) &&','{false &&')
        .replace('local ? undefined : "https://njump.me/"','undefined');
      return {contents,loader:path.endsWith(".tsx")?"tsx":"ts"};
    });
    b.onLoad({filter:/\/site\.css$/},({path})=>{
      const fonts = read(join(dapp,"app/globals.css")).match(/@font-face\s*{[^}]*'Cabinet Grotesk'[^}]*}/g);
      return {contents:read(path)+"\n"+fonts.join("\n"),loader:"css"};
    });
  }}],
});
const inputs = Object.keys(app.metafile.inputs);
const javascript = app.outputFiles.find(file=>file.path.endsWith(".js"))?.text;
if (/QA_RELAY_TOKEN|ckboost-qa-relay-[ab]-qa\.up\.railway\.app/.test(javascript) ||
    inputs.some(path => path.endsWith("storage/relay-client.mjs"))) {
  throw Error("Server-only relay client in browser bundle.");
}
if (!javascript?.includes("/api/qa/profile-signer") || !javascript.includes("/api/qa/telegram/sign") ||
    /Save QA receipt|Review a member.s signed profile receipt|Switch to QA Account 1 in this browser|QA_PROFILE_SIGNING_KEY/.test(javascript) ||
    inputs.some(path=>path.includes("scripts/qa-profile-signer/"))) {
  throw Error("The QA profile flow must use the isolated verifier without a file handoff or a client-side key.");
}
if(inputs.some(i=>!i.startsWith("qa:") && /(\.qa-local\/|\/deployments\.json|\/isolated-runtime\.mjs|\/nostr-provider\.tsx|\/testnet-setup\/|\/testnet-.*-upgrade\/)/.test(i))) throw Error("Non-QA dependency in site");
const version = createHash("sha256");
const preload = "(() => {\n" + read(hosted("public-preload.mjs")) +
  "\npreloadPublicPage("+JSON.stringify(getIsolatedRuntime().rpcUrl)+","+JSON.stringify(pages)+");\n})();\n";
writeFileSync(join(web,"public-preload.js"),preload);
version.update(preload);
for(const file of app.outputFiles) {
  if(/\.qa-local\/|\/Users\/sonny\/|077a64a38a313aa4c11aea53356b2448d6098afdc22c7955dffb963abcec2c4f|73bd77dcbe8bc89dccdfb400d9d032d9561b2eecb322cf948d414951a53ff9c1|transactionSkeletonHex.{0,8}0x[0-9a-f]{200}/i.test(file.text)) throw Error("Non-QA data in bundle");
  writeFileSync(join(web,file.path.endsWith(".css")?"app.css":"app.js"),file.contents);
  version.update(file.contents);
}
for (const file of git("ls-tree","-r","--name-only",commit,"dapp/public").split("\n")) {
  if (!/^dapp\/public\/(assets\/(revamp|fonts\/cabinet-grotesk)\/|placeholder)/.test(file) ||
      !/\.(?:png|svg|jpe?g|woff2?|otf|ttf|webp)$|-OFL.txt$/.test(file)) continue;
  const target=join(web,file.slice("dapp/public/".length));
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(join(tmp,file), target);
}
// CI installs frozen packages without postinstall. Only ship the self-hosted
// TinyMCE runtime used by the revamp toolbar, never the full dependency tree.
for (const file of ["tinymce.min.js", "icons/default/icons.min.js", "models/dom/model.min.js",
  "plugins/lists/plugin.min.js", "plugins/autolink/plugin.min.js", "license.md", "notices.txt"]) {
  const bytes = readFileSync(join(dapp, "node_modules/tinymce", file));
  const target = join(web, "tinymce", file);
  mkdirSync(dirname(target), {recursive:true});
  writeFileSync(target, bytes);
  version.update(bytes);
}
writeFileSync(join(web,"index.html"),read(hosted("index.html")).replaceAll("BUILD_ID",version.digest("hex").slice(0,14)));
writeFileSync(join(web,"qa-version.json"),JSON.stringify({branch,commit,network:"testnet",protocol:getIsolatedRuntime().protocol.typeHash,local:preview}));
copyFileSync(join(here,"netlify.toml"),join(out,"netlify.toml"));
// Keep the handler and static config export visible to the Netlify route parser.
for (const [file,name] of [["function","content"],["avatar","avatar"],["proposal","proposal"],["tipping-social","tipping-social"]]) {
  const path=hosted("storage/"+file+".mjs");
  if (preview && !existsSync(path)) continue;
  const {config}=await import(pathToFileURL(path).href);
  const compiled=await build({entryPoints:[path],bundle:true,format:"iife",write:false,
    globalName:"endpoint",platform:"node",target:"node22",minify:true,legalComments:"eof"});
  const data='import {createRequire} from "node:module";const require=createRequire(import.meta.url);\n'+
    compiled.outputFiles[0].text+'\nexport const config = '+JSON.stringify(config)+';\n'+
    'export default async function (request,context){return endpoint.default(request,context); }\n';
  writeFileSync(join(functions,"qa-"+name+".mjs"),data);
}
copyFileSync(hosted("resolve.mjs"),join(functions,"qa-resolve.mjs"));
copyFileSync(join(here,"profile-proxy.mjs"),join(functions,"qa-profile.mjs"));
copyFileSync(join(here,"telegram-proxy.mjs"),join(functions,"qa-telegram.mjs"));
if (!preview) {
  const {bundleExecutor}=await import(pathToFileURL(hosted("executor/export.mjs")).href);
  await bundleExecutor({build,functions});
}
console.log(JSON.stringify({out,branch,commit,pages:routes.length+tabPaths.length,bytes:app.outputFiles.map(f=>f.contents.length),preview}));
