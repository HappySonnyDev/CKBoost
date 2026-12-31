const site = "https://ckboost-revamp-qa.netlify.app";
const siteId = "0666e979-ff70-45ab-8ad2-cc385406114b";
const reply = (status, data={}) => Response.json(data,{status,headers:{
  "Cache-Control":"no-store", "X-Content-Type-Options":"nosniff","Cross-Origin-Resource-Policy":"same-origin"
}});
// Public Testnet explorer only. The caller reconstructs the script and checks
// its hash against the selected contributor before using the address.
export default async function resolve(request, context) {
  const url = new URL(request.url);
  if (context.site?.id!==siteId || url.origin!==site || url.pathname!=="/api/resolve-lock-script" ||
      (context.deploy?.context && context.deploy.context!=="production")) return reply(404);
  if (request.method!=="GET") return reply(405);
  const match=url.search.match(/^\?hash=(0x[a-f0-9]{64})$/);
  if (!match) return reply(400);
  try {
    const response = await fetch("https://testnet-api.explorer.nervos.org/api/v1/suggest_queries?q="+match[1]+"&filter_by=0", {
      headers:{accept:"application/vnd.api+json"}, redirect:"error", signal:AbortSignal.timeout(8000)
    });
    if(!response.ok) return reply(502);
    const script = (await response.json()).data?.[0]?.attributes?.lock_script;
    if(!script) return reply(404);
    const {args,code_hash,hash_type}=script;
    if(!/^0x([a-f0-9]{2}){0,1024}$/.test(args) || !/^0x[a-f0-9]{64}$/.test(code_hash) ||
        !["data","type","data1","data2"].includes(hash_type)) return reply(502);
    return reply(200,{args,code_hash,hash_type});
  } catch {return reply(503);}
}
export const config={path:"/api/resolve-lock-script",method:"GET",rateLimit:{action:"rate_limit",aggregateBy:["ip","domain"],windowSize:60,windowLimit:30}};
