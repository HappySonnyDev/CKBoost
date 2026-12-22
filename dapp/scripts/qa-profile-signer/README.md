# Independent QA profile verifier

Only the separate Netlify site `ckboost-qa-profile-signer` runs this function.
Its site ID is `f48d3813-307f-4e4c-90e1-d7df15f1ea4b`. This site has no Git auto-deploy.
The branch site has a same-origin relay at `/api/qa/profile-signer` and never receives the key.
Keep this service separate from the public CKBoost site, its authenticator, and the QA executor.

## Provisioning

1. Use a fresh, dedicated Testnet EVM OmniLock account. Only after the owner approves custody, configure
   `QA_PROFILE_SIGNING_KEY` as a secret for Functions on the signer site's primary deploy only.
   Never enter an existing wallet key or put a secret in a build argument, source file, log or browser.
2. With Node 22 and the project's installed dapp and SDK dependencies, install the pinned tools with
   `npm ci --prefix ../qa-host/ci-tools --ignore-scripts`. Run `node --test e2e.test.mjs` and
   `node build.mjs` here and deploy only the
   printed temporary directory using `netlify deploy --prod --no-build --site f48d3813-307f-4e4c-90e1-d7df15f1ea4b --dir public --functions functions`.
   Keep preview deployments protected. A deployment without the secret returns 503 for identity requests.
3. Check the returned public lock arguments against the intended account. Provide several small plain
   Testnet CKB cells for separate concurrent edits. Each transaction returns its service cell in full.
4. The owner must explicitly approve granting **Platform admin** on the isolated protocol
   `0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034`.
   This is broader than profile verification. Retain the original administrator. Revoke the service
   by returning it to Member from that account if its key or deployment may have been compromised.
5. Test creation, editing and confirmation with a non-admin Testnet wallet. Changing the protocol
   replaces its outpoint. Old pending receipts must be checked first. After a confirmed conflict,
   archive the old receipt and explicitly review a new transaction. Never silently sign a replacement.

## Request boundaries

The verifier has no generic transaction or message-signing method. It reconstructs the profile
transaction from Testnet inputs, checks the protocol, UserType, member signature, recorded fields,
capacity, fee and exact service refund before signing. It returns only witness 1. The caller still
verifies both signatures and the original transaction before broadcast. A service failure keeps
the member signature in the original browser. Refreshing alone cannot submit it.
