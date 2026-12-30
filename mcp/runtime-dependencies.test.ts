import { z } from 'zod';
import { test, expect } from 'bun:test';
import { relative, resolve } from 'node:path';
import { servicesForPath } from '../scripts/deploy/services.mjs';

const triggers = z.object({ paths: z.array(z.string()) });
const workflow = z
  .object({ on: z.object({ push: triggers, pull_request: triggers }) })
  .parse(
    Bun.YAML.parse(await Bun.file(new URL('../.github/workflows/mcp.yml', import.meta.url)).text()),
  );
const checks = Object.values(workflow.on).map(({ paths }) =>
  paths.map(pattern => new Bun.Glob(pattern)),
);

// The same definition can execute in two different images. Check transitive
// runtime imports (excluding erased type imports) against deployment selection.
// CI separately builds Dockerfile.mcp with its selective COPY list.
for (const [service, entry] of [
  ['mcp', 'mcp/index.ts'],
  ['main', 'server/routes/mcp/operations.ts'],
  // new Worker(new URL(...)) starts a separate runtime import graph.
  ['main', 'play/history/replay-worker.ts'],
] as const) {
  test(`runtime imports of ${entry} trigger the ${service} build`, async () => {
    const root = resolve(import.meta.dir, '..');
    // CI Bun exposes the metadata at runtime. The pinned Bun type package
    // predates the option, so validate the fields we consume.
    const config = {
      entrypoints: [resolve(root, entry)],
      target: 'bun',
      packages: 'external',
      metafile: true,
    } satisfies Bun.BuildConfig & { metafile: true };
    const build = await Bun.build(config);
    const {
      metafile: { inputs },
    } = z
      .object({
        metafile: z.object({
          inputs: z.record(
            z.string(),
            z.object({ imports: z.array(z.object({ path: z.string(), kind: z.string() })) }),
          ),
        }),
      })
      .parse(build);
    const files = Object.keys(inputs).map(input => relative(root, input).replaceAll('\\', '/'));
    if (entry === 'play/history/replay-worker.ts') {
      expect(files).toContain('play/history/participant-review.ts');
    } else {
      expect(files).toContain('mcp/owner/client.ts');
      expect(files).toContain('server/db/searchText.ts');
    }
    expect(files.filter(path => !servicesForPath(path).includes(service))).toEqual([]);
    for (const patterns of checks)
      expect(files.filter(path => !patterns.some(pattern => pattern.match(path)))).toEqual([]);
    if (service === 'mcp') {
      // The listed shared helpers lazily load the website connection only
      // when no database is injected. The MCP service supplies its own pool.
      const mainPoolImports = Object.entries(inputs).flatMap(([file, metadata]) =>
        metadata.imports
          .filter(i => relative(root, i.path).replaceAll('\\', '/') === 'server/db/index.ts')
          .map(i => [relative(root, file).replaceAll('\\', '/'), i.kind]),
      );
      for (const [file, kind] of mainPoolImports) {
        expect(kind).toBe('dynamic-import');
        expect([
          'server/lib/cards/cardListProvider.ts',
          'server/lib/creators/articleTemplateData.ts',
          'server/lib/creators/references.ts',
        ]).toContain(file);
      }
      expect(files).not.toContain('server/auth/auth.ts');
      expect(files.filter(path => path.startsWith('play/'))).toEqual([]);
    }
  }, 30000);
}
