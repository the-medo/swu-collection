import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { deploymentJobs, deploymentSummary, planDeployments } from './plan.mjs';
import { crossfireApprovalStatus } from './approval.mjs';
import { deploymentMatrix, selectServices } from './services.mjs';
import { triggerDeployment } from './trigger.mjs';

test('service boundaries follow independently deployed build/runtime inputs', () => {
  const examples = [
    [['scripts/remote-dev/sql/001-core-data.sql'], ['maintainer']],
    [['scripts/remote-dev/create-sanitized-db-backup.sh'], ['maintainer']],
    [
      ['scripts/remote-dev/Dockerfile', 'scripts/remote-dev/docker-compose.coolify.yml'],
      ['maintainer'],
    ],
    [['frontend/src/main.tsx', 'frontend/bun.lock'], ['main']],
    ...[
      'extension/src/worker.ts',
      'extension/popup.html',
      'extension/skyline.svg',
      'extension/version.ts',
      'extension/build.ts',
      'extension/store/package.py',
    ].map(path => [[path], ['main']]),
    [['extension/testing/team-browser.ts', 'extension/testing/preview.html'], []],
    [
      [
        'extension/store/guide.html',
        'extension/store/artwork/small-440x280.png',
        'extension/store/screenshots/01-companion.png',
      ],
      [],
    ],
    [
      ['extension/src/team/socket.ts', 'play/worker/server.ts'],
      ['main', 'crossfire'],
    ],
    [['frontend/src/components/app/canvas/CanvasScene.tsx'], ['main', 'mcp']],
    [['frontend/src/components/app/canvas/renderMcp.tsx'], ['mcp']],
    [['frontend/src/components/app/global/cardImageLib.ts'], ['main', 'mcp']],
    [['frontend/src/lib/deckImageStyle.ts'], ['main', 'mcp']],
    [['server/lib/canvases/shareStorage.ts'], ['main', 'mcp']],
    [['server/lib/canvases/recoverPrintings.ts'], ['main', 'mcp']],
    [['mcp/app.ts', 'Dockerfile.mcp', 'Dockerfile.mcp.dockerignore'], ['mcp']],
    [['mcp/cards.test.ts', 'docs/mcp.md'], []],
    [['frontend/public/mcp/workspace.md'], ['main']],
    [['server/lib/mcp/operations.ts'], ['main']],
    [['play/history/participant-review.ts'], ['main', 'crossfire']],
    ...[
      'owner/client',
      'tournaments/search',
      'articles/receipts',
      'articles/catalog',
      'tools/definition',
      'tools/results',
      'workspace',
      'inventory',
      'deck-analysis',
      'deck-writing',
      'data',
      'cards',
      'collections',
      'decks',
    ].map(file => [['mcp/' + file + '.ts'], ['main', 'mcp']]),
    [['server/lib/decks/transformCardPoolDeckCards.ts'], ['main', 'mcp']],
    [['server/lib/decks/deckFolderAccess.ts'], ['main', 'mcp']],
    [['server/lib/decks/versionCards.ts'], ['main', 'mcp']],
    [['server/lib/decks/versionState.ts'], ['main', 'mcp']],
    [['server/lib/decks/groupRows.ts'], ['main', 'mcp']],
    [['server/lib/search/matching.ts'], ['main', 'mcp']],
    [['server/lib/decks/metadata.ts'], ['main', 'mcp']],
    [['server/lib/decks/deckExport.ts'], ['main', 'mcp']],
    [['server/lib/canvases/backgrounds.ts'], ['main', 'mcp']],
    ...['creators', 'cards', 'melee', 'moderation', 'user-files'].map(area => [
      [`server/lib/${area}/service.ts`],
      ['main', 'mcp'],
    ]),
    [['lib/swu-resources/set-info.ts'], ['main', 'crossfire', 'mcp']],
    [
      ['server/db/json/card-list.json', 'server/auth/auth.ts'],
      ['main', 'crossfire', 'mcp'],
    ],
    [['server/routes/collection.ts', 'Dockerfile'], ['main']],
    [['play/worker/server.ts', 'Dockerfile.crossfire.dockerignore'], ['crossfire']],
    [['play/engine/advance.ts'], ['main', 'crossfire']],
    [
      ['play/cards/release.json', 'play/view/wire.ts'],
      ['main', 'crossfire'],
    ],
    [
      ['server/lib/crossfire/lobbies.ts', 'server/lib/discord/client.ts'],
      ['main', 'crossfire'],
    ],
    [
      ['shared/lib/auth/roles.ts', 'server/db/schema/deck.ts'],
      ['main', 'crossfire', 'mcp'],
    ],
    [
      ['drizzle/0057_crossfire.sql', 'server/db/migrate.ts'],
      ['main', 'crossfire', 'mcp'],
    ],
    [
      ['package.json', 'bun.lock', 'tsconfig.json'],
      ['main', 'crossfire', 'mcp'],
    ],
    [['README.md', 'docs/crossfire/worker.md', 'scripts/worktree-dev/common.sh'], []],
    [['play/testing/fixtures/game.json', 'server/lib/crossfire/lobbies.test.ts'], []],
    [['new-build-input.json'], ['main', 'maintainer', 'crossfire', 'mcp']],
    [
      ['.github/workflows/deploy.yml', 'scripts/deploy/services.mjs'],
      ['main', 'maintainer', 'crossfire', 'mcp'],
    ],
    [['scripts/deploy/deploy.test.mjs'], []],
    [['.junie/config.yaml'], []],
    [
      ['frontend/src/main.tsx', 'scripts/remote-dev/sql/new.sql'],
      ['main', 'maintainer'],
    ],
  ];
  for (const [paths, expected] of examples)
    assert.deepEqual(selectServices(paths), expected, paths.join(', '));
});

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'swubase-deploy-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  git('init', '-b', 'main');
  git('config', 'user.email', 'deploy-test@example.invalid');
  git('config', 'user.name', 'Deployment test');
  const write = (path, content = path) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
  };
  const commit = () => {
    git('add', '.');
    git('-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  write('README.md');
  const before = commit();
  return { cwd, git, write, commit, before };
}

test('a multi-commit push selects all affected services, including unusual filenames', t => {
  const f = fixture(t);
  f.write('frontend/src/new page\nwith-newline.ts');
  f.commit();
  f.write('scripts/remote-dev/sql/new.sql');
  const after = f.commit();
  assert.deepEqual(planDeployments('push', { before: f.before, after }, f.cwd).selected, [
    'main',
    'maintainer',
  ]);
  assert.equal(planDeployments('push', { before: f.before, after }, f.cwd).migrationChanges, false);
});

test('migration pushes keep main automatic and route Crossfire to a separate approval job', t => {
  const f = fixture(t);
  f.write('drizzle/0058_new-schema.sql');
  const after = f.commit();
  const plan = planDeployments('push', { before: f.before, after }, f.cwd);
  assert.deepEqual(plan.selected, ['main', 'crossfire', 'mcp']);
  assert.equal(plan.migrationChanges, true);
  assert.deepEqual(deploymentJobs(plan, 'push'), {
    matrix: deploymentMatrix(['main']),
    hasChanges: true,
    crossfireApprovalRequired: true,
  });
  assert.equal(
    planDeployments('workflow_dispatch', {
      inputs: { service: 'crossfire' },
    }).migrationChanges,
    false,
  );
  f.write('drizzle/README.md');
  const docs = f.commit();
  assert.equal(
    planDeployments('push', { before: after, after: docs }, f.cwd).migrationChanges,
    false,
  );
  f.write('server/db/migrate.ts');
  assert.equal(
    planDeployments('push', { before: docs, after: f.commit() }, f.cwd).migrationChanges,
    true,
  );
});

test('ordinary Crossfire changes stay automatic and unchanged Crossfire has no approval job', () => {
  for (const selected of [['crossfire'], ['main', 'crossfire'], ['main'], []]) {
    assert.deepEqual(deploymentJobs({ selected, migrationChanges: false }, 'push'), {
      matrix: deploymentMatrix(selected),
      hasChanges: selected.length > 0,
      crossfireApprovalRequired: false,
    });
  }
  assert.equal(
    deploymentJobs({ selected: ['main'], migrationChanges: true }, 'push')
      .crossfireApprovalRequired,
    false,
  );
});

test('PR previews and explicit manual selections do not create migration approval jobs', () => {
  const plan = { selected: ['main', 'crossfire'], migrationChanges: true };
  for (const event of ['pull_request', 'workflow_dispatch']) {
    assert.deepEqual(deploymentJobs(plan, event), {
      matrix: deploymentMatrix(plan.selected),
      hasChanges: true,
      crossfireApprovalRequired: false,
    });
  }
});

test('unavailable previous revision keeps main and maintainer automatic and holds workers', t => {
  const f = fixture(t);
  const plan = planDeployments('push', { before: '0'.repeat(40), after: f.before }, f.cwd);
  assert.deepEqual(deploymentJobs(plan, 'push'), {
    matrix: deploymentMatrix(['main', 'maintainer']),
    hasChanges: true,
    crossfireApprovalRequired: true,
  });
});

test('migration summaries explain approval, missing setup, and PR previews without reporting failure', () => {
  const plan = { selected: ['main', 'crossfire'], migrationChanges: true, reason: 'Test plan.' };
  const options = { eventName: 'push', autoDeployEnabled: true, crossfireApprovalReady: true };
  const ready = deploymentSummary(plan, options);
  assert.match(ready, /Review deployments/);
  assert.match(ready, /Migration complete.*Server running/);
  assert.doesNotMatch(ready, /fails explicitly|failed job/);
  const missing = deploymentSummary(plan, { ...options, crossfireApprovalReady: false });
  assert.match(missing, /required reviewers/);
  assert.match(missing, /not requested/);
  assert.doesNotMatch(missing, /click.*Review deployments/);
  const preview = deploymentSummary(plan, { ...options, eventName: 'pull_request' });
  assert.match(preview, /would wait/);
  assert.doesNotMatch(preview, /click.*Review deployments/);
});

test('migration approval requires a configured reviewer, rather than an unprotected environment', async () => {
  const settings = { repository: 'the-medo/swu-collection', token: 'github-test-token' };
  for (const protection_rules of [
    [],
    [{ type: 'wait_timer', wait_timer: 5 }],
    [{ type: 'required_reviewers', reviewers: [] }],
    [{ type: 'required_reviewers' }],
  ]) {
    assert.equal(
      (await crossfireApprovalStatus(settings, async () => Response.json({ protection_rules })))
        .ready,
      false,
    );
  }
  assert.deepEqual(
    await crossfireApprovalStatus(settings, async () =>
      Response.json({
        protection_rules: [
          {
            type: 'required_reviewers',
            prevent_self_review: true,
            reviewers: [{ type: 'User', reviewer: { id: 8963255 } }],
          },
        ],
      }),
    ),
    { ready: false, reason: 'Prevent self-review must be disabled for operator approval.' },
  );
  assert.deepEqual(
    await crossfireApprovalStatus(settings, async (url, options) => {
      assert.equal(
        url,
        'https://api.github.com/repos/the-medo/swu-collection/environments/crossfire-migrations',
      );
      assert.equal(options.headers.Authorization, 'Bearer github-test-token');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      return Response.json({
        protection_rules: [
          { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { id: 8963255 } }] },
        ],
      });
    }),
    { ready: true },
  );
});

test('missing environment, denied reads and GitHub API failures keep the migration webhook held', async () => {
  const settings = { repository: 'the-medo/swu-collection', token: 'github-test-token' };
  for (const response of [
    new Response('', { status: 404 }),
    new Response('', { status: 403 }),
    new Response('', { status: 500 }),
    new Response('<html>login</html>'),
    Response.json({}),
  ]) {
    const status = await crossfireApprovalStatus(settings, async () => response);
    assert.equal(status.ready, false);
    assert.ok(status.reason);
    if (!response.ok) assert.match(status.reason, new RegExp(`HTTP ${response.status}`));
    assert.doesNotMatch(status.reason, /github-test-token|login/);
  }
  assert.deepEqual(
    await crossfireApprovalStatus(settings, async () => {
      throw new Error('network timeout');
    }),
    { ready: false, reason: 'GitHub environment check failed or timed out.' },
  );
});

test('moving a file between services and deleting it redeploys both old and new owners', t => {
  const f = fixture(t);
  f.write('frontend/source.ts');
  const before = f.commit();
  mkdirSync(join(f.cwd, 'play/worker'), { recursive: true });
  renameSync(join(f.cwd, 'frontend/source.ts'), join(f.cwd, 'play/worker/source.ts'));
  const after = f.commit();
  assert.deepEqual(planDeployments('push', { before, after }, f.cwd).selected, [
    'main',
    'crossfire',
  ]);
  rmSync(join(f.cwd, 'play/worker/source.ts'));
  assert.deepEqual(planDeployments('push', { before: after, after: f.commit() }, f.cwd).selected, [
    'crossfire',
  ]);
});

test('PR plans use the merge base, excluding unrelated changes already on main', t => {
  const f = fixture(t);
  f.git('checkout', '-b', 'feature');
  f.write('play/worker/config.ts');
  const head = f.commit();
  f.git('checkout', 'main');
  f.write('scripts/remote-dev/sql/new.sql');
  const base = f.commit();
  assert.deepEqual(
    planDeployments(
      'pull_request',
      {
        pull_request: { base: { sha: base }, head: { sha: head } },
      },
      f.cwd,
    ).selected,
    ['crossfire'],
  );
});

test('new branch or unavailable previous commit selects all; invalid target fails', t => {
  const f = fixture(t);
  for (const before of ['0'.repeat(40), 'f'.repeat(40)]) {
    assert.deepEqual(planDeployments('push', { before, after: f.before }, f.cwd).selected, [
      'main',
      'maintainer',
      'crossfire',
      'mcp',
    ]);
    assert.equal(
      planDeployments('push', { before, after: f.before }, f.cwd).migrationChanges,
      true,
    );
  }
  assert.throws(
    () => planDeployments('push', { before: f.before, after: '--help' }, f.cwd),
    /target commit/,
  );
  assert.deepEqual(
    planDeployments('push', { before: f.before, after: f.before }, f.cwd).selected,
    [],
  );
});

test('force pushes compare both tips even when the old tip is not an ancestor', t => {
  const f = fixture(t);
  f.write('frontend/removed.ts');
  const before = f.commit();
  f.git('checkout', '-b', 'replacement', f.before);
  f.write('play/worker/config.ts');
  const after = f.commit();
  assert.deepEqual(planDeployments('push', { before, after }, f.cwd).selected, [
    'main',
    'crossfire',
  ]);
});

test('manual selection permits a single service or all, with fixed secret names', () => {
  const plan = planDeployments('workflow_dispatch', { inputs: { service: 'maintainer' } });
  assert.deepEqual(deploymentMatrix(plan.selected), {
    include: [{ service: 'maintainer', webhook_secret: 'COOLIFY_WEBHOOK_MAINTAINER' }],
  });
  assert.equal(
    planDeployments('workflow_dispatch', { inputs: { service: 'all' } }).selected.length,
    4,
  );
  assert.throws(
    () => planDeployments('workflow_dispatch', { inputs: { service: 'postgres' } }),
    /Invalid service/,
  );
  assert.deepEqual(
    deploymentMatrix(planDeployments('workflow_dispatch', { inputs: { service: 'mcp' } }).selected),
    {
      include: [{ service: 'mcp', webhook_secret: 'COOLIFY_WEBHOOK_MCP' }],
    },
  );
  assert.throws(() => planDeployments('schedule', {}), /Unsupported/);
});

const config = {
  service: 'main',
  webhook: 'https://coolify.example.invalid/api/v1/deploy?uuid=app123&force=true',
  token: 'test-token-never-send',
};
const queued = { deployments: [{ resource_uuid: 'app123', deployment_uuid: 'deployment123' }] };

test('webhook requests authenticate, keep the build cache, and reject redirects', async () => {
  let calls = 0;
  const deployment = await triggerDeployment(config, async (url, options) => {
    calls++;
    assert.equal(url.searchParams.get('uuid'), 'app123');
    assert.equal(url.searchParams.get('force'), 'false');
    assert.equal(options.headers.Authorization, 'Bearer test-token-never-send');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(queued);
  });
  assert.equal(deployment, 'deployment123');
  assert.equal(calls, 1);
});

test('invalid secrets/targets fail before any network request', async () => {
  const request = () => {
    assert.fail('must not contact Coolify');
  };
  for (const patch of [
    { token: '' },
    { webhook: '' },
    { service: 'postgres' },
    { webhook: 'http://coolify.example.invalid/api/v1/deploy?uuid=app123' },
    { webhook: 'https://coolify.example.invalid/api/v1/deploy?tag=all' },
    { webhook: 'https://coolify.example.invalid/api/v1/deploy?uuid=app123,db123' },
    { webhook: 'https://coolify.example.invalid/api/v1/deploy?uuid=app123&uuid=db123' },
    { webhook: 'https://coolify.example.invalid/api/v1/deploy?uuid=app123&pr=1' },
  ])
    await assert.rejects(triggerDeployment({ ...config, ...patch }, request));
});

test('HTTP failures, HTML login pages and HTTP 200 resource denials fail without leaking response data', async () => {
  for (const response of [
    new Response('sensitive error', { status: 401 }),
    new Response('sensitive error', { status: 500 }),
    new Response('<html>sensitive login page</html>'),
    Response.json({ deployments: [{ resource_uuid: 'app123', message: 'sensitive denied' }] }),
    Response.json({
      deployments: [{ resource_uuid: 'other-resource', deployment_uuid: 'wrong123' }],
    }),
  ]) {
    await assert.rejects(
      triggerDeployment(config, async () => response),
      error => {
        assert.doesNotMatch(error.message, /sensitive|test-token|coolify\.example/);
        return true;
      },
    );
  }
});

test('ambiguous timeouts are never automatically retried', async () => {
  let calls = 0;
  await assert.rejects(
    triggerDeployment(config, async () => {
      calls++;
      throw new Error('network failure with sensitive URL');
    }),
    /Check its deployment queue before retrying/,
  );
  assert.equal(calls, 1);
});

test('MCP grants hold only MCP on push and allow a manual deployment after verification', t => {
  const f = fixture(t);
  f.write('mcp/deploy/grants.sql');
  const after = f.commit();
  const push = planDeployments('push', { before: f.before, after }, f.cwd);
  assert.equal(push.mcpGrantsChanged, true);
  assert.equal(push.migrationChanges, false);
  assert.deepEqual(push.selected, ['mcp']);
  assert.deepEqual(deploymentJobs(push, 'push'), {
    matrix: deploymentMatrix([]),
    hasChanges: false,
    crossfireApprovalRequired: false,
  });
  const summary = deploymentSummary(push, { eventName: 'push', autoDeployEnabled: true });
  assert.match(summary, /MCP deployment is held/);
  assert.match(summary, /main app is ready.*mcp\/deploy\/grants\.sql/);
  assert.match(summary, /manually run this workflow for service mcp/);
  assert.doesNotMatch(summary, /Migration complete|migration approval/);

  const preview = planDeployments(
    'pull_request',
    { pull_request: { base: { sha: f.before }, head: { sha: after } } },
    f.cwd,
  );
  assert.match(
    deploymentSummary(preview, { eventName: 'pull_request', autoDeployEnabled: true }),
    /MCP deployment would be held.*grants\.sql/,
  );
  const manual = planDeployments('workflow_dispatch', { inputs: { service: 'mcp' } });
  assert.deepEqual(deploymentJobs(manual, 'workflow_dispatch').matrix, deploymentMatrix(['mcp']));

  f.write('shared/mcp/config.ts');
  const combined = planDeployments('push', { before: f.before, after: f.commit() }, f.cwd);
  assert.deepEqual(deploymentJobs(combined, 'push'), {
    matrix: deploymentMatrix(['main', 'crossfire']),
    hasChanges: true,
    crossfireApprovalRequired: false,
  });
  f.write('drizzle/0100_migration.sql');
  const migration = planDeployments('push', { before: f.before, after: f.commit() }, f.cwd);
  assert.deepEqual(deploymentJobs(migration, 'push'), {
    matrix: deploymentMatrix(['main']),
    hasChanges: true,
    crossfireApprovalRequired: true,
  });
  assert.match(
    deploymentSummary(migration, { eventName: 'push', autoDeployEnabled: true }),
    /MCP deployment is held.*Migration complete.*grants\.sql/,
  );
});

test('MCP migration pushes are held without requiring Crossfire approval and manual requests proceed', () => {
  const plan = { selected: ['mcp'], migrationChanges: true, reason: 'MCP migration fixture' };
  assert.deepEqual(deploymentJobs(plan, 'push'), {
    matrix: deploymentMatrix([]),
    hasChanges: false,
    crossfireApprovalRequired: false,
  });
  for (const eventName of ['pull_request', 'workflow_dispatch']) {
    assert.deepEqual(deploymentJobs(plan, eventName), {
      matrix: deploymentMatrix(['mcp']),
      hasChanges: true,
      crossfireApprovalRequired: false,
    });
  }
  assert.deepEqual(
    deploymentJobs({ ...plan, migrationChanges: false }, 'push').matrix,
    deploymentMatrix(['mcp']),
  );
  const summary = deploymentSummary(plan, { eventName: 'push', autoDeployEnabled: true });
  assert.match(summary, /MCP deployment is held/);
  assert.match(summary, /manually run this workflow for service mcp/);
  assert.doesNotMatch(summary, /Crossfire is waiting|jobs fail|failed/);
});

test('MCP summaries distinguish previews and disabled deployment from an active migration hold', () => {
  const plan = { selected: ['mcp'], migrationChanges: true, reason: 'MCP summary fixture' };
  for (const options of [
    { eventName: 'pull_request', autoDeployEnabled: true },
    { eventName: 'push', autoDeployEnabled: false },
    { eventName: 'workflow_dispatch', autoDeployEnabled: true },
  ]) {
    const summary = deploymentSummary(plan, options);
    assert.match(summary, /MCP deployment would be held/);
    assert.doesNotMatch(summary, /MCP deployment is held/);
  }
});
