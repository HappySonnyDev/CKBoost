import {ccc}from '@ckb-ccc/core';
import {readFile,writeFile}from 'node:fs/promises';
import {confirmReviewerUpgrade}from '../lib/ckb/reviewer-upgrade-confirmation.mjs';
const check=(ok,message)=>{if(!ok)throw Error(message);};
{
 const [basePath,receiptPath,outputPath]=process.argv.slice(2);check(basePath&&receiptPath&&outputPath,'usage: node scripts/reviewer-access-upgrade.mjs BASE_V4 RECEIPT OUTPUT');
 const base=JSON.parse(await readFile(basePath,'utf8')),receipt=JSON.parse(await readFile(receiptPath,'utf8'));
 const client=new ccc.ClientPublicTestnet({url:base.rpcUrl,fallbacks:[],timeout:12000}),result=await confirmReviewerUpgrade(base,receipt,client);
 await writeFile(outputPath,JSON.stringify(result,null,2)+'\n',{flag:'wx',mode:0o600});
 process.stdout.write(JSON.stringify({confirmed:true,confirmations:result.confirmations,profileHash:result.runtime.profileHash,revisionHash:result.runtime.revisionHash,outputPath})+'\n');
}
