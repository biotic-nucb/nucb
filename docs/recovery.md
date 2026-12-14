# Recovery and export

Run `pnpm export -- ./export`. The output holds readable current documents and their assets in `documents/`, all immutable revisions and their retained assets in `document-versions/`, asset provenance in `assets.jsonl`, and a checksummed schema-version-2 `manifest.json`. Export fails if an original object is missing or its stored size/hash is wrong.

Each historical Markdown file also has a same-numbered JSON metadata file, such
as `document-versions/<slug>/19.json`. It retains the revision number, parent,
actor ID, publication time, change summary, content hash, and structured revert
target/reason. The manifest checksums these files alongside the source and
assets. A revert's source is a new ordinary revision; its target and intervening
revisions remain in the export.

Database recovery is incomplete without asset recovery. The AWS asset bucket is private, encrypted, and versioned. Restore the PostgreSQL dump and the asset-bucket versions from the same recovery point, then run an export as an integrity drill; every referenced original must pass its recorded SHA-256 before recovery is considered successful.

## Verified PostgreSQL recovery

Only select an archive through its adjacent `.verified.json` manifest. Download the manifest and its named archive, compare the archive SHA-256 to the manifest, and restore the custom-format archive with `pg_restore --exit-on-error --no-owner --no-acl` into a new, isolated PostgreSQL 17.6 instance. Check the manifest's recorded verification result and sentinel as part of the recovery drill before deliberately repointing an application. Routine verification must never restore into the live database.

Production, staging, and their S3 backups use different buckets and environment prefixes. To deliberately refresh staging or local development from one verified production manifest, use:

```sh
./deploy/import-production-backup.sh staging s3://<production-backup-bucket>/nucb/production/<timestamp>-<run-id>.verified.json --confirm-import-production
# or
./deploy/import-production-backup.sh dev s3://<production-backup-bucket>/nucb/production/<timestamp>-<run-id>.verified.json --confirm-import-production
```

The command requires an explicit manifest (it never chooses a “latest” backup), validates its checksum locally, takes a verified staging pre-import backup, and replaces only staging or local development. It does not seed or migrate afterward, since that could mask a bad archive. Importing the production database does not copy the production asset bucket; recover the corresponding asset versions separately when the imported data requires them.

## Viewer recovery

Exports include `viewers/catalog.json`, with exact installation IDs, schemas,
provenance, and local guide contents. Viewer inputs use the same retained asset
and checksum handling as images and attachments. A Markdown export alone does
not contain an interactive JavaScript runtime.

Keep every numbered `viewers/<slug>/<id>/` distribution, `.biotic/` integration,
and the root dependency lockfile in repository backups. Restore them from the
same application commit, install from the lockfile, and run `pnpm build` to
regenerate isolated bundles. Deprecated releases remain necessary for historical
documents even after all current documents migrate. Build checks verify bundle
and catalog consistency before deployment.
