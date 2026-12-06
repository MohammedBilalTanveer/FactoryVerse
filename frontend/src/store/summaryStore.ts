import { create } from 'zustand';
import type { AssistantSummary } from '@/types/contracts';

interface SummaryState {
  summary: AssistantSummary | null;
  /** last answered topic, kept so follow-ups such as "only unresolved" can build on it */
  lastTopic: { page: string; params?: Record<string, string> } | null;
  show: (s: AssistantSummary) => void;
  dismiss: () => void;
  reset: () => void;
}

export const useSummaryStore = create<SummaryState>((set) => ({
  summary: null,
  lastTopic: null,
  show: (summary) => set({ summary, lastTopic: summary.page ? { page: summary.page, params: summary.params } : null }),
  dismiss: () => set({ summary: null }),
  reset: () => set({ summary: null, lastTopic: null }),
}));
