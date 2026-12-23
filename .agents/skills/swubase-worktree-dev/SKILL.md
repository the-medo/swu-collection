---
name: swubase-worktree-dev
description: Set up, run, inspect, or safely clean a Linux/WSL SWUBASE development worktree with its isolated PostgreSQL container.
---

# SWUBASE worktree development

Use this skill when a task needs a local SWUBASE app/database environment in a
Git worktree, or when it changes the worktree setup tooling. It is
agent-neutral: it applies to Codex, Claude Code, terminal sessions, and remote
machines running the repository.

For a newly created worktree, use the standard bootstrap first:

```bash
scripts/worktree-dev/bootstrap-worktree.sh
```

Bootstrap installs dependencies and provisions this worktree's database.
Run it directly, even on a headless agent without a login or `.env`. When a
restore is needed, setup prefers `--dump`, `SWUBASE_DEV_DUMP_PATH`, then an
ignored `pg-dump.dmp`. Otherwise it fetches the public sanitized manifest from
`dev-data.swubase.com` and verifies the immutable dump automatically. Only use
trusted development dumps as local overrides. The website's sign-in prompt
is for manual links only.

To check downloads or prefetch without starting Docker or changing any database,
run `scripts/worktree-dev/swubase-worktree-dev download-dump`. It always reads
the public manifest and prints a verified local cache path. Never use `refresh-db`
as a connectivity test. If verification fails, diagnose the public source using
`swubase-development-data`. Do not request private bucket access.

Bootstrap does not copy `.env` or start the app. Application sign-in needs
separate development configuration.

Before starting the app, inspect the source checkout's existing development
configuration. Reuse its reviewed development `.env` or merge the needed values
into the new worktree's `.env`, preserving existing worktree configuration.
Codex Desktop's `.worktreeinclude` can supply this file, but verify that the file
and its required values actually arrived; do not assume worktree creation copied
it. Do not substitute a minimal `.env` without OAuth credentials when working
development credentials are already available in the source checkout. Reusing
that local development configuration is part of an authorized worktree setup;
it does not require asking the user to re-enter available credentials.

Check that `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are nonempty and not
placeholders; carry over configured GitHub provider credentials too. Inspect
only presence/validity in tool output, never print credentials. If the target
already has a `.env`, merge the missing provider settings rather than replacing
unrelated settings. Do not copy production/server-only credentials or another
worktree's generated `.env.worktree` / `frontend/.env.worktree`. The launcher
owns this worktree's database URL, auth origin, secret, and cookie prefix. If no
working development provider configuration is available, report the specific
missing settings instead of claiming login is ready.

Run the lifecycle command from the worktree root:

```bash
scripts/worktree-dev/swubase-worktree-dev setup
scripts/worktree-dev/swubase-worktree-dev up
scripts/worktree-dev/swubase-worktree-dev status
```

`setup` is idempotent and preserves an existing healthy database. Use
`refresh-db` only when the user intends to replace the development data.
`down` stops the worktree services but preserves its volume. `down --purge-data`
and `prune --yes` are destructive and may operate only on the exact labelled
resources reported by the command.

The default access profile is `http://localhost:{frontend_port}`. A developer
can configure a machine-local public-origin template, optionally with private
Tailscale Serve, using:

```bash
scripts/worktree-dev/swubase-worktree-dev configure-access \
  --origin-template 'https://machine.tailnet.ts.net:{frontend_port}' \
  --tailscale-serve
```

This profile belongs under the developer's config directory, never in Git or
the shared `.env`. It controls Better Auth's trusted origin, frontend auth
client URL, Vite's allowed host, and same-origin WebSocket proxying while the
backend/database remain loopback-only. Tailscale Serve requires the actual
machine DNS name and HTTPS; the launcher must only create/remove a mapping when
it matches that worktree's exact loopback frontend. Do not use Funnel. Google
callback URIs are exact rather than wildcard; `configure-access --show` prints
the eight possible values. Existing running worktrees need `down` then `up` to
adopt a changed profile.

After adding/changing OAuth credentials in a running worktree, use `down` then
`up` so the backend reloads them. Before handing off a running app, verify the
real Google sign-in initiation through `/api/auth/sign-in/social` with
`provider: "google"`, the public origin from `status`, and a callback URL under
that origin. Expect a successful authorization URL on Google's accounts host,
a nonempty client ID matching the development configuration, and exactly
`{public_origin}/api/auth/callback/google` as its `redirect_uri`. Do not print
the full authorization URL, state, cookies, or provider secrets. Where browser
access is available, follow the redirect far enough to detect `invalid_client`
or `redirect_uri_mismatch`, without entering the user's credentials. Mocked
sessions, a healthy `/api`, and a successful frontend build do not verify OAuth.
Distinguish a verified initiation/provider page from a completed user login.

`up` requires Node as well as Bun: Vite is launched with Node so same-origin
WebSocket proxying works reliably. Do not replace that worktree launcher with
the Bun Vite runtime without revalidating remote WSS behavior.

Do not create fixed-name PostgreSQL containers or reuse another worktree's
database URL. Generated `.swubase/` and `.env.worktree` files are local state;
never commit or manually copy them. Worktrees may restore only from a supplied
safe development dump or the checksum-verified public sanitized manifest;
never use raw production/Coolify backups. Use `swubase-development-data` when
changing that restore or sanitization boundary, and `swubase-validation` when
validating tooling changes.

Crossfire is an optional separate process: `CROSSFIRE_ENABLED=1` in the
development `.env` or launching environment enables it for `up`/`start`.
The launcher reserves a loopback worker port, supplies the same database/public
auth origin, generates the same-origin socket proxy, and stops the worker before
PostgreSQL. Use `status` and `logs crossfire`; do not launch an unmanaged fixed-port
worker for normal worktree development. Older state gains its worker reservation
on the next setup/up/start. See the [tooling guide](../../../scripts/worktree-dev/README.md).

Each successful `setup`, `up`, or `refresh-db` also manages one deterministic
project-local JetBrains PostgreSQL data source in `.idea/dataSources.xml` plus
its authentication state in `.idea/dataSources.local.xml`, named `SWUBASE local
(<worktree identity>)`. It always connects to the current worktree database over
`127.0.0.1`; under JetBrains Gateway that loopback address belongs to the remote
IDE backend machine, which is exactly where the database container is published.
Its fixed local-only credential is `postgres` / `password`, stored in the
ignored per-worktree datasource URL. The generated local entry uses JetBrains
URL-only (`no-auth`) authentication so it must not create a Password Safe
prompt; do not redirect it through Tailscale or overwrite other data sources.
Repeated setup replaces only the generated entry, and
`down --purge-data` removes only that entry after checking its deterministic
identity. JetBrains may need to download its PostgreSQL JDBC driver once on the
development machine.
