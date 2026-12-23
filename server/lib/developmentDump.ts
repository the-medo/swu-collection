import { z } from 'zod';

// A public, credential-free source shared by the worktree CLI and the developers page.
const manifest = z.object({
  formatVersion: z.literal(1),
  postgresMajor: z.union([z.literal('16'), z.literal(16)]),
  artifactUrl: z.string(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  sizeBytes: z.number().int().positive(),
  generatedAt: z.iso.datetime(),
});

export async function getDevelopmentDump(
  baseUrl = process.env.REMOTE_DEV_SANITIZED_PUBLIC_BASE_URL || 'https://dev-data.swubase.com',
  key = process.env.REMOTE_DEV_SANITIZED_MANIFEST_R2_KEY ||
    'data/development/sanitized/swubase-clean-db.manifest.json',
  request: (url: URL, init: RequestInit) => Promise<Response> = fetch,
) {
  const base = new URL(baseUrl);
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  const manifestUrl = new URL(key.replace(/^\/+/, ''), base);
  if (
    base.protocol !== 'https:' ||
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    manifestUrl.origin !== base.origin ||
    manifestUrl.username ||
    manifestUrl.password ||
    manifestUrl.search ||
    manifestUrl.hash ||
    !manifestUrl.pathname.endsWith('.json')
  )
    throw new Error('Invalid public sanitized manifest URL.');

  const response = await request(manifestUrl, {
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Sanitized manifest HTTP ${response.status}.`);
  const result = manifest.safeParse(await response.json());
  if (!result.success)
    throw new Error('Invalid development dump manifest. Expected format 1 and PostgreSQL 16.');

  // A URL on the same host alone is insufficient. Only the producer's immutable
  // generation in this manifest's directory may be downloaded.
  const { artifactUrl, sha256, sizeBytes, generatedAt } = result.data;
  const directory = new URL('generations/', manifestUrl).href;
  const file = artifactUrl.slice(directory.length);
  if (
    !artifactUrl.startsWith(directory) ||
    !/^swubase-clean-db-[0-9]+-[a-f0-9]{16}\.dmp$/.test(file) ||
    !file.endsWith(`-${sha256.slice(0, 16)}.dmp`)
  ) {
    throw new Error('Expected an immutable sanitized generation on the manifest origin.');
  }
  return { manifestUrl: manifestUrl.href, artifactUrl, sha256, sizeBytes, generatedAt };
}
