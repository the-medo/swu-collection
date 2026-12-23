# SWUBASE worktree development

On Linux or WSL, set up the current Git worktree with:

```bash
scripts/worktree-dev/swubase-worktree-dev setup
scripts/worktree-dev/swubase-worktree-dev up
```

`setup` creates or reuses a labelled PostgreSQL 16 container and volume unique
to the worktree, restores a local or sanitized dump only when the database does
not yet exist, and applies migrations. `up` additionally starts the backend,
frontend and enabled Crossfire worker. Use `status`, `logs`, and `down` to inspect
or stop this worktree. `start` starts services for an already provisioned database.

## JetBrains Gateway and Database tool window

Every `setup`, `up`, or `refresh-db` creates or refreshes one project-local
PostgreSQL data source in `.idea/dataSources.xml` and its ignored JetBrains
authentication companion `.idea/dataSources.local.xml`:

```text
SWUBASE local (<worktree identity>)
```

It points to that worktree's own `127.0.0.1` database port and includes the
fixed local-only `postgres` / `password` credentials, so it is ready in
WebStorm's **Database** tool window without an SSH tunnel, Tailscale address,
or JetBrains Password Safe prompt. With JetBrains Gateway,
the IDE backend runs on the development machine, so `127.0.0.1` correctly
means that machine rather than the client PC. JetBrains may ask once to download
the PostgreSQL JDBC driver on the development machine.

The launcher preserves unrelated data sources in both files, replaces only its
deterministic worktree entries on repeated setup, and removes only those entries
when `down --purge-data` removes the database. `.idea/` remains local and
ignored; do not commit, copy, or manually edit the generated SWUBASE entries.

The compatibility command `./setup-local-db.sh` delegates to `setup`.

## Agent-neutral bootstrap

For a fresh worktree, an agent or developer can install both dependency sets
and provision its isolated database in one step:

```bash
scripts/worktree-dev/bootstrap-worktree.sh
```

The bootstrap intentionally stops after `setup`: it neither copies `.env` nor
starts the app. Supply a reviewed, development-only `.env` through the
agent/developer's explicit configuration mechanism before running `up`. The
generated `.env.worktree` files are local runtime state and must never be
copied between worktrees.

## Dumps

The command selects its data source in this order:

1. `--dump /path/to/pg-dump.dmp`;
2. `SWUBASE_DEV_DUMP_PATH`;
3. ignored `pg-dump.dmp` in the worktree root;
4. the public sanitized manifest on `dev-data.swubase.com` configured in [developmentDump.ts](../../server/lib/developmentDump.ts).

No login, R2 keys or running application are required. The downloader rejects
redirects and verifies the format, PostgreSQL major version, HTTPS origin,
immutable generation path, size and SHA-256. Only supply trusted development
dumps as local overrides. They bypass the manifest.

To prefetch or check the public source without creating or replacing a database,
run this from the checkout after installing dependencies.

```bash
scripts/worktree-dev/swubase-worktree-dev download-dump
```

This command ignores local dump overrides. It reads the current manifest,
checks the shared per-user cache by SHA-256 and prints the verified file path
on stdout. A warm cache still needs a reachable manifest. To reuse a previously
verified file offline, pass its path to `setup --dump`. Keep the dump outside Git.

The [developers page](https://swubase.com/developers) shows manual links after
sign-in. The files themselves are public. For a planned host migration, set
`REMOTE_DEV_SANITIZED_PUBLIC_BASE_URL` and, if needed,
`REMOTE_DEV_SANITIZED_MANIFEST_R2_KEY` in the environment or local `.env`.
Verify the new origin before switching defaults. The CLI has no fallback to
a different origin, the mutable compatibility file or private backups.

Run `refresh-db` only to intentionally replace existing local development data:

```bash
scripts/worktree-dev/swubase-worktree-dev refresh-db
```

## App URLs, remote access, and OAuth

Frontend ports are reserved from `5173` through `5180`; this is a hard cap of
eight concurrent worktrees. Backend and database ports are dynamically reserved
and always bind to `127.0.0.1`. Setup selects all four ports under the registry
lock before writing any reservations. If all eight frontend slots are taken,
setup leaves existing claims intact and creates no partial reservations.

By default, every developer uses the localhost-only access profile:

```text
http://localhost:{frontend_port}
```

This is the right default for ordinary local development. To configure a
machine once for a private HTTPS proxy, run:

```bash
scripts/worktree-dev/swubase-worktree-dev configure-access \
  --origin-template 'https://steamdeck.tail73a93e.ts.net:{frontend_port}' \
  --tailscale-serve
```

The command writes the uncommitted, per-machine profile to
`~/.config/swubase/worktree-dev/access.env` and prints the exact Google OAuth
callback URIs for all eight possible frontend ports. New or stopped worktrees
read that profile automatically; an already-running worktree must be restarted
with `down` then `up` to adopt a changed profile.

`--tailscale-serve` creates a private Tailscale Serve proxy from the selected
HTTPS port to that worktree's loopback Vite server. It requires that the
configured hostname exactly matches the machine's Tailscale DNS name. The
launcher refuses to replace another Serve configuration and removes a mapping
only when it still points to that exact worktree frontend. It never uses
Tailscale Funnel.

Developers using a different HTTPS reverse proxy can set their own origin
template with `--no-tailscale-serve`; their proxy remains outside this tool's
control. Restore the default at any time with:

```bash
scripts/worktree-dev/swubase-worktree-dev configure-access --localhost
```

Google requires exact redirect URIs and does not support a wildcard origin or
port pattern. Register the values printed by `configure-access --show` for the
chosen hostname before using Google sign-in. The generated worktree
configuration assigns an auth-cookie prefix per worktree because cookies are
host-scoped rather than port-scoped. `status` prints the public URL, loopback
URL, callback URI, and Serve state for the current worktree.

`up` requires both Bun and Node. The launcher deliberately runs Vite's dev
server under Node so its WebSocket proxy has the Node socket APIs it requires;
the backend and other repository tooling continue to use Bun.

## Crossfire game worker

Set `CROSSFIRE_ENABLED=1` in the development `.env` (or launching environment)
to enable the lobby API and separate game worker. `up`/`start` launch it through
the same managed lifecycle; `down` stops it before PostgreSQL. It uses this
worktree's database and public Better Auth origin with its own process/pool.
`status` includes its address and `logs crossfire` shows its local process log.

Each worktree reserves an independent port from `3110` through `3199`, bound to
`127.0.0.1`. An older worktree receives that reservation on its next setup/up/start
without changing existing database/app ports or data. Generated `.env.worktree`
files include `CROSSFIRE_HOST`, `CROSSFIRE_PORT` and the Vite proxy configuration;
they complement the development `.env` and must not be committed.

Vite sends `/api/ws/crossfire/:gameId` to the worker, ahead of the generic `/api`
proxy. The browser keeps the frontend's origin, including HTTPS/WSS under the
existing private access profile. This does not add another public port or OAuth
callback. A changed running frontend needs `down` then `up` to adopt new proxy
configuration. Production reverse proxies must route this path to their own
separate worker; Vite's development configuration is not production deployment.

## Cleanup

`down` stops processes and PostgreSQL but retains the labelled database volume
for a quick restart. `down --purge-data` removes only this worktree's labelled
container, volume, ports, generated JetBrains data source, and generated state.

Run a dry run first and review each worktree and reservation before confirming.
The registry is shared across checkouts on this machine.

```bash
scripts/worktree-dev/swubase-worktree-dev prune
scripts/worktree-dev/swubase-worktree-dev prune --yes
```

The preview lists stale registered worktrees separately from orphan reservation
files, showing each file's path, port and owner. An interrupted setup can leave
`ports/<port>` without a corresponding `worktrees/<owner>.env` in
`${XDG_STATE_HOME:-$HOME/.local/state}/swubase/worktree-dev`. A reservation
alone never authorizes removing a Docker resource or changing a Serve route.

`--yes` scans again under the registry lock and rechecks ownership before
removal. Only a regular file in a managed port range with a single generated
owner ID can qualify. The launcher checks registry references, Git
worktrees and local state, TCP listeners, Docker containers and volumes, and
Tailscale Serve routes. It skips symbolic links, hard links, malformed files
and conflicting claims. Pruning requires Bun. Checking orphan reservations also
requires access to Docker and to Tailscale Serve when installed or enabled.
If a required check fails, resolve the reported problem and rerun the preview.
Cleanup of a stale registered worktree still requires matching Docker ownership
labels and an exact match before disabling its Serve proxy.

Run `scripts/worktree-dev/test-prune.sh` for offline regression checks using a
temporary Git repository, private registry and simulated service probes.

## Download checks

Run these offline tests from the repository root to verify manifest rejection,
redirect handling, integrity checks and cache reuse.

```bash
bun test server/lib/developmentDump.test.ts server/routes/developers.test.ts
scripts/worktree-dev/test-download-dump.sh
```

## Opt-in integration test

After changing the worktree lifecycle, Docker resource ownership, port
allocation, or cleanup behavior, run:

```bash
scripts/worktree-dev/test-concurrent-worktrees.sh
```

This test creates two temporary detached Git worktrees and labelled PostgreSQL
containers. The fixture database uses temporary memory-backed storage. The
test restores an empty, local custom-format fixture dump, verifies
that their database resources, ports, and cookie prefixes differ, writes a
sentinel only to one database, then purges it while ensuring the other remains
ready. It also checks legacy worker-port upgrade, starts two managed Crossfire
workers, and verifies that purging one releases only its own worker/port. It
does not read `.env`, download contributor data, or contact R2. Root
dependencies and the `postgres:16-alpine` image must already be installed; it
removes its temporary worktrees and labelled test resources on exit.

## Codex Desktop (optional adapter)

In the Linux/WSL setup-script field of a Codex Desktop local environment, use:

```bash
scripts/worktree-dev/bootstrap-worktree.sh
```

Codex then runs the same agent-neutral bootstrap automatically when it creates
a managed worktree. `.worktreeinclude` copies the local `.env` only for those
Codex-managed worktrees; keep that file development-only. It has no effect for
Claude Code, direct Git worktrees, or other agents, which must provide their
own development configuration explicitly.
