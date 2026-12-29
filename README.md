# NucleusB prototype

NucleusB is a small, open-format knowledge application. It keeps documents as ordinary MyST Markdown and versions every successful save.

See the [MIT license](LICENSE) and the [vendored software inventory](THIRD_PARTY_NOTICES.md).

## Development

Prerequisites: macOS, Firefox, Node 24 LTS, pnpm, Docker, and Git.

The development script starts Postgres, installs dependencies, creates `.env` when needed, runs database migrations, initializes built-in guides on a fresh database, starts the API and web app, and opens Firefox to the UI. Then use **Sign up** to create your account.

```sh
./dev.sh
```

Keep that terminal open while developing. Press `Ctrl-C` to stop the API and web app. The Postgres container remains running for the next session.

Connect to the running services at:

- UI: `http://localhost:5183`
- API: `http://localhost:3000`
- API documentation: `http://localhost:3000/docs`

To start the app servers without the setup steps or browser launch, run `pnpm dev` after completing the setup once. Set `DEV_SWITCH_USERS` in your private `.env` to a comma-separated list of local account display names to enable the **Dev user** dropdown.
The frontend uses port `5183` with strict port binding, so an existing process on that port produces an explicit error instead of moving NucleusB to another port.

To preview production data locally, source your private `env-deploy.sh`, stop the dev server, run
`./scripts/pull-prod-db.sh --replace-local`, then start `pnpm dev`. The script
preserves a local backup, restores a fresh verified production database, and
applies pending migrations without seeding. It also copies images and uploads
into the local asset store. Use `./scripts/pull-prod-db.sh --assets-only` to
fetch missing images after an earlier database import. See [the setup details](docs/development.md#preview-production-data-locally).

Document type availability is controlled by `DOCUMENT_TYPE_AVAILABILITY` in
`packages/contracts/src/index.ts`. The same flags control the web interface and
new document creation through the API and agent tools. Re-enable a type by
setting its flag to `true` and rebuilding/redeploying; existing documents remain
readable and editable regardless of the flags. No database migration is needed.

To reset the local database, run:

```sh
pnpm db:reset
```

This deletes the local Postgres volume, recreates the database, applies migrations,
and creates the built-in guides. Sign up again after the reset. After migrating
a new database manually, run `pnpm db:init --if-empty` to initialize it.

## Home and collections

After sign-in, Home shows document search results, Continue your work, and Your
discussions. Search matches published document titles and defaults to Recently
changed, which orders results by latest publication. The search bar's filter
button lets you narrow results to your documents or a document type, and turn
off Recently changed. Search terms and filters persist in the URL. Existing
`/documents` search links open Home.

Continue your work includes active drafts and private saved edits. Your
discussions includes comments you wrote, comments on documents you own, and
feedback on your drafts.

The authenticated `/api/v1/home/work`, `/home/publications`, and `/home/discussions`
summary endpoints use bounded cursor pagination. They omit unpublished source,
saved-edit bodies, and transfer credentials. Home sections load independently and
refresh on entry/focus; unfinished work also refreshes every five seconds.

## Quality gate

```sh
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm test:integration
pnpm test:e2e
pnpm build
pnpm export -- ./export
```

The project includes a React web app, Fastify API, shared TypeBox contracts, Prisma persistence, and Docker Compose services. See `docs/development.md` and `docs/recovery.md`.

For the isolated AWS staging/production prototype pattern, including migrations and the unlisted collaborator URL, see [docs/aws-deployment.md](docs/aws-deployment.md).

## Production email check

On the production EC2 host, add the operator inbox to the private
`/opt/nucb/env-production.sh` file.

```sh
NUCB_EMAIL_CHECK_TO=operator@example.com
```

Deploy the app and install the daily cron job from the repository root.

```sh
./deploy.sh prod fast
```

The job runs at 15:00 UTC and sends through the production app’s SES mailer.
For an immediate test after deploying, SSH into the production host and run
the same command that cron uses.

```sh
cd /opt/nucb
docker compose -f app/deploy/compose.ec2.yaml --env-file .env exec -T app \
  node apps/api/dist/auth/email.js
```

A successful run prints the SES message ID. Check the operator inbox to
confirm receipt. For scheduled runs, see `sudo journalctl -t nucb-email-check`.
