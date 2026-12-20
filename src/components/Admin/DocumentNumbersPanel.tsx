// ==============================================================================
// ADMIN: DEFAULT SIGNUP PERMISSIONS + YEAR-BASED DOCUMENT NUMBERING SERIES
// ==============================================================================

import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Hash,
  RefreshCw,
  Save,
  UserPlus,
} from 'lucide-react';
import {
  AppSettings,
  Company,
  DEFAULT_COMPANIES,
  DocumentSequenceConfig,
  PermissionKey,
  UserPermissions,
} from '../../types';
import {
  PERMISSION_LIST,
  ROLE_DEFAULT_PERMISSIONS,
} from '../../lib/permissions';
import { formatPreviewNextDocNumber } from '../../lib/docNumbers';
import { supabase } from '../../lib/supabase';

interface DocumentNumbersAndDefaultsPanelProps {
  companies: Company[];
}

export const DocumentNumbersAndDefaultsPanel: React.FC<DocumentNumbersAndDefaultsPanelProps> = ({
  companies,
}) => {
  const effectiveCompanies = companies.length > 0 ? companies : DEFAULT_COMPANIES;
  const sampleCompanyCode = effectiveCompanies[0]?.code || 'CO1';

  // Document Sequences State
  const [sequences, setSequences] = useState<DocumentSequenceConfig[]>([]);
  const [isLoadingSeq, setIsLoadingSeq] = useState(true);
  const [savingSeqId, setSavingSeqId] = useState<string | null>(null);
  const [seqMsg, setSeqMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // New Signup Default Permissions State
  const [signupRole, setSignupRole] = useState<'member' | 'ca' | 'secondary_admin'>('member');
  const [signupPerms, setSignupPerms] = useState<Record<PermissionKey, boolean>>({
    ...ROLE_DEFAULT_PERMISSIONS.member,
  });
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);
  const [defaultsMsg, setDefaultsMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadAll = async () => {
    setIsLoadingSeq(true);
    try {
      const [seqRes, cfgRes] = await Promise.all([
        supabase.from('document_sequences').select('*').order('id'),
        supabase.from('app_settings').select('*').eq('id', 'default').single(),
      ]);
      if (seqRes.error) {
        setSeqMsg({ type: 'error', text: seqRes.error.message });
      }
      if (seqRes.data) setSequences(seqRes.data as DocumentSequenceConfig[]);
      if (cfgRes.data) {
        const cfg = cfgRes.data as AppSettings;
        setSignupRole(cfg.signup_default_role || 'member');
        const base = { ...ROLE_DEFAULT_PERMISSIONS[cfg.signup_default_role || 'member'] };
        const overrides: UserPermissions = cfg.signup_default_permissions || {};
        for (const k of Object.keys(base) as PermissionKey[]) {
          if (typeof overrides[k] === 'boolean') base[k] = Boolean(overrides[k]);
        }
        setSignupPerms(base);
      }
    } finally {
      setIsLoadingSeq(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const updateSeqLocal = (id: string, patch: Partial<DocumentSequenceConfig>) => {
    setSequences((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const handleSaveSequence = async (seq: DocumentSequenceConfig) => {
    setSavingSeqId(seq.id);
    setSeqMsg(null);
    try {
      const safeNum = Math.max(0, Number(seq.last_number || 0));
      const { error } = await supabase
        .from('document_sequences')
        .update({
          prefix: seq.prefix.trim().toUpperCase(),
          year_mode: seq.year_mode,
          include_company_code: seq.include_company_code,
          separator: seq.separator || '/',
          padding: Math.min(8, Math.max(2, Number(seq.padding) || 4)),
          last_number: safeNum,
          year_counters: {
            ...(seq.year_counters || {}),
            ...(seq.last_year_key
              ? {
                  [`${seq.include_company_code ? sampleCompanyCode : 'ALL'}:${seq.last_year_key}`]:
                    safeNum,
                }
              : {}),
          },
          updated_at: new Date().toISOString(),
        })
        .eq('id', seq.id);
      if (error) throw error;
      setSeqMsg({
        type: 'success',
        text: `Saved ${seq.label}. Next number will be ${formatPreviewNextDocNumber(
          { ...seq, last_number: safeNum },
          sampleCompanyCode
        )}`,
      });
      await loadAll();
    } catch (err: any) {
      setSeqMsg({ type: 'error', text: err?.message || 'Failed to save document series.' });
    } finally {
      setSavingSeqId(null);
    }
  };

  const handleSaveSignupDefaults = async () => {
    setIsSavingDefaults(true);
    setDefaultsMsg(null);
    try {
      const { error } = await supabase
        .from('app_settings')
        .update({
          signup_default_role: signupRole,
          signup_default_permissions: signupPerms,
          updated_at: new Date().toISOString(),
        })
        .eq('id', 'default');
      if (error) throw error;
      setDefaultsMsg({
        type: 'success',
        text: 'Default permissions saved! Every new signup will receive these exact options automatically.',
      });
    } catch (err: any) {
      setDefaultsMsg({ type: 'error', text: err?.message || 'Failed to save signup defaults.' });
    } finally {
      setIsSavingDefaults(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Year-Based Sequential Document Numbering */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Hash className="w-5 h-5 text-sky-400" />
              <span>Sequential Document &amp; Slip Numbering (Prefix + Year + Counter)</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Automatically logs Expense Slips, Payment Slips, Salary Slips &amp; CA Reports one
              after another per year and remembers the last number used.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="px-3 py-1.5 rounded-xl bg-black border border-slate-800 text-xs text-slate-300 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingSeq ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {seqMsg && (
          <div
            className={`p-3 rounded-xl border text-xs ${
              seqMsg.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            {seqMsg.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {sequences.map((seq) => {
            const nextPreview = formatPreviewNextDocNumber(seq, sampleCompanyCode);
            return (
              <div
                key={seq.id}
                className="p-4 rounded-2xl bg-black/70 border border-slate-800 space-y-3 text-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold text-white text-sm">{seq.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Next auto number:{' '}
                      <span className="font-mono font-bold text-sky-400">{nextPreview}</span>
                    </div>
                  </div>
                  <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 border border-sky-500/30 font-mono text-[10px] text-sky-300">
                    Last: #{seq.last_number || 0}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Prefix</label>
                    <input
                      type="text"
                      value={seq.prefix}
                      onChange={(e) =>
                        updateSeqLocal(seq.id, { prefix: e.target.value.toUpperCase() })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Year Format</label>
                    <select
                      value={seq.year_mode}
                      onChange={(e) =>
                        updateSeqLocal(seq.id, {
                          year_mode: e.target.value as 'cal_year' | 'fin_year',
                        })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-white"
                    >
                      <option value="fin_year">FY (2026-27)</option>
                      <option value="cal_year">Year (2026)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Separator</label>
                    <select
                      value={seq.separator}
                      onChange={(e) => updateSeqLocal(seq.id, { separator: e.target.value })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1.5 text-white font-mono"
                    >
                      <option value="/">/ (Slash)</option>
                      <option value="-">- (Dash)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-400 mb-1">Last Used #</label>
                    <input
                      type="number"
                      min={0}
                      value={seq.last_number}
                      onChange={(e) =>
                        updateSeqLocal(seq.id, { last_number: parseInt(e.target.value || '0', 10) })
                      }
                      className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-white font-mono"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={seq.include_company_code}
                        onChange={(e) =>
                          updateSeqLocal(seq.id, { include_company_code: e.target.checked })
                        }
                        className="rounded border-slate-700 text-sky-500"
                      />
                      <span>Include Company ({sampleCompanyCode})</span>
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      <span>Digits:</span>
                      <select
                        value={seq.padding}
                        onChange={(e) =>
                          updateSeqLocal(seq.id, { padding: parseInt(e.target.value, 10) })
                        }
                        className="bg-slate-950 border border-slate-800 rounded px-1.5 py-0.5 text-white font-mono text-[11px]"
                      >
                        <option value={3}>3 (001)</option>
                        <option value={4}>4 (0001)</option>
                        <option value={5}>5 (00001)</option>
                      </select>
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleSaveSequence(seq)}
                    disabled={savingSeqId === seq.id}
                    className="fyn-btn-primary px-3 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {savingSeqId === seq.id ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Save className="w-3 h-3" />
                    )}
                    <span>Save Series</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. Default Options for New Signups */}
      <div className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-emerald-400" />
              <span>Default Access for New Signups</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Choose exactly what a brand-new person sees when they sign up and get approved.
            </p>
          </div>

          <select
            aria-label="New signup default role"
            value={signupRole}
            onChange={(e) => {
              const r = e.target.value as 'member' | 'ca' | 'secondary_admin';
              setSignupRole(r);
              setSignupPerms({ ...ROLE_DEFAULT_PERMISSIONS[r] });
            }}
            className="bg-black border border-slate-700 rounded-xl px-3 py-2 text-xs text-sky-300 font-semibold"
          >
            <option value="member">Default Role: Worker / Member</option>
            <option value="ca">Default Role: CA (Chartered Accountant)</option>
            <option value="secondary_admin">Default Role: Secondary Admin</option>
          </select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          {PERMISSION_LIST.map((meta) => {
            const checked = Boolean(signupPerms[meta.key]);
            return (
              <label
                key={meta.key}
                className={`p-3 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                  checked
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-white'
                    : 'bg-black/60 border-slate-800 text-slate-400 hover:border-slate-700'
                }`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() =>
                    setSignupPerms((prev) => ({ ...prev, [meta.key]: !prev[meta.key] }))
                  }
                  className="mt-0.5 rounded border-slate-700 text-emerald-500"
                />
                <div className="min-w-0">
                  <div className="font-semibold text-[11px]">{meta.label}</div>
                  <div className="text-[10px] text-slate-400 leading-snug mt-0.5">
                    {meta.description}
                  </div>
                </div>
              </label>
            );
          })}
        </div>

        {defaultsMsg && (
          <div
            className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
              defaultsMsg.type === 'success'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                : 'bg-rose-500/15 border-rose-500/40 text-rose-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{defaultsMsg.text}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleSaveSignupDefaults}
            disabled={isSavingDefaults}
            className="fyn-btn-primary px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {isSavingDefaults ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span>Save New Signup Defaults</span>
          </button>
        </div>
      </div>
    </div>
  );
};
