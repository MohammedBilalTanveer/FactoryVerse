import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { IconSpinner } from '@/components/ui/icons';

type Phase = 'ok' | 'waking' | 'ready';

const SLOW_MS = 3000; // a healthy backend answers well inside this
const POLL_WAKING_MS = 3000;
const POLL_OK_MS = 20000;
const EXPECTED_S = 60; // typical free-tier cold start

function apiBase(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.VITE_API_BASE_URL ?? '').trim().replace(/\/+$/, '');
}

/** One health probe. Resolves true only for a real 200 from the API (a sleeping host returns a gateway page or hangs). */
async function probe(): Promise<boolean> {
  const ctl = new AbortController();
  const timer = window.setTimeout(() => ctl.abort(), SLOW_MS);
  try {
    const res = await fetch(`${apiBase()}/api/health`, { cache: 'no-store', signal: ctl.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Tells the user when the backend is asleep (free hosting spins down after inactivity) instead of leaving
 * a blank or failing screen. Polls /api/health, shows elapsed time while it wakes, then refetches data.
 */
export function BackendWakeCard() {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<Phase>('ok');
  const [elapsed, setElapsed] = useState(0);
  const sleepingSince = useRef<number | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    const tick = async () => {
      // One slow answer is not a sleeping server: starting the 3D view can stall the page for seconds. Check twice.
      const ok = (await probe()) || (!stopped && (await probe()));
      if (stopped) return;
      if (ok) {
        if (sleepingSince.current !== null) {
          sleepingSince.current = null;
          setPhase('ready');
          void qc.invalidateQueries();
          window.setTimeout(() => !stopped && setPhase('ok'), 2500);
        }
        timer = window.setTimeout(tick, POLL_OK_MS);
      } else {
        if (sleepingSince.current === null) sleepingSince.current = Date.now();
        setPhase('waking');
        timer = window.setTimeout(tick, POLL_WAKING_MS);
      }
    };
    void tick();
    const onVisible = () => document.visibilityState === 'visible' && (window.clearTimeout(timer), void tick());
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [qc]);

  useEffect(() => {
    if (phase !== 'waking') return;
    const id = window.setInterval(() => {
      if (sleepingSince.current !== null) setElapsed(Math.round((Date.now() - sleepingSince.current) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [phase]);

  if (phase === 'ok') return null;

  if (phase === 'ready') {
    return (
      <div className="pointer-events-none fixed inset-x-0 top-3 z-[90] flex justify-center px-3">
        <div data-map-overlay role="status" className="rounded-xl border border-status-ok/50 bg-graphite-900/95 px-4 py-2.5 text-[13px] text-graphite-100 shadow-xl">
          Backend is awake. Loading your data…
        </div>
      </div>
    );
  }

  const pct = Math.min(95, Math.round((elapsed / EXPECTED_S) * 100));
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[90] flex justify-center px-3">
      <div
        role="status"
        aria-live="polite"
        data-map-overlay
        className="pointer-events-auto w-full max-w-md rounded-2xl border border-status-warn/50 bg-graphite-900/95 p-4 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <IconSpinner size={20} className="mt-0.5 shrink-0 text-status-warn" />
          <div className="min-w-0">
            <p className="text-[14px] font-semibold text-graphite-100">The backend server is waking up</p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-graphite-300">
              It runs on a free hosting plan that goes to sleep when unused. Starting it again usually takes 30 to 60 seconds.
              Please wait, this page will load by itself.
            </p>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-graphite-700" aria-hidden="true">
              <div className="h-full rounded-full bg-status-warn transition-[width] duration-1000" style={{ width: `${pct}%` }} />
            </div>
            <p className="mt-1.5 text-[11.5px] text-graphite-400">Waiting {elapsed}s</p>
          </div>
        </div>
      </div>
    </div>
  );
}
