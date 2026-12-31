"use client";
import {useMemo} from "react";
import {ccc} from "@ckb-ccc/connector-react";
import {useDiscoveryProtocol} from "./discovery-provider";
import {makeProfileReadScope} from "./profile-model";

/** Public reads do not depend on a connected wallet or grant its role. The
 * protocol lock is only an inert read scope; all writes resolve the signer. */
export function usePublicProtocol(){
  const {configuration, protocol} = useDiscoveryProtocol();
  const {client, network} = configuration;
  const cell = protocol.data?.cell;
  const {scope, error} = useMemo(() => {
    if (!client || !network || !cell) return {scope:null, error:null};
    try {
      const address = ccc.Address.fromScript(cell.cellOutput.lock, client);
      return {scope:makeProfileReadScope(client, cell, address, network), error:null};
    } catch (failure) {
      return {scope:null, error:failure instanceof Error ? failure : new Error(String(failure))};
    }
  }, [client, network, cell]);
  return {scope, loading:!configuration.error && protocol.isPending,
    error:configuration.error ?? protocol.error ?? error, refresh:protocol.refetch};
}
