/** @jest-environment-options {"url":"https://ckboost-revamp-qa.netlify.app/revamp/profile/identity"} */
import {beginTelegramLogin,openTelegramLogin} from "../hosted-telegram";
import {qaTelegramEnabled} from "../qa-telegram";

jest.mock("../qa-telegram",()=>({qaTelegramEnabled:jest.fn(()=>true)}));
const wallet="0x"+"7".repeat(64);
const login={clientId:9876543210,nonce:"m".repeat(64),expiresAt:Date.now()+60_000};
const proof={chatTag:"4611686018427387904",proof:"n".repeat(64),expiresAt:Date.now()+100_000};
const original=global.fetch;
const send=jest.fn();
const answer=(data:unknown)=>send.mockResolvedValueOnce({ok:true,status:200,json:async()=>data});
const telegram="https://oauth.telegram.org";
beforeEach(()=>{
  global.fetch=send;
  send.mockReset();
  jest.mocked(qaTelegramEnabled).mockReturnValue(true);
});
afterEach(()=>{global.fetch=original;jest.restoreAllMocks();});

test("only opens a QA Telegram login, ignores other windows and sends its token only to the same-origin verifier",async()=>{
  answer(login);
  const challenge=await beginTelegramLogin(wallet);
  const child={close:jest.fn(),closed:false} as unknown as Window;
  const open=jest.spyOn(window,"open").mockReturnValue(child);
  answer(proof);
  const done=openTelegramLogin(wallet,challenge);
  const url=new URL(String(open.mock.calls[0][0]));
  expect(url.origin+url.pathname).toBe(telegram+"/auth");
  expect(Object.fromEntries(url.searchParams)).toEqual({scope:"openid",client_id:String(login.clientId),
    response_type:"post_message",redirect_uri:window.location.href,nonce:login.nonce});
  const message=(origin:string,source:Window)=>window.dispatchEvent(new MessageEvent("message",{
    origin,source,data:JSON.stringify({event:"auth_result",result:"memory-only"}),
  }));
  message("https://example.invalid",child);
  message(telegram,window);
  expect(send).toHaveBeenCalledTimes(1);
  message(telegram,child);
  await expect(done).resolves.toEqual(proof);
  expect(send).toHaveBeenLastCalledWith("/api/qa/telegram/verify",expect.objectContaining({
    method:"POST",mode:"same-origin",credentials:"omit",redirect:"error",cache:"no-store",
    body:JSON.stringify({wallet,nonce:login.nonce,token:"memory-only"}),
  }));
  expect(child.close).toHaveBeenCalledTimes(1);
  expect(localStorage.length+sessionStorage.length).toBe(0);
});

test("no popup for expired logins and no requests from a different runtime",async()=>{
  const open=jest.spyOn(window,"open").mockReturnValue(null);
  await expect(openTelegramLogin(wallet,{...login,expiresAt:0})).rejects.toThrow("expired");
  jest.mocked(qaTelegramEnabled).mockReturnValue(false);
  await expect(beginTelegramLogin(wallet)).rejects.toThrow("unavailable");
  await expect(openTelegramLogin(wallet,login)).rejects.toThrow("unavailable");
  expect(open).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

test("popup blocks and provider errors never expose raw login data",async()=>{
  const open=jest.spyOn(window,"open").mockReturnValue(null);
  await expect(openTelegramLogin(wallet,login)).rejects.toThrow("pop-ups");
  const child={close:jest.fn(),closed:false} as unknown as Window;
  open.mockReturnValue(child);
  const result=openTelegramLogin(wallet,login);
  window.dispatchEvent(new MessageEvent("message",{source:child, origin:telegram,
    data:{event:"auth_result",error:"private response"}}));
  await expect(result).rejects.toThrow("cancelled");
  expect(send).not.toHaveBeenCalled();
});
