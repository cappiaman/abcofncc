// ==============================================================================
// DESKTOP SIDEBAR NAVIGATION (FYN OLED Black & Luminous Blue Highlights)
// ==============================================================================

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { NavTab } from './BottomNav';
import {
  PlusCircle,
  History,
  FolderKanban,
  BarChart3,
  ShieldCheck,
  FileSpreadsheet,
  ExternalLink,
  BadgeIndianRupee,
  FileCheck2,
  Landmark,
  UserCheck,
} from 'lucide-react';

interface SidebarProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  pendingApprovalCount?: number;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onTabChange,
  pendingApprovalCount = 0,
}) => {
  const { isAdmin, hasPermission } = useAuth();
  const canLogExpense = hasPermission('log_expense');
  const canViewHistory =
    hasPermission('view_own_history') || hasPermission('view_all_expenses');
  const canManageReimb = hasPermission('reimbursements_manage');
  const canViewReimbHistory =
    canManageReimb ||
    hasPermission('reimbursement_history_all') ||
    hasPermission('my_account');
  const canViewCa = hasPermission('ca_reports');
  const canViewProjects =
    hasPermission('projects_view') || hasPermission('projects_edit');
  const canViewSummary = hasPermission('summary_reports');
  const canViewMyAccount = hasPermission('my_account');
  const canAccessHrOrAdmin = isAdmin || hasPermission('hr_manage');

  const navItems = [
    ...(canLogExpense
      ? [
          {
            id: 'log' as NavTab,
            label: 'Log Expense',
            description: 'AI Scan & Payment Requests',
            icon: PlusCircle,
          },
        ]
      : []),
    ...(canViewHistory
      ? [
          {
            id: 'history' as NavTab,
            label: hasPermission('view_all_expenses') ? 'Expense History' : 'My Transactions',
            description: hasPermission('view_all_expenses')
              ? 'All Records & Sync Status'
              : 'My Uploaded Bills & Chat',
            icon: History,
          },
        ]
      : []),
    ...(canManageReimb
      ? [
          {
            id: 'reimbursements' as NavTab,
            label: 'Reimbursements',
            description: 'Approve, Settle & CA PDFs',
            icon: BadgeIndianRupee,
          },
        ]
      : []),
    ...(canViewReimbHistory
      ? [
          {
            id: 'reimbursement_history' as NavTab,
            label: hasPermission('reimbursement_history_all')
              ? 'Reimbursement History'
              : 'My Payouts',
            description: hasPermission('reimbursement_history_all')
              ? 'Settled & Revoked Slips'
              : 'My Received Payout Slips',
            icon: FileCheck2,
          },
        ]
      : []),
    ...(canViewCa
      ? [
          {
            id: 'ca_panel' as NavTab,
            label: 'CA & Govt Reports',
            description: 'ITR, Tally, 40A(3) & CA PDFs',
            icon: Landmark,
          },
        ]
      : []),
    ...(canViewProjects
      ? [
          {
            id: 'projects' as NavTab,
            label: 'Projects',
            description: hasPermission('projects_edit')
              ? 'Clients, Budgets & Edit'
              : 'View Project Details',
            icon: FolderKanban,
          },
        ]
      : []),
    ...(canViewSummary
      ? [
          {
            id: 'summary' as NavTab,
            label: 'Summary & Reports',
            description: 'Reimbursements & Breakdown',
            icon: BarChart3,
          },
        ]
      : []),
    ...(canViewMyAccount
      ? [
          {
            id: 'account' as NavTab,
            label: 'My Account & HR',
            description: 'Joining, Worked Days & Photo',
            icon: UserCheck,
          },
        ]
      : []),
    ...(canAccessHrOrAdmin
      ? [
          {
            id: 'admin' as NavTab,
            label: isAdmin ? 'Admin Dashboard' : 'HR & Salary Slips',
            description: isAdmin
              ? 'Access, Doc Numbers & HR'
              : 'Employee HR & Salary Slips',
            icon: ShieldCheck,
          },
        ]
      : []),
  ];

  return (
    <aside className="hidden md:flex flex-col w-64 bg-slate-900/80 border-r border-slate-800 p-4 shrink-0">
      <div className="space-y-1.5 flex-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onTabChange(item.id)}
              className={`w-full flex items-start gap-3.5 p-3 rounded-xl transition-all text-left ${
                isActive
                  ? 'fyn-pill-active text-white'
                  : 'text-slate-400 hover:text-white hover:bg-slate-800/40 border border-transparent'
              }`}
            >
              <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${isActive ? 'text-sky-400' : 'text-slate-400'}`} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <div className={`text-sm font-semibold ${isActive ? 'text-sky-200' : 'text-slate-200'}`}>
                    {item.label}
                  </div>
                  {item.id === 'admin' && pendingApprovalCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-black animate-pulse">
                      {pendingApprovalCount}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400 leading-tight mt-0.5">
                  {item.id === 'admin' && pendingApprovalCount > 0
                    ? `${pendingApprovalCount} approval waiting`
                    : item.description}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Sync Status Banner & Direct Google Sheet Links */}
      <div className="p-3.5 rounded-xl fyn-glass-card text-xs text-slate-400 space-y-2.5 mt-4">
        <div className="flex items-center gap-2 text-emerald-400 font-semibold">
          <FileSpreadsheet className="w-4 h-4 shrink-0" />
          <span>Google Sheets</span>
        </div>
        <p className="text-[11px] text-slate-400 leading-relaxed">
          Live sync to company sheets:
        </p>
        <div className="space-y-1.5 pt-1">
          <a
            href="https://docs.google.com/spreadsheets/d/1hqdEGXo2GcsJrB49z_DKivLayQUzqq3x8hOzw8tc9Fk/edit"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between p-2 rounded-lg bg-black hover:bg-slate-800/70 border border-slate-800 hover:border-sky-400/50 text-[11px] text-slate-200 transition-colors group"
          >
            <div className="flex items-center gap-1.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              <span className="truncate group-hover:text-sky-300">Ulpala Solution Sheet</span>
            </div>
            <ExternalLink className="w-3 h-3 text-slate-500 group-hover:text-sky-400 shrink-0 ml-1" />
          </a>
          <a
            href="https://docs.google.com/spreadsheets/d/1VfqrI_tfr-FYQa4TGOcSHAG1BstIxY1H61bu-3i-p4Q/edit"
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between p-2 rounded-lg bg-black hover:bg-slate-800/70 border border-slate-800 hover:border-sky-400/50 text-[11px] text-slate-200 transition-colors group"
          >
            <div className="flex items-center gap-1.5 truncate">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
              <span className="truncate group-hover:text-sky-300">Savana Force Sheet</span>
            </div>
            <ExternalLink className="w-3 h-3 text-slate-500 group-hover:text-sky-400 shrink-0 ml-1" />
          </a>
        </div>
      </div>
    </aside>
  );
};
