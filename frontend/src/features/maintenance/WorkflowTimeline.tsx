import { clsx } from 'clsx';
import type { WorkOrder } from '@/types/contracts';
import { IconCheck, IconX } from '@/components/ui/icons';

export type StepState = 'done' | 'current' | 'upcoming' | 'skipped' | 'failed';
export interface TimelineStep {
  key: string;
  label: string;
  state: StepState;
  detail?: string;
}

/**
 * Derives the Proposed → Confirmed → Pending approval → Created/Rejected timeline purely from the
 * work order as last returned by the backend (or patched by a factory event). Nothing advances locally.
 */
export function timelineSteps(wo: Pick<WorkOrder, 'status' | 'requiresSupervisorApproval' | 'workOrderNumber'>): TimelineStep[] {
  const needsApproval = wo.requiresSupervisorApproval;
  const approvalUpcoming: StepState = needsApproval ? 'upcoming' : 'skipped';
  const approvalDone: StepState = needsApproval ? 'done' : 'skipped';
  const approvalLabel = needsApproval ? 'Pending approval' : 'Approval not required';
  const final = (state: StepState, label = 'Created', detail?: string): TimelineStep => ({ key: 'final', label, state, detail });

  switch (wo.status) {
    case 'DRAFT':
    case 'AWAITING_WORKER_CONFIRMATION':
      return [
        { key: 'proposed', label: 'Proposed', state: 'current', detail: 'Waiting for your confirmation' },
        { key: 'confirmed', label: 'Confirmed', state: 'upcoming' },
        { key: 'approval', label: approvalLabel, state: approvalUpcoming },
        final('upcoming'),
      ];
    case 'PENDING_SUPERVISOR_APPROVAL':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        { key: 'confirmed', label: 'Confirmed', state: 'done' },
        { key: 'approval', label: 'Pending approval', state: 'current', detail: 'Waiting for a supervisor' },
        final('upcoming'),
      ];
    case 'APPROVED':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        { key: 'confirmed', label: 'Confirmed', state: 'done' },
        { key: 'approval', label: 'Approved', state: 'done' },
        final('current', 'Created', 'Committing…'),
      ];
    case 'CREATED':
    case 'IN_PROGRESS':
    case 'COMPLETED':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        { key: 'confirmed', label: 'Confirmed', state: 'done' },
        { key: 'approval', label: needsApproval ? 'Approved' : approvalLabel, state: approvalDone },
        final('done', 'Created', wo.workOrderNumber ?? undefined),
      ];
    case 'REJECTED':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        { key: 'confirmed', label: 'Confirmed', state: 'done' },
        { key: 'approval', label: 'Reviewed', state: 'done' },
        final('failed', 'Rejected', 'No work order created'),
      ];
    case 'CANCELLED':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        final('failed', 'Cancelled', 'No work order created'),
      ];
    case 'SUPERSEDED':
      return [
        { key: 'proposed', label: 'Proposed', state: 'done' },
        final('failed', 'Superseded', 'Replaced by a corrected request'),
      ];
  }
}

export function WorkflowTimeline({ wo }: { wo: Pick<WorkOrder, 'status' | 'requiresSupervisorApproval' | 'workOrderNumber'> }) {
  const steps = timelineSteps(wo);
  const current = steps.find((s) => s.state === 'current') ?? steps.find((s) => s.state === 'failed') ?? steps[steps.length - 1];
  return (
    <div>
      <ol className="flex items-start" aria-label="Request progress">
        {steps.map((s, i) => (
          <li key={s.key} className="flex min-w-0 flex-1 flex-col items-center text-center" aria-current={s.state === 'current' ? 'step' : undefined}>
            <div className="flex w-full items-center">
              <span className={clsx('h-px flex-1', i === 0 ? 'bg-transparent' : s.state === 'upcoming' || s.state === 'skipped' ? 'bg-graphite-600' : 'bg-accent-600')} />
              <span
                className={clsx(
                  'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px]',
                  s.state === 'done' && 'border-accent-500 bg-accent-600 text-graphite-950',
                  s.state === 'current' && 'border-accent-400 bg-graphite-900 text-accent-400',
                  s.state === 'upcoming' && 'border-graphite-500 bg-graphite-900 text-graphite-400',
                  s.state === 'skipped' && 'border-dashed border-graphite-500 bg-graphite-900 text-graphite-400',
                  s.state === 'failed' && 'border-status-crit bg-status-crit/15 text-status-crit',
                )}
                aria-hidden="true"
              >
                {s.state === 'done' ? <IconCheck size={11} /> : s.state === 'failed' ? <IconX size={11} /> : s.state === 'current' ? <span className="h-1.5 w-1.5 rounded-full bg-accent-400" /> : null}
              </span>
              <span className={clsx('h-px flex-1', i === steps.length - 1 ? 'bg-transparent' : steps[i + 1].state === 'upcoming' || steps[i + 1].state === 'skipped' ? 'bg-graphite-600' : 'bg-accent-600')} />
            </div>
            <span
              className={clsx(
                'mt-1 px-0.5 text-[12px] leading-tight',
                s.state === 'current' ? 'font-semibold text-graphite-100' : s.state === 'failed' ? 'font-semibold text-status-crit' : s.state === 'done' ? 'text-graphite-200' : 'text-graphite-400',
              )}
            >
              {s.label}
              <span className="sr-only"> ({s.state})</span>
            </span>
            {s.detail && <span className={clsx('px-0.5 text-[11px] leading-tight', s.key === 'final' && s.state === 'done' ? 'font-mono font-semibold text-status-ok' : 'text-graphite-400')}>{s.detail}</span>}
          </li>
        ))}
      </ol>
      <p className="sr-only" aria-live="polite">
        Stage: {current.label}
        {current.detail ? `, ${current.detail}` : ''}
      </p>
    </div>
  );
}
