import {StrictMode} from "react";
import {fireEvent,render,screen} from "@testing-library/react";
import {RewardWorkflowSetup} from "../reward-workflow-setup";
import {RevampThemeProvider} from "../theme";
import {readConfirmedRewardWorkflowCode} from "@/lib/revamp/reward-workflow-code";
const mockClient={};
jest.mock("@ckb-ccc/connector-react",()=>({ccc:{...jest.requireActual("@ckb-ccc/core"),useCcc:()=>({client:mockClient})}}));
jest.mock("../site-shell",()=>({RevampSiteShell:({children}:{children:React.ReactNode})=><div>{children}</div>}));
jest.mock("../reward-workflow-initialization",()=>({RewardWorkflowInitialization:()=> <h2>Initialize pool action</h2>}));
jest.mock("@/lib/revamp/reward-workflow-deployment",()=>({REWARD_WORKFLOW_RELEASE:{code:{dataHash:"QA code"},verified:{nativeGroups:15,vmGroups:14,codecTests:11}}}));
jest.mock("@/lib/revamp/reward-workflow-code",()=>({WORKFLOW_CODE:{transactionHash:`0x${"4".repeat(64)}`},readConfirmedRewardWorkflowCode:jest.fn()}));
beforeEach(()=>{jest.clearAllMocks();jest.mocked(readConfirmedRewardWorkflowCode).mockResolvedValue({confirmations:6}as never);});
function mount(strict=false){const content=<RevampThemeProvider><RewardWorkflowSetup/></RevampThemeProvider>;return render(strict?<StrictMode>{content}</StrictMode>:content);}
test("recognizes deployed code without browser receipts and never offers redeployment",async()=>{mount();await screen.findByText(/Completed · 6 confirmations/);expect(await screen.findByText("Initialize pool action")).toBeInTheDocument();expect(screen.queryByRole("button",{name:/Sign.*deploy/})).not.toBeInTheDocument();});
test("does not expose initialization when deployed code verification fails",async()=>{jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValue(Error("Code hash mismatch"));mount();expect(await screen.findByRole("alert")).toHaveTextContent("Code hash mismatch");expect(screen.queryByText("Initialize pool action")).not.toBeInTheDocument();});
test("recheck recovers failed read without any signing action",async()=>{jest.mocked(readConfirmedRewardWorkflowCode).mockRejectedValueOnce(Error("RPC unavailable"));mount();await screen.findByRole("alert");fireEvent.click(screen.getByRole("button",{name:"Recheck deployed code"}));await screen.findByText("Initialize pool action");expect(readConfirmedRewardWorkflowCode).toHaveBeenCalledTimes(2);});
test("StrictMode replay finishes the canonical code check",async()=>{mount(true);await screen.findByText("Initialize pool action");expect(screen.getByRole("link",{name:"View code deployment"})).toHaveAttribute("href",`https://testnet.explorer.nervos.org/transaction/0x${"4".repeat(64)}`);});
