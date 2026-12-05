/** Factory Configuration Studio (spec §4). Orchestrator registers the `/configuration` route. */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { LayoutDraft, LayoutValidationResult } from '@/types/contracts';
import { Button, Chip, EmptyState, ErrorState, PageHeader, Select, SkeletonRows } from '@/components/ui/primitives';
import { ApiError, errorMessage } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { toast } from '@/store/toastStore';
import { configKeys, fetchDraft, findingsFromError, newIdempotencyKey, saveDraft, useCreateDraft, useDraftQuery, useEquipmentTypes, useInvalidateLayout, usePublish, useValidateDraft } from './api';
import { BottomTabs, type BottomTab } from './BottomTabs';
import { Canvas2D } from './Canvas2D';
import { BlockedChangeDialog, ConflictDialog, SummaryDialog } from './Dialogs';
import { floorsOf, type DraftDoc } from './model';
import { PropertiesPanel } from './PropertiesPanel';
import { isDirty } from './reducer';
import { StructureTree } from './StructureTree';
import { StudioProvider, useEditorState, useStudio } from './studio';
import { Toolbar } from './Toolbar';
import { useShortcuts } from './useShortcuts';

type Mode = 'editor' | 'viewer' | 'none';
export function configMode(role: string | null | undefined): Mode {
  if (role === 'PLANT_ADMIN') return 'editor';
  if (role === 'SUPERVISOR' || role === 'MANAGER') return 'viewer';
  return 'none';
}

export function ConfigurationPage() {
  const role = useAuthStore((s) => s.user?.role);
  const mode = configMode(role);
  const draftQ = useDraftQuery(mode !== 'none');
  const create = useCreateDraft();
  const [reloadKey, setReloadKey] = useState(0);

  if (mode === 'none') {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader title="Factory configuration" />
        <EmptyState title="Not available for your role" body="Configuration is restricted to plant administrators, with read-only access for supervisors and managers." />
      </div>
    );
  }
  const draft = draftQ.data;
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="configuration-page">
      {draftQ.isLoading ? (
        <><PageHeader title="Factory configuration" /><SkeletonRows rows={6} className="p-6" /></>
      ) : draftQ.error ? (
        <><PageHeader title="Factory configuration" /><ErrorState error={draftQ.error} onRetry={() => void draftQ.refetch()} /></>
      ) : !draft ? (
        <>
          <PageHeader title="Factory configuration" description="Edit buildings, floors, rooms, structure and machines as a draft, then validate and publish." />
          <EmptyState
            title="No draft in progress"
            body={mode === 'editor' ? 'Start a draft from the current published layout.' : 'There is no draft to view right now.'}
            action={mode === 'editor' ? <Button variant="primary" loading={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: () => setReloadKey((k) => k + 1), onError: (e) => toast({ tone: 'crit', title: 'Could not create draft', body: errorMessage(e) }) })}>Create draft</Button> : undefined}
          />
        </>
      ) : (
        <Studio key={reloadKey} initial={draft} readOnly={mode === 'viewer'} onReload={() => setReloadKey((k) => k + 1)} />
      )}
    </div>
  );
}

function Studio({ initial, readOnly, onReload }: { initial: LayoutDraft; readOnly: boolean; onReload: () => void }) {
  const qc = useQueryClient();
  const [state, dispatch] = useEditorState();
  const booted = useRef(false);
  if (!booted.current) {
    booted.current = true;
    dispatch({ type: 'load', doc: initial.draft });
  }
  const eq = useEquipmentTypes();
  const doc = state.doc ?? initial.draft;
  return (
    <StudioProvider state={state} dispatch={dispatch} doc={doc} readOnly={readOnly} equipment={eq.data ?? []}>
      <StudioBody initial={initial} onReload={onReload} qc={qc} />
    </StudioProvider>
  );
}

function StudioBody({ initial, onReload }: { initial: LayoutDraft; onReload: () => void; qc: ReturnType<typeof useQueryClient> }) {
  const ctx = useStudio();
  const { doc, state, dispatch, readOnly, buildingId, floorId, setBuildingId, setFloorId } = ctx;
  const qc = useQueryClient();
  const version = useRef(initial.draftVersion);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<BottomTab>('validation');
  const [result, setResult] = useState<LayoutValidationResult | null>(null);
  const [resultDoc, setResultDoc] = useState<DraftDoc | null>(null);
  const [conflict, setConflict] = useState<LayoutDraft | null>(null);
  const [conflictBusy, setConflictBusy] = useState(false);
  const [conflictErr, setConflictErr] = useState<unknown>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [publishKey, setPublishKey] = useState('');
  const [published, setPublished] = useState<number | null>(null);
  const validate = useValidateDraft();
  const publish = usePublish();
  const invalidate = useInvalidateLayout();
  const dirty = isDirty(state);
  const docRef = useRef(doc);
  docRef.current = doc;

  /** Save the current document. Returns true when the server has it. */
  const save = useCallback(async (): Promise<boolean> => {
    if (readOnly) return false;
    const snapshot = docRef.current;
    if (snapshot === state.saved) return true;
    setSaving(true);
    try {
      const res = await saveDraft(snapshot, version.current);
      version.current = res.draftVersion;
      dispatch({ type: 'markSaved', doc: snapshot });
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        try {
          const theirs = await fetchDraft();
          if (theirs) setConflict(theirs);
        } catch (e2) {
          toast({ tone: 'crit', title: 'Save conflict', body: errorMessage(e2) });
        }
      } else toast({ tone: 'crit', title: 'Draft not saved', body: errorMessage(e) });
      return false;
    } finally {
      setSaving(false);
    }
  }, [readOnly, state.saved, dispatch]);

  useShortcuts(ctx, () => void save());

  const runValidate = async () => {
    if (!(await save())) return;
    setTab('validation');
    validate.mutate(undefined, {
      onSuccess: (r) => { setResult(r); setResultDoc(docRef.current); },
      onError: (e) => toast({ tone: 'crit', title: 'Validation failed to run', body: errorMessage(e) }),
    });
  };

  const openPublish = () => { setPublishKey(newIdempotencyKey()); publish.reset(); setPublishOpen(true); };
  const doPublish = async (changeSummary: string) => {
    if (!(await save())) { setPublishOpen(false); return; }
    publish.mutate(
      { changeSummary, key: publishKey },
      {
        onSuccess: (res) => {
          // Only now (server 200) is anything shown as published.
          setPublished(res.revisionNumber);
          setPublishOpen(false);
          toast({ tone: 'ok', title: `Published r${res.revisionNumber}` });
          qc.setQueryData(configKeys.draft, null);
          invalidate();
        },
        onError: (e) => {
          const f = findingsFromError(e);
          if (f) {
            setResult({ valid: false, errors: f.errors, warnings: f.warnings, stats: {} });
            setResultDoc(docRef.current);
            setTab('validation');
            setPublishOpen(false);
          }
        },
      },
    );
  };

  const overwrite = async () => {
    if (!conflict) return;
    setConflictBusy(true);
    setConflictErr(null);
    try {
      const snapshot = docRef.current;
      const res = await saveDraft(snapshot, conflict.draftVersion);
      version.current = res.draftVersion;
      dispatch({ type: 'markSaved', doc: snapshot });
      setConflict(null);
      toast({ tone: 'ok', title: 'Draft saved over the server version' });
    } catch (e) {
      setConflictErr(e);
    } finally {
      setConflictBusy(false);
    }
  };
  const reloadTheirs = () => {
    if (!conflict) return;
    qc.setQueryData(configKeys.draft, conflict);
    setConflict(null);
    onReload();
  };

  const buildings = doc.buildings.filter((b) => b.isActive !== false);
  const floors = floorsOf(doc, buildingId);
  const stale = !!result && resultDoc !== doc;
  const status = useMemo(() => (readOnly ? 'Read-only' : dirty ? 'Unsaved changes' : 'Saved'), [readOnly, dirty]);

  return (
    <>
      <PageHeader
        title="Factory configuration"
        description="Draft → validate → preview → publish. Nothing is live until the server confirms the publish."
        actions={
          <>
            <Chip tone={readOnly ? 'muted' : dirty ? 'warn' : 'ok'} title={`Draft version ${version.current}`}>{`Draft v${version.current} · ${status}`}</Chip>
            {published != null && <Chip tone="ok">Published r{published}</Chip>}
            {!readOnly && (
              <>
                <Button size="sm" onClick={() => void save()} loading={saving} disabled={!dirty}>Save</Button>
                <Button size="sm" onClick={() => void runValidate()} loading={validate.isPending}>Validate</Button>
                <Button size="sm" variant="primary" onClick={openPublish} disabled={dirty && saving}>Publish</Button>
              </>
            )}
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2 pb-2">
          <label className="flex items-center gap-1.5 text-[12px] text-graphite-400">
            Building
            <Select aria-label="Building" value={buildingId ?? ''} onChange={(e) => setBuildingId(e.target.value)} className="h-8 w-48">
              {buildings.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </label>
          <label className="flex items-center gap-1.5 text-[12px] text-graphite-400">
            Floor
            <Select aria-label="Floor" value={floorId ?? ''} onChange={(e) => setFloorId(e.target.value)} className="h-8 w-48">
              {floors.map((f) => <option key={f.id} value={f.id}>{f.name} ({f.elevationM} m){f.isActive ? '' : ' · archived'}</option>)}
            </Select>
          </label>
        </div>
      </PageHeader>
      <Toolbar />
      <div className="flex min-h-0 flex-1">
        <StructureTree />
        <Canvas2D />
        <PropertiesPanel />
      </div>
      <BottomTabs tab={tab} onTab={setTab} result={result} stale={stale} busy={validate.isPending} />

      <BlockedChangeDialog />
      <ConflictDialog open={!!conflict} mine={doc} theirs={conflict?.draft ?? null} onReload={reloadTheirs} onOverwrite={() => void overwrite()} onClose={() => setConflict(null)} busy={conflictBusy} error={conflictErr} />
      <SummaryDialog
        open={publishOpen}
        title="Publish layout"
        description="Publishes the saved draft as a new immutable revision. The server validates it again."
        confirmLabel="Publish"
        onConfirm={(s) => void doPublish(s)}
        onClose={() => setPublishOpen(false)}
        busy={publish.isPending || saving}
        error={publish.error && !findingsFromError(publish.error) ? publish.error : null}
      />
    </>
  );
}
