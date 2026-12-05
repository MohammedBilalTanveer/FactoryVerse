import { useState } from 'react';
import type { WorkOrder } from '@/types/contracts';
import { useApproveWorkOrder, useRejectWorkOrder } from '@/hooks/mutations';
import { isApiError } from '@/services/apiClient';
import { toast } from '@/store/toastStore';
import { useAuthStore } from '@/store/authStore';
import { Button, Field, InlineError, Textarea } from '@/components/ui/primitives';

export const MIN_REJECT_REASON = 3;

/** Approve / reject controls. Reject requires a reason (≥ 3 characters), as the backend does. */
export function DecisionBox({ wo, onDecided }: { wo: WorkOrder; onDecided?: (wo: WorkOrder) => void }) {
  const approve = useApproveWorkOrder();
  const reject = useRejectWorkOrder();
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();
  const rejectValid = trimmed.length >= MIN_REJECT_REASON;
  const busy = approve.isPending || reject.isPending;
  const error = approve.error ?? reject.error;
  const expired = isApiError(error) && error.code === 'APPROVAL_EXPIRED';
  const userId = useAuthStore((s) => s.user?.id);
  // Four-eyes rule (enforced by the backend too): you cannot approve a request you raised or confirmed.
  const ownRequest = !!userId && (wo.createdBy?.id === userId || wo.confirmedBy?.id === userId);

  return (
    <div className="space-y-2 rounded-md border border-graphite-600 bg-graphite-850 p-3">
      <Field
        label="Decision reason"
        htmlFor={`reason-${wo.id}`}
        hint={rejectValid ? 'Recorded in the audit trail.' : `Required to reject (at least ${MIN_REJECT_REASON} characters). Optional for approval.`}
      >
        <Textarea id={`reason-${wo.id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Approved: spindle vibration trend confirms urgency" />
      </Field>
      {ownRequest && (
        <p className="text-[12px] text-status-warn">You raised or confirmed this request, so another supervisor or manager must approve it. You can still reject it.</p>
      )}
      <div className="flex gap-2">
        <Button
          variant="success"
          className="flex-1"
          disabled={busy || ownRequest}
          title={ownRequest ? 'You raised or confirmed this request; another supervisor or manager must approve it.' : undefined}
          loading={approve.isPending}
          onClick={() =>
            approve.mutate(
              { id: wo.id, reason: trimmed || undefined },
              {
                onSuccess: (res) => {
                  toast({ tone: 'ok', title: res.workOrderNumber ? `Approved · ${res.workOrderNumber} created` : `Approved ${res.requestNumber}`, body: `${res.assetName} (${res.assetId})` });
                  onDecided?.(res);
                },
              },
            )
          }
        >
          Approve
        </Button>
        <Button
          variant="danger"
          className="flex-1"
          disabled={busy || !rejectValid}
          loading={reject.isPending}
          aria-describedby={!rejectValid ? `reject-hint-${wo.id}` : undefined}
          onClick={() =>
            reject.mutate(
              { id: wo.id, reason: trimmed },
              {
                onSuccess: (res) => {
                  toast({ tone: 'crit', title: `Rejected ${res.requestNumber}`, body: 'No work order was created.' });
                  onDecided?.(res);
                },
              },
            )
          }
        >
          Reject
        </Button>
      </div>
      {!rejectValid && (
        <p id={`reject-hint-${wo.id}`} className="text-[12px] text-graphite-400">
          Reject is enabled once a reason is entered.
        </p>
      )}
      {expired ? (
        <p role="alert" className="text-[13px] text-status-crit">
          This approval request has expired and can no longer be approved. Reject it or ask the worker to report again.
        </p>
      ) : (
        error && <InlineError error={error} />
      )}
    </div>
  );
}
