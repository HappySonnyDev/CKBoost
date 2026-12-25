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
    wallet: string;
    allowed: boolean;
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
      if (!cancelled) setResolved({ signer, protocolData, wallet: hash, allowed });
    }).catch(() => {
      if (!cancelled) setResolved(null);
    });
    return () => { cancelled = true; };
  }, [signer, protocolData, protocolLoading]);

  if (protocolLoading || !protocolData) return null;
  if (!signer) return { wallet: "guest", allowed: false, protocolCell };
  if (resolved?.signer !== signer || resolved.protocolData !== protocolData || !resolved.wallet) return null;
  return { wallet: resolved.wallet, allowed: resolved.allowed, protocolCell };
}

export function useOrganizerAccess() {
  return useOrganizerIdentity()?.allowed ?? false;
}

// Share the existing wallet lookup without granting creation access to visitors.
export function useHomeScopes() {
  const identity = useOrganizerIdentity();
  const protocol = identity?.protocolCell?.cellOutput.type?.hash().toLowerCase();
  if (!identity || !protocol) return { creationScope: null, searchScope: null };
  const network = deploymentManager.getCurrentNetwork();
  const { wallet, allowed } = identity;
  return {
    creationScope: allowed ? creationStorageKey({ network, protocol, wallet }) : null,
    searchScope: `ckboost:revamp:search:v1:${network}:${protocol}:${wallet}`,
  };
}

export function useOrganizerCreationScope() {
  return useHomeScopes().creationScope;
}
