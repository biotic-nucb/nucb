# PRD-013: Verified database backups

Status: proposed\
Prepared: 2026-09-18

## 1. Summary

Every running environment will make a PostgreSQL backup once a day and before
every deploy, including a fast deploy. A backup is successful only after the
runner has written a fresh random sentinel through the running application,
finished a database dump, uploaded it to S3, downloaded that exact object,
restored it into an isolated temporary PostgreSQL instance, and read the exact
sentinel back. The runner records success only after this round trip. A failed
predeploy run stops the deploy before Terraform changes, migrations, seed, or
application restart.

This is a database backup plan for the current single-EC2, Docker Compose,
PostgreSQL 17.6 deployment. It uses the backup bucket that Terraform already
creates. It does not create a second S3 bucket.

## 2. Current state and gap

- `infra/aws/main.tf` already creates a private, versioned, AES256-encrypted
  backup bucket, with a 14-day current-object lifecycle and an EC2 role limited
  to `s3:PutObject` under the environment prefix. The asset bucket is separate.
- `infra/aws/templates/user-data.sh.tftpl` installs a 03:17 UTC cron entry and
  a script that streams a plain SQL `pg_dump` directly to S3. The script does
  not download, restore, or verify the dump. Because `user_data` changes are
  ignored for the existing instance, changing this template alone will not
  update the installed cron script.
- `deploy/aws-upload.sh` runs migrations, seed, and application recreation
  before calling the backup script on full deploys. Fast deploys skip it.
  `deploy/aws-deploy.sh` applies Terraform before calling the uploader.
- The application has no backup sentinel table or internal backup API.

The result is an uploaded file whose recoverability has not been demonstrated,
and no known-good backup immediately before a deploy changes data or schema.

## 3. Required behavior

1. The host runs the same versioned backup runner daily at 03:17 UTC and on
   every deploy. Each run has a unique ID, UTC start time, and `daily` or
   `predeploy` reason. Cron and deploy cannot run backups concurrently.
2. The runner generates a cryptographically random value of at least 128 bits.
   It calls a private API in the _currently running_ application to insert a
   sentinel row and waits for a successful committed response before starting
   `pg_dump`. The response identifies the row and confirms the inserted value.
3. The runner finishes a PostgreSQL custom-format dump to a local temporary
   file. A nonzero dump exit status, missing file, or zero-length file fails
   the run. The dump must include schema, data, and the sentinel table.
4. Only after the dump completes, the runner computes its SHA-256 and uploads
   it to a unique, non-overwritten S3 key under the existing environment
   prefix. It waits for the upload command to succeed.
5. The runner downloads that exact S3 object to a _different_ local file and
   checks its SHA-256 against the original. The restore consumes the downloaded
   file, never the original dump file.
6. The runner restores the downloaded archive to a disposable PostgreSQL 17.6
   container with its own database and volume, no published port, and no mount
   of the production data volume. Restore errors fail the run. It then queries
   the restored sentinel table and requires an exact match on both row ID and
   random value. A successful connection or `pg_restore --list` alone is not
   sufficient.
7. After verification, the runner writes a small success manifest beside the
   archive in S3 with run ID, reason, timestamp, object key, SHA-256, size, and
   verification result. It must not contain the raw sentinel, credentials, or
   database contents. The backup is considered verified only when the manifest
   upload succeeds. It records a structured local log and success signal.
8. The runner removes temporary dump files and the test container/volume on
   success and failure. It removes the live sentinel via the private API after
   verification; an age-based cleanup handles interrupted runs. Cleanup
   failure is logged and alerted but does not invalidate a completed restore.
9. A failed daily run alerts an operator. A missing successful daily run also
   alerts, including when the instance or cron is down. A failed predeploy run
   exits nonzero and stops the deploy. There is no automatic bypass to turn a
   failed check into a successful deploy.

PostgreSQL documents custom-format dumps as inputs to `pg_restore`, and dumps
as a consistent snapshot taken when the dump starts. Inserting and committing
the sentinel first ensures that snapshot can contain it: [PostgreSQL 17
`pg_dump`](https://www.postgresql.org/docs/17/app-pgdump.html), [SQL dump
behavior](https://www.postgresql.org/docs/17/backup-dump.html).

## 4. Design

### 4.1 Sentinel table and application API

Add a Prisma migration and model for `backup_sentinels` with a UUID primary
key, a unique random value, and `created_at`. It has no relationship to users
or product data. The runner chooses the ID and value; the API validates their
shape, inserts them, and returns only after the transaction commits. Repeated
IDs must be rejected, not silently treated as success. A delete operation
supports post-run cleanup; insertion can also prune rows older than 30 days so
a crash cannot grow the live table indefinitely. Pruning the live table does
not remove sentinel rows from backups already taken.

Implement a dedicated internal Fastify route, for example
`POST /internal/backup-sentinels` and
`DELETE /internal/backup-sentinels/:id`. The host runner calls it with
`docker compose exec -T app node ...` so the request goes to the API's
`127.0.0.1:3000` listener _inside_ the application container. Caddy must not
proxy `/internal/*`, and the API checks the raw socket peer address rather
than a forwarded client IP. A dedicated backup credential in the host's
restricted `/opt/nucb/.env` and application environment provides a second
authorization check; compare it in constant time and never log it. Hide these
routes from the public OpenAPI document. A normal web session, MCP
token, or prototype URL must not authorize them.

The API must exist in the running image and the table must exist before a
predeploy backup can use them. See the rollout sequence below.

### 4.2 Runner and local restore

Keep the runner in the repository, for example `deploy/backup.sh`, and install
or invoke that versioned file on each deploy. Use a small stable cron wrapper
that runs the copy in `/opt/nucb/app`, not a backup body embedded only in
first-boot user data. The runner uses `set -euo pipefail`, a bounded `flock`
lock, explicit timeouts, traps for cleanup, and stage-specific exit messages.
The lock is also taken by the remote deploy mutation section so cron cannot
dump during migrations. A deploy waits a bounded time for an active backup,
then fails clearly instead of racing it.

Use the existing `db` service for `pg_dump -Fc --no-owner --no-acl` and use a
temporary `postgres:17.6-alpine` container for `pg_restore
--exit-on-error --no-owner --no-acl`. The temporary database must be empty
before restore. Query the restored row with parameterized SQL or a strictly
validated UUID/value; compare exact bytes. Do not run migrations or seed
against the restored database, since that would hide archive defects.

The current EC2 root volume defaults to 30 GiB and the instance to a
`t4g.micro`. Before starting, check free disk space for two archive files plus
the restored database and a safety margin. Set memory and runtime limits for
the test container. If the host cannot reliably support this round trip,
increase the instance/disk or move verification to an isolated temporary
worker; never downgrade verification to a file-only check. The worker must
still download from S3 and restore the whole database.

### 4.3 S3 and Terraform

Keep `aws_s3_bucket.backups` and its current private access, versioning,
encryption, and lifecycle configuration. Extend the instance role to
`s3:GetObject` for its own backup prefix; `s3:PutObject` already exists. If
the runner fetches only a known exact key, it does not need bucket-wide
listing. No static AWS access keys are needed. Use distinct object names such
as `<project>/<environment>/<UTC timestamp>-<run ID>.dump` and a matching
`.verified.json` manifest, and log those exact keys for recovery. A retrieved
file's SHA-256 must match the original even when S3 reports a successful
download. S3 also supports checksums for transfer integrity, but the local
comparison makes the complete upload/download path explicit: [Amazon S3
integrity checks](https://docs.aws.amazon.com/AmazonS3/latest/userguide/checking-object-integrity-upload.html).

Review the existing lifecycle rule as part of implementation. In a versioned
bucket, expiring a current object adds a delete marker and permanently
removing old data requires noncurrent-version expiration. Keep the archive and
its verification manifest under the same retention policy: [Amazon S3
lifecycle behavior](https://docs.aws.amazon.com/AmazonS3/latest/userguide/intro-lifecycle-rules.html).

### 4.4 Deployment ordering

For an existing environment, change both deploy entry paths so the order is:

1. Resolve the _current_ host from Terraform state; confirm the database and
   currently running app are healthy. Run and await a full verified predeploy
   backup on that host. Capture the verified archive key in the deploy log.
2. Only after success, apply Terraform if this is a full deploy, upload/build
   the new image, run migrations and seed if applicable, and recreate the app.
   Fast deploys also perform step 1; they still skip only Terraform,
   migrations, and seed.
3. Run normal post-deploy health checks. A separate post-deploy verified backup
   may be useful to establish a new-schema restore point, but it never
   substitutes for the predeploy gate.

Do not let a Terraform apply replace the instance or its database disk as an
ordinary deploy side effect. Detect that in the Terraform plan and require a
separate restore/migration procedure using the verified predeploy artifact.
For the first installation, when no previous database exists, use an explicit
bootstrap path rather than silently treating an unreachable existing host as
new. An existing host whose app/API or database is down fails closed.

### 4.5 Monitoring and recovery

Emit one structured record per stage and one terminal record with run ID,
reason, elapsed time, archive key, size, and outcome. Avoid recording raw
sentinels or passwords. Deliver a success/failure metric or event to AWS and
configure an alert for a failed run plus a missing verified daily run past its
deadline. A log file alone is insufficient because a stopped instance cannot
write a failure log. The alert should name the environment and run ID/key when
available.

Document an operator restore command: choose a `.verified.json` manifest,
download its named archive, confirm SHA-256, restore to a new isolated
PostgreSQL instance, check the recorded schema and sentinel as appropriate,
then deliberately point the app at the restored database. Never restore into
the live database as part of routine verification. Practice this runbook at
least once before calling the feature complete.

This backup covers PostgreSQL only. `assets` live in a separate S3 bucket;
database rows may refer to those objects. A complete site disaster recovery
procedure must preserve and restore that bucket independently, including
access to object versions. The database round trip does not prove asset bytes
are recoverable.

## 5. Failure policy

| Failure                                                                     | Required result                                                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Sentinel API unavailable or insert not committed                            | No dump is marked verified; predeploy stops.                                                |
| `pg_dump` fails, times out, or produces an empty file                       | Do not upload or publish a success manifest; stop.                                          |
| S3 upload/download fails or hashes differ                                   | Stop; never restore the original file as a fallback.                                        |
| Temporary database fails to start, restore fails, or exact sentinel differs | Stop; retain uploaded archive as unverified until lifecycle expiry.                         |
| Manifest write or monitoring signal fails                                   | Report an operational failure; predeploy stops if durable verified status was not recorded. |
| Cleanup fails after successful verification                                 | Report cleanup failure and retry age-based pruning; keep the verified artifact.             |
| Another backup or deploy holds the lock                                     | Wait for the configured limit, then fail visibly.                                           |

Partial archives, local files, and test volumes are removed on exit where
possible. An uploaded archive with no success manifest is _unverified_ and
must not be selected automatically for recovery.

## 6. Implementation sequence

1. Add the sentinel migration/model, private API, credential handling, and
   tests for access control, committed insertion, duplicate rejection, and
   cleanup. Deploy that API and schema first while the existing backup path is
   still available. Confirm the new route cannot be reached through Caddy.
2. Apply the additive Terraform `GetObject` permission and monitoring
   resources. Check that the EC2 role can upload and download only within its
   environment's backup prefix.
3. Add the repository-owned runner, installable cron wrapper, S3 manifest,
   logs/metrics, and isolated restore. Update the existing instance's cron
   file through deployment; do not rely on Terraform user-data replacement.
4. Run a manual verified backup on staging and exercise the restore runbook.
   Simulate a corrupt download and a failed restore to verify nonzero exits,
   cleanup, and alerts.
5. Move the backup gate ahead of Terraform/migrations/restart in both full and
   fast deploys. Verify that a forced backup failure leaves the running app
   and schema unchanged. Enable the same behavior for production when that
   environment is created.

## 7. Acceptance criteria

- A staging daily run and both `./deploy.sh stag` and `./deploy.sh stag fast`
  produce an S3 archive and a verified manifest only after restoring the
  S3-downloaded bytes and finding the exact newly inserted sentinel.
- The test database uses an isolated container/volume; the live database is
  not restored into or altered except for the temporary sentinel row.
- Failed insert, dump, upload, download, hash comparison, restore, sentinel
  query, or manifest write yields a nonzero run. A failed predeploy run blocks
  Terraform, migrations, seed, and app recreation.
- Cron and deploy cannot overlap a backup with schema migration. A missed
  daily success and an explicit failure both reach an operator.
- The existing staging EC2 host receives the updated cron/runner, IAM allows
  round-trip access to its backup prefix, and a documented manual restore
  succeeds from a verified archive.
