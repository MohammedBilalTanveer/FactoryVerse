import { create } from 'zustand';
import type { EventsClientStatus } from '@/services/eventsClient';

interface ConnectionState {
  events: EventsClientStatus;
  setEvents: (s: EventsClientStatus) => void;
}

export const useConnectionStore = create<ConnectionState>()((set) => ({
  events: { state: 'idle', lastMessageAt: null, downSince: null, attempt: 0, lastEventId: null },
  setEvents: (events) => set({ events: { ...events } }),
}));
