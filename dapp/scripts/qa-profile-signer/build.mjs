// Deploy this output only to the independent signer site. Do not copy the
// signing function into the auto-built branch host or any Next.js project.
import {createRequire} from "node:module";
import {mkdirSync, mkdtempSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, dirname} from "node:path";
import {fileURLToPath} from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dapp = join(here,"../.."), sdk = join(dapp,"../packages/ssri-ckboost");
const {build,version} = createRequire(import.meta.url)(process.env.QA_ESBUILD_MODULE || "../qa-host/ci-tools/node_modules/esbuild");
if (version !== "0.28.1") throw Error("Unexpected build tool.");
const out = mkdtempSync(join(tmpdir(),"ckboost-qa-profile-"));
mkdirSync(join(out,"public"));
mkdirSync(join(out,"functions"));
for (const name of ["profile","telegram"]) {
  const bundle = await build({
    absWorkingDir:dapp, entryPoints:[join(here,name+".mjs")], bundle:true, format:"iife", globalName:"endpoint",
    tsconfig:"tsconfig.json", write:false, platform:"node", target:"node22", minify:true, legalComments:"eof", metafile:true,
    nodePaths:[join(dapp,"node_modules"),join(sdk,"node_modules")],
    define:{"process.env.NODE_ENV":'"production"',"process.env.NEXT_PUBLIC_QA_PROFILE_AUTO":'"1"',
      "process.env.QA_PROFILE_SIGNER_RUNTIME":'"1"'},
    alias:{"@ckb-ccc/connector-react":"@ckb-ccc/core", "ssri-ckboost/types":join(sdk,"src/generated"),
      "ssri-ckboost":join(sdk,"src"), "ckb-claimable-pool-lock":join(dapp,"../contracts/contracts/claimable-pool-lock/ts/src")},
    plugins:[{name:"isolated-service",setup(b){
      b.onResolve({filter:/\/deployments\.json$/},()=>({path:"unused",namespace:"legacy"}));
      b.onLoad({filter:/.*/,namespace:"legacy"},()=>({contents:"export default {};"}));
      b.onResolve({filter:/\/(isolated-runtime\.mjs|reviewed-qa-deployment)$/},()=>({path:join(here,"../qa-host/runtime.mjs")}));
      b.onLoad({filter:/\/qa-onboarding-transactions\.ts$/},async ({path})=>{
        const {readFile} = await import("node:fs/promises");
        const content = await readFile(path,"utf8");
        if (content.split("http://127.0.0.1:9091/").length !== 2) throw Error("Review QA runtime.");
        return {contents:content.replace("http://127.0.0.1:9091/","/api/qa/ssri"),loader:"ts"};
      });
    }}],
  });
  const unexpected = Object.keys(bundle.metafile.inputs).filter(path=>/\.qa-local\/|\/deployments\.json|\/isolated-runtime\.mjs|\/netlify\/functions\//.test(path));
  if (unexpected.length) throw Error("Unexpected signer dependency: " + unexpected.join(", "));
  const paths = name === "profile" ? "/profile" : ["/telegram/start","/telegram/verify","/telegram/sign"];
  const code = 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);\n' +
    bundle.outputFiles[0].text + '\nexport default async function handle(request,context){return endpoint.default(request,context);}\n' +
    'export const config={path:'+JSON.stringify(paths)+',rateLimit:{action:"rate_limit",aggregateBy:["ip","domain"],windowSize:60,windowLimit:90}};\n';
  writeFileSync(join(out,"functions",name+".mjs"),code);
}
writeFileSync(join(out,"public/robots.txt"),"User-agent: *\nDisallow: /\n");
writeFileSync(join(out,"netlify.toml"),'[build]\npublish="public"\nfunctions="functions"\n[functions]\nnode_bundler="esbuild"\n');
console.log(out);
