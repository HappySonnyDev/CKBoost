import type {ccc} from "@ckb-ccc/connector-react";

export type PoolAsset = "ckb" | "points" | "qaudt";
export type PoolScope = {signer: ccc.Signer; actor: string; campaignId?: string};
export type PoolGuard = () => boolean;
export type PoolMember = {lockHash: string; amount: bigint; claimed: boolean; name?: string; address?: string};
export type ManagedPool = {
  id: string; campaignId: string; campaignTitle: string; questId: number; questTitle: string;
  asset: PoolAsset; remaining: bigint; storage: bigint; claimed: number; total: number;
  members: PoolMember[]; concluded: boolean; cell: ccc.Cell;
};
export type RecoveryMode = "recover" | "all" | "force";
export type PoolStage = "preparing" | "wallet" | "submitting" | "confirming" | "confirmed";
export type RecoveryPreview = {
  address: string; fee: bigint; tokenStorage: bigint; returnedCkb: bigint;
  pools: ManagedPool[]; mode: RecoveryMode;
};
export type PoolReceipt = {
  txHash: string; actor: string; mode: RecoveryMode;
  pools: Pick<ManagedPool,"id"|"campaignId"|"campaignTitle"|"asset"|"remaining"|"storage">[];
  status: "signed" | "pending" | "confirmed" | "rejected"; createdAt: number;
  fee: bigint; tokenStorage: bigint; returnedCkb: bigint;
};
