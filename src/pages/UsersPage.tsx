import React, { useEffect, useState } from 'react';
import { KeyRound, Plus, Shield } from 'lucide-react';
import { apiRequest } from '../api/client.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import { StatusLabel } from '../components/StatusLabel.tsx';
import {
  ALL_PERMISSIONS,
  AuthUser,
  PERMISSION_LABELS,
  PermissionKey,
  RoleDefinition,
  RoleKey,
} from '../shared/types.ts';

export function UsersPage({ currentUser }: { currentUser: AuthUser }) {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [tab, setTab] = useState<'users' | 'roles'>('users');
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create User Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [roleKey, setRoleKey] = useState<RoleKey>('STOCK_ASSISTANT');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<AuthUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);

  // Toggle Active Confirm
  const [toggleTarget, setToggleTarget] = useState<AuthUser | null>(null);
  const [toggleBusy, setToggleBusy] = useState(false);

  const isSuperIt = currentUser.roleKey === 'SUPER_USER_IT';

  const loadData = async () => {
    setLoading(true);
    try {
      const [uRes, rRes] = await Promise.all([
        apiRequest<{ users: AuthUser[] }>('/users'),
        apiRequest<{ roles: RoleDefinition[] }>('/roles'),
      ]);
      setUsers(uRes.users);
      setRoles(rRes.roles);
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load users.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      await apiRequest('/users', {
        method: 'POST',
        body: JSON.stringify({ username, fullName, email, password, roleKey }),
      });
      setCreateOpen(false);
      setUsername('');
      setFullName('');
      setEmail('');
      setPassword('');
      setBanner({ type: 'success', text: `User ${username} created.` });
      await loadData();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create user.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangeRole = async (target: AuthUser, nextRole: RoleKey) => {
    try {
      await apiRequest(`/users/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ roleKey: nextRole }),
      });
      setBanner({ type: 'success', text: `Updated role for ${target.username}.` });
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Role update failed.',
      });
    }
  };

  const handleToggleActive = async () => {
    if (!toggleTarget) return;
    setToggleBusy(true);
    try {
      await apiRequest(`/users/${toggleTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !toggleTarget.isActive }),
      });
      setBanner({
        type: 'success',
        text: `Account ${toggleTarget.username} ${toggleTarget.isActive ? 'deactivated' : 'activated'}.`,
      });
      setToggleTarget(null);
      await loadData();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Action failed.',
      });
      setToggleTarget(null);
    } finally {
      setToggleBusy(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetBusy(true);
    try {
      await apiRequest(`/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      setBanner({ type: 'success', text: `Password updated for ${resetTarget.username}.` });
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Password reset failed.',
      });
    } finally {
      setResetBusy(false);
    }
  };

  const handleToggleRolePerm = async (role: RoleDefinition, perm: PermissionKey) => {
    if (!isSuperIt || role.isSystemLocked) return;
    const exists = role.permissions.includes(perm);
    const nextPerms = exists
      ? role.permissions.filter((p) => p !== perm)
      : [...role.permissions, perm];

    try {
      await apiRequest(`/roles/${role.roleKey}`, {
        method: 'PUT',
        body: JSON.stringify({ permissions: nextPerms }),
      });
      setRoles(
        roles.map((r) => (r.roleKey === role.roleKey ? { ...r, permissions: nextPerms } : r))
      );
      setBanner({ type: 'success', text: `Permissions updated for ${role.roleName}.` });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Permission update failed.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {banner && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
            banner.type === 'success'
              ? 'bg-[#39865A]/10 border-[#39865A]/30 text-[#2B6644]'
              : 'bg-[#C84B4B]/10 border-[#C84B4B]/30 text-[#C84B4B]'
          }`}
        >
          <span>{banner.text}</span>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="text-xs font-semibold underline cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'users' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            User Accounts ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('roles')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'roles' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Role Permissions Matrix
          </button>
        </div>

        {tab === 'users' && (
          <button
            type="button"
            onClick={() => {
              setFormError('');
              setCreateOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Add User Account</span>
          </button>
        )}
      </div>

      {tab === 'users' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {loading ? (
            <div className="p-8 text-sm text-slate-500">Loading user accounts...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Username</th>
                    <th className="text-left px-4 py-3 font-semibold">Full Name</th>
                    <th className="text-left px-4 py-3 font-semibold">Role</th>
                    <th className="text-left px-4 py-3 font-semibold">Status</th>
                    <th className="text-left px-4 py-3 font-semibold">Last Login</th>
                    <th className="text-right px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                        {u.username}
                        {u.isProtected && (
                          <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-sans text-[#17365D]">
                            <Shield className="w-3 h-3" />
                            Protected
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-900">{u.fullName}</td>
                      <td className="px-4 py-3">
                        <select
                          disabled={u.isProtected || u.id === currentUser.id}
                          value={u.roleKey}
                          onChange={(e) => handleChangeRole(u, e.target.value as RoleKey)}
                          className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white disabled:bg-slate-100"
                        >
                          {roles.map((r) => (
                            <option key={r.roleKey} value={r.roleKey}>
                              {r.roleName}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <StatusLabel
                          label={u.isActive ? 'Active' : 'Deactivated'}
                          tone={u.isActive ? 'success' : 'neutral'}
                        />
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {u.lastLoginAt ? u.lastLoginAt.slice(0, 16).replace('T', ' ') : 'Never'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(u);
                              setNewPassword('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Password</span>
                          </button>
                          {!u.isProtected && u.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => setToggleTarget(u)}
                              className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              {u.isActive ? 'Deactivate' : 'Activate'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
            {isSuperIt
              ? 'Super User IT can toggle permissions for Stock Manager, Stock Assistant, and Viewer / Auditor. Super User IT permissions remain locked.'
              : 'Viewing configured role permissions. Only Super User IT can modify role permissions.'}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Module / Permission</th>
                  {roles.map((r) => (
                    <th key={r.roleKey} className="text-center px-3 py-3 font-semibold">
                      {r.roleName}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {ALL_PERMISSIONS.map((perm) => (
                  <tr key={perm} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5">
                      <div className="text-slate-900 font-medium">
                        {PERMISSION_LABELS[perm].label}
                      </div>
                      <div className="text-xs text-slate-500">
                        {PERMISSION_LABELS[perm].group} · <span className="font-mono">{perm}</span>
                      </div>
                    </td>
                    {roles.map((r) => {
                      const granted = r.permissions.includes(perm);
                      return (
                        <td key={r.roleKey} className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={granted}
                            disabled={!isSuperIt || r.isSystemLocked}
                            onChange={() => handleToggleRolePerm(r, perm)}
                            className="w-4 h-4 accent-[#17365D] cursor-pointer disabled:cursor-not-allowed"
                          />
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create User Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">Create User Account</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="p-6 space-y-4">
              {formError && (
                <div className="p-3 text-sm text-[#C84B4B] bg-[#C84B4B]/10 border border-[#C84B4B]/30 rounded-md">
                  {formError}
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Username *</label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Role *</label>
                <select
                  value={roleKey}
                  onChange={(e) => setRoleKey(e.target.value as RoleKey)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  {roles
                    .filter((r) => isSuperIt || r.roleKey !== 'SUPER_USER_IT')
                    .map((r) => (
                      <option key={r.roleKey} value={r.roleKey}>
                        {r.roleName}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Password (min. 8 characters) *
                </label>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving ? 'Creating...' : 'Create User'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-lg overflow-hidden">
            <div className="px-6 py-4 bg-[#17365D] text-white flex items-center justify-between">
              <h2 className="text-base font-semibold">
                Reset Password — {resetTarget.username}
              </h2>
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                className="text-slate-200 hover:text-white text-sm cursor-pointer"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  New Password (min. 8 characters) *
                </label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetBusy}
                  className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
                >
                  {resetBusy ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toggleTarget)}
        title={`${toggleTarget?.isActive ? 'Deactivate' : 'Activate'} ${toggleTarget?.username}?`}
        message={
          toggleTarget?.isActive
            ? 'Deactivating immediately terminates active sessions and blocks sign-in while preserving audit history.'
            : 'Activating restores this user account.'
        }
        confirmLabel={toggleTarget?.isActive ? 'Deactivate' : 'Activate'}
        danger={Boolean(toggleTarget?.isActive)}
        busy={toggleBusy}
        onConfirm={handleToggleActive}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}
