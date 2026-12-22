import type { ccc } from "@ckb-ccc/connector-react";
import type { QuestDataLike } from "ssri-ckboost/types";
import type { ContributorProtocol } from "../contributor-data";
import { loadContributorStats } from "../contributor-stats";
import { buildReviewQueue, type ReviewSubmission } from "../submission-review";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{hexFrom:(value:unknown)=>value}}));
jest.mock("@/lib/ckb/user-cells",()=>({isUserCellConnectedToProtocol:(cell:{protocol:string},protocol:string)=>cell.protocol===protocol,extractTypeIdFromUserCell:(cell:{id:string})=>cell.id,parseUserData:(cell:{records:unknown[]})=>({submission_records:cell.records})}));
const hash=(letter:string)=>`0x${letter.repeat(64)}`;
const record=(campaign:string,quest:number)=>({campaign_type_id:campaign,quest_id:quest});
function client(cells:unknown[]){return{async*findCells(){for(const cell of cells)yield cell;}} as unknown as ccc.Client;}
const protocolCell={cellOutput:{type:{hash:()=>hash("a")}}} as unknown as ccc.Cell;
const protocol={protocol_config:{script_code_hashes:{ckb_boost_user_type_code_hash:hash("e")}}} as unknown as ContributorProtocol;
describe("campaign contributor totals",()=>{
  it("counts distinct contributors and current per-quest responses without inflating edits",async()=>{
    const counts=await loadContributorStats(client([
      {id:hash("b"),protocol:hash("a"),records:[record(hash("c"),1),record(hash("c"),1)]},
      {id:hash("b"),protocol:hash("a"),records:[record(hash("c"),1)]},
      {id:hash("d"),protocol:hash("a"),records:[record(hash("c"),1),record(hash("c"),2),record(hash("c"),99),record(hash("f"),1)]},
      {id:hash("f"),protocol:hash("f"),records:[record(hash("c"),1)]},
    ]),protocolCell,protocol,hash("c"),[1,2],()=>false);
    expect(counts).toEqual({participants:2,submissions:3});
  });
  it("matches the review queue as a third contributor joins and a pending answer is withdrawn and resubmitted", async () => {
    const campaign = hash("c");
    const approved = hash("b"), pending = hash("d"), newcomer = hash("e");
    const quest: QuestDataLike = {
      quest_id: 1, accepted_submission_user_type_ids: [approved], sub_tasks: [],
      metadata: {title: "Quest 1", short_description: "", long_description: "", requirements: "", difficulty: 1, time_estimate: 1},
      rewards_on_completion: [], points: 1, status: 0, completion_count: 1, completion_deadline: 0,
    };
    const answer = (userTypeId: string, time: number): ReviewSubmission => ({
      ...record(campaign, 1), userTypeId, submission_timestamp: time, submission_content: "Answer " + time,
    });
    const first = answer(approved, 1), original = answer(pending, 2), late = answer(newcomer, 3);
    const edited = answer(pending, 4), resubmitted = answer(pending, 5);
    const snapshots = [
      {responses: [first, original], count: 2, latest: original},
      {responses: [first, edited, original, late], count: 3, latest: edited},
      {responses: [first, late], count: 2, latest: undefined},
      {responses: [first, late, resubmitted], count: 3, latest: resubmitted},
    ];
    for (const {responses, count, latest} of snapshots) {
      // Review receives a scoped queue. The public scan must filter unrelated cells and records itself.
      const queue = buildReviewQueue([quest], new Map([[1, responses]]));
      const cells = [approved, pending, newcomer].map(id => ({
        id, protocol: hash("a"),
        records: [...responses.filter(row => row.userTypeId === id), record(hash("f"), 1)],
      }));
      const counts = await loadContributorStats(client([
        ...cells, {id: hash("9"), protocol: hash("8"), records: [record(campaign, 1)]},
      ]), protocolCell, protocol, campaign, [1], () => false);
      expect(counts).toEqual({participants: count, submissions: count});
      expect(queue.totals).toEqual({...counts, approved: 1, pending: count - 1});
      expect(queue.byQuest.get(1)?.find(row => row.userTypeId === pending)?.submission_content)
        .toBe(latest?.submission_content);
    }
  });
  it("does not publish partial totals after the campaign request is cancelled",async()=>{
    await expect(loadContributorStats(client([{id:hash("b"),protocol:hash("a"),records:[]}]),protocolCell,protocol,hash("c"),[1],()=>true)).rejects.toThrow("cancelled");
  });
});
