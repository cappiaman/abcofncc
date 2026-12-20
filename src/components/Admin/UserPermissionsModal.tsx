// ==============================================================================
// ADMIN PER USER ROLE & FEATURE ACCESS MODAL
// Lets Primary Admin pick exact options visible to each user
// ==============================================================================

import React, { useEffect, useState } from 'react';
import { RefreshCw, RotateCcw, Save, ShieldCheck, X } from 'lucide-react';
import { PermissionKey, Profile, UserPermissions, UserRole } from '../../types';
import {
  getRoleDisplayLabel,
  PERMISSION_LIST,
  ROLE_DEFAULT_PERMISSIONS,
  resolveEffectivePermissions,
} from '../../lib/permissions';
import { supabase } from '../../lib/supabase';

interface UserPermissionsModalProps {
  targetUser: Profile | null;
  onClose: () => void;
  onSaved: () => void;
}

export const UserPermissionsModal: React.FC<UserPermissionsModalProps> = ({
  targetUser,
  onClose,
  onSaved,
}) => {
  const [role, setRole] = useState<UserRole>('member');
  const [perms, setPerms] = useState<Record<PermissionKey, boolean>>({
    ...ROLE_DEFAULT_PERMISSIONS.member,
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!targetUser) return;
    setRole((targetUser.role as UserRole) || 'member');
    setPerms(resolveEffectivePermissions(targetUser));
    setError(null);
  }, [targetUser]);

  if (!targetUser) return null;

  const handleRoleChange = (nextRole: UserRole) => {
    setRole(nextRole);
    setPerms({ ...ROLE_DEFAULT_PERMISSIONS[nextRole] });
  };

  const togglePerm = (key: PermissionKey) => {
    setPerms((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setError(null);
    try {
      const payloadPerms: UserPermissions = role === 'admin' ? {} : { ...perms };
      const { error: updErr } = await supabase
        .from('profiles')
        .update({
          role,
          permissions: payloadPerms,
          updated_at: new Date().toISOString(),
        })
        .eq('id', targetUser.id);
      if (updErr) throw updErr;
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed to save user permissions.');
    } finally {
      setIsSaving(false);
    }
  };

  const groups: Array<'Transactions' | 'Reimbursements & CA' | 'Operations & HR'> = [
    'Transactions',
    'Reimbursements & CA',
    'Operations & HR',
  ];

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-slate-950 border border-slate-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-800 bg-slate-900/80 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-2 truncate">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
              <span>Access &amp; Feature Permissions — {targetUser.full_name}</span>
            </h3>
            <p className="text-[11px] text-slate-400 truncate">{targetUser.email}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-4 sm:p-5 space-y-4 text-xs">
          {/* Role Picker */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-black/70 border border-slate-800">
            <div>
              <div className="font-semibold text-white">Account Role Preset</div>
              <div className="text-[11px] text-slate-400">
                Choosing a role loads its default checkboxes; customize any box below.
              </div>
            </div>
            <div className="flex items-center gap-2">
              <select
                value={role}
                onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-sky-300 font-semibold"
              >
                <option value="member">Worker / Member</option>
                <option value="ca">Chartered Accountant (CA)</option>
                <option value="secondary_admin">Secondary Admin</option>
                <option value="admin">Primary Admin (Full Access)</option>
              </select>
              {role !== 'admin' && (
                <button
                  type="button"
                  onClick={() => setPerms({ ...ROLE_DEFAULT_PERMISSIONS[role] })}
                  className="p-2 rounded-xl bg-slate-900 border border-slate-700 hover:border-sky-400 text-slate-300"
                  title="Reset to role defaults"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {role === 'admin' ? (
            <div className="p-4 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs">
              <strong>Primary Admin ({getRoleDisplayLabel('admin')})</strong> automatically has full
              control over every page, approval, CA report, HR record, document sequence, and user
              permissions.
            </div>
          ) : (
            <div className="space-y-4 max-h-[52vh] overflow-y-auto pr-1">
              {groups.map((grp) => (
                <div key={grp} className="space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                    {grp}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {PERMISSION_LIST.filter((p) => p.group === grp).map((meta) => {
                      const checked = Boolean(perms[meta.key]);
                      return (
                        <label
                          key={meta.key}
                          className={`p-2.5 rounded-xl border flex items-start gap-2.5 cursor-pointer transition-all ${
                            checked
                              ? 'bg-sky-500/10 border-sky-500/40 text-white'
                              : 'bg-black/60 border-slate-800 text-slate-400 hover:border-slate-700'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePerm(meta.key)}
                            className="mt-0.5 rounded border-slate-600 text-sky-500 focus:ring-sky-500"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-[11px] leading-snug">{meta.label}</div>
                            <div className="text-[10px] text-slate-400 leading-snug mt-0.5">
                              {meta.description}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}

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
              <span>{isSaving ? 'Saving...' : 'Save Role & Permissions'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
