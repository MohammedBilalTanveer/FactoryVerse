import { Button, Segmented } from '@/components/ui/primitives';
import { canRedo, canUndo } from './reducer';
import { useStudio, type Tool } from './studio';

export const TOOLS: { value: Tool; label: string; key: string; title: string }[] = [
  { value: 'select', label: 'Select', key: 'V', title: 'Select / move (V)' },
  { value: 'room', label: 'Room', key: 'R', title: 'Draw room (R)' },
  { value: 'wall', label: 'Wall', key: 'W', title: 'Draw wall (W)' },
  { value: 'door', label: 'Door', key: 'D', title: 'Add door opening to a wall (D)' },
  { value: 'machine', label: 'Machine', key: 'M', title: 'Place machine (M)' },
  { value: 'stairs', label: 'Stairs', key: 'T', title: 'Draw stairs (T)' },
  { value: 'lift', label: 'Lift', key: 'L', title: 'Draw lift (L)' },
  { value: 'node', label: 'Node', key: 'N', title: 'Add route node (N)' },
  { value: 'edge', label: 'Edge', key: 'G', title: 'Connect two route nodes (G)' },
];

export function Toolbar() {
  const { tool, setTool, state, dispatch, readOnly, equipment, machineType, setMachineType, archiveSelection, showNav, setShowNav, edgeFrom } = useStudio();
  const hasSel = state.selection.length > 0;
  return (
    <div className="border-b border-graphite-700 bg-graphite-900/60">
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
        <Segmented
          label="Tool"
          value={tool}
          onChange={(t) => setTool(t)}
          items={TOOLS.filter((t) => !readOnly || t.value === 'select').map((t) => ({ value: t.value, label: `${t.label}`, title: t.title }))}
        />
        <label className="flex items-center gap-1.5 text-[12px] text-graphite-300">
          <input type="checkbox" checked={showNav} onChange={(e) => setShowNav(e.target.checked)} /> Route graph
        </label>
        {!readOnly && (
          <div className="flex items-center gap-1" role="group" aria-label="Edit actions">
            <Button size="sm" onClick={() => dispatch({ type: 'undo' })} disabled={!canUndo(state)} title="Undo (Ctrl+Z)">Undo</Button>
            <Button size="sm" onClick={() => dispatch({ type: 'redo' })} disabled={!canRedo(state)} title="Redo (Ctrl+Y)">Redo</Button>
            <Button size="sm" onClick={() => dispatch({ type: 'duplicate', refs: state.selection })} disabled={!hasSel} title="Duplicate (Ctrl+D)">Duplicate</Button>
            <Button size="sm" variant="danger" onClick={archiveSelection} disabled={!hasSel} title="Archive (Del)">Archive</Button>
          </div>
        )}
      </div>
      {tool === 'edge' && !readOnly && (
        <div className="border-t border-graphite-800 px-3 py-1.5 text-[12px] text-graphite-300" role="status">
          {edgeFrom ? `From ${edgeFrom}: click the second node.` : 'Click a first route node, then a second node on the same floor.'}
        </div>
      )}
      {tool === 'node' && !readOnly && <div className="border-t border-graphite-800 px-3 py-1.5 text-[12px] text-graphite-300" role="status">Click the plan to add a route node (use a doorway for doors).</div>}
      {tool === 'machine' && !readOnly && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-graphite-800 px-3 py-1.5" role="group" aria-label="Machine catalogue">
          <span className="text-[12px] text-graphite-400">Catalogue:</span>
          {equipment.length === 0 && <span className="text-[12px] text-graphite-500">No equipment types loaded.</span>}
          {equipment.map((t) => (
            <button
              key={t.code}
              type="button"
              aria-pressed={machineType === t.code}
              onClick={() => setMachineType(t.code)}
              title={`${t.defaultFootprint.width} × ${t.defaultFootprint.depth} m · model ${t.defaultModelKey}`}
              className={`rounded border px-2 py-0.5 text-[12px] ${machineType === t.code ? 'border-accent-500 bg-accent-600/25 text-graphite-50' : 'border-graphite-600 text-graphite-300 hover:bg-graphite-800'}`}
            >
              {t.label}
            </button>
          ))}
          {machineType ? <span className="text-[12px] text-graphite-400">Click inside a room to place.</span> : <span className="text-[12px] text-status-warn">Pick a type first.</span>}
        </div>
      )}
    </div>
  );
}
