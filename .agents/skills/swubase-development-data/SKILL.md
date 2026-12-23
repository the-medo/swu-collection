---
name: swubase-development-data
description: Work safely with SWUBASE contributor database sanitization, public sanitized dumps, and development-data retention rules.
---

# SWUBASE development data

Use this skill for changes to database sanitization, contributor dump publishing,
or local restoration of development data.

The server-only producer is
`scripts/remote-dev/create-sanitized-db-backup.sh`. It may access raw Coolify
backups and R2 write credentials from the server's untracked `.env`. Do not put
those paths or credentials in tracked files, local worktree state, or agent
instructions.

## Public downloads

Use `scripts/worktree-dev/bootstrap-worktree.sh` to set up a new worktree or
`scripts/worktree-dev/swubase-worktree-dev download-dump` to retrieve just
the verified dump. Agents read the public HTTPS manifest directly from
`dev-data.swubase.com`. Do not automate the `/developers` sign-in, provision
credentials or use private storage.
The website shows manual links after sign-in. Anyone with a link can download
the files, including the explicitly opted-in data. Do not commit dumps.

`server/lib/developmentDump.ts` defines the default public source and validates
the manifest for the CLI and website. Check `REMOTE_DEV_SANITIZED_PUBLIC_BASE_URL`
and `REMOTE_DEV_SANITIZED_MANIFEST_R2_KEY` for explicit overrides. On errors,
check the published manifest, same-origin immutable generation, PostgreSQL
version, size and SHA-256. Stop on failure. Never use the fixed compatibility
copy, an unrelated host or a production backup as a fallback.

## Publishing

Keep the raw source private. Only publish sanitized output to `swu-development`.
Prefer the read-only local source in Coolify. For a manual R2 source, use
separate read-only credentials as described in the
[publishing guide](../../../docs/deployment.md#development-database-publishing).
Upload and verify the immutable generation,
update any compatibility copy, then publish the manifest last. Test the public
source using `download-dump` before switching consumers.

Changes that retain contributor data must preserve explicit opt-in semantics.
Local database isolation does not stop outbound service side effects: use only
deliberately configured development endpoints and do not silently fall back to
production values.
