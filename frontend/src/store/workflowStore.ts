/**
 * The proposal the current worker is reviewing (from voice `workflow.update` or the manual form).
 * The confirmation token lives only here (never in the shared query cache, never persisted).
 * Status progress is NOT tracked here: the card reads the work order from the query cache,
 * which only changes from backend responses and factory events.
 */
import { create } from 'zustand';
import type { WorkflowEvidence, WorkflowStage, WorkOrder } from '@/types/contracts';

export interface ProposalEntry {
  workOrderId: string;
  /** Snapshot returned by the backend when the proposal was created (fallback for rendering). */
  snapshot: WorkOrder;
  token: string | null;
  expiresAt: string | null;
  source: 'voice' | 'manual';
  evidence: WorkflowEvidence | null;
  receivedAt: number;
}

export interface SupersededEntry {
  workOrderId: string;
  requestNumber: string;
  assetId: string;
  assetName: string;
  symptom: string;
  correctedTo: { workOrderId: string; assetId: string; assetName: string } | null;
}

interface WorkflowState {
  active: ProposalEntry | null;
  superseded: SupersededEntry[];
  stage: WorkflowStage | null;
  stageMessage: string | null;
  setProposal: (wo: WorkOrder, source: 'voice' | 'manual', evidence?: WorkflowEvidence | null) => void;
  setStage: (stage: WorkflowStage, message: string | null) => void;
  markSuperseded: (wo: WorkOrder) => void;
  dismiss: () => void;
  clear: () => void;
}

function toSuperseded(wo: WorkOrder, correctedTo: SupersededEntry['correctedTo']): SupersededEntry {
  return {
    workOrderId: wo.id,
    requestNumber: wo.requestNumber,
    assetId: wo.assetId,
    assetName: wo.assetName,
    symptom: wo.symptom,
    correctedTo,
  };
}

export const useWorkflowStore = create<WorkflowState>()((set, get) => ({
  active: null,
  superseded: [],
  stage: null,
  stageMessage: null,

  setProposal: (wo, source, evidence = null) => {
    const { active, superseded } = get();
    if (active && active.workOrderId === wo.id) {
      // Same proposal re-sent (e.g. a later workflow.update): keep the token we already hold.
      set({
        active: {
          ...active,
          snapshot: wo,
          token: wo.confirmationToken ?? active.token,
          expiresAt: wo.confirmationExpiresAt ?? active.expiresAt,
          evidence: evidence ?? active.evidence,
        },
      });
      return;
    }
    let nextSuperseded = superseded;
    if (active && (wo.supersedesId === active.workOrderId || active.snapshot.status === 'SUPERSEDED')) {
      const correctedTo = { workOrderId: wo.id, assetId: wo.assetId, assetName: wo.assetName };
      const existing = superseded.find((s) => s.workOrderId === active.workOrderId);
      nextSuperseded = existing
        ? superseded.map((s) => (s.workOrderId === active.workOrderId ? { ...s, correctedTo } : s))
        : [...superseded, toSuperseded(active.snapshot, correctedTo)];
    } else if (!wo.supersedesId) {
      nextSuperseded = [];
    }
    set({
      superseded: nextSuperseded,
      active: {
        workOrderId: wo.id,
        snapshot: wo,
        token: wo.confirmationToken ?? null,
        expiresAt: wo.confirmationExpiresAt,
        source,
        evidence,
        receivedAt: Date.now(),
      },
    });
  },

  setStage: (stage, stageMessage) => set({ stage, stageMessage }),

  markSuperseded: (wo) => {
    const { active, superseded } = get();
    if (superseded.some((s) => s.workOrderId === wo.id)) return;
    if (active?.workOrderId === wo.id) {
      set({ active: { ...active, snapshot: { ...active.snapshot, ...wo, status: 'SUPERSEDED' }, token: null } });
    }
  },

  dismiss: () => set({ active: null, superseded: [], stage: null, stageMessage: null }),
  clear: () => set({ active: null, superseded: [], stage: null, stageMessage: null }),
}));
