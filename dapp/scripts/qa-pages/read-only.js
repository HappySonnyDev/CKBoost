// Defense in depth alongside CSP and the absence of a wallet adapter.
// Reject all submissions, local verification endpoints and arbitrary RPCs.
const endpoints = new Set(["https://testnet.ckbapp.dev/","https://testnet.ckb.dev/"]);
const reads = new Set([
  "get_cells","get_cells_capacity","get_transactions","get_transaction","get_live_cell",
  "get_header","get_header_by_number","get_tip_header","get_tip_block_number",
  "get_block","get_block_by_number","get_block_hash","get_indexer_tip","get_blockchain_info",
  "get_transaction_proof","get_block_median_time","get_current_epoch","get_consensus",
]);
const send = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const req = new Request(input,init);
  const url = new URL(req.url);
  // Reuse only the read-only Points indexer locally. Never contact Netlify.
  if (req.method === "GET" && url.origin === location.origin && url.pathname === "/.netlify/functions/reward-history") {
    const { handler } = await import("@/netlify/functions/reward-history");
    const result = await handler({ httpMethod:"GET", queryStringParameters:Object.fromEntries(url.searchParams) });
    return new Response(result.body,{status:result.statusCode,headers:result.headers});
  }
  if (!endpoints.has(req.url) || req.method !== "POST") throw Error("QA preview accepts only Testnet reads.");
  const data = await req.clone().json();
  if (![data].flat().every(rpc => rpc?.jsonrpc === "2.0" && reads.has(rpc.method))) {
    throw Error("This RPC is unavailable in the read-only QA preview.");
  }
  return send(req,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
};
