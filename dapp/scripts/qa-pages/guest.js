import { ccc as core } from "@ckb-ccc/core";
export { KnownScript } from "@ckb-ccc/core";
export { ssri } from "@ckb-ccc/ssri";
export { udt } from "@ckb-ccc/udt";

// This entry does not initialize any wallet extension or relay connections.
export const openNotice = () => document.getElementById("guest-info").showModal();
const guest = {
  client: new core.ClientPublicTestnet({url:"https://testnet.ckbapp.dev/",fallbacks:["https://testnet.ckb.dev/"],timeout:10000}),
  open: openNotice,
};
export const ccc = { ...core, useCcc: () => guest, useSigner: () => undefined };
export const usePendingTransactions = () => ({
  activeCount:0, confirmationTarget:6, explorerBaseUrl:"https://pudge.explorer.nervos.org",
});
const unavailable = () => { throw Error("Unavailable in the read-only QA preview."); };
const nostr = { query:unavailable, event:unavailable, req:unavailable };
export const useNostr = () => ({nostr});
export const DEFAULT_NOSTR_RELAYS = [];
export const useNostrStorage = () => ({storeSubmission:unavailable});
export const fetchNeventWithCache = unavailable;
export const validateIsolatedRuntimeConfig = unavailable;
export const makeFundingUpgradedIsolatedRuntimeConfig = unavailable;
