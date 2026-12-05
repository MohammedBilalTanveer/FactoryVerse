import { useEffect, useState } from 'react';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Field, InlineError, Textarea } from '@/components/ui/primitives';
import { diffDocs, type DraftDoc } from './model';
import { useStudio } from './studio';

/** Resizing/moving a space that would leave machines outside it: blocking, never moves machines silently. */
export function BlockedChangeDialog() {
  const { blocked, clearBlocked, dispatch } = useStudio();
  return (
    <Dialog
      open={!!blocked}
      onClose={clearBlocked}
      title={blocked?.kind === 'move' ? 'Space contains machines' : 'Machines would be outside this space'}
      description={blocked?.kind === 'move' ? 'Moving the space on its own would leave these machines behind.' : 'Resize cancelled. Machines are never moved automatically.'}
      width="sm"
      footer={
        <>
          <Button variant="primary" onClick={clearBlocked}>Cancel change</Button>
          {blocked?.kind === 'move' && (
            <Button onClick={() => { dispatch({ type: 'moveSpaceWithAssets', id: blocked.spaceId, rect: blocked.rect }); clearBlocked(); }}>
              Move space and machines together
            </Button>
          )}
        </>
      }
    >
      <ul className="space-y-1 text-[13px]" aria-label="Affected machines">
        {blocked?.assets.map((a) => (
          <li key={a.assetId} className="flex justify-between rounded bg-graphite-800 px-2 py-1">
            <span>{a.name}</span>
            <span className="font-mono text-graphite-300">{a.assetId}</span>
          </li>
        ))}
      </ul>
      {blocked?.kind === 'resize' && <p className="mt-3 text-[12px] text-graphite-400">Move or retire these machines first, then resize the space.</p>}
    </Dialog>
  );
}

/** 409 DRAFT_VERSION_CONFLICT: someone else saved the draft. */
export function ConflictDialog({ open, mine, theirs, onReload, onOverwrite, onClose, busy, error }: { open: boolean; mine: DraftDoc | null; theirs: DraftDoc | null; onReload: () => void; onOverwrite: () => void; onClose: () => void; busy?: boolean; error?: unknown }) {
  const diff = mine && theirs ? diffDocs(mine, theirs) : [];
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Draft was changed by someone else"
      description="Your save was rejected because the server draft has a newer version."
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Keep editing</Button>
          <Button onClick={onReload} disabled={busy}>Reload server version (discard mine)</Button>
          <Button variant="danger" onClick={onOverwrite} loading={busy}>Overwrite with mine</Button>
        </>
      }
    >
      <p className="mb-2 text-[13px] text-graphite-300">Differences, mine compared with the server draft:</p>
      {diff.length === 0 ? (
        <p className="text-[13px] text-graphite-400">No structural differences found.</p>
      ) : (
        <ul className="space-y-1 text-[13px]" aria-label="Differences">
          {diff.map((d) => (
            <li key={d.collection} className="rounded bg-graphite-800 px-2 py-1">
              <b>{d.collection}</b>: {d.added.length} only mine, {d.removed.length} only on server, {d.changed.length} changed
              {d.changed.length + d.added.length + d.removed.length <= 6 && <span className="text-graphite-400"> ({[...d.added, ...d.removed, ...d.changed].join(', ')})</span>}
            </li>
          ))}
        </ul>
      )}
      {error ? <div className="mt-2"><InlineError error={error} /></div> : null}
    </Dialog>
  );
}

export function SummaryDialog({ open, title, description, confirmLabel, initial = '', onConfirm, onClose, busy, error, danger }: { open: boolean; title: string; description?: string; confirmLabel: string; initial?: string; onConfirm: (summary: string) => void; onClose: () => void; busy?: boolean; error?: unknown; danger?: boolean }) {
  const [text, setText] = useState(initial);
  useEffect(() => { if (open) setText(initial); }, [open, initial]);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      width="sm"
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>Cancel</Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={() => onConfirm(text.trim())} disabled={!text.trim()} loading={busy}>{confirmLabel}</Button>
        </>
      }
    >
      <Field label="Change summary" htmlFor="change-summary" hint="Recorded in the revision history.">
        <Textarea id="change-summary" rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {error ? <div className="mt-2"><InlineError error={error} /></div> : null}
    </Dialog>
  );
}
