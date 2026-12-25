"use client";

import { ccc } from "@ckb-ccc/connector-react";
import { useQuery } from "@tanstack/react-query";
import { makeProfileReadScope, readProfileIdentity } from "@/lib/revamp/profile-model";
import { resolvePublicWallet } from "@/lib/revamp/public-wallet";
import { ProfileAvatar } from "./profile-avatar";
import styles from "./campaign-creator.module.css";

type Creator = {
  name: string;
  lockHash: string | null;
  transactionHash?: ccc.Hex;
  client?: ccc.Client;
  protocolCell?: ccc.Cell | null;
};

export function CampaignCreator({name, lockHash, client, protocolCell, transactionHash}: Creator) {
  const fallback = name && name !== lockHash ? name : "Unknown organizer";
  if (!client || !protocolCell || !lockHash || !/^0x[0-9a-f]{64}$/i.test(lockHash)) {
    return <CreatorRow name={fallback} lockHash={lockHash} />;
  }
  return <ResolvedCreator name={fallback} lockHash={lockHash.toLowerCase() as ccc.Hex}
    client={client} protocolCell={protocolCell} transactionHash={transactionHash} />;
}

function ResolvedCreator({name, lockHash, client, protocolCell, transactionHash}: {
  transactionHash?: ccc.Hex;
  name: string; lockHash: ccc.Hex; client: ccc.Client; protocolCell: ccc.Cell;
}) {
  const network = client.addressPrefix === "ckb" ? "mainnet" : "testnet";
  const protocolHash = protocolCell.cellOutput.type?.hash();
  const wallet = useQuery({
    queryKey: ["public-wallet", network, protocolHash, lockHash],
    queryFn: ({signal}) => resolvePublicWallet({client}, lockHash, signal, transactionHash),
    staleTime: 300_000, retry: false,
  });
  const profile = useQuery({
    queryKey: ["public-contributor", network, protocolHash, lockHash, protocolCell.outPoint.txHash, "identity"],
    enabled: !!wallet.data, staleTime: 30_000, retry: false,
    queryFn: ({signal}) => {
      const address = ccc.Address.fromScript(wallet.data!.lock, client);
      return readProfileIdentity(makeProfileReadScope(client, protocolCell, address, network), signal);
    },
  });
  return <CreatorRow name={profile.data?.displayName?.trim() || name} lockHash={lockHash} avatar={profile.data?.avatar}
    address={wallet.data?.address} loading={wallet.isPending} />;
}

function CreatorRow({name, lockHash, avatar, address, loading}: Pick<Creator, "name" | "lockHash"> & {
  avatar?: string | null;
  address?: string; loading?: boolean;
}) {
  const initials = name.split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join("").toUpperCase();
  return <div className={styles.creator}>
    <span>Created by</span>
    <div className={styles.row}>
      <span className={styles.avatar} aria-hidden="true"><ProfileAvatar value={avatar} fallback={initials}/></span>
      <div className={styles.identity}>
        <strong data-person-name title={lockHash ? `Organizer lock hash: ${lockHash}` : undefined}>{name}</strong>
        {loading ? <span className={styles.placeholder} aria-label="Loading creator address" /> :
          <span title={address} aria-label={address}>
            {address ? address.length > 21 ? `${address.slice(0, 10)}…${address.slice(-8)}` : address : "Address unavailable"}
          </span>}
      </div>
    </div>
  </div>;
}
