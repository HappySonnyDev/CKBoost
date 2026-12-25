import {ccc} from "@ckb-ccc/connector-react";
import {assertRewardQaRuntime} from "./reward-qa-scope";
import {FEE} from "./completion-funding";
import {QA_UDT_TYPE_SCRIPT} from "./qa-udt-setup";
import {REVIEW_SCAN_TIMEOUT_MS, withReviewDeadline} from "./review-request";

/** Display only. The funding builder reselects and checks live cells before signing. */
export function readReviewFundingWallet(signer: ccc.Signer, actor: string, guard: () => boolean) {
  return withReviewDeadline(async current => {
    const runtime = assertRewardQaRuntime();
    const client = signer.client;
    if (client.addressPrefix !== "ckt" || client.url.replace(/\/$/, "") !== runtime.rpcUrl.replace(/\/$/, "")) {
      throw Error("Connect to the configured QA Testnet.");
    }
    const address = await signer.getRecommendedAddressObj();
    if (!current() || address.script.hash() !== actor) throw Error("The reviewing wallet changed.");
    const seen = new Set<string>();
    const type = ccc.Script.from(QA_UDT_TYPE_SCRIPT);
    let native = 0n, token = 0n, largest = 0n, after: string | undefined;
    for (let page = 0; page < 8; page++) {
      const rows = await client.findCellsPagedNoCache({
        script: address.script, scriptType: "lock", scriptSearchMode: "exact", withData: true,
      }, "asc", 100, after);
      if (!current()) throw Error("The reviewing wallet changed.");
      for (const {outPoint, cellOutput, outputData} of rows.cells) {
        const key = `${outPoint.txHash}:${outPoint.index}`;
        if (seen.has(key) || !cellOutput.lock.eq(address.script)) throw Error("Refresh the wallet balances.");
        seen.add(key);
        if (!cellOutput.type && outputData === "0x") {
          native += cellOutput.capacity;
          if (cellOutput.capacity > largest) largest = cellOutput.capacity;
        } else if (cellOutput.type?.eq(type)) {
          if (ccc.bytesFrom(outputData).length !== 16) throw Error("Invalid QAUDT balance.");
          token += ccc.numFromBytes(outputData);
        }
      }
      if (rows.cells.length < 100) {
        if ((await signer.getRecommendedAddressObj()).script.hash() !== actor || !current()) throw Error("The reviewing wallet changed.");
        // Capacity depends on the lock's occupied size. Campaign funding locks have a 32-byte argument.
        const lock = {codeHash: runtime.current.testnet.ckboostFundingLock!.typeHash, hashType:"type" as const, args:ccc.hexFrom(new Uint8Array(32))};
        return {address:address.toString(), native, token, largest, fee:FEE,
          storage:ccc.CellOutput.from({lock, type},ccc.hexFrom(new Uint8Array(16))).capacity,
          change:ccc.CellOutput.from({lock:address.script}, "0x").capacity};
      }
      if (!rows.lastCursor || after === rows.lastCursor) break;
      after = rows.lastCursor;
    }
    throw Error("Unable to verify the complete wallet balance.");
  }, REVIEW_SCAN_TIMEOUT_MS, "The wallet balance request timed out.", guard);
}
