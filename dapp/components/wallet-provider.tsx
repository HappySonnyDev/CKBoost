"use client"

import React from "react"
import { ccc } from "@ckb-ccc/connector-react"
import { getIsolatedRuntime } from "@/lib/ckb/isolated-runtime.mjs"

const isolated = getIsolatedRuntime()
const client = isolated ? new ccc.ClientPublicTestnet({url:isolated.rpcUrl,timeout:12000}) : new ccc.ClientPublicTestnet()

// A mobile fallback cannot reach this browser's loopback URL. Use a CCC
// placeholder that yields to a real extension, including late announcements.
export function localQaWalletController(qa: boolean, hostname: string): ccc.SignersController | undefined {
  if (!qa || !["localhost", "127.0.0.1", "[::1]"].includes(hostname)) return
  return new class extends ccc.SignersController {
    override async addLinkSigners(...args: Parameters<ccc.SignersController["addLinkSigners"]>) {
      const [name, icon, types, , context] = args
      if (name !== "MetaMask" && name !== "OKX Wallet") return super.addLinkSigners(...args)
      const message = `No ${name} extension detected on this QA page. Open it in this browser profile, check site access and reload the page.`
      return this.addSigners(name, icon, types.map(type => ({
        name: type,
        signer: new ccc.SignerAlwaysError(context.client, type, message),
      })), context)
    }
  }()
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [controller] = React.useState(() => localQaWalletController(
    isolated?.network === "testnet", typeof window === "undefined" ? "" : window.location.hostname,
  ))
  return (
    <ccc.Provider defaultClient={client} signersController={controller}>
      {children}
    </ccc.Provider>
  )
}
