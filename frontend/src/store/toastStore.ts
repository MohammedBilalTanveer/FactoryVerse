import { create } from 'zustand';
import type { Tone } from '@/utils/status';
import { uuid } from '@/utils/uuid';

export interface Toast {
  id: string;
  tone: Tone;
  title: string;
  body?: string;
  ttlMs: number;
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id' | 'ttlMs'> & { ttlMs?: number }) => string;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>()((set) => ({
  toasts: [],
  push: (t) => {
    const id = uuid();
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ttlMs: 5000, ...t, id }] }));
    return id;
  },
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = (t: Omit<Toast, 'id' | 'ttlMs'> & { ttlMs?: number }) => useToastStore.getState().push(t);
