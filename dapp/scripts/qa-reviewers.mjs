#!/usr/bin/env node
// Explicit local Reviewer v5 selection/launcher. Never signs or broadcasts.
// The published QA default and all hosted deployment settings remain unchanged.
import {promises as fs,constants}from'node:fs';
import path from'node:path';
import {fileURLToPath,pathToFileURL}from'node:url';
import {ccc}from'@ckb-ccc/core';
import {confirmReviewerUpgrade}from'../lib/ckb/reviewer-upgrade-confirmation.mjs';
import {createQaLauncher}from'./qa.mjs';
const APP=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const check=(ok,message)=>{if(!ok)throw Error(message);};
async function jsonFile(file,max){const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);try{const stat=await handle.stat();check(stat.isFile()&&stat.size>0&&stat.size<max,'Expected a bounded public QA JSON file.');return JSON.parse(await handle.readFile('utf8'));}finally{await handle.close();}}
export async function activateReviewerRuntime(receiptFile,{dappDirectory=APP,confirmFresh=confirmReviewerUpgrade}={}){
 const base=await jsonFile(path.join(dappDirectory,'config/qa/ckboost-testnet-admin-v4.json'),250000),receipt=await jsonFile(receiptFile,1500000);
 const client=new ccc.ClientPublicTestnet({url:base.rpcUrl,fallbacks:[],timeout:12000}),result=await confirmFresh(base,receipt,client),r=result.runtime;
 check(r.schema==='ckboost-isolated-testnet-runtime/v5'&&r.profileHash===base.profileHash&&/^0x[0-9a-f]{64}$/.test(r.revisionHash),'A chain-confirmed Reviewer v5 revision is required.');
 const directory=path.join(dappDirectory,'.qa-local/reviewer-upgrade');await fs.mkdir(directory,{recursive:true,mode:0o700});check((await fs.realpath(directory)).startsWith((await fs.realpath(dappDirectory))+path.sep),'QA selection escaped this checkout.');
 const confirmed=path.join(directory,'confirmed',r.revisionHash.slice(2));await fs.mkdir(confirmed,{recursive:true,mode:0o700});
 for(const [name,value]of [['runtime-config.json',r],['confirmation.json',result.bundle]]){const target=path.join(confirmed,name),raw=JSON.stringify(value,null,2)+'\n';try{await fs.writeFile(target,raw,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;check(await fs.readFile(target,'utf8')===raw,'A different confirmed revision already exists.');}}
 const target=path.join(directory,'active-runtime.json');try{const stat=await fs.lstat(target);check(stat.isFile()&&!stat.isSymbolicLink(),'Refuse an unexpected local QA selection.');}catch(e){if(e.code!=='ENOENT')throw e;}
 const temporary=path.join(directory,`active-${process.pid}-${Date.now()}.json`);await fs.writeFile(temporary,JSON.stringify(r,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(temporary,target);
 return{selectedLocalProfile:true,profileHash:r.profileHash,revisionHash:r.revisionHash,confirmations:result.confirmations,profileFile:target,publishedDefaultUnchanged:true,didSign:false,didBroadcast:false,processesStarted:false};
}
export async function main(argv=process.argv.slice(2)){
 if(argv.length===2&&argv[0]==='activate')return activateReviewerRuntime(path.resolve(argv[1]));
 check(argv.length===1&&['plan','check','build','start','next'].includes(argv[0]),'Usage: node scripts/qa-reviewers.mjs activate PUBLIC_RECEIPT | plan|check|build|start');
 const result=await createQaLauncher({reviewerProfile:true})[argv[0]]();return argv[0]==='plan'?result.summary:result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
