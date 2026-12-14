# AWS prototype deployment

This pattern uses one small EC2 server in the dedicated NucleusB account. Docker Compose, PostgreSQL, application builds, migrations, and logs live on that server.

CloudFront provides an HTTPS URL. By default, it includes an unlisted random path that reduces accidental discovery but is not authentication. Set `prototype_path = "/"` to publish at the CloudFront domain root instead. Each environment has its own private S3 backup bucket and prefix; a daily backup is verified by restoring its downloaded S3 bytes to an isolated PostgreSQL container.

## What is created

- One t4g.micro EC2 server with encrypted EBS disk and an Elastic IP.
- Separate CloudFront HTTPS distributions for the account app and draft workspace, with EC2 reachable for web traffic only from CloudFront.
- SSH from the IPv4 CIDR configured for the deployment operator. Access requires an authorized SSH key.
- Private, encrypted S3 backups retained for 14 days.

It uses the default VPC in the separate NucleusB account and does not create RDS, ECS, an ALB, NAT gateway, or any resources in the management account.

## Deploy

Copy `env-deploy-template.sh` to `env-deploy.sh` and set `AWS_PROFILE` and
`NUCB_AWS_ACCOUNT_ID`. `deploy.sh` sources this private file before checking
the variables for staging and production. For standalone helpers such as
state bootstrapping or pulling production data, source it in your shell.
The deploy scripts verify the caller's AWS account before targeting
infrastructure.

The image builds from tracked working-tree files. Add any new source files to
Git before deploying. The host receives the image, Compose configuration, and
backup scripts.

```sh
source ./env-deploy.sh
aws sts get-caller-identity
```

For a fresh production deployment, create
the dedicated account's state bucket once with
`./deploy/aws-bootstrap-state.sh us-west-2 production`.
For staging, deploy with:

```sh
./deploy.sh stag
```

Regular and fast staging deploys start an existing stopped instance and wait
for it to boot. The predeploy backup runs after the application and database
are ready. Staging stays running after the deploy so you can test it before
stopping it manually.

### First production installation

Production has its own state key (`nucb/production/terraform.tfstate`), EC2
instance, backup and asset buckets, and CloudFront distribution. The deploy
scripts explicitly reconfigure the backend for the selected environment before
reading any state. `deploy/aws-bootstrap-state.sh` is not needed again in the
same AWS account; running it rewrites the local backend configuration.

1. Copy `infra/aws/environments/production.tfvars.example` to the ignored
   `infra/aws/environments/production.tfvars`. Set the production-only
   `prototype_path` (generate a random path with `openssl rand -hex 24`, or use
   `/` for a public site), the actual SSH public-key path, and a monitored
   `backup_alert_email`. Set `ssh_allowed_cidr` to the operator's public egress
   range. The production deploy refuses a missing
   alert email. Decide the public URL before inviting users: changing
   the hostname or path later changes OAuth issuers, links, and browser origin.
2. Confirm the AWS account with `aws sts get-caller-identity`, then inspect
   production's first-install plan without applying it:

   ```sh
   source ./env-deploy.sh
   ./deploy/aws-terraform-init.sh production
   terraform -chdir=infra/aws state list
   terraform -chdir=infra/aws plan -var-file=environments/production.tfvars
   ```

   On a first installation, `state list` reports "No state file was found";
   this is expected, not a reason to switch back to staging's state. The plan
   should create the production resources, not replace or destroy staging
   resources. Do not use the staging backend key or copy staging state into
   production.

3. When ready to provision and upload, run
   `NUCB_BOOTSTRAP=1 ./deploy.sh prod`. Without `NUCB_BOOTSTRAP=1`, a missing
   production instance fails closed. Do **not** use `NUCB_BACKUP_ROLLOUT=1` on
   a new installation. Confirm the backup-alert SNS email subscription, verify
   the public health endpoint, run an initial verified backup with
   `./deploy/aws-predeploy-backup.sh production`, check the first scheduled
   daily backup, and configure account email before enabling password recovery or
   inviting users. Subsequent full deploys use `./deploy.sh prod`, and code-only deploys use
   `./deploy.sh prod fast`; both require a verified predeploy backup.

When the operator's egress range changes, update `ssh_allowed_cidr` and apply
the security group change before deploying. The predeploy backup gate needs SSH
access. If a host is rebuilt, verify its new SSH fingerprint before removing
the old entry from `known_hosts`.

Set `VITE_NUCB_LEGAL_OPERATOR` and `VITE_NUCB_LEGAL_CONTACT_EMAIL` in the
deployment shell to show the site's operator and public contact on the policy
pages. These values are visible in the browser.

### Custom domain

Manage DNS records in the public Route 53 hosted zone for your domain, outside
the Terraform deployment state. A first production install can use its CloudFront
HTTPS hostname. Finish configuring the custom hostname before distributing links
or connecting production OAuth clients. A `www` redirect requires separate
configuration.

1. In `production.tfvars`, set `custom_domain_name` to the chosen hostname and
   leave `custom_domain_enabled = false`. A normal first production deploy (or
   a full subsequent deploy) requests an ACM certificate in `us-east-1` without
   switching CloudFront away from its working default certificate.
2. Select production state and get the ACM DNS-validation record:

   ```sh
   source ./env-deploy.sh
   ./deploy/aws-terraform-init.sh production
   terraform -chdir=infra/aws output -json custom_domain_validation_records
   terraform -chdir=infra/aws output -raw custom_domain_certificate_arn
   ```

   In the **NucleusB account**, open Route 53 → Hosted zones → the **public**
   zone for the domain. Create the exact CNAME `name` → `value` shown in the
   output. Route 53's record-name field may be relative to the zone: inspect
   the fully qualified name before saving so the zone name is not duplicated.
   Do not replace NS, SOA, MX, or unrelated records. Leave the validation CNAME
   in place for automatic certificate renewal.

3. In the NucleusB account, wait until the certificate ARN from step 2 shows
   `ISSUED` in ACM's `us-east-1` region. Then set
   `custom_domain_enabled = true` and run `./deploy.sh prod` (a full deploy,
   which takes a verified predeploy backup and updates the app's public URL).
   Terraform refuses to attach a certificate that is not yet issued. Wait for
   the CloudFront distribution to reach `Deployed` before changing traffic:

   ```sh
   terraform -chdir=infra/aws output -raw cloudfront_distribution_id
   terraform -chdir=infra/aws output -raw cloudfront_domain_name
   ```

   Use the distribution ID with `aws cloudfront wait distribution-deployed
--id <distribution-id>` if desired.

4. In the **NucleusB account's public hosted zone**, inspect any existing
   A/AAAA records for the chosen hostname before replacing them. Create an
   alias **A** record to the CloudFront domain from step 3 and, because IPv6 is
   enabled, a matching alias **AAAA** record. For an apex record, leave
   Route 53's record-name field blank. Choose “Alias to CloudFront
   distribution,” set “Evaluate target health” to No, and type the CloudFront
   domain manually if it is not listed. Confirm DNS resolution, HTTPS, the app,
   and OAuth metadata at the chosen hostname.

For an existing environment, the deploy script first verifies a full predeploy backup on the currently running application and database. Only then does it plan/apply Terraform, build, migrate, and restart the app. A proposed EC2 replacement fails closed so recovery can be handled as an intentional restore procedure. Set `backup_alert_email` in the environment tfvars and confirm its SNS subscription to receive failed and missing-daily-backup alerts.

The first rollout to an older host is an explicit additive transition because its
currently running image cannot yet expose the sentinel route. After reviewing a
no-replacement Terraform plan, run `NUCB_BACKUP_ROLLOUT=1 ./deploy.sh stag`.
That transition installs the schema, internal route, runner, IAM read
permission, and cron wrapper, then requires the first verified backup before it
returns successfully. The flag is rejected for fast deploys; subsequent deploys
always use the normal predeploy gate.
If the command stops after restarting the app but before the first verified
backup, it is not a completed rollout: confirm the host is healthy and rerun
the same flagged full deploy. A completed run leaves
`/opt/nucb/.verified-backup-rollout-complete` on the host and a
`nucb/staging/*.verified.json` manifest in the staging backup bucket. Do not
start production on the assumption that a running staging app proves backup
recovery works.

For a code-only staging change, use the faster path below. It skips Terraform,
database migrations and database initialization, but still takes the same predeploy backup
gate before it builds and restarts the application container:

```sh
./deploy.sh stag fast
```

Use the regular deploy whenever Terraform, database schema or
environment configuration changed.

## Database initialization and upgrades

The first installation initializes the built-in authoring and editorial guides
under a non-login system identity. Users create their own accounts through the
normal sign-up flow. Routine deployments apply pending schema migrations. They
leave guide content, guide versions, ownership, and accounts already in the
database intact.

If the first upload is interrupted after provisioning, initialize the empty
database explicitly on the host once the database service is running:

```sh
cd /opt/nucb
docker compose -f app/deploy/compose.ec2.yaml --env-file .env run --rm app \
  packages/database/node_modules/.bin/tsx packages/database/src/initialize.ts --if-empty
```

Use restores for existing installations. A complete backup includes the guides
and all accounts.

Three historical migrations have public names. The deployment migration runner
checks the recorded checksums before marking recognized, completed migrations as
already applied under those names. This preserves the original migration records
and avoids rerunning the ownership repairs. A fresh installation applies the
public migrations directly. If the runner reports an unknown checksum or an
unfinished migration, inspect the database and the original private migration
history before retrying. Use `pnpm db:migrate` for an imported production database
and reserve `prisma migrate dev` for a fresh development database with the public
migration history.

## Account email

Use [env-prod-template.sh](../env-prod-template.sh) for production and
[env-stag-template.sh](../env-stag-template.sh) for staging. Fill in
`env-production.sh` or `env-staging.sh` at the repository root. Set
`PROBLEM_REPORT_EMAIL` to the environment's own report inbox. Copy any existing
SMTP settings from the instance's old `.env` into the new file. The uploader
installs the matching file under `/opt/nucb/` with permissions `0600` if the
instance has no copy yet. To update an installed file, edit it on the instance.
The upload checks the incoming container's environment before switching the
active image or running migrations.

For SES, set `ses_email_domain` in the private environment tfvars. After
Terraform applies, add the CNAMEs from the `ses_dkim_records` output to the
domain's public DNS zone. Wait for SES to verify the domain and request
production access in the deployment region if you need to reach unverified
recipients. Set `SES_EMAIL_FROM` to the address reported by the
`ses_email_from` Terraform output so it matches the EC2 role's policy.

To reuse a verified SES domain managed by another environment in the same AWS
account and region, set the same `ses_email_domain` and set
`ses_manage_identity = false` in the consumer's private tfvars. Use its
`ses_email_from` output in the private runtime file.

For SMTP, leave `SES_EMAIL_FROM` empty and set `SMTP_HOST` and `EMAIL_FROM`.
Set both `SMTP_USER` and `SMTP_PASSWORD` if the relay requires authentication.
Set `SMTP_SECURE=true` for implicit TLS, normally on port 465. Port 587 uses
required STARTTLS.

On a standalone backend, source the filled-in runtime template before starting
the server. Provide `DATABASE_URL` and use `NODE_ENV=production` for a deployed
backend. `confirm_env.sh` exits with an error when required values are missing.

## SSH and cost

Connect manually with `ssh -i <ssh-key-path> ec2-user@<Elastic-IP>`. Application files are in `/opt/nucb/app`.

Stop the EC2 instance when idle. Its EBS disk, Elastic IP, S3 bucket, and CloudFront distribution remain and can still incur small charges.

## Isolated draft editor origin

PRD-019 adds `aws_cloudfront_distribution.workspace`, with a separate default
CloudFront hostname and the same deployment path as the account application.
It uses the existing EC2 origin, forwards viewer headers/cookies, and disables
caching. No additional custom domain or certificate is required. Applying the
Terraform change creates infrastructure; implementation alone does not deploy
it.

The uploader reads `workspace_origin` and `workspace_domain_name` from Terraform
and persists `WORKSPACE_ORIGIN` and `WORKSPACE_HOST` on the instance. Compose
passes them to the API and Caddy. Production API startup requires an HTTPS
workspace origin distinct from the account UI and API. Never substitute the
account hostname or use a parent-domain cookie to make workspace access work.

Caddy matches the workspace host before account routes. It exposes only the
scoped workspace API, public viewer metadata/guides, workspace pages, and
rendering bundles. Account login, MCP, publication, private context exchange,
and normal account APIs are unavailable on that hostname. Workspace API calls
also validate Host and mutation Origin in the application; account cookies
are ignored there. Both root and path-prefixed Caddy configurations implement
this restriction. Keep these variables when performing manual container
operations or preparing a deployment outside the uploader.

Editing links delegate document/comment editing without login and remain
valid until the draft or delegation ends. They are credentials. Do not include
fragments or response bodies containing new links in proxy/application access
logs, analytics, or deployment diagnostics. Workspace responses use private
no-store caching and no-referrer headers.
