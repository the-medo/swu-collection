#!/usr/bin/env node
// Optional SWUBase starter, Node 22+. Run only inside the player's chosen project.
// This file has no OAuth client. Private snapshots are explicitly imported on stdin.
import { createHash, randomUUID } from 'node:crypto';
import {
  readdirSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const id = /^[a-f0-9]{64}$/;
const version = /^sha256-[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-([a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const origin = 'https://swubase.com';
const service = 'https://mcp.swubase.com/mcp';
const root = '.swu';
const marker = 'SWUBase workspace v1\n';
const maxBytes = 32 * 1024 * 1024;
const hash = value => 'sha256-' + createHash('sha256').update(value).digest('hex');
function check(
  condition,
  message = 'Invalid snapshot. Keep the existing copy and check the manifest again.',
) {
  if (!condition) throw Error(message);
}
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort((a, b) => a.localeCompare(b))
      .map(k => [k, sorted(value[k])]),
  );
}
const keyFor = (resource, account, selection) =>
  hash(JSON.stringify(sorted([resource, account, selection]))).slice(7);
const info = path => lstatSync(path, { throwIfNoEntry: false });
function folder(path, init = false) {
  if (!info(path) && init) mkdirSync(path, { mode: 0o700 });
  check(
    info(path)?.isDirectory(),
    'Missing workspace or unsafe directory. Run init inside your chosen project.',
  );
}
function read(path) {
  const stat = info(path);
  check(
    stat?.isFile() && stat.nlink === 1 && stat.size <= maxBytes,
    'Unexpected or missing managed file.',
  );
  return readFileSync(path);
}
function atomic(path, data) {
  const temp = path + '.' + randomUUID() + '.tmp';
  writeFileSync(temp, data, { flag: 'wx', mode: 0o600 });
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}
function filename(entry) {
  check(id.test(entry.key) && version.test(entry.version));
  return entry.key + '-' + entry.version + '.json';
}
function identify(entry, account) {
  check(
    entry?.schemaVersion === 1 &&
      entry.accountKey === account &&
      typeof entry.resource === 'string',
  );
  check(entry.resource === service, 'Choose a manifest from the SWUBase MCP server.');
  check(Number.isFinite(Date.parse(entry.asOf)));
  check(entry.key === keyFor(entry.resource, account, entry.selection));
  const { dataset, tournamentId, month } = entry.selection;
  check(
    account
      ? dataset === 'games' && /^20\d\d-(0[1-9]|1[0-2])$/.test(month)
      : ['cards', 'previews', 'events'].includes(dataset) ||
          (dataset === 'tournament' && uuid.test(tournamentId)),
  );
}
function verify(entry, bytes) {
  check(
    version.test(entry.version) &&
      entry.version === entry.checksum &&
      bytes.length === entry.bytes &&
      bytes.length <= maxBytes &&
      hash(bytes) === entry.checksum &&
      Number.isFinite(Date.parse(entry.asOf)),
  );
  const value = JSON.parse(bytes);
  const dataset = entry.selection.dataset;
  if (dataset === 'cards') {
    check(
      value &&
        !Array.isArray(value) &&
        Object.keys(value).length === entry.count &&
        entry.count > 0,
    );
    for (const [key, c] of Object.entries(value))
      check(c?.cardId === key && typeof c.name === 'string' && c.variants);
  } else {
    check(Array.isArray(value) && value.length === entry.count);
    if (dataset === 'tournament')
      check(
        value[0]?.kind === 'tournament' &&
          value[0].tournamentId === entry.selection.tournamentId &&
          value.every(
            row =>
              ['tournament', 'standing', 'list', 'match', 'bracket'].includes(row.kind) &&
              (!row.tournamentId || row.tournamentId === entry.selection.tournamentId),
          ),
      );
    if (dataset === 'events') check(value.every(row => uuid.test(row.tournamentId)));
    if (dataset === 'previews')
      check(value.every(c => c?.preview === true && typeof c.cardId === 'string'));
    if (dataset === 'games')
      check(
        value.every(
          g => typeof g.gameKey === 'string' && g.playedAt?.slice(0, 7) === entry.selection.month,
        ),
      );
  }
  return value;
}
export function combine(entry, pages) {
  check(Array.isArray(pages) && pages.length > 0);
  const rows = [];
  for (const [i, page] of pages.entries()) {
    check(
      page.resource === entry.resource &&
        keyFor(page.resource, page.accountKey, page.selection) === entry.key &&
        page.key === entry.key &&
        page.schemaVersion === entry.schemaVersion &&
        page.version === entry.version &&
        page.accountKey === entry.accountKey &&
        page.total === entry.count &&
        page.offset === rows.length &&
        Array.isArray(page.items) &&
        page.items.length <= 100 &&
        hash(JSON.stringify(page.items)) === page.pageChecksum,
    );
    check(
      i === pages.length - 1 ? page.nextCursor === null : typeof page.nextCursor === 'string',
      'Incomplete download. Resume the same version before importing.',
    );
    rows.push(...page.items);
  }
  check(rows.length === entry.count);
  const payload =
    entry.selection.dataset === 'cards' ? Object.fromEntries(rows.map(c => [c.cardId, c])) : rows;
  const bytes = Buffer.from(JSON.stringify(payload));
  verify(entry, bytes);
  return bytes;
}
async function bounded(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    check(size <= limit, 'Input is too large.');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
async function download(path, limit) {
  const res = await fetch(origin + path, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(30000),
  });
  check(
    res.ok && res.body,
    'Card download failed. Use the last verified snapshot as historical data.',
  );
  return bounded(res.body, limit);
}

// The generated file has no external assets, scripts or requests. Text from
// imports is inserted only with textContent, including names and filter labels.
function showDashboard() {
  const { cards, events, games, snapshots, personal } = JSON.parse(
    document.getElementById('payload').textContent,
  );
  const el = (tag, text, parent) => {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  };
  const page = document.querySelector('main');
  const short = id => (id ? id.slice(0, 8) : 'unknown');
  const date = value => value.slice(0, 10);
  const select = (title, choices, parent) => {
    const label = el('label', title, parent);
    const menu = el('select', '', label);
    el('option', 'All', menu).value = '';
    for (const [id, name] of choices) el('option', name, menu).value = id;
    return menu;
  };
  const bars = (parent, rows) => {
    if (!rows.length) el('p', 'No results in the selected sample.', parent);
    for (const [label, details, share] of rows) {
      const row = el('article', '', parent);
      el('strong', label, row);
      el('span', details + '  ·  ' + (share * 100).toFixed(1) + '%', row);
      const bar = el('progress', '', row);
      bar.max = 1;
      bar.value = share;
      bar.setAttribute('aria-label', label);
    }
  };
  el('small', personal ? 'PRIVATE   /   OFFLINE' : 'PUBLIC DATA   /   OFFLINE', page);
  el('h1', personal ? 'My game record' : 'My SWU library', page);
  el(
    'p',
    snapshots.length +
      ' verified snapshots. ' +
      (snapshots.length
        ? 'Oldest snapshot from ' + date(snapshots.map(s => s.asOf).sort()[0]) + '.'
        : 'Sync data to begin.'),
    page,
  );
  if (personal) {
    const controls = el('section', '', page);
    const choice = key =>
      [...new Set(games.map(g => g[key] ?? 'unknown'))].sort().map(key => [key, key]);
    const opponent = select('Opposing leader', choice('opponentLeaderCardId'), controls);
    const deck = select('My deck', choice('deckId'), controls);
    const dates = ['From', 'Through'].map(name => {
      const input = el('input', '', el('label', name, controls));
      input.type = 'date';
      return input;
    });
    const output = el('section', '', page);
    function draw() {
      const group = new Map(),
        matches = new Map();
      const selected = games.filter(
        g =>
          (!deck.value || (g.deckId ?? 'unknown') === deck.value) &&
          (!opponent.value || (g.opponentLeaderCardId ?? 'unknown') === opponent.value) &&
          (!dates[0].value || date(g.playedAt) >= dates[0].value) &&
          (!dates[1].value || date(g.playedAt) <= dates[1].value),
      );
      for (const row of selected) {
        const id = [row.deckId ?? 'unknown', row.versionId ?? 'unknown'].join('/');
        const scores = group.get(id) ?? { win: 0, loss: 0, draw: 0 };
        scores[row.outcome]++;
        group.set(id, scores);
        if (row.matchKey && row.match && !matches.has(row.matchKey))
          matches.set(row.matchKey, row.match);
      }
      output.replaceChildren();
      el('h2', 'Game wins by deck / version', output);
      const results = [...matches.values()].filter(m => m.outcome);
      const record = ['win', 'loss', 'draw']
        .map(o => results.filter(m => m.outcome === o).length)
        .join('–');
      el(
        'p',
        selected.length +
          ' games · ' +
          results.length +
          ' completed matches (' +
          record +
          ') · ' +
          (matches.size - results.length) +
          ' unfinished',
        output,
      );
      bars(
        output,
        [...group].map(([key, { win, loss, draw }]) => [
          key.split('/').map(short).join(' / '),
          [win, loss, draw].join('–'),
          win / (win + loss + draw),
        ]),
      );
      el(
        'p',
        'W–L–D. Draws count in the denominator. A match can include games outside the date filter. Unknown versions are kept separate.',
        output,
      );
    }
    controls.addEventListener('change', draw);
    draw();
  } else {
    const names = new Map(cards.map(c => [c.cardId, c.name]));
    const meta = el('section', '', page);
    el('h2', 'Leader share', meta);
    const pick = select(
      'Tournament',
      events.map(e => [e.id, e.name]),
      meta,
    );
    const chart = el('div', '', meta);
    function draw() {
      const counts = new Map();
      let n = 0;
      for (const event of events)
        if (!pick.value || event.id === pick.value) {
          n += event.standings;
          for (const [key, count] of event.leaders) counts.set(key, (counts.get(key) ?? 0) + count);
        }
      chart.replaceChildren();
      el('p', n + ' standings · both leaders count in pairs · top 12 shown', chart);
      bars(
        chart,
        [...counts]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 12)
          .map(([id, count]) => [names.get(id) ?? id, count + ' entries', count / n]),
      );
    }
    pick.addEventListener('change', draw);
    draw();
    const library = el('section', '', page);
    el('h2', 'Official card explorer', library);
    const input = el('input', '', el('label', 'Search by name, ID or set', library));
    input.type = 'search';
    input.placeholder = 'Lando';
    const list = el('div', '', library);
    function search() {
      list.replaceChildren();
      const query = input.value.toLowerCase().trim();
      const found = cards.filter(c =>
        [c.name, c.cardId, c.set].join(' ').toLowerCase().includes(query),
      );
      el('p', found.length + ' cards · up to 50 shown', list);
      for (const c of found.slice(0, 50)) {
        const row = el('article', '', list);
        el('strong', c.name, row);
        el('span', c.set + ' · Cost ' + (c.cost ?? '—'), row);
        el('small', c.cardId, row);
      }
    }
    input.addEventListener('input', search);
    search();
  }
}

const pageStart = '<!doctype html><!-- SWUBase offline view v1 -->';
function dashboard(data) {
  const script = '(' + showDashboard.toString() + ')();';
  const integrity = createHash('sha256').update(script).digest('base64');
  const payload = JSON.stringify(data).replaceAll('<', '\\u003c');
  return `${pageStart}
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${integrity}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>SWUBase · Offline</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0d1918;color:#f7f5ea;font:16px/1.5 system-ui,sans-serif}
main{width:min(100%,58rem);padding:clamp(16px,5vw,56px);margin:auto}h1{font-size:clamp(2rem,6vw,4rem);line-height:1.04;letter-spacing:-.05em;margin:.4em 0}h2{font-size:1.35rem;margin:0 0 .7em}
p{color:#c3d5ca}small{color:#a7eeb5;font-weight:bold;letter-spacing:.08em}section{padding:clamp(16px,4vw,36px);background:#152724;border:1px solid #335149;border-radius:20px;margin-top:1.5em}
label{display:inline-block;width:min(100%,20rem);margin:.3em .6em .3em 0;color:#d0ded8;font-size:.9em}
input,select{display:block;width:100%;margin-top:.25em;padding:.6em;border-radius:8px;background:#0c1817;color:#fff;border:1px solid #607c71;font:inherit;color-scheme:dark}
article{display:flex;flex-wrap:wrap;justify-content:space-between;gap:.45em;padding:.7em 0;overflow-wrap:anywhere;border-top:1px solid #345249}
article small{width:100%;font-weight:normal;letter-spacing:normal;color:#bccdc7}span{font-variant-numeric:tabular-nums;color:#ffdc91}progress{width:100%;height:.65em;accent-color:#90e7a5}
</style><main></main><script type="application/json" id="payload">${payload}</script><script>${script}</script></html>`;
}

export async function main(args) {
  const [command, ...options] = args;
  const usage =
    'Use init, status, sync, explore, dashboard or purge. Read /mcp/workspace.md for details.';
  check(['init', 'status', 'sync', 'explore', 'dashboard', 'purge'].includes(command), usage);
  // Validate before opening a partition. In particular, a misspelled private
  // flag must never turn a private purge into a public one.
  const used = new Set();
  for (const option of options) {
    let name;
    if (command !== 'init' && option.startsWith('--private=')) name = 'private';
    else if (command === 'sync' && option === '--stdin') name = 'stdin';
    else if (command === 'purge' && option === '--confirm') name = 'confirm';
    else if (['explore', 'dashboard'].includes(command) && option.startsWith('--events='))
      name = 'events';
    else if (command === 'explore' && !option.startsWith('-')) name = 'search';
    check(
      name && !used.has(name),
      'Unknown or duplicate argument. For private data use --private=<accountKey>.',
    );
    used.add(name);
  }
  if (command === 'purge')
    check(used.has('confirm'), 'Use --confirm to remove the selected managed snapshots.');
  const account = options.find(s => s.startsWith('--private='))?.slice(10) ?? null;
  check(
    account === null || id.test(account),
    'Specify the exact account key from get_my_mcp_access.',
  );
  const mark = join(root, 'workspace');
  if (command === 'init' && !info(root)) {
    folder(root, true);
    atomic(join(root, '.gitignore'), '*\n');
    atomic(mark, marker);
  }
  folder(root);
  check(read(mark).toString() === marker, 'Use a project initialized with this starter.');
  const parent = join(root, account ? 'private' : 'public');
  folder(parent, true);
  const dir = account ? join(parent, account) : parent;
  folder(dir, true);
  const html = join(dir, 'dashboard.html');
  function knownDashboard() {
    if (!info(html)) return false;
    check(
      read(html).subarray(0, pageStart.length).toString() === pageStart,
      'Keep the existing non-starter file. Move it before updating.',
    );
    return true;
  }
  const index = join(dir, 'manifest.json');
  function readIndex() {
    const entries = info(index) ? JSON.parse(read(index)) : [];
    check(Array.isArray(entries));
    for (const entry of entries) {
      identify(entry, account);
      filename(entry);
    }
    return entries;
  }
  if (command === 'purge') {
    // A crash between renames can leave snapshots absent from the manifest.
    // Inspect only the selected directory. Keep links, subdirectories, hard
    // links and unrelated files, even if they look similar to a managed file.
    const snapshot = /^[a-f0-9]{64}-sha256-[a-f0-9]{64}\.json$/;
    let removed = 0,
      kept = 0;
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = info(path);
      if (!stat?.isFile() || stat.nlink !== 1) {
        kept++;
        continue;
      }
      if (name === 'manifest.json') continue;
      const base = name.replace(/\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.tmp$/, '');
      const managed =
        snapshot.test(base) ||
        (base !== name && ['manifest.json', 'dashboard.html'].includes(base)) ||
        (name === 'dashboard.html' &&
          stat.size <= maxBytes &&
          read(path).subarray(0, pageStart.length).toString() === pageStart);
      if (!managed) {
        kept++;
        continue;
      }
      unlinkSync(path);
      removed++;
    }
    const manifest = info(index);
    if (manifest?.isFile() && manifest.nlink === 1) {
      try {
        readIndex();
      } catch {
        // A damaged or unrelated file may share the name. Never overwrite it.
        return { partition: dir, removed, kept: kept + 1 };
      }
      atomic(index, '[]');
    }
    return { partition: dir, removed, kept };
  }
  const entries = readIndex();
  const load = entry => verify(entry, read(join(dir, filename(entry))));
  function commit(entry, bytes) {
    identify(entry, account);
    const old = entries.find(e => e.key === entry.key);
    const invalidate = knownDashboard();
    const next = entries.filter(e => e.key !== entry.key);
    if (bytes) {
      verify(entry, bytes);
      const {
        schemaVersion,
        resource,
        selection,
        key,
        accountKey,
        asOf,
        version,
        checksum,
        count,
        bytes: size,
      } = entry;
      next.push({
        schemaVersion,
        resource,
        selection,
        key,
        accountKey,
        asOf,
        version,
        checksum,
        count,
        bytes: size,
      });
      atomic(join(dir, filename(entry)), bytes);
    } else check(entry.status === 'removed');
    if (invalidate) unlinkSync(html);
    atomic(index, JSON.stringify(next, null, 2));
    if (old && (!bytes || filename(entry) !== filename(old)) && info(join(dir, filename(old))))
      unlinkSync(join(dir, filename(old)));
    return { status: bytes ? 'saved' : 'removed', key: entry.key, bytes: bytes?.length ?? 0 };
  }
  if (command === 'init')
    return { workspace: dir, usage: 'Run sync for official cards, then status or explore.' };
  if (command === 'status')
    return entries.map(entry => {
      try {
        load(entry);
        return { ...entry, verified: true };
      } catch {
        return { ...entry, verified: false };
      }
    });
  if (command === 'sync' && options.includes('--stdin')) {
    const { entry, pages } = JSON.parse(await bounded(process.stdin, maxBytes));
    identify(entry, account);
    check(['changed', 'unchanged', 'removed'].includes(entry.status));
    if (entry.status === 'removed') return commit(entry);
    if (entry.status === 'unchanged' && !pages) {
      const old = entries.find(e => e.key === entry.key && e.version === entry.version);
      check(old, 'Local version missing. Request pages.');
      load(old);
      return { status: 'unchanged', bytes: 0 };
    }
    return commit(entry, combine(entry, pages));
  }
  if (command === 'sync') {
    check(!account, 'Private sync requires --stdin and explicit permission.');
    const selection = { dataset: 'cards' },
      key = keyFor(service, null, selection);
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const descriptor = JSON.parse(await download('/api/cards/official/manifest.json', 8192));
        const entry = {
          ...descriptor,
          resource: service,
          key,
          accountKey: null,
          selection,
          asOf: new Date().toISOString(),
        };
        check(
          version.test(entry.version) &&
            entry.path === '/api/cards/official/' + entry.version + '.json.gz',
        );
        const old = entries.find(e => e.key === key && e.version === entry.version);
        if (old) {
          try {
            load(old);
            return { status: 'unchanged', bytes: 0, version: entry.version };
          } catch {
            /* Redownload a damaged local snapshot. */
          }
        }
        // fetch decodes HTTP gzip. Hash the exact decoded bytes before parsing.
        return commit(entry, await download(entry.path, maxBytes));
      } catch (error) {
        if (attempt) throw error;
      }
    }
  }
  if (command === 'explore' || command === 'dashboard') {
    const query = (options.find(s => !s.startsWith('--')) ?? '').toLowerCase();
    const indexKey = options.find(s => s.startsWith('--events='))?.slice(9);
    const eventSelection = indexKey
      ? entries.find(e => e.key === indexKey && e.selection.dataset === 'events')
      : null;
    check(indexKey === undefined || eventSelection, 'Choose a synced events key from status.');
    const selected = eventSelection ? new Set(load(eventSelection).map(e => e.tournamentId)) : null;
    const datasets = entries
      .filter(
        e =>
          !selected ||
          e.selection.dataset !== 'tournament' ||
          selected.has(e.selection.tournamentId),
      )
      .map(e => ({ entry: e, rows: load(e) }));
    const snapshots = datasets.map(({ entry: e }) => ({
      selection: e.selection,
      asOf: e.asOf,
      version: e.version,
    }));
    const events = [],
      games = [];
    const cards = datasets
      .filter(d => d.entry.selection.dataset === 'cards')
      .flatMap(d => Object.values(d.rows));
    const official = new Set(cards.map(card => card.cardId));
    for (const d of datasets)
      if (d.entry.selection.dataset === 'previews')
        for (const row of d.rows)
          if (!official.has(row.cardId)) cards.push({ ...row, name: row.name + ' (preview)' });
    const leaders = new Map(),
      versions = new Map(),
      costs = new Map(),
      months = new Map(),
      matches = new Map(),
      seen = new Set();
    for (const { entry, rows } of datasets) {
      if (entry.selection.dataset === 'tournament') {
        const local = new Map();
        const standings = rows.filter(r => r.kind === 'standing');
        for (const s of standings) {
          const pair = new Set([s.leaderCardId, s.secondLeaderCardId].filter(Boolean));
          if (!pair.size) pair.add('unknown');
          for (const key of pair) {
            local.set(key, (local.get(key) ?? 0) + 1);
            leaders.set(key, (leaders.get(key) ?? 0) + 1);
          }
        }
        events.push({
          id: entry.selection.tournamentId,
          name: rows[0].name ?? entry.selection.tournamentId,
          standings: standings.length,
          leaders: [...local],
        });
      }
      if (entry.selection.dataset === 'games') {
        const month = entry.selection.month;
        if (!months.has(month) || months.get(month).asOf < entry.asOf)
          months.set(month, { rows, asOf: entry.asOf });
      }
    }
    for (const { rows } of [...months.values()].sort((a, b) => b.asOf.localeCompare(a.asOf))) {
      for (const g of rows) {
        if (seen.has(g.gameKey)) continue;
        seen.add(g.gameKey);
        const { playedAt, opponentLeaderCardId, deckId, versionId, outcome, matchKey, match } = g;
        games.push({ playedAt, opponentLeaderCardId, deckId, versionId, outcome, matchKey, match });
        if (g.matchKey && g.match && !matches.has(g.matchKey)) matches.set(g.matchKey, g.match);
        const key = (g.deckId ?? 'unknown') + '/' + (g.versionId ?? 'unknown');
        const group = versions.get(key) ?? { played: 0, wins: 0, losses: 0, draws: 0 };
        if (['win', 'loss', 'draw'].includes(g.outcome)) {
          group.played++;
          group[{ win: 'wins', loss: 'losses', draw: 'draws' }[g.outcome]]++;
          versions.set(key, group);
        }
      }
    }
    if (command === 'dashboard') {
      knownDashboard();
      const page = dashboard({
        personal: !!account,
        snapshots,
        events,
        games,
        cards: cards.map(({ cardId, name, set, cost }) => ({ cardId, name, set, cost })),
      });
      check(Buffer.byteLength(page) <= maxBytes, 'Select fewer events for this dashboard.');
      atomic(html, page);
      return { open: html, snapshots: snapshots.length, personal: !!account };
    }
    for (const card of cards) {
      const key = card.set + ' / ' + (card.cost ?? 'unprinted');
      costs.set(key, (costs.get(key) ?? 0) + 1);
    }
    const standings = events.reduce((n, event) => n + event.standings, 0);
    return {
      snapshots,
      cards: cards
        .filter(c => (c.name + ' ' + c.cardId).toLowerCase().includes(query))
        .slice(0, 25)
        .map(({ cardId, name, set, cost }) => ({ cardId, name, set, cost })),
      costsBySet: Object.fromEntries([...costs].sort()),
      standings,
      leaderShare: [...leaders]
        .sort((a, b) => b[1] - a[1])
        .map(([leader, n]) => ({ leader, n, share: n / standings })),
      matches: {
        played: [...matches.values()].filter(m => m.outcome).length,
        ...Object.fromEntries(
          ['win', 'loss', 'draw'].map(o => [
            o,
            [...matches.values()].filter(m => m.outcome === o).length,
          ]),
        ),
        unfinished: [...matches.values()].filter(m => !m.outcome).length,
      },
      byVersion: [...versions].map(([key, v]) => ({ key, ...v, winRate: v.wins / v.played })),
    };
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2))
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => {
      console.error(error instanceof SyntaxError ? 'Invalid JSON input.' : error.message);
      process.exitCode = 1;
    });
}
