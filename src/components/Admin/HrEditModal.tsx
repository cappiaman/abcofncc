// ==============================================================================
// ADMIN EMPLOYEE HR RECORD MODAL (Joining Date, Code, Designation, Worked Days)
// ==============================================================================

import React, { useEffect, useState } from 'react';
import { Briefcase, RefreshCw, Save, X } from 'lucide-react';
import { Profile } from '../../types';
import { supabase } from '../../lib/supabase';

interface HrEditModalProps {
  employee: Profile | null;
  onClose: () => void;
  onSaved: () => void;
}

export const HrEditModal: React.FC<HrEditModalProps> = ({ employee, onClose, onSaved }) => {
  const [employeeCode, setEmployeeCode] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [employmentType, setEmploymentType] = useState('Full-Time');
  const [workLocation, setWorkLocation] = useState('');
  const [reportingManager, setReportingManager] = useState('');
  const [workingDaysOverride, setWorkingDaysOverride] = useState('');
  const [hrNotes, setHrNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!employee) return;
    setEmployeeCode(employee.employee_code || '');
    setDesignation(employee.designation || '');
    setDepartment(employee.department || '');
    setJoiningDate(
      employee.joining_date || (employee.created_at ? employee.created_at.slice(0, 10) : '')
    );
    setEmploymentType(employee.employment_type || 'Full-Time');
    setWorkLocation(employee.work_location || '');
    setReportingManager(employee.reporting_manager || '');
    setWorkingDaysOverride(
      typeof employee.working_days_override === 'number'
        ? String(employee.working_days_override)
        : ''
    );
    setHrNotes(employee.hr_notes || '');
    setError(null);
  }, [employee]);

  if (!employee) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      const parsedDays = workingDaysOverride.trim() ? parseInt(workingDaysOverride.trim(), 10) : null;
      const { error: updErr } = await supabase
        .from('profiles')
        .update({
          employee_code: employeeCode.trim().toUpperCase(),
          designation: designation.trim(),
          department: department.trim(),
          joining_date: joiningDate || null,
          employment_type: employmentType,
          work_location: workLocation.trim(),
          reporting_manager: reportingManager.trim(),
          working_days_override: isNaN(Number(parsedDays)) ? null : parsedDays,
          hr_notes: hrNotes.trim(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', employee.id);

      if (updErr) throw updErr;
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to update HR record.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-800 bg-slate-900/70">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <Briefcase className="w-4 h-4 text-sky-400" />
            <span>HR Record — {employee.full_name}</span>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
              <label className="block text-slate-400 font-medium mb-1">Joining Date</label>
              <input
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Designation</label>
              <input
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="Site Supervisor / Accounts"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Department</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Operations / Logistics"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Employment Type</label>
              <select
                value={employmentType}
                onChange={(e) => setEmploymentType(e.target.value)}
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              >
                <option value="Full-Time">Full-Time</option>
                <option value="Part-Time">Part-Time</option>
                <option value="Contract">Contract</option>
                <option value="Consultant">Consultant</option>
                <option value="Intern">Intern</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Work Location</label>
              <input
                type="text"
                value={workLocation}
                onChange={(e) => setWorkLocation(e.target.value)}
                placeholder="New Delhi / Noida"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">Reporting Manager</label>
              <input
                type="text"
                value={reportingManager}
                onChange={(e) => setReportingManager(e.target.value)}
                placeholder="Aman Yadav"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 font-medium mb-1">
                Worked Days Override (blank = auto)
              </label>
              <input
                type="number"
                min={0}
                value={workingDaysOverride}
                onChange={(e) => setWorkingDaysOverride(e.target.value)}
                placeholder="Auto from attendance/logs"
                className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-400 font-medium mb-1">HR Notes / Remarks</label>
            <input
              type="text"
              value={hrNotes}
              onChange={(e) => setHrNotes(e.target.value)}
              placeholder="Probation confirmed / Uniform issued / etc."
              className="w-full bg-black border border-slate-800 rounded-xl px-3 py-2 text-white"
            />
          </div>

          {error && (
            <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="fyn-btn-primary px-4 py-2 rounded-xl font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>{isSaving ? 'Saving...' : 'Save HR Record'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
