import {ccc} from "@ckb-ccc/connector-react";
import {QA_UDT_TYPE_SCRIPT} from "../qa-udt-setup";
import {readReviewFundingWallet} from "../review-funding-wallet";

jest.mock("@ckb-ccc/connector-react", () => ({ccc:jest.requireActual("@ckb-ccc/core").ccc}));
jest.mock("../completion-funding", () => ({FEE:100_000n}));
jest.mock("../reward-qa-scope", () => ({
  assertRewardQaRuntime: () => ({rpcUrl:"https://qa.example/", current:{testnet:{ckboostFundingLock:{typeHash:"0x"+"10".repeat(32)}}}}),
}));
jest.mock("../qa-udt-setup", () => ({
  QA_UDT_TYPE_SCRIPT:{codeHash:"0x"+"23".repeat(32),hashType:"type",args:"0x"+"ab".repeat(32)},
}));

const ckb = 100_000_000n;
const lock = ccc.Script.from({codeHash:"0x"+"19".repeat(32),hashType:"type",args:"0x"+"00".repeat(22)});
const actor = lock.hash();
const make = (index:number, native:bigint, type?:ccc.ScriptLike, outputData:ccc.Hex="0x") => ccc.Cell.from({
  outPoint:{txHash:"0x"+"15".repeat(32),index},cellOutput:{capacity:native*ckb,lock,type},outputData,
});
function wallet(cells:ccc.Cell[]) {
  const page = jest.fn(async () => ({cells}));
  const address = jest.fn(async () => ({script:lock,toString:()=>"ckt1qa"}));
  const client = {addressPrefix:"ckt",url:"https://qa.example",findCellsPagedNoCache:page};
  return {page,client,address, signer:{client,getRecommendedAddressObj:address} as unknown as ccc.Signer};
}

test("plain tCKB excludes typed and nonempty data cells, and only the exact QAUDT script counts", async () => {
  const data = ccc.hexFrom(ccc.numLeToBytes(7n,16));
  const {signer} = wallet([make(0,200n), make(1,300n),make(2,65n,undefined,"0x01"),
    make(3,154n,QA_UDT_TYPE_SCRIPT,data),make(4,154n,{...QA_UDT_TYPE_SCRIPT,args:"0x12"},data)]);
  await expect(readReviewFundingWallet(signer,actor,()=>true)).resolves.toEqual({
    address:"ckt1qa",native:500n*ckb,largest:300n*ckb,token:7n,fee:100_000n,storage:154n*ckb,change:63n*ckb,
  });
});
test("reject repeated cells, malformed token amounts and stale wallets", async () => {
  const cell = make(0,300n);
  await expect(readReviewFundingWallet(wallet([cell,cell]).signer,actor,()=>true)).rejects.toThrow(/Refresh/);
  await expect(readReviewFundingWallet(wallet([make(1,154n,QA_UDT_TYPE_SCRIPT)]).signer,actor,()=>true)).rejects.toThrow(/Invalid/);
  const {signer,address} = wallet([cell]);
  address.mockResolvedValueOnce({script:lock,toString:()=>"ckt1qa"})
    .mockResolvedValueOnce({script:ccc.Script.from({...lock,args:"0x"}),toString:()=>"other"});
  await expect(readReviewFundingWallet(signer,actor,()=>true)).rejects.toThrow(/changed/);
});
test("never query another network, an unrelated wallet, or an expired request", async () => {
  const {client,signer,page}=wallet([]);
  await expect(readReviewFundingWallet(signer,"other",()=>true)).rejects.toThrow(/changed/);
  await expect(readReviewFundingWallet(signer,actor,()=>false)).rejects.toThrow(/changed/);
  client.url="https://other.example";
  await expect(readReviewFundingWallet(signer,actor,()=>true)).rejects.toThrow(/Testnet/);
  expect(page).not.toHaveBeenCalled();
});
