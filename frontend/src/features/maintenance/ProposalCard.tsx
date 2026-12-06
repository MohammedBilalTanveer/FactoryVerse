/**
 * Proposal / confirmation card for a work order in AWAITING_WORKER_CONFIRMATION.
 * Shown for voice proposals (workflow.update) and the manual fault form.
 * Status shown here only ever comes from the backend: the confirm/cancel responses and
 * factory events patching the cached work order. No optimistic transitions.
 */
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import { useState } from 'react';
import type { WorkOrder } from '@/types/contracts';
import type { ProposalEntry, SupersededEntry } from '@/store/workflowStore';
import { useWorkflowStore } from '@/store/workflowStore';
import { workOrderApi } from '@/services/endpoints';
import { qk } from '@/services/queryKeys';
import { useCancelWorkOrder, useConfirmWorkOrder } from '@/hooks/mutations';
import { useNow } from '@/hooks/useNow';
import { formatCountdown, isExpired } from '@/utils/format';
import { WORK_ORDER_STATUS_META } from '@/utils/status';
import { Button, Chip, IconButton, InlineError, SectionTitle, Tag } from '@/components/ui/primitives';
import { IconClose } from '@/components/ui/icons';
import { SopViewer, type SopTarget } from '@/features/assets/SopViewer';
import {
  ApprovalRequirement,
  AssetTitle,
  CitationList,
  HistoryEvidence,
  PartsList,
  PriorityBlock,
  ReadBack,
  TelemetryEvidence,
} from './EvidenceBlocks';
import { WorkflowTimeline } from './WorkflowTimeline';

export interface ProposalCardProps {
  entry: ProposalEntry;
  superseded?: SupersededEntry[];
  /** Keep the voice conversation in sync (voice.notifyUiEvent). */
  onConfirmed?: (wo: WorkOrder) => void;
  onCancelled?: (wo: WorkOrder) => void;
  onHide?: () => void;
  className?: string;
}

export function newer(a: WorkOrder | undefined, b: WorkOrder): WorkOrder {
  if (!a) return b;
  return (a.version ?? 0) >= (b.version ?? 0) ? a : b;
}

export function SupersededList({ items }: { items: SupersededEntry[] }) {
  if (!items.length) return null;
  return (
    <ul className="space-y-1" aria-label="Superseded proposals">
      {items.map((s) => (
        <li key={s.workOrderId} className="rounded-md border border-graphite-700 bg-graphite-900 px-2 py-1 text-[13px]">
          <span className="text-graphite-400 line-through decoration-graphite-400">
            {s.requestNumber} · {s.assetName} ({s.assetId})
          </span>
          <span className="ml-1.5 text-graphite-300">
            {s.correctedTo ? (
              <>
                Corrected to <span className="font-medium text-graphite-100">{s.correctedTo.assetName}</span>{' '}
                <span className="font-mono text-graphite-400">({s.correctedTo.assetId})</span>
              </>
            ) : (
              'Superseded'
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function ProposalCard({ entry, superseded = [], onConfirmed, onCancelled, onHide, className }: ProposalCardProps) {
  const { snapshot } = entry;
  const live = useQuery({
    queryKey: qk.workOrderDetail(entry.workOrderId),
    queryFn: () => workOrderApi.get(entry.workOrderId),
    initialData: () => ({ ...snapshot, confirmationToken: undefined, approvals: [], audit: [] }),
    initialDataUpdatedAt: entry.receivedAt,
    staleTime: 30_000,
  });
  const wo = newer(live.data as WorkOrder | undefined, snapshot);
  const now = useNow(1000);
  const confirm = useConfirmWorkOrder();
  const cancel = useCancelWorkOrder();
  const [sop, setSop] = useState<SopTarget | null>(null);

  const awaiting = wo.status === 'AWAITING_WORKER_CONFIRMATION';
  const expiresAt = entry.expiresAt ?? wo.confirmationExpiresAt;
  const expired = isExpired(expiresAt, now);
  const countdown = formatCountdown(expiresAt, now);
  const canConfirm = awaiting && !!entry.token && !expired;
  const statusMeta = WORK_ORDER_STATUS_META[wo.status];

  const doConfirm = () => {
    if (!entry.token) return;
    confirm.mutate(
      { id: wo.id, body: { confirmationToken: entry.token, expectedAssetId: wo.assetId, method: 'UI_BUTTON' } },
      {
        onSuccess: (res) => {
          useWorkflowStore.getState().setProposal(res, entry.source);
          onConfirmed?.(res);
        },
      },
    );
  };
  const doCancel = () =>
    cancel.mutate(
      { id: wo.id, reason: 'Cancelled by worker from the proposal card' },
      {
        onSuccess: (res) => {
          useWorkflowStore.getState().setProposal(res, entry.source);
          onCancelled?.(res);
        },
      },
    );

  return (
    <article className={clsx('flex flex-col gap-3', className)} aria-label={`Maintenance request ${wo.requestNumber}`}>
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] font-semibold tracking-wider text-graphite-400 uppercase">Maintenance request</span>
            <Tag>{wo.requestNumber}</Tag>
            <Chip tone={statusMeta.tone}>{statusMeta.label}</Chip>
            <Tag mono={false}>{entry.source === 'voice' ? 'Voice' : 'Form'}</Tag>
          </div>
          <AssetTitle name={wo.assetName} tag={wo.assetId} className="mt-1" />
        </div>
        {onHide && (
          <IconButton label="Hide request card (does not cancel)" onClick={onHide}>
            <IconClose size={14} />
          </IconButton>
        )}
      </header>

      <SupersededList items={superseded} />

      <WorkflowTimeline wo={wo} />

      {wo.workOrderNumber && (
        <p className="rounded-md border border-status-ok/50 bg-status-ok/10 px-2 py-1.5 text-[13px] text-graphite-100" role="status">
          Work order <span className="font-mono font-semibold text-status-ok">{wo.workOrderNumber}</span> created.
        </p>
      )}
      {wo.status === 'REJECTED' && (
        <p className="rounded-md border border-status-crit/50 bg-status-crit/5 px-2 py-1.5 text-[13px] text-graphite-100" role="status">
          Rejected{wo.rejectedBy ? ` by ${wo.rejectedBy.displayName}` : ''}: {wo.rejectionReason ?? 'no reason given'}
        </p>
      )}

      <ReadBack wo={wo} />
      <PriorityBlock wo={wo} />
      <ApprovalRequirement wo={wo} />

      <div>
        <SectionTitle>SOP citations</SectionTitle>
        <div className="mt-1">
          <CitationList citations={wo.evidence.citations} references={wo.sopReferences} onOpen={setSop} />
        </div>
      </div>

      <div>
        <SectionTitle>Required parts</SectionTitle>
        <div className="mt-1">
          <PartsList parts={wo.requiredParts} inventory={entry.evidence?.parts} />
        </div>
      </div>

      <TelemetryEvidence metrics={wo.evidence.telemetry} />
      <HistoryEvidence wo={wo} />

      {awaiting && (
        <div className="sticky bottom-0 -mx-3 border-t border-graphite-700 bg-graphite-900 px-3 pt-2 pb-1">
          <p className={clsx('mb-1.5 text-[12px] tabular-nums', expired ? 'text-status-crit' : 'text-graphite-400')}>
            {!entry.token
              ? 'This device does not hold the confirmation token for this request. Confirm it from the session that created it.'
              : expired
                ? 'Confirmation expired. Ask the assistant again or re-submit the form to get a fresh proposal.'
                : countdown
                  ? `Confirmation expires in ${countdown}`
                  : 'Confirmation required'}
          </p>
          <div className="flex gap-2">
            <Button variant="primary" className="flex-1" onClick={doConfirm} disabled={!canConfirm || cancel.isPending} loading={confirm.isPending}>
              Confirm request
            </Button>
            <Button variant="danger" onClick={doCancel} disabled={confirm.isPending} loading={cancel.isPending}>
              Cancel
            </Button>
          </div>
          <div className="mt-1.5 space-y-1">
            {confirm.isError && <InlineError error={confirm.error} />}
            {cancel.isError && <InlineError error={cancel.error} />}
          </div>
        </div>
      )}

      <SopViewer target={sop} onClose={() => setSop(null)} />
    </article>
  );
}
