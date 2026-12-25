const {chromium}=require(process.env.PLAYWRIGHT_PATH || "playwright");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const site="https://ckboost-revamp-qa.netlify.app";
const dir=process.argv[2];
const reads=new Set(["get_cells","get_cells_capacity","get_transactions","get_transaction","get_live_cell","get_block","get_block_by_number","get_block_hash","get_header","get_header_by_number","get_tip_header","get_tip_block_number","get_indexer_tip","get_blockchain_info","get_consensus","get_transaction_proof","get_block_median_time","get_current_epoch"]);
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true});
  try {
    const context=await browser.newContext({serviceWorkers:"block"});
    const report={blocked:[],errors:[],routes:{},rpc:0};
    await context.route("**/*",async route=>{
      const req=route.request(), url=new URL(req.url());
      if (url.origin===site && req.method()==="GET") {
        if(!dir) return route.continue();
        const file=url.pathname.startsWith("/revamp")?"/index.html":url.pathname;
        const local=path.join(dir,"public",file);
        if (!fs.existsSync(local) || !fs.statSync(local).isFile()) return route.fulfill({status:404});
        const policy=fs.readFileSync(path.join(dir,"netlify.toml"),"utf8").match(/Content-Security-Policy = "(.+)"/)[1];
        return route.fulfill({path:local,headers:{"Content-Security-Policy":policy}});
      }
      if(["https://testnet.ckbapp.dev/","https://testnet.ckb.dev/"].includes(url.href)&&req.method()==="POST"){
        const body=req.postDataJSON();
        if([body].flat().every(c=>reads.has(c.method)) && !/077a64a38a313aa4c11aea53356b2448d6098afdc22c7955dffb963abcec2c4f|73bd77dcbe8bc89dccdfb400d9d032d9561b2eecb322cf948d414951a53ff9c1/i.test(req.postData())){
          report.rpc++;
          return route.continue();
        }
      }
      report.blocked.push([req.method(),url.origin,url.pathname.slice(0,40)]);
      return route.abort("blockedbyclient");
    });
    const page=await context.newPage();
    page.setDefaultTimeout(12500);
    page.on("pageerror",e=>report.errors.push(e.message.slice(0,150)));
    page.on("console",m=>{if(m.type()==="error"&&!/Failed to load resource/.test(m.text())) report.errors.push(m.text().slice(0,165));});
    async function visit(name){
      await page.goto(site+"/revamp"+name,{waitUntil:"domcontentloaded"});
      await page.locator("#app").getByText(/Connect wallet|access denied|connect your wallet|page is unavailable|wallet required|Connect a wallet/i).first().waitFor({timeout:4000}).catch(()=>{});
      // Avoid interrupting the protocol lookup with the next navigation.
      // Leaderboard and Tipping can continue polling beyond this window.
      await page.waitForLoadState("networkidle",{timeout:9500}).catch(error=>{
        if (error.name!=="TimeoutError") throw error;
      });
      const t=await page.locator("body").innerText();
      report.routes[name||"/"]=t.replace(/^[\s\S]*?personal information\./,"").trim().slice(-128);
    }
    await visit("");
    const button=page.getByRole("button",{name:/^Connect wallet$/i}).first();
    if(await button.isVisible()){
      await button.click();
      await page.locator("ccc-connector ccc-selecting-scene").first().waitFor({state:"visible"});
      report.wallet=true;
      await page.keyboard.press("Escape");
      await page.locator("article[data-campaign-status]").first().waitFor().catch(()=>{});
      report.cards=await page.locator("article[data-campaign-status]").count();
    }
    await visit("/profile/identity");
    await page.getByRole("heading",{level:1,name:"Verify identity"}).waitFor();
    await page.reload({waitUntil:"domcontentloaded"});
    await page.getByRole("region",{name:"Telegram",exact:true}).getByRole("button",{name:"Connect wallet"}).waitFor();
    for (const name of ["/admin","/admin/users","/admin/tipping","/profile","/leaderboard","/tipping","/campaigns/new","/testnet-setup"]) await visit(name);
    await page.setViewportSize({width:390,height:844});
    await visit("/leaderboard");
    report.mobileOverflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    console.log(JSON.stringify({...report,errors:[...new Set(report.errors)].slice(0,6)},null,2));
    assert(!report.blocked.length && !report.errors.length && report.wallet && report.cards && report.rpc && report.mobileOverflow<=1);
    assert.match(report.routes["/testnet-setup"],/unavailable/);
    for(const name of ["/admin","/admin/users","/admin/tipping"])assert.match(report.routes[name],/Connect wallet/);
  } finally {await browser.close();}
})().catch(err=>{console.error(err.message);process.exitCode=1;});
