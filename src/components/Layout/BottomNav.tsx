// ==============================================================================
// MOBILE BOTTOM NAVIGATION (FYN OLED Black + Sky Blue Glow Bar)
// ==============================================================================

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { PlusCircle, History, FolderKanban, BarChart3, Shield, BadgeIndianRupee, Landmark, UserCheck } from 'lucide-react';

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
  const { isAdmin, canManageReimbursements } = useAuth();

  const tabs = [
    { id: 'log' as NavTab, label: 'Log', icon: PlusCircle },
    { id: 'history' as NavTab, label: 'History', icon: History },
    ...(canManageReimbursements
      ? [{ id: 'reimbursements' as NavTab, label: 'Payouts', icon: BadgeIndianRupee }]
      : [{ id: 'reimbursement_history' as NavTab, label: 'Payouts', icon: BadgeIndianRupee }]),
    ...(canManageReimbursements
      ? [{ id: 'ca_panel' as NavTab, label: 'CA / Tax', icon: Landmark }]
      : [{ id: 'account' as NavTab, label: 'Account', icon: UserCheck }]),
    ...(canManageReimbursements
      ? [{ id: 'summary' as NavTab, label: 'Summary', icon: BarChart3 }]
      : [{ id: 'projects' as NavTab, label: 'Projects', icon: FolderKanban }]),
    ...(isAdmin ? [{ id: 'admin' as NavTab, label: 'Admin', icon: Shield }] : []),
  ];

  const colClass =
    tabs.length >= 6
      ? 'grid-cols-6'
      : tabs.length === 5
      ? 'grid-cols-5'
      : 'grid-cols-4';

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
