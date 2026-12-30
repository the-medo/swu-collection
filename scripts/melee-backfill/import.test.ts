import { test, expect } from 'bun:test';
import { options } from './import.ts';

const digest = 'a'.repeat(64),
  url = 'postgresql://test@localhost:5432/example';
const args = ['--target', 'localhost:5432/example', '--export', 'export-xyz', '--sha256', digest];
test('offline import defaults to preview and accepts only one explicit confirmed action', () => {
  expect(options(args, url).command.action).toBe('preview');
  for (const action of ['canary', 'apply', 'rollback'] as const) {
    const command = [...args, '--' + action];
    expect(() => options(command, url)).toThrow();
    expect(options([...command, '--confirm', digest], url).command.action).toBe(action);
  }
  for (const extra of [
    ['--confirm', digest],
    ['--apply', '--rollback', '--confirm', digest],
    ['--canary', '--confirm', 'x'],
    ['--target', 'elsewhere'],
    ['--apply', '--apply', '--confirm', digest],
    ['--include-grouped'],
    ['--force'],
    ['--confirm', digest, '--apply', '--confirm', digest],
  ])
    expect(() => options([...args, ...extra], url)).toThrow();
});
test('target must match the configured host, port and database', () => {
  const saved = process.env.PGPORT;
  try {
    process.env.PGPORT = '5433';
    expect(options(args, url.replace(':5432', ''))).toMatchObject({
      host: 'localhost',
      port: 5432,
      database: 'example',
    });
  } finally {
    if (saved === undefined) delete process.env.PGPORT;
    else process.env.PGPORT = saved;
  }
  expect(() =>
    options(
      ['--target', 'host1,host2:5432/example', ...args.slice(2)],
      url.replace('localhost', 'host1,host2'),
    ),
  ).toThrow();
  for (const bad of [
    undefined,
    url.replace('localhost', 'other'),
    url.replace('5432', '3000'),
    url + '2',
    url + '?host=other',
    url + '?options=other',
    url.replace('postgresql', 'https'),
  ]) {
    expect(() => options(args, bad)).toThrow();
  }
});
