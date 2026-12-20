// ==============================================================================
// MAIN APP COMPONENT
// Orchestrates Auth, Gatekeeping, Realtime updates, and Tab Routing
// ==============================================================================

import React, { useState, useEffect, useCallback } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthScreen } from './components/Auth/AuthScreen';
import { AwaitingApproval } from './components/Auth/AwaitingApproval';
import { AccountBlocked } from './components/Auth/AccountBlocked';
import { AppLayout } from './components/Layout/AppLayout';
import { NavTab } from './components/Layout/BottomNav';
import { ExpenseLogger } from './components/Expenses/ExpenseLogger';
import { ExpenseList } from './components/Expenses/ExpenseList';
import { ProjectManager } from './components/Projects/ProjectManager';
import { SummaryDashboard } from './components/Summary/SummaryDashboard';
import { ReimbursementPanel } from './components/Reimbursements/ReimbursementPanel';
import { ReimbursementHistory } from './components/Reimbursements/ReimbursementHistory';
import { CAPanel } from './components/CA/CAPanel';
import { MyAccountPanel } from './components/Account/MyAccountPanel';
import { ExpenseClarificationModal } from './components/Expenses/ExpenseClarificationModal';
import { ExpenseChatModal } from './components/Expenses/ExpenseChatModal';
import { AdminPanel, AdminSubTab } from './components/Admin/AdminPanel';
import {
  AppNotification,
  Company,
  Expense,
  Project,
  Reimbursement,
  ExpenseCategoryConfig,
  DEFAULT_COMPANIES,
  DEFAULT_EXPENSE_CATEGORIES,
} from './types';
import { generateReimbursementPdf } from './lib/reimbursementPdf';
import { completeOutlookOAuth } from './lib/comms';
import { supabase, isConfigured } from './lib/supabase';
import { AlertCircle, RefreshCw } from 'lucide-react';

const MainContent: React.FC = () => {
  const { user, profile, isLoading, isAdmin, canManageReimbursements, hasPermission } = useAuth();
  const canLogExpense = hasPermission('log_expense');
  const canViewHistory =
    hasPermission('view_own_history') || hasPermission('view_all_expenses');
  const canViewCa = hasPermission('ca_reports');
  const canViewProjects =
    hasPermission('projects_view') || hasPermission('projects_edit');
  const canViewSummary = hasPermission('summary_reports');
  const canAccessAdminOrHr = isAdmin || hasPermission('hr_manage');

  const [activeTab, setActiveTab] = useState<NavTab>('log');

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [activeTab]);

  useEffect(() => {
    try {
      if (localStorage.getItem('expensetracker_theme') === 'daylight') {
        document.documentElement.classList.add('daylight');
      }
    } catch {
      // ignore storage errors
    }
  }, []);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>(DEFAULT_COMPANIES[0].id);
  const [companies, setCompanies] = useState<Company[]>(DEFAULT_COMPANIES);
  const [categories, setCategories] = useState<ExpenseCategoryConfig[]>(DEFAULT_EXPENSE_CATEGORIES);
  const [projects, setProjects] = useState<Project[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [reimbursements, setReimbursements] = useState<Reimbursement[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [pendingApprovalCount, setPendingApprovalCount] = useState<number>(0);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(false);
  const [clarifyingExpense, setClarifyingExpense] = useState<Expense | null>(null);
  const [chattingExpense, setChattingExpense] = useState<Expense | null>(null);
  const [adminInitialSubTab, setAdminInitialSubTab] = useState<AdminSubTab | undefined>(undefined);
  const [oauthFeedback, setOauthFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Load Pending User Approvals count
  const loadPendingApprovals = useCallback(async () => {
    try {
      const { count, error } = await supabase
        .from('profiles')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'pending');

      if (!error && count !== null) {
        setPendingApprovalCount(count);
      }
    } catch (err) {
      console.warn('Error loading pending approvals:', err);
    }
  }, []);

  // Load Companies with robust database fallback & auto-seed
  const loadCompanies = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('companies')
        .select('*')
        .order('name');

      if (!error && data && data.length > 0) {
        setCompanies(data as Company[]);
      } else {
        // If empty in database, seed them
        supabase.from('companies').upsert(DEFAULT_COMPANIES).then(() => {});
        setCompanies(DEFAULT_COMPANIES);
      }
    } catch (err) {
      console.warn('Error fetching companies, using default companies:', err);
      setCompanies(DEFAULT_COMPANIES);
    }
  }, []);

  // Load Expense Categories & Sub-Categories
  const loadCategories = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('expense_categories')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

      if (!error && data && data.length > 0) {
        const normalized = data.map((row: any) => ({
          ...row,
          sub_categories: Array.isArray(row.sub_categories) ? row.sub_categories : [],
        }));
        setCategories(normalized as ExpenseCategoryConfig[]);
      } else {
        setCategories(DEFAULT_EXPENSE_CATEGORIES);
      }
    } catch (err) {
      console.warn('Error loading categories, using defaults:', err);
      setCategories(DEFAULT_EXPENSE_CATEGORIES);
    }
  }, []);

  // Load Projects
  const loadProjects = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('projects')
        .select('*')
        .order('name');

      if (error) throw error;
      setProjects((data as Project[]) || []);
    } catch (err) {
      console.error('Error fetching projects:', err);
    }
  }, []);

  // Load Expenses with joins
  const loadExpenses = useCallback(async () => {
    setIsLoadingData(true);
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select(`
          *,
          company:companies(*),
          project:projects(name, code),
          user:profiles(full_name, email)
        `)
        .order('expense_date', { ascending: false })
        .order('expense_time', { ascending: false });

      if (error) throw error;
      setExpenses((data as Expense[]) || []);
    } catch (err) {
      console.error('Error fetching expenses:', err);
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  // Load Reimbursements
  const loadReimbursements = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('reimbursements')
        .select('*, company:companies(*)')
        .order('created_at', { ascending: false });

      if (!error && data) {
        setReimbursements(data as Reimbursement[]);
      }
    } catch (err) {
      console.warn('Error fetching reimbursements:', err);
    }
  }, []);

  // Load Notifications for signed-in user
  const loadNotifications = useCallback(async () => {
    if (!user?.id) return;
    try {
      const { data, error } = await supabase
        .from('notifications')
        .select('*')
        .eq('recipient_user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(30);

      if (!error && data) {
        setNotifications(data as AppNotification[]);
      }
    } catch (err) {
      console.warn('Error fetching notifications:', err);
    }
  }, [user?.id]);

  const handleMarkNotificationRead = async (notificationId: string) => {
    setNotifications((prev) =>
      prev.map((n) => (n.id === notificationId ? { ...n, is_read: true } : n))
    );
    await supabase.from('notifications').update({ is_read: true }).eq('id', notificationId);
  };

  const handleMarkAllNotificationsRead = async () => {
    if (!user?.id) return;
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('recipient_user_id', user.id)
      .eq('is_read', false);
  };

  const handleClearNotification = async (notificationId: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
    await supabase.from('notifications').delete().eq('id', notificationId);
  };

  const handleClearAllNotifications = async () => {
    if (!user?.id) return;
    setNotifications([]);
    await supabase.from('notifications').delete().eq('recipient_user_id', user.id);
  };

  const handleOpenReimbursementNotification = async (reimbursementId?: string | null) => {
    if (!reimbursementId) return;
    const match = reimbursements.find((r) => r.id === reimbursementId);
    if (match) {
      const rmbIdSet = new Set(match.expense_ids || []);
      const linkedExpenses = expenses.filter(
        (e) => e.reimbursement_id === match.id || rmbIdSet.has(e.id)
      );
      const comp = companies.find((c) => c.id === match.company_id) || companies[0];
      await generateReimbursementPdf({
        reimbursement: match,
        expenses: linkedExpenses,
        company: comp,
      });
    } else if (canManageReimbursements) {
      setActiveTab('reimbursements');
    }
  };

  const handleOpenExpenseNotification = (expenseId?: string | null, notifType?: string) => {
    if (!expenseId) return;
    const match = expenses.find((e) => e.id === expenseId);
    if (match) {
      if (notifType === 'expense_chat') {
        setChattingExpense(match);
      } else {
        setClarifyingExpense(match);
      }
    } else {
      setActiveTab('history');
    }
  };

  const myDisapprovedExpenses = expenses.filter(
    (e) => user?.id && e.user_id === user.id && e.review_status === 'disapproved'
  );

  // Deep-link support: opening `https://abcofncc.in/?expense=<id>&open=chat|clarify`
  // from a WhatsApp correction alert lands directly on that expense's reply/proof modal.
  useEffect(() => {
    if (!user || isLoading || expenses.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const expenseId = params.get('expense');
    const openMode = params.get('open');
    if (!expenseId) return;

    const match = expenses.find((e) => e.id === expenseId);
    if (match) {
      if (openMode === 'chat') {
        setChattingExpense(match);
      } else {
        setClarifyingExpense(match);
      }
      params.delete('expense');
      params.delete('open');
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        '',
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`
      );
    }
  }, [user, isLoading, expenses]);

  // Ensure active tab is always allowed for the current signed-in user/role (even when switching accounts in the same tab)
  useEffect(() => {
    if (!user || isLoading || !profile) return;
    const isAllowed: Record<NavTab, boolean> = {
      log: canLogExpense,
      history: canViewHistory,
      reimbursements: canManageReimbursements,
      reimbursement_history:
        canManageReimbursements ||
        hasPermission('reimbursement_history_all') ||
        hasPermission('my_account'),
      ca_panel: canViewCa,
      projects: canViewProjects,
      summary: canViewSummary,
      account: hasPermission('my_account'),
      admin: canAccessAdminOrHr,
    };
    if (!isAllowed[activeTab]) {
      const nextTab = (
        canLogExpense
          ? 'log'
          : canViewCa
          ? 'ca_panel'
          : canViewHistory
          ? 'history'
          : hasPermission('my_account')
          ? 'account'
          : 'reimbursement_history'
      ) as NavTab;
      setActiveTab(nextTab);
    }
  }, [
    user?.id,
    profile?.role,
    isLoading,
    activeTab,
    canLogExpense,
    canViewHistory,
    canManageReimbursements,
    canViewCa,
    canViewProjects,
    canViewSummary,
    canAccessAdminOrHr,
  ]);

  // Intercept Microsoft Outlook OAuth redirect callback (`?code=...&state=outlook_oauth_abcofncc`)
  useEffect(() => {
    if (!user || !isAdmin) return;
    const params = new URLSearchParams(window.location.search);
    const state = params.get('state') || '';
    if (!state.startsWith('outlook_oauth')) return;

    const code = params.get('code');
    const oauthErr = params.get('error_description') || params.get('error');
    window.history.replaceState({}, '', window.location.pathname);

    if (oauthErr) {
      setOauthFeedback({ type: 'error', text: `Outlook OAuth error: ${oauthErr}` });
      setAdminInitialSubTab('integrations');
      setActiveTab('admin');
      return;
    }

    if (code) {
      completeOutlookOAuth(code)
        .then((res) => {
          setOauthFeedback({
            type: 'success',
            text: `Outlook connected (${res.connected_email})! You can now send CA PDFs directly from Outlook.`,
          });
          setAdminInitialSubTab('integrations');
          setActiveTab('admin');
        })
        .catch((err) => {
          setOauthFeedback({
            type: 'error',
            text: `Outlook connection failed: ${err?.message || 'Unknown error'}`,
          });
          setAdminInitialSubTab('integrations');
          setActiveTab('admin');
        });
    }
  }, [user, isAdmin]);

  useEffect(() => {
    if (user) {
      loadCompanies();
      loadCategories();
      loadProjects();
      loadExpenses();
      loadReimbursements();
      loadNotifications();
      loadPendingApprovals();

      // Listen for realtime expense changes
      const channel = supabase
        .channel('expenses-changes')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'expenses' },
          () => {
            loadExpenses();
          }
        )
        .subscribe();

      // Listen for realtime category changes
      const categoriesChannel = supabase
        .channel('categories-changes')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'expense_categories' },
          () => {
            loadCategories();
          }
        )
        .subscribe();

      // Listen for realtime profiles changes (e.g. new signups needing approval)
      const profilesChannel = supabase
        .channel('profiles-admin-watch')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'profiles' },
          () => {
            loadPendingApprovals();
          }
        )
        .subscribe();

      // Listen for realtime reimbursements & user notifications
      const reimbursementsChannel = supabase
        .channel('reimbursements-watch')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'reimbursements' },
          () => {
            loadReimbursements();
            loadExpenses();
          }
        )
        .subscribe();

      const notificationsChannel = supabase
        .channel(`notifications-${user.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'notifications',
            filter: `recipient_user_id=eq.${user.id}`,
          },
          () => {
            loadNotifications();
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
        supabase.removeChannel(categoriesChannel);
        supabase.removeChannel(profilesChannel);
        supabase.removeChannel(reimbursementsChannel);
        supabase.removeChannel(notificationsChannel);
      };
    }
  }, [
    user,
    loadCompanies,
    loadCategories,
    loadProjects,
    loadExpenses,
    loadReimbursements,
    loadNotifications,
    loadPendingApprovals,
  ]);

  // Loading Screen
  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-4">
        <div className="w-8 h-8 border-2 border-sky-500 border-t-transparent rounded-full animate-spin mb-3" />
        <p className="text-xs text-slate-400 font-medium">Loading ExpenseTracker...</p>
      </div>
    );
  }

  // Not signed in
  if (!user) {
    return <AuthScreen />;
  }

  // Gatekeeping: Pending Approval
  if (profile?.status === 'pending') {
    return <AwaitingApproval />;
  }

  // Gatekeeping: Rejected or Deactivated
  if (profile?.status === 'rejected' || profile?.status === 'deactivated') {
    return <AccountBlocked />;
  }

  return (
    <AppLayout
      companies={companies}
      selectedCompanyId={selectedCompanyId}
      onSelectCompany={setSelectedCompanyId}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      pendingApprovalCount={pendingApprovalCount}
      notifications={notifications}
      onMarkNotificationRead={handleMarkNotificationRead}
      onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
      onClearNotification={handleClearNotification}
      onClearAllNotifications={handleClearAllNotifications}
      onOpenReimbursementNotification={handleOpenReimbursementNotification}
      onOpenExpenseNotification={handleOpenExpenseNotification}
    >
      {oauthFeedback && (
        <div
          className={`mb-4 p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
            oauthFeedback.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
          }`}
        >
          <span>{oauthFeedback.text}</span>
          <button
            type="button"
            onClick={() => setOauthFeedback(null)}
            className="underline font-semibold"
          >
            Dismiss
          </button>
        </div>
      )}

      {myDisapprovedExpenses.length > 0 && (
        <div className="mb-4 p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="text-rose-200">
            <strong>Action Required:</strong> {myDisapprovedExpenses.length} expense
            {myDisapprovedExpenses.length > 1 ? 's' : ''} queried by Admin (
            <span className="font-mono">{myDisapprovedExpenses[0].receipt_code}</span>). Reply &amp; upload missing proof.
          </div>
          <button
            type="button"
            onClick={() => setClarifyingExpense(myDisapprovedExpenses[0])}
            className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-400 text-black font-bold shrink-0"
          >
            Reply &amp; Upload Proof →
          </button>
        </div>
      )}
      {activeTab === 'log' && canLogExpense && (
        <ExpenseLogger
          companies={companies}
          projects={projects}
          categories={categories}
          onExpenseCreated={(keepLogging = false) => {
            loadExpenses();
            if (!keepLogging) {
              setActiveTab('history');
            }
          }}
          defaultCompanyId={selectedCompanyId}
        />
      )}

      {activeTab === 'history' && canViewHistory && (
        <ExpenseList
          expenses={expenses}
          companies={companies}
          projects={projects}
          categories={categories}
          onRefresh={loadExpenses}
          selectedCompanyId={selectedCompanyId}
          onOpenReimbursementHistory={() => setActiveTab('reimbursement_history')}
        />
      )}

      {activeTab === 'reimbursements' && canManageReimbursements && (
        <ReimbursementPanel
          expenses={expenses}
          companies={companies}
          reimbursements={reimbursements}
          onRefresh={() => {
            loadExpenses();
            loadReimbursements();
            loadNotifications();
          }}
          selectedCompanyId={selectedCompanyId}
          onOpenReimbursementHistory={() => setActiveTab('reimbursement_history')}
          onOpenIntegrationsSetup={() => {
            if (isAdmin) {
              setAdminInitialSubTab('integrations');
              setActiveTab('admin');
            }
          }}
        />
      )}

      {activeTab === 'reimbursement_history' && (
        <ReimbursementHistory
          expenses={expenses}
          reimbursements={reimbursements}
          companies={companies}
          selectedCompanyId={selectedCompanyId}
          onRefresh={() => {
            loadExpenses();
            loadReimbursements();
            loadNotifications();
          }}
          onBackToPayouts={
            canManageReimbursements ? () => setActiveTab('reimbursements') : undefined
          }
          onOpenIntegrationsSetup={
            isAdmin
              ? () => {
                  setAdminInitialSubTab('integrations');
                  setActiveTab('admin');
                }
              : undefined
          }
        />
      )}

      {activeTab === 'ca_panel' && canViewCa && (
        <CAPanel
          expenses={expenses}
          reimbursements={reimbursements}
          companies={companies}
          selectedCompanyId={selectedCompanyId}
          onOpenIntegrationsSetup={
            isAdmin
              ? () => {
                  setAdminInitialSubTab('integrations');
                  setActiveTab('admin');
                }
              : undefined
          }
        />
      )}

      {activeTab === 'projects' && canViewProjects && (
        <ProjectManager
          projects={projects}
          companies={companies}
          expenses={expenses}
          onProjectsChanged={loadProjects}
          selectedCompanyId={selectedCompanyId}
        />
      )}

      {activeTab === 'summary' && canViewSummary && (
        <SummaryDashboard
          expenses={expenses}
          companies={companies}
          selectedCompanyId={selectedCompanyId}
          canManageReimbursements={canManageReimbursements}
          onOpenReimbursements={() => setActiveTab('reimbursements')}
          onOpenReimbursementHistory={() => setActiveTab('reimbursement_history')}
          onOpenCaPanel={() => setActiveTab('ca_panel')}
        />
      )}

      {activeTab === 'account' && (
        <MyAccountPanel
          expenses={expenses}
          reimbursements={reimbursements}
          projects={projects}
          companies={companies}
          onOpenReimbursementHistory={() => setActiveTab('reimbursement_history')}
        />
      )}

      {activeTab === 'admin' && canAccessAdminOrHr && (
        <AdminPanel
          companies={companies}
          categories={categories}
          expenses={expenses}
          initialSubTab={adminInitialSubTab}
          onCompaniesChanged={loadCompanies}
          onCategoriesChanged={loadCategories}
          onExpensesChanged={loadExpenses}
        />
      )}

      <ExpenseClarificationModal
        expense={clarifyingExpense}
        onClose={() => setClarifyingExpense(null)}
        onUpdated={() => {
          loadExpenses();
          loadNotifications();
        }}
      />

      <ExpenseChatModal
        expense={chattingExpense}
        onClose={() => setChattingExpense(null)}
        onUpdated={() => {
          loadExpenses();
          loadNotifications();
        }}
      />
    </AppLayout>
  );
};

export function App() {
  return (
    <AuthProvider>
      <MainContent />
    </AuthProvider>
  );
}

export default App;
