const cacheLifetime = 6 * 60 * 60 * 1000;

function versionParts(version: unknown) {
  if (typeof version !== 'string' || version.length > 23) return;
  const parts = version.split('.');
  if (parts.length > 4 || parts.some(p => !/^(0|[1-9][0-9]{0,4})$/.test(p) || Number(p) > 65535))
    return;
  const numbers = parts.map(Number);
  if (numbers.some(Boolean)) return numbers;
}

export function newerVersion(available: unknown, installed: string): available is string {
  const next = versionParts(available),
    current = versionParts(installed);
  if (!next || !current) return false;
  for (let i = 0; i < 4; i++) {
    const diff = (next[i] ?? 0) - (current[i] ?? 0);
    if (diff) return diff > 0;
  }
  return false;
}

type Release = { version: string; bytes: number };
function isRelease(value: unknown): value is Release {
  const data = value as Partial<Release> | null;
  return (
    !!versionParts(data?.version) &&
    typeof data?.bytes === 'number' &&
    Number.isSafeInteger(data.bytes) &&
    data.bytes > 0
  );
}

// Unpacked installs need manual updates. Never compare a Store build to the beta ZIP.
export async function availableUpdate(origin: string) {
  const self = await chrome.management.getSelf();
  if (self.installType !== 'development') return;
  const installed = chrome.runtime.getManifest().version;
  const key = 'release:' + origin;
  const dismissKey = 'dismissed-release:' + origin;
  const state = await chrome.storage.local.get([key, dismissKey]);
  const cached = state[key] as { checkedAt?: number; release?: unknown } | undefined;
  const age = typeof cached?.checkedAt === 'number' ? Date.now() - cached.checkedAt : NaN;
  let release: Release;
  if (age >= 0 && age < cacheLifetime && isRelease(cached?.release)) {
    release = cached.release;
  } else {
    const response = await fetch(origin + '/api/extension', {
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return;
    const data: unknown = (await response.json())?.data;
    if (!isRelease(data)) return;
    release = data;
    await chrome.storage.local.set({ [key]: { checkedAt: Date.now(), release } });
  }
  if (!newerVersion(release.version, installed) || state[dismissKey] === release.version) return;
  return {
    version: release.version,
    dismiss: () => chrome.storage.local.set({ [dismissKey]: release.version }),
  };
}
