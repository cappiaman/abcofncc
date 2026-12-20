// ==============================================================================
// TOP APPLICATION HEADER (FYN OLED Black + Blue Glow Notifications & Controls)
// ==============================================================================

import React, { useState, useRef, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { AppNotification, Company, DEFAULT_COMPANIES } from '../../types';
import { NavTab } from './BottomNav';
import {
  Wallet,
  Building2,
  LogOut,
  Shield,
  FileSpreadsheet,
  ExternalLink,
  ChevronDown,
  Users,
  Bell,
  CheckCheck,
  FileDown,
  Sun,
  Moon,
  UserCheck,
} from 'lucide-react';

interface HeaderProps {
  companies: Company[];
  selectedCompanyId: string;
  onSelectCompany: (id: string) => void;
  pendingApprovalCount?: number;
  onTabChange?: (tab: NavTab) => void;
  notifications?: AppNotification[];
  onMarkNotificationRead?: (id: string) => void;
  onMarkAllNotificationsRead?: () => void;
  onOpenReimbursementNotification?: (reimbursementId?: string | null) => void;
  onOpenExpenseNotification?: (expenseId?: string | null, notifType?: string) => void;
}

export const Header: React.FC<HeaderProps> = ({
  companies,
  selectedCompanyId,
  onSelectCompany,
  pendingApprovalCount = 0,
  onTabChange,
  notifications = [],
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onOpenReimbursementNotification,
  onOpenExpenseNotification,
}) => {
  const { profile, signOut, isAdmin, isSecondaryAdmin } = useAuth();
  const [isSheetMenuOpen, setIsSheetMenuOpen] = useState(false);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isDaylight, setIsDaylight] = useState<boolean>(() => {
    try {
      return localStorage.getItem('expensetracker_theme') === 'daylight';
    } catch {
      return false;
    }
  });
  const sheetMenuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.classList.toggle('daylight', isDaylight);
    try {
      localStorage.setItem('expensetracker_theme', isDaylight ? 'daylight' : 'dark');
    } catch {
      // ignore storage failure
    }
  }, [isDaylight]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (sheetMenuRef.current && !sheetMenuRef.current.contains(event.target as Node)) {
        setIsSheetMenuOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) {
        setIsNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const effectiveCompanies = companies && companies.length > 0 ? companies : DEFAULT_COMPANIES;
  const currentCompany =
    effectiveCompanies.find((c) => c.id === selectedCompanyId) || effectiveCompanies[0];
  const targetSheetId =
    currentCompany?.google_sheet_id || '1hqdEGXo2GcsJrB49z_DKivLayQUzqq3x8hOzw8tc9Fk';
  const primarySheetUrl = `https://docs.google.com/spreadsheets/d/${targetSheetId}/edit`;

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  const roleBadgeLabel = isAdmin ? 'ADMIN' : isSecondaryAdmin ? 'SEC ADMIN' : null;

  return (
    <header className="relative md:sticky md:top-0 z-30 w-full bg-slate-900/95 backdrop-blur-xl border-b border-slate-800 px-3 pb-2.5 safe-area-pt sm:px-6 sm:py-3">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4 min-w-0">
        {/* App Title & Logo */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl fyn-pill-active text-sky-400 flex items-center justify-center shrink-0">
            <Wallet className="w-4 h-4 sm:w-5 sm:h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
              <span className="font-extrabold text-white text-sm sm:text-base tracking-tight truncate">
                ExpenseTracker
              </span>
              {roleBadgeLabel && (
                <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold fyn-pill-active shrink-0">
                  <Shield className="w-3 h-3 text-sky-400" />
                  {roleBadgeLabel}
                </span>
              )}
              {isAdmin && pendingApprovalCount > 0 && onTabChange && (
                <button
                  onClick={() => onTabChange('admin')}
                  className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition-all animate-pulse shrink-0"
                  title="Click to review pending user approvals"
                >
                  <Users className="w-3 h-3 text-amber-400" />
                  <span>{pendingApprovalCount} Pending</span>
                </button>
              )}
            </div>
            <p className="text-[11px] text-slate-400 hidden sm:block truncate">
              Ulpala Solution &amp; Savana Force
            </p>
          </div>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* Daylight / Dark Mode Toggle */}
          <button
            type="button"
            onClick={() => setIsDaylight((prev) => !prev)}
            aria-label={isDaylight ? 'Switch to Dark Mode' : 'Switch to Daylight Mode'}
            title={isDaylight ? 'Switch to Dark Mode' : 'Switch to Daylight Mode'}
            className="px-2 sm:px-2.5 py-1.5 rounded-xl border border-slate-800 bg-black/80 hover:border-sky-400 text-slate-200 inline-flex items-center gap-1.5 text-xs font-semibold transition-all"
          >
            {isDaylight ? (
              <>
                <Moon className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Night</span>
              </>
            ) : (
              <>
                <Sun className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">Daylight</span>
              </>
            )}
          </button>

          {/* Notification Bell */}
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setIsNotifOpen((prev) => !prev)}
              aria-label="Notifications"
              title="Notifications"
              className={`relative p-1.5 sm:p-2 rounded-xl border transition-all ${
                unreadCount > 0
                  ? 'fyn-pill-active text-sky-300'
                  : 'bg-black/80 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full fyn-blue-glow-dot text-black font-extrabold text-[9px] flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {isNotifOpen && (
              <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] fyn-blue-panel rounded-2xl p-3 z-50 space-y-2">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <Bell className="w-3.5 h-3.5 text-sky-400" />
                    Notifications
                    {unreadCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] fyn-pill-active">
                        {unreadCount} new
                      </span>
                    )}
                  </span>
                  {unreadCount > 0 && onMarkAllNotificationsRead && (
                    <button
                      type="button"
                      onClick={onMarkAllNotificationsRead}
                      className="text-[11px] text-sky-400 hover:text-sky-300 font-semibold inline-flex items-center gap-1"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      Mark all read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-400 py-5 text-center">
                    No notifications yet.
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
                    {notifications.slice(0, 12).map((n) => (
                      <div
                        key={n.id}
                        className={`p-2.5 rounded-xl border text-xs transition-colors ${
                          n.is_read
                            ? 'bg-black/60 border-slate-800 text-slate-400'
                            : 'bg-sky-500/10 border-sky-400/40 text-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-semibold text-white leading-snug">{n.title}</div>
                          {!n.is_read && onMarkNotificationRead && (
                            <button
                              type="button"
                              onClick={() => onMarkNotificationRead(n.id)}
                              className="text-[10px] text-sky-400 hover:underline shrink-0"
                            >
                              Mark read
                            </button>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-300 mt-1 leading-relaxed">{n.message}</p>
                        <div className="flex items-center justify-between gap-2 mt-2 text-[10px] text-slate-500">
                          <span>{new Date(n.created_at).toLocaleString('en-IN')}</span>
                          {n.related_reimbursement_id && onOpenReimbursementNotification && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.is_read) onMarkNotificationRead?.(n.id);
                                setIsNotifOpen(false);
                                onOpenReimbursementNotification(n.related_reimbursement_id);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg fyn-pill-active text-[10px] font-semibold"
                            >
                              <FileDown className="w-3 h-3" />
                              CA PDF / Slip
                            </button>
                          )}
                          {n.related_expense_id && onOpenExpenseNotification && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!n.is_read) onMarkNotificationRead?.(n.id);
                                setIsNotifOpen(false);
                                onOpenExpenseNotification(n.related_expense_id, n.type);
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-semibold"
                            >
                              {n.type === 'expense_chat' ? 'Open Chat →' : 'Reply / Review →'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Permanent Google Sheet button with Dropdown */}
          <div className="relative" ref={sheetMenuRef}>
            <div className="flex items-center">
              <a
                href={primarySheetUrl}
                target="_blank"
                rel="noreferrer"
                title={`Open ${currentCompany?.name || 'Company'} Google Sheet`}
                className="inline-flex items-center gap-1 sm:gap-1.5 py-1.5 px-2 sm:px-3 rounded-l-xl bg-emerald-600/90 hover:bg-emerald-500 border border-emerald-500/40 text-white text-[11px] sm:text-xs font-semibold transition-all active:scale-95"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-100 shrink-0" />
                <span className="hidden sm:inline">
                  {selectedCompanyId ? `${currentCompany?.code} Sheet` : 'Google Sheet'}
                </span>
                <span className="sm:hidden">Sheet</span>
                <ExternalLink className="w-3 h-3 opacity-80 hidden sm:inline" />
              </a>
              <button
                type="button"
                onClick={() => setIsSheetMenuOpen(!isSheetMenuOpen)}
                className="py-1.5 px-1.5 rounded-r-xl bg-emerald-700 hover:bg-emerald-600 border-y border-r border-emerald-500/40 text-emerald-100 text-xs font-semibold transition-all"
                title="Choose Google Sheet"
                aria-label="Choose Google Sheet"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${isSheetMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </div>

            {isSheetMenuOpen && (
              <div className="absolute right-0 mt-2 w-64 max-w-[calc(100vw-1.5rem)] fyn-blue-panel rounded-xl p-2 z-50">
                <div className="px-2 py-1.5 text-[11px] font-semibold text-slate-400 uppercase tracking-wider border-b border-slate-800 mb-1">
                  Live Google Sheets
                </div>
                {effectiveCompanies.map((c) => {
                  const url = `https://docs.google.com/spreadsheets/d/${c.google_sheet_id}/edit`;
                  return (
                    <a
                      key={c.id}
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setIsSheetMenuOpen(false)}
                      className="flex items-center justify-between p-2 rounded-lg hover:bg-slate-800/60 text-xs text-slate-200 transition-colors group"
                    >
                      <div className="flex items-center gap-2 truncate min-w-0">
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="truncate font-medium group-hover:text-emerald-300">
                          {c.name}
                        </span>
                      </div>
                      <ExternalLink className="w-3 h-3 text-slate-500 group-hover:text-emerald-400 shrink-0 ml-2" />
                    </a>
                  );
                })}
              </div>
            )}
          </div>

          {/* Desktop Company Selector */}
          <div className="relative hidden sm:block">
            <div className="flex items-center gap-1.5 bg-black border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-200">
              <Building2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <select
                aria-label="Filter expenses by company"
                value={selectedCompanyId}
                onChange={(e) => onSelectCompany(e.target.value)}
                className="bg-transparent text-white text-xs font-medium focus:outline-none cursor-pointer pr-1 max-w-[180px] truncate"
              >
                <option value="" className="bg-slate-900 text-slate-300">
                  All Companies
                </option>
                {effectiveCompanies.map((c) => (
                  <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Profile -> My Account & Logout */}
          <div className="flex items-center gap-1.5 sm:gap-2 border-l border-slate-800 pl-2 sm:pl-3">
            <button
              type="button"
              onClick={() => onTabChange?.('account')}
              title="Open My Account & HR Profile"
              className="px-2 py-1 rounded-xl bg-black/60 hover:bg-slate-800/70 border border-slate-800 hover:border-sky-500/40 flex items-center gap-1.5 text-left transition-colors"
            >
              {profile?.avatar_url ? (
                <img
                  src={profile.avatar_url}
                  alt={profile.full_name}
                  className="w-6 h-6 rounded-lg object-cover border border-sky-500/40 shrink-0"
                />
              ) : (
                <UserCheck className="w-4 h-4 text-sky-400 shrink-0" />
              )}
              <span className="text-[11px] font-semibold text-white md:hidden">Account</span>
              <div className="text-right hidden md:block">
                <div className="text-xs font-semibold text-white truncate max-w-[130px]">
                  {profile?.full_name || 'Member'}
                </div>
                <div className="text-[10px] text-sky-400 truncate max-w-[130px]">
                  My Account &amp; HR →
                </div>
              </div>
            </button>

            <button
              onClick={signOut}
              title="Sign Out"
              aria-label="Sign Out"
              className="p-1.5 sm:p-2 text-slate-400 hover:text-rose-400 hover:bg-slate-800/70 rounded-xl transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Secondary Row */}
      <div className="sm:hidden mt-2 pt-2 border-t border-slate-800/80 flex items-center gap-2 min-w-0">
        <div className="flex-1 min-w-0 flex items-center gap-1.5 bg-black border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-slate-200">
          <Building2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <select
            aria-label="Filter expenses by company"
            value={selectedCompanyId}
            onChange={(e) => onSelectCompany(e.target.value)}
            className="w-full min-w-0 bg-transparent text-white text-xs font-medium focus:outline-none cursor-pointer truncate"
          >
            <option value="" className="bg-slate-900 text-slate-300">
              All Companies
            </option>
            {effectiveCompanies.map((c) => (
              <option key={c.id} value={c.id} className="bg-slate-900 text-white">
                {c.name} ({c.code})
              </option>
            ))}
          </select>
        </div>

        {roleBadgeLabel && (
          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[10px] font-bold fyn-pill-active shrink-0">
            <Shield className="w-3 h-3 text-sky-400" />
            {roleBadgeLabel}
          </span>
        )}

        {isAdmin && pendingApprovalCount > 0 && onTabChange && (
          <button
            onClick={() => onTabChange('admin')}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0"
          >
            <Users className="w-3 h-3 text-amber-400" />
            <span>{pendingApprovalCount}</span>
          </button>
        )}
      </div>
    </header>
  );
};
