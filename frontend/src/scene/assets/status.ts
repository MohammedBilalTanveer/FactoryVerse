import type { AssetStatus } from '@/types/contracts';

export const STATUS_COLOR: Record<AssetStatus, string> = {
  OPERATIONAL: '#3fb950',
  WARNING: '#e3b341',
  FAULT: '#f0524f',
  UNDER_MAINTENANCE: '#4c9aff',
  OFFLINE: '#8b949e',
};
export const STATUS_TEXT: Record<AssetStatus, string> = {
  OPERATIONAL: 'Operational',
  WARNING: 'Warning',
  FAULT: 'Fault',
  UNDER_MAINTENANCE: 'Maintenance',
  OFFLINE: 'Offline',
};

