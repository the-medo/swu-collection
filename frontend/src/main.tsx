import { isCanvasUrl } from '../../shared/canvas/privacy.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import './styles/typography.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { routeTree } from './routeTree.gen';
import { ThemeProvider } from './components/theme-provider';
import { queryClient } from '@/queryClient.ts';
import { DatabaseProvider } from '@/providers/DatabaseProvider.tsx';
import { HelmetProvider } from 'react-helmet-async';
import { TooltipProvider } from '@/components/ui/tooltip.tsx';
import * as Sentry from '@sentry/react';
import { manageInitialMetadata } from '@/lib/initialMetadata.ts';
import { initAmplitude } from '@/lib/amplitude.ts';
import { isSensitiveMcpUrl } from '@/lib/mcpPrivacy.ts';
import { isSensitiveAuthUrl } from '../../shared/auth.ts';

const router = createRouter({ routeTree });
const clearInitialMetadata = manageInitialMetadata(document);
// onBeforeNavigate can be skipped after a redirect that normalizes the initial search.
const unsubscribe = router.subscribe(
  'onBeforeLoad',
  ({ fromLocation, toLocation, pathChanged }) => {
    if (!fromLocation || (!pathChanged && fromLocation.searchStr === toLocation.searchStr)) return;
    clearInitialMetadata(pathChanged);
    if (pathChanged) unsubscribe();
  },
);

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

initAmplitude(window, {
  prod: import.meta.env.PROD,
  mode: import.meta.env.MODE,
  environment: import.meta.env.VITE_ENVIRONMENT,
});

Sentry.init({
  enabled: import.meta.env.VITE_ENVIRONMENT !== 'local',
  dsn: import.meta.env.VITE_SENTRY_FRONTEND_DSN,
  environment: import.meta.env.VITE_ENVIRONMENT,
  enableLogs: true,
  beforeSendLog(log) {
    if (
      isCanvasUrl(window.location.href) ||
      isSensitiveMcpUrl(window.location.href) ||
      isSensitiveAuthUrl(window.location.href) ||
      document.querySelector('[data-auth-private]') ||
      isSensitiveAuthUrl(JSON.stringify(log))
    )
      return null;
    return log;
  },
  beforeBreadcrumb(breadcrumb) {
    if (
      isCanvasUrl(window.location.href) ||
      [breadcrumb.data?.url, breadcrumb.data?.from, breadcrumb.data?.to].some(isCanvasUrl) ||
      isSensitiveMcpUrl(window.location.href) ||
      [breadcrumb.data?.url, breadcrumb.data?.from, breadcrumb.data?.to].some(isSensitiveMcpUrl) ||
      isSensitiveAuthUrl(window.location.href) ||
      isSensitiveAuthUrl(JSON.stringify(breadcrumb))
    )
      return null;
    return breadcrumb;
  },
  beforeSend(event) {
    if (
      isCanvasUrl(window.location.href) ||
      isCanvasUrl(event.request?.url) ||
      isSensitiveMcpUrl(window.location.href) ||
      isSensitiveMcpUrl(event.request?.url) ||
      isSensitiveAuthUrl(window.location.href) ||
      isSensitiveAuthUrl(event.request?.url)
    )
      return null;
    return event;
  },
  beforeSendTransaction(event) {
    if (
      isCanvasUrl(window.location.href) ||
      isCanvasUrl(event.request?.url) ||
      isSensitiveMcpUrl(window.location.href) ||
      isSensitiveMcpUrl(event.request?.url) ||
      isSensitiveAuthUrl(window.location.href) ||
      isSensitiveAuthUrl(event.request?.url)
    )
      return null;
    return event;
  },
  integrations: [Sentry.consoleLoggingIntegration({ levels: ['warn', 'error'] })],
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
        <DatabaseProvider>
          <HelmetProvider>
            <TooltipProvider>
              <RouterProvider router={router} />
            </TooltipProvider>
          </HelmetProvider>
        </DatabaseProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
