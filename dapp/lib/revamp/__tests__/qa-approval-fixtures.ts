import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID, ProtocolData} from "ssri-ckboost/types";
import {makeProfileReadScope} from "../profile-model";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "../reward-qa-scope";
import {adminCampaignApprovalFixture} from "./admin-campaigns-fixtures";

// Public R138 transaction, serialized without witnesses. Its raw hash, protocol
// at :0 and plain change at :1 remain independently reproducible offline.
const parentBytes =
  "0x8c0700000c000000880700007c0700001c00000020000000dd000000e10000003d0100009a0200000000000005000000131dd30a2a21" +
  "722c39229421668bebc661b65bffccded3c8de95f66a633aae8300000000005de6b0a6e3b551e875093b9eab81a0ba49370bcca706623b" +
  "2e33a96a72fa7eba00000000004f2a52c1a83b956c8bfa04b5216fb2b70831547f68ad6f9e3d929c8d36e380cd0000000000f8de3bb47d" +
  "055cdf460d93a2a6e1b05f7432f9777c8c474abf4eec1d4aee5d370000000001ec18bf0d857c981c3d1f4e17999b9b90c484b303378e94" +
  "de1a57b0872f5d46020000000000000000000200000000000000000000005b0cb77c856420c24ba84070b9b0baeed5d63a23148c0dc065" +
  "2e09155de03c88000000000000000000000000553e10524e7044caaa394880a236eab67da6dda9e67d409fde2e10301dbc7b8b01000000" +
  "5d0100000c000000fa000000ee00000010000000180000009900000000042de02000000081000000100000003000000031000000e91b5a" +
  "78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815014c0000004c0000000c0000002c000000f3da4d6310b03c2c62" +
  "f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b2451924eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034" +
  "5500000010000000300000003100000053769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa012000000053a5" +
  "053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462630000001000000018000000630000004c6dd4a1030000004b" +
  "000000100000003000000031000000f329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb01160000001270de" +
  "01d042a23bfab1dc06375138b48ea03d006900e20400000c000000de040000ce040000ce0400001c0000006001000064010000ac010000" +
  "c1020000c90200000a0000008a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad3213ae74f60d1590eec6c026" +
  "d8ac10fd249a91e15031ff7db74dacd3143c601feaff295d5a660349f418520e155912226932d7d7da7e7b8950e49815557e2c4dd45d1d" +
  "f7ea1503eb78ab20495301080c0813318b7a7bcb40ff04f53dff6e014c2b60179e17a32f4647900e38c67265e35b7466b9754bad0bf3f3" +
  "7e81e6a0b22755a8fc05983197b3a48a0cee3faa4dca28c22d329f161a20a798d1479faa9be39a71ac3d20e8c2c3cf9e4935ebb1863739" +
  "d2183e753fb3d110edc2f96f0aa9d5220c96d00224d5a9a0c46ae923707544a3fc6dd42a0eb37b705f45ed0a59b79ac1168986c48725de" +
  "dba0318f36b507369cabd99b366c55c1d41d48e57ef1e1ec3e8206ed74ae944757b9cef7e30929614defaebe3994bb7ba34f09413326b2" +
  "397000000000480000000c000000400000000300000000e876481700000000000000000000000088526a74000000000000000000000000" +
  "10a5d4e80000000000000000000000008d27000000000015010000100000007b000000c80000006b0000001c0000003c0000004c000000" +
  "62000000660000006a0000005538b22a20cabb3e33634a339d1ecbeb9557a00b73a6d81fba9eab957a8f711c0c0000005141204f726761" +
  "6e697a657212000000427573696e65737320666c6f7720746573740000000004000000004d0000001c0000003c00000040000000440000" +
  "00480000004c000000fe1b4fb7a8166ec88a374f8ce32ee841251d993e294c1769b8742f29162923350000000000000000000000000400" +
  "0000004d0000001c0000003c0000004000000044000000480000004c000000779b8871470faacac1871fcc382a348c5efe6c30c3f19b74" +
  "a5735b82c51fc83400000000000000000000000004000000002ac3266b0000000005020000180000003c000000c9010000d1010000e101" +
  "000001000000f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b2451928d0100002c0000004c0000006c0000008c" +
  "000000ac000000cc000000ec0000000c0100002c0100008901000053769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0" +
  "d5fd59fae91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd288159004d12f500e558df19c14e08907e014dbfc50" +
  "ae249500bb5c389f883a1487d202d6e4938526bcdc5a692f2f2f8a79373beb76b7e7b7588b34a3861fe0219707ecc4b989dc3bfc2f80e2" +
  "2226d14b4b04257e8f4bf3d8298f80619b798e12cb2cfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5ebd" +
  "7ab8605983bf0e85ad027649cede7033891a64dda60edc56e75487970942377130876c4a85364fc964fd5677632b6c174d10bcd3bc9ab8" +
  "323d66f709c99f985d000000080000005500000010000000300000003100000025c29dc317811a6f6f3985a7a9ebc4838bd388d19d0fee" +
  "ecf0bcd60f6c0975bb0120000000f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192040000000000000000" +
  "000000000000000000000000000000000000000100000093659d32bbee9960bf3449f66c6eb23f8a050262355efbc6733d27242e5d3a1e" +
  "0000000004000000";

export function qaApprovalFixture() {
  const f = adminCampaignApprovalFixture();
  const parent = ccc.Transaction.fromBytes(parentBytes as ccc.Hex);
  const cell = (index:number) => ccc.Cell.from({outPoint:{txHash:parent.hash(),index},
    cellOutput:parent.outputs[index],outputData:parent.outputsData[index]});
  const protocolCell=cell(0), actorCell=cell(1), lock=actorCell.cellOutput.lock;
  const runtime={
    network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL},adminRegistry:{typeScript:lock},
    rpcUrl:"https://testnet.ckbapp.dev/",revisionHash:"0x84c87f15bb874c15a8f0596823ad835238cbd861b746da2b9b0fbf0b5c6b3b44",
    current:{testnet:{ckboostProtocolLock:{dataHash:"0x5e5df69eec8e7874d049ee64816bd8ffb859d3cfcd46e06bf52448216c89bb5e"},
      ckboostProtocolType:{dataHash:"0x898cf68d889645a7aae925623273a2490e1506dd1fa37a62732f07270fdb4bfc"}}}
  };
  const client=Object.assign(f.client,{url:runtime.rpcUrl});
  const address=ccc.Address.fromScript(lock,client);
  const scope=makeProfileReadScope(client,protocolCell,address,"testnet");
  const campaignId="0xa299308e0c40311723fd5dfa797f36a66e955f8a8cd49b20fddb2a14c35ed7cb" as ccc.Hex;
  const campaignCell=f.campaignCell.clone();
  const connected=(type_id:ccc.Hex)=>ccc.hexFrom(ConnectedTypeID.encode({type_id,connected_key:scope.protocolHash}));
  const codes=scope.protocol.protocol_config.script_code_hashes;
  campaignCell.cellOutput.type!.codeHash=ccc.hexFrom(codes.ckb_boost_campaign_type_code_hash);
  campaignCell.cellOutput.type!.args=connected(campaignId);
  campaignCell.cellOutput.lock.codeHash=ccc.hexFrom(codes.ckb_boost_protocol_lock_code_hash);
  campaignCell.cellOutput.lock.args=connected(f.targetLock.hash());
  const campaign={...f.campaign,cell:campaignCell,id:campaignId};
  const approved=ProtocolData.decode(protocolCell.outputData);
  approved.campaigns_approved.push(campaignId);
  approved.last_updated=BigInt(Math.floor(f.now/1000));
  const transaction=(data=approved)=>ccc.Transaction.from({
    inputs:[{previousOutput:protocolCell.outPoint},{previousOutput:actorCell.outPoint}],
    cellDeps:[{depType:"code",outPoint:campaign.cell.outPoint}],
    outputs:[{...protocolCell.cellOutput,capacity:144400000000n},{capacity:12399912056n,lock}],
    outputsData:[ccc.hexFrom(ProtocolData.encode(data)),"0x"],
  });
  const registry=ccc.Cell.from({outPoint:{txHash:f.actorCell.outPoint.txHash,index:0},
    cellOutput:{capacity:100000000000n,lock,type:lock},outputData:"0x"});
  const live=jest.fn(async (p:ccc.OutPointLike)=>[registry,actorCell,protocolCell].find(c=>c.outPoint.eq(p)));
  client.getCellLiveNoCache=live;
  client.estimateCycles=jest.fn().mockResolvedValue(10000n);
  const parents=new Map<string,ccc.ClientTransactionResponse>([[parent.hash(),{
    transaction:parent,status:"committed",blockNumber:1n} as ccc.ClientTransactionResponse]]);
  return {...f,client,address,lock,scope,protocolCell,actorCell,approved,campaign,campaignId,campaignCell,
    transaction,parents,runtime,live,registry};
}
