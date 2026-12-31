# CKBoost independent Netlify QA

This release is scoped to the `codex/ckboost-revamp` branch of `HappySonnyDev/CKBoost`.
The Netlify project is `ckboost-revamp-qa` (site ID `0666e979-ff70-45ab-8ad2-cc385406114b`).
Keep both upstream Netlify configuration files and the GitHub Pages guest site separate.

## Automatic deployment

The independent site builds a push to `HappySonnyDev/CKBoost` on exactly
`codex/ckboost-revamp`. Use the QA project's Git base directory
`dapp/scripts/qa-host`, command `node ci.mjs`, publish directory `public`
and functions directory `functions`, with paths relative to that base.
Do not enable additional branch deploys or pull request previews.
Keep the repository root and dapp Next.js configurations unchanged.

The read-only deploy key covers the fork. GitHub sends the fork's push
events to Netlify, which filters them to the one configured branch.
Netlify calls the primary URL of this independent QA site production.
The branch filter, site ID, repository, context, commit and pinned Testnet
protocol are checked before publication. A stale build fails if the remote
branch has moved. The build downloads the pinned Linux image layers over
HTTPS and checks the manifest, layers and six files without running Docker.
The QA host gets no GitHub token, signing keys or original project settings.

Check [the live version](https://ckboost-revamp-qa.netlify.app/qa-version.json)
against the pushed SHA, then run `node endpoint-check.mjs <full-sha>` here.
If a newer commit arrives mid-build, look for its deploy before retrying.
The log identifies the stale and current commits. For other failures inspect
the QA project's deploy log and push a correction to the same branch.
The currently published deploy remains available.

## Local release checks

1. Use Node 22, the project's locked dapp and SDK dependencies, esbuild 0.28.1 and the reviewed linux/amd64 image from `scripts/ssri-qa.mjs`. Set `QA_ESBUILD_MODULE` to an absolute esbuild module directory when it is installed outside dapp.
2. Run `node --test release-scope.test.mjs runtime.test.mjs storage/*.test.mjs executor/*.test.mjs ../ssri-compat-bridge.test.cjs` from this directory. The private verification workstation can additionally run `node runtime.test.mjs --verify-source`. Never publish the local QA workspace or receipts.
3. For an unpublished renderer smoke test run `node build.mjs --local` and pass the reported site directory to `node check.cjs`. The browser test requires Playwright and optional `PLAYWRIGHT_PATH` and `CHROME_PATH`. Local mode omits the native function.
4. Push only the reviewed branch. Run `node build.mjs` on that exact head. It reads application files from the commit, locks the public Testnet runtime to its reviewed digest and emits a fresh, isolated directory containing only public web assets, the QA functions and QA Netlify settings. The native executor comes from the digest-pinned image with file hashes verified during packaging and at invocation.
5. To exercise the cloud extraction locally set `CKBOOST_QA_OCI=1` before building. Run `node check.cjs <site-directory>` on this output. It uses a blank browser, blocks all transactions and checks the wallet selector and anonymous role checks. Do not separately publish this local build.

## Test boundaries

The [two QA relays](../qa-relay/README.md) serve public content through
the QA functions. The browser has no relay credentials and cannot choose a
relay. New uploads require verified readback from both nodes and an independent
QA Blobs copy. Reads fall back to the existing QA copies during an outage.

For pre-migration descriptions, requirements and submissions, see the
[signed-event archive and offline checks](storage/LEGACY.md). The archive
is separate from current uploads and is never populated by the build.

Use dedicated Testnet wallets. The site grants no roles automatically. The protocol admin list, campaign permissions and contributor status are read from the isolated protocol. The member approves one profile transaction in their wallet. A [separately deployed profile verifier](../qa-profile-signer/README.md) checks that signature and returns a witness. The browser verifies the witness, simulates and submits the transaction, then checks confirmation. Review the wallet prompt before every signature. Do not send signed receipt files to anyone.

Treat campaign content, cropped photos, task responses and proposal descriptions as public test data. Receiving an event ID can allow another person to fetch it even when the subsequent wallet request was cancelled. No production Nostr relays, bot credentials, signing keys or local storage archives belong in this deploy. Local-only content previously created on a workstation is not migrated. Standalone file attachments, deployment and contract upgrades are excluded. Rich answers can contain pasted PNG, JPEG, GIF or WebP images within the existing 192 KiB total event content limit. External images are shown as links in QA.

The [verification page](https://ckboost-revamp-qa.netlify.app/revamp/profile/identity) opens a Telegram login popup. Only the dedicated QA bot's public client ID may be used. The login token travels in a POST body through the same-origin relay to the independent verifier. The relay never receives the bot token, copies cookies, or writes login data to storage. The wallet sees a review before signing. Keep the saved receipt until the profile update has six confirmations.

## Tipping interactions

The QA host bundles `qa-tipping-social` alongside `qa-proposal`. The two
functions use different site stores. A proposal's signed description and
initial comments pointer stay immutable. Likes, comments and per-proposal
blocks live in `revamp-qa-tipping-social-v1`, keyed by the isolated protocol
hash and proposal Type ID. A conditional update also commits a reference to
the replicated likes and comments. Only that exact revision may be shown.
Moderation information and replay receipts stay out of relay events.

Use only public test content. A public proposal exposes the current likes,
comments and blocked wallet lock hashes. Posting requires an existing live
QA profile. Moderation also requires current platform administrator status
on the isolated protocol. The member signs a short-lived message for each
change. The function verifies the wallet identity locally and reads the
proposal and permissions from CKB Testnet. No transaction or fee is involved.

Run `node --test storage/tipping-social.test.mjs` for offline checks. The
tests generate temporary signing identities in memory and simulate live
cells and storage. The endpoint check uses an invalid proposal ID to test
routing without publishing content. For manual QA, verify a like, its
removal and a comment after reloading the same public proposal. Verify
that a non-admin cannot remove the comment, then test moderation with
a dedicated QA administrator.

## Campaign decisions on the independent Testnet

The v6 Protocol lock and type both reject the custom Admin Registry as an
unclassified cell dependency (exit 66). Keep reading the exact Registry for
rejections, but use the native TYPE_ID in `lib/revamp/qa-campaign-decision.ts`
as the shared dependency. Its initial output is
`0x0edb8089aef4c74e713b924b6daebedf3af7fc0b9978901fe76a2be61615bc68:0`
at Testnet block 23498735. Its 170 tCKB of storage was funded once by the
QA Operator. The full Registry script locks it. Data must be empty.

| Action | Consumes | Reads as live dependencies | Recreates |
| --- | --- | --- | --- |
| Approve | Protocol, Admin capacity | Campaign, decision Cell | Protocol with one approval, change |
| Reject | Registry, decision Cell, Admin capacity | Campaign, Protocol | Updated Registry, identical decision Cell, change |

Both transactions require a current Admin. Whichever confirms first spends a
dependency of the opposing transaction, even if they used different wallets.
An unrelated approval or rejection may also invalidate a preview. Refresh and
review again. Resolve the current output by exact TYPE_ID and check liveness.
Never pin its outpoint to a campaign or substitute a wallet input.

This coordination applies to transactions constructed by these clients. The
deployed scripts do not require every third-party Registry writer to follow
it. Reload older clients before testing. The historical pins in
`qa-approval-compat.ts` are only for verifying previous receipts and the two
known rejected attempts. Keep unknown or pending receipts for confirmation.

## QAUDT Testnet faucet

The [faucet page](https://ckboost-revamp-qa.netlify.app/revamp/qaudt-faucet)
uses a [dedicated contract](../../../contracts/qa-udt-faucet-lock/README.md).
It distributes existing QAUDT to the wallet that signs each claim. No
administrator role or campaign is required to claim. No server key or
address cooldown is involved.

Connect Account 1 when the faucet is empty. Review a deposit of 800 existing
QAUDT with 155 tCKB of storage and a 0.00005 tCKB fee. All change goes back
to the funding wallet. The contract releases 25 QAUDT per transaction and
returns the 155 tCKB to Account 1 with the last claim. The contract has no
early withdrawal path. Anyone may claim repeatedly until all 32 grants
have been paid.

The receiving wallet provides the capacity for its QAUDT output and pays
the 0.00005 tCKB network fee. EVM OmniLock and JoyID main-key users should
allow 207.00005 tCKB for a 144 tCKB token cell, fee and change. Review the
breakdown before signing. Check the original transaction if broadcasting
is interrupted. After a competing claim, refresh and review the new balance.
The page waits for six confirmations before spending a new faucet cell.

Use the reviewed deposit flow only. Keep the executable cell and the faucet
cell separate. A different lock, asset, data size or capacity may make funds
unspendable. Never use a production wallet.

Run `pnpm exec jest --runInBand scripts/qa-host/faucet-model.test.ts scripts/qa-host/faucet-claim.test.ts scripts/qa-host/qaudt-faucet.test.tsx` from dapp.
