/** Read-only. Run from dapp with node scripts/qa-pool-verify.mjs [deployment-tx-hash].
 * The proposed pin goes through source review. No wallet access or config writes.
 */
import {strict as assert} from "node:assert";
import {ccc} from "@ckb-ccc/core";
import qa from "./qa-host/public-runtime.json" with {type:"json"};
import release from "../config/qa/reward-pool-code.json" with {type:"json"};

const owner = "0xf3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192";
const address = "ckt1qrejnmlar3r452tcg57gvq8patctcgy8acync0hxfnyka35ywafvkqgjwr0qr5zz5gal4vwuqcm4zw9536sr6qrfqq9s2rlz";
const typeId = "0x00000000000000000000000000000000000000000000000000545950455f4944";
const prior = qa.claimablePool;
const hash = process.argv[2] ?? release.independent?.transactionHash;
assert.equal(qa.network,"testnet");
assert.equal(qa.protocol.typeHash,"0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034");
assert.equal(qa.rpcUrl,"https://testnet.ckbapp.dev/");
assert.equal(prior.dataHash,"0x07aace477ec2a6a11c108037be54bb3ecc2cd003b5db6a5e1a4adf3a5c403fb1");
assert.equal(prior.contractSize,56600);
const client = new ccc.ClientPublicTestnet({url:qa.rpcUrl,fallbacks:[],timeout:30000});
const wallet = (await ccc.Address.fromString(address,client)).script;
assert.equal(wallet.hash(),owner);
const capacity = ccc.fixedPointFrom(prior.contractSize + ccc.CellOutput.from({lock:wallet,
  type:{codeHash:typeId,hashType:"type",args:owner}}).occupiedSize);

async function confirmed(id) {
  const parent = await client.getTransactionNoCache(id);
  assert(parent?.status==="committed" && parent.transaction.hash()===id && parent.blockNumber!=null && parent.blockHash);
  const header = await client.getHeaderByNumberNoCache(parent.blockNumber);
  assert.equal(header?.hash,parent.blockHash);
  return parent;
}

if (!hash) {
  const previous = await client.getCellLiveNoCache({txHash:prior.transactionHash,index:prior.index},true,true);
  assert.equal(previous?.cellOutput.type?.hash(),prior.typeHash);
  assert.equal(ccc.hashCkb(previous.outputData),prior.dataHash);
  const query = {script:wallet,scriptType:"lock",scriptSearchMode:"exact",withData:true,
    filter:{scriptLenRange:[0,1],outputDataLenRange:[0,1]}};
  const {cells} = await client.findCellsPagedNoCache(query,"asc",128);
  assert(cells.length<128 && cells.every(c=>c.cellOutput.lock.eq(wallet) && !c.cellOutput.type && c.outputData==="0x"));
  const available = cells.reduce((n,c)=>n+c.cellOutput.capacity,0n);
  console.log({network:qa.network, address, capacity:ccc.fixedPointToString(capacity),
    plainBalance:ccc.fixedPointToString(available), previousCodeLive:true, independent:false});
} else {
  assert(/^0x[0-9a-f]{64}$/.test(hash) && hash!==prior.transactionHash, "Expected a new Testnet transaction hash.");
  const {transaction:tx,blockNumber} = await confirmed(hash);
  assert((await client.getTipHeader()).number >= blockNumber+5n, "Wait for six confirmations.");
  assert(tx.inputs.length>0 && tx.inputs.length<=100 && tx.outputs.length>0 && tx.outputs.length<=2);
  const live = await client.getCellLiveNoCache({txHash:hash,index:0},true,true);
  assert(live && live.cellOutput.eq(tx.outputs[0]) && live.outputData===tx.outputsData[0]);
  const {type,lock} = live.cellOutput;
  assert(lock.eq(wallet) && live.cellOutput.capacity===capacity && type?.hashType==="type" && type.codeHash===typeId);
  assert(type.args===ccc.hashTypeId(tx.inputs[0],0) && type.hash()!==prior.typeHash);
  assert.equal(ccc.hashCkb(live.outputData),prior.dataHash);
  assert.equal(ccc.bytesFrom(live.outputData).length,prior.contractSize);
  if (tx.outputs[1]) assert(!tx.outputs[1].type && tx.outputs[1].lock.eq(wallet) && tx.outputsData[1]==="0x");
  let paid=0n;
  for (const {previousOutput:p} of tx.inputs) {
    const {transaction:parent}=await confirmed(p.txHash);
    const input=parent.outputs[Number(p.index)];
    assert(input?.lock.eq(wallet) && !input.type && parent.outputsData[Number(p.index)]==="0x",
      "Only plain capacity inputs from the approved deployment wallet are allowed.");
    paid+=input.capacity;
  }
  const fee=paid-tx.getOutputsCapacity();
  assert(fee>0n && fee<=ccc.fixedPointFrom(1));
  const independent={typeHash:type.hash(),transactionHash:hash,index:"0x0",dataHash:prior.dataHash,contractSize:prior.contractSize};
  if(release.independent) assert.deepEqual(release.independent,independent);
  console.log(JSON.stringify({independent},null,2));
}
