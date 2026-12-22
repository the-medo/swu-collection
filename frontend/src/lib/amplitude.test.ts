import { expect, mock, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { initAmplitude } from './amplitude.ts';

const production = { prod: true, mode: 'production' };

function page(url: string) {
  const { document, Event } = parseHTML('<html><head></head><body></body></html>');
  const amplitude = { add: mock(), init: mock() };
  const location = new URL(url);
  return { document, location, amplitude, Event };
}

test('Amplitude loads only on production origins in a production build', () => {
  for (const origin of [
    'http://localhost:5173',
    'http://127.0.0.1:4173',
    'https://dev.example.ts.net',
    'https://staging.swubase.com',
    'https://swubase.com.example.org',
    'http://swubase.com',
    'https://swubase.com:5173',
  ]) {
    const browser = page(origin);
    initAmplitude(browser, production);
    expect(browser.document.head.querySelector('script')).toBeNull();
  }
  for (const overrides of [
    { prod: false },
    { mode: 'staging' },
    { environment: 'local' },
    { environment: 'staging' },
    { environment: '' },
  ]) {
    const browser = page('https://swubase.com');
    initAmplitude(browser, { ...production, ...overrides });
    expect(browser.document.head.querySelector('script')).toBeNull();
  }
});

test('both production origins initialize once after the SDK loads', () => {
  for (const origin of ['https://swubase.com', 'https://www.swubase.com']) {
    for (const environment of [undefined, 'production']) {
      const browser = page(origin);
      initAmplitude(browser, { ...production, environment });
      const scripts = browser.document.head.querySelectorAll('script');
      expect(scripts).toHaveLength(1);
      expect(browser.amplitude.init).not.toHaveBeenCalled();
      scripts[0].dispatchEvent(new browser.Event('load'));
      expect(browser.amplitude.init).toHaveBeenCalledTimes(1);
      const [key, options] = browser.amplitude.init.mock.calls[0];
      expect(scripts[0].src).toBe(`https://cdn.amplitude.com/script/${key}.js`);
      expect(options).toEqual({ fetchRemoteConfig: true, autocapture: true });
    }
  }
});

test('private pages block both initial load and initialization after navigation', () => {
  for (const path of [
    '/canvas',
    '/canvas/example',
    '/auth',
    '/auth/reset-password',
    '/api/auth/verify-email',
    '/mcp/consent',
    '/settings/link/app',
  ]) {
    const browser = page('https://swubase.com' + path);
    initAmplitude(browser, production);
    expect(browser.document.head.querySelector('script')).toBeNull();

    browser.location.pathname = '/';
    initAmplitude(browser, production);
    browser.location.pathname = path;
    browser.document.head.querySelector('script')!.dispatchEvent(new browser.Event('load'));
    expect(browser.amplitude.init).not.toHaveBeenCalled();
  }
});
