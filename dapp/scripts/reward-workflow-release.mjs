/** Build, execute the fixed offline matrix, then publish only verified QA bytes. */
import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath}from"node:url";
import {createRequire}from"node:module";
import{createHash}from"node:crypto";
import{spawn}from"node:child_process";
const dapp=path.resolve(path.dirname(fileURLToPath(import.meta.url)),".."),root=path.dirname(dapp),require=createRequire(import.meta.url),ccc=require("@ckb-ccc/core");
const audit=path.resolve(root,"../audit/reward-workflow-2026-12-05"),crate=path.join(root,"contracts/reward-workflow");
const freshTarget=await fs.mkdtemp(path.join(root,"../audit/reward-workflow-build-")),binary=path.join(freshTarget,"riscv64imac-unknown-none-elf/release/ckboost-reward-workflow");
const check=(value,message)=>{if(!value)throw Error(message);};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
async function files(dir){let out=[];for(const item of await fs.readdir(dir,{withFileTypes:true})){if(item.name==="target"||item.name.startsWith("."))continue;const name=path.join(dir,item.name);if(item.isDirectory())out.push(...await files(name));else if(/\.(rs|toml|lock|cjs|hex)$/.test(item.name))out.push(name);}return out;}
async function fingerprint(){const names=[...await files(crate),...await files(path.join(root,"contracts/admin-registry/src")),path.join(root,"contracts/admin-registry/Cargo.toml"),path.join(dapp,"lib/revamp/reward-workflow-codec.ts"),path.join(dapp,"lib/revamp/__tests__/reward-workflow-codec.test.ts"),fileURLToPath(import.meta.url)].sort();const values=await Promise.all(names.map(async name=>({path:path.relative(root,name),sha256:sha(await fs.readFile(name))})));return{sources:values,sha256:sha(JSON.stringify(values))};}
async function run(command,args,env,log,cwd=root){let output="";const code=await new Promise((resolve,reject)=>{const child=spawn(command,args,{cwd,env:{...process.env,...env},stdio:["ignore","pipe","pipe"]});child.stdout.on("data",data=>{output+=data;});child.stderr.on("data",data=>{output+=data;});child.on("error",reject);child.on("exit",resolve);});await fs.writeFile(path.join(audit,log),output);check(code===0,`Release check failed (${log}). Inspect the saved log; no deployable release was written.`);return output;}
await fs.mkdir(audit,{recursive:true});
const inputs={points:path.resolve(root,"../testnet-release/permissions-v2/dependency-public/points-type.elf"),omni:path.join(audit,"omnilock.elf")};
check(ccc.hashCkb(await fs.readFile(inputs.points))==="0xb61c56ff5d0b9d036f0db63d67ec9cf9d8cb62a20d9de1830659b92261bb150b","Unchanged reviewed Points ELF required.");
check(ccc.hashCkb(await fs.readFile(inputs.omni))==="0x6b29b6f10346b43c540e53806ba88ba0fe3a0c3a29d7448ef555840c8f8318fa","The reviewed real QA OmniLock ELF is required.");
const before=await fingerprint();
await run("rustc",["--version"],{},"rust-version.log").then(log=>check(/^rustc 1\.89\.0\b/.test(log),"Use reviewed Rust 1.89.0."));
await run("cargo",["build","--locked","--offline","--manifest-path","contracts/reward-workflow/Cargo.toml","--features","onchain","--release","--target","riscv64imac-unknown-none-elf"],{CARGO_TARGET_DIR:freshTarget,CC_riscv64imac_unknown_none_elf:path.resolve(root,"../rust-tools/bin/riscv-clang"),RUSTFLAGS:"-C target-feature=+zba,+zbb,+zbc,+zbs,-a"},"release-build.log");
const native=await run("cargo",["test","--locked","--offline","--manifest-path","contracts/reward-workflow/Cargo.toml","--features","vm-tests","--test","policy","--test","vm_workflow","--","--nocapture"],{CKBOOST_REWARD_WORKFLOW_NODE:process.execPath,CKBOOST_REWARD_WORKFLOW_BIN:binary,CKBOOST_REWARD_WORKFLOW_ASSETS:audit,CKBOOST_REWARD_WORKFLOW_POINTS:inputs.points},"release-native-vm.log");
check(/15 passed; 0 failed/.test(native)&&/14 passed; 0 failed/.test(native),"The complete native and actual VM matrix is required.");
await run(process.execPath,[path.join(dapp,"node_modules/jest/bin/jest.js"),"--rootDir",dapp,"--config",path.join(dapp,"jest.config.js"),"--runInBand","--json","--outputFile",path.join(audit,"release-codec.json"),"--runTestsByPath",path.join(dapp,"lib/revamp/__tests__/reward-workflow-codec.test.ts")],{},"release-codec.log",dapp);
const tests=JSON.parse(await fs.readFile(path.join(audit,"release-codec.json"),"utf8"));check(tests.success&&tests.numFailedTests===0&&tests.numPassedTests>=11,"Frontend codec matrix failed.");
const after=await fingerprint();check(before.sha256===after.sha256,"Sources changed during release checks; rerun the fixed matrix.");
const bytes=await fs.readFile(binary);check(bytes.length>1000&&bytes.length<120000&&bytes.subarray(0,4).toString("hex")==="7f454c46","Invalid or oversized executable.");
const release={schema:"ckboost-reward-workflow-release/v1",network:"testnet",profileHash:"0x4faf44b759bbcd6218fdb86acb3a27b28c1d41a867c21a60d0b169745563ee06",protocolTypeHash:"0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034",code:{path:"/qa/reward-workflow/v1.elf",bytes:bytes.length,dataHash:ccc.hashCkb(bytes),sha256:sha(bytes),hashType:"data2"},sourceFingerprint:after,verified:{nativeGroups:15,vmGroups:14,codecTests:tests.numPassedTests,realOmnilock:true,unchangedPoints:true},deployment:"not deployed"};
await fs.mkdir(path.join(dapp,"public/qa/reward-workflow"),{recursive:true});await fs.writeFile(path.join(dapp,"public/qa/reward-workflow/v1.elf"),bytes);await fs.writeFile(path.join(dapp,"config/reward-workflow-release.json"),JSON.stringify(release,null,2)+"\n");await fs.writeFile(path.join(audit,"release.json"),JSON.stringify(release,null,2)+"\n");console.log(JSON.stringify({bytes:bytes.length,dataHash:release.code.dataHash,verified:release.verified,deployment:release.deployment}));
