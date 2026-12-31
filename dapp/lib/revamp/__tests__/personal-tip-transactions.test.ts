import {ccc} from '@ckb-ccc/connector-react';
import {ConnectedTypeID,TippingData} from "ssri-ckboost/types";
import {preparePersonalTip,ProposalTipUnavailable} from "../personal-tip-transactions";
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {getIsolatedRuntime} from '@/lib/ckb/isolated-runtime.mjs';
import {REVIEWER_ACCESS_RELEASE} from '@/lib/ckb/reviewer-access-release-pins.mjs';
import {readDiscoveryProtocol} from '../discovery-cells';
import {readSavedPersonalTip,personalTipReceiptKey,signPersonalTip,submitPersonalTip,confirmPersonalTip,type PersonalTipReceipt,readPersonalTipHistory,verifyPersonalTipMemo,validPersonalTipMemo,type PersonalTipMemo} from '../personal-tip-transactions';
import {adminUsersFixture,userHash} from './admin-users-fixtures';
import {readProtocolTipTransactionInputs} from '../admin-tipping-model';
import reviewerRuntime from './fixtures/community-base-v5.json';
jest.mock('@ckb-ccc/connector-react',()=>({ccc:jest.requireActual('@ckb-ccc/core')}));
jest.mock('../discovery-cells',()=>({...jest.requireActual('../discovery-cells'),readDiscoveryProtocol:jest.fn()}));
jest.mock('../admin-tipping-model',()=>({...jest.requireActual('../admin-tipping-model'),readProtocolTipTransactionInputs:jest.fn()}));
jest.mock('@/lib/ckb/isolated-runtime.mjs',()=>({getIsolatedRuntime:jest.fn(()=>null)}));
function fixture(){const f=adminUsersFixture(),input=ccc.Cell.from({outPoint:{txHash:'0x'+'ab'.repeat(32),index:0},cellOutput:{lock:f.lock,capacity:300n*10n**8n},outputData:'0x'}),memo:PersonalTipMemo={schema:'ckboost-personal-tip/v1',protocolHash:f.scope.protocolHash,sender:f.lock.hash(),recipient:f.targetLock.hash(),assetId:'ckb',amount:'10000000000',message:'Thank you',proposalId:null},tx=ccc.Transaction.from({inputs:[input],outputs:[{lock:f.targetLock,capacity:100n*10n**8n},{lock:f.lock,capacity:199n*10n**8n}],outputsData:['0x','0x'],witnesses:['0x',ccc.hexFrom(ccc.bytesFrom('CKBOOST_TIP_V1\n'+JSON.stringify(memo),'utf8'))]});jest.mocked(readProtocolTipTransactionInputs).mockResolvedValue([input]);return {...f,input,memo,tx};}
test('proves the exact native recipient, amount, signed memo and bounded fee',async()=>{const f=fixture();expect(await verifyPersonalTipMemo(f.scope,f.tx,f.memo)).toBe(true);});
test.each(['redirect','extra-output','state-input','oversized-fee','duplicate-input','missing-memo','changed-message'])('rejects personal tip %s before signing',async mode=>{const f=fixture();if(mode==='redirect')f.tx.outputs[0].lock=ccc.Script.from({...f.targetLock,args:'0x01'});if(mode==='extra-output')f.tx.addOutput({lock:ccc.Script.from({...f.targetLock,args:'0x02'}),capacity:61n*10n**8n},'0x');if(mode==='state-input'){f.input.cellOutput.type=f.protocolCell.cellOutput.type;jest.mocked(readProtocolTipTransactionInputs).mockResolvedValue([f.input]);}if(mode==='oversized-fee')f.tx.outputs[1].capacity-=1n;if(mode==='duplicate-input')f.tx.addInput(f.input);if(mode==='missing-memo')f.tx.witnesses=[];if(mode==='changed-message')f.memo.message='Changed';expect(await verifyPersonalTipMemo(f.scope,f.tx,f.memo)).toBe(false);});
test.each([null,{}, {schema:'ckboost-personal-tip/v1',message:12}])('malformed public witness payloads fail without throwing',v=>{expect(validPersonalTipMemo(v)).toBe(false);});

test.each([
  {version: 'v5', corrupt: false},
  {version: 'v6', corrupt: false},
  {version: 'v6', corrupt: true},
])('uses status-only proof for the reviewer deployment account row on $version (corrupt ELF: $corrupt)', async ({version, corrupt}) => {
  const {scope, lock} = fixture();
  const {blockNumber, transactionHash} = reviewerRuntime.reviewerAuthorization;
  const blockHash = `0x${'ab'.repeat(32)}`;
  const client = Object.assign(scope.client, {
    getTipHeader: jest.fn(async () => ({number: BigInt(blockNumber), hash: blockHash})),
    findTransactionsPaged: jest.fn(async () => ({transactions: [{txHash: transactionHash, blockNumber: BigInt(blockNumber), txIndex: 1n}]})),
    getTransactionNoCache: jest.fn(async () => { throw new Error('Full reviewer transaction was requested'); }),
    getHeaderByNumberNoCache: jest.fn(async () => ({hash: blockHash})),
  });
  const fetchMock = jest.fn(async (url: string, init?: RequestInit) => {
    if (url === reviewerRuntime.rpcUrl) {
      expect(JSON.parse(String(init?.body))).toMatchObject({method: 'get_transaction', params: [transactionHash, '0x1']});
      return {ok: true, json: async () => ({id: 1, result: {tx_status: {
        status: 'committed', block_number: blockNumber, block_hash: blockHash,
      }}})};
    }
    expect(Object.values(REVIEWER_ACCESS_RELEASE.codes).some(pin => pin.path === url)).toBe(true);
    const bytes = new Uint8Array(readFileSync(resolve(__dirname, '../../../public', url.slice(1))));
    if (corrupt && url === REVIEWER_ACCESS_RELEASE.codes.ckboostCampaignType.path) bytes[0] ^= 0xff;
    return {ok: true, arrayBuffer: async () => bytes.buffer};
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  const runtime = {...reviewerRuntime, schema: `ckboost-isolated-testnet-runtime/${version}`};
  jest.mocked(getIsolatedRuntime).mockReturnValue(runtime as unknown as ReturnType<typeof getIsolatedRuntime>);
  try {
    const history = readPersonalTipHistory({
      ...scope,
      client: client as unknown as ccc.Client,
      protocolHash: reviewerRuntime.protocol.typeHash as ccc.Hex,
    }, lock);
    if (corrupt) await expect(history).rejects.toThrow(/executable/i);
    else await expect(history).resolves.toEqual([]);
    expect(client.getTransactionNoCache).not.toHaveBeenCalled();
    expect(client.getHeaderByNumberNoCache).toHaveBeenCalledWith(BigInt(blockNumber));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(expect.arrayContaining([
      reviewerRuntime.rpcUrl,
      REVIEWER_ACCESS_RELEASE.codes.ckboostProtocolLock.path,
      REVIEWER_ACCESS_RELEASE.codes.ckboostCampaignType.path,
    ]));
  } finally {
    globalThis.fetch = originalFetch;
    jest.mocked(getIsolatedRuntime).mockReturnValue(null);
  }
});

describe("personal tip history", () => {
  function indexed() {
    const f = fixture();
    const tip = {number: 20n, hash: userHash("d"), timestamp: 2000n};
    const row = {txHash: f.tx.hash(), blockNumber: 10n, txIndex: 1n};
    const rows = [row];
    const findTransactionsPaged = jest.fn(async (_query, _order, size: number, cursor?: string) => {
      const start = Number(cursor ?? 0);
      return {transactions: rows.slice(start, start + size), lastCursor: String(start + size)};
    });
    const getHeaderByNumberNoCache = jest.fn(async (height: bigint) =>
      height === tip.number ? {...tip} : {number: height, hash: userHash("e"), timestamp: 1000n});
    const getTransactionNoCache = jest.fn(async (hash: string) => ({
      status: "committed", blockNumber: hash === row.txHash ? 10n : 11n, blockHash: userHash("e"),
      transaction: hash === row.txHash ? f.tx : {hash: () => hash, inputs: [], witnesses: []},
    }));
    Object.assign(f.client, {findTransactionsPaged, getTransactionNoCache, getHeaderByNumberNoCache,
      getTipHeader: async () => ({...tip})});
    return {...f, tip, rows, row, findTransactionsPaged, getTransactionNoCache, getHeaderByNumberNoCache};
  }
  const unrelated = (index: number) => ({
    txHash: ccc.hexFrom(ccc.numLeToBytes(index, 32)), blockNumber: 11n, txIndex: BigInt(index),
  });

  it("finds a tip beyond 30 full pages and inspects overlapping transactions only once", async () => {
    const f = indexed();
    f.rows.unshift(...Array.from({length: 3000}, (_, i) => unrelated(i)));
    f.rows.push(f.row);
    await expect(readPersonalTipHistory(f.scope, f.lock)).resolves.toEqual([
      expect.objectContaining({transactionHash: f.tx.hash(), memo: f.memo}),
    ]);
    expect(f.findTransactionsPaged).toHaveBeenCalledTimes(31);
    expect(f.getTransactionNoCache).toHaveBeenCalledTimes(3001);
  });

  it("checks positions and the old block before reusing a wallet's history and reads only new bodies", async () => {
    const f = indexed();
    const history = await readPersonalTipHistory(f.scope, f.lock);
    expect(history).toHaveLength(1);
    f.getTransactionNoCache.mockClear();
    const prior = {...f.tip};
    f.tip.number = 21n;
    f.tip.hash = userHash("f");
    f.getHeaderByNumberNoCache.mockResolvedValueOnce(prior);
    const added = {...unrelated(2), blockNumber: 21n};
    f.rows.push(added);
    f.getTransactionNoCache.mockResolvedValueOnce({status: "committed", blockNumber: 21n, blockHash: f.tip.hash,
      transaction: {hash: () => added.txHash, inputs: [], witnesses: []}});
    await expect(readPersonalTipHistory(f.scope, f.lock)).resolves.toEqual(history);
    expect(f.getTransactionNoCache.mock.calls).toEqual([[added.txHash]]);
    f.rows.pop();
    await readPersonalTipHistory(f.scope, f.lock);
    f.row.txIndex++;
    await readPersonalTipHistory(f.scope, f.lock);
    f.tip.hash = userHash("c");
    await readPersonalTipHistory(f.scope, f.lock);
    await readPersonalTipHistory(f.scope, f.targetLock);
    await readPersonalTipHistory({...f.scope, network:"mainnet"}, f.lock);
    expect(f.getTransactionNoCache).toHaveBeenCalledTimes(6);
  });

  it("does not cache a partial verification when a parent fails", async () => {
    const f = indexed();
    f.getTransactionNoCache.mockRejectedValueOnce(new Error("RPC unavailable"));
    await expect(readPersonalTipHistory(f.scope, f.lock)).rejects.toThrow("RPC unavailable");
    await expect(readPersonalTipHistory(f.scope, f.lock)).resolves.toHaveLength(1);
    expect(f.getTransactionNoCache).toHaveBeenCalledTimes(2);
  });

  it("rejects a cursor cycle before fetching bodies", async () => {
    const f = indexed();
    for (const [page, lastCursor] of ["A","B","A"].entries()) {
      f.findTransactionsPaged.mockResolvedValueOnce({
        transactions: Array.from({length: 100}, (_, i) => unrelated(page * 100 + i)), lastCursor,
      });
    }
    await expect(readPersonalTipHistory(f.scope, f.lock)).rejects.toThrow(/pagination/);
    expect(f.getTransactionNoCache).not.toHaveBeenCalled();
  });
});

describe("personal tip recovery",()=>{
  afterEach(()=>{
    localStorage.clear();
    jest.mocked(getIsolatedRuntime).mockReturnValue(null);
  });
  function recovery(){
    const f=fixture();
    const key=personalTipReceiptKey(f.scope,f.memo.sender);
    const receipt:PersonalTipReceipt={schema:"ckboost-personal-tip-receipt/v1",phase:"signed",
      memo:f.memo,transactionHash:f.tx.hash(),transactionHex:ccc.hexFrom(f.tx.toBytes())};
    localStorage.setItem(key,JSON.stringify(receipt));
    const sendTransaction=jest.fn(async()=>receipt.transactionHash);
    const getTransactionNoCache=jest.fn<Promise<unknown>,[]>(async()=>null);
    Object.assign(f.scope.client,{
      getTransactionNoCache,sendTransaction,getCellLiveNoCache:jest.fn(async()=>f.input),
      getHeaderByNumberNoCache:jest.fn(async()=>({hash:"0xab"})),getTipHeader:jest.fn(async()=>({number:20n})),
    });
    const signOnlyTransaction=jest.fn(async(tx:ccc.Transaction)=>tx);
    const signer={client:f.scope.client,getRecommendedAddressObj:async()=>f.address,signOnlyTransaction} as unknown as ccc.Signer;
    jest.mocked(getIsolatedRuntime).mockReturnValue({network:"testnet",protocol:{typeHash:f.scope.protocolHash}} as ReturnType<typeof getIsolatedRuntime>);
    jest.mocked(readDiscoveryProtocol).mockResolvedValue(f.protocolCell);
    return {...f,receipt,key,signer,signOnlyTransaction,getTransactionNoCache,sendTransaction};
  }
  function proposal(){
    const f=recovery(),id=userHash("5"),connected_key=f.scope.protocolHash;
    localStorage.removeItem(f.key);
    f.memo.proposalId=id;
    f.tx.witnesses[1]=ccc.hexFrom(ccc.bytesFrom("CKBOOST_TIP_V1\n"+JSON.stringify(f.memo),"utf8"));
    const prepared={actor:f.memo.sender,transaction:f.tx,memo:f.memo,fee:100000000n,recipientCapacity:10000000000n,
      asset:{kind:"ckb" as const,id:"ckb",symbol:"CKB",decimals:8}};
    const script=(code:string,type_id:ccc.Hex)=>ccc.Script.from({codeHash:userHash(code),hashType:"type",
      args:ccc.hexFrom(ConnectedTypeID.encode({connected_key,type_id}))});
    const type=script("7",id),lock=script("2",f.memo.sender);
    const data={status:"approved",target_lock_hash:f.memo.recipient,proposer_lock_hash:f.memo.sender,
      supporter_lock_hashes:[f.memo.sender],granted_at:0n,
      metadata:{contribution_title:"QA",short_description:"Test proposal",long_description:"",
        contribution_type_tags:["ckboost:expiration-seconds:60"],creation_timestamp:BigInt(Date.now())},
      rewards:{ckb_amount:10000000000n,points_amount:0n,udt_assets:[],nft_assets:[]}};
    const cell=()=>ccc.Cell.from({outPoint:{txHash:userHash("f"),index:0},cellOutput:{capacity:100000000000n,lock,type},
      outputData:ccc.hexFrom(TippingData.encode(data))});
    const find=jest.fn(async()=>({cells:[cell()],lastCursor:"done"}));
    const live=jest.fn(async(point:ccc.OutPoint)=>[f.protocolCell,f.input,cell()].find(c=>c.outPoint.eq(point)));
    Object.assign(f.scope.client,{findCellsPaged:find,getCellLiveNoCache:live});
    return {...f,prepared,id,find,live,data,cell};
  }
  test.each(["pending","granted","expired","rejected","recipient","unknown","missing","stale"])(
    "blocks a %s proposal before building or signing any payment",async mode=>{
      const f=proposal();
      if(mode==="pending"||mode==="rejected"){f.data.status=mode==="pending"?"created":"rejected:Declined";f.data.supporter_lock_hashes=[];}
      if(mode==="granted"){f.data.status="granted";f.data.granted_at=BigInt(Date.now());}
      if(mode==="expired")f.data.metadata.creation_timestamp-=60000n;
      if(mode==="recipient")f.data.target_lock_hash=userHash("3");
      if(mode==="unknown")f.data.status="unknown";
      if(mode==="missing")f.find.mockResolvedValue({cells:[],lastCursor:"done"});
      if(mode==="stale")f.live.mockImplementation(async point=>[f.protocolCell,f.input].find(c=>c.outPoint.eq(point)));
      await expect(preparePersonalTip({scope:f.scope,signer:f.signer,recipient:f.targetLock,asset:f.prepared.asset,
        amount:"100",message:"",proposalId:f.id})).rejects.toBeInstanceOf(ProposalTipUnavailable);
      await expect(signPersonalTip(f.scope,f.signer,f.prepared)).rejects.toBeInstanceOf(ProposalTipUnavailable);
      expect(f.find).toHaveBeenCalledTimes(2);
      expect(f.signOnlyTransaction).not.toHaveBeenCalled();
      expect(f.sendTransaction).not.toHaveBeenCalled();
      expect(localStorage.getItem(f.key)).toBeNull();
    });
  test.each(["granted","recipient","expired"])("checks for %s again before sending and preserves the exact receipt",async mode=>{
    const f=proposal();
    const receipt=await signPersonalTip(f.scope,f.signer,f.prepared);
    if(mode==="granted"){f.data.status="granted";f.data.granted_at=BigInt(Date.now());}
    if(mode==="recipient")f.data.target_lock_hash=userHash("3");
    if(mode==="expired")f.data.metadata.creation_timestamp-=60000n;
    await expect(submitPersonalTip(f.scope,f.signer,receipt)).rejects.toMatchObject({closed:true});
    expect(f.find).toHaveBeenCalledTimes(2);
    expect(f.sendTransaction).not.toHaveBeenCalled();
    expect(localStorage.getItem(f.key)).toEqual(JSON.stringify(receipt));
    f.getTransactionNoCache.mockResolvedValue({status:"committed",transaction:f.tx,blockHash:"0xab",blockNumber:15n});
    await submitPersonalTip(f.scope,f.signer,receipt);
    expect(f.sendTransaction).not.toHaveBeenCalled();
    expect(await confirmPersonalTip(f.scope,f.memo.sender,receipt)).toBe(true);
    expect(f.find).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(f.key)).toBeNull();
  });
  test("a still endorsing proposal allows the same reviewed transfer only once",async()=>{
    const f=proposal();
    const receipt=await signPersonalTip(f.scope,f.signer,f.prepared);
    await submitPersonalTip(f.scope,f.signer,receipt);
    await expect(submitPersonalTip(f.scope,f.signer,receipt)).rejects.toThrow(/previous broadcast/);
    expect(f.find).toHaveBeenCalledTimes(2);
    expect(f.signOnlyTransaction).toHaveBeenCalledTimes(1);
    expect(f.sendTransaction).toHaveBeenCalledTimes(1);
  });
  test.each(["amount","asset","recipient"])("fails closed when the signed memo no longer agrees with the output %s",mode=>{
    const f=recovery();
    if(mode==="amount")f.tx.outputs[0].capacity+=1n;
    if(mode==="asset")f.tx.outputs[0].type=f.scope.protocolCell.cellOutput.type;
    if(mode==="recipient")f.tx.outputs[0].lock=f.lock;
    localStorage.setItem(f.key,JSON.stringify({...f.receipt,transactionHex:ccc.hexFrom(f.tx.toBytes()),transactionHash:f.tx.hash()}));
    expect(()=>readSavedPersonalTip(f.scope,f.memo.sender)).toThrow(/invalid/);
    expect(localStorage.getItem(f.key)).not.toBeNull();
  });
  test("a receipt cannot be restored for a different sender or protocol",()=>{
    const f=recovery(),other={...f.scope,protocolHash:f.memo.recipient};
    localStorage.setItem(personalTipReceiptKey(other,f.memo.sender),JSON.stringify(f.receipt));
    localStorage.setItem(personalTipReceiptKey(f.scope,f.memo.recipient),JSON.stringify(f.receipt));
    expect(()=>readSavedPersonalTip(other,f.memo.sender)).toThrow(/another wallet or protocol/);
    expect(()=>readSavedPersonalTip(f.scope,f.memo.recipient)).toThrow(/another wallet or protocol/);
  });
  test("an old receipt blocks signing a replacement and survives an in-flight wallet change",async()=>{
    const f=recovery();
    const prepared={actor:f.memo.sender,transaction:f.tx,memo:f.memo,fee:100000000n,recipientCapacity:10000000000n,
      asset:{kind:"ckb" as const,id:"ckb",symbol:"CKB",decimals:8}};
    await expect(signPersonalTip(f.scope,f.signer,prepared)).rejects.toThrow(/previous saved/);
    expect(f.signOnlyTransaction).not.toHaveBeenCalled();
    localStorage.removeItem(f.key);
    const other=JSON.stringify({...f.receipt,phase:"broadcast-attempted"});
    f.signOnlyTransaction.mockImplementationOnce(async tx=>{localStorage.setItem(f.key,other);return tx;});
    await expect(signPersonalTip(f.scope,f.signer,prepared)).rejects.toThrow(/Another saved/);
    expect(localStorage.getItem(f.key)).toBe(other);
    expect(f.sendTransaction).not.toHaveBeenCalled();
  });
  test("a timeout after sending never triggers a second broadcast",async()=>{
    const f=recovery();
    f.sendTransaction.mockRejectedValueOnce(new Error("RPC timeout"));
    await expect(submitPersonalTip(f.scope,f.signer,f.receipt)).rejects.toThrow("RPC timeout");
    expect(readSavedPersonalTip(f.scope,f.memo.sender)?.receipt.phase).toBe("broadcast-attempted");
    await expect(submitPersonalTip(f.scope,f.signer,f.receipt)).rejects.toThrow(/previous broadcast/);
    expect(f.sendTransaction).toHaveBeenCalledTimes(1);
  });
  test("concurrent status checks cannot overwrite a different saved payment",async()=>{
    const f=recovery();
    f.getTransactionNoCache.mockImplementationOnce(async()=>{localStorage.setItem(f.key,"other");return null;});
    await expect(submitPersonalTip(f.scope,f.signer,f.receipt)).rejects.toThrow(/receipt changed/);
    expect(localStorage.getItem(f.key)).toBe("other");
    expect(f.sendTransaction).not.toHaveBeenCalled();
  });
  test("a different witness or a reorg never clears the signed receipt",async()=>{
    const f=recovery(),transaction=f.tx.clone();
    transaction.witnesses[0]="0x01";
    expect(transaction.hash()).toBe(f.receipt.transactionHash);
    f.getTransactionNoCache
      .mockResolvedValueOnce({status:"committed",transaction,blockHash:"0xab",blockNumber:1n})
      .mockResolvedValueOnce({status:"committed",transaction:f.tx,blockHash:"0xac",blockNumber:1n});
    for(let i=0;i<2;i++)await expect(confirmPersonalTip(f.scope,f.memo.sender,f.receipt)).rejects.toThrow(/canonical/);
    expect(localStorage.getItem(f.key)).toBe(JSON.stringify(f.receipt));
  });
});
