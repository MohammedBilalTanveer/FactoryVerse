/**
 * Interface between the voice dock UI (Session 4) and the browser audio/WS client (Session 3).
 * Owner: Session 0. Implementation: frontend/src/features/voice-ui/audio/useVoiceSession.ts (Session 3).
 */
import type {
  AgentBackend,
  VoiceContext,
  VoiceLanguage,
  VoiceMode,
  VoiceServerMessage,
  VoiceState,
  WorkflowEvidence,
  WorkflowStage,
  WorkOrder,
} from './contracts';

export type MicPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unavailable';

export interface TranscriptEntry {
  id: string;
  turnId: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  final: boolean;
  interrupted?: boolean;
  at: number;
}

export interface ToolActivity {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
  summary?: string;
  startedAt: number;
  endedAt?: number;
}

export interface WorkflowSnapshot {
  stage: WorkflowStage;
  assetId: string | null;
  workOrder: WorkOrder | null;
  evidence: WorkflowEvidence | null;
  message: string;
  at: number;
}

export interface LatencySample {
  turnId: string;
  /** ms from end of user speech to first model response event */
  firstResponseMs: number | null;
  /** ms from end of user speech to first audio chunk received */
  firstAudioMs: number | null;
  /** ms from end of user speech to first audible playback (browser clock, best effort) */
  firstPlaybackMs: number | null;
  toolMs: number | null;
  inputKind: 'voice' | 'text';
}

export interface VoiceSessionOptions {
  language: VoiceLanguage;
  context: VoiceContext;
  /** 'push_to_talk' (default, reliable in noise) or 'continuous' (server VAD). */
  micMode: 'push_to_talk' | 'continuous';
  deviceId?: string;
}

export interface VoiceSession {
  connection: 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
  state: VoiceState;
  mode: VoiceMode | null;
  agentBackend: AgentBackend | null;
  liveModel: string | null;
  sessionId: string | null;
  micPermission: MicPermission;
  inputDevices: MediaDeviceInfo[];
  /** True while audio is being captured and streamed. */
  capturing: boolean;
  muted: boolean;
  /** Normalised 0..1 input level for a meter. */
  inputLevel: number;
  transcript: TranscriptEntry[];
  activity: ToolActivity[];
  workflow: WorkflowSnapshot | null;
  latency: LatencySample[];
  error: { code: string; message: string; retryable: boolean } | null;

  start(options: VoiceSessionOptions): Promise<void>;
  end(): void;
  /** Push-to-talk: begin/stop streaming microphone audio. */
  startCapture(): Promise<void>;
  stopCapture(): void;
  setMuted(muted: boolean): void;
  sendText(text: string): void;
  updateContext(context: VoiceContext): void;
  notifyUiEvent(event: 'work_order.confirmed_via_ui' | 'work_order.cancelled_via_ui', workOrderId: string): void;
  /** Subscribe to server UI commands (ui.navigate / ui.select_asset). Returns unsubscribe. */
  onUiCommand(handler: (msg: Extract<VoiceServerMessage, { type: 'ui.navigate' | 'ui.select_asset' | 'ui.navigate_page' | 'ui.show_summary' }>) => void): () => void;
}
