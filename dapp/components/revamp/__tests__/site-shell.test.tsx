import "@testing-library/jest-dom";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useHeaderAccount } from "@/lib/revamp/use-header-account";
import {version} from "@/package.json";
import { ProtocolData } from "ssri-ckboost/types";
import { RevampHeaderAccount, RevampSiteHeader } from "../site-shell";
import type { ccc } from "@ckb-ccc/connector-react";

const mockOpen=jest.fn();
const mockDisconnect=jest.fn();
const mockAddress=jest.fn();
const mockReadIdentity=jest.fn();
const mockVerifyLink=jest.fn();
let mockPending=2;
let mockNetworkPrefix = "ckt";
const mockRefresh=jest.fn();
jest.mock("next/navigation",()=>({usePathname:()=>"/revamp"}));
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{useCcc:()=>({open:mockOpen,disconnect:mockDisconnect,client:{addressPrefix:mockNetworkPrefix}}),hexFrom:(value:string)=>value,Address:{fromString:(value:string)=>mockAddress(value)}}}));
jest.mock("@/lib/providers/pending-transaction-provider",()=>({usePendingTransactions:()=>({activeCount:mockPending})}));
jest.mock("@/lib/revamp/profile-model",()=>({
  withProfileDeadline:(read:(signal:AbortSignal)=>unknown,signal:AbortSignal)=>read(signal),
  makeProfileReadScope:(_client:unknown,_protocol:unknown,address:unknown)=>address,
  readProfileIdentity:(scope:unknown,signal:AbortSignal)=>mockReadIdentity(scope,signal),
}));
jest.mock("@/lib/revamp/qa-telegram",()=>({tippingVerificationHref:()=>mockVerifyLink()}));
jest.mock("@/lib/providers/protocol-provider",()=>({useProtocol:()=>({protocolCell:null})}));
jest.mock("@/lib/revamp/discovery-provider",()=>({useDiscovery:()=>({protocolCell:null,protocolLoading:false,protocolError:null})}));
jest.mock("@/lib/revamp/use-header-account",()=>({useHeaderAccount:jest.fn()}));
jest.mock("../theme",()=>({useRevampTheme:()=>({theme:"dark",toggleTheme:jest.fn()})}));

beforeEach(() => {
  mockOpen.mockClear(); mockRefresh.mockClear(); mockNetworkPrefix="ckt"; mockPending=2;
  mockDisconnect.mockClear(); mockReadIdentity.mockReset(); mockAddress.mockReset(); mockVerifyLink.mockReset();
});

it("reports the live client network and app release without relying on a stale wallet address",()=>{
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-current-wallet",displayAddress:"ckt1...llet",lockHash:null,points:null,pointsStatus:"loading",error:null,isLoading:true,refresh:mockRefresh,refreshPoints:jest.fn()});
  const {rerender}=render(<RevampSiteHeader/>);
  fireEvent.keyDown(screen.getByRole("button",{name:/^Open wallet/}), {key:"ArrowDown"});
  expect(screen.getByText("CKB Testnet")).toBeVisible();
  expect(screen.getByText("v"+version)).toBeVisible();
  mockNetworkPrefix="ckb";
  rerender(<RevampSiteHeader/>);
  expect(screen.getByText("CKB Mainnet")).toBeVisible();
  mockNetworkPrefix="unknown";
  rerender(<RevampSiteHeader/>);
  expect(within(screen.getByRole("group",{name:"Network and app version"})).getByText("Unavailable")).toBeVisible();
  expect(screen.queryByText("CKB Mainnet")).toBeNull();
  expect(mockOpen).not.toHaveBeenCalled();
});

it("shows the current address and exact spendable Points in the connected wallet trigger",()=>{
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-current-wallet",displayAddress:"ckt1...llet",points:9007199254740993123n,error:null,isLoading:false,refresh:mockRefresh} as unknown as ReturnType<typeof useHeaderAccount>);
  render(<RevampSiteHeader/>);
  expect(screen.getByText("ckt1...llet")).toBeInTheDocument();
  expect(screen.getByText("9,007,199,254,740,993,123")).toBeInTheDocument();
  const wallet=screen.getByRole("button",{name:"Open wallet ckt1-current-wallet, 2 pending transactions"});
  fireEvent.keyDown(wallet, {key:"ArrowDown"});
  expect(screen.getByRole("menuitem",{name:"My profile"})).toHaveAttribute("href","/revamp/profile");
  expect(mockOpen).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("menuitem",{name:"Manage wallet"}));
  expect(mockOpen).toHaveBeenCalledTimes(1);
});

it("keeps the guest connector a native button so Enter and Space can activate it",()=>{
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:false,address:null,displayAddress:null,lockHash:null,points:null,pointsStatus:"disconnected",isLoading:false,error:null,refresh:mockRefresh,refreshPoints:jest.fn()});
  render(<RevampSiteHeader/>);
  const connect=screen.getByRole("button",{name:/^Connect wallet/});
  expect(connect).not.toHaveAttribute("aria-haspopup");
  connect.focus();
  for (const key of ["Enter"," "]) {
    expect(fireEvent.keyDown(connect,{key})).toBe(true);
    expect(fireEvent.keyUp(connect,{key})).toBe(true);
  }
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

it("keeps the notification placeholder visibly labelled and disabled",()=>{
  connected();
  render(<RevampSiteHeader/>);
  const bell=screen.getByRole("button",{name:"Notifications (coming soon)"});
  expect(bell).toBeDisabled();
  expect(bell).toHaveAttribute("title","Notifications are coming soon");
});

it("opens the wallet connector when disconnected and closes the menu after an account change",()=>{
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:false,address:null,displayAddress:null,points:null,error:null,isLoading:false,refresh:mockRefresh} as unknown as ReturnType<typeof useHeaderAccount>);
  const {rerender}=render(<RevampSiteHeader/>);
  fireEvent.click(screen.getByRole("button",{name:"Connect wallet, 2 pending transactions"}));
  expect(mockOpen).toHaveBeenCalledTimes(1);
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-A",displayAddress:"ckt1...A",points:1n,error:null,isLoading:false,refresh:mockRefresh} as unknown as ReturnType<typeof useHeaderAccount>);
  rerender(<RevampSiteHeader/>);
  fireEvent.keyDown(screen.getByRole("button",{name:"Open wallet ckt1-A, 2 pending transactions"}),{key:"ArrowDown"});
  expect(screen.getByRole("menuitem",{name:"My profile"})).toBeInTheDocument();
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-B",displayAddress:"ckt1...B",points:2n,error:null,isLoading:false,refresh:mockRefresh} as unknown as ReturnType<typeof useHeaderAccount>);
  rerender(<RevampSiteHeader/>);
  expect(screen.queryByRole("menuitem",{name:"My profile"})).not.toBeInTheDocument();
});

it("shows an unknown balance without fabricating zero Points",()=>{
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:null,displayAddress:null,points:null,error:"Balance unavailable",isLoading:false} as ReturnType<typeof useHeaderAccount>);
  render(<RevampSiteHeader/>);
  expect(screen.getByLabelText("Points balance unavailable")).toHaveTextContent("—");
  expect(screen.queryByText("0")).not.toBeInTheDocument();
});

it("shows admin entry only for the current wallet's current protocol grant",()=>{
  const lockHash = `0x${"ab".repeat(32)}` as ccc.Hex;
  const protocolCell = {outputData:"current-protocol"} as unknown as ccc.Cell;
  const decode = jest.spyOn(ProtocolData,"decode").mockReturnValue({protocol_config:{admin_lock_hash_vec:[lockHash]}} as unknown as ReturnType<typeof ProtocolData.decode>);
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-admin",lockHash,displayAddress:"ckt1...admin",points:1n,pointsStatus:"ready",error:null,isLoading:false,refresh:mockRefresh,refreshPoints:jest.fn()});
  const {rerender} = render(<RevampHeaderAccount protocolCell={protocolCell} />);
  expect(screen.getByRole("link",{name:"Admin console"})).toHaveAttribute("href","/revamp/admin");
  fireEvent.keyDown(screen.getByRole("button",{name:"Open wallet ckt1-admin, 2 pending transactions"}),{key:"ArrowDown"});
  expect(screen.getByRole("menuitem",{name:"Admin console"})).toHaveAttribute("href","/revamp/admin");
  rerender(<RevampHeaderAccount protocolCell={protocolCell} protocolError="Current protocol unavailable" />);
  expect(screen.queryByRole("link",{name:"Admin console"})).not.toBeInTheDocument();
  expect(screen.queryByRole("menuitem",{name:"Admin console"})).not.toBeInTheDocument();
  jest.mocked(useHeaderAccount).mockReturnValue({isConnected:true,address:"ckt1-member",lockHash:`0x${"cd".repeat(32)}`,displayAddress:"ckt1...member",points:1n,pointsStatus:"ready",error:null,isLoading:false,refresh:mockRefresh,refreshPoints:jest.fn()});
  rerender(<RevampHeaderAccount protocolCell={protocolCell} />);
  expect(screen.queryByRole("link",{name:"Admin console"})).not.toBeInTheDocument();
  decode.mockRestore();
});

function connected(address = "ckt1-qa-1234567890") {
  const account = {isConnected: true, address, displayAddress: "ckt1…7890", lockHash: "0x" + "ab".repeat(32),
    points: 6n, pointsStatus: "ready", isLoading: false, error: null, refresh: mockRefresh, refreshPoints: jest.fn()} as ReturnType<typeof useHeaderAccount>;
  jest.mocked(useHeaderAccount).mockReturnValue(account);
  return account;
}

function openMenu() {
  fireEvent.keyDown(screen.getByRole("button", {name:/^Open wallet/}), {key:"ArrowDown"});
}

it("copies the current full CKB address without opening the menu or signer, even after switching", async () => {
  const writeText = jest.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error("denied"));
  const previous = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {value: {writeText}, configurable: true});
  try {
    const first = connected();
    const {rerender} = render(<RevampSiteHeader/>);
    fireEvent.click(screen.getByRole("button", {name: "Copy connected wallet address"}));
    expect(await screen.findByText("Wallet address copied.")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(first.address);
    expect(screen.queryByRole("menu")).toBeNull();
    const second = connected("ckt1-another-1234567890");
    rerender(<RevampSiteHeader/>);
    expect(screen.queryByText("Wallet address copied.")).toBeNull();
    openMenu();
    fireEvent.click(screen.getByRole("menuitem", {name:"Copy wallet address"}));
    expect(await screen.findByRole("alert")).toHaveTextContent("Copy failed");
    expect(writeText).toHaveBeenLastCalledWith(second.address);
    expect(mockOpen).not.toHaveBeenCalled();
  } finally {
    if (previous) Object.defineProperty(navigator, "clipboard", previous);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("refreshes only points on completion without resetting the connected identity", () => {
  const account = connected();
  const {rerender} = render(<RevampSiteHeader/>);
  mockPending = 0;
  rerender(<RevampSiteHeader/>);
  expect(account.refreshPoints).toHaveBeenCalledTimes(1);
  expect(mockRefresh).not.toHaveBeenCalled();
  openMenu();
  fireEvent.click(screen.getByRole("menuitem",{name:"Refresh points"}));
  expect(account.refreshPoints).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("menu")).toBeVisible();
  expect(mockDisconnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("menuitem",{name:"Disconnect wallet"}));
  expect(mockDisconnect).toHaveBeenCalledTimes(1);
});

it("checks only the open wallet, distinguishes errors from unverified, and never opens a live identity link in QA", async () => {
  const account = connected();
  mockAddress.mockResolvedValue({lockHash: account.lockHash});
  mockReadIdentity.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce({verifiedTelegram:false}).mockResolvedValueOnce({verifiedTelegram:true});
  mockVerifyLink.mockReturnValue(null);
  render(<RevampHeaderAccount protocolCell={{outputData:"0x"} as unknown as ccc.Cell}/>);
  expect(mockReadIdentity).not.toHaveBeenCalled();
  openMenu();
  fireEvent.click(await screen.findByRole("menuitem", {name:"Retry verification"}));
  expect(await screen.findByText("Unverified")).toBeVisible();
  expect(screen.queryByRole("menuitem", {name:"Verify identity"})).toBeNull();
  fireEvent.click(screen.getByRole("menuitem",{name:"Check verification"}));
  expect(await screen.findByText("Verified")).toBeVisible();
  expect(mockOpen).not.toHaveBeenCalled();
  expect(mockDisconnect).not.toHaveBeenCalled();
});

it("drops a prior wallet's pending verification even if it resolves after account replacement", async () => {
  const first = connected();
  mockAddress.mockResolvedValue({lockHash:first.lockHash});
  let finish!: (value: {verifiedTelegram:boolean}) => void;
  const pending = new Promise(resolve => {finish = resolve;});
  mockReadIdentity.mockReturnValueOnce(pending);
  const cell = {outputData:"0x"} as unknown as ccc.Cell;
  const {rerender} = render(<RevampHeaderAccount protocolCell={cell} />);
  await act(async () => openMenu());
  expect(mockReadIdentity).toHaveBeenCalledTimes(1);
  connected("ckt1-replaced");
  rerender(<RevampHeaderAccount protocolCell={cell}/>);
  expect(mockReadIdentity.mock.calls[0][1].aborted).toBe(true);
  await act(async () => finish({verifiedTelegram:true}));
  expect(screen.queryByText("Verified")).toBeNull();
  expect(screen.queryByRole("menu")).toBeNull();
});
