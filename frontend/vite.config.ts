import path from 'path';
import { officialCardListAsset } from '../server/lib/cards/officialCardList.ts';
import { isMcpGuidePath, renderMcpGuidePage } from '../server/lib/utils/mcpGuidePage.ts';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import svgr from 'vite-plugin-svgr';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    define: {
      __OFFICIAL_CARD_LIST_ASSET__: JSON.stringify(officialCardListAsset),
    },
    plugins: [
      svgr(),
      tanstackRouter(),
      react(),
      tailwindcss(),
      {
        name: 'swubase-mcp-guide',
        apply: 'serve',
        transformIndexHtml(html, context) {
          // Vite serves the development app shell in place of server/app.ts.
          const path = context.originalUrl?.split('?')[0] ?? context.path;
          if (isMcpGuidePath(path)) return renderMcpGuidePage(html);
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
        '@server': path.resolve(__dirname, './../server'),
      },
    },
    server: {
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'",
      },
      proxy: {
        '/.well-known/oauth-authorization-server/api/auth': {
          target: env.VITE_BACKEND_URL || 'http://127.0.0.1:3010',
          changeOrigin: true,
        },
        ...(env.CROSSFIRE_PROXY_URL
          ? {
              '/api/ws/crossfire': {
                target: env.CROSSFIRE_PROXY_URL,
                changeOrigin: true,
                ws: true,
              },
            }
          : {}),
        '/api': {
          target: env.VITE_BACKEND_URL || 'http://127.0.0.1:3010',
          changeOrigin: true,
          ws: true,
        },
      },
    },
    preview: {
      headers: {
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "frame-ancestors 'none'",
      },
    },
  };
});
