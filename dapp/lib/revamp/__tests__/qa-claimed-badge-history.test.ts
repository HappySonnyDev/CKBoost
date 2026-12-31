import {ccc} from "@ckb-ccc/connector-react";
import {UserData} from "ssri-ckboost/types";
import {readUserMilestones} from "../qa-claimed-badge-history";
import {adminUsersFixture, userHash as h} from "./admin-users-fixtures";

jest.mock("@ckb-ccc/connector-react", () => ({ccc: jest.requireActual("@ckb-ccc/core")}));
jest.mock("../qa-achievements-reader", () => ({}));
jest.mock("../qa-achievements-model", () => ({}));
jest.mock("../qa-telegram-badge-eligibility", () => ({reviewedTelegramDate: () => null}));
jest.mock("@/lib/ckb/protocol-cells", () => ({fetchProtocolCell: jest.fn()}));
jest.mock("@/lib/ckb/campaign-cells", () => ({fetchCampaignByTypeId: jest.fn()}));

function history(mode:string) {
  const f = adminUsersFixture();
  const input = ccc.CellInput.from({previousOutput:{txHash:h("8"), index:0}});
  const cell = f.userCell(ccc.hashTypeId(input, 0));
  const chain:ccc.Transaction[] = [];
  for (const submitted of [true,false,true]) {
    const data = {...f.data,submission_records:submitted ? f.data.submission_records : []};
    chain.push(ccc.Transaction.from({
      inputs:chain.length ? [{previousOutput:{txHash:chain.at(-1)!.hash(),index:0}}] : [input],
      outputs:[cell.cellOutput],outputsData:[ccc.hexFrom(UserData.encode(data))],
    }));
  }
  const user = ccc.Cell.from({...cell, outPoint:{txHash:chain[2].hash(), index:0}});
  const transactions = chain.map((tx,i)=>({txHash:tx.hash(),blockNumber:BigInt(i+1)})).reverse();
  if(mode === "gap") transactions.splice(1,1);
  if(mode === "truncated") transactions.pop();
  f.client.findTransactionsPaged = jest.fn().mockResolvedValue({transactions});
  f.client.getTipHeader = jest.fn().mockResolvedValue({number:mode==="early" ? 7n : 8n});
  f.client.getTransactionNoCache = jest.fn().mockImplementation(hash=>{
    const i=chain.findIndex(tx=>tx.hash()===hash);
    return {transaction:chain[i],status:"committed",blockHash:h(String(i+1)),blockNumber:BigInt(i+1)};
  });
  f.client.getHeaderByNumberNoCache = jest.fn().mockImplementation(number=>({
    number,hash:mode==="orphan"?h("f"):h(String(number)),timestamp:1700100000000n + number,
  }));
  const controller = new AbortController();
  if(mode==="cancel") controller.abort();
  return readUserMilestones(f.client,user,controller.signal);
}

it("uses the first confirmed event even after withdrawal and a later submission", async () => {
  await expect(history("complete")).resolves.toEqual({first:1700100000001,telegram:null});
});
it.each(["gap","truncated","early","orphan","cancel"])("withholds unverified dates for %s", async mode=>{
  await expect(history(mode)).resolves.toBeNull();
});
