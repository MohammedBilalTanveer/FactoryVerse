import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { VoiceLanguage } from '@/types/contracts';
import type { UiLang } from '@/i18n/messages';

interface UiPrefs {
  language: VoiceLanguage;
  /** interface language (separate from the spoken voice language) */
  uiLang: UiLang;
  micMode: 'push_to_talk' | 'continuous';
  micDeviceId: string | null;
  voiceDockExpanded: boolean;
  setLanguage: (l: VoiceLanguage) => void;
  setUiLang: (l: UiLang) => void;
  setMicMode: (m: 'push_to_talk' | 'continuous') => void;
  setMicDeviceId: (id: string | null) => void;
  setVoiceDockExpanded: (v: boolean) => void;
}

export const useUiStore = create<UiPrefs>()(
  persist(
    (set) => ({
      language: 'auto',
      uiLang: 'en',
      micMode: 'push_to_talk',
      micDeviceId: null,
      voiceDockExpanded: false,
      setLanguage: (language) => set({ language }),
      setUiLang: (uiLang) => set({ uiLang }),
      setMicMode: (micMode) => set({ micMode }),
      setMicDeviceId: (micDeviceId) => set({ micDeviceId }),
      setVoiceDockExpanded: (voiceDockExpanded) => set({ voiceDockExpanded }),
    }),
    { name: 'fv.uiPrefs' },
  ),
);
