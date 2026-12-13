import { clsx } from 'clsx';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconClose } from './icons';
import { Button, IconButton } from './primitives';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  width?: 'sm' | 'md' | 'lg';
}

/** Open dialogs, oldest first. Only the top one reacts to Escape and Tab, so a confirm opened over another dialog closes alone. */
const openDialogs: symbol[] = [];

/** Modal dialog with Escape-to-close, focus capture and focus restore. */
export function Dialog({ open, onClose, title, description, children, footer, width = 'md' }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const me = Symbol('dialog');
    openDialogs.push(me);
    const first = node?.querySelector<HTMLElement>('[data-autofocus], input, textarea, select, button:not([aria-label="Close dialog"])');
    (first ?? node)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== me) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
      if (e.key === 'Tab' && node) {
        const items = Array.from(node.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')).filter((el) => !el.hasAttribute('disabled'));
        if (!items.length) return;
        const firstEl = items[0];
        const lastEl = items[items.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const at = openDialogs.indexOf(me);
      if (at >= 0) openDialogs.splice(at, 1);
      // the opener may have unmounted (for example a row that was just deleted): fall back to the page
      if (previous && previous.isConnected) previous.focus();
      else document.getElementById('main')?.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-graphite-950/80 p-3 sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descId : undefined}
        tabIndex={-1}
        className={clsx(
          'flex max-h-[90vh] w-full flex-col rounded-lg border border-graphite-600 bg-graphite-900 shadow-xl shadow-black/40 focus:outline-none',
          width === 'sm' && 'max-w-md',
          width === 'md' && 'max-w-xl',
          width === 'lg' && 'max-w-3xl',
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-graphite-700 px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-sm font-semibold text-graphite-100">
              {title}
            </h2>
            {description && (
              <p id={descId} className="mt-0.5 text-[13px] text-graphite-400">
                {description}
              </p>
            )}
          </div>
          <IconButton label="Close dialog" onClick={onClose}>
            <IconClose size={15} />
          </IconButton>
        </div>
        {children && <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{children}</div>}
        {footer && <div className="flex justify-end gap-2 border-t border-graphite-700 px-4 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  body,
  confirmLabel = 'Confirm',
  danger,
  loading,
  error,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  error?: ReactNode;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      width="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading} data-autofocus>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-[14px] text-graphite-200">
        {body}
        {error}
      </div>
    </Dialog>
  );
}
