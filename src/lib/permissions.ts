// ==============================================================================
// GRANULAR ROLE & PERMISSION DEFINITIONS
// Admin controls exact feature toggles per user AND defaults for new signups.
// ==============================================================================

import { PermissionKey, Profile, UserPermissions, UserRole } from '../types';

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  description: string;
  group: 'Transactions' | 'Reimbursements & CA' | 'Operations & HR';
}

export const PERMISSION_LIST: PermissionMeta[] = [
  {
    key: 'my_account',
    label: 'My Account & Own HR',
    description: 'See own profile, joining date, attendance, assigned projects & own payout slips.',
    group: 'Operations & HR',
  },
  {
    key: 'log_expense',
    label: 'Log Expense / Payment Request',
    description: 'Submit new bills, receipts & reimbursement requests.',
    group: 'Transactions',
  },
  {
    key: 'view_own_history',
    label: 'View Own Uploaded Transactions',
    description: 'View & chat on transactions uploaded by this user.',
    group: 'Transactions',
  },
  {
    key: 'view_all_expenses',
    label: 'View All Team Transactions',
    description: 'See everyone’s uploaded expenses across the company.',
    group: 'Transactions',
  },
  {
    key: 'reimbursements_manage',
    label: 'Reimbursement Approvals & Settlement',
    description: 'Approve/disapprove bills, settle batches, turn Sheet green & revoke vouchers.',
    group: 'Reimbursements & CA',
  },
  {
    key: 'reimbursement_history_all',
    label: 'All Reimbursement History',
    description: 'See settled/revoked vouchers for all team members (unchecked = own only).',
    group: 'Reimbursements & CA',
  },
  {
    key: 'ca_reports',
    label: 'CA & Govt Reports Panel',
    description: 'Access ITR, Tally, Sec. 40A(3), audit CSVs & consolidated CA PDFs.',
    group: 'Reimbursements & CA',
  },
  {
    key: 'summary_reports',
    label: 'Summary & Reports Dashboard',
    description: 'View spending analytics, breakdowns & reimbursement totals.',
    group: 'Reimbursements & CA',
  },
  {
    key: 'projects_view',
    label: 'View Projects',
    description: 'Open Projects list and view project spending.',
    group: 'Operations & HR',
  },
  {
    key: 'projects_edit',
    label: 'Add / Edit / Delete Projects',
    description: 'Modify project details, budgets, people assigned & status.',
    group: 'Operations & HR',
  },
  {
    key: 'hr_manage',
    label: 'HR Management & Salary Slips',
    description: 'Edit employee HR records, joining dates, worked days & generate salary slips.',
    group: 'Operations & HR',
  },
  {
    key: 'edit_doc_refs',
    label: 'Edit Transaction Reference Numbers',
    description: 'Edit receipt/voucher reference codes and bank UTR numbers for CA records.',
    group: 'Transactions',
  },
];

export const ALL_TRUE_PERMISSIONS: Record<PermissionKey, boolean> = {
  log_expense: true,
  view_own_history: true,
  view_all_expenses: true,
  reimbursements_manage: true,
  reimbursement_history_all: true,
  ca_reports: true,
  projects_view: true,
  projects_edit: true,
  summary_reports: true,
  hr_manage: true,
  my_account: true,
  edit_doc_refs: true,
};

export const ROLE_DEFAULT_PERMISSIONS: Record<UserRole, Record<PermissionKey, boolean>> = {
  admin: { ...ALL_TRUE_PERMISSIONS },
  secondary_admin: {
    log_expense: true,
    view_own_history: true,
    view_all_expenses: true,
    reimbursements_manage: true,
    reimbursement_history_all: true,
    ca_reports: false,
    projects_view: true,
    projects_edit: false,
    summary_reports: true,
    hr_manage: false,
    my_account: true,
    edit_doc_refs: true,
  },
  ca: {
    log_expense: false,
    view_own_history: false,
    view_all_expenses: true,
    reimbursements_manage: false,
    reimbursement_history_all: true,
    ca_reports: true,
    projects_view: false,
    projects_edit: false,
    summary_reports: true,
    hr_manage: false,
    my_account: true,
    edit_doc_refs: false,
  },
  member: {
    log_expense: true,
    view_own_history: true,
    view_all_expenses: false,
    reimbursements_manage: false,
    reimbursement_history_all: false,
    ca_reports: false,
    projects_view: false,
    projects_edit: false,
    summary_reports: false,
    hr_manage: false,
    my_account: true,
    edit_doc_refs: false,
  },
};

export function resolveEffectivePermissions(
  profile: Profile | null | undefined
): Record<PermissionKey, boolean> {
  if (!profile) {
    return { ...ROLE_DEFAULT_PERMISSIONS.member };
  }
  const role: UserRole = (profile.role as UserRole) || 'member';
  if (role === 'admin') {
    return { ...ALL_TRUE_PERMISSIONS };
  }
  const base = { ...(ROLE_DEFAULT_PERMISSIONS[role] || ROLE_DEFAULT_PERMISSIONS.member) };
  const overrides: UserPermissions = profile.permissions || {};
  for (const key of Object.keys(base) as PermissionKey[]) {
    if (typeof overrides[key] === 'boolean') {
      base[key] = Boolean(overrides[key]);
    }
  }
  return base;
}

export function getRoleDisplayLabel(role?: UserRole | string): string {
  switch (role) {
    case 'admin':
      return 'Primary Admin';
    case 'secondary_admin':
      return 'Secondary Admin';
    case 'ca':
      return 'Chartered Accountant (CA)';
    default:
      return 'Worker / Member';
  }
}
