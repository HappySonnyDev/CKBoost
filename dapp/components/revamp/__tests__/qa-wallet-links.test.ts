import {ccc} from "@ckb-ccc/connector-react";
import {localQaWalletController} from "../../wallet-provider";

// Jest runs CommonJS. Exercise the exact CCC controller used by connector-react.
jest.mock("@ckb-ccc/connector-react",()=>{
  const {createRequire}=jest.requireActual<typeof import("node:module")>("node:module");
  const connector=createRequire(require.resolve("@ckb-ccc/connector-react")).resolve("@ckb-ccc/connector");
  return jest.requireActual(createRequire(connector).resolve("@ckb-ccc/ccc"));
});
jest.mock("@/lib/ckb/isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>null}));

function fixture() {
  const controller=localQaWalletController(true,"localhost")!;
  const context:ccc.SignersControllerRefreshContext={
    client:new ccc.ClientPublicTestnet(),appName:"QA",appIcon:"",
    preferredNetworks:[],onUpdate:jest.fn(),wallets:[],
  };
  return {controller,context};
}

it("preserves the default connector outside isolated loopback QA",()=>{
  expect(localQaWalletController(false,"localhost")).toBeUndefined();
  expect(localQaWalletController(true,"localhost.example.com")).toBeUndefined();
  expect(localQaWalletController(true,"")).toBeUndefined();
  expect(localQaWalletController(true,"127.0.0.1")).toBeDefined();
});

it.each(["MetaMask","OKX Wallet"])("does not pass the local URL to a mobile %s fallback",async name=>{
  const {controller,context}=fixture();
  const open=jest.spyOn(window,"open").mockImplementation(()=>null);
  try {
    await controller.addDummySigners(context);
    const entry=context.wallets.find(w=>w.name===name)!.signers[0].signer;
    await expect(entry.connect()).rejects.toThrow("check site access");
    await expect(entry.isConnected()).resolves.toBe(false);
    expect(open).not.toHaveBeenCalled();
  } finally {open.mockRestore();}
});

it.each([true,false])("retains a real MetaMask provider whether it arrives first or last (first=%s)",async first=>{
  const {controller,context}=fixture();
  const signer={connect:jest.fn()} as unknown as ccc.Signer;
  const announce=()=>controller.addSigners("MetaMask","",[{name:"EVM",signer}],context);
  if(first)await announce();
  await controller.addDummySigners(context);
  if(!first)await announce();
  expect(context.wallets.find(w=>w.name==="MetaMask")!.signers.map(s=>s.signer)).toEqual([signer]);
  expect(signer.connect).not.toHaveBeenCalled();
});
