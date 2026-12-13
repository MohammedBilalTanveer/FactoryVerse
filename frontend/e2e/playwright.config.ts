import { defineConfig } from '@playwright/test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * BROWSER-E2E + ACCESSIBILITY config.
 *
 * Builds the app and serves that build (so the tests see what ships, and a running dev server does not get in the
 * way), with a backend in OFFLINE mode (no Gemini, no simulator). Both use dedicated ports:
 *   E2E_BACKEND_PORT (default 8136), E2E_VITE_PORT (default 5186), E2E_PYTHON (default `python`).
 * Set DATABASE_URL to a separate database: the tests reset the demo data (scripts/run-all-tests.ps1 -E2E does this).
 * It must already be migrated and seeded (`alembic upgrade head`; `python -m app.seed --reset`).
 * Run:  npx playwright test -c e2e/playwright.config.ts
 */
const here = dirname(fileURLToPath(import.meta.url));
const backendPort = Number(process.env.E2E_BACKEND_PORT ?? 8136);
const vitePort = Number(process.env.E2E_VITE_PORT ?? 5186);
const python = process.env.E2E_PYTHON ?? 'python';
const api = `http://127.0.0.1:${backendPort}`;

export default defineConfig({
  testDir: here,
  testMatch: /.*\.e2e\.ts$/,
  outputDir: resolve(here, '../test-results'),
  reporter: [['list'], ['html', { outputFolder: resolve(here, '../playwright-report'), open: 'never' }], ['json', { outputFile: resolve(here, '../test-results/results.json') }]],
  timeout: 120_000,
  expect: { timeout: 20_000 },
  workers: 1, // one shared database: tests reset the demo scenario themselves
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${vitePort}`,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  },
  metadata: { backend: api, label: 'BROWSER-E2E + ACCESSIBILITY' },
  webServer: [
    {
      command: `${python} -m uvicorn app.main:app --host 127.0.0.1 --port ${backendPort}`,
      cwd: resolve(here, '../../backend'),
      url: `${api}/api/ready`,
      reuseExistingServer: true,
      timeout: 90_000,
      env: {
        // Blank the Live model and force api_key auth too, so a developer's .env (Vertex / Gemini Live) cannot
        // make the "offline" backend try to reach Gemini: local runs then match CI.
        AGENT_BACKEND_MODE: 'offline', GEMINI_API_KEY: '', GOOGLE_GENAI_USE_VERTEXAI: 'false', GEMINI_EMBEDDING_MODEL: '',
        GEMINI_LIVE_MODEL: '', GEMINI_AUTH_MODE: 'api_key',
        TELEMETRY_SIMULATOR_ENABLED: 'false', APP_ENV: 'development', FACTORYVERSE_API_BASE_URL: api, CORS_ORIGINS: `http://localhost:${vitePort}`,
        ...(process.env.DATABASE_URL ? { DATABASE_URL: process.env.DATABASE_URL } : {}),
      } as Record<string, string>,
    },
    {
      command: `npx vite build && npx vite preview --port ${vitePort} --strictPort`,
      cwd: resolve(here, '..'),
      url: `http://localhost:${vitePort}/`,
      reuseExistingServer: true,
      timeout: 180_000,
      env: { API_TARGET: api, DEV_PORT: String(vitePort) } as Record<string, string>,
    },
  ],
});
