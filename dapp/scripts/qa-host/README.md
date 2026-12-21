# CKBoost independent Netlify QA

This release is scoped to the `codex/ckboost-revamp` branch of `HappySonnyDev/CKBoost`.
The Netlify project is `ckboost-revamp-qa` (site ID `0666e979-ff70-45ab-8ad2-cc385406114b`).
Keep both upstream Netlify configuration files and the GitHub Pages guest site separate.

## Review and publish

1. Use Node 22, the project's locked dapp and SDK dependencies, esbuild 0.28.1 and the reviewed linux/amd64 image from `scripts/ssri-qa.mjs`. Set `QA_ESBUILD_MODULE` to an absolute esbuild module directory when it is installed outside dapp.
2. Run `node --test runtime.test.mjs storage/*.test.mjs executor/*.test.mjs ../ssri-compat-bridge.test.cjs` from this directory. The private verification workstation can additionally run `node runtime.test.mjs --verify-source`. Never publish the local QA workspace or receipts.
3. For an unpublished renderer smoke test run `node build.mjs --local` and pass the reported site directory to `node check.cjs`. The browser test requires Playwright and optional `PLAYWRIGHT_PATH` and `CHROME_PATH`. Local mode omits the native function.
4. Push only the reviewed branch. Run `node build.mjs` on that exact head. It reads application files from the commit, locks the public Testnet runtime to its reviewed digest and emits a fresh, isolated directory containing only public web assets, the QA functions and QA Netlify settings. The native executor comes from the digest-pinned image with file hashes verified during packaging and at invocation.
5. Publish **only the generated site directory** to the site ID above. Use the Netlify connector or an authenticated CLI from that directory. The QA project's primary deploy context is called production by Netlify. No other site or repository is a target. This is a manual branch release. No push hook or preview of arbitrary PRs is enabled.
6. Run `node endpoint-check.mjs "$(git rev-parse HEAD)"` and `node check.cjs`. The first checks a fixed read-only SSRI method and rejected inputs. The second uses a blank browser, blocks all transactions, and verifies the wallet selector and anonymous role checks. Update PR #1 with the verified link. A rollback must use a previous verified deploy on this same project.

## Test boundaries

Use dedicated Testnet wallets. The site grants no roles. The protocol admin list, campaign permissions and contributor status are read from the isolated protocol. The onboarding flow can export a member-signed profile receipt for a QA administrator to review in My profile. Transfer that file privately. Review the wallet prompt before every signature.

Treat campaign content, cropped photos, task responses and proposal descriptions as public test data. Receiving an event ID can allow another person to fetch it even when the subsequent wallet request was cancelled. No production Nostr relays, Telegram tokens, signing keys or local storage archives belong in this deploy. Local-only content previously created on a workstation is not migrated. File attachments, new Telegram verifications, deployment and contract upgrades are excluded.
