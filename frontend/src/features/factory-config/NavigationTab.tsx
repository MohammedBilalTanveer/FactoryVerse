/** Non-canvas route-graph editor: candidate generation with review, node/edge tables, manual edge form. */
import { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { Button, Field, Select } from '@/components/ui/primitives';
import { toast } from '@/store/toastStore';
import { EDGE_TYPES, edgeId, navEdges, navNodes, suggestNavigation, type NavSuggestion } from './nav';
import { sameRef, type Ref } from './model';
import { useStudio } from './studio';

export function NavigationTab() {
  const { doc, buildingId, floorId, state, dispatch, readOnly, setFloorId, connectNodes } = useStudio();
  const [suggestion, setSuggestion] = useState<NavSuggestion | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const nodes = useMemo(() => navNodes(doc).filter((n) => !floorId || n.floorId === floorId || n.floorId == null), [doc, floorId]);
  const nodeIds = new Set(nodes.map((n) => n.id));
  const edges = useMemo(() => navEdges(doc).filter((e) => nodeIds.has(e.from) || nodeIds.has(e.to)), [doc, nodes]); // eslint-disable-line react-hooks/exhaustive-deps
  const isSel = (r: Ref) => state.selection.some((s) => sameRef(s, r));
  const pick = (r: Ref, floor?: string | null) => {
    if (floor) setFloorId(floor);
    dispatch({ type: 'select', refs: [r] });
  };

  return (
    <div className="space-y-3 p-3 text-[13px]" data-testid="navigation-tab">
      {!readOnly && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setSuggestion(suggestNavigation(doc, buildingId))} data-testid="generate-nav">Generate candidate graph</Button>
            <span className="text-graphite-400">Proposes landings, room/door nodes and links for this building. Nothing changes until you apply it.</span>
          </div>
          {suggestion && (
            <div className="rounded border border-graphite-700 p-2" data-testid="nav-suggestion">
              <p className="font-medium text-graphite-100">{suggestion.nodes.length} new node(s) · {suggestion.edges.length} new edge(s)</p>
              {suggestion.nodes.length + suggestion.edges.length === 0 && <p className="text-graphite-400">The graph already covers everything this helper can derive.</p>}
              <ul className="max-h-24 overflow-y-auto font-mono text-[12px] text-graphite-300">
                {suggestion.nodes.map((n) => <li key={n.id}>+ node {n.id} ({n.kind}{n.floorId ? `, ${n.floorId}` : ', site ground'})</li>)}
                {suggestion.edges.map((e) => <li key={edgeId(e)}>+ edge {edgeId(e)} ({e.type})</li>)}
              </ul>
              {suggestion.notes.map((n) => <p key={n} className="text-status-warn">⚠ {n}</p>)}
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="primary" disabled={suggestion.nodes.length + suggestion.edges.length === 0} onClick={() => { dispatch({ type: 'applyNavigation', suggestion }); toast({ tone: 'ok', title: 'Navigation graph updated', body: 'Review it on the plan, then save and validate.' }); setSuggestion(null); }} data-testid="apply-nav">Apply to draft</Button>
                <Button size="sm" onClick={() => setSuggestion(null)}>Discard</Button>
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Edge from" htmlFor="nav-from"><Select id="nav-from" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44"><option value="">—</option>{nodes.map((n) => <option key={n.id} value={n.id}>{n.id}</option>)}</Select></Field>
            <Field label="Edge to" htmlFor="nav-to"><Select id="nav-to" value={to} onChange={(e) => setTo(e.target.value)} className="w-44"><option value="">—</option>{nodes.map((n) => <option key={n.id} value={n.id}>{n.id}</option>)}</Select></Field>
            <Button size="sm" disabled={!from || !to || from === to} onClick={() => { if (connectNodes(from, to)) { setFrom(''); setTo(''); } }}>Connect</Button>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <table className="w-full" aria-label="Route nodes">
          <thead><tr className="text-left text-graphite-400"><th>Node</th><th>Kind</th><th>X</th><th>Z</th><th /></tr></thead>
          <tbody>
            {nodes.map((n) => (
              <tr key={n.id} className={clsx('border-t border-graphite-800', isSel({ type: 'node', id: n.id }) && 'bg-graphite-800')}>
                <td><button type="button" className="font-mono text-accent-400" onClick={() => pick({ type: 'node', id: n.id }, n.floorId)}>{n.id}</button></td>
                <td className="text-graphite-300">{n.kind}</td>
                <td>{n.position.x}</td>
                <td>{n.position.z}</td>
                <td>{!readOnly && <Button size="sm" variant="ghost" aria-label={`Delete node ${n.id}`} onClick={() => dispatch({ type: 'removeNode', id: n.id })}>✕</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="w-full" aria-label="Route edges">
          <thead><tr className="text-left text-graphite-400"><th>Edge</th><th>Type</th><th /></tr></thead>
          <tbody>
            {edges.map((e) => (
              <tr key={edgeId(e)} className={clsx('border-t border-graphite-800', isSel({ type: 'edge', id: edgeId(e) }) && 'bg-graphite-800')}>
                <td><button type="button" className="font-mono text-accent-400" onClick={() => pick({ type: 'edge', id: edgeId(e) }, nodes.find((n) => n.id === e.from)?.floorId)}>{edgeId(e)}</button></td>
                <td className="text-graphite-300">{e.type ?? 'WALK'}{EDGE_TYPES.length ? '' : ''}</td>
                <td>{!readOnly && <Button size="sm" variant="ghost" aria-label={`Delete edge ${edgeId(e)}`} onClick={() => dispatch({ type: 'removeEdge', id: edgeId(e) })}>✕</Button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
