import { minimumFirefoxVersion } from '../../../../../extension/version';

// Detect mobile first. iOS browsers can identify as desktop Safari on iPadOS,
// and Firefox for Android includes the same Firefox token as desktop Firefox.
function companionBrowser({
  userAgent,
  maxTouchPoints,
}: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>) {
  if (
    /Android|iPhone|iPad|iPod|Mobile|Tablet|FxiOS|CriOS|EdgiOS/i.test(userAgent) ||
    (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  )
    return 'mobile';

  const firefox = /Firefox\/(\d+)/.exec(userAgent);
  if (firefox) return Number(firefox[1]) >= minimumFirefoxVersion ? 'firefox' : 'olderFirefox';
  if (/(?:Chrome|Chromium)\//.test(userAgent) && !/Electron\//.test(userAgent)) return 'chromium';
  return 'unsupported';
}

// A real Mozilla listing is configured only after the first signed release.
export function companionInstall(
  device: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>,
  listing?: string,
) {
  const browser = companionBrowser(device);
  const isFirefox = browser === 'firefox' || browser === 'olderFirefox';
  const firefoxListing =
    listing &&
    /^https:\/\/addons\.mozilla\.org\/(?:[\w-]+\/)?firefox\/addon\/[\w.-]+\/?$/.test(listing)
      ? listing
      : undefined;
  let primary: 'chrome' | 'firefox' | undefined;
  let message: string | undefined;
  if (browser === 'chromium') primary = 'chrome';
  else if (browser === 'mobile') message = 'Companion is available on desktop browsers only.';
  else if (browser === 'unsupported')
    message = firefoxListing
      ? 'This browser doesn’t support Companion. Open this page in Chrome or Firefox on your computer.'
      : 'This browser doesn’t support Companion. Open this page in Chrome on your computer.';
  else if (!firefoxListing)
    message = 'Companion for Firefox is awaiting review on Mozilla Add-ons.';
  else if (browser === 'olderFirefox')
    message = `Update to Firefox ${minimumFirefoxVersion} or later to install Companion.`;
  else primary = 'firefox';
  return { isFirefox, firefoxListing, primary, message };
}

export const install = companionInstall(navigator, import.meta.env.VITE_COMPANION_FIREFOX_LISTING);
