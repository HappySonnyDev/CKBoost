import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { ISOLATED_QA_PINS } from "../../lib/ckb/isolated-runtime.mjs";
import { publicRuntime } from "./runtime.mjs";

const require = createRequire(import.meta.url);
const {build} = require("esbuild");
const here = dirname(fileURLToPath(import.meta.url));
const dapp = join(here,"../..");
const docs = join(dapp,"../docs");
const assets = join(docs,"qa-static");
const git = (...args) => execFileSync("git",args,{cwd:dapp,encoding:"utf8"}).trim();
if (git("branch","--show-current") !== "codex/ckboost-revamp") throw Error("Wrong branch for QA Pages.");
const runtime = publicRuntime();
const alias = name => join(here,name);
const publicPath = "/CKBoost/qa-static/";
const app = await build({
  absWorkingDir:dapp,entryPoints:[alias("preview.jsx")], tsconfig:"tsconfig.json",
  bundle:true, format:"iife",write:false, minify:true, legalComments:"eof", metafile:true,
  jsx:"automatic",target:"es2022",outfile:"preview.js", external:["/assets/*","/placeholder*"],
  nodePaths:[join(dapp,"../packages/ssri-ckboost/node_modules")],
  define:{"process.env.NODE_ENV":'"production"',"process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA":'"1"',
    "process.env.NEXT_PUBLIC_CKB_NETWORK":'"testnet"',"process.env":"{}","global":"globalThis"},
  alias:{
    "next/navigation":alias("navigation.jsx"),"@ckb-ccc/connector-react/advanced":"@ckb-ccc/core/advanced",
    "@ckb-ccc/connector-react":alias("guest.js"),
  },
  plugins:[{name:"guest",setup(b){
    b.onResolve({filter:/\/(pending-transaction-provider|nostr-provider|use-nostr-storage|nostr\/browser-fetch)$/},
      () => ({path:alias("guest.js")}));
    b.onResolve({filter:/^(next\/(link|dynamic))$|\/(isolated-runtime\.mjs|deployments\.json)$/},
      ({path})=>({path,namespace:"pages"}));
    b.onLoad({filter:/.*/,namespace:"pages"},({path})=>{
      const contents = path.endsWith("isolated-runtime.mjs")
        ? 'const config='+JSON.stringify(runtime)+'; export const ISOLATED_QA_PINS='+JSON.stringify(ISOLATED_QA_PINS.map(({codeHash})=>({codeHash})))+'; export const getIsolatedRuntime=()=>config; export {validateIsolatedRuntimeConfig,makeFundingUpgradedIsolatedRuntimeConfig} from "./guest";'
        : path.endsWith("deployments.json") ? "export default {};"
        : 'export {'+(path==="next/link"?"Link":"dynamic")+' as default} from "./navigation";';
      return {contents,resolveDir:here};
    });
    b.onLoad({filter:/\/components\/revamp\/(home-page|site-shell)\.tsx$/},({path})=>{
      let contents = readFileSync(path,"utf8");
      // Home directly updates history.replaceState for search and filters.
      if(path.endsWith("home-page.tsx")) contents=contents.replace("const pathname = usePathname();","const pathname = location.pathname;");
      else contents=contents.replaceAll("Connect wallet","QA · Read only");
      return {contents,loader:"tsx"};
    });
    b.onLoad({filter:/\/preview\.css$/},({path})=>{
      const fonts = readFileSync(join(dapp,"app/globals.css"),"utf8").match(/@font-face\s*{[^}]*'Cabinet Grotesk'[^}]*}/g);
      return {contents:readFileSync(path,"utf8")+"\n"+fonts.join("\n"),loader:"css"};
    });
  }}],
});
const inputs = Object.keys(app.metafile.inputs);
const changed = git("diff","HEAD","--name-only","--relative").split("\n").filter(p=>!p.startsWith("scripts/qa-pages/") && (inputs.includes(p) || p.startsWith("public/assets/")));
if (changed.length) throw Error("Commit preview inputs before building: "+changed.join(", "));
if (inputs.some(p => !p.startsWith("pages:") && /(\.qa-local\/|\/deployments\.json|\/isolated-runtime\.mjs|\/@ckb-ccc\/connector-react\/)/.test(p)))
  throw Error("Private or wallet dependencies in the public build.");
const files = app.outputFiles.map(f => f.text.trimEnd().replace(/^[ \t]+$/gm,"").replaceAll("/assets/",publicPath+"assets/")
  .replaceAll('"/placeholder', '"'+publicPath+"placeholder"));
if (files.some(text => /(?:\.qa-local\/|\/Users\/|077a64a38a313aa4c11aea53356b2448d6098afdc22c7955dffb963abcec2c4f|[a-fA-F0-9]{800,})/.test(text)))
  throw Error("Unexpected local data, legacy protocol or binary in guest build.");
const version = createHash("sha256").update(files.join("")).digest("hex").slice(0,12);
mkdirSync(assets,{recursive:true});
for (const [i,file] of app.outputFiles.entries()) writeFileSync(join(assets,relative(dapp,file.path)),files[i]+"\n");
for(const file of git("ls-files","public/assets/revamp","public/assets/fonts/cabinet-grotesk","public/placeholder*").split("\n")){
  const name = file.slice("public/".length);
  if (!/\.(?:svg|png|jpg|webp|otf|ttf|woff2?)$|-OFL\.txt$/.test(name)) continue;
  const target = join(assets,name);
  mkdirSync(dirname(target),{recursive:true});
  copyFileSync(join(dapp,file),target);
}
writeFileSync(join(docs,"index.html"),readFileSync(alias("template.html"),"utf8").replaceAll("BUILD_ID",version));
console.log("QA bundle", version, files.map(t => t.length),runtime.protocol.typeHash);
