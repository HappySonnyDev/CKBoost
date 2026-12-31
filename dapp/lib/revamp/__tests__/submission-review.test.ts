import type { QuestDataLike, UserDataLike } from "ssri-ckboost/types";
import { buildReviewExport, buildReviewQueue, escapeReviewCsvCell, getScopedReviewCounts, reconcileReviewSelection, resolveReviewQuestContent, reviewContributorName, type ReviewSubmission } from "../submission-review";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));

const campaignTypeId = `0x${"cc".repeat(32)}`;
const quest = (id: number, accepted: string[] = []): QuestDataLike => ({
  quest_id: id, accepted_submission_user_type_ids: accepted, sub_tasks: [],
  metadata: {title: `Quest ${id}`, short_description: "", long_description: "", requirements: "", difficulty: 1, time_estimate: 1},
  rewards_on_completion: [], points: 1, status: 0, completion_count: 0, completion_deadline: 0,
});
const submission = (id: string, questId: number, time: number, content = "Response"): ReviewSubmission => ({userTypeId: id, campaign_type_id: campaignTypeId, quest_id: questId, submission_timestamp: time, submission_content: content});
const user = (name: string): UserDataLike => ({
  verification_data: {telegram_personal_chat_id: 0, identity_verification_data: JSON.stringify({name, email: "private@example.test"})},
  total_points_earned: 0, last_activity_timestamp: 0, submission_records: [], profile_data: [], last_bonus_streak_at: 0,
});

it.each(["csv", "markdown"] as const)("uses the reviewed profile name or short user ID in %s", async format => {
  const record = (value:string, createdAt:number) => new TextEncoder().encode(JSON.stringify({
    kind:"display_name", version:1, createdAt, payload:{value},
  }));
  const named = {...user("Previous identity"), profile_data:[record("Yuqi",2),record("Old profile",1)]};
  const other = "0x" + "ab".repeat(32);
  const selected = quest(1, ["0xaa", other]);
  const rows = buildReviewQueue([selected], new Map([[1, [submission("0xaa",1,100), submission(other,1,200)]]])).byQuest.get(1)!;
  const result = await buildReviewExport({format, campaignTitle:"QA", campaignTypeId, quest:selected, rows,
    userDetails:new Map([["0xaa",named]])});
  expect(result.content).toContain("Yuqi");
  expect(result.content).toContain("0xabababab…abababab");
  expect(result.content).toContain(other);
  expect(result.content).not.toMatch(/Previous identity|Old profile|private@example|Anonymous/);
});

it.each(["csv", "markdown"] as const)("keeps %s wallet labels and IDs independent of list and detail widths", async format => {
  const walletAddress = "ckt1qgj7vtvq9" + "a".repeat(48) + "ssjkuyw6g8gu";
  const userTypeId = "0x" + "12".repeat(32);
  const selected = quest(1);
  const row = {...submission(userTypeId, 1, 100), walletAddress};
  const rows = buildReviewQueue([selected], new Map([[1, [row]]])).byQuest.get(1)!;
  expect(reviewContributorName(userTypeId, undefined, walletAddress, "queue")).toBe("ckt1qgj7v…yw6g8gu");
  expect(reviewContributorName(userTypeId, undefined, walletAddress, "detail")).toBe("ckt1qgj7vtvq9…ssjkuyw6g8gu");
  const result = await buildReviewExport({format, campaignTitle: "QA", campaignTypeId, quest: selected, rows, userDetails: new Map()});
  expect(result.content).toContain("ckt1…g8gu");
  expect(result.content).toContain(userTypeId);
  expect(result.content).not.toContain("ckt1qgj7v");
});

describe("submission review queue", () => {
  it("counts current contributor/quest responses once and keeps campaign totals independent of filters", () => {
    const queue = buildReviewQueue([quest(0), quest(1, ["0xAA"])], new Map([
      [0, [submission("0xAA", 0, 100), submission("0xaa", 0, 200, "Edited"), submission("0xbb", 0, 300)]],
      [1, [submission("0xaa", 1, 100)]],
    ]));
    expect(queue.totals).toEqual({participants: 2, submissions: 3, pending: 2, approved: 1});
    expect(queue.byQuest.get(0)?.[0].submission_content).toBe("Edited");
    expect(getScopedReviewCounts(queue, "0")).toEqual({pending: 2, approved: 0});
    expect(getScopedReviewCounts(queue, "1")).toEqual({pending: 0, approved: 1});
    expect(queue.totals.submissions).toBe(3);
  });

  it("preserves a visible selected contributor after refresh and selects the first remaining row otherwise", () => {
    const rows = buildReviewQueue([quest(1)], new Map([[1, [submission("0xaa", 1, 100), submission("0xbb", 1, 200)]]])).byQuest.get(1)!;
    expect(reconcileReviewSelection(rows, "1:0xbb")).toBe("1:0xbb");
    expect(reconcileReviewSelection(rows.slice(0, 1), "1:0xbb")).toBe("1:0xaa");
    expect(reconcileReviewSelection([], "1:0xaa")).toBeNull();
  });

  it("quotes CSV delimiters/newlines and neutralizes spreadsheet formulas", () => {
    expect(escapeReviewCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(escapeReviewCsvCell(" =SUM(A1:A2)")).toBe('"\' =SUM(A1:A2)"');
  });

  it("exports the complete selected quest across both statuses and preserves long responses", async () => {
    const longText = "long response ".repeat(3000);
    const selectedQuest = quest(1, ["0xbb"]);
    const queue = buildReviewQueue([selectedQuest], new Map([[1, [submission("0xaa", 1, 100, longText), submission("0xbb", 1, 200, "Accepted response")]]]));
    const exported = await buildReviewExport({format: "csv", campaignTitle: "Campaign", campaignTypeId, quest: selectedQuest, rows: queue.byQuest.get(1)!, userDetails: new Map()});
    expect(exported.content.includes(longText.trim())).toBe(true);
    expect(exported.content).toContain("Pending review");
    expect(exported.content).toContain("Approved");
    expect(exported.filename).toBe("Campaign-quest-1-submissions.csv");
  });

  it("keeps the row when a uint64 timestamp is outside the JS date range", async () => {
    const selected = quest(0);
    const queue = buildReviewQueue([selected], new Map([[0, [submission("0xaa", 0, Number(2n ** 64n - 1n))]]]));
    const result = await buildReviewExport({format: "markdown", campaignTitle: "Campaign", campaignTypeId, quest: selected, rows: queue.byQuest.get(0)!, userDetails: new Map()});
    expect(result.content).toContain("Submitted at (UTC): -");
    expect(result.content).toContain("1 current submission.");
  });

  it("exports a real 2026 submission timestamp as milliseconds without multiplying it",async()=>{
    const timestamp=Date.parse("2026-11-18T08:30:00.000Z"),selectedQuest=quest(0);
    const queue=buildReviewQueue([selectedQuest],new Map([[0,[submission("0xaa",0,timestamp)]]]));
    for(const format of ["csv","markdown"] as const){
      const result=await buildReviewExport({format,campaignTitle:"Campaign",campaignTypeId,quest:selectedQuest,rows:queue.byQuest.get(0)!,userDetails:new Map()});
      expect(result.content).toContain("2026-11-18T08:30:00.000Z");
      expect(result.content).not.toContain("1970-");
    }
  });

  it("uses a safe code fence around untrusted Markdown evidence without truncation", async () => {
    const selectedQuest = quest(0);
    const queue = buildReviewQueue([selectedQuest], new Map([[0, [submission("0xaa", 0, 100, "```\n<img src=x onerror=alert(1)>\n```")]]]));
    const exported = await buildReviewExport({format: "markdown", campaignTitle: "Campaign", campaignTypeId, quest: selectedQuest, rows: queue.byQuest.get(0)!, userDetails: new Map()});
    expect(exported.content).toContain("````text\n```\n<img");
    expect(exported.content).toContain("Pending review");
  });

  it("resolves organizer field labels from a referenced quest payload", async () => {
    const stub = quest(1);
    stub.metadata = {...stub.metadata, title: "On-chain title", long_description: "nevent1reference"};
    const fetcher = jest.fn(async () => ({content: JSON.stringify({format: "ckboost-campaign-quest-content", version: 1, quest_id: 1, metadata: {title: "Organizer title", short_description: "Summary", long_description: "Requirements", requirements: "Proof"}, sub_tasks: [{title: "Organizer's question", description: "", type: "text", proof_required: "", required_response: true}]})}));
    const resolved = await resolveReviewQuestContent(stub, fetcher);
    expect(resolved.sub_tasks[0].title).toBe("Organizer's question");
    expect(resolved.metadata.title).toBe("Organizer title");
    expect(fetcher).toHaveBeenCalledWith("nevent1reference");
  });

  it("fails closed for missing or incorrectly scoped quest requirements and leaves inline legacy quests unchanged", async () => {
    const inline = quest(1);
    const unused = jest.fn();
    expect(await resolveReviewQuestContent(inline, unused)).toBe(inline);
    expect(unused).not.toHaveBeenCalled();
    const stub = {...inline, metadata: {...inline.metadata, long_description: "nevent1reference"}};
    await expect(resolveReviewQuestContent(stub, async () => null)).rejects.toThrow("could not be loaded");
    const wrongQuest = JSON.stringify({format: "ckboost-campaign-quest-content", version: 1, quest_id: 2, metadata: {title: "Title", short_description: "", long_description: "", requirements: ""}, sub_tasks: []});
    await expect(resolveReviewQuestContent(stub, async () => ({content: wrongQuest}))).rejects.toThrow("different quest");
  });
});

describe.each(["csv", "markdown"] as const)("%s review export", format => {
  const extension = format === "csv" ? "csv" : "md";
  const base = {format, campaignTitle: "Campaign", campaignTypeId, userDetails: new Map<string, UserDataLike>()};

  it("exports readable responses after resolving legacy Nostr data without mutating it", async () => {
    const response = '<p>Verify <strong>this</strong> &amp; <a href="https://example.test/receipt?id=1&amp;a=2">view receipt</a><br>@alice</p><ol><li>Send</li><li>Check</li></ol><p><img src="data:image/png;base64,ABCD" alt="Proof"></p>';
    const file = JSON.stringify({format:"ckboost-file", name:"proof.txt", type:"text/plain", size:3, data_url:"data:text/plain;base64,YWJj"});
    const evidence = {content:JSON.stringify({format:"json", version:"1.0", timestamp:1, subtasks:[
      {title:"Spoofed label", response}, {title:"Spoofed file", response:file},
    ]})};
    const selected = quest(1);
    selected.sub_tasks = [{id:1, title:"Proof", type:"url", description:"", proof_required:""}];
    const rows = buildReviewQueue([selected], new Map([[1, [submission("0xaa", 1, 100, "nevent1legacy")]]])).byQuest.get(1)!;
    const result = await buildReviewExport({...base, quest:selected, rows, fetchSubmission:async () => evidence});
    expect(result.content).toContain("Verify this & view receipt (https://example.test/receipt?id=1&a=2)\n@alice");
    expect(result.content).toContain("1. Send\n2. Check");
    expect(result.content).toContain("[Image: Proof]");
    expect(result.content).toContain("[File: proof.txt]");
    expect(result.content).not.toMatch(/<p>|<strong>|<img|<li>|base64|Spoofed/);
    expect(JSON.parse(evidence.content).subtasks[0].response).toBe(response);
    expect(rows[0].submission_content).toBe("nevent1legacy");
  });

  it("exports an empty first quest without inventing a response or requesting evidence", async () => {
    const fetchSubmission = jest.fn();
    const selected = quest(0);
    selected.metadata.title = "";
    const result = await buildReviewExport({...base, quest: selected, questNumber: 1, rows: [], fetchSubmission});
    expect(result.filename).toBe(`Campaign-quest-1-submissions.${extension}`);
    expect(fetchSubmission).not.toHaveBeenCalled();
    if (format === "csv") {
      expect(result.mimeType).toBe("text/csv;charset=utf-8");
      expect(result.content).toBe('\ufeff"Campaign","Campaign type ID","Quest","User type ID","Contributor","Status","Submitted at (UTC)","Responses","Nostr evidence"');
    } else {
      expect(result.mimeType).toBe("text/markdown;charset=utf-8");
      expect(result.content).toContain("# Campaign — Quest 1");
      expect(result.content).toContain(`Campaign type ID: ${campaignTypeId}`);
      expect(result.content).toContain("0 current submissions");
      expect(result.content).not.toMatch(/^## /m);
    }
  });

  it("uses the displayed number for a sparse quest ID and exports its latest pending and approved evidence only", async () => {
    const selected = quest(9, ["0xbb"]);
    selected.metadata.title = "";
    const queue = buildReviewQueue([quest(0), selected], new Map([
      [0, [submission("0xaa", 0, 100, "nevent1otherquest")]],
      [9, [submission("0xaa", 9, 100, "nevent1obsolete"), submission("0xAA", 9, 200, "nevent1current"),
        {...submission("0xbb", 9, 300, "Approved proof"), campaign_type_id: new Uint8Array(32).fill(0xcc)}]],
    ]));
    const fetchSubmission = jest.fn(async () => ({content: "Latest proof"}));
    const result = await buildReviewExport({...base, quest: selected, questNumber: 2, rows: queue.byQuest.get(9)!,
      userDetails: new Map([["0xaa", user("Ada")], ["0xbb", user("Ben")]]), fetchSubmission});
    expect(result.filename).toBe(`Campaign-quest-2-submissions.${extension}`);
    expect(fetchSubmission).toHaveBeenCalledTimes(1);
    expect(fetchSubmission).toHaveBeenCalledWith("nevent1current");
    for (const field of ["Quest 2", "Ada", "Ben", "Pending review", "Approved", "Latest proof", "nevent1current", "Approved proof"]) {
      expect(result.content).toContain(field);
    }
    expect(result.content).not.toMatch(/otherquest|obsolete|private@example\.test|Quest 9/);
    if (format === "csv") {
      const [,pending,approved,...extra] = result.content.split("\r\n");
      expect(pending).toContain('"0xaa","Ada","Pending review"');
      expect(approved).toContain('"0xbb","Ben","Approved"');
      expect(extra).toEqual([]);
    } else {
      expect(result.content).toContain("2 current submissions");
      expect(result.content).toContain("Status: Pending review");
      expect(result.content).toContain("Status: Approved");
    }
  });

  it.each(["campaign", "quest"])("rejects a mixed %s before fetching even the first valid reference", async mismatch => {
    const selected = quest(9);
    const valid = buildReviewQueue([selected], new Map([[9, [submission("0xaa", 9, 100, "nevent1valid")]]])).byQuest.get(9)![0];
    const foreign = {...valid, submission_content: "nevent1foreign",
      ...(mismatch === "campaign" ? {campaign_type_id: `0x${"dd".repeat(32)}`} : {quest_id: 2})};
    const fetchSubmission = jest.fn();
    await expect(buildReviewExport({...base, quest: selected, questNumber: 2, rows: [valid, foreign], fetchSubmission}))
      .rejects.toThrow("Submission does not belong to this campaign and quest.");
    expect(fetchSubmission).not.toHaveBeenCalled();
  });

  it("preserves evidence for each contributor while fetching a shared reference once", async () => {
    const selected = quest(1);
    const rows = buildReviewQueue([selected], new Map([[1, [
      submission("0xaa", 1, 100, "nevent1shared"), submission("0xbb", 1, 200, "nevent1shared"),
    ]]])).byQuest.get(1)!;
    const fetchSubmission = jest.fn(async () => ({content: "Shared proof"}));
    const result = await buildReviewExport({...base, campaignTitle: "../../Campaign", quest: selected, rows, fetchSubmission});
    expect(result.filename).toBe(`Campaign-quest-1-submissions.${extension}`);
    expect(fetchSubmission).toHaveBeenCalledTimes(1);
    expect(result.content.match(/Shared proof/g)).toHaveLength(2);
    expect(result.content.match(/nevent1shared/g)).toHaveLength(2);
  });
});

it("neutralizes formula prefixes in every user-controlled CSV column and preserves quoted multiline answers", async () => {
  const selected = quest(1);
  selected.metadata.title = "+Quest";
  selected.sub_tasks = [{id: 1, title: "-Proof", type: "text", description: "", proof_required: ""}];
  const rows = buildReviewQueue([selected], new Map([[1, [submission("0xaa", 1, 100, 'a,"b"\nnext line')]]])).byQuest.get(1)!;
  const result = await buildReviewExport({format: "csv", campaignTitle: "\t=Campaign", campaignTypeId, quest: selected,
    rows, userDetails: new Map([["0xaa", user("@Ada")]])});
  expect(result.content.split("\r\n")[1]).toBe(
    `"'\t=Campaign","${campaignTypeId}","'+Quest","0xaa","'@Ada","Pending review","1970-01-01T00:00:00.100Z","'-Proof: a,""b""\nnext line",""`
  );
});

it("escapes Markdown headings and uses the organizer label even when evidence supplies a different title", async () => {
  const selected = quest(1);
  selected.metadata.title = "[Link](target)";
  selected.sub_tasks = [{id: 1, title: "Proof <tag>", type: "text", description: "", proof_required: ""}];
  const evidence = JSON.stringify({format: "json", version: "1", timestamp: 100, subtasks: [{title: "Spoofed label", response: "Actual proof"}]});
  const rows = buildReviewQueue([selected], new Map([[1, [submission("0xaa", 1, 100, evidence)]]])).byQuest.get(1)!;
  const result = await buildReviewExport({format: "markdown", campaignTitle: "QA\n# Surprise", campaignTypeId, quest: selected,
    rows, userDetails: new Map([["0xaa", user("Ada\n## Guest")]])});
  expect(result.content).toContain("# QA \\# Surprise — \\[Link\\]\\(target\\)");
  expect(result.content).toContain("## Ada \\#\\# Guest");
  expect(result.content).toContain("### Proof \\<tag\\>");
  expect(result.content).toContain("Actual proof");
  expect(result.content).not.toMatch(/Spoofed label|private@example\.test/);
});
