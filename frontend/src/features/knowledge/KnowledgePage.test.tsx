import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetIdempotencyKeys, setFetchImpl } from '@/services/apiClient';
import { useAuthStore } from '@/store/authStore';
import { jsonResponse, operator, supervisor } from '@/test/fixtures';
import { renderWithProviders } from '@/test/render';
import { KnowledgePage } from './KnowledgePage';
import type { KnowledgeDoc, KnowledgeDocDetail, KnowledgeQueryResponse } from './api';

function doc(over: Partial<KnowledgeDoc> = {}): KnowledgeDoc {
  return {
    id: 'd1', sopCode: 'SOP-CNC-014', title: 'CNC Spindle Vibration Inspection', version: '3.2', status: 'APPROVED',
    documentType: 'MAINTENANCE_SOP', effectiveDate: '2026-06-01', equipmentTypes: ['CNC_MILLING'], faultCategories: ['VIBRATION'],
    manufacturer: null, model: null, applicableAssetIds: [], language: 'en', siteId: null, mimeType: 'text/markdown', pageCount: 3,
    pageApproximate: false, ingestionStatus: 'SUCCEEDED', ingestionError: null, embeddingStatus: 'NOT_CONFIGURED', chunkCount: 7,
    hasFile: false, uploadedBy: null, reviewedBy: null, approvedBy: null, approvedAt: null, createdAt: null, ...over,
  };
}
const review = doc({ id: 'd2', sopCode: 'TST-1', title: 'Press manual', version: '1.0', status: 'NEEDS_REVIEW', uploadedBy: 'u-up', hasFile: true });
function detail(d: KnowledgeDoc): KnowledgeDocDetail {
  return {
    ...d,
    chunks: [{ id: 'c1', index: 0, section: '2. Parts', headingPath: '2. Parts > 2.1 Seals', page: 2, pageEnd: 3, tokenEstimate: 120, embedded: false, excerpt: 'Replace the seal kit.' }],
    ingestionLog: [{ at: '2026-12-05T10:00:00Z', action: 'knowledge.ingestion_completed', role: 'PLANT_ADMIN', details: { chunks: 1, embedded: 0 } }],
  };
}

function route(handlers: Record<string, (init: RequestInit) => Response>) {
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${url.split('?')[0]}`;
    const h = handlers[key];
    if (!h) return jsonResponse({ error: { code: 'NOT_FOUND', message: `unmocked ${key}` } }, 404);
    return h(init);
  });
  setFetchImpl(fn as never);
  return fn;
}

afterEach(() => {
  setFetchImpl(null);
  vi.unstubAllGlobals();
  resetIdempotencyKeys();
  useAuthStore.setState({ user: null, token: null, status: 'anonymous' });
});

describe('KnowledgePage', () => {
  it('document buttons include their visible code and title in the accessible name (WCAG 2.5.3)', async () => {
    useAuthStore.setState({ user: operator, token: 't', status: 'authenticated' });
    route({ 'GET /api/knowledge/documents': () => jsonResponse([doc()]) });
    renderWithProviders(<KnowledgePage />);
    const button = await screen.findByRole('button', { name: /SOP-CNC-014/ });
    expect(button).toHaveAccessibleName(expect.stringContaining('SOP-CNC-014 CNC Spindle Vibration Inspection'));
    expect(button).toHaveAccessibleName('SOP-CNC-014 CNC Spindle Vibration Inspection');
  });

  it('operators see approved documents only and no management controls', async () => {
    useAuthStore.setState({ user: operator, token: 't', status: 'authenticated' });
    const fetchMock = route({ 'GET /api/knowledge/documents': () => jsonResponse([doc()]) });
    renderWithProviders(<KnowledgePage />);
    expect(await screen.findByText('CNC Spindle Vibration Inspection')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Upload document' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Status filter')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/knowledge/documents');
  });

  it('supervisors filter by status and see detail with chunks, pages and ingestion log; approve is blocked for own uploads', async () => {
    useAuthStore.setState({ user: { ...supervisor, id: 'u-up' }, token: 't', status: 'authenticated' });
    const fetchMock = route({
      'GET /api/knowledge/documents': () => jsonResponse([review]),
      'GET /api/knowledge/documents/d2': () => jsonResponse(detail(review)),
    });
    renderWithProviders(<KnowledgePage />);
    await screen.findByText('Press manual');
    await userEvent.selectOptions(screen.getByLabelText('Status filter'), 'NEEDS_REVIEW');
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u).includes('status=NEEDS_REVIEW'))).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: /^TST-1 Press manual$/ }));
    const aside = await screen.findByLabelText('Document detail');
    expect(await within(aside).findByText('2. Parts > 2.1 Seals')).toBeInTheDocument();
    expect(within(aside).getByText(/p\. 2–3/)).toBeInTheDocument();
    expect(within(aside).getByText('ingestion_completed')).toBeInTheDocument();
    expect(within(aside).getByRole('button', { name: 'Approve' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Upload document' })).toBeEnabled();
  });

  it('a different supervisor can approve (POST /approve)', async () => {
    useAuthStore.setState({ user: supervisor, token: 't', status: 'authenticated' });
    const approved = { ...detail(review), status: 'APPROVED' as const };
    const fetchMock = route({
      'GET /api/knowledge/documents': () => jsonResponse([review]),
      'GET /api/knowledge/documents/d2': () => jsonResponse(detail(review)),
      'POST /api/knowledge/documents/d2/approve': () => jsonResponse(approved),
    });
    renderWithProviders(<KnowledgePage />);
    await userEvent.click(await screen.findByRole('button', { name: /^TST-1 Press manual$/ }));
    const btn = await within(await screen.findByLabelText('Document detail')).findByRole('button', { name: 'Approve' });
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u).endsWith('/d2/approve') && (i as RequestInit).method === 'POST')).toBe(true));
  });

  it('test query panel shows mode, reason and citations with page ranges', async () => {
    useAuthStore.setState({ user: operator, token: 't', status: 'authenticated' });
    const resp: KnowledgeQueryResponse = {
      query: 'spindle', mode: 'KEYWORD_ONLY', modeReason: 'NOT_CONFIGURED', embeddingModel: null, semanticThreshold: null, found: true, filtersApplied: {},
      results: [{ chunkId: 'c9', sopCode: 'SOP-CNC-014', title: 'CNC', version: '3.2', section: '5. Spindle Bearing Inspection', headingPath: '5. Spindle Bearing Inspection',
        page: 2, pageEnd: 3, documentType: 'MAINTENANCE_SOP', excerpt: 'Check runout.', score: 0.81, keywordScore: 0.81, semanticScore: null }],
    };
    const fetchMock = route({ 'GET /api/knowledge/documents': () => jsonResponse([]), 'POST /api/knowledge/search': () => jsonResponse(resp) });
    renderWithProviders(<KnowledgePage />);
    await userEvent.click(screen.getByRole('tab', { name: 'Test query' }));
    await userEvent.type(screen.getByLabelText('Test query'), 'spindle');
    await userEvent.click(screen.getByRole('button', { name: /Run query/ }));
    const out = await screen.findByLabelText('Query result');
    expect(within(out).getByText('Mode: Keyword only')).toBeInTheDocument();
    expect(within(out).getByText('Reason: NOT_CONFIGURED')).toBeInTheDocument();
    expect(within(out).getByText('pages 2–3')).toBeInTheDocument();
    expect(within(out).getByText('5. Spindle Bearing Inspection')).toBeInTheDocument();
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/knowledge/search'))!;
    expect(JSON.parse((call[1] as RequestInit).body as string)).toMatchObject({ query: 'spindle' });
  });

  it('upload dialog posts multipart form data and reports a duplicate', async () => {
    useAuthStore.setState({ user: supervisor, token: 't', status: 'authenticated' });
    route({ 'GET /api/knowledge/documents': () => jsonResponse([]) });
    const upload = vi.fn().mockResolvedValue(jsonResponse({ error: { code: 'DOCUMENT_DUPLICATE', message: 'An identical file was already uploaded.' } }, 409));
    vi.stubGlobal('fetch', upload);
    renderWithProviders(<KnowledgePage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload document' }));
    const dialog = await screen.findByRole('dialog');
    const file = new File(['## 1. Scope\nText'], 'press.md', { type: 'text/markdown' });
    await userEvent.upload(within(dialog).getByLabelText(/^File/), file);
    await userEvent.type(within(dialog).getByLabelText('Title'), 'Press');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Upload' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('An identical file was already uploaded.');
    const [url, init] = upload.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/knowledge/documents');
    expect(init.body).toBeInstanceOf(FormData);
    const form = init.body as FormData;
    expect((form.get('file') as File).name).toBe('press.md');
    expect(JSON.parse(form.get('metadata') as string)).toMatchObject({ title: 'Press', documentType: 'MAINTENANCE_SOP' });
  });

  it('rejects an oversized or unsupported file before uploading', async () => {
    useAuthStore.setState({ user: supervisor, token: 't', status: 'authenticated' });
    route({ 'GET /api/knowledge/documents': () => jsonResponse([]) });
    renderWithProviders(<KnowledgePage />);
    await userEvent.click(await screen.findByRole('button', { name: 'Upload document' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.upload(within(dialog).getByLabelText(/^File/), new File(['x'], 'virus.exe'), { applyAccept: false });
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Only PDF, DOCX and Markdown');
    expect(within(dialog).getByRole('button', { name: 'Upload' })).toBeDisabled();
  });
});
