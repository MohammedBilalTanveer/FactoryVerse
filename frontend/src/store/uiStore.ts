import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { VoiceLanguage } from '@/types/contracts';

interface UiPrefs {
  language: VoiceLanguage;
  micMode: 'push_to_talk' | 'continuous';
  micDeviceId: string | null;
  voiceDockExpanded: boolean;
  setLanguage: (l: VoiceLanguage) => void;
  setMicMode: (m: 'push_to_talk' | 'continuous') => void;
  setMicDeviceId: (id: string | null) => void;
  setVoiceDockExpanded: (v: boolean) => void;
}

export const useUiStore = create<UiPrefs>()(
  persist(
    (set) => ({
      language: 'auto',
      micMode: 'push_to_talk',
      micDeviceId: null,
      voiceDockExpanded: false,
      setLanguage: (language) => set({ language }),
      setMicMode: (micMode) => set({ micMode }),
      setMicDeviceId: (micDeviceId) => set({ micDeviceId }),
      setVoiceDockExpanded: (voiceDockExpanded) => set({ voiceDockExpanded }),
    }),
    { name: 'fv.uiPrefs' },
  ),
);
