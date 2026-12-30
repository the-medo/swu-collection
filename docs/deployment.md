# Selective Coolify deployments

[Deploy changed services](../.github/workflows/deploy.yml) runs on pushes and pull
requests to `main`. GitHub selects services and calls their authenticated Coolify
deploy webhooks. **Coolify still pulls the source, builds the images and deploys
them using the existing configuration.** No container registry is required.
The production PostgreSQL resource is not a deployment target.

Automatic webhook calls are disabled until the GitHub repository variable
`COOLIFY_DEPLOY_ENABLED` is set to `true`. Pull requests always run the tooling
tests and show a plan without deployment secrets or deployment calls.

## What gets deployed

| Changed files                                                                      | Selected services          |
| ---------------------------------------------------------------------------------- | -------------------------- |
| `scripts/remote-dev/` cleanup script, SQL, Dockerfile or Compose file              | Maintainer                 |
| `frontend/` including `public/mcp/*.md`, root `Dockerfile`, ordinary API routes        | Main app                   |
| Companion download inputs under `extension/`, including `store/package.py`           | Main app                   |
| `extension/testing/`, store screenshots, promotional artwork and offline store guide | None                       |
| `play/worker/`, `play/deploy/`, `Dockerfile.crossfire*`                            | Crossfire                  |
| MCP modules shared with the main app, including `mcp/owner/` and `mcp/tournaments/` | Main app + MCP             |
| Other `mcp/` runtime files, `Dockerfile.mcp*`                                      | MCP                        |
| Other production `play/` code, including engine, cards, storage and view contracts | Main app + Crossfire       |
| `server/lib/crossfire/`, `server/lib/discord/`                                     | Main app + Crossfire       |
| `server/db/`, `server/auth/`                                                       | Main app + Crossfire + MCP |
| `shared/`, `types/`, `lib/`, root dependencies/configuration, database migrations  | Main app + Crossfire + MCP |
| Other documentation, tests, Crossfire fixtures, local worktree tooling            | None                       |
| Deployment workflow/tooling changes or otherwise unclassified paths                | All four                   |

Migration inputs (`drizzle/`, `migrate.ts`, `server/db/migrate.ts`) hold the automatic
Crossfire request for a separate manual approval job in the same run; see the
[migration handoff](#migration-handoff). Ordinary Crossfire changes still deploy
automatically. The approval job is skipped when it is not needed. MCP is also
omitted from the automatic matrix on migration pushes and requires a manual
`mcp` run after verifying the main migration. Changes to `mcp/deploy/grants.sql`
also hold MCP for a [manual rollout](mcp.md#enabling-connected-operations-on-an-existing-installation).
Grant changes alone do not require Crossfire approval.

The maintained rules live in [services.mjs](../scripts/deploy/services.mjs).
Unknown paths select all services so new build inputs cannot silently go stale.
Add a narrower rule and a test when adding a new top-level directory or changing
cross-service imports. Runtime data files remain deployment inputs.

**An engine change currently also requires the main app.** The API imports
`play/host/durable-game.ts` from `server/lib/crossfire/lobbies.ts` and
`matches.ts` to create initial game checkpoints. That module imports the engine.
Treating the entire `play/` directory as worker-only would leave game admission
running older engine code. Worker transport/lifecycle files can deploy alone.

The maintainer builds from `scripts/remote-dev/` and does not embed the application
schema or root Bun dependencies. Schema changes therefore do not rebuild it unless
its SQL/scripts also change. Review its sanitization rules whenever schema changes
affect contributor data; deploying does not update those rules automatically.

## One-time setup

1. **Verify that all four resources are Git-backed applications.**
   Since the current resources deploy on pushes, keep their working source/build
   configuration. Each must track this repository's `main` branch. Keep the main app's root
   `Dockerfile`, Crossfire's root `Dockerfile.crossfire`, MCP's root `Dockerfile.mcp`, and the maintainer's
   existing Git-backed Docker Compose/build context under `scripts/remote-dev/`.
   Keep environment variables, private networking, volumes, domains, database
   configuration and the maintainer's daily scheduled task in Coolify. Follow
   [the MCP setup guide](mcp.md) for its OAuth provider, database role and domain.
   For the maintainer, use Build Pack **Docker Compose**, Base Directory
   `/scripts/remote-dev`, Docker Compose Location `/docker-compose.coolify.yml`.
   A raw Compose Service pasted into Coolify does not fetch changed repository
   files; if that describes your maintainer, follow [the conversion below](#maintainer-resource-type).
   This workflow requires an application webhook that returns a deployment UUID.
2. **Enable Coolify API access.** On a self-hosted instance, enable **Settings →
   Advanced → API Access** if disabled. The Coolify HTTPS URL must be reachable
   from GitHub-hosted runners. A private-only endpoint needs a runner with access
   to that network instead of `ubuntu-latest`. Self-hosted runners must use
   [Actions Runner v2.327.1 or newer](https://github.com/actions/setup-node/tree/v6#breaking-changes-in-v5)
   for the Node 24 action runtimes.
3. **Create an API token.** In **Keys & Tokens → API Tokens**, create a token for
   the team owning the applications with **deploy** permission. Save the token;
   it is shown only once. General read/write or database credentials are not
   needed for this workflow.
4. **Copy each authenticated deploy URL.** Open each application →
   **Configuration → Webhooks → Deploy Webhook (auth required)**. Copy the
   individual URL, shaped like
   `https://coolify.example.com/api/v1/deploy?uuid=RESOURCE_UUID&force=false`.
   Do not copy a Manual Git Webhook, a tag/group webhook or the PostgreSQL URL.
5. **Add five GitHub repository secrets** under **Settings → Secrets and variables
   → Actions → Secrets → New repository secret**:

   | Secret                       | Value                                 |
   | ---------------------------- | ------------------------------------- |
   | `COOLIFY_TOKEN`              | The deploy token                      |
   | `COOLIFY_WEBHOOK_MAIN`       | Main app's authenticated deploy URL   |
   | `COOLIFY_WEBHOOK_MAINTAINER` | Maintainer's authenticated deploy URL |
   | `COOLIFY_WEBHOOK_CROSSFIRE`  | Crossfire's authenticated deploy URL  |
   | `COOLIFY_WEBHOOK_MCP`        | MCP's authenticated deploy URL        |

6. **Configure migration approval before enabling automatic deployments.** Under
   **Settings → Environments**, create `crossfire-migrations`. Enable **Required
   reviewers** and add the operator (for this repository, `the-medo`). Leave
   **Prevent self-review** unchecked so the operator can approve their own pushes.
   Save protection rules and restrict deployment branches to `main`. No additional
   environment secrets are needed; the job uses the existing repository secrets.
   This is GitHub's native [deployment approval flow](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments).
   A YAML environment name alone does **not** require approval. The planner checks
   that required reviewers are configured and self-review is allowed before making
   the approval job available. If the environment is missing, unprotected, blocks
   self-review, or its rules cannot be read, Crossfire stays held and the run receives
   a warning with the reason. The summary explains how to complete the
   handoff; this does not fail the run.
7. **Merge the workflow to `main` and inspect its plan.** While
   `COOLIFY_DEPLOY_ENABLED` is absent/false, GitHub makes no automatic webhook
   calls. Existing Coolify auto-deploy behavior continues until the next step.
   Once the workflow is on the default branch, **Actions → Deploy changed services
   → Run workflow** also offers a service selector and a dry-run checkbox (on by
   default). Select branch `main`; deployment jobs refuse other branches.
8. **Switch deployment ownership during a quiet push window.** For all four
   applications, turn off **Configuration → Advanced → Deployment & Git → Auto
   Deploy** and save. On some versions it appears directly under Advanced.
   Keep the GitHub App/source connection so Coolify can fetch/build the repo.
   Disable/remove any separately configured GitHub repository push webhooks that
   also trigger these resources. Leave unrelated integrations intact.
9. **Verify a manual deployment for each of the four services**, selecting one
   service at a time and unchecking **dry run**. This works while automatic GitHub
   deployments are disabled. Confirm the deployment appears under the **expected
   application**, and verify its new commit and healthy runtime. This catches
   accidentally swapped webhook secrets. Then create the GitHub Actions
   repository **variable** `COOLIFY_DEPLOY_ENABLED` with the exact value `true`.
   Subsequent pushes to `main` call only the selected application webhooks.
10. **Verify the automatic path with the next real code change.** Confirm the plan
    says automatic deployments are enabled, that each expected `Request … deployment`
    job ran rather than being skipped, and that the corresponding application
    deployment appears in Coolify. Check that unrelated services stayed untouched.
    If jobs are skipped, verify `COOLIFY_DEPLOY_ENABLED` is an Actions **variable**
    with value `true`, not a secret. Keep deployment ownership consistent while fixing it.
    For a migration push, expect **Approve Crossfire deployment after migrations**
    to wait for approval instead of an automatic Crossfire request.

Coolify's authenticated deployment webhooks keep working when its Git auto-deploy
is disabled. Watch Paths are not needed: this workflow owns path selection.
See Coolify's [deployment webhooks](https://coolify.io/docs/core/automation/deploy-webhooks)
and [automatic deployments](https://coolify.io/docs/applications/deployments/automatic-deployments).

## Companion countdown on the main app

Use this with the single API instance and Coolify rolling updates. The setting
belongs only on the main Dockerfile application.

1. **Deploy the scripts first.** Leave the pre-deployment command empty for
   this release. Check that the running app answers `GET /api/health/ready`
   with HTTP 200 and `{"ready":true}`. Open **Administration → Operations →
   Companion** as an admin. Check that the main app has no startup command
   override and that Coolify can run the new and retiring containers together.
2. **Configure the health check.** [Coolify runs HTTP checks inside the
   container](https://coolify.io/docs/applications/configuration/health-checks).
   In the new container terminal, verify that
   `curl -fsS http://127.0.0.1:3010/api/health/ready` succeeds. Configure
   HTTP GET on `127.0.0.1`, port 3010, path `/api/health/ready`, status 200, interval 5 s,
   timeout 5 s, start period 240 s and 10 retries. Keep the retiring container
   serving traffic until the replacement passes the check. The startup grace
   covers a full three-minute wait plus normal startup. Allow more for unusually
   long migrations. Verify the deployment timeout covers the build and startup.
3. **Enable the pre-deployment command** in Coolify for subsequent releases.
   Set it to `bun run companion:maintenance-start` on the running app. The hook
   needs the same runtime `DATABASE_URL` as the replacement. Do not pass database
   credentials into the Docker build.
4. **Verify the next rollout.** The hook logs a UTC deadline and returns.
   Check the countdown in the dashboard while the image builds. A build taking
   110 seconds leaves at most 70 seconds of waiting. Once the deadline passes,
   the replacement runs the usual server startup, including migrations. Confirm
   readiness, traffic cutover, socket reconnection and active invitations again.
   Before rolling back to an image missing the scripts, readiness endpoint
   or HTTP probe tool, disable both the pre-deployment command and the HTTP
   check. Cancel any active countdown, verify the rolled-back app manually
   and restore the settings only once a compatible image is running.

The hook writes one timestamp to the existing `application_configuration` table
under `companionMaintenanceDeadline`. Duplicate hook runs preserve the deadline.
PostgreSQL NOTIFY wakes the running API, which reads that key and pushes the
change to authenticated team sockets. Only the deadline crosses the deployment.
Presence, invitations and private lobby references stay in process memory.
The announcing container writes the same timestamp to its own writable layer
at `SWUBASE_COMPANION_MARKER`. Keep that path private to each container. A
restart of that same container skips its own wait and preserves the deadline.

The root Dockerfile starts `bun run companion:maintenance-wait` at **container
runtime**. It checks the deadline once a second before it starts the API. It
proceeds immediately if the table or key is absent, the deadline passed or
an admin cancelled. A database connection failure stops startup. The old
API stays ready during maintenance. The replacement clears the elapsed key
at startup and readiness checks database connectivity after the app binds.

**Recovery.** If the build fails, cancel the countdown or resume invites in
`/admin?page=companion`. The retiring API also resumes automatically ten
minutes after the announcement. Cancelling releases a waiting replacement
and does not stop a deployment. Cleared invitations cannot be restored.
Starting the countdown manually also gates startup for the remaining time.
Before retrying a failed deployment, **cancel or resume** in the dashboard.
Otherwise the hook treats the retry as part of the same deployment and keeps
the previous deadline and fallback time. Avoid overlapping releases.
An unusually long deployment that exceeds the
ten-minute fallback may interrupt invitations started after automatic recovery.

## Maintainer resource type

If the maintainer already has a Git source, branch and Docker Compose build pack,
keep it. Earlier repository instructions called it a Compose Service ambiguously.
Coolify's [Compose resource types](https://coolify.io/docs/applications/builds/docker-compose)
distinguish Git-backed **Applications** from pasted **Services**; only the former
pull this repository on deployment.

For an existing pasted Service, convert deliberately before enabling the workflow:

1. Pause its daily scheduled task and wait for any running cleanup to finish.
2. Create a Git-backed application on the same server/project, pointing at `main`,
   with the maintainer Compose settings above. Leave domains and port mappings empty.
3. Configure the [sanitized output credentials](#development-database-publishing),
   R2 endpoint, `CLEAN_POSTGRES_PASSWORD` and
   server-only `REMOTE_DEV_RAW_BACKUP_HOST_DIR` through Coolify's environment UI.
   Verify the `/backups/raw` bind remains read-only. Never copy these into GitHub.
4. Let the new application create its own `clean-postgres-data` volume. This is
   scratch data: the sanitizer drops/recreates its clean database each run, so
   there is no production data to migrate. Keep the old resource/volume until
   verification is complete, and never point either at the production PostgreSQL volume.
5. Deploy it, check both containers are healthy/running and confirm that
   `/app/scripts/remote-dev/create-sanitized-db-backup.sh` exists in `sanitizer`.
   Recreate the previous scheduled task with the same schedule/timezone, targeting
   `sanitizer` and the command in the Compose file. Keep only one schedule enabled.
6. Verify the first scheduled sanitized export and public manifest update before
   retiring the old resource. Copy the **new application's** authenticated deploy
   URL into `COOLIFY_WEBHOOK_MAINTAINER`, then verify its manual workflow deployment.

## Development database publishing

The scheduled sanitizer reads a local backup through its read-only mount.
Keep Coolify's local copy until the job finishes. The producer's `R2_ACCESS_KEY_ID`
and `R2_SECRET_ACCESS_KEY` need object read/write on `swu-development` only.
Keep `swu-backups` private. For manual `--source r2` runs only, supply
`REMOTE_DEV_RAW_R2_BUCKET`, `REMOTE_DEV_RAW_BACKUP_R2_PREFIX` and a separate
read-only `REMOTE_DEV_RAW_R2_ACCESS_KEY_ID` and `REMOTE_DEV_RAW_R2_SECRET_ACCESS_KEY`
in server-only configuration. Both operations use the same R2 endpoint.

Before switching the scheduled job, verify its credentials and that only sanitized
files are served at `https://dev-data.swubase.com`. Check the first new manifest's
`generatedAt` against the run time and exercise an anonymous download with
`scripts/worktree-dev/swubase-worktree-dev download-dump`. A seeded snapshot
alone does not confirm that scheduled publishing works. The website and agents
read the same public manifest. Remove stale origin overrides from the app and
worktree environments. Old checkouts still pointing to `images.swubase.com`
can set `REMOTE_DEV_SANITIZED_PUBLIC_BASE_URL=https://dev-data.swubase.com`.
Do not redirect the old manifest across origins. Retire legacy objects separately
after verifying consumers and checking the retention policy.

## Operation and recovery

- A push compares its `before` and `after` Git trees, covering every commit in the
  push. Renames include both old and new paths; deletions count too. This does
  not use GitHub's limited changed-file payload/path-filter list. If the previous
  commit is unavailable (including initial branch creation), all services are
  selected, with Crossfire held for migration verification. Pull requests compare
  against their merge base.
- Read the workflow summary for the plan. A green deployment job means **Coolify
  accepted a request**, not that its build finished or the application is healthy.
  The job prints the deployment UUID; check that deployment's logs in Coolify.
- Services are requested independently. One failed webhook does not cancel the
  others. Requests for the same service use a concurrency group without cancelling
  a running request; plans for different pushes are never coalesced together.
  GitHub may replace a pending request with a newer request for the **same** service.
  Coolify still owns its build queue and deployment concurrency.
- Coolify builds the current configured `main` branch, which can be newer than
  the commit that triggered a queued workflow. This is not an immutable-SHA rollout
  or rollback system. Re-running an old Actions run still deploys current `main`.
- There is no automatic retry for timeouts: a request may already have reached
  Coolify. Inspect the queue before manually running the affected service again.
  Missing secrets, HTTP errors, malformed replies and replies without an
  application deployment UUID fail the job. An unrelated later push does not
  recover a previously failed service; manually redeploy that service.
- Environment-variable changes, base-image refreshes, token rotation and changes
  made only in Coolify have no Git diff. Use a manual selected deployment, or the
  Coolify dashboard. Cached builds are preserved (`force=false`); use Coolify's
  force-deploy option when deliberately rebuilding without cache.

To stop automatic GitHub deployment calls, set `COOLIFY_DEPLOY_ENABLED=false`.
Manual runs still work. If reverting to the old flow, keep that variable false
and re-enable Coolify Auto Deploy/the previous push webhooks to avoid duplicate
deployments.

## Migration handoff

The main app applies migrations; Crossfire and MCP have no migrator. For a push that
changes migration inputs, the main app (and maintainer when selected) can deploy,
but **Approve Crossfire deployment after migrations** waits for the protected
`crossfire-migrations` environment. GitHub shows **Review deployments** in the
run; waiting for approval does not mark it failed. The same hold applies when
the previous commit is unavailable. On other pushes the approval job is skipped;
selected Crossfire deployments continue automatically.
This prevents the worker's faster build from starting before that push's migration.

Pause further production pushes during this handoff; the guard is per push, not a
persistent deployment lock. Verify `=== Migration complete ===` followed by
`Server running` in the new main app's logs, then open the same Actions run and
click **Review deployments → crossfire-migrations → Approve and deploy**. Confirm
the worker deployment completes in Coolify. The main app's Actions job only queues
its deployment; its green status alone does not prove the migration completed.

If approval setup cannot be verified, no Crossfire webhook is sent and the
approval job is skipped. The run warning and summary include a short reason
(such as an HTTP status, missing reviewers, or an unavailable GitHub API). Check
the environment's required reviewers, verify the main app's logs, then use
**Run workflow → main branch → service crossfire → dry run unchecked**. **Re-run
all jobs** also checks approval setup again, but resends every selected service's
webhook, including main and maintainer. Coolify builds the current `main` branch
when it receives those requests.

The approval wait does not occupy the Crossfire request concurrency group.
After approval, the webhook job joins the same group as automatic and manual
Crossfire requests. Cancel obsolete approval runs to avoid deploying twice after
a manual fallback. Manual selections remain explicit operator actions and bypass
the approval job; do not select `all` before migrations finish.
Rejecting an approval fails the run; cancel an obsolete run
instead of rejecting it if no deployment is wanted. GitHub also
[fails approval jobs left waiting for 30 days](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments#using-required-reviews-in-workflows).

**MCP is also held on migration pushes.** Its automatic request is omitted from
the deployment matrix. After verifying the main app migration, run the workflow
manually for service `mcp`. Crossfire continues to use its existing protected
approval job described above. Do not manually select `all` before migrations
finish. Rerunning the original push keeps the MCP hold.

**MCP grants require a separate check.** Only the push that changes
`mcp/deploy/grants.sql` is held for grants. Disable direct Coolify Auto Deploy
for MCP before merging and pause further pushes until verification finishes.
Confirm the main app is ready and the restricted role has the complete grants.
Then run the workflow for `mcp` alone. A later push or manual deployment of
`all` can otherwise start MCP before those checks.

Wire-breaking releases and incompatible database changes still need a planned
maintenance window; this is not an atomic multi-service rollout system. For those
releases, disable `COOLIFY_DEPLOY_ENABLED` before merging, then manually deploy
services in the order described by the [Crossfire production runbook](crossfire/production-setup.md).
Keep old/new versions compatible for ordinary automatic rollouts. PostgreSQL
itself is never a workflow target; the maintainer's private scratch database stays
part of its existing Compose application.

## Local validation

No app, database, Bun dependency installation or production credentials are needed:

```bash
node --test scripts/deploy/*.test.mjs
```

The tests use temporary Git repositories and mocked HTTP responses; they never
contact Coolify. CI explicitly selects Node 24 with `actions/setup-node`;
use the same version locally to match CI.
For workflow syntax checking, optionally install [actionlint](https://github.com/rhysd/actionlint/blob/main/docs/install.md)
and run `actionlint .github/workflows/deploy.yml`.

## Better Auth 1.7 package upgrade

The package upgrade deploys Better Auth 1.7.7 on both the API and frontend,
Drizzle 0.45.2, and Zod 4.6.5. The auth CLI is now the `auth` package;
`bun run auth-generate` uses its pinned local executable. The CLI requires
Node 22.12 or newer. The app's Bun runtime stays at 1.2.19.

This upgrade keeps the existing Google/GitHub providers, auth secret, cookie
configuration, roles, and database schema. It does not enable MCP. For the
current social-login and admin plugins, no new database migration is needed.

Before merging when automatic deployments are enabled, run this read-only
query against production using the existing database administration connection:

```sql
SELECT count(*) AS duplicate_account_keys
FROM (
  SELECT provider_id, account_id
  FROM account
  GROUP BY provider_id, account_id
  HAVING count(*) > 1
) AS duplicate_keys;
```

The result must be zero. Better Auth 1.7 rejects ambiguous account lookups;
investigate any duplicates before deploying and preserve distinct users.
Sanitized worktree data does not retain account records and cannot verify this
production condition. See the [official upgrade guide](https://better-auth.com/docs/guides/1-7-upgrade-guide).

On staging, complete Google and GitHub sign-ins for existing and new accounts,
verify an existing session survives the upgrade, then check profile changes,
deck/collection saves, protected navigation, logout, and a restricted account's
error page. Local callback tests replace only the external provider exchange
and do not prove the real provider credentials or redirect registrations.

Shared dependency changes select the main app, Crossfire and MCP in the
deployment workflow.
Retain the previous working image for each application during the rollout;
re-running an old Actions run rebuilds current `main` and is not an image rollback.
