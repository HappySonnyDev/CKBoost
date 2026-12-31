// Private to the isolated signing site. An opaque, short-lived nonce binds
// Telegram's signed login to the requesting wallet and QA protocol.
import {createHmac,randomBytes,timingSafeEqual} from "node:crypto";
import {createRemoteJWKSet, jwtVerify} from "jose";
const issuer = "https://oauth.telegram.org";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"), {timeoutDuration:6500});
const protocol = "0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034";
const authTime = 600, proofTime = 900;

export class InvalidLogin extends Error {}
export class Linked extends Error {}
const ensure = ok => {if (!ok) throw new InvalidLogin();};

async function secret(store) {
  // Site-scoped, strongly consistent, never published or used for wallet
  // signing. Retain across releases so the same subject gets the same tag.
  const key = "private/telegram-v1";
  let value = await store.get(key);
  if (value === null) {
    await store.set(key,randomBytes(32).toString("hex"),{onlyIfNew:true});
    value = await store.get(key);
  }
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value)) throw Error("Storage unavailable");
  return Buffer.from(value,"hex");
}

export async function verifier(store, clientId, jwks = keys) {
  if (!/^[1-9][0-9]{4,14}$/.test(clientId)) throw Error("QA Login not configured");
  const salt = await secret(store);
  const mac = (...parts) => createHmac("sha256",salt).update(JSON.stringify([protocol,clientId,...parts])).digest();
  const now = () => Math.floor(Date.now()/1000);
  function ticket(purpose,wallet,tag,issued = now(),rand = randomBytes(12)) {
    const body = Buffer.alloc(16);
    body.writeUInt32BE(issued);
    rand.copy(body,4);
    return Buffer.concat([body,mac(purpose,wallet,tag,body.toString("hex"))]).toString("base64url");
  }
  function check(ticketValue,purpose,wallet,tag,ttl) {
    ensure(typeof ticketValue === "string" && /^[\w-]{64}$/.test(ticketValue));
    const data = Buffer.from(ticketValue,"base64url");
    const issued = data.readUInt32BE();
    ensure(issued <= now()+5 && issued+ttl > now());
    ensure(timingSafeEqual(mac(purpose,wallet,tag,data.subarray(0,16).toString("hex")),data.subarray(16)));
    return issued;
  }
  function start(wallet) {
    const issued = now();
    return {clientId:Number(clientId),nonce:ticket("login",wallet,"",issued),expiresAt:(issued+authTime)*1000};
  }
  async function verify({wallet,nonce,token}) {
    const issued = check(nonce,"login",wallet,"",authTime);
    ensure(typeof token === "string" && token.length <= 8192);
    let claims;
    try {
      const result = await jwtVerify(token,jwks,{issuer,audience:clientId,algorithms:["RS256"],
        requiredClaims:["sub","iat","exp","nonce"],maxTokenAge:"10m",clockTolerance:5});
      claims = result.payload;
    } catch {throw new InvalidLogin();}
    ensure(claims.aud === clientId && claims.nonce === nonce && claims.iat >= issued-5 &&
      Number.isSafeInteger(claims.iat) && claims.exp > now() && typeof claims.sub === "string" &&
      claims.sub.length > 0 && claims.sub.length <= 255);
    const digest = mac("tag",claims.sub);
    const chatTag = ((digest.readBigUInt64BE() & ((1n<<62n)-1n)) | (1n<<62n)).toString();
    const owner = await store.get("linked/"+chatTag);
    if (owner !== null && owner !== wallet) throw new Linked();
    // Only the first successful login consumes a challenge. Never store a
    // raw Telegram ID, OAuth token, profile, phone number or private message.
    const login = mac("used",nonce).toString("hex");
    const result = await store.set("logins/"+login,"1",{onlyIfNew:true});
    ensure(result.modified);
    const time = now();
    return {chatTag,proof:ticket("proof",wallet,chatTag,time),expiresAt:(time+proofTime)*1000};
  }
  function authorize(plan,proof) {
    check(proof,"proof",plan.lockHash,plan.telegramTag,proofTime);
  }
  async function commit(plan,proof) {
    // Only after the member signature and exact transaction are verified.
    // Retry an interrupted response only for the same transaction.
    authorize(plan,proof);
    async function reserve(key,value) {
      const result = await store.set(key,value,{onlyIfNew:true});
      if (!result.modified && await store.get(key) !== value) throw new Linked();
    }
    await reserve("proofs/"+mac("used",proof).toString("hex"),plan.transactionHash);
    await reserve("linked/"+plan.telegramTag,plan.lockHash);
  }
  return {start,verify,authorize,commit};
}
