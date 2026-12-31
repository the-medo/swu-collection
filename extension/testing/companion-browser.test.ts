import { describe, expect, test } from 'bun:test';
import { companionInstall } from '../../frontend/src/components/app/companion/companionBrowser';

const listing = 'https://addons.mozilla.org/en-US/firefox/addon/swubase-companion/';
const desktop = (userAgent: string) => ({ userAgent, maxTouchPoints: 0 });

describe('Companion store choices', () => {
  test('Chromium browsers use Chrome Web Store even on a touchscreen computer', () => {
    for (const userAgent of ['Chrome/152.0', 'Chromium/152.0', 'Chrome/152.0 Edg/152.0']) {
      const offer = companionInstall({ userAgent, maxTouchPoints: 10 }, listing);
      expect(offer.primary).toBe('chrome');
      expect(offer.firefoxListing).toBe(listing);
      expect(offer.message).toBeUndefined();
    }
  });

  test('Firefox waits for a Mozilla listing and checks the package minimum version', () => {
    const firefox = desktop(
      'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0',
    );
    for (const url of [
      undefined,
      '',
      'https://addons.mozilla.org.example/firefox/addon/swubase-companion/',
    ]) {
      const pending = companionInstall(firefox, url);
      expect(pending.primary).toBeUndefined();
      expect(pending.firefoxListing).toBeUndefined();
      expect(pending.message).toContain('awaiting review');
    }
    expect(companionInstall(firefox, listing).primary).toBe('firefox');
    expect(companionInstall(firefox, listing.replace('en-US/', '')).primary).toBe('firefox');
    const old = companionInstall(desktop('Firefox/152.0'), listing);
    expect(old.primary).toBeUndefined();
    expect(old.message).toContain('Update to Firefox 153');
  });

  test('phones and tablets never get a local install action', () => {
    for (const userAgent of [
      'Android 14; Mobile; Firefox/154.0',
      'Android 14; Chrome/152.0 Safari/537.36',
      'iPhone; FxiOS/154.0 Mobile/15E148',
      'iPad; CriOS/151.0 Mobile/15E148',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) Version/18.0 Safari/605.1.15',
    ]) {
      const offer = companionInstall({ userAgent, maxTouchPoints: 5 }, listing);
      expect(offer.primary).toBeUndefined();
      expect(offer.isSafari).toBe(false);
      expect(offer.message).toContain('desktop browsers only');
      expect(offer.firefoxListing).toBe(listing);
    }
  });

  test('only desktop Safari gets the Safari mark', () => {
    const safari = desktop(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit/605.1.15 Version/26.4 Safari/605.1.15',
    );
    expect(companionInstall(safari).isSafari).toBe(true);
    expect(companionInstall(safari).message).toContain('Safari doesn’t support Companion');
    expect(companionInstall(desktop('Macintosh Chrome/151.0 Safari/537.36')).isSafari).toBe(false);
    expect(companionInstall(desktop('Unknown')).isSafari).toBe(false);
  });

  test('Safari and unknown desktop browsers get compatibility guidance', () => {
    for (const ua of [
      'Macintosh Version/18.0 Safari/605.1.15',
      'Chrome/151.0 Electron/42',
      'Unknown',
    ]) {
      expect(companionInstall(desktop(ua)).message).toContain('Chrome on your computer');
      const offer = companionInstall(desktop(ua), listing);
      expect(offer.primary).toBeUndefined();
      expect(offer.message).toContain('Chrome or Firefox');
    }
  });
});
