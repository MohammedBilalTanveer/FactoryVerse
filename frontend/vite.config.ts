import { defineConfig, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath, URL } from 'node:url';

const apiTarget = process.env.API_TARGET ?? 'http://127.0.0.1:8130';
const devPort = Number(process.env.DEV_PORT ?? 5180);

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
