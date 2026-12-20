// ==============================================================================
// MOBILE BOTTOM NAVIGATION (FYN OLED Black + Sky Blue Glow Bar)
// ==============================================================================

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { PlusCircle, History, Shield, BadgeIndianRupee, Landmark, UserCheck } from 'lucide-react';

export type NavTab =
  | 'log'
  | 'history'
  | 'reimbursements'
  | 'reimbursement_history'
  | 'ca_panel'
  | 'projects'
  | 'summary'
  | 'account'
  | 'admin';

interface BottomNavProps {
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  pendingApprovalCount?: number;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onTabChange,
  pendingApprovalCount = 0,
}) => {
  const { isAdmin, hasPermission } = useAuth();
  const canLog = hasPermission('log_expense');
  const canHist = hasPermission('view_own_history') || hasPermission('view_all_expenses');
  const canReimb = hasPermission('reimbursements_manage');
  const canCa = hasPermission('ca_reports');
  const canAcct = hasPermission('my_account');
  const canHrOrAdmin = isAdmin || hasPermission('hr_manage');

  const tabs = [
    ...(canLog ? [{ id: 'log' as NavTab, label: 'Log', icon: PlusCircle }] : []),
    ...(canHist ? [{ id: 'history' as NavTab, label: 'Bills', icon: History }] : []),
    ...(canReimb
      ? [{ id: 'reimbursements' as NavTab, label: 'Payouts', icon: BadgeIndianRupee }]
      : [{ id: 'reimbursement_history' as NavTab, label: 'Payouts', icon: BadgeIndianRupee }]),
    ...(canCa ? [{ id: 'ca_panel' as NavTab, label: 'CA / Tax', icon: Landmark }] : []),
    ...(canAcct ? [{ id: 'account' as NavTab, label: 'Account', icon: UserCheck }] : []),
    ...(canHrOrAdmin ? [{ id: 'admin' as NavTab, label: isAdmin ? 'Admin' : 'HR', icon: Shield }] : []),
  ].slice(0, 6);

  const colClass =
    tabs.length >= 6
      ? 'grid-cols-6'
      : tabs.length === 5
      ? 'grid-cols-5'
      : tabs.length === 4
      ? 'grid-cols-4'
      : 'grid-cols-3';

  return (
    <nav className="fixed bottom-0 left-0 right-0 w-full max-w-full z-40 bg-slate-900/95 backdrop-blur-xl border-t border-slate-800 md:hidden safe-area-pb overflow-hidden">
      <div className={`grid ${colClass} w-full max-w-lg mx-auto h-16`}>
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`relative min-w-0 flex flex-col items-center justify-center gap-1 px-0.5 transition-all ${
                isActive
                  ? 'text-sky-400 font-semibold'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isActive && (
                <span className="absolute top-0 left-1/2 -translate-x-1/2 w-8 h-0.5 rounded-full fyn-blue-glow-dot" />
              )}
              <div className="relative">
                <Icon className={`w-5 h-5 ${isActive ? 'scale-110' : ''} transition-transform`} />
                {tab.id === 'admin' && pendingApprovalCount > 0 && (
                  <span className="absolute -top-1 -right-2 w-3.5 h-3.5 bg-amber-500 text-black font-bold text-[9px] rounded-full flex items-center justify-center animate-pulse">
                    {pendingApprovalCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] truncate max-w-full">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
