import {ccc} from '@ckb-ccc/connector-react';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {getIsolatedRuntime} from '@/lib/ckb/isolated-runtime.mjs';
import {REVIEWER_ACCESS_RELEASE} from '@/lib/ckb/reviewer-access-release-pins.mjs';
import {readPersonalTipHistory,verifyPersonalTipMemo,validPersonalTipMemo,type PersonalTipMemo} from '../personal-tip-transactions';
import {adminUsersFixture} from './admin-users-fixtures';
import {readProtocolTipTransactionInputs} from '../admin-tipping-model';
import reviewerRuntime from './fixtures/community-base-v5.json';
jest.mock('@ckb-ccc/connector-react',()=>({ccc:jest.requireActual('@ckb-ccc/core')}));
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
    findTransactionsPaged: jest.fn(async () => ({transactions: [{txHash: transactionHash}]})),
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
