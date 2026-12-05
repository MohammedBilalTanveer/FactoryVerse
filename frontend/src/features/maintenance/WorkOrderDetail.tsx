import { clsx } from 'clsx';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuditEntry, User, WorkOrder, WorkOrderDetail as WorkOrderDetailT } from '@/types/contracts';
import { useWorkOrderDetail } from '@/hooks/queries';
import { useCancelWorkOrder, useCommitWorkOrder, useProgressWorkOrder } from '@/hooks/mutations';
import { useAuthStore } from '@/store/authStore';
import { can, ROLE_LABEL } from '@/utils/roles';
import { formatDateTime, humanize } from '@/utils/format';
import { PRIORITY_META, WORK_ORDER_STATUS_META } from '@/utils/status';
import { Dialog } from '@/components/ui/Dialog';
import { Button, Chip, ErrorState, Field, InlineError, SectionTitle, SkeletonRows, Tag, Textarea, focusRing } from '@/components/ui/primitives';
import { SopViewer, type SopTarget } from '@/features/assets/SopViewer';
import { ApprovalRequirement, AssetTitle, CitationList, HistoryEvidence, PartsList, PriorityBlock, ReadBack, TelemetryEvidence } from './EvidenceBlocks';
import { WorkflowTimeline } from './WorkflowTimeline';

function who(u: User | null | undefined) {
  return u ? `${u.displayName} (${ROLE_LABEL[u.role] ?? u.role})` : '—';
}

export function AuditTrail({ entries }: { entries: AuditEntry[] }) {
  if (!entries.length) return <p className="text-[13px] text-graphite-400">No audit entries.</p>;
  return (
    <ol className="space-y-1">
      {entries.map((a) => (
        <li key={a.id} className="rounded-md border border-graphite-700 bg-graphite-850 px-2 py-1 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-graphite-100">{a.action}</span>
            <span className="text-graphite-400 tabular-nums">{formatDateTime(a.createdAt)}</span>
          </div>
          <div className="text-graphite-400">
            {a.actor ? a.actor.displayName : 'system'}
            {a.actorRole && ` · ${a.actorRole}`}
            {(a.before as { status?: string } | null)?.status && (a.after as { status?: string } | null)?.status && (
              <span>
                {' '}
                · {(a.before as { status: string }).status} → {(a.after as { status: string }).status}
              </span>
            )}
          </div>
          {a.requestId && <div className="font-mono text-[11px] text-graphite-400">request {a.requestId}</div>}
        </li>
      ))}
    </ol>
  );
}

/** Full evidence view shared by work-order detail and approval review. */
export function WorkOrderEvidenceSections({ wo, extraTop }: { wo: WorkOrder; extraTop?: ReactNode }) {
  const [sop, setSop] = useState<SopTarget | null>(null);
  return (
    <div className="space-y-4">
      {extraTop}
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
          <PartsList parts={wo.requiredParts} />
        </div>
      </div>
      <TelemetryEvidence metrics={wo.evidence.telemetry} />
      <HistoryEvidence wo={wo} />
      <SopViewer target={sop} onClose={() => setSop(null)} />
    </div>
  );
}

export function PeopleAndTimes({ wo }: { wo: WorkOrder }) {
  const rows: [string, ReactNode][] = [
    ['Requested by', who(wo.createdBy)],
    ['Created', formatDateTime(wo.createdAt)],
    ['Confirmed by', wo.confirmedBy ? `${who(wo.confirmedBy)} · ${humanize(wo.confirmationMethod)} · ${formatDateTime(wo.confirmedAt)}` : '—'],
    ['Approved by', wo.approvedBy ? `${who(wo.approvedBy)} · ${formatDateTime(wo.approvedAt)}` : '—'],
    ['Committed', formatDateTime(wo.committedAt)],
    ['Session', wo.sessionId ? <span className="font-mono">{wo.sessionId}</span> : '—'],
    ['Language', wo.sourceLanguage ?? '—'],
    ['Team', wo.assignedTeam ?? '—'],
  ];
  if (wo.rejectedBy) rows.push(['Rejected by', `${who(wo.rejectedBy)}: ${wo.rejectionReason ?? ''}`]);
  if (wo.cancelledReason) rows.push(['Cancelled', wo.cancelledReason]);
  return (
    <dl className="grid grid-cols-[110px_1fr] gap-x-2 gap-y-1 text-[13px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-graphite-400">{k}</dt>
          <dd className="min-w-0 break-words text-graphite-200">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Actions({ wo }: { wo: WorkOrderDetailT }) {
  const user = useAuthStore((s) => s.user);
  const progress = useProgressWorkOrder();
  const commit = useCommitWorkOrder();
  const cancel = useCancelWorkOrder();
  const [completing, setCompleting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const role = user?.role;
  const canProgress = can(role, 'progressWorkOrder');
  const canCancel = (wo.status === 'AWAITING_WORKER_CONFIRMATION' || wo.status === 'PENDING_SUPERVISOR_APPROVAL') && (wo.createdBy.id === user?.id || can(role, 'approve'));

  const buttons: ReactNode[] = [];
  if (wo.status === 'CREATED' && canProgress)
    buttons.push(
      <Button key="start" variant="primary" size="sm" loading={progress.isPending} onClick={() => progress.mutate({ id: wo.id, status: 'IN_PROGRESS' })}>
        Start work
      </Button>,
    );
  if (wo.status === 'IN_PROGRESS' && canProgress)
    buttons.push(
      <Button key="complete" variant="success" size="sm" onClick={() => setCompleting(true)}>
        Complete…
      </Button>,
    );
  if (wo.status === 'APPROVED' && can(role, 'commitApproved'))
    buttons.push(
      <Button key="commit" size="sm" loading={commit.isPending} onClick={() => commit.mutate(wo.id)}>
        Commit approved order
      </Button>,
    );
  if (canCancel)
    buttons.push(
      <Button key="cancel" variant="danger" size="sm" onClick={() => setCancelling(true)}>
        Cancel request…
      </Button>,
    );

  const hint =
    (wo.status === 'CREATED' || wo.status === 'IN_PROGRESS') && !canProgress
      ? 'Only technicians, supervisors and managers can start or complete work orders.'
      : null;

  if (!buttons.length && !hint) return null;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">{buttons}</div>
      {hint && <p className="text-[12px] text-graphite-400">{hint}</p>}
      {progress.isError && !completing && <InlineError error={progress.error} />}
      {commit.isError && <InlineError error={commit.error} />}
      <Dialog
        open={completing}
        onClose={() => setCompleting(false)}
        title={`Complete ${wo.workOrderNumber ?? wo.requestNumber}`}
        description="Writes a maintenance record for this asset."
        width="sm"
        footer={
          <>
            <Button onClick={() => setCompleting(false)}>Cancel</Button>
            <Button
              variant="success"
              loading={progress.isPending}
              onClick={() =>
                progress.mutate({ id: wo.id, status: 'COMPLETED', notes: notes.trim() || undefined }, { onSuccess: () => setCompleting(false) })
              }
            >
              Mark completed
            </Button>
          </>
        }
      >
        <Field label="Completion notes" htmlFor="complete-notes" hint="What was done, parts used, readings after the fix.">
          <Textarea id="complete-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {progress.isError && <div className="mt-2"><InlineError error={progress.error} /></div>}
      </Dialog>
      <Dialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={`Cancel ${wo.requestNumber}`}
        description="No work order will be created."
        width="sm"
        footer={
          <>
            <Button onClick={() => setCancelling(false)}>Keep request</Button>
            <Button
              variant="danger"
              disabled={reason.trim().length < 3}
              loading={cancel.isPending}
              onClick={() => cancel.mutate({ id: wo.id, reason: reason.trim() }, { onSuccess: () => setCancelling(false) })}
            >
              Cancel request
            </Button>
          </>
        }
      >
        <Field label="Reason (required)" htmlFor="cancel-reason">
          <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {cancel.isError && <div className="mt-2"><InlineError error={cancel.error} /></div>}
      </Dialog>
    </div>
  );
}

export function WorkOrderDetailPanel({ id }: { id: string }) {
  const q = useWorkOrderDetail(id);
  if (q.isPending) return <SkeletonRows rows={8} className="p-3" />;
  if (q.isError) return <ErrorState className="m-3" error={q.error} onRetry={() => void q.refetch()} />;
  const wo = q.data;
  const st = WORK_ORDER_STATUS_META[wo.status];
  return (
    <div className="space-y-4 p-3">
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {wo.workOrderNumber ? <Tag className="text-status-ok">{wo.workOrderNumber}</Tag> : <span className="text-[12px] text-graphite-400">No work order number (not committed)</span>}
          <Tag>{wo.requestNumber}</Tag>
          <Chip tone={st.tone}>{st.label}</Chip>
          <Chip tone={PRIORITY_META[wo.priority].tone}>{PRIORITY_META[wo.priority].label}</Chip>
        </div>
        <Link to={`/assets/${encodeURIComponent(wo.assetId)}`} className={clsx('block rounded-md hover:underline', focusRing)}>
          <AssetTitle name={wo.assetName} tag={wo.assetId} />
        </Link>
      </header>
      <WorkflowTimeline wo={wo} />
      <Actions wo={wo} />
      <WorkOrderEvidenceSections wo={wo} />
      <section>
        <SectionTitle>People & times</SectionTitle>
        <div className="mt-1">
          <PeopleAndTimes wo={wo} />
        </div>
      </section>
      <section>
        <SectionTitle>Approvals</SectionTitle>
        {wo.approvals.length === 0 ? (
          <p className="mt-1 text-[13px] text-graphite-400">No approval decisions.</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {wo.approvals.map((a) => (
              <li key={a.id} className="text-[13px] text-graphite-200">
                <Chip tone={a.decision === 'APPROVED' ? 'ok' : 'crit'}>{humanize(a.decision)}</Chip> {who(a.approver)} · {formatDateTime(a.createdAt)}
                {a.reason && <span className="text-graphite-400"> — {a.reason}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <SectionTitle>Audit trail</SectionTitle>
        <div className="mt-1">
          <AuditTrail entries={wo.audit} />
        </div>
      </section>
    </div>
  );
}
