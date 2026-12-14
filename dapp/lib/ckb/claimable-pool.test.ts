import {ccc} from "@ckb-ccc/connector-react";
import {addClaimablePoolAssetCellDep} from "./claimable-pool";
import {fetchProtocolCell} from "./protocol-cells";
import {qaCompletionTokenDependency} from "../revamp/qa-completion-token";
import {QA_UDT_TYPE_SCRIPT,QA_UDT_CODE_PIN} from "../revamp/qa-udt-setup";
import {REWARD_QA_PROFILE,REWARD_QA_PROTOCOL} from "../revamp/reward-qa-scope";
import {udtRegistry} from "../services/udt-registry";
let mockRuntime:any=null,mockNetwork="testnet";
jest.mock("@ckb-ccc/connector-react",()=>({ccc:jest.requireActual("@ckb-ccc/core")}));
jest.mock("./isolated-runtime.mjs",()=>({getIsolatedRuntime:()=>mockRuntime}));
jest.mock("./protocol-cells",()=>({fetchProtocolCell:jest.fn()}));
jest.mock("./deployment-manager",()=>({deploymentManager:{getCurrentNetwork:()=>mockNetwork,getContractCodeHash:()=>`0x${"11".repeat(32)}`,getContractOutPoint:()=>({txHash:`0x${"12".repeat(32)}`,index:0})}}));
jest.mock("../revamp/qa-completion-token",()=>({qaCompletionTokenDependency:jest.fn()}));
jest.mock("../services/udt-registry",()=>({udtRegistry:{getTokenByScriptHash:jest.fn()}}));
beforeEach(()=>{jest.clearAllMocks();mockRuntime=null;mockNetwork="testnet";});
function fixture(){const type=ccc.Script.from(QA_UDT_TYPE_SCRIPT),protocol=ccc.Cell.from({outPoint:{txHash:`0x${"44".repeat(32)}`,index:0},cellOutput:{lock:type,type},outputData:"0x"}),contract=ccc.Cell.from({outPoint:{txHash:`0x${"55".repeat(32)}`,index:0},cellOutput:{lock:type,type},outputData:"0x"}),client={findSingletonCellByType:jest.fn(async()=>contract)},tx=ccc.Transaction.from({});jest.mocked(fetchProtocolCell).mockResolvedValue(protocol);jest.mocked(qaCompletionTokenDependency).mockResolvedValue({outPoint:QA_UDT_CODE_PIN.outPoint,depType:"code"});return{type,protocol,contract,client,tx,read:()=>addClaimablePoolAssetCellDep(client as unknown as ccc.Client,tx,type)};}
test("exact private QAUDT claims resolve a pinned withdrawal dependency without global token registration",async()=>{const f=fixture();mockRuntime={network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL}};await f.read();expect(f.tx.cellDeps[0].outPoint.eq(QA_UDT_CODE_PIN.outPoint)).toBe(true);expect(qaCompletionTokenDependency).toHaveBeenCalledWith(f.client,f.protocol,f.type,{requireAccepted:false});expect(udtRegistry.getTokenByScriptHash).not.toHaveBeenCalled();});
test.each(["no runtime","mainnet","other profile","other protocol"])("shared registry lookup remains unchanged for %s",async mode=>{const f=fixture();if(mode!=="no runtime")mockRuntime={network:mode==="mainnet"?"mainnet":"testnet",profileHash:mode==="other profile"?"other":REWARD_QA_PROFILE,protocol:{typeHash:mode==="other protocol"?"other":REWARD_QA_PROTOCOL}};if(mode==="mainnet")mockNetwork="mainnet";jest.mocked(udtRegistry.getTokenByScriptHash).mockReturnValue({contractScript:f.type}as never);await f.read();expect(f.tx.cellDeps[0].outPoint.eq(f.contract.outPoint)).toBe(true);expect(fetchProtocolCell).not.toHaveBeenCalled();expect(qaCompletionTokenDependency).not.toHaveBeenCalled();});
test("QA code/protocol failure never falls back to an unrelated shared token",async()=>{const f=fixture();mockRuntime={network:"testnet",profileHash:REWARD_QA_PROFILE,protocol:{typeHash:REWARD_QA_PROTOCOL}};jest.mocked(qaCompletionTokenDependency).mockRejectedValue(Error("code changed"));await expect(f.read()).rejects.toThrow("code changed");expect(f.tx.cellDeps).toHaveLength(0);expect(udtRegistry.getTokenByScriptHash).not.toHaveBeenCalled();});
