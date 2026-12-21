// Manual transfer only. Never upload, auto-sign or auto-submit a receipt.
import { useState, useEffect, useRef } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { qaNameEnabled } from "@/lib/revamp/qa-profile-name-scope";
import { QA_ACHIEVEMENTS_OWNER as admin, QA_ACHIEVEMENTS_PROTOCOL as protocol } from "@/lib/revamp/qa-achievements-pins";
import { exclusiveProfile, savedOnboarding, saveReceipt, unchanged } from "@/lib/revamp/onboarding-receipts";
import { verifyQaOnboarding } from "@/lib/revamp/qa-onboarding-transactions";
import { RevampButton } from "@/components/revamp/ui";

const fields = ["mode", "address", "lockHash", "name", "avatar", "previousName", "requiresAdmin",
  "transactionHash", "transactionHex", "feeShannons", "storageShannons", "adminRefundShannons", "phase"];
const schema = "ckboost-qa-member-profile/v1";
const maxBytes = 110_000;
const hash = /^0x[0-9a-f]{64}$/;

function requireValid(condition) {
  if (!condition) throw Error("Invalid or outdated QA handoff.");
}
function member(plan) {
  requireValid(plan && Object.keys(plan).length === fields.length && fields.every(k => Object.hasOwn(plan, k)) &&
    plan.phase === "owner-signed" && plan.requiresAdmin === true && plan.lockHash !== admin &&
    hash.test(plan.lockHash) && hash.test(plan.transactionHash) &&
    fields.every(k => k === "requiresAdmin" || k === "previousName" && plan[k] === null || typeof plan[k] === "string"));
  return plan;
}
async function wallet(signer, client, actor) {
  requireValid(qaNameEnabled(location.host) && client.addressPrefix === "ckt" &&
    (await signer.getRecommendedAddressObj()).script.hash() === actor && signer.client === client);
}

export function ExportProfile({plan, signer}) {
  const [failed, setFailed] = useState(false);
  async function download() {
    try {
      const client = signer.client;
      member(plan);
      await verifyQaOnboarding(client, plan);
      await wallet(signer, client, plan.lockHash);
      requireValid(unchanged(plan, localStorage));
      const file = new Blob([JSON.stringify({schema, protocol, plan})], {type:"application/json"});
      requireValid(file.size <= maxBytes);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = "qa-profile-" + plan.transactionHash.slice(2, 14) + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch { setFailed(true); }
  }
  return <>
    <p>This file contains your signed Testnet transaction and profile data. Share it only with the QA administrator.</p>
    <RevampButton variant="secondary" onClick={download}>Save QA receipt</RevampButton>
    {failed && <p role="alert">Could not verify this receipt. Reopen My profile.</p>}
  </>;
}

export function ImportProfile({signer, onLoaded}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const active = useRef(false);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, [signer]);
  async function load(file) {
    if (busy || !file) return;
    setBusy(true); setError(false);
    try {
      const client = signer.client;
      requireValid(file.size <= maxBytes);
      const text = await file.text();
      const packet = JSON.parse(text);
      const plan = member(packet.plan);
      requireValid(JSON.stringify({schema, protocol, plan}) === text);
      await wallet(signer, client, admin);
      await verifyQaOnboarding(client, plan);
      const preview = {...plan, phase:"preview"};
      await exclusiveProfile(preview, async () => {
        await wallet(signer, client, admin);
        requireValid(active.current && !savedOnboarding(admin, localStorage));
        saveReceipt(preview, plan, localStorage);
        onLoaded();
      });
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  return <section style={{maxWidth:"100%",padding:"16px"}}>
    <label>QA administrator · Review a member’s signed profile receipt{" "}
      <input type="file" accept=".json" disabled={busy} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        void load(file);
      }}/>
    </label>
    {busy && <p role="status">Verifying the member signature and Testnet inputs…</p>}
    {error && <p role="alert">Could not verify or store this file. Check the wallet, pending reviews and current Testnet inputs.</p>}
  </section>;
}

// The administrator may have submitted on another device. Restore the exact
// committed body only after checking that the member's witness is unchanged.
// The existing confirmation screen still enforces six blocks and index parity.
export async function refreshMember(client, actor, saved, active) {
  if (saved?.phase !== "owner-signed" || actor !== saved.lockHash) return saved;
  member(saved);
  requireValid(qaNameEnabled(location.host) && client.addressPrefix === "ckt" &&
    /^(?:https:\/\/testnet\.ckb(?:app)?\.dev\/?|wss:\/\/testnet\.ckb(?:app)?\.dev\/ws)$/.test(client.url));
  const result = await client.getTransactionNoCache(saved.transactionHash);
  if (result?.status !== "committed") return saved;
  const tx = result.transaction;
  requireValid(tx.hash() === saved.transactionHash && tx.witnesses[0] === ccc.Transaction.fromBytes(saved.transactionHex).witnesses[0]);
  const receipt = {...saved, phase:"broadcast-attempted", transactionHex:ccc.hexFrom(tx.toBytes())};
  await verifyQaOnboarding(client, receipt);
  requireValid(active());
  saveReceipt(saved, receipt, localStorage);
  return receipt;
}
