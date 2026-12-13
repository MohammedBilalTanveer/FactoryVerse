import { clsx } from 'clsx';
import { useEffect, useState } from 'react';
import { useToastStore, type Toast } from '@/store/toastStore';
import { TONE_BG } from '@/utils/status';
import { IconClose } from './icons';
import { IconButton } from './primitives';

function ToastItem({ t }: { t: Toast }) {
  const dismiss = useToastStore((s) => s.dismiss);
  // The timer is paused while the pointer or keyboard focus is on the toast, so it can be read at any pace.
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    const timer = setTimeout(() => dismiss(t.id), t.ttlMs);
    return () => clearTimeout(timer);
  }, [t.id, t.ttlMs, dismiss, paused]);
  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="pointer-events-auto flex w-80 items-start gap-2.5 rounded-lg border border-graphite-600 bg-graphite-850 px-3 py-2.5 shadow-lg shadow-black/40">
      <span className={clsx('mt-1.5 h-2 w-2 shrink-0 rounded-full', TONE_BG[t.tone])} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium text-graphite-100">{t.title}</p>
        {t.body && <p className="mt-0.5 text-[13px] text-graphite-300">{t.body}</p>}
      </div>
      <IconButton label="Dismiss notification" onClick={() => dismiss(t.id)} className="-mt-0.5 -mr-1 h-6 w-6">
        <IconClose size={13} />
      </IconButton>
    </div>
  );
}

/** Top-right notification stack; announced politely to screen readers. */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  return (
    <div data-map-overlay aria-live="polite" role="status" className="pointer-events-none fixed top-[6.5rem] left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((t) => (
        <ToastItem key={t.id} t={t} />
      ))}
    </div>
  );
}
