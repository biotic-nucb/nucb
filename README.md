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

After sign-in, Home opens with Continue your work, recently published changes,
and open discussions. Your work (`/work`) contains active drafts and private saved
edits; its Discussions view includes your comments and comments on your documents,
with an All documents scope for shared guides. Document browsing remains at
`/documents`, defaulting to All documents. Collection, search, and work filters live
in the URL, so they survive refresh and browser navigation. Search matches published
document titles. Recently changed uses publication records, including publication
actor and available contributor credit; private work and comments do not reorder it.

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
