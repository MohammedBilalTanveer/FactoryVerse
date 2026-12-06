import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './app/App';

// Wake a sleeping free-tier backend while the app code is still downloading.
{
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const api = (env?.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
  void fetch(`${api}/api/health`, { cache: 'no-store' }).catch(() => undefined);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
