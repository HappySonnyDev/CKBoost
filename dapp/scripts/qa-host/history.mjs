// The Points index is derived in this browser using only the pinned QA RPC.
export async function rewardHistory(input, options) {
  const url = new URL(input, location.origin);
  if (url.origin !== location.origin || url.pathname !== "/.netlify/functions/reward-history" ||
      (options?.method ?? "GET") !== "GET") throw Error("Unexpected QA history request.");
  const {handler} = await import("@/netlify/functions/reward-history");
  const result = await handler({httpMethod:"GET",queryStringParameters:Object.fromEntries(url.searchParams)});
  return new Response(result.body,{status:result.statusCode,headers:result.headers});
}
