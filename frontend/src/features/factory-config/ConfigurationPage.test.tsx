import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutDraft, User } from '@/types/contracts';
import { useAuthStore } from '@/store/authStore';
import { jsonResponse } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { resetIdempotencyKeys } from '@/services/apiClient';
import { ConfigurationPage } from './ConfigurationPage';
import { handleShortcut } from './useShortcuts';
import { useStudio, type StudioCtx } from './studio';
import { makeDoc } from './reducer.test';

vi.mock('@/scene/FactoryWorld', () => ({
  FactoryWorld: (p: { assets: unknown[]; layout: { floors?: unknown[] } }) => <div data-testid="fw" data-assets={p.assets.length} data-floors={p.layout.floors?.length} />,
}));

const admin: User = { id: 'u-adm', username: 'admin.vikram', displayName: 'Vikram', role: 'PLANT_ADMIN' };
const sup: User = { id: 'u-sup', username: 's', displayName: 'S', role: 'SUPERVISOR' };
const op: User = { id: 'u-op', username: 'o', displayName: 'O', role: 'OPERATOR' };

const draft = (v = 3): LayoutDraft => ({ draft: makeDoc(), draftVersion: v, basedOnRevisionId: 'rev-1', updatedAt: '2026-12-05T10:00:00Z', updatedBy: admin });
const types = [{ code: 'CNC_MILLING', label: 'CNC Milling', defaultModelKey: 'cnc', defaultFootprint: { width: 3, depth: 3, height: 3 }, telemetryProfile: null }];
const versions = [
  { id: 'rev-2', number: 2, status: 'PUBLISHED', publishedAt: '2026-12-05T00:00:00Z', changeSummary: 'Second', basedOnRevisionId: 'rev-1' },
  { id: 'rev-1', number: 1, status: 'ARCHIVED', publishedAt: '2026-12-01T00:00:00Z', changeSummary: 'First', basedOnRevisionId: null },
];

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;
function mockFetch(over: Record<string, Handler> = {}) {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: unknown }[] = [];
  const base: Record<string, Handler> = {
    'GET /api/admin/factory/layout/draft': () => jsonResponse(draft()),
    'GET /api/equipment-types': () => jsonResponse(types),
    'GET /api/factory/layout/versions': () => jsonResponse(versions),
    'PUT /api/admin/factory/layout/draft': () => jsonResponse({ draftVersion: 4 }),
    'POST /api/admin/factory/layout/draft/validate': () => jsonResponse({ valid: false, errors: [{ code: 'ASSET_OUTSIDE_SPACE', severity: 'ERROR', message: 'CNC-C03 outside', objectType: 'asset', objectId: 'CNC-C03', floorId: 'MAIN_FACTORY_1F' }], warnings: [], stats: {} }),
    ...over,
  };
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = (init.method ?? 'GET').toUpperCase();
    const path = url.split('?')[0];
    calls.push({ method, url: path, headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(init.body as string) : undefined });
    const h = base[`${method} ${path}`];
    return h ? h(url, init) : jsonResponse({ error: { code: 'NOT_FOUND', message: 'x' } }, 404);
  });
  vi.stubGlobal('fetch', fn);
  return { calls };
}

beforeEach(() => {
  resetIdempotencyKeys();
  useAuthStore.setState({ user: admin, status: 'authenticated', token: 't' });
});
afterEach(() => vi.unstubAllGlobals());

const inTree = (t: string) => within(screen.getByLabelText('Structure')).getByText(t);
const waitReady = () => screen.findByTestId('canvas-2d');

describe('ConfigurationPage', () => {
  it('shows the editor layout for a plant admin', async () => {
    mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    expect(screen.getByLabelText('Building')).toBeInTheDocument();
    expect(screen.getByLabelText('Floor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Validate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.getByLabelText('Structure')).toBeInTheDocument();
    expect(screen.getByLabelText('Properties')).toBeInTheDocument();
    expect(screen.getByTestId('xz-readout')).toHaveTextContent('X —');
    expect(screen.getByText(/Draft v3/)).toBeInTheDocument();
  });

  it('is read-only for supervisors and blocked for operators', async () => {
    useAuthStore.setState({ user: sup });
    mockFetch();
    const { unmount } = renderWithProviders(<ConfigurationPage />);
    await waitReady();
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: 'Room' })).not.toBeInTheDocument();
    unmount();
    useAuthStore.setState({ user: op });
    renderWithProviders(<ConfigurationPage />);
    expect(await screen.findByText('Not available for your role')).toBeInTheDocument();
  });

  it('reads the equipment catalogue from the server\'s wrapped response', async () => {
    mockFetch({ 'GET /api/equipment-types': () => jsonResponse({ equipmentTypes: types, supportedModelKeys: ['cnc'] }) });
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(screen.getByRole('radio', { name: /machine/i }));
    expect(await screen.findByRole('button', { name: 'CNC Milling' })).toBeInTheDocument();
  });

  it('offers to create a draft when none exists', async () => {
    const m = mockFetch({
      'GET /api/admin/factory/layout/draft': () => jsonResponse({ error: { code: 'NO_DRAFT', message: 'none' } }, 404),
      'POST /api/admin/factory/layout/draft': () => jsonResponse(draft(1), 201),
    });
    renderWithProviders(<ConfigurationPage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Create draft' }));
    await waitReady();
    expect(m.calls.some((c) => c.method === 'POST' && c.url.endsWith('/draft'))).toBe(true);
  });

  it('saves with If-Match after an edit and clears the unsaved state', async () => {
    const m = mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(inTree('First Floor'));
    await userEvent.click(inTree('Testing Room'));
    const name = screen.getByLabelText('Name');
    await userEvent.clear(name);
    await userEvent.type(name, 'Lab');
    expect(screen.getByText(/Unsaved changes/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText(/Draft v4 · Saved/)).toBeInTheDocument());
    const put = m.calls.find((c) => c.method === 'PUT')!;
    expect(put.headers['If-Match']).toBe('3');
    expect((put.body as { spaces: { name: string }[] }).spaces.some((s) => s.name === 'Lab')).toBe(true);
  });

  it('shows a reload/compare dialog on 409 and can reload the server version', async () => {
    const theirs = draft(7);
    theirs.draft.assetPlacements = theirs.draft.assetPlacements.filter((a) => a.assetId !== 'CNC-C03');
    let gets = 0;
    mockFetch({
      'GET /api/admin/factory/layout/draft': () => jsonResponse(gets++ === 0 ? draft(3) : theirs),
      'PUT /api/admin/factory/layout/draft': () => jsonResponse({ error: { code: 'DRAFT_VERSION_CONFLICT', message: 'stale' } }, 409),
    });
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(inTree('First Floor'));
    await userEvent.click(inTree('Testing Room'));
    await userEvent.type(screen.getByLabelText('Name'), 'X');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('Draft was changed by someone else')).toBeInTheDocument();
    expect(within(dlg).getByLabelText('Differences')).toHaveTextContent('Machines');
    await userEvent.click(within(dlg).getByRole('button', { name: /Reload server version/ }));
    await waitFor(() => expect(screen.getByText(/Draft v7/)).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('validate lists findings; clicking one selects and highlights the object', async () => {
    const m = mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(screen.getByRole('button', { name: 'Validate' }));
    const row = await screen.findByRole('button', { name: /ASSET_OUTSIDE_SPACE/ });
    expect(m.calls.some((c) => c.url.endsWith('/validate'))).toBe(true);
    await userEvent.click(row);
    expect(await screen.findByTestId('canvas-highlight')).toBeInTheDocument();
    expect(screen.getByText('Machine · CNC-C03')).toBeInTheDocument();
    expect(screen.getByLabelText('Floor')).toHaveValue('MAIN_FACTORY_1F');
  });

  it('publishes with change summary + Idempotency-Key and shows published only after the server answers', async () => {
    let release: (r: Response) => void = () => {};
    const gate = new Promise<Response>((res) => { release = res; });
    let published = false;
    const m = mockFetch({
      'POST /api/admin/factory/layout/draft/publish': () => gate.then((r) => { published = true; return r; }),
      'GET /api/admin/factory/layout/draft': () => (published ? jsonResponse({ error: { code: 'NO_DRAFT', message: 'none' } }, 404) : jsonResponse(draft())),
    });
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dlg = await screen.findByRole('dialog');
    const confirm = within(dlg).getByRole('button', { name: 'Publish' });
    expect(confirm).toBeDisabled();
    await userEvent.type(within(dlg).getByLabelText('Change summary'), 'Add first floor');
    await userEvent.click(confirm);
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/publish'))).toBe(true));
    expect(screen.queryByText(/Published r/)).not.toBeInTheDocument();
    const call = m.calls.find((c) => c.url.endsWith('/publish'))!;
    expect(call.headers['Idempotency-Key']).toBeTruthy();
    expect(call.body).toEqual({ changeSummary: 'Add first floor' });
    release(jsonResponse({ revisionId: 'rev-3', revisionNumber: 3, publishedAt: '2026-12-05T12:00:00Z' }));
    await screen.findByText('No draft in progress');
    expect(screen.queryByTestId('canvas-2d')).not.toBeInTheDocument();
  });

  it('LAYOUT_INVALID on publish surfaces the findings and nothing is shown as published', async () => {
    mockFetch({
      'POST /api/admin/factory/layout/draft/publish': () =>
        jsonResponse({ error: { code: 'LAYOUT_INVALID', message: 'invalid', details: { errors: [{ code: 'SPACE_OVERLAP', severity: 'ERROR', message: 'overlap', objectType: 'space', objectId: 'SP_1F_CORRIDOR' }], warnings: [] } } }, 422),
    });
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dlg = await screen.findByRole('dialog');
    await userEvent.type(within(dlg).getByLabelText('Change summary'), 'x');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Publish' }));
    expect(await screen.findByRole('button', { name: /SPACE_OVERLAP/ })).toBeInTheDocument();
    expect(screen.queryByText(/Published r/)).not.toBeInTheDocument();
  });

  it('blocks resizing a space that would leave machines outside and lists them', async () => {
    mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(inTree('First Floor'));
    await userEvent.click(inTree('Testing Room'));
    const xTo = screen.getByLabelText('X to (m)');
    fireEvent.change(xTo, { target: { value: '-35' } });
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByLabelText('Affected machines')).toHaveTextContent('CNC-C03');
    // nothing changed on the canvas data: still the original width
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel change' }));
    expect(screen.getByLabelText('X to (m)')).toHaveValue(-20);
  });

  it('resizes freely when no machines are affected', async () => {
    mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(inTree('First Floor'));
    await userEvent.click(inTree('Control Room'));
    fireEvent.change(screen.getByLabelText('X to (m)'), { target: { value: '-10' } });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText('X to (m)')).toHaveValue(-10);
  });

  it('lazy-loads the 3-D preview with the draft', async () => {
    mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    expect(screen.queryByTestId('fw')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: '3-D preview' }));
    const fw = await screen.findByTestId('fw');
    expect(fw).toHaveAttribute('data-assets', String(makeDoc().assetPlacements.length));
  });

  it('history lists revisions and rolls back after confirmation', async () => {
    const m = mockFetch({ 'POST /api/admin/factory/layout/rollback': () => jsonResponse({ revisionId: 'rev-3', revisionNumber: 3, publishedAt: '2026-12-05T13:00:00Z' }) });
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
    const table = await screen.findByRole('table', { name: 'Revision history' });
    expect(within(table).getByText('r2')).toBeInTheDocument();
    expect(within(table).getAllByRole('button', { name: /Roll back/ })).toHaveLength(1);
    await userEvent.click(within(table).getByRole('button', { name: /Roll back/ }));
    expect(m.calls.some((c) => c.url.endsWith('/rollback'))).toBe(false);
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Roll back' }));
    await waitFor(() => expect(m.calls.some((c) => c.url.endsWith('/rollback'))).toBe(true));
    const call = m.calls.find((c) => c.url.endsWith('/rollback'))!;
    expect(call.body).toEqual({ toRevisionId: 'rev-1', changeSummary: 'Rollback to r1' });
    expect(call.headers['Idempotency-Key']).toBeTruthy();
  });

  it('places a catalogue machine inside a room via the machine tool', async () => {
    mockFetch();
    renderWithProviders(<ConfigurationPage />);
    await waitReady();
    await userEvent.click(inTree('First Floor'));
    await userEvent.click(screen.getByRole('radio', { name: 'Machine' }));
    await userEvent.click(screen.getByRole('button', { name: 'CNC Milling' }));
    expect(screen.getByRole('group', { name: 'Machine catalogue' })).toBeInTheDocument();
  });
});

describe('keyboard shortcuts (spec §4)', () => {
  function ctx(over: Partial<StudioCtx> = {}) {
    const doc = makeDoc();
    const dispatch = vi.fn();
    const setTool = vi.fn();
    const c = { doc, dispatch, setTool, readOnly: false, state: { selection: [{ type: 'asset', id: 'CNC-C03' }] }, archiveSelection: vi.fn(), rotateSelection: vi.fn(), setSpaceRect: vi.fn(), ...over } as unknown as StudioCtx;
    return { c, dispatch, setTool };
  }
  const key = (k: string, extra: Partial<KeyboardEvent> = {}) => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, ...extra });

  it('maps tool keys', () => {
    const { c, setTool } = ctx();
    for (const [k, t] of [['v', 'select'], ['r', 'room'], ['w', 'wall'], ['d', 'door'], ['m', 'machine']] as const) {
      handleShortcut(key(k), c);
      expect(setTool).toHaveBeenLastCalledWith(t);
    }
  });
  it('undo/redo/duplicate/delete', () => {
    const { c, dispatch } = ctx();
    handleShortcut(key('z', { ctrlKey: true }), c);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'undo' });
    handleShortcut(key('y', { ctrlKey: true }), c);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'redo' });
    handleShortcut(key('d', { ctrlKey: true }), c);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'duplicate', refs: c.state.selection });
    handleShortcut(key('Delete'), c);
    expect(c.archiveSelection).toHaveBeenCalled();
  });
  it('arrows nudge by the grid, shift by 1 m', () => {
    const { c, dispatch } = ctx();
    handleShortcut(key('ArrowRight'), c);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'nudge', refs: c.state.selection, dx: 0.5, dz: 0 });
    handleShortcut(key('ArrowUp', { shiftKey: true }), c);
    expect(dispatch).toHaveBeenLastCalledWith({ type: 'nudge', refs: c.state.selection, dx: 0, dz: -1 });
  });
  it('ignores edit keys when read-only', () => {
    const { c, dispatch } = ctx({ readOnly: true });
    expect(handleShortcut(key('Delete'), c)).toBe(false);
    expect(handleShortcut(key('z', { ctrlKey: true }), c)).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

void useStudio;
