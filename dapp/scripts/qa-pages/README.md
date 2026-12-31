# CKBoost QA on GitHub Pages

The publishing source for HappySonnyDev/CKBoost is the /docs directory of
codex/ckboost-revamp. Only this branch should be selected in Pages. The
root of the preview serves the public Revamp components as a guest. Page
links use a query parameter so that they survive reloads on a static host.

Testnet records come directly from the independent QA protocol, including
the public Points history reader. The build validates the reviewed runtime
locally and ships only public script identities, hashes and code locations.
It excludes the production deployment catalogue, browser wallet provider,
Netlify services, relays, local receipts and signing profiles. A browser
network policy only permits the two Testnet read endpoints. No signing,
private submissions, local proposal bodies or admin tasks are available.

## Refreshing the static bundle

From dapp, with the same built workspace packages as the QA app, make
esbuild 0.28.1 available to Node (e.g. via NODE_PATH). The machine doing
the build must have the verified independent QA runtime under .qa-local.
Keep that directory out of version control.

1. Commit the intended app changes on codex/ckboost-revamp.
2. Run `node scripts/qa-pages/build.mjs`. Inspect the changes in docs/index.html
   and docs/qa-static. When adding documentation, exclude it in docs/_config.yml.
3. Preview docs at /CKBoost/ on a loopback server and run
   `node scripts/qa-pages/check.cjs http://127.0.0.1:8080/CKBoost/`.
   PLAYWRIGHT_PATH and CHROME_PATH can select a local Playwright and Chromium.
4. Commit the reviewed static files and push this branch only. GitHub Pages
   publishes the checked-in bundle. A push alone does not compile new app code.
5. Check the Pages build commit and run `node scripts/qa-pages/check.cjs`
   against the published URL. No wallet session is needed.
