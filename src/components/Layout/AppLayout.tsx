// ==============================================================================
// APPLICATION LAYOUT (DESKTOP SIDEBAR + MOBILE BOTTOM BAR)
// ==============================================================================

import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import { BottomNav, NavTab } from './BottomNav';
import { InstallAppPrompt } from './InstallAppPrompt';
import { AppNotification, Company } from '../../types';

interface AppLayoutProps {
  companies: Company[];
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
  activeTab: NavTab;
  onTabChange: (tab: NavTab) => void;
  pendingApprovalCount?: number;
  notifications?: AppNotification[];
  onMarkNotificationRead?: (id: string) => void;
  onMarkAllNotificationsRead?: () => void;
  onClearNotification?: (id: string) => void;
  onClearAllNotifications?: () => void;
  onOpenReimbursementNotification?: (reimbursementId?: string | null) => void;
  onOpenExpenseNotification?: (expenseId?: string | null, notifType?: string) => void;
  children: React.ReactNode;
}

export const AppLayout: React.FC<AppLayoutProps> = ({
  companies,
  selectedCompanyId,
  onSelectCompany,
  activeTab,
  onTabChange,
  pendingApprovalCount = 0,
  notifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onClearNotification,
  onClearAllNotifications,
  onOpenReimbursementNotification,
  onOpenExpenseNotification,
  children,
}) => {
  const { isAdmin } = useAuth();

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-transparent text-white flex flex-col">
      {/* Top Header */}
      <Header
        companies={companies}
        selectedCompanyId={selectedCompanyId}
        onSelectCompany={onSelectCompany}
        pendingApprovalCount={pendingApprovalCount}
        onTabChange={onTabChange}
        notifications={notifications}
        onMarkNotificationRead={onMarkNotificationRead}
        onMarkAllNotificationsRead={onMarkAllNotificationsRead}
        onClearNotification={onClearNotification}
        onClearAllNotifications={onClearAllNotifications}
        onOpenReimbursementNotification={onOpenReimbursementNotification}
        onOpenExpenseNotification={onOpenExpenseNotification}
      />

      {/* Android / PWA 1-Tap App Install Banner */}
      <InstallAppPrompt />

      {/* Admin Action Notification Banner */}
      {isAdmin && pendingApprovalCount > 0 && activeTab !== 'admin' && (
        <div className="bg-amber-500/15 border-b border-amber-500/30 px-3 sm:px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2 shadow-inner">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
            <span className="truncate">
              <strong>{pendingApprovalCount} team member{pendingApprovalCount > 1 ? 's' : ''}</strong> awaiting approval.
            </span>
          </div>
          <button
            onClick={() => onTabChange('admin')}
            className="py-1 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold transition-all shrink-0 active:scale-95"
          >
            Review & Approve →
          </button>
        </div>
      )}

      <div className="flex-1 flex w-full max-w-7xl mx-auto min-w-0">
        {/* Desktop Sidebar */}
        <Sidebar activeTab={activeTab} onTabChange={onTabChange} pendingApprovalCount={pendingApprovalCount} />

        {/* Main View Area */}
        <main className="flex-1 min-w-0 w-full max-w-full p-3 sm:p-6 lg:p-8 pb-24 md:pb-8 overflow-x-clip">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <BottomNav activeTab={activeTab} onTabChange={onTabChange} pendingApprovalCount={pendingApprovalCount} />
    </div>
  );
};
