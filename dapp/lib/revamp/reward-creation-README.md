# Reward UI preview — complete screen set

This document describes the local design acceptance prototype for the updated Reward canvas. That prototype implements UI and local interactions only. The subsequently authorized functional rollout is separate; see [Reward QA functionality](../../../docs/reward-qa-functions.md) for its real chain entry, implemented actions and remaining contract work.

## Open and run

Open http://localhost:9010/revamp/rewards/preview. The lower-right **UI screens** button opens a searchable directory. Each entry has a deep link using `?screen=<key>`; browser Back/Forward works.

From `dapp`, run `node scripts/reward-ui-preview.mjs` with the workspace's Node 22 installation. The server binds to `127.0.0.1:9010`. `--build-only` refreshes its static output without starting another server. It reuses installed esbuild tooling and bypasses install, prebuild, schema generation and chain setup. Output goes to ignored `.qa-local/reward-ui-preview`.

The optional Next route `/revamp/rewards/preview` uses the same component and returns `notFound()` outside development. The existing QA app on 9004 remains independent.

## Design coverage

There are **68 page/dialog/state frames**, derived from the Figma canvas, rather than 68 unrelated implementations. Shared views expose the required states through local controls and explicit deep links.

| Section | Frames | UI covered |
| --- | ---: | --- |
| 00 Start a campaign | 6 | Discovery, creation menu, no-template state, blank editor, template picker, applied template |
| 01 Fund quests and launch | 4 | Fixed rewards, multiple quests/assets, Points-only state, template actions |
| 02 Reviewers and access | 5 | Invitations, View/Edit descriptions, permission editing, removal/undo, read-only and edit reviewer experiences |
| 03 Extend deadlines | 5 | Overview action, extension modal, reopened state, editor path |
| 04 Approve and top up | 8 | Pending/approved queues, details, CSV/Markdown export, insufficient funding, suggested/exact/multi-asset inputs, calculation tooltip and feedback |
| 05 Reclaim unused funds | 4 | Locked before conclusion, available, confirmation, reclaimed state with earned rewards reserved |
| 06 Choose winners and conclude | 25 | Empty/one/multiple/search selections, per-quest selection, same/ranked awards, Mainnet/Testnet/RUSD, Points-only, review, no-winner confirmation, organizer/reviewer/contributor results |
| 07 Claim contributor rewards | 8 | Gold/silver/bronze/unranked celebration, claimed state, personal claims/history, claim-all and individual simulation |
| Winner badges | 3 | Personal badge claiming and details, profile display, achievement registry and recorded-claim layout |

The canonical inventory and Figma node IDs are in `reward-preview-screens.ts`. Figma session: `31eb1eb7-bbca-489a-a4c8-f8891308c6d9`, file `nxsPSskHMjrxLYW8AWTf5N`. The normal rendering endpoints failed; read-only Plugin API property queries and node screenshots supplied the design references. Existing tokens, controls, fonts, campaign card/header assets and badge artwork are reused. New award SVGs are direct, unmodified exports of existing Figma nodes.

## Interaction and state boundaries

- Drafts and templates use browser-local storage. Saved templates actually restore campaign and quest settings; they exclude reviewer assignments and dates. Older page-1 drafts without reviewer arrays remain readable.
- Screen selection loads the corresponding design fixture. State changes within that screen/session are local; directory navigation/reload intentionally resets workflow examples. Draft/template persistence is explicit.
- Reviewers with View access can inspect/export; they do not receive approval, funding, extension or conclusion controls. Edit access enables the preview controls.
- Funding arithmetic uses exact integers. Preview top-ups update the mock wallet and quest balances, and subsequent approvals consume the available mock funding. Reclaiming removes only the unused mock amount.
- Winner selections survive search and quest switching. Placement ordering can be edited. Per-winner and aggregate amounts are validated before review.
- Mainnet CKB is always labeled as paid separately by the organizer. It is excluded from CKBoost claim simulations; Points stay claimable. Testnet rewards and Points have local claimed states that prevent duplicate clicks.
- Real-looking identifiers in the design are sample records. History links open a local explanation instead of pretending to be live explorer transactions. Evidence opens locally without contacting Nostr.
- No wallet, signer, RPC client, service or contract is imported by these preview components. The standalone server additionally sends `connect-src 'none'`. No existing production route, config, provider, contract, schema, deployment or QA process is changed.

## Verification

Workspace evidence is in `work/audit/reward-ui-2026-12-05`, outside the repository.

- 17 targeted unit cases cover exact values, mixed/network-separated totals, invalid amounts, stored drafts and safe CSV output.
- `check-all-screens.cjs`: all 68 desktop frames, 12 mobile representatives and 5 light representatives; checks errors, assets, external requests and overflow.
- `check-flows.cjs`: 14 complete interactions cover read-only access/export, both deadline paths, funding validation and reuse, wizard selection/ranking, Mainnet separation, no-winner conclusion, reclaim constraints, claim deduplication, badges, template reuse, directory/history and mobile Points-only awards.
- `check.cjs` and `check-reviewers.cjs`: creation and invitation regressions, including local drafts, multiple quests/assets, permission edits, remove/undo, empty states and theme/viewport variants.

Whole-project TypeScript checks still report the pre-existing profile-data BytesLike errors and Netlify cache-refresh HandlerContext errors. No errors are reported in the Reward UI files. No production build or publishing command was run.
