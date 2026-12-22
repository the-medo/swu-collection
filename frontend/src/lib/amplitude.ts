import { isCanvasUrl } from '../../../shared/canvas/privacy.ts';
import { isSensitiveAuthUrl } from '../../../shared/auth.ts';
import { isSensitiveMcpUrl } from './mcpPrivacy.ts';

const apiKey = '765bba355a5778baad5eb2ba8c58fa6a';
const productionOrigins = ['https://swubase.com', 'https://www.swubase.com'];

type AnalyticsWindow = {
  location: Pick<Location, 'origin' | 'href'>;
  document: Document;
  amplitude?: {
    add(plugin: {
      name: string;
      type: 'enrichment';
      execute(event: unknown): Promise<unknown>;
    }): void;
    init(key: string, options: { fetchRemoteConfig: boolean; autocapture: boolean }): void;
  };
};

export function initAmplitude(
  browser: AnalyticsWindow,
  build: { prod: boolean; mode: string; environment?: string },
) {
  const { location, document } = browser;
  const isPrivatePage = () =>
    isCanvasUrl(location.href) ||
    isSensitiveAuthUrl(location.href) ||
    isSensitiveMcpUrl(location.href);

  if (
    !build.prod ||
    build.mode !== 'production' ||
    (build.environment !== undefined && build.environment !== 'production') ||
    !productionOrigins.includes(location.origin) ||
    isPrivatePage()
  )
    return;

  const script = document.createElement('script');
  script.src = `https://cdn.amplitude.com/script/${apiKey}.js`;
  script.async = true;
  script.onload = () => {
    // Navigation can reach a private URL while the SDK is downloading.
    const { amplitude } = browser;
    if (!amplitude || isPrivatePage()) return;

    amplitude.add({
      name: 'exclude-private-auth',
      type: 'enrichment',
      async execute(event) {
        if (
          isPrivatePage() ||
          document.querySelector('[data-auth-private]') ||
          isSensitiveAuthUrl(JSON.stringify(event))
        )
          return undefined;
        return event;
      },
    });
    amplitude.init(apiKey, { fetchRemoteConfig: true, autocapture: true });
  };
  document.head.appendChild(script);
}
