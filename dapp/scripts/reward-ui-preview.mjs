/** Serve the actual Reward UI component offline, separately from the running QA app. */
import fs from "node:fs/promises";
import path from "node:path";
import http from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const dapp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let esbuild;
try {esbuild = require("esbuild");} catch {
  // Reuse the workspace's installed preview tooling; never install or run prebuild.
  esbuild = require(path.join(dapp, "../../netlify-tools/node_modules/esbuild"));
}
const output = path.join(dapp, ".qa-local/reward-ui-preview");
await fs.mkdir(output, {recursive:true});
const entry = path.join(output, "entry.tsx");
await fs.writeFile(entry, `import React from 'react';import{createRoot}from'react-dom/client';import{RevampThemeProvider}from'../../components/revamp/theme';import{RewardPreviewApp}from'../../components/revamp/reward-preview-app';createRoot(document.getElementById('root')).render(<RevampThemeProvider><RewardPreviewApp/></RevampThemeProvider>);`);
await esbuild.build({entryPoints:[entry],outdir:output,bundle:true,format:"iife",jsx:"automatic",tsconfig:path.join(dapp,"tsconfig.json"),nodePaths:[path.join(dapp,"node_modules")],external:["/assets/*"],define:{"process.env.NODE_ENV":JSON.stringify("development")}});
await fs.writeFile(path.join(output,"index.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CKBoost · Reward local preview</title><link rel="stylesheet" href="/entry.css"><style>@font-face{font-family:'Cabinet Grotesk';src:url('/assets/fonts/cabinet-grotesk/CabinetGrotesk-Regular.otf');font-weight:400}@font-face{font-family:'Cabinet Grotesk';src:url('/assets/fonts/cabinet-grotesk/CabinetGrotesk-Bold.otf');font-weight:700}*{box-sizing:border-box}html,body{margin:0}button,input,textarea{font:inherit}button{cursor:pointer}a{text-decoration:none;color:inherit}</style></head><body><div id="root"></div><script src="/entry.js"></script></body></html>`);
if (!process.argv.includes("--build-only")) {
  const publicRoot = path.join(dapp,"public");
  const mime = {".js":"text/javascript",".css":"text/css",".html":"text/html",".svg":"image/svg+xml",".png":"image/png",".otf":"font/otf",".ttf":"font/ttf"};
  const server = http.createServer(async (req,res) => {
    try {
      const name = decodeURIComponent(new URL(req.url,"http://localhost").pathname);
      if (["/revamp","/leaderboard","/tipping"].includes(name)) {res.writeHead(302,{location:`http://localhost:9004${name}`}).end();return;}
      const file = name === "/" || name === "/revamp/rewards/preview" ? path.join(output,"index.html") : ["/entry.js","/entry.css"].includes(name) ? path.join(output,name.slice(1)) : name.startsWith("/assets/") ? path.resolve(publicRoot,`.${name}`) : null;
      if (!file || ![output,publicRoot].some(root => file.startsWith(`${root}${path.sep}`))) {res.writeHead(404).end();return;}
      res.writeHead(200,{"content-type":mime[path.extname(file)] ?? "application/octet-stream","cache-control":"no-store","content-security-policy":"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'"}).end(await fs.readFile(file));
    } catch {res.writeHead(404).end();}
  });
  server.listen(9010,"127.0.0.1",() => process.stdout.write("Reward UI preview: http://localhost:9010/revamp/rewards/preview\nOffline sample data only. Existing QA app and chain configuration are unchanged.\n"));
} else process.stdout.write("Reward UI preview built.\n");
