// ==============================================================================
// HR SALARY SLIPS GENERATOR & REGISTER (Sequential Year-Based SAL Numbering)
// ==============================================================================

import React, { useEffect, useState } from 'react';
import { Download, FileText, Plus, RefreshCw, Save } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { Company, DEFAULT_COMPANIES, Profile, SalarySlip } from '../../types';
import { generateNextDocumentNumber } from '../../lib/docNumbers';
import { generateSalarySlipPdf } from '../../lib/salarySlipPdf';
import { supabase } from '../../lib/supabase';
import { formatDate, formatINR, getTodayDateStr } from '../../lib/utils';

interface SalarySlipsPanelProps {
  companies: Company[];
}

export const SalarySlipsPanel: React.FC<SalarySlipsPanelProps> = ({ companies }) => {
  const { user, profile } = useAuth();
  const effectiveCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [slips, setSlips] = useState<SalarySlip[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isCreating, setIsCreating] = useState(false);

  const [selectedUserId, setSelectedUserId] = useState('');
  const [employeeName, setEmployeeName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [designation, setDesignation] = useState('');
  const [companyId, setCompanyId] = useState(effectiveCompanies[0]?.id || '');
  const [payPeriod, setPayPeriod] = useState(() => {
    const d = new Date();
    return d.toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  });
  const [payDate, setPayDate] = useState(getTodayDateStr());
  const [workingDays, setWorkingDays] = useState('26');
  const [basicPay, setBasicPay] = useState('');
  const [allowances, setAllowances] = useState('0');
  const [deductions, setDeductions] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('Bank Transfer');
  const [paymentRef, setPaymentRef] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = async () => {
    setIsLoading(true);
    try {
      const [pRes, sRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('status', 'approved').order('full_name'),
        supabase.from('salary_slips').select('*').order('created_at', { ascending: false }).limit(50),
      ]);
      if (pRes.data) setProfiles(pRes.data as Profile[]);
      if (sRes.data) setSlips(sRes.data as SalarySlip[]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handlePickEmployee = (uid: string) => {
    setSelectedUserId(uid);
    const p = profiles.find((x) => x.id === uid);
    if (p) {
      setEmployeeName(p.full_name);
      setEmployeeCode(p.employee_code || '');
      setDesignation(p.designation || 'Team Member');
      if (typeof p.working_days_override === 'number') {
        setWorkingDays(String(p.working_days_override));
      }
    }
  };

  const netPay = Math.max(
    0,
    (parseFloat(basicPay || '0') || 0) +
      (parseFloat(allowances || '0') || 0) -
      (parseFloat(deductions || '0') || 0)
  );

  const handleCreateSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!employeeName.trim()) {
      setFeedback({ type: 'error', text: 'Select or enter an employee name.' });
      return;
    }
    setIsCreating(true);
    setFeedback(null);
    try {
      const comp = effectiveCompanies.find((c) => c.id === companyId) || effectiveCompanies[0];
      const slipNumber = await generateNextDocumentNumber('salary_slip', comp.code, payDate);

      const { data: created, error } = await supabase
        .from('salary_slips')
        .insert({
          slip_number: slipNumber,
          company_id: comp.id,
          user_id: selectedUserId || null,
          employee_name: employeeName.trim(),
          employee_code: employeeCode.trim(),
          designation: designation.trim(),
          pay_period: payPeriod.trim(),
          pay_date: payDate,
          working_days: parseInt(workingDays || '26', 10) || 26,
          basic_pay: Number((parseFloat(basicPay || '0') || 0).toFixed(2)),
          allowances: Number((parseFloat(allowances || '0') || 0).toFixed(2)),
          deductions: Number((parseFloat(deductions || '0') || 0).toFixed(2)),
          net_pay: Number(netPay.toFixed(2)),
          payment_method: paymentMethod,
          payment_reference: paymentRef.trim(),
          notes: notes.trim(),
          created_by: user?.id || null,
          created_by_name: profile?.full_name || user?.email || 'Admin',
        })
        .select('*')
        .single();

      if (error || !created) throw new Error(error?.message || 'Failed to save salary slip.');

      await generateSalarySlipPdf(created as SalarySlip, comp);
      setFeedback({
        type: 'success',
        text: `Generated Salary Slip ${slipNumber} (${formatINR(netPay)}) and downloaded PDF!`,
      });
      setBasicPay('');
      setAllowances('0');
      setDeductions('0');
      setPaymentRef('');
      setNotes('');
      await loadData();
    } catch (err: any) {
      setFeedback({ type: 'error', text: err?.message || 'Failed to create salary slip.' });
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <form
        onSubmit={handleCreateSlip}
        className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Plus className="w-5 h-5 text-sky-400" />
              <span>Generate Numbered Salary Slip PDF</span>
            </h3>
            <p className="text-xs text-slate-400">
              Auto-increments sequential <span className="font-mono text-sky-300">SAL</span> series
              by year and prints on Official Company Letterhead with Director signature &amp; legal terms.
            </p>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-black border border-emerald-500/40 font-mono text-sm font-bold text-emerald-400">
            Net Pay: {formatINR(netPay)}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block text-slate-400 font-medium mb-1">Company</label>
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            >
              {effectiveCompanies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} - {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Pick Team Member</label>
            <select
              value={selectedUserId}
              onChange={(e) => handlePickEmployee(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            >
              <option value="">-- Select Employee --</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.full_name} {p.employee_code ? `(${p.employee_code})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Employee Name *</label>
            <input
              type="text"
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              placeholder="Employee full name"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Employee Code</label>
            <input
              type="text"
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value)}
              placeholder="EMP-001"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Designation</label>
            <input
              type="text"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="Operations Executive"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Pay Period</label>
            <input
              type="text"
              value={payPeriod}
              onChange={(e) => setPayPeriod(e.target.value)}
              placeholder="December 2026"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Pay Date</label>
            <input
              type="date"
              value={payDate}
              onChange={(e) => setPayDate(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Worked Days</label>
            <input
              type="number"
              min={0}
              max={31}
              value={workingDays}
              onChange={(e) => setWorkingDays(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Basic Pay (₹)</label>
            <input
              type="number"
              step="0.01"
              value={basicPay}
              onChange={(e) => setBasicPay(e.target.value)}
              placeholder="0.00"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Allowances / Bonus (₹)</label>
            <input
              type="number"
              step="0.01"
              value={allowances}
              onChange={(e) => setAllowances(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Deductions / TDS / Adv (₹)</label>
            <input
              type="number"
              step="0.01"
              value={deductions}
              onChange={(e) => setDeductions(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Bank / UPI UTR Ref</label>
            <input
              type="text"
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.target.value)}
              placeholder="UTR / IMPS Reference"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">Payment Mode</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            >
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Paytm / UPI">Paytm / UPI</option>
              <option value="Cash">Cash</option>
            </select>
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-slate-400 font-medium mb-1">Remarks / Notes</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional HR notes printed on slip"
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              feedback.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isCreating}
            className="fyn-btn-primary px-4 py-2.5 rounded-xl font-bold inline-flex items-center gap-2 disabled:opacity-50"
          >
            {isCreating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Generate Salary Slip &amp; Download PDF</span>
          </button>
        </div>
      </form>

      {/* Issued Salary Slips Register */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <FileText className="w-4 h-4 text-sky-400" />
            <span>Issued Salary Slips ({slips.length})</span>
          </h4>
          <button
            type="button"
            onClick={loadData}
            className="p-1.5 rounded-lg bg-black border border-slate-800 text-slate-400 hover:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {slips.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">No salary slips generated yet.</p>
        ) : (
          <div className="space-y-2">
            {slips.map((sl) => {
              const comp = effectiveCompanies.find((c) => c.id === sl.company_id);
              return (
                <div
                  key={sl.id}
                  className="p-3 rounded-xl bg-black/70 border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono font-bold text-sky-400">{sl.slip_number}</span>
                      <span className="font-semibold text-white">{sl.employee_name}</span>
                      <span className="text-[11px] text-slate-400">({sl.pay_period})</span>
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {formatDate(sl.pay_date)} • {sl.payment_method}
                      {sl.payment_reference ? ` • UTR: ${sl.payment_reference}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-emerald-400">
                      {formatINR(sl.net_pay)}
                    </span>
                    <button
                      type="button"
                      onClick={() => generateSalarySlipPdf(sl, comp)}
                      className="fyn-btn-primary px-2.5 py-1.5 rounded-lg font-semibold inline-flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" />
                      <span>PDF</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
