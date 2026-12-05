import type { Role } from '@/types/contracts';

export type Capability =
  | 'approve'
  | 'progressWorkOrder'
  | 'resetDemo'
  | 'reportFault'
  | 'viewAudit'
  | 'commitApproved'
  | 'viewAnalytics'
  | 'viewFactoryConfiguration'
  | 'editFactoryConfiguration'
  | 'publishFactoryLayout'
  | 'viewLayoutHistory'
  | 'viewKnowledgeLibrary'
  | 'manageKnowledgeDocuments'
  | 'approveKnowledgeDocuments';

const MATRIX: Record<Capability, Role[]> = {
  approve: ['SUPERVISOR', 'MANAGER'],
  commitApproved: ['SUPERVISOR', 'MANAGER'],
  progressWorkOrder: ['TECHNICIAN', 'SUPERVISOR', 'MANAGER'],
  resetDemo: ['SUPERVISOR', 'MANAGER'],
  reportFault: ['OPERATOR', 'TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
  viewAudit: ['SUPERVISOR', 'MANAGER'],
  viewAnalytics: ['MANAGER', 'PLANT_ADMIN'],
  // Mirrors ROLE_PERMISSIONS in backend/app/core/permissions.py (the backend is the authority).
  viewFactoryConfiguration: ['SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
  editFactoryConfiguration: ['PLANT_ADMIN'],
  publishFactoryLayout: ['PLANT_ADMIN'],
  viewLayoutHistory: ['SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
  viewKnowledgeLibrary: ['OPERATOR', 'TECHNICIAN', 'SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
  manageKnowledgeDocuments: ['SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
  approveKnowledgeDocuments: ['SUPERVISOR', 'MANAGER', 'PLANT_ADMIN'],
};

/** UI-side gating only. The backend enforces the same rules and returns 403 otherwise. */
export function can(role: Role | null | undefined, capability: Capability): boolean {
  return !!role && MATRIX[capability].includes(role);
}

export const ROLE_LABEL: Record<Role, string> = {
  OPERATOR: 'Operator',
  TECHNICIAN: 'Technician',
  SUPERVISOR: 'Supervisor',
  MANAGER: 'Manager',
  PLANT_ADMIN: 'Plant admin',
  AGENT: 'Agent',
};
