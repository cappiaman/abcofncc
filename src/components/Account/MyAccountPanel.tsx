// ==============================================================================
// MY ACCOUNT & HR PROFILE PANEL (Accessible to Every Approved Team Member)
// Shows Joining Date, Tenure, Worked Days & Attendance Check-In, Assigned
// Projects, Indian HR/KYC/Payout Details, and Personal Reimbursement History
// ==============================================================================

import React, { useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  Camera,
  CreditCard,
  Download,
  ExternalLink,
  FolderKanban,
  HeartPulse,
  History,
  MapPin,
  MessageCircle,
  Paperclip,
  Phone,
  RefreshCw,
  Save,
  Shield,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AttendanceLog,
  Company,
  DEFAULT_COMPANIES,
  Expense,
  Project,
  Reimbursement,
} from '../../types';
import { supabase } from '../../lib/supabase';
import { generateReimbursementPdf } from '../../lib/reimbursementPdf';
import { buildActivateWhatsAppAlertsUrl } from '../../lib/comms';
import { formatDate, formatINR, getExpenseProjectIds, getTodayDateStr } from '../../lib/utils';
import { ReceiptPreviewModal } from '../Expenses/ReceiptPreviewModal';

interface MyAccountPanelProps {
  expenses: Expense[];
  reimbursements: Reimbursement[];
  projects: Project[];
  companies: Company[];
  onOpenReimbursementHistory?: () => void;
}

function calcTenureLabel(joinDateStr: string): { days: number; label: string } {
  const join = new Date(`${joinDateStr}T00:00:00`);
  if (isNaN(join.getTime())) return { days: 0, label: '—' };
  const diffMs = Math.max(0, Date.now() - join.getTime());
  const days = Math.floor(diffMs / 86_400_000) + 1;
  const years = Math.floor(days / 365);
  const months = Math.floor((days % 365) / 30);
  const remDays = days % 30;
  if (years > 0) return { days, label: `${years}y ${months}m` };
  if (months > 0) return { days, label: `${months}m ${remDays}d` };
  return { days, label: `${days} day${days === 1 ? '' : 's'}` };
}

export const MyAccountPanel: React.FC<MyAccountPanelProps> = ({
  expenses,
  reimbursements,
  projects,
  companies,
  onOpenReimbursementHistory,
}) => {
  const { user, profile, refreshProfile } = useAuth();
  const effectiveCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>([]);
  const [isLoadingAttendance, setIsLoadingAttendance] = useState(false);
  const [isMarkingAttendance, setIsMarkingAttendance] = useState(false);
  const [attendanceNote, setAttendanceNote] = useState('');

  // Editable Personal HR Form State
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [upiId, setUpiId] = useState('');
  const [bankLast4, setBankLast4] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [aadhaarLast4, setAadhaarLast4] = useState('');
  const [dob, setDob] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [address, setAddress] = useState('');
  const [emergencyName, setEmergencyName] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');

  const [isSavingHr, setIsSavingHr] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [hrSaveFeedback, setHrSaveFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [generatingPdfId, setGeneratingPdfId] = useState<string | null>(null);
  const [previewExpense, setPreviewExpense] = useState<Expense | null>(null);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.full_name || '');
    setPhone(profile.phone || '');
    setUpiId(profile.upi_id || '');
    setBankLast4(profile.bank_account_last4 || '');
    setBankIfsc(profile.bank_ifsc || '');
    setPanNumber(profile.pan_number || '');
    setAadhaarLast4(profile.aadhaar_last4 || '');
    setDob(profile.date_of_birth || '');
    setBloodGroup(profile.blood_group || '');
    setAddress(profile.address || '');
    setEmergencyName(profile.emergency_contact_name || '');
    setEmergencyPhone(profile.emergency_contact_phone || '');
  }, [profile]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.id) return;
    setIsUploadingAvatar(true);
    setHrSaveFeedback(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const size = 240;
            const canvas = document.createElement('canvas');
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext('2d');
            if (!ctx) return reject(new Error('Canvas unavailable'));
            const minSide = Math.min(img.width, img.height);
            const sx = (img.width - minSide) / 2;
            const sy = (img.height - minSide) / 2;
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.onerror = () => reject(new Error('Invalid image file'));
          img.src = String(reader.result || '');
        };
        reader.onerror = () => reject(new Error('Could not read file'));
        reader.readAsDataURL(file);
      });

      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: dataUrl, updated_at: new Date().toISOString() })
        .eq('id', user.id);
      if (error) throw error;
      await refreshProfile();
      setHrSaveFeedback({ type: 'success', text: 'Profile photo updated!' });
    } catch (err: any) {
      setHrSaveFeedback({ type: 'error', text: err?.message || 'Failed to upload photo.' });
    } finally {
      setIsUploadingAvatar(false);
      e.target.value = '';
    }
  };

  const loadAttendance = async () => {
    if (!user?.id) return;
    setIsLoadingAttendance(true);
    try {
      const { data } = await supabase
        .from('attendance_logs')
        .select('*')
        .eq('user_id', user.id)
        .order('work_date', { ascending: false })
        .limit(90);
      if (data) setAttendanceLogs(data as AttendanceLog[]);
    } finally {
      setIsLoadingAttendance(false);
    }
  };

  useEffect(() => {
    loadAttendance();
  }, [user?.id]);

  const todayStr = getTodayDateStr();
  const todayAttendance = attendanceLogs.find((a) => a.work_date === todayStr);

  const handleMarkAttendance = async (status: 'present' | 'half_day' | 'wfh' | 'leave') => {
    if (!user?.id) return;
    setIsMarkingAttendance(true);
    try {
      const { error } = await supabase.from('attendance_logs').upsert(
        {
          user_id: user.id,
          work_date: todayStr,
          status,
          note: attendanceNote.trim(),
        },
        { onConflict: 'user_id,work_date' }
      );
      if (error) throw error;
      setAttendanceNote('');
      await loadAttendance();
    } catch (err: any) {
      alert(`Could not log attendance: ${err?.message || 'Unknown error'}`);
    } finally {
      setIsMarkingAttendance(false);
    }
  };

  const handleSavePersonalHr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.id) return;
    setHrSaveFeedback(null);
    setIsSavingHr(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({
          full_name: fullName.trim() || profile?.full_name || 'Member',
          phone: phone.trim(),
          upi_id: upiId.trim(),
          bank_account_last4: bankLast4.trim().slice(-4),
          bank_ifsc: bankIfsc.trim().toUpperCase(),
          pan_number: panNumber.trim().toUpperCase(),
          aadhaar_last4: aadhaarLast4.trim().slice(-4),
          date_of_birth: dob || null,
          blood_group: bloodGroup.trim(),
          address: address.trim(),
          emergency_contact_name: emergencyName.trim(),
          emergency_contact_phone: emergencyPhone.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', user.id);

      if (error) throw error;
      await refreshProfile();
      setHrSaveFeedback({
        type: 'success',
        text: 'Your HR, Bank/UPI & Emergency details have been saved.',
      });
    } catch (err: any) {
      setHrSaveFeedback({
        type: 'error',
        text: err?.message || 'Failed to save HR details.',
      });
    } finally {
      setIsSavingHr(false);
    }
  };

  const joiningDateStr =
    profile?.joining_date || (profile?.created_at ? profile.created_at.slice(0, 10) : todayStr);
  const tenure = calcTenureLabel(joiningDateStr);

  // My Expenses & Active Working Days
  const myExpenses = useMemo(() => {
    if (!user?.id) return [];
    return expenses.filter((e) => e.user_id === user.id);
  }, [expenses, user?.id]);

  const distinctFieldExpenseDays = useMemo(() => {
    const dates = new Set(myExpenses.map((e) => e.expense_date).filter(Boolean));
    return dates.size;
  }, [myExpenses]);

  const loggedPresentDays = useMemo(() => {
    const workDates = new Set<string>();
    attendanceLogs.forEach((a) => {
      if (a.status !== 'leave') workDates.add(a.work_date);
    });
    myExpenses.forEach((e) => {
      if (e.expense_date) workDates.add(e.expense_date);
    });
    return {
      attendanceCount: attendanceLogs.filter((a) => a.status !== 'leave').length,
      combinedActiveDays:
        typeof profile?.working_days_override === 'number'
          ? profile.working_days_override
          : workDates.size,
    };
  }, [attendanceLogs, myExpenses, profile?.working_days_override]);

  // Projects assigned (explicitly via people_involved OR implicitly via expenses logged)
  const assignedProjects = useMemo(() => {
    const myNameLower = (profile?.full_name || '').toLowerCase().trim();
    const myEmailLower = (profile?.email || user?.email || '').toLowerCase().trim();

    const spentByProject = new Map<string, { amount: number; count: number }>();
    myExpenses.forEach((exp) => {
      for (const pid of getExpenseProjectIds(exp)) {
        const prev = spentByProject.get(pid) || { amount: 0, count: 0 };
        spentByProject.set(pid, {
          amount: prev.amount + Number(exp.amount || 0),
          count: prev.count + 1,
        });
      }
    });

    return projects
      .map((proj) => {
        const peopleText = (proj.people_involved || '').toLowerCase();
        const explicitlyAssigned =
          (myNameLower && peopleText.includes(myNameLower)) ||
          (myEmailLower && peopleText.includes(myEmailLower));
        const stats = spentByProject.get(proj.id) || { amount: 0, count: 0 };
        return {
          project: proj,
          explicitlyAssigned,
          loggedAmount: stats.amount,
          loggedCount: stats.count,
        };
      })
      .filter((item) => item.explicitlyAssigned || item.loggedCount > 0);
  }, [projects, myExpenses, profile?.full_name, profile?.email, user?.email]);

  // My Reimbursements
  const myReimbursements = useMemo(() => {
    const myEmailLower = (profile?.email || user?.email || '').toLowerCase();
    const myNameLower = (profile?.full_name || '').toLowerCase();
    return reimbursements.filter(
      (r) =>
        (user?.id && r.recipient_user_id === user.id) ||
        (myEmailLower && (r.recipient_email || '').toLowerCase() === myEmailLower) ||
        (myNameLower && r.recipient_name.toLowerCase() === myNameLower)
    );
  }, [reimbursements, user?.id, profile?.email, user?.email, profile?.full_name]);

  const activeMyVouchers = myReimbursements.filter((r) => r.status !== 'cancelled');
  const totalReimbursedAmt = activeMyVouchers.reduce((s, r) => s + Number(r.total_amount || 0), 0);

  const personalClaimsSummary = useMemo(() => {
    let pendingAmt = 0;
    let approvedUnpaidAmt = 0;
    let queriedCount = 0;
    myExpenses.forEach((e) => {
      const isPersonal = e.paid_from === 'Personal Account' || e.paid_from === 'Personal Cash';
      if (!isPersonal) return;
      if (e.review_status === 'disapproved') queriedCount += 1;
      const rem = Math.max(0, Number(e.amount || 0) - Number(e.reimbursed_amount || 0));
      if (e.reimbursement_status === 'reimbursed' || rem <= 0.01) return;
      if (e.review_status === 'approved') approvedUnpaidAmt += rem;
      else pendingAmt += rem;
    });
    return { pendingAmt, approvedUnpaidAmt, queriedCount };
  }, [myExpenses]);

  const handleDownloadSlipPdf = async (rmb: Reimbursement) => {
    setGeneratingPdfId(rmb.id);
    try {
      const rmbIdSet = new Set(rmb.expense_ids || []);
      const linked = expenses.filter((e) => e.reimbursement_id === rmb.id || rmbIdSet.has(e.id));
      const comp = effectiveCompanies.find((c) => c.id === rmb.company_id) || effectiveCompanies[0];
      await generateReimbursementPdf({
        reimbursement: rmb,
        expenses: linked,
        company: comp,
      });
    } catch (err) {
      console.error('Failed to download voucher PDF:', err);
    } finally {
      setGeneratingPdfId(null);
    }
  };

  const roleLabel =
    profile?.role === 'admin'
      ? 'Primary Admin'
      : profile?.role === 'secondary_admin'
      ? 'Secondary Admin'
      : 'Team Member';

  return (
    <div className="space-y-6 pb-8">
      {/* HR Identity Hero Banner */}
      <div className="fyn-blue-panel rounded-2xl p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="relative shrink-0">
            {profile?.avatar_url ? (
              <img
                src={profile.avatar_url}
                alt={profile.full_name}
                className="w-16 h-16 rounded-2xl object-cover border-2 border-sky-500/50 shadow-md"
              />
            ) : (
              <div className="w-16 h-16 rounded-2xl fyn-pill-active flex items-center justify-center">
                <UserCheck className="w-7 h-7 text-sky-400" />
              </div>
            )}
            <label
              title="Upload Profile Photo"
              className="mt-1.5 w-full px-2 py-1 rounded-lg bg-black border border-slate-700 hover:border-sky-400 text-[10px] font-semibold text-sky-300 flex items-center justify-center gap-1 cursor-pointer"
            >
              {isUploadingAvatar ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <Camera className="w-3 h-3" />
              )}
              <span>{isUploadingAvatar ? '...' : 'Photo'}</span>
              <input
                type="file"
                accept="image/*"
                onChange={handleAvatarUpload}
                className="hidden"
              />
            </label>
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-bold text-white truncate">
                {profile?.full_name || user?.email}
              </h2>
              {profile?.employee_code && (
                <span className="px-2 py-0.5 rounded-lg bg-black border border-slate-800 text-[11px] font-mono text-sky-300">
                  {profile.employee_code}
                </span>
              )}
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 inline-flex items-center gap-1">
                <BadgeCheck className="w-3 h-3" />
                {roleLabel} • Approved
              </span>
            </div>

            <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>{profile?.email || user?.email}</span>
              {profile?.designation && (
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <Briefcase className="w-3.5 h-3.5 text-sky-400" />
                  {profile.designation}
                  {profile?.department ? ` (${profile.department})` : ''}
                </span>
              )}
              {profile?.work_location && (
                <span className="inline-flex items-center gap-1 text-slate-300">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  {profile.work_location}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2.5 shrink-0">
          <div className="p-2.5 sm:p-3 rounded-xl bg-black/70 border border-slate-800 text-center">
            <div className="text-[10px] text-slate-400 uppercase font-semibold">Joining Date</div>
            <div className="text-xs sm:text-sm font-bold text-white mt-0.5">
              {formatDate(joiningDateStr)}
            </div>
            <div className="text-[10px] text-sky-400">{tenure.label} tenure</div>
          </div>

          <div className="p-2.5 sm:p-3 rounded-xl bg-black/70 border border-slate-800 text-center">
            <div className="text-[10px] text-slate-400 uppercase font-semibold">Worked Days</div>
            <div className="text-xs sm:text-sm font-bold font-mono text-emerald-400 mt-0.5">
              {loggedPresentDays.combinedActiveDays} Days
            </div>
            <div className="text-[10px] text-slate-400">
              {distinctFieldExpenseDays} expense days
            </div>
          </div>

          <div className="p-2.5 sm:p-3 rounded-xl bg-black/70 border border-slate-800 text-center">
            <div className="text-[10px] text-slate-400 uppercase font-semibold">Projects</div>
            <div className="text-xs sm:text-sm font-bold font-mono text-sky-300 mt-0.5">
              {assignedProjects.length}
            </div>
            <div className="text-[10px] text-slate-400">Assigned / Active</div>
          </div>
        </div>
      </div>

      {/* Free Official WhatsApp Alerts Banner (1-Tap 24h Window Activation) */}
      <div className="rounded-2xl p-3.5 sm:p-4 bg-emerald-500/10 border border-emerald-500/30 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center shrink-0">
            <MessageCircle className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-white">
              Free Official WhatsApp Alerts &amp; PDF Slips (ABC of NCC • +91 87663 34509)
            </div>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Tap once to send <strong>&quot;Hi&quot;</strong> on WhatsApp so you receive instant
              correction links, approval alerts, and PDF slips free for 24 hours.
              {!profile?.phone && (
                <span className="text-amber-300">
                  {' '}
                  Make sure your phone number is saved in your profile below.
                </span>
              )}
            </p>
          </div>
        </div>
        <a
          href={buildActivateWhatsAppAlertsUrl()}
          target="_blank"
          rel="noopener noreferrer"
          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 transition-colors"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          <span>Activate WhatsApp Alerts</span>
        </a>
      </div>

      {/* Attendance & Worked Days + HR Official Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Daily Worked Days / Attendance Check-In */}
        <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-400" />
                <span>Worked Days &amp; Daily Attendance</span>
              </h3>
              <p className="text-[11px] text-slate-400">
                Today ({formatDate(todayStr)}):{' '}
                <strong className={todayAttendance ? 'text-emerald-400' : 'text-amber-300'}>
                  {todayAttendance ? `Marked ${todayAttendance.status.toUpperCase()}` : 'Not marked yet'}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={loadAttendance}
              className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-400 hover:text-white"
              title="Refresh attendance"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingAttendance ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="space-y-2">
            <input
              type="text"
              value={attendanceNote}
              onChange={(e) => setAttendanceNote(e.target.value)}
              placeholder="Optional site/shift note for today (e.g. Delhi warehouse dispatch)"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-xs text-white"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(['present', 'wfh', 'half_day', 'leave'] as const).map((st) => {
                const isTodayThis = todayAttendance?.status === st;
                const labelMap = {
                  present: 'Present (Site)',
                  wfh: 'WFH / Remote',
                  half_day: 'Half Day',
                  leave: 'On Leave',
                };
                return (
                  <button
                    key={st}
                    type="button"
                    disabled={isMarkingAttendance}
                    onClick={() => handleMarkAttendance(st)}
                    className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition-all ${
                      isTodayThis
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-black border-slate-800 text-slate-300 hover:border-sky-400'
                    }`}
                  >
                    {labelMap[st]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Recent Attendance Log Pills */}
          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400">
              Recent Attendance Logs ({attendanceLogs.length})
            </div>
            {attendanceLogs.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No daily check-ins yet. Active days with logged expenses ({distinctFieldExpenseDays})
                automatically count toward worked days.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {attendanceLogs.slice(0, 14).map((a) => (
                  <span
                    key={a.id}
                    className={`px-2 py-1 rounded-lg text-[10px] font-mono border ${
                      a.status === 'leave'
                        ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    }`}
                  >
                    {formatDate(a.work_date)} • {a.status.toUpperCase()}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Official HR & Employment Summary Card */}
        <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Shield className="w-4 h-4 text-sky-400" />
            <span>Official HR Record &amp; Employment Overview</span>
          </h3>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Employee ID</div>
              <div className="font-mono font-semibold text-white mt-0.5">
                {profile?.employee_code || 'Assigned by HR'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Employment Type</div>
              <div className="font-semibold text-white mt-0.5">
                {profile?.employment_type || 'Full-Time'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Designation / Dept</div>
              <div className="font-semibold text-white mt-0.5 truncate">
                {profile?.designation || roleLabel}
                {profile?.department ? ` • ${profile.department}` : ''}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Reporting Manager</div>
              <div className="font-semibold text-white mt-0.5 truncate">
                {profile?.reporting_manager || 'Aman Yadav (Director)'}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Date of Joining</div>
              <div className="font-semibold text-sky-300 mt-0.5">{formatDate(joiningDateStr)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-black/60 border border-slate-800">
              <div className="text-[10px] text-slate-400">Work Location</div>
              <div className="font-semibold text-white mt-0.5 truncate">
                {profile?.work_location || 'New Delhi / Field'}
              </div>
            </div>
          </div>

          {profile?.hr_notes && (
            <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-[11px] text-sky-200">
              <strong>HR Remarks:</strong> {profile.hr_notes}
            </div>
          )}
        </div>
      </div>

      {/* Assigned Projects Section */}
      <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-3">
        <h3 className="text-sm font-bold text-white flex items-center gap-2">
          <FolderKanban className="w-4 h-4 text-sky-400" />
          <span>Projects Assigned &amp; Active ({assignedProjects.length})</span>
        </h3>

        {assignedProjects.length === 0 ? (
          <p className="text-xs text-slate-400 py-3">
            No projects explicitly assigned yet. When HR lists your name on a project or you log an
            expense tagged to a project, it appears here automatically.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {assignedProjects.map(({ project, explicitlyAssigned, loggedAmount, loggedCount }) => (
              <div
                key={project.id}
                className="p-3.5 rounded-xl bg-black/60 border border-slate-800 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {project.code && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 font-mono text-[10px] font-bold">
                          {project.code}
                        </span>
                      )}
                      <span className="font-bold text-white text-xs truncate">{project.name}</span>
                    </div>
                    {project.client_name && (
                      <div className="text-[11px] text-slate-400 truncate mt-0.5">
                        Client: {project.client_name}
                      </div>
                    )}
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 uppercase shrink-0">
                    {project.status}
                  </span>
                </div>

                <div className="text-[11px] text-slate-400 space-y-0.5">
                  {project.project_location && <div>Location: {project.project_location}</div>}
                  {project.manufacturing_unit && <div>Unit: {project.manufacturing_unit}</div>}
                  <div className="text-sky-300 font-medium">
                    {explicitlyAssigned ? '• Assigned on Roster' : '• Worked via Expense Logs'} ({loggedCount}{' '}
                    bills • {formatINR(loggedAmount)})
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Personal KYC, Payout Bank/UPI & Emergency Contact Form */}
      <form onSubmit={handleSavePersonalHr} className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <BadgeCheck className="w-4 h-4 text-sky-400" />
              <span>Personal HR, KYC &amp; Reimbursement Bank / UPI Details</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Keep your WhatsApp number, UPI ID, PAN, bank info &amp; emergency contact up to date.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-slate-400 font-medium mb-1">Full Name</label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1 flex items-center gap-1">
              <Phone className="w-3 h-3 text-emerald-400" /> WhatsApp / Mobile (+91)
            </label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98XXXXXXXX"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1 flex items-center gap-1">
              <Wallet className="w-3 h-3 text-sky-400" /> UPI ID (For Fast Payouts)
            </label>
            <input
              type="text"
              value={upiId}
              onChange={(e) => setUpiId(e.target.value)}
              placeholder="name@okicici / number@ybl"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1 flex items-center gap-1">
              <CreditCard className="w-3 h-3 text-sky-400" /> Bank A/C (Last 4 Digits)
            </label>
            <input
              type="text"
              maxLength={4}
              value={bankLast4}
              onChange={(e) => setBankLast4(e.target.value)}
              placeholder="1234"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Bank IFSC Code</label>
            <input
              type="text"
              value={bankIfsc}
              onChange={(e) => setBankIfsc(e.target.value.toUpperCase())}
              placeholder="HDFC0001234"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono uppercase"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">PAN Card Number</label>
            <input
              type="text"
              maxLength={10}
              value={panNumber}
              onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
              placeholder="ABCDE1234F"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono uppercase"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Aadhaar (Last 4 Digits)</label>
            <input
              type="text"
              maxLength={4}
              value={aadhaarLast4}
              onChange={(e) => setAadhaarLast4(e.target.value)}
              placeholder="5678"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Date of Birth</label>
            <input
              type="date"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1 flex items-center gap-1">
              <HeartPulse className="w-3 h-3 text-rose-400" /> Blood Group
            </label>
            <input
              type="text"
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              placeholder="O+ / B+ / A+"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Emergency Contact Name</label>
            <input
              type="text"
              value={emergencyName}
              onChange={(e) => setEmergencyName(e.target.value)}
              placeholder="Parent / Spouse Name"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Emergency Contact Phone</label>
            <input
              type="text"
              value={emergencyPhone}
              onChange={(e) => setEmergencyPhone(e.target.value)}
              placeholder="+91..."
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Residential Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Full current address"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>
        </div>

        {hrSaveFeedback && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              hrSaveFeedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            {hrSaveFeedback.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isSavingHr}
            className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 disabled:opacity-50"
          >
            {isSavingHr ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>{isSavingHr ? 'Saving...' : 'Save My HR & Payout Info'}</span>
          </button>
        </div>
      </form>

      {/* Personal Reimbursement History Snapshot */}
      <div className="fyn-glass-card rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-400" />
              <span>My Reimbursement Summary &amp; Payout History ({myReimbursements.length})</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Settled Received:{' '}
              <strong className="font-mono text-emerald-400">{formatINR(totalReimbursedAmt)}</strong>{' '}
              • Approved Awaiting Payout:{' '}
              <strong className="font-mono text-sky-300">
                {formatINR(personalClaimsSummary.approvedUnpaidAmt)}
              </strong>{' '}
              • Pending Review:{' '}
              <strong className="font-mono text-amber-300">
                {formatINR(personalClaimsSummary.pendingAmt)}
              </strong>
            </p>
          </div>

          {onOpenReimbursementHistory && (
            <button
              type="button"
              onClick={onOpenReimbursementHistory}
              className="px-3 py-1.5 rounded-xl bg-black border border-sky-500/40 hover:border-sky-400 text-sky-300 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Full Reimbursement History</span>
            </button>
          )}
        </div>

        {myReimbursements.length === 0 ? (
          <p className="text-xs text-slate-400 py-3">
            No company reimbursement payouts received yet. Once your personal bills are approved and
            settled, your payout slips and PDFs appear here.
          </p>
        ) : (
          <div className="space-y-2.5">
            {myReimbursements.slice(0, 10).map((rmb) => {
              const comp = effectiveCompanies.find((c) => c.id === rmb.company_id);
              const isRevoked = rmb.status === 'cancelled';
              return (
                <div
                  key={rmb.id}
                  className={`p-3 rounded-xl bg-black/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs ${
                    isRevoked ? 'border-rose-500/40 opacity-85' : ''
                  }`}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`font-mono font-bold ${
                          isRevoked ? 'text-rose-400 line-through' : 'text-sky-400'
                        }`}
                      >
                        {rmb.voucher_code}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          isRevoked
                            ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                            : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        }`}
                      >
                        {isRevoked ? 'REVOKED' : 'SETTLED'}
                      </span>
                      {comp && (
                        <span className="inline-flex items-center gap-1 text-slate-400 text-[11px]">
                          <Building2 className="w-3 h-3" />
                          {comp.code}
                        </span>
                      )}
                    </div>
                    <div className="text-white font-semibold">
                      {formatINR(rmb.total_amount)} • {rmb.payment_method} on{' '}
                      {formatDate(rmb.payment_date)}
                      {rmb.payment_reference ? ` • UTR: ${rmb.payment_reference}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {(rmb.payment_slip_drive_url || rmb.payment_slip_path || rmb.payment_slip_drive_id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewExpense({
                            id: rmb.id,
                            receipt_code: rmb.voucher_code,
                            company_id: rmb.company_id,
                            user_id: rmb.recipient_user_id || '',
                            expense_date: rmb.payment_date,
                            expense_time: '00:00:00',
                            expense_timestamp: rmb.created_at,
                            category: 'Reimbursement Payout Slip',
                            payment_type: (rmb.payment_method as any) || 'Bank Transfer',
                            paid_from: 'Company Account',
                            merchant_or_payee: rmb.recipient_name,
                            description: 'Company payout payment slip',
                            payment_id: rmb.payment_reference || '',
                            amount: Number(rmb.total_amount),
                            receipt_image_path: rmb.payment_slip_path,
                            drive_file_id: rmb.payment_slip_drive_id,
                            drive_file_url: rmb.payment_slip_drive_url,
                            receipt_attachments: [
                              {
                                path: rmb.payment_slip_path,
                                drive_file_id: rmb.payment_slip_drive_id,
                                drive_file_url: rmb.payment_slip_drive_url,
                                name: `${rmb.voucher_code} Slip`,
                              },
                            ],
                            sync_status: 'synced',
                            created_at: rmb.created_at,
                            updated_at: rmb.updated_at,
                          })
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-200 inline-flex items-center gap-1"
                      >
                        <Paperclip className="w-3 h-3 text-sky-400" />
                        <span>Slip</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleDownloadSlipPdf(rmb)}
                      disabled={generatingPdfId === rmb.id}
                      className="fyn-btn-primary px-2.5 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1"
                    >
                      {generatingPdfId === rmb.id ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Download className="w-3 h-3" />
                      )}
                      <span>PDF</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ReceiptPreviewModal
        expense={previewExpense}
        onClose={() => setPreviewExpense(null)}
      />
    </div>
  );
};
