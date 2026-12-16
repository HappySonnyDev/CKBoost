"use client";

import { useEffect, useState } from "react";
import { ccc } from "@ckb-ccc/connector-react";
import { deploymentManager } from "@/lib/ckb/deployment-manager";
import { creationStorageKey } from "./creation-store";
import { useDiscovery } from "./discovery-provider";
import { getCampaignCapabilities } from "./campaign-permissions";

/** A previous account's provider role must never authorize the current account. */
function useOrganizerIdentity() {
  const signer = ccc.useSigner();
  const { protocolCell, protocolData, protocolLoading } = useDiscovery();
  const [resolved, setResolved] = useState<{
    signer: typeof signer;
    protocolData: typeof protocolData;
    wallet: string | null;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!signer || !protocolData || protocolLoading) return;
    signer.getRecommendedAddressObj().then(address => {
      const hash = address.script.hash().toLowerCase();
      const allowed = getCampaignCapabilities({signerLockHash:hash,protocol:{
        adminLockHashes:protocolData.protocol_config.admin_lock_hash_vec.map(value=>ccc.hexFrom(value)),
        endorserLockHashes:protocolData.endorsers_whitelist.map(value=>ccc.hexFrom(value.endorser_lock_hash)),
        approvedCampaignTypeIds:protocolData.campaigns_approved.map(value=>ccc.hexFrom(value)),
      }}).canCreateCampaign;
      if (!cancelled) setResolved({ signer, protocolData, wallet: allowed ? hash : null });
    }).catch(() => {
      if (!cancelled) setResolved({ signer, protocolData, wallet: null });
    });
    return () => { cancelled = true; };
  }, [signer, protocolData, protocolLoading]);

  if (!signer || protocolLoading || resolved?.signer !== signer ||
      resolved.protocolData !== protocolData || !resolved.wallet) return null;
  return { wallet: resolved.wallet, protocolCell };
}

export function useOrganizerAccess() {
  return Boolean(useOrganizerIdentity());
}

export function useOrganizerCreationScope() {
  const identity = useOrganizerIdentity();
  const protocol = identity?.protocolCell?.cellOutput.type?.hash();
  return identity && protocol ? creationStorageKey({
    network: deploymentManager.getCurrentNetwork(), protocol, wallet: identity.wallet,
  }) : null;
}
