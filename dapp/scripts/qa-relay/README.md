# CKBoost Testnet QA relays

The Railway project `ckboost-qa-nostr` has only the `qa` environment.
Each service runs this directory's standalone `relay.ts` as a Railway Bun
function, with its own volume at `/data`, SQLite file and random 32-byte
hex `QA_RELAY_TOKEN`. Use port 8080 and a distinct service domain for
each instance. Deploy the same reviewed file to each service individually.
Pushing the frontend branch only deploys the isolated Netlify site.

| Service | Health check | Secret in ckboost-revamp-qa |
| --- | --- | --- |
| ckboost-qa-relay-a | [A](https://ckboost-qa-relay-a-qa.up.railway.app/health) | QA_RELAY_TOKEN_A |
| ckboost-qa-relay-b | [B](https://ckboost-qa-relay-b-qa.up.railway.app/health) | QA_RELAY_TOKEN_B |

The two QA function secrets belong only to the independent site's primary
deploy context. Keep them out of source, client bundles, logs and other
projects. The build drops both variables before starting child processes.
The functions pin both WSS destinations, refuse redirects, and never follow
historical relay hints. No user wallet key or production credential is used.

The private endpoints support a restricted Nostr protocol with bearer
authentication on upgrade, signed EVENT, OK, exact REQ, EVENT, EOSE and
CLOSE. Each socket may request an exact event ID or the SHA-256 of a QA
crop. Broad subscriptions are refused. Historical IDs are preserved even
for repeated addressable event tags. There is no upstream replication.
The QA HTTP endpoints retain their previous access rules. Users with an
event reference can retrieve public QA content. A cancelled transaction
can leave an upload behind.

## Storage and recovery

- Copy the original signed campaign, task, submission and proposal events
  unchanged. Each proposal includes its initial comments event.
- Wrap a validated 256px JPEG in a QA-specific signed kind 1063 event
  with an x tag. Keep the existing SHA-256 profile reference and image URL.
- Store a QA-signed public revision of Tipping likes and comments. The
  service signature does not establish wallet identity. The QA Blob retains
  the authoritative revision, moderation and replay checks. Losing writes
  can leave unreferenced private snapshots. Removing a comment from the
  active view does not erase historical copies on disk.
- Testnet and profile verification remain separate. Do not copy any
  Telegram data, wallet signatures, private profile data or signing keys.
- Writes fail if either relay cannot confirm a copy. Reads try a verified
  peer first, then the original QA Blob. For Tipping the committed pointer
  is still required. Monitor disk usage, especially for image-heavy tests.

From `dapp/scripts/qa-host` use Node 22 with an authorized Netlify token
in `NETLIFY_AUTH_TOKEN` and both QA relay secrets in the operator environment.
No tokens belong in command arguments. Select only the independent QA site.

```sh
node storage/migrate-relay.mjs --dry-run
node storage/migrate-relay.mjs --only=events --limit=1 --write
node storage/migrate-relay.mjs --only=events --limit=1 --check
node storage/migrate-relay.mjs --write
node storage/migrate-relay.mjs --check
node storage/migrate-social.mjs --dry-run
node storage/migrate-social.mjs --write
node storage/migrate-social.mjs --check
```

The first command group does not modify Blobs. The social migration appends
only a metadata pointer under an ETag condition and verifies the unchanged
document. It will not replace an existing pointer. Inspect any conflicts
before retrying. Checks require both copies, ignoring website fallback.
For an unavailable node restore its own volume before verifying both copies.
Restart one service at a time. Never use public relays for repair.

Run `node --test storage/*.test.mjs` in the host directory. Run
`node --test relay.test.mjs` here with Bun on PATH or set BUN_BIN.
The local service test uses a temporary SQLite file and loopback sockets.
