import React from "react";
import {fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider,hashKey} from "@tanstack/react-query";
import {ccc} from "@ckb-ccc/connector-react";
import {ConnectedTypeID,UserData} from "ssri-ckboost/types";
import {ProfilePage} from "../profile-page";
import {RevampThemeProvider} from "../theme";
import {readProfileCampaigns,readProfileIdentity,readProfilePoints,readProfileRewards} from "@/lib/revamp/profile-model";
import {readProfileBadges} from "@/lib/revamp/profile-badges";
import {readProfileWinnerBonuses} from "@/lib/revamp/profile-winner-bonuses";
import {readWinnerClaimHistory} from "@/lib/revamp/profile-winner-history";

let mockSigner:ccc.Signer,mockClient:ccc.Client,mockProtocol:ccc.Cell;
const mockOpen=jest.fn(),mockRefresh=jest.fn().mockResolvedValue(undefined),mockSignerInfo={};
jest.mock("next/navigation",()=>({usePathname:()=>"/revamp/profile"}));
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useSigner:()=>mockSigner,useCcc:()=>({client:mockClient,signerInfo:mockSignerInfo,open:mockOpen})}}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>({protocolCell:mockProtocol,isLoading:false,error:null,refreshProtocolData:mockRefresh})}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({confirmationTarget:0,activeCount:0})}));
jest.mock("@/lib/ckb/current-deployment",()=>({...jest.requireActual("@/lib/ckb/current-deployment"),currentDeployment:{getCurrentNetwork:()=>"testnet"}}));
jest.mock("@/lib/revamp/discovery-read-client",()=>({getDiscoveryReadClient:()=>mockClient}));
jest.mock("@/lib/revamp/profile-model",()=>({...jest.requireActual("@/lib/revamp/profile-model"),readProfileIdentity:jest.fn(),readProfilePoints:jest.fn(),readProfileCampaigns:jest.fn(),readProfileRewards:jest.fn()}));
jest.mock("@/lib/revamp/profile-badges",()=>({...jest.requireActual("@/lib/revamp/profile-badges"),readProfileBadges:jest.fn()}));
jest.mock("@/lib/revamp/use-profile-tip-grants",()=>({useProfileTipGrants:()=>({onTabChange:jest.fn()})}));
jest.mock("@/lib/revamp/profile-task-history",()=>({readTaskClaimHistory:async()=>[]}));
jest.mock("@/lib/revamp/profile-winner-history",()=>({readWinnerClaimHistory:jest.fn(async()=>[])}));
jest.mock("../reward-workflow-qaudt",()=>({
  RewardWorkflowQaudt: ({inlineClaim}:{inlineClaim:{onConfirmed:()=>void}}) =>
    <button onClick={inlineClaim.onConfirmed}>Confirm winner bonus</button>,
}));
jest.mock("@/lib/revamp/profile-task-rewards",()=>({...jest.requireActual("@/lib/revamp/profile-task-rewards"), readTaskRewards:async()=>[]}));
jest.mock("@/lib/revamp/profile-winner-bonuses",()=>({readProfileWinnerBonuses:jest.fn()}));

// Actual public bytes from the verified 2026-12-01T16:40 grant audit.
// This portable offline fixture asserts no current chain state or new claim.
const snapshot={
  "protocol": {
    "outPoint": {
      "txHash": "0xacbd7f4a36ffd4943de65f6bf89102f8f0637ee3fa87fa649330ec69191a01cd",
      "index": "0x0"
    },
    "cellOutput": {
      "capacity": "92200000000",
      "lock": {
        "codeHash": "0xe91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd28815",
        "hashType": "type",
        "args": "0x4c0000000c0000002c000000f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b2451924eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"
      },
      "type": {
        "codeHash": "0x53769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fa",
        "hashType": "type",
        "args": "0x53a5053bed009ff6bcfe2762b5c186fdbbffa215cde85868c7becb501f0ef462"
      }
    },
    "outputData": "0x930200001c00000040000000440000008c000000ff00000007010000010000008a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad3200000000480000000c000000400000000300000000e876481700000000000000000000000088526a7400000000000000000000000010a5d4e80000000000000000000000008d27000000000073000000080000006b0000001c0000003c0000004c00000062000000660000006a0000005538b22a20cabb3e33634a339d1ecbeb9557a00b73a6d81fba9eab957a8f711c0c0000005141204f7267616e697a657212000000427573696e65737320666c6f7720746573740000000004000000004d130d6b000000008c010000180000003c00000070010000780100008801000001000000f3da4d6310b03c2c62f3ce5d6b1573da3432549b7e2faa78d84e4a6e7b245192340100002c0000004c0000006c0000008c000000ac000000cc000000ec0000000c0100002c0100003001000053769be2ed1d09a9da7c1d71488347449bb76f1212068f7e366939d0d5fd59fae91b5a78463c293318331c21d372e031eb9ffad87b379fbe0563222fcdd288159004d12f500e558df19c14e08907e014dbfc50ae249500bb5c389f883a1487d202d6e4938526bcdc5a692f2f2f8a79373beb76b7e7b7588b34a3861fe0219707ecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2cfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5ebd7ab8605983bf0e85ad027649cede7033891a64dda60edc56e75487970942377130876c4a85364fc964fd5677632b6c174d10bcd3bc9ab8323d66f709c99f98040000000400000000000000000000000000000000000000000000000000000000000000",
    "dataHash": "0x1ca2f3c730a743fda3f2f7e2d26645f4bcf35011e31318b10bb86d782b1d28eb"
  },
  "user": {
    "outPoint": {
      "txHash": "0xaf0ed69c3dc2cfbf3739b2aa9957058c89f28a31ddd8bec35c4df333a422ef91",
      "index": "0x0"
    },
    "cellOutput": {
      "capacity": "65200000000",
      "lock": {
        "codeHash": "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
        "hashType": "type",
        "args": "0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"
      },
      "type": {
        "codeHash": "0xecc4b989dc3bfc2f80e22226d14b4b04257e8f4bf3d8298f80619b798e12cb2c",
        "hashType": "type",
        "args": "0x4c0000000c0000002c000000b79cec80984809b30f771d3367126a234e490346041170c8907da0553761d3704eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"
      }
    },
    "outputData": "0xe00100001c0000003c0000004c000000540000006a010000d8010000200000000c0000001c00000000000000000000000000000000000000000000000000000000000000000000000000000094c932f8a101000016010000080000000e010000140000003400000038000000400000008a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad320100000093c932f8a1010000ca0000006e6576656e74317179323877756d6e3867686a37756e39643373686a746e7976396b6832756577643968737a396e687764656e3574653077666a6b63637465396563387936746476396b7a756d6e397773713332616d6e7776617a37746d6a76346b787a376677646568687861726a396568783261717070346d68787565363975686b756d6d6e39656b78376d71717970643468666737326d777966303579633237307566376436617063307966746675676c68736c306a74396330387076617271736777383379656e6e00000008000000620000007b226b696e64223a22646973706c61795f6e616d65222c2276657273696f6e223a312c22637265617465644174223a313739353136353231363030382c227061796c6f6164223a7b2276616c7565223a22514120436f6e7472696275746f72227d7d0000000000000000",
    "dataHash": "0xa9eabf5f818c88c1576eb76ae080c1f5d937549385df50eed542ad096e958c56"
  },
  "points": [
    {
      "outPoint": {
        "txHash": "0xe9c31067e06bc11d3a63f1b1c2a40e4eb3f8010307c327dbe6df62efe162dbab",
        "index": "0x1"
      },
      "cellOutput": {
        "capacity": "14400000000",
        "lock": {
          "codeHash": "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
          "hashType": "type",
          "args": "0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"
        },
        "type": {
          "codeHash": "0xfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e",
          "hashType": "type",
          "args": "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"
        }
      },
      "outputData": "0x01000000000000000000000000000000",
      "dataHash": "0xc9ee009a4b9c871847f37f19735db7af5c2f58e75d3b058fad14e4ebc54d53e0"
    },
    {
      "outPoint": {
        "txHash": "0x916e42f95b4dce423687a4301193c1dbe68279a662c06f047bd7ca1f1979bc7f",
        "index": "0x0"
      },
      "cellOutput": {
        "capacity": "14400000000",
        "lock": {
          "codeHash": "0xf329effd1c475a2978453c8600e1eaf0bc2087ee093c3ee64cc96ec6847752cb",
          "hashType": "type",
          "args": "0x121eed0a14e8cc8d5f81e2a82abc4e8f70bc772d4400"
        },
        "type": {
          "codeHash": "0xfcb4b762e3222b603771811b8abe6b054a480a0f5d8011fd9fff266d72189a5e",
          "hashType": "type",
          "args": "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034"
        }
      },
      "outputData": "0x02000000000000000000000000000000",
      "dataHash": "0x12e8c6bb2664edf1ee7e1a56d9354972b34fb785564e7dcd594673e672de68cc"
    }
  ]
};

class RenderingBoundary extends React.Component<{children:React.ReactNode;onError:(error:Error)=>void},{error:Error|null}> {
  state:{error:Error|null}={error:null};
  static getDerivedStateFromError(error:Error){return {error};}
  componentDidCatch(error:Error){this.props.onError(error);}
  render(){return this.state.error?<p role="alert">Profile rendering failed: {this.state.error.message}</p>:this.props.children;}
}

it.each([[false,false],[true,false],[true,true]])("opens Account 2's rewards without signing and limits winner reads to approved QA participation (isolated QA %s, winner %s)",async (isolated,winner)=>{
  jest.clearAllMocks();
  mockProtocol=ccc.Cell.from(snapshot.protocol);
  const userCell=ccc.Cell.from(snapshot.user),user=UserData.decode(userCell.outputData),pointCells=snapshot.points.map(value=>ccc.Cell.from(value));
  const sign=jest.fn(),send=jest.fn(),broadcast=jest.fn();
  mockClient={addressPrefix:"ckt",findCells:jest.fn(async function*(){yield* pointCells;}),sendTransaction:broadcast} as unknown as ccc.Client;
  const address=ccc.Address.fromScript(userCell.cellOutput.lock,mockClient);
  mockSigner={client:mockClient,getRecommendedAddressObj:jest.fn().mockResolvedValue(address),signTransaction:sign,sendTransaction:send} as unknown as ccc.Signer;
  jest.mocked(readProfileIdentity).mockResolvedValue({address:address.toString(),lockHash:address.script.hash(),userTypeId:ccc.hexFrom(ConnectedTypeID.decode(userCell.cellOutput.type!.args).type_id),displayName:"QA Contributor",lastActiveAt:Number(user.last_activity_timestamp),verifiedTelegram:false,userCell,user});
  jest.mocked(readProfilePoints).mockResolvedValue(3n);
  const campaign={id:"0x8a05055c554cc72ffbd47473116caef14956b2972913d83736fec1fc909bad32",title:"CKBoost QA Organizer 2026-11-20",questsSubmitted:1,pointsEarned:1n};
  const historical={...campaign,id:"0x"+"33".repeat(32),title:"Historical submission",pointsEarned:0n};
  jest.mocked(readProfileCampaigns).mockResolvedValue({participated:[historical,campaign],created:[],activities:[],reviewerAssigned:false,approvedPoints:1n});
  jest.mocked(readProfileWinnerBonuses).mockResolvedValue({bonuses:[],incomplete:false});
  if(winner) jest.mocked(readProfileWinnerBonuses).mockResolvedValueOnce({bonuses:[{
    id:campaign.id,title:campaign.title,rank:1,native:0n,points:1n,qaudt:0n,pending:false,
    href:"/revamp/rewards/qa/"+campaign.id+"/token-claims?asset=points",
  }],incomplete:false});
  jest.mocked(readProfileRewards).mockResolvedValue([{id:"points-tip-two",campaignId:null,campaignTitle:"Points received",amount:2n,transactionHash:"0x916e42f95b4dce423687a4301193c1dbe68279a662c06f047bd7ca1f1979bc7f",explorerUrl:null,occurredAt:1796142960852}]);
  jest.mocked(readProfileBadges).mockImplementation(jest.requireActual("@/lib/revamp/profile-badges").readProfileBadges);
  const queryClient=new QueryClient({defaultOptions:{queries:{retry:false,retryDelay:0,gcTime:0}}}),renderFailure=jest.fn();
  const previous = process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
  process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA = isolated ? "1" : "0";
  const view=render(<QueryClientProvider client={queryClient}><RevampThemeProvider><RenderingBoundary onError={renderFailure}><ProfilePage /></RenderingBoundary></RevampThemeProvider></QueryClientProvider>);
  try{
    expect(userCell.outPoint.index).toBe(0n);
    await waitFor(()=>expect(screen.getByRole("heading",{name:"QA Contributor"})).toBeInTheDocument());
    await waitFor(()=>expect(screen.getByLabelText("Total points: 3")).toBeInTheDocument());
    await waitFor(()=>expect(screen.getByText("No badges are configured for this protocol yet.")).toBeInTheDocument());
    await waitFor(()=>expect(screen.getByRole("table",{name:"Participated campaigns"})).toBeInTheDocument());
    expect(screen.getByRole("heading",{name:"My profile"})).toBeInTheDocument();
    expect(screen.getByText(address.toString())).toBeInTheDocument();
    expect(readProfileCampaigns).toHaveBeenCalledWith(expect.objectContaining({protocolHash:"0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034",lockHash:"0x36495d2ce662042a50ff73e1be89227fa05ea044d84b954041e119d4a11e338b"}),expect.objectContaining({userCell}),expect.anything());
    expect(readProfileRewards).not.toHaveBeenCalled();
    expect(readProfileWinnerBonuses).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab",{name:"Rewards"}));
    await waitFor(()=>expect(screen.getByText("+2 Points")).toBeInTheDocument());
    expect(screen.getByRole("tab",{name:/^Rewards/})).toHaveAttribute("aria-selected","true");
    expect(screen.getByText("Points received")).toBeInTheDocument();
    if(isolated){
      if(winner) await screen.findByText("Winner bonus · 1st place");
      else await screen.findByText(/caught up with your task rewards and winner bonuses/);
      expect(readProfileWinnerBonuses).toHaveBeenCalledTimes(1);
      expect(readProfileWinnerBonuses).toHaveBeenCalledWith(mockSigner,expect.objectContaining({lockHash:address.script.hash()}),
        ccc.hexFrom(ConnectedTypeID.decode(userCell.cellOutput.type!.args).type_id),[campaign.id],expect.any(Function));
      expect(screen.queryByRole("link",{name:"Manage reward claims"})).toBeNull();
      if(winner){
        fireEvent.click(screen.getByRole("button",{name:"Claim all"}));
        const confirm=await screen.findByRole("button",{name:"Confirm winner bonus"});
        expect(readWinnerClaimHistory).toHaveBeenCalledTimes(1);
        jest.mocked(readProfilePoints).mockResolvedValue(4n);
        fireEvent.click(confirm);
        await screen.findByText(/caught up with your task rewards and winner bonuses/);
        await screen.findByLabelText("Total points: 4");
        expect(readWinnerClaimHistory).toHaveBeenCalledTimes(2);
        expect(readProfileRewards).toHaveBeenCalledTimes(2);
      }
    }else{
      expect(screen.getByRole("link",{name:"Manage reward claims"})).toHaveAttribute("href","/profile");
      expect(readProfileWinnerBonuses).not.toHaveBeenCalled();
    }
    expect(screen.getByLabelText(winner ? "Total points: 4" : "Total points: 3")).toBeInTheDocument();
    expect(renderFailure).not.toHaveBeenCalled();
    for(const query of queryClient.getQueryCache().getAll())expect(()=>hashKey(query.queryKey)).not.toThrow();
    expect(sign).not.toHaveBeenCalled();expect(send).not.toHaveBeenCalled();expect(broadcast).not.toHaveBeenCalled();expect(mockOpen).not.toHaveBeenCalled();
  }finally{
    view.unmount();queryClient.clear();
    if(previous===undefined)delete process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA;
    else process.env.NEXT_PUBLIC_CKBOOST_ISOLATED_QA=previous;
  }
});
