import { ccc } from "@ckb-ccc/connector-react";
import { concludeRewardWorkflow, decodeRewardWorkflow, encodeRewardWorkflow } from "./reward-workflow-codec";

// Date lookup is optional. Bound both the ancestry and the number of distinct
// transaction bodies, including unrelated fee inputs that must be ruled out.
const MAX_STEPS = 8, MAX_TRANSACTIONS = 14, MAX_INPUTS = 4, TIMEOUT_MS = 5_000;

async function tracePublication(client: ccc.Client, pool: ccc.Cell, current: () => boolean) {
  const script = pool.cellOutput.type;
  if (!script || !pool.cellOutput.lock.eq(script) || !current()) return;
  const records = new Map<ccc.Hex, Promise<ccc.ClientTransactionResponse | undefined>>();
  async function lookup(hash: ccc.Hex) {
    const known = records.get(hash);
    if (known) return known;
    if (!current() || records.size >= MAX_TRANSACTIONS) throw Error("Publication history unavailable.");
    const request = client.getTransactionNoCache(hash);
    records.set(hash, request);
    return request;
  }

  let state = decodeRewardWorkflow(pool.outputData);
  if (!state.concluded) return;
  const [head, tip] = await Promise.all([lookup(pool.outPoint.txHash), client.getTipHeader()]);
  if (!current() || !head || head.transaction.hash() !== pool.outPoint.txHash ||
      head.blockNumber == null || tip.number < head.blockNumber + 5n ||
      !head.transaction.outputs[Number(pool.outPoint.index)]?.eq(pool.cellOutput) ||
      head.transaction.outputsData[Number(pool.outPoint.index)] !== pool.outputData) return;

  let record = head;
  for (let step = 0; step < MAX_STEPS && current(); step++) {
    const { transaction: tx, blockNumber, blockHash, status } = record;
    if (status !== "committed" || blockNumber == null || !blockHash ||
        !tx.inputs.length || tx.inputs.length > MAX_INPUTS ||
        tx.outputs.filter(output => output.type?.eq(script)).length !== 1) return;
    const [header, parents] = await Promise.all([
      client.getHeaderByNumberNoCache(blockNumber),
      Promise.all(tx.inputs.map(input => lookup(input.previousOutput.txHash))),
    ]);
    if (!current() || !header || header.number !== blockNumber || header.hash !== blockHash) return;

    // Escrow cells share the pool lock. Only the exact pool type identifies
    // its predecessor. Unresolved inputs cannot establish uniqueness.
    let predecessor: ccc.ClientTransactionResponse | undefined;
    let previous: typeof state | undefined;
    for (const [i, parent] of parents.entries()) {
      const { txHash, index } = tx.inputs[i].previousOutput;
      if (!parent || parent.status !== "committed" || parent.blockNumber == null ||
          parent.blockNumber > blockNumber || parent.transaction.hash() !== txHash) return;
      const output = parent.transaction.outputs[Number(index)];
      if (!output) return;
      if (!output.type?.eq(script)) continue;
      if (predecessor || !output.lock.eq(script)) return;
      predecessor = parent;
      previous = decodeRewardWorkflow(parent.transaction.outputsData[Number(index)]);
    }
    if (!predecessor || !previous || previous.owner !== state.owner ||
        previous.revision + 1n !== state.revision) return;
    if (!previous.concluded) {
      const expected = concludeRewardWorkflow(previous, state.awards);
      if (encodeRewardWorkflow(expected) !== encodeRewardWorkflow(state)) return;
      const timestamp = Number(header.timestamp);
      return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp <= 8_640_000_000_000_000
        ? timestamp : undefined;
    }
    record = predecessor;
    state = previous;
  }
}

/** Call only with the verified live pool from readPublishedPool. */
export async function readCampaignPublicationTime(client: ccc.Client, pool: ccc.Cell, current: () => boolean) {
  if (client.addressPrefix !== "ckt" || !current()) return;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => { stopped = true; resolve(undefined); }, TIMEOUT_MS);
  });
  try {
    const time = await Promise.race([tracePublication(client, pool, () => !stopped && current()), timeout]);
    return current() ? time : undefined;
  } catch {
    return undefined;
  } finally {
    stopped = true;
    clearTimeout(timer);
  }
}
