/** Status → label / tone mapping. Colour is always paired with text (never colour only). */
import type {
  AssetStatus,
  FaultReportStatus,
  MetricStatus,
  Priority,
  StockStatus,
  WorkOrderStatus,
} from '@/types/contracts';

export type Tone = 'ok' | 'warn' | 'crit' | 'info' | 'muted' | 'accent';

export const ASSET_STATUS_ORDER: AssetStatus[] = ['FAULT', 'WARNING', 'UNDER_MAINTENANCE', 'OFFLINE', 'OPERATIONAL'];

export const ASSET_STATUS_META: Record<AssetStatus, { label: string; tone: Tone }> = {
  OPERATIONAL: { label: 'Operational', tone: 'ok' },
  WARNING: { label: 'Warning', tone: 'warn' },
  FAULT: { label: 'Fault', tone: 'crit' },
  UNDER_MAINTENANCE: { label: 'Under maintenance', tone: 'info' },
  OFFLINE: { label: 'Offline', tone: 'muted' },
};

export const METRIC_STATUS_META: Record<MetricStatus, { label: string; tone: Tone }> = {
  NORMAL: { label: 'Normal', tone: 'ok' },
  WARNING: { label: 'Warning', tone: 'warn' },
  CRITICAL: { label: 'Critical', tone: 'crit' },
};

export const PRIORITY_META: Record<Priority, { label: string; tone: Tone; rank: number }> = {
  LOW: { label: 'Low', tone: 'muted', rank: 0 },
  MEDIUM: { label: 'Medium', tone: 'info', rank: 1 },
  HIGH: { label: 'High', tone: 'warn', rank: 2 },
  CRITICAL: { label: 'Critical', tone: 'crit', rank: 3 },
};

export const STOCK_META: Record<StockStatus, { label: string; tone: Tone }> = {
  IN_STOCK: { label: 'In stock', tone: 'ok' },
  LOW: { label: 'Low stock', tone: 'warn' },
  OUT_OF_STOCK: { label: 'Out of stock', tone: 'crit' },
};

export const WORK_ORDER_STATUS_META: Record<WorkOrderStatus, { label: string; tone: Tone }> = {
  DRAFT: { label: 'Draft', tone: 'muted' },
  AWAITING_WORKER_CONFIRMATION: { label: 'Awaiting confirmation', tone: 'accent' },
  PENDING_SUPERVISOR_APPROVAL: { label: 'Pending approval', tone: 'warn' },
  APPROVED: { label: 'Approved', tone: 'info' },
  CREATED: { label: 'Created', tone: 'ok' },
  IN_PROGRESS: { label: 'In progress', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'ok' },
  REJECTED: { label: 'Rejected', tone: 'crit' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
  SUPERSEDED: { label: 'Superseded', tone: 'muted' },
};

export const FAULT_REPORT_STATUS_META: Record<FaultReportStatus, { label: string; tone: Tone }> = {
  OPEN: { label: 'Open', tone: 'warn' },
  LINKED: { label: 'Linked', tone: 'info' },
  DUPLICATE: { label: 'Duplicate', tone: 'muted' },
  CANCELLED: { label: 'Cancelled', tone: 'muted' },
  CLOSED: { label: 'Closed', tone: 'ok' },
};

/** Tailwind classes per tone (static strings so Tailwind can see them). */
export const TONE_TEXT: Record<Tone, string> = {
  ok: 'text-status-ok',
  warn: 'text-status-warn',
  crit: 'text-status-crit',
  info: 'text-status-info',
  muted: 'text-status-muted',
  accent: 'text-accent-400',
};
export const TONE_BG: Record<Tone, string> = {
  ok: 'bg-status-ok',
  warn: 'bg-status-warn',
  crit: 'bg-status-crit',
  info: 'bg-status-info',
  muted: 'bg-status-muted',
  accent: 'bg-accent-500',
};
export const TONE_BORDER: Record<Tone, string> = {
  ok: 'border-status-ok/50',
  warn: 'border-status-warn/50',
  crit: 'border-status-crit/50',
  info: 'border-status-info/50',
  muted: 'border-graphite-500',
  accent: 'border-accent-500/60',
};

/** Hex values for charts / SVG (mirror of the @theme tokens in index.css). */
export const TONE_HEX: Record<Tone, string> = {
  ok: '#3fb950',
  warn: '#e3b341',
  crit: '#f0524f',
  info: '#4c9aff',
  muted: '#8b949e',
  accent: '#22b8cf',
};
