// These boundaries describe runtime dependencies, not every file copied into an
// image. Keep this map in sync with Dockerfiles and cross-service imports.
export const services = ['main', 'maintainer', 'crossfire', 'mcp'];
const appAndWorker = ['main', 'crossfire'];
const sharedRuntimes = ['main', 'crossfire', 'mcp'];

export function servicesForPath(path) {
  // These Markdown files are downloadable application assets.
  if (/^frontend\/public\/mcp\/[^/]+\.md$/.test(path)) return ['main'];
  if (
    /\.md$/i.test(path) ||
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(path) ||
    /^(docs|\.ai|\.agents|\.codex|\.idea|\.junie)\//.test(path) ||
    /^play\/(testing|integration|browser)\//.test(path) ||
    path.startsWith('scripts/worktree-dev/') ||
    [
      '.env.example',
      '.gitignore',
      '.prettierignore',
      '.prettierrc',
      '.worktreeinclude',
      'http-client.http',
      'setup-local-db.sh',
      'setup-local-db.ps1',
    ].includes(path)
  )
    return [];

  if (path.startsWith('scripts/remote-dev/')) return ['maintainer'];
  if (path === '.github/workflows/deploy.yml' || path.startsWith('scripts/deploy/')) {
    return services;
  }
  if (path.startsWith('.github/')) return [];
  if (path.startsWith('extension/')) {
    // The main image builds the Companion ZIP with package.py --download-only.
    // Browser fixtures and the offline Web Store kit stay out of that ZIP.
    if (
      path.startsWith('extension/testing/') ||
      path.startsWith('extension/store/artwork/') ||
      path.startsWith('extension/store/screenshots/') ||
      path === 'extension/store/guide.html'
    )
      return [];
    return ['main'];
  }
  // Signed operations run on the main app with the same tool contracts.
  if (
    /^mcp\/(owner|tournaments)\//.test(path) ||
    /^mcp\/(articles\/(catalog|receipts)|tools\/(definition|results)|cards|collections|data|deck-analysis|deck-writing|decks|inventory|workspace)\.ts$/.test(
      path,
    )
  )
    return ['main', 'mcp'];
  if (path.startsWith('mcp/') || ['Dockerfile.mcp', 'Dockerfile.mcp.dockerignore'].includes(path)) {
    return ['mcp'];
  }
  if (path === 'frontend/src/components/app/canvas/renderMcp.tsx') return ['mcp'];
  if (
    [
      'frontend/src/components/app/canvas/CanvasScene.tsx',
      'frontend/src/components/app/global/cardImageLib.ts',
      'frontend/src/lib/deckImageStyle.ts',
    ].includes(path)
  )
    return ['main', 'mcp'];
  if (path.startsWith('frontend/') || path === 'Dockerfile') return ['main'];
  // The API may only type-import play/worker modules. If a runtime import is
  // introduced, expand this rule to include main in the same change.
  if (
    path.startsWith('play/worker/') ||
    path.startsWith('play/deploy/') ||
    ['Dockerfile.crossfire', 'Dockerfile.crossfire.dockerignore'].includes(path)
  ) {
    return ['crossfire'];
  }

  if (
    [
      'server/lib/decks/transformCardPoolDeckCards.ts',
      'server/lib/decks/deckFolderAccess.ts',
      'server/lib/decks/versionCards.ts',
      'server/lib/decks/versionState.ts',
      'server/lib/decks/groupRows.ts',
      'server/lib/search/matching.ts',
      'server/lib/decks/metadata.ts',
      'server/lib/decks/deckExport.ts',
      'server/lib/canvases/backgrounds.ts',
      'server/lib/canvases/shareStorage.ts',
      'server/lib/canvases/recoverPrintings.ts',
    ].includes(path)
  )
    return ['main', 'mcp'];
  if (/^server\/lib\/(creators|cards|melee|moderation|user-files)\//.test(path))
    return ['main', 'mcp'];
  if (path.startsWith('server/')) {
    // Worker imports Crossfire adapters, Discord delivery and Drizzle schemas.
    // Auth and catalog changes are conservative shared-dependency triggers too.
    if (/^server\/(db|auth)\//.test(path)) return sharedRuntimes;
    return /^server\/lib\/(crossfire|discord)\//.test(path) ? appAndWorker : ['main'];
  }
  // The API creates initial game states through play/host/durable-game.ts, which
  // imports the engine. Engine/cards/host changes cannot safely be worker-only.
  if (path.startsWith('play/')) return appAndWorker;
  if (
    /^(shared|types|lib|drizzle)\//.test(path) ||
    [
      'package.json',
      'bun.lock',
      'bun.lockb',
      'bunfig.toml',
      'tsconfig.json',
      'migrate.ts',
      'drizzle.config.ts',
      '.dockerignore',
    ].includes(path)
  ) {
    return sharedRuntimes;
  }
  // New, unclassified build inputs deploy everything rather than silently going
  // stale. Add a narrower rule when introducing a new directory or root config.
  return services;
}

export function selectServices(paths) {
  const selected = new Set(paths.flatMap(servicesForPath));
  return services.filter(service => selected.has(service));
}

export function deploymentMatrix(selected) {
  return {
    include: selected.map(service => ({
      service,
      webhook_secret: `COOLIFY_WEBHOOK_${service.toUpperCase()}`,
    })),
  };
}
