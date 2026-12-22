# Independent QA profile verifier

Only the separate Netlify site `ckboost-qa-profile-signer` runs this function.
Its site ID is `f48d3813-307f-4e4c-90e1-d7df15f1ea4b`. This site has no Git auto-deploy.
The branch site has a same-origin relay at `/api/qa/profile-signer` and never receives the key.
Keep this service separate from the public CKBoost site, its authenticator, and the QA executor.

## Provisioning

1. Use a fresh, dedicated Testnet EVM OmniLock account. Only after the owner approves custody, configure
   `QA_PROFILE_SIGNING_KEY` as a secret on the signer site's primary deploy only. Choose Functions
   alone where available. On this team's plan, secret scope also includes builds and runtime.
   Keep this site unlinked from Git, use only prebuilt uploads, and run no other code here.
   Never enter an existing wallet key or put a secret in a build argument, source file, log or browser.
2. With Node 22 and the project's installed dapp and SDK dependencies, install the pinned tools with
   `npm ci --prefix ../qa-host/ci-tools --ignore-scripts`. Run `node --test e2e.test.mjs` and
   `node build.mjs` here and deploy only the
   printed temporary directory using `netlify deploy --prod --no-build --site f48d3813-307f-4e4c-90e1-d7df15f1ea4b --dir public --functions functions`.
   Keep preview deployments protected. A deployment without the secret returns 503 for identity requests.
3. Check the returned public lock arguments against the intended account. The initial QA signer
   has lock hash `0x27b20519661fd3eb61287c49dddc3b0987ee2887a31a3d7b6b8a062ab243f31c`.
   Check its existing live inputs before funding it. Provide several small plain
   Testnet CKB cells for separate concurrent edits. Each transaction returns its service cell in full.
4. The owner must explicitly approve granting **Platform admin** on the isolated protocol
   `0x4eacaf9b1a120d2bfd99f26fcedfdcfe6ef116484e9b478b0a104a872316e034`.
   This is broader than profile verification. Retain the original administrator. Revoke the service
   by returning it to Member from that account if its key or deployment may have been compromised.
5. Before enabling automatic mode on the branch site, verify six confirmations, both admin
   hashes and the service's live inputs. Test creation, editing and confirmation with a non-admin
   Testnet wallet. Changing the protocol
   replaces its outpoint. Old pending receipts must be checked first. After a confirmed conflict,
   archive the old receipt and explicitly review a new transaction. Never silently sign a replacement.

## Request boundaries

The verifier has no generic transaction or message-signing method. It reconstructs the profile
transaction from Testnet inputs, checks the protocol, UserType, member signature, recorded fields,
capacity, fee and exact service refund before signing. It returns only witness 1. The caller still
verifies both signatures and the original transaction before broadcast. A service failure keeps
the member signature in the original browser. Refreshing alone cannot submit it.

## Telegram on independent QA

1. Use a separate QA bot. Keep the public site's bot, callback URLs and credentials unchanged. In [BotFather's Login Widget settings](https://core.telegram.org/bots/telegram-login#registering-your-allowed-urls), allow `https://ckboost-revamp-qa.netlify.app` and `https://ckboost-revamp-qa.netlify.app/revamp/profile/identity` for the QA bot and keep RS256. Only the public numeric `QA_TELEGRAM_CLIENT_ID` is needed on the independent signer site. Do not provide a bot token or client secret.
2. Install pinned dependencies with `npm ci --ignore-scripts` in this directory and the build tools as described above. Run `node --test *.test.mjs`, build both functions, and deploy to the dedicated signer site before enabling the front end. The existing `/profile` endpoint must still reject attempts to bind Telegram.
3. The QA relay accepts the three operations `start`, `verify` and `sign`. The client requests only the openid scope. The service verifies Telegram's signature, issuer, audience, freshness and wallet-bound nonce. Only the original wallet can use the short-lived proof. The signing service verifies a separate member signature, the exact change to the profile and a full refund of its input.
4. The signer's private site store `ckboost-qa-telegram-v1` contains a randomly generated pseudonym key, consumed ticket hashes and wallet reservations. Retain the key between deployments. Never export this store or log request bodies. The public Testnet receives a numeric pseudonym. The first successful co-signature reserves the pseudonym for that wallet even if broadcast is interrupted. Retrying the same signed transaction is supported. Review a conflict before preparing a replacement. Prior local-helper tags used a discarded random key and cannot be matched to new logins.
5. Test a new profile and an existing profile with different Telegram accounts. Confirm the old verified wallet remains verified. Ensure cancellation leaves balances unchanged, a wallet switch abandons the current review, and a reload after signing does not trigger a replacement signature or a second broadcast.
