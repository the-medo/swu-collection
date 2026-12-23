<p align="center">
    <picture>
        <source srcset="./frontend/src/assets/logo-dark-theme.svg" media="(prefers-color-scheme: dark)" />
        <source srcset="./frontend/src/assets/logo-light-theme.svg" media="(prefers-color-scheme: light)" />
        <img src="./frontend/src/assets/logo-light-theme.svg" alt="SWU Base Logo" width="300" height="300" />
    </picture>
</p>

[//]: # (<div style="width: 100%; text-align: center;"><img src="https://images.swubase.com/discord-logo.png" alt="SWU Base Logo" width="300"/></div>)

# SWU Base - Your Star Wars: Unlimited Companion App

SWU Base is an all-in-one toolset for Star Wars: Unlimited players, providing comprehensive features to manage your collection, build decks, track cards, and connect with other players.

## Tech stack
- **Frontend**: React, TypeScript, Tailwind CSS, TanStack Router, TanStack Query
- **Backend**: Hono, PostgreSQL, Drizzle ORM
- **Runtime**: Bun for both server and client

## Screenshotter setup

The server screenshotter uses Playwright Chromium. After installing root dependencies, install the browser binary with:

```bash
bun run screenshotter:install
```

The production Dockerfile installs Chromium and its system dependencies with Playwright's `--with-deps` option.

Run tournament screenshots with:

```bash
bun run screenshotter:tournament -- --tournament-id <uuid>
```

For local smoke checks without R2 upload:

```bash
bun run screenshotter:tournament -- --tournament-id <uuid> --skip-upload --output-dir .tmp/screenshots/<uuid>
```

## Sanitized contributor database backup

The server-only [`create-sanitized-db-backup.sh`](scripts/remote-dev/create-sanitized-db-backup.sh) script creates a contributor-safe database dump from a Coolify backup. Its configuration belongs in the server's untracked `.env`; see `.env.example` for the required variables.

Its reviewed baseline rules are in `scripts/remote-dev/sql/`; they remove credentials and sensitive integration fields, retain only opted-in user data, and fail the export if privacy assertions do not pass. Published public videos and their public creator profiles also remain, with account ownership and private drafts removed; see the [creator retention rules](docs/creator-hub.md#persistence-and-development-data). Run it from the server with an explicit source:

```bash
./scripts/remote-dev/create-sanitized-db-backup.sh --source local --timestamp latest
./scripts/remote-dev/create-sanitized-db-backup.sh --source r2 --timestamp 1786676402
```

The scheduled job uses `--source local`. It writes only sanitized data to
`swu-development`, published at `https://dev-data.swubase.com`. Scope the
sanitizer's R2 credentials to that bucket. Before deploying the new target,
check the [publisher configuration](docs/deployment.md#development-database-publishing).
Manual `--source r2` runs require a separate read-only source credential.

The temporary database is never assigned a host port. On success or failure, the script removes the temporary container and all local dump files.

For a Coolify-managed scheduled job, deploy
[`scripts/remote-dev/docker-compose.coolify.yml`](scripts/remote-dev/docker-compose.coolify.yml)
as a separate private Git-backed application using the Docker Compose build pack
(Base Directory `/scripts/remote-dev`, Compose Location `/docker-compose.coolify.yml`).
Configure the real backup host path and
R2 write credentials only in Coolify, then target the `sanitizer` container
with the command documented in that Compose file. The job deliberately has no
Docker-socket mount, domain, or published port.

## Production deployments

GitHub Actions can select which of the main app, maintainer and Crossfire need
redeploying after a push to `main`, then call their existing Coolify deployments.
See the [deployment setup and runbook](docs/deployment.md) for the Coolify settings,
GitHub secrets, path rules and manual deployments.

## Parallel local worktrees

Linux/WSL worktrees can run independently, each with its own labelled PostgreSQL
container, volume, ports, auth-cookie namespace, and frontend/backend URLs:

```bash
scripts/worktree-dev/swubase-worktree-dev setup
scripts/worktree-dev/swubase-worktree-dev up
scripts/worktree-dev/swubase-worktree-dev status
```

The agent-neutral
[`bootstrap-worktree.sh`](scripts/worktree-dev/bootstrap-worktree.sh) installs
dependencies and provisions a fresh worktree before its first run. The first
setup uses an ignored local `pg-dump.dmp` when available; otherwise it downloads
the public sanitized dump through a checksum-verified manifest. Agents need no
login, browser or storage credentials. Use
`scripts/worktree-dev/swubase-worktree-dev download-dump` to verify and cache
the current generation without changing a database. See
[`scripts/worktree-dev/README.md`](scripts/worktree-dev/README.md) for refresh,
cleanup, public-data boundaries, optional private HTTPS/Tailscale access, and
the optional Codex Desktop adapter.

## Contribution
We welcome contributions from the community! Whether it's fixing bugs, adding features, or improving documentation. See our [Contributing Guide](CONTRIBUTING.md) for more information.

## 🔗 Links

- [Discord Community](https://discord.gg/W3XhDSb4jz)
- [GitHub Repository](https://github.com/the-medo/swu-collection)

## Legal

SWU Base is an unofficial fan site. Information presented on this site about Star Wars: Unlimited (including images and symbols) is copyright Fantasy Flight Publishing Inc and Lucasfilm Ltd. SWU Base is not endorsed or produced by FFG or LFL in any way.

## License

This project is licensed under the AGPL-3.0 License - see the LICENSE file for details.
