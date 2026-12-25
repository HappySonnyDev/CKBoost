import {qaTelegramEnabled} from "./qa-telegram";

const site = "https://ckboost-revamp-qa.netlify.app";
const route = "/revamp/profile/identity";
const telegram = "https://oauth.telegram.org";
const unavailable = "Telegram login is unavailable on this QA site. Please try again later.";
const expired = "Telegram login expired. Please start again.";
const cancelled = "Telegram login was cancelled. No wallet signature was requested.";
type Challenge = {clientId: number; nonce: string; expiresAt: number};
type Proof = {chatTag: string; proof: string; expiresAt: number};

function checkSite(wallet: string) {
  if (typeof window === "undefined" || window.location.origin !== site ||
      window.location.pathname !== route || !qaTelegramEnabled() || !/^0x[0-9a-f]{64}$/.test(wallet)) {
    throw Error(unavailable);
  }
}

async function post(operation: "start" | "verify", data: Record<string,string>) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),18000);
  try {
    const res = await fetch("/api/qa/telegram/" + operation, {
      method:"POST", headers:{"Content-Type":"application/json"}, mode:"same-origin", credentials:"omit",
      cache:"no-store", redirect:"error", referrerPolicy:"no-referrer", signal:controller.signal,
      body: JSON.stringify(data),
    }).catch(() => { throw Error(unavailable); });
    if (res.status === 409) throw Error("This Telegram account is already linked to another QA wallet.");
    if (res.status === 429) throw Error("Too many login attempts. Please wait a minute and try again.");
    if (res.status === 422) throw Error("Telegram could not confirm this login. Please start again.");
    if (!res.ok) throw Error(unavailable);
    return await res.json().catch(() => { throw Error(unavailable); });
  } finally {clearTimeout(timer);}
}

export async function beginTelegramLogin(wallet: string): Promise<Challenge> {
  checkSite(wallet);
  const c = await post("start", {wallet});
  if (!Number.isSafeInteger(c?.clientId) || c.clientId < 1 || typeof c.nonce !== "string" ||
      !/^[\w-]{64}$/.test(c.nonce) || !Number.isSafeInteger(c.expiresAt) ||
      c.expiresAt <= Date.now() || c.expiresAt > Date.now() + 660000) throw Error(unavailable);
  return {clientId:c.clientId,nonce:c.nonce,expiresAt:c.expiresAt};
}

// Same popup protocol as Telegram's login JS. Keep third-party scripts out
// of the wallet page. No tokens in URLs, local storage or navigation state.
function popup(login: Challenge): Promise<string> {
  const url = new URL("/auth", telegram);
  url.search = new URLSearchParams({
    response_type:"post_message", client_id:String(login.clientId), redirect_uri:site+route,
    scope:"openid", nonce:login.nonce,
  }).toString();
  return new Promise((resolve,reject) => {
    let win: Window | null;
    try { win = window.open(url.href, "_blank", "popup,width=550,height=650"); }
    catch { win = null; }
    if (!win) return reject(Error("Allow pop-ups for this QA site, then try Telegram login again."));
    const handle = win;
    let closed = 0;
    function finish(token?:string, error = cancelled) {
      window.clearInterval(timer);
      window.removeEventListener("message", receive);
      window.removeEventListener("pagehide", stop);
      try { handle.close(); } catch { /* The popup can already be closed. */ }
      if (token) resolve(token);
      else reject(Error(error));
    }
    function stop() { finish(); }
    function receive(event: MessageEvent) {
      if (event.origin !== telegram || event.source !== handle) return;
      let body = event.data;
      if (typeof body === "string") {
        if (body.length > 12000) return;
        try { body = JSON.parse(body); } catch { return; }
      }
      if (body?.event !== "auth_result") return;
      if (body.error || typeof body.result !== "string" || !body.result || body.result.length > 8192) finish();
      else finish(body.result);
    }
    const timer = window.setInterval(() => {
      if (Date.now() >= login.expiresAt) finish(undefined, expired);
      else if (handle.closed && ++closed >= 3) finish();
    }, 350);
    window.addEventListener("message", receive);
    window.addEventListener("pagehide", stop);
  });
}

export async function openTelegramLogin(wallet: string, login: Challenge): Promise<Proof> {
  checkSite(wallet);
  if (Date.now() >= login.expiresAt) throw Error(expired);
  const token = await popup(login);
  checkSite(wallet);
  const result = await post("verify", {wallet,nonce:login.nonce,token});
  if (!result || typeof result.chatTag !== "string" || !/^[1-9]\d{18}$/.test(result.chatTag) ||
      typeof result.proof !== "string" || !/^[\w-]{64}$/.test(result.proof) ||
      !Number.isSafeInteger(result.expiresAt) || result.expiresAt <= Date.now() ||
      result.expiresAt > Date.now() + 960000) throw Error(unavailable);
  return {proof:result.proof,chatTag:result.chatTag,expiresAt:result.expiresAt};
}
