/** Shared UI primitives: layered surfaces, soft shadows, 8px radii. */
import { clsx } from 'clsx';
import { Children, cloneElement, forwardRef, isValidElement, useId, type KeyboardEvent as ReactKeyboardEvent, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { isApiError } from '@/services/apiClient';
import { TONE_BG, TONE_BORDER, TONE_TEXT, type Tone } from '@/utils/status';
import { IconAlert, IconInfo, IconRefresh, IconSpinner } from './icons';

export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-400';

// ───────────────────────── Button ─────────────────────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type Size = 'sm' | 'md';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent-400 text-graphite-950 border-accent-400 shadow-sm shadow-accent-600/20 hover:bg-accent-500 disabled:bg-graphite-700 disabled:border-graphite-600 disabled:text-graphite-400',
  secondary: 'bg-graphite-800 text-graphite-100 border-graphite-600 shadow-sm shadow-black/20 hover:bg-graphite-700 hover:border-graphite-500 disabled:text-graphite-400',
  ghost: 'bg-transparent text-graphite-200 border-transparent hover:bg-graphite-800 disabled:text-graphite-400',
  danger: 'bg-graphite-800 text-status-crit border-status-crit/60 hover:border-status-crit hover:bg-graphite-850 disabled:text-graphite-400 disabled:border-graphite-600',
  success: 'bg-status-ok/15 text-status-ok border-status-ok/60 hover:border-status-ok disabled:text-graphite-400 disabled:border-graphite-600 disabled:bg-graphite-800',
};
const SIZE: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-9 px-3.5 text-[14px] gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center rounded-lg border font-medium whitespace-nowrap transition-colors duration-150 disabled:cursor-not-allowed',
        focusRing,
        VARIANT[variant],
        SIZE[size],
        className,
      )}
      {...rest}
    >
      {loading ? <IconSpinner size={14} /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={clsx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-graphite-300 transition-colors hover:bg-graphite-700 hover:text-graphite-100 disabled:opacity-40',
        focusRing,
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ───────────────────────── Chips ─────────────────────────

/** Status chip: coloured dot + text (never colour alone). */
export function Chip({ tone, children, className, title }: { tone: Tone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span
      title={title}
      className={clsx(
        'inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border bg-graphite-900/60 px-2 text-[12px] font-medium whitespace-nowrap',
        TONE_BORDER[tone],
        TONE_TEXT[tone],
        className,
      )}
    >
      <span className={clsx('h-1.5 w-1.5 rounded-full', TONE_BG[tone])} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Neutral label chip (tags, codes). */
export function Tag({ children, className, mono = true }: { children: ReactNode; className?: string; mono?: boolean }) {
  return (
    <span
      className={clsx(
        'inline-flex h-6 shrink-0 items-center rounded-md border border-graphite-600 bg-graphite-800 px-2 text-[12px] text-graphite-300',
        mono && 'font-mono',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** "SIMULATED" label required on every telemetry/analytics display. */
export function SimulatedBadge({ className, label = 'SIMULATED' }: { className?: string; label?: string }) {
  return (
    <span
      className={clsx(
        'inline-flex h-6 items-center rounded-md border border-dashed border-status-warn/60 px-1.5 font-mono text-[11px] font-semibold tracking-wider text-status-warn',
        className,
      )}
      title="Values come from the telemetry simulator, not real machines"
    >
      {label}
    </span>
  );
}

// ───────────────────────── Layout ─────────────────────────

export function Panel({ className, children, as: As = 'section', ...rest }: { className?: string; children: ReactNode; as?: 'section' | 'div' | 'aside' } & Record<string, unknown>) {
  return (
    <As className={clsx('surface rounded-xl', className)} {...rest}>
      {children}
    </As>
  );
}

export function SectionTitle({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) {
  return (
    <div className={clsx('flex items-center justify-between gap-2', className)}>
      <h3 className="text-[12px] font-semibold tracking-[0.08em] text-graphite-400 uppercase">{children}</h3>
      {right}
    </div>
  );
}

export function KeyValue({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={clsx('min-w-0', className)}>
      <dt className="text-[12px] text-graphite-400">{label}</dt>
      <dd className="truncate text-[14px] text-graphite-100">{children}</dd>
    </div>
  );
}

// ───────────────────────── States ─────────────────────────

export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded-lg bg-graphite-800', className)} aria-hidden="true" />;
}

export function SkeletonRows({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={clsx('space-y-2', className)} role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-7 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({ title, body, icon, className, action }: { title: string; body?: ReactNode; icon?: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <div className={clsx('fv-fade-in flex flex-col items-center justify-center gap-2 px-6 py-14 text-center', className)}>
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-graphite-700 bg-graphite-850 text-accent-400 shadow-inner shadow-black/30">
        {icon ?? <IconInfo size={22} />}
      </div>
      <p className="mt-1 text-[15px] font-semibold text-graphite-100">{title}</p>
      {body && <p className="max-w-sm text-[13px] leading-relaxed text-graphite-400">{body}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title, className, compact }: { error: unknown; onRetry?: () => void; title?: string; className?: string; compact?: boolean }) {
  const api = isApiError(error) ? error : null;
  const heading =
    title ??
    (api?.isNetwork || (api?.code === 'UPSTREAM_UNAVAILABLE' && !api.requestId)
      ? 'Backend unreachable'
      : api?.isForbidden
        ? 'Not permitted for your role'
        : api?.status === 404
          ? 'Not found'
          : 'Could not load data');
  const message = api ? api.message : error instanceof Error ? error.message : String(error ?? '');
  return (
    <div
      role="alert"
      className={clsx(
        'flex gap-3 rounded-xl border border-status-crit/40 bg-status-crit/10 text-left',
        compact ? 'p-2.5' : 'p-4',
        className,
      )}
    >
      <IconAlert size={16} className="mt-0.5 shrink-0 text-status-crit" />
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-medium text-graphite-100">{heading}</p>
        {message && <p className="mt-0.5 text-[13px] break-words text-graphite-300">{message}</p>}
        {api && (
          <p className="mt-0.5 font-mono text-[11px] text-graphite-400">
            {api.code}
            {api.requestId ? ` · request ${api.requestId}` : ''}
          </p>
        )}
      </div>
      {onRetry && (
        <Button size="sm" onClick={onRetry} icon={<IconRefresh size={13} />}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  const api = isApiError(error) ? error : null;
  return (
    <p role="alert" className="text-[13px] text-status-crit">
      {api ? `${api.message} (${api.code})` : error instanceof Error ? error.message : String(error)}
    </p>
  );
}

// ───────────────────────── Form fields ─────────────────────────

/** Default to full width unless the caller sets a width (no tailwind-merge installed). */
const widthOf = (className?: string) => (className && /(^|\s)w-/.test(className) ? '' : 'w-full');

const fieldBase =
  'rounded-lg border border-graphite-600 bg-graphite-850 px-2.5 text-[14px] text-graphite-100 shadow-inner shadow-black/20 transition-colors placeholder:text-graphite-400 hover:border-graphite-500 focus:border-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 disabled:opacity-60';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={clsx(fieldBase, widthOf(className), 'h-8', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={clsx(fieldBase, widthOf(className), 'min-h-16 py-1.5', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select ref={ref} className={clsx(fieldBase, widthOf(className), 'h-9 pr-6', className)} {...rest}>
      {children}
    </select>
  );
});

/**
 * Label + control + hint/error. The hint and error text are tied to the control with aria-describedby, and an
 * error also sets aria-invalid, so a screen reader reads them when the field gets focus.
 */
export function Field({ label, htmlFor, hint, error, children, className }: { label: string; htmlFor?: string; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  const uid = useId();
  const hintId = `${uid}-hint`;
  const errorId = `${uid}-error`;
  const describedBy = [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ');
  const only = Children.count(children) === 1 ? Children.toArray(children)[0] : null;
  // Only a single control can take the attributes; a wrapper with several children keeps its own.
  type ControlProps = { 'aria-describedby'?: string; 'aria-invalid'?: boolean };
  let control: ReactNode = children;
  if (describedBy && isValidElement<ControlProps>(only) && (typeof only.type !== 'string' || ['input', 'select', 'textarea'].includes(only.type))) {
    control = cloneElement(only, {
      'aria-describedby': [only.props['aria-describedby'], describedBy].filter(Boolean).join(' '),
      ...(error ? { 'aria-invalid': true } : {}),
    });
  }
  return (
    <div className={clsx('flex flex-col gap-1', className)}>
      <label htmlFor={htmlFor} className="text-[12px] font-medium text-graphite-300">
        {label}
      </label>
      {control}
      {hint && (
        <div id={hintId} className="text-[12px] text-graphite-400">
          {hint}
        </div>
      )}
      {error && (
        <div id={errorId} role="alert" className="text-[12px] text-status-crit">
          {error}
        </div>
      )}
    </div>
  );
}

// ───────────────────────── Tabs ─────────────────────────

export function Tabs<T extends string>({ value, onChange, items, className, label }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[]; className?: string; label: string }) {
  // roving tabindex + arrow / Home / End keys (WAI-ARIA tabs pattern)
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const i = items.findIndex((it) => it.value === value);
    const next = e.key === 'ArrowRight' ? (i + 1) % items.length : e.key === 'ArrowLeft' ? (i - 1 + items.length) % items.length : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(items[next].value);
    (e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next])?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className={clsx('flex gap-1 border-b border-graphite-700', className)}>
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          type="button"
          aria-selected={value === it.value}
          tabIndex={value === it.value ? 0 : -1}
          onClick={() => onChange(it.value)}
          className={clsx(
            '-mb-px border-b-2 px-3 py-2 text-[14px] font-medium transition-colors',
            focusRing,
            value === it.value ? 'border-accent-500 text-graphite-100' : 'border-transparent text-graphite-400 hover:text-graphite-200',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

/** Segmented control (single choice). */
export function Segmented<T extends string>({ value, onChange, items, label, className }: { value: T | null; onChange: (v: T) => void; items: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; label: string; className?: string }) {
  // radio group keyboard model: one tab stop, arrows move and select
  const enabled = items.filter((it) => !it.disabled);
  const stop = enabled.find((it) => it.value === value) ?? enabled[0];
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const i = enabled.indexOf(stop);
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step || !enabled.length) return;
    e.preventDefault();
    const next = (i + step + enabled.length) % enabled.length;
    onChange(enabled[next].value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:enabled')[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={clsx('inline-flex rounded-md border border-graphite-600 bg-graphite-900 p-0.5', className)}>
      {items.map((it) => (
        <button
          key={it.value}
          type="button"
          role="radio"
          aria-checked={value === it.value}
          disabled={it.disabled}
          tabIndex={it === stop ? 0 : -1}
          title={it.title}
          onClick={() => onChange(it.value)}
          className={clsx(
            'inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60',
            focusRing,
            value === it.value ? 'bg-graphite-700 text-graphite-100 shadow-sm' : 'text-graphite-400 hover:text-graphite-200',
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

// ───────────────────────── Page chrome ─────────────────────────

export type StatTone = 'default' | 'ok' | 'warn' | 'crit' | 'info';
const STAT_TEXT: Record<StatTone, string> = { default: 'text-graphite-100', ok: 'text-status-ok', warn: 'text-status-warn', crit: 'text-status-crit', info: 'text-status-info' };

/** Page title row: title, description, optional right-aligned actions, KPI strip and trailing content (tabs). */
export function PageHeader({ title, description, actions, stats, children, className }: { title: string; description?: ReactNode; actions?: ReactNode; stats?: { label: string; value: ReactNode; tone?: StatTone }[]; children?: ReactNode; className?: string }) {
  return (
    <header className={clsx('page-heading border-b border-graphite-700 px-4 pt-5 sm:px-6', children ? 'pb-0' : 'pb-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-graphite-100">{title}</h1>
          {description && <p className="mt-0.5 max-w-3xl text-[13px] text-graphite-400">{description}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {stats && stats.length > 0 && (
        <dl className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(8rem,100%),1fr))] gap-2 pb-2">
          {stats.map((st) => (
            <div key={st.label} className="min-w-0 rounded-lg border border-graphite-700 bg-graphite-900/80 px-3 py-2">
              <dt className="text-[12px] text-graphite-400">{st.label}</dt>
              <dd className={clsx('mt-1 text-xl leading-6 font-semibold tabular-nums', STAT_TEXT[st.tone ?? 'default'])}>{st.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {children && <div className="mt-1">{children}</div>}
    </header>
  );
}

/** Filter bar container shared by list pages. */
export const filterBarClass = 'flex flex-wrap items-center gap-2 border-b border-graphite-700 bg-graphite-900/40 px-4 py-2.5';
/** Table header / cell classes. */
export const thClass = 'px-3 py-2.5 text-left text-[12px] font-semibold tracking-wide text-graphite-400 uppercase';
export const tdClass = 'px-3 py-3 align-top';
export const rowClass = (selected?: boolean) =>
  clsx('cursor-pointer border-b border-graphite-800 transition-colors', selected ? 'bg-accent-500/10 shadow-[inset_2px_0_0_var(--color-accent-500)]' : 'hover:bg-graphite-800/60');
