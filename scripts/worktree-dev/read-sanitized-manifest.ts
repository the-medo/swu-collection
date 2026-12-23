import { getDevelopmentDump } from '../../server/lib/developmentDump.ts';

try {
  const { artifactUrl, sha256, sizeBytes } = await getDevelopmentDump();
  // Only validated fields on stdout. The caller treats them as data, never shell code.
  console.log([artifactUrl, sha256, sizeBytes].join('\t'));
} catch (error) {
  console.error(
    'Cannot load the public sanitized dump.',
    error instanceof Error ? error.message : '',
  );
  process.exitCode = 1;
}
