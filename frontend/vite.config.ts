import { defineConfig, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const apiTarget = process.env.API_TARGET ?? 'http://127.0.0.1:8130';
const devPort = Number(process.env.DEV_PORT ?? 5180);

// The dev server always talks to its own /api and /ws proxy (point it elsewhere with API_TARGET). An absolute
// VITE_API_BASE_URL is for production builds only: inherited from a shell or an editor that loads the root .env,
// it would send a local page to the deployed backend, which rejects localhost (CORS).
const isBuild = process.argv.includes('build');
if (!isBuild) {
  delete process.env.VITE_API_BASE_URL;
  delete process.env.VITE_WS_BASE_URL;
}

// Let the browser start the health request while it downloads the entry module.
// Dev goes through the local proxy. A split-origin production build uses the same API as the app.
function preloadBackendHealth(): Plugin {
  let healthUrl = '/api/health';
  return {
    name: 'factoryverse-preload-health',
    configResolved(config) {
      const base = config.command === 'build' ? (config.env.VITE_API_BASE_URL ?? '').trim() : '';
      healthUrl = base.replace(/\/+$/, '') + '/api/health';
    },
    transformIndexHtml(_html, ctx) {
      if (ctx.path !== '/index.html') return;
      return [{ tag: 'link', injectTo: 'head-prepend', attrs: { rel: 'preload', as: 'fetch', href: healthUrl, crossorigin: 'anonymous' } }];
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadBackendHealth()],
  // Generated Playwright reports also contain HTML entry points and bundled JavaScript.
  optimizeDeps: { entries: ['index.html', 'scene-dev.html'] },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Read-only access to the shared seed files (3D standalone dev harness only).
      '@seed': fileURLToPath(new URL('../data/seed', import.meta.url)),
    },
  },
  server: {
    port: devPort,
    strictPort: true,
    watch: { ignored: ['**/playwright-report/**', '**/test-results/**'] },
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
      '/ws': {
        target: apiTarget.replace(/^http/, 'ws'),
        ws: true,
        changeOrigin: true,
        // A browser tab closing or reloading mid-stream aborts the proxied socket (ECONNABORTED/ECONNRESET/EPIPE).
        // That is normal for a dev proxy: swallow it instead of printing "ws proxy error" noise.
        configure: ((proxy) => {
          const benign = (e: NodeJS.ErrnoException) => ['ECONNABORTED', 'ECONNRESET', 'EPIPE'].includes(e.code ?? '');
          // Vite's default handlers log every aborted socket; replace them (this proxy instance serves /ws only).
          proxy.removeAllListeners('error');
          proxy.removeAllListeners('proxyReqWs');
          proxy.on('error', (err, _req, res) => {
            if (!benign(err as NodeJS.ErrnoException)) console.error('[vite] ws proxy error:', err.message);
            (res as { end?: () => void } | undefined)?.end?.();
          });
          proxy.on('proxyReqWs', (_proxyReq, _req, socket) => {
            socket.on('error', (err: NodeJS.ErrnoException) => {
              if (!benign(err)) console.error('[vite] ws proxy socket error:', err.message);
              socket.destroy();
            });
          });
        }) satisfies NonNullable<ProxyOptions['configure']>,
      },
    },
    fs: { allow: ['..'] },
  },
  build: {
    chunkSizeWarningLimit: 2500,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
} as never);
