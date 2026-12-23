// Read-only companion to prune_stale_worktrees. The launcher holds registry.lock
// and consumes only validated, tab-separated fields. Never source registry data.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const [root, repo, ...ranges] = process.argv.slice(2);
const portKinds = ['DB', 'BACKEND', 'CROSSFIRE', 'FRONTEND'];
const kindByPort = new Map<string, string>();
for (const [index, kind] of portKinds.entries()) {
  const [start, end] = ranges[index].split('-').map(Number);
  for (let port = start; port <= end; port++) kindByPort.set(String(port), kind);
}
const records = join(root, 'worktrees');
const reservations = join(root, 'ports');
const owners = new Set<string>();
const protectedPorts = new Set<string>();
const livePaths = new Set<string>();
const conflictingPorts = new Set<string>();
const referencedOwners = new Set<string>();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function readRegular(path: string) {
  const info = stat(path);
  if (!info?.isFile() || info.nlink !== 1 || info.uid !== process.getuid!() || info.size > 65536)
    return;
  return readFileSync(path, 'utf8');
}

function run(command: string, ...args: string[]) {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    throw new Error(`Could not inspect ${command} state.`);
  }
}

// Even an incomplete record is evidence against reclaiming its ID or ports.
function protectReferences(text: string, recordId?: string) {
  for (const [, id] of text.matchAll(/SWUBASE_WORKTREE_ID=['"]?([a-z0-9-]+)/g)) {
    if (id !== recordId) referencedOwners.add(id);
  }
  for (const [, port] of text.matchAll(/SWUBASE_\w+_PORT=['"]?(\d+)/g)) {
    if (protectedPorts.has(port)) conflictingPorts.add(port);
    protectedPorts.add(port);
  }
}

function protectCheckouts() {
  const fields = run('git', '-C', repo, 'worktree', 'list', '--porcelain', '-z').split('\0');
  for (const field of fields) {
    if (!field.startsWith('worktree ')) continue;
    const path = field.slice('worktree '.length);
    // A branch switch can change the slug while the checkout still uses the ports.
    livePaths.add(hash(path).slice(0, 8));
    const local = join(path, '.swubase');
    if (!stat(local)?.isDirectory() || realpathSync(local) !== local) continue;
    protectReferences(readRegular(join(local, 'worktree-dev.env')) ?? '');
  }
}

// Parse the generated subset of Bash %q (ordinary and backslash-escaped
// characters). Unknown, duplicate, or inconsistent fields cannot authorize cleanup.
function staleRecord(id: string, text: string) {
  const fields = new Map<string, string>();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const match = /^SWUBASE_(\w+)=(.+)$/.exec(line);
    if (!match || fields.has(match[1]) || /[\0-\x1f]/.test(line)) return;
    fields.set(match[1], match[2].replace(/\\(.)/g, '$1'));
  }
  const take = (key: string) => {
    const value = fields.get(key);
    fields.delete(key);
    return value;
  };
  const path = take('WORKTREE_PATH');
  const branch = take('WORKTREE_BRANCH');
  if (
    !path ||
    resolve(path) !== path ||
    !branch ||
    !/^[a-f0-9]+$/.test(take('WORKTREE_REVISION') ?? '')
  )
    return;
  const pathHash = hash(path).slice(0, 16);
  const slug = (ref: string) =>
    `${basename(path)}-${ref}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40);
  if (
    id !== `${slug(branch)}-${pathHash.slice(0, 8)}` ||
    take('WORKTREE_ID') !== id ||
    take('WORKTREE_PATH_HASH') !== pathHash ||
    take('DB_CONTAINER') !== `swubase-db-${id}` ||
    take('DB_VOLUME') !== `swubase-db-data-${id}` ||
    take('DB_NAME') !== `swubase_${id.replaceAll('-', '_')}`
  )
    return;
  const ports = portKinds.map(kind => take(`${kind}_PORT`));
  for (const [i, port] of ports.entries()) {
    if (!port && portKinds[i] === 'CROSSFIRE') continue; // pre-worker registry
    if (!port || kindByPort.get(port) !== portKinds[i] || conflictingPorts.has(port)) return;
    const file = join(reservations, port);
    if (stat(file) && readRegular(file) !== id + '\n') return;
  }
  if (fields.size !== 0 && fields.size !== 3) return;
  const host = take('WORKTREE_PUBLIC_HOST') ?? 'localhost';
  const serve = take('WORKTREE_TAILSCALE_SERVE') ?? 'false';
  const origin = take('WORKTREE_PUBLIC_ORIGIN') ?? `http://localhost:${ports[3]}`;
  if (
    fields.size ||
    !/^[a-zA-Z0-9.\[\]:-]+$/.test(host) ||
    !['true', 'false'].includes(serve) ||
    (origin !== `https://${host}:${ports[3]}` &&
      (serve !== 'false' || origin !== `http://${host}:${ports[3]}`))
  )
    return;

  // A missing path is stale. An existing path must still be a verifiable Git
  // checkout with a different identity. Never follow a redirected ancestor.
  let parent = path;
  while (!stat(parent)) parent = dirname(parent);
  if (realpathSync(parent) !== parent) return;
  if (parent === path) {
    const current = run('git', '-C', path, 'branch', '--show-current').trim() || 'detached';
    if (slug(current) === slug(branch)) return;
  }
  return ['stale', id, hash(text), pathHash, ...ports.map(p => p ?? '-'), host, serve].join('\t');
}

function protectDockerResources() {
  // Include stopped containers, whose published ports can be absent from ss.
  const ids = run('docker', 'container', 'ls', '--all', '--quiet').trim();
  if (ids) {
    const format =
      '{{.Name}}|{{index .Config.Labels "com.swubase.worktree-id"}}|{{json .HostConfig.PortBindings}}|{{json .NetworkSettings.Ports}}';
    const containers = run(
      'docker',
      'container',
      'inspect',
      '--format',
      format,
      ...ids.split('\n'),
    );
    for (const line of containers.trimEnd().split('\n')) {
      const [name, owner, ...bindings] = line.split('|');
      if (!name || bindings.length !== 2) throw new Error('Invalid Docker inspection result.');
      owners.add(name.replace(/^\/swubase-db-/, ''));
      owners.add(owner);
      for (const json of bindings) {
        for (const list of Object.values(JSON.parse(json) ?? {}) as { HostPort: string }[][]) {
          for (const binding of list ?? []) protectedPorts.add(binding.HostPort);
        }
      }
    }
  }
  const volumes = run(
    'docker',
    'volume',
    'ls',
    '--format',
    '{{.Name}}|{{.Label "com.swubase.worktree-id"}}',
  );
  for (const line of volumes.split('\n')) {
    const [name, owner] = line.split('|');
    owners.add(name.replace(/^swubase-db-data-/, ''));
    owners.add(owner);
  }
}

function protectServeRoutes() {
  if (!Bun.which('tailscale') && process.env.SWUBASE_WORKTREE_ACCESS_TAILSCALE_SERVE !== 'true')
    return;
  const config = JSON.parse(run('tailscale', 'serve', 'status', '--json'));
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Invalid Serve status.');
  // Protect both the listening port and proxy/forward destinations, including
  // routes under other hostnames or nested Serve configurations.
  for (const [, port] of JSON.stringify(config).matchAll(/(?:"|:)(\d{4})(?="|\/)/g))
    protectedPorts.add(port);
}

function plan() {
  protectCheckouts();
  const registry = new Map<string, string>();
  for (const name of readdirSync(records).sort()) {
    if (!name.endsWith('.env')) continue;
    const id = name.slice(0, -4);
    owners.add(id);
    const text = readRegular(join(records, name));
    if (!text) continue;
    protectReferences(text, id);
    registry.set(id, text);
  }
  for (const [id, text] of registry) {
    if (referencedOwners.has(id)) continue;
    const stale = staleRecord(id, text);
    if (stale) console.log(stale);
  }

  const candidates = new Map<string, string>();
  const seen = new Set<string>();
  for (const port of readdirSync(reservations).sort()) {
    const kind = kindByPort.get(port);
    if (!kind || protectedPorts.has(port)) continue;
    const content = readRegular(join(reservations, port));
    if (!content || !/^[a-z0-9][a-z0-9-]{0,39}-[a-f0-9]{8}\n$/.test(content)) continue;
    const owner = content.slice(0, -1);
    const slug = owner.slice(0, -9);
    // Truncating a slug to 40 characters can leave a final hyphen.
    if (slug.includes('--') || (slug.endsWith('-') && slug.length !== 40)) continue;
    if (owners.has(owner) || referencedOwners.has(owner) || livePaths.has(owner.slice(-8)))
      continue;
    if (seen.has(`${kind}:${owner}`)) owners.add(owner);
    seen.add(`${kind}:${owner}`);
    candidates.set(port, owner);
  }
  if (!candidates.size) return;
  protectDockerResources();
  protectServeRoutes();
  for (const [port, owner] of candidates) {
    if (!protectedPorts.has(port) && !owners.has(owner))
      console.log(['orphan', port, owner].join('\t'));
  }
}

try {
  plan();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Inspection failed.',
    'Leaving the registry unchanged.',
  );
  process.exitCode = 1;
}
