// Offline VM fixtures only. This fixed public test key has no relation to a live wallet.
const fs=require('node:fs');const c=require('../../../dapp/node_modules/@ckb-ccc/core');const{Wallet}=require('../../../dapp/node_modules/ethers');
(async()=>{
 const input=JSON.parse(fs.readFileSync(0,'utf8')),client=new c.ClientPublicTestnet();
 const wallet=new Wallet('0x'+'11'.repeat(32));
 const cells=new Map(input.cells.map(value=>{const cell=c.Cell.from({outPoint:c.OutPoint.fromBytes(value.outPoint),cellOutput:c.CellOutput.fromBytes(value.cellOutput),outputData:value.outputData});return [c.hexFrom(cell.outPoint.toBytes()),cell];}));
 client.getCell=async point=>{const cell=cells.get(c.hexFrom(c.OutPoint.from(point).toBytes()));if(!cell)throw Error('Unknown synthetic input');return cell;};
 client.getCellLive=client.getCell;client.getCellLiveNoCache=client.getCell;
 // A VM signature must never consult a public RPC or reach a broadcast method.
 client.request=async()=>{throw Error('Offline fixture forbids RPC');};client.sendTransaction=client.request;client.sendTransactionNoCache=client.request;
 class SyntheticSigner extends c.SignerEvm{async getEvmAccount(){return wallet.address;}async signMessageRaw(message){return wallet.signMessage(message);}}
 const signed=await new SyntheticSigner(client).signOnlyTransaction(c.Transaction.fromBytes(input.transaction));
 process.stdout.write(c.hexFrom(signed.toBytes()));
})().catch(error=>{process.stderr.write(String(error.stack||error));process.exitCode=1;});
