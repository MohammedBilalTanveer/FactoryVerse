/**
 * Manual fallback for the voice workflow:
 * 1) POST /api/fault-reports  2) gather approved SOP citations + parts  3) POST /api/work-orders/proposals.
 * The resulting proposal opens in the proposal card for explicit confirmation.
 * Priority and the approval requirement are computed by the backend, never here.
 */
import { clsx } from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { useOptionalVoice } from '@/features/voice-ui/VoiceProvider';
import { Link } from 'react-router-dom';
import type {
  ActionType,
  Asset,
  AssetDetail,
  Citation,
  CreateFaultReportResponse,
  FaultCategory,
  InventoryCheck,
  WorkOrder,
} from '@/types/contracts';
import { TERMINAL_WORK_ORDER_STATUSES } from '@/types/contracts';
import { useCreateFaultReport, useCreateProposal } from '@/hooks/mutations';
import { useInventoryCheck, useKnowledgeSearch } from '@/hooks/queries';
import { isApiError } from '@/services/apiClient';
import { useWorkflowStore } from '@/store/workflowStore';
import { useFactoryStore } from '@/store/factoryStore';
import { toast } from '@/store/toastStore';
import { humanize } from '@/utils/format';
import { FAULT_REPORT_STATUS_META, STOCK_META, TONE_TEXT, WORK_ORDER_STATUS_META } from '@/utils/status';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Chip, ErrorState, Field, InlineError, Input, SectionTitle, Select, SkeletonRows, Tag, Textarea } from '@/components/ui/primitives';

export const FAULT_CATEGORIES: FaultCategory[] = ['VIBRATION', 'OVERHEATING', 'NOISE', 'PRESSURE', 'STOPPAGE', 'LEAK', 'ELECTRICAL', 'QUALITY_DEFECT', 'OTHER'];
export const ACTION_TYPES: ActionType[] = ['INSPECTION', 'REPAIR', 'PART_REPLACEMENT', 'CALIBRATION', 'LUBRICATION', 'CLEANING'];

function FaultStep({ asset, onDone }: { asset: Asset; onDone: (r: CreateFaultReportResponse) => void }) {
  const create = useCreateFaultReport();
  const [symptom, setSymptom] = useState('');
  const [category, setCategory] = useState<FaultCategory | ''>('');
  const [severity, setSeverity] = useState('');
  const [language, setLanguage] = useState('en-IN');
  const valid = symptom.trim().length >= 3;
  return (
    <form
      id="fault-step"
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        create.mutate(
          {
            assetId: asset.assetId,
            symptom: symptom.trim(),
            faultCategory: category || undefined,
            severityHint: severity || undefined,
            sourceLanguage: language,
            channel: 'UI',
          },
          { onSuccess: onDone },
        );
      }}
    >
      <Field label="What is wrong? (symptom)" htmlFor="fr-symptom" hint="Describe what you see, hear or measure. At least 3 characters.">
        <Textarea id="fr-symptom" value={symptom} onChange={(e) => setSymptom(e.target.value)} placeholder="e.g. Spindle vibration much higher than usual during roughing" required />
      </Field>
      <div className="grid grid-cols-3 gap-2">
        <Field label="Fault category" htmlFor="fr-cat" hint="Leave blank to let the backend classify">
          <Select id="fr-cat" value={category} onChange={(e) => setCategory(e.target.value as FaultCategory | '')}>
            <option value="">Classify automatically</option>
            {FAULT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {humanize(c)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Severity (your estimate)" htmlFor="fr-sev">
          <Select id="fr-sev" value={severity} onChange={(e) => setSeverity(e.target.value)}>
            <option value="">Not sure</option>
            <option value="LOW">Minor</option>
            <option value="MEDIUM">Moderate</option>
            <option value="HIGH">Severe</option>
          </Select>
        </Field>
        <Field label="Language of report" htmlFor="fr-lang">
          <Select id="fr-lang" value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="en-IN">English (India)</option>
            <option value="kn-IN">Kannada-English</option>
            <option value="hi-IN">Hindi-English</option>
          </Select>
        </Field>
      </div>
      {create.isError && <ErrorState compact error={create.error} title="Fault report was not saved" />}
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={!valid} loading={create.isPending}>
          Submit fault report
        </Button>
      </div>
    </form>
  );
}

function ProposalStep({ asset, report, onCreated }: { asset: AssetDetail | Asset; report: CreateFaultReportResponse; onCreated: (wo: WorkOrder, parts: InventoryCheck['parts'] | null) => void }) {
  const fr = report.faultReport;
  const search = useKnowledgeSearch({ query: fr.symptom, assetId: asset.assetId, faultCategory: fr.faultCategory, topK: 4 });
  const check = useInventoryCheck(asset.assetId, fr.faultCategory);
  const propose = useCreateProposal();
  const [selectedChunks, setSelectedChunks] = useState<string[] | null>(null);
  const [selectedParts, setSelectedParts] = useState<Record<string, number>>({});
  const [diagnosis, setDiagnosis] = useState(`Suspected ${humanize(fr.faultCategory).toLowerCase()} issue — to be verified on inspection`);
  const [action, setAction] = useState('');
  const [actionType, setActionType] = useState<ActionType>('INSPECTION');

  const results = useMemo(() => search.data?.results ?? [], [search.data]);
  const chunks = selectedChunks ?? (results[0] ? [results[0].chunkId] : []);
  useEffect(() => {
    if (!action && results[0]) setAction(`Inspect ${asset.name} following ${results[0].sopCode} v${results[0].version}, ${results[0].section}.`);
  }, [results, action, asset.name]);

  const chosen: Citation[] = results.filter((c) => chunks.includes(c.chunkId));
  const openWos = report.openWorkOrders.filter((w) => !TERMINAL_WORK_ORDER_STATUSES.includes(w.status));
  const duplicateErr = isApiError(propose.error) && propose.error.code === 'DUPLICATE_OPEN_WORK_ORDER' ? propose.error : null;
  const existing = duplicateErr?.details?.existingWorkOrder as WorkOrder | undefined;
  const valid = diagnosis.trim().length >= 3 && action.trim().length >= 3;

  const submit = () =>
    propose.mutate(
      {
        assetId: asset.assetId,
        faultReportId: fr.id,
        symptom: fr.symptom,
        faultCategory: fr.faultCategory,
        diagnosisNote: diagnosis.trim(),
        proposedAction: action.trim(),
        actionType,
        sopReferences: chosen.map((c) => ({ sopCode: c.sopCode, version: c.version, title: c.title, section: c.section, page: c.page, chunkId: c.chunkId })),
        requiredParts: Object.entries(selectedParts).map(([partNumber, quantity]) => ({ partNumber, quantity })),
        evidence: { citations: chosen, telemetry: 'latestTelemetry' in asset ? asset.latestTelemetry : [] },
        sourceLanguage: fr.sourceLanguage ?? undefined,
      },
      { onSuccess: (wo) => onCreated(wo, check.data?.parts ?? null) },
    );

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-graphite-700 bg-graphite-850 px-3 py-2 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-graphite-400">Fault report</span>
          <Tag>{fr.reportNumber}</Tag>
          <Chip tone={FAULT_REPORT_STATUS_META[fr.status].tone}>{FAULT_REPORT_STATUS_META[fr.status].label}</Chip>
          <Tag mono={false}>{humanize(fr.faultCategory)}</Tag>
        </div>
        {report.duplicateOf && (
          <p className="mt-1 text-status-warn">
            Possible duplicate of {report.duplicateOf.reportNumber} ({report.duplicateOf.symptom}) reported by {report.duplicateOf.reportedBy.displayName}.
          </p>
        )}
        {openWos.length > 0 && (
          <div className="mt-1">
            <p className="text-graphite-300">Open work orders on this asset:</p>
            <ul className="mt-0.5 space-y-0.5">
              {openWos.map((w) => (
                <li key={w.id} className="flex items-center gap-2">
                  <Link to={`/maintenance?wo=${w.id}`} className="font-mono text-accent-400 hover:underline">
                    {w.workOrderNumber ?? w.requestNumber}
                  </Link>
                  <span className="text-graphite-400">{humanize(w.faultCategory)}</span>
                  <Chip tone={WORK_ORDER_STATUS_META[w.status].tone}>{WORK_ORDER_STATUS_META[w.status].label}</Chip>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <section>
        <SectionTitle right={search.data ? <span className="text-[11px] text-graphite-400">{search.data.mode === 'HYBRID' ? 'Hybrid retrieval' : 'Keyword retrieval'}</span> : undefined}>
          Approved SOP citations
        </SectionTitle>
        <div className="mt-1.5">
          {search.isPending && <SkeletonRows rows={2} />}
          {search.isError && <ErrorState compact error={search.error} onRetry={() => void search.refetch()} />}
          {search.data && !search.data.found && <p className="text-[13px] text-status-warn">No approved SOP was found for this issue. The request can still be proposed without a citation.</p>}
          <ul className="space-y-1">
            {results.map((c) => (
              <li key={c.chunkId}>
                <label className="flex cursor-pointer gap-2 rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1.5 hover:border-graphite-500">
                  <input
                    type="checkbox"
                    className="mt-0.5 accent-accent-500"
                    checked={chunks.includes(c.chunkId)}
                    onChange={(e) => setSelectedChunks(e.target.checked ? [...chunks, c.chunkId] : chunks.filter((x) => x !== c.chunkId))}
                  />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5 text-[12px]">
                      <span className="font-mono font-semibold text-graphite-100">{c.sopCode}</span>
                      <Tag>v{c.version}</Tag>
                      <span className="text-graphite-300">{c.section}</span>
                      {c.page !== null && <span className="text-graphite-400">p. {c.page}</span>}
                    </span>
                    <span className="mt-0.5 line-clamp-2 block text-[13px] text-graphite-300 italic">{c.excerpt}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section>
        <SectionTitle>Spare parts (inventory check)</SectionTitle>
        <div className="mt-1.5">
          {check.isPending && <SkeletonRows rows={2} />}
          {check.isError && <ErrorState compact error={check.error} onRetry={() => void check.refetch()} />}
          {check.data?.parts.length === 0 && <p className="text-[13px] text-graphite-400">No parts listed for this fault category.</p>}
          <ul className="space-y-1">
            {check.data?.parts.map(({ part, recommendedQuantity, sufficient, alternatives }) => {
              const checked = part.partNumber in selectedParts;
              const st = STOCK_META[part.stockStatus];
              return (
                <li key={part.partNumber} className={clsx('rounded-md border px-2 py-1.5', part.stockStatus === 'OUT_OF_STOCK' ? 'border-status-crit/50' : 'border-graphite-700', 'bg-graphite-850')}>
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Require ${part.name}`}
                      className="accent-accent-500"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedParts((s) => {
                          const n = { ...s };
                          if (e.target.checked) n[part.partNumber] = recommendedQuantity;
                          else delete n[part.partNumber];
                          return n;
                        })
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] text-graphite-100">{part.name}</p>
                      <p className="font-mono text-[12px] text-graphite-400">
                        {part.partNumber} · {part.location.label}
                      </p>
                    </div>
                    <Chip tone={st.tone}>{st.label}</Chip>
                    <span className="w-16 text-right text-[12px] text-graphite-400 tabular-nums">{part.quantityAvailable} avail.</span>
                    {checked && (
                      <Input
                        type="number"
                        min={1}
                        aria-label={`Quantity of ${part.name}`}
                        className="h-7 w-14"
                        value={selectedParts[part.partNumber]}
                        onChange={(e) => setSelectedParts((s) => ({ ...s, [part.partNumber]: Math.max(1, Number(e.target.value) || 1) }))}
                      />
                    )}
                  </div>
                  {!sufficient && <p className="mt-0.5 text-[12px] text-status-crit">Insufficient stock for the recommended quantity ({recommendedQuantity}).</p>}
                  {alternatives.map((alt) => (
                    <p key={alt.partNumber} className="mt-0.5 text-[12px] text-graphite-300">
                      Approved alternative: <span className="font-mono">{alt.partNumber}</span> {alt.name} ·{' '}
                      <span className={TONE_TEXT[STOCK_META[alt.stockStatus].tone]}>{STOCK_META[alt.stockStatus].label} ({alt.quantityAvailable})</span>
                    </p>
                  ))}
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <section className="grid grid-cols-3 gap-2">
        <Field label="Suspected diagnosis" htmlFor="pr-diag" className="col-span-3" hint='Keep the wording "suspected": nothing is confirmed until inspection.'>
          <Input id="pr-diag" value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} />
        </Field>
        <Field label="Proposed action" htmlFor="pr-action" className="col-span-2">
          <Textarea id="pr-action" value={action} onChange={(e) => setAction(e.target.value)} className="min-h-14" />
        </Field>
        <Field label="Action type" htmlFor="pr-type">
          <Select id="pr-type" value={actionType} onChange={(e) => setActionType(e.target.value as ActionType)}>
            {ACTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </Select>
        </Field>
      </section>
      <p className="text-[12px] text-graphite-400">Priority and the supervisor-approval requirement are computed by the backend when the proposal is created.</p>

      {existing ? (
        <div role="alert" className="rounded-md border border-status-warn/50 bg-status-warn/5 px-3 py-2 text-[13px] text-graphite-200">
          An open work order already exists for this asset and fault category:{' '}
          <Link to={`/maintenance?wo=${existing.id}`} className="font-mono text-accent-400 hover:underline">
            {existing.workOrderNumber ?? existing.requestNumber}
          </Link>{' '}
          ({WORK_ORDER_STATUS_META[existing.status]?.label ?? existing.status}). No new request was created.
        </div>
      ) : (
        propose.isError && <InlineError error={propose.error} />
      )}
      <div className="flex justify-end">
        <Button variant="primary" onClick={submit} disabled={!valid} loading={propose.isPending}>
          Create proposal for review
        </Button>
      </div>
    </div>
  );
}

export function ReportFaultDialog({ asset, open, onClose }: { asset: AssetDetail | Asset; open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<CreateFaultReportResponse | null>(null);
  const voice = useOptionalVoice();
  // The modal owns the keyboard and focus: release a held microphone so the dock never shows a stale "Listening".
  useEffect(() => {
    if (open) voice?.stopCapture();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) setReport(null);
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      width="lg"
      title={`Report a fault · ${asset.name}`}
      description={
        <>
          <span className="font-mono">{asset.assetId}</span> · {report ? 'Step 2 of 2: build the maintenance proposal' : 'Step 1 of 2: describe the problem'}
        </>
      }
    >
      {!report ? (
        <FaultStep asset={asset} onDone={setReport} />
      ) : (
        <ProposalStep
          asset={asset}
          report={report}
          onCreated={(wo, parts) => {
            useWorkflowStore.getState().setProposal(wo, 'manual', {
              telemetry: null,
              history: null,
              citations: wo.evidence.citations,
              parts,
            });
            useFactoryStore.getState().setDrawerTab('request');
            toast({ tone: 'info', title: `Proposal ${wo.requestNumber} ready`, body: 'Review and confirm it in the request card.' });
            onClose();
          }}
        />
      )}
    </Dialog>
  );
}
