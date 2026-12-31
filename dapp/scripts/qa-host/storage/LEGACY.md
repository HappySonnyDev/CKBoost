# Restore signed events on the independent QA site

`import-legacy.mjs` is a local operator tool. It serves the fixed Testnet
snapshot in [legacy.mjs](./legacy.mjs). It uses the original signed JSON
objects and does not change transactions, re-sign data or contact Nostr
relays. The QA client and the `qa-content` function must support these
historical references before the website can display the restored events.

## Check the archive offline

Run the following commands with Node 22 from `dapp/scripts/qa-host` after
installing the locked dapp dependencies.

```sh
node --test storage/import-legacy.test.mjs storage/legacy.test.mjs
node storage/import-legacy.mjs
node storage/import-legacy.mjs --dry-run --include-answers
```

Both CLI checks run offline and require no credentials. By default the tool
verifies five descriptions and six quests in
`../../../outputs/qa-nostr-1229/activities/` relative to `dapp`.
The last command also checks four submissions in the sibling
`local-only-answers/` directory. Only filenames matching the selected pinned
IDs are read. A missing file, an invalid signature, an unexpected schema
or a mismatched reference stops the batch before storage access.

Keep the archive outside the checkout. Never put event JSON, responses,
addresses, local data archives or credentials into source control, build
inputs, CI logs or the site bundle. Tests use synthetic records in memory.

## Write an approved batch

The only target is Netlify site `0666e979-ff70-45ab-8ad2-cc385406114b`
(`ckboost-revamp-qa`), site store `revamp-qa-legacy-events-v1`, under
`events/<id>`. Set `NETLIFY_AUTH_TOKEN` in the operator's process environment
using an authorized secret provider. A conflicting `SITE_ID` or
`NETLIFY_SITE_ID` stops the import. The default command for an approved
write includes only campaign descriptions and quest requirements.

```sh
node storage/import-legacy.mjs --write
```

**Anyone with an event ID may read its contents through the QA site.**
Historical submissions include answers and user address tags. Only after
approval to publish all four submissions, use the following command.
It also verifies the activity records.

```sh
node storage/import-legacy.mjs --write --include-answers
```

The tool checks every selected local file and every existing target before
inserting the first missing record. It uses strong consistency and
`onlyIfNew`, never overwrites existing data, and verifies each attempted
insert by reading it back. A conflicting record stops the run. There is
no batch rollback. A network failure can leave a partial import, so retry
the same approved command after resolving the error. A successful repeat
reports zero created records. Check the restored pages on the dedicated
QA site separately from the storage checks.
