#!/usr/bin/env node
// Explicit independent QA activation only. Never signs or broadcasts.
import {promises as fs,constants} from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {ccc} from '@ckb-ccc/core';
import {confirmCommunityUpgrade} from '../lib/ckb/community-upgrade-confirmation.mjs';
import {createQaLauncher} from './qa.mjs';
const APP=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const check=(v,m)=>{if(!v)throw new Error(m);};
async function json(file,max){const h=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);try{const s=await h.stat();check(s.isFile()&&s.size>0&&s.size<max,'Expected a bounded public QA receipt.');return JSON.parse(await h.readFile('utf8'));}finally{await h.close();}}
export async function activateCommunityRuntime(receiptFile,{dappDirectory=APP,confirm=confirmCommunityUpgrade}={}){
 const base=await json(path.join(dappDirectory,'.qa-local/leaderboard-tipping/base-runtime-v5.json'),250000),receipt=await json(receiptFile,1500000),client=new ccc.ClientPublicTestnet({url:base.rpcUrl,fallbacks:[],timeout:12000}),result=await confirm(base,receipt,client),r=result.runtime;
 check(r.schema==='ckboost-isolated-testnet-runtime/v6'&&r.profileHash===base.profileHash&&r.leaderboardClaim,'Only a chain-confirmed community v6 revision can be selected.');
 const directory=path.join(dappDirectory,'.qa-local/reviewer-upgrade'),selection=path.join(directory,'active-runtime.json');check((await fs.realpath(directory)).startsWith((await fs.realpath(dappDirectory))+path.sep),'QA selection escaped this checkout.');
 const old=await json(selection,250000);check(old.revisionHash===base.revisionHash||old.revisionHash===r.revisionHash,'A different QA revision was selected.');
 const confirmed=path.join(directory,'confirmed',r.revisionHash.slice(2));await fs.mkdir(confirmed,{recursive:true,mode:0o700});
 for(const [name,value] of [['runtime-config.json',r],['confirmation.json',result.bundle]]){const target=path.join(confirmed,name),raw=JSON.stringify(value,null,2)+'\n';try{await fs.writeFile(target,raw,{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;check(await fs.readFile(target,'utf8')===raw,'Conflicting confirmed QA revision.');}}
 const temporary=path.join(directory,`community-${process.pid}-${Date.now()}.json`);await fs.writeFile(temporary,JSON.stringify(r,null,2)+'\n',{flag:'wx',mode:0o600});await fs.rename(temporary,selection);
 return{selectedLocalProfile:true,profileHash:r.profileHash,revisionHash:r.revisionHash,confirmations:result.confirmations,publishedDefaultUnchanged:true,didSign:false,didBroadcast:false,processesStarted:false};
}
export async function main(argv=process.argv.slice(2)){if(argv.length===2&&argv[0]==='activate')return activateCommunityRuntime(path.resolve(argv[1]));check(argv.length===1&&['plan','check','build','start','next'].includes(argv[0]),'Usage: qa-community.mjs activate PUBLIC_RECEIPT | plan|check|build|start');return createQaLauncher({reviewerProfile:true})[argv[0]]();}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(r=>console.log(JSON.stringify(r,null,2))).catch(e=>{console.error(e.message);process.exitCode=1;});
