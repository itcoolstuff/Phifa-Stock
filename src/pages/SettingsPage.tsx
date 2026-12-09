import React, { useEffect, useState } from 'react';
import { Database, Download, RotateCcw, Search, Trash2 } from 'lucide-react';
import { apiRequest, downloadProtectedFile } from '../api/client.ts';
import { ConfirmDialog } from '../components/ConfirmDialog.tsx';
import {
  AppSettings,
  AuditLogEntry,
  AuthUser,
  BackupFileInfo,
} from '../shared/types.ts';

interface SettingsPageProps {
  user: AuthUser;
  settings: AppSettings;
  onSettingsUpdated: (next: AppSettings) => void;
  onRefreshNotifications: () => void;
}

export function SettingsPage({
  user,
  settings,
  onSettingsUpdated,
  onRefreshNotifications,
}: SettingsPageProps) {
  const [tab, setTab] = useState<'general' | 'backups' | 'audit' | 'guide'>('general');
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Backups
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [dbPath, setDbPath] = useState('');
  const [backupDir, setBackupDir] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupFileInfo | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);

  // Sample Data
  const [sampleBusy, setSampleBusy] = useState(false);

  // Audit Log
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  const canManageBackups =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('backups.manage');
  const canViewAudit =
    user.roleKey === 'SUPER_USER_IT' || user.permissions.includes('audit.view');

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  const loadBackups = async () => {
    if (!canManageBackups) return;
    try {
      const res = await apiRequest<{
        backups: BackupFileInfo[];
        dbPath: string;
        backupDir: string;
      }>('/backups');
      setBackups(res.backups);
      setDbPath(res.dbPath);
      setBackupDir(res.backupDir);
    } catch {
      // ignore
    }
  };

  const loadAudit = async () => {
    if (!canViewAudit) return;
    try {
      const qs = auditSearch ? `?search=${encodeURIComponent(auditSearch)}` : '';
      const res = await apiRequest<{ logs: AuditLogEntry[] }>(`/audit-logs${qs}`);
      setAuditLogs(res.logs);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (tab === 'backups') loadBackups();
    if (tab === 'audit') loadAudit();
  }, [tab]);

  useEffect(() => {
    if (tab === 'audit') loadAudit();
  }, [auditSearch]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ settings: AppSettings }>('/settings', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      onSettingsUpdated(res.settings);
      setBanner({ type: 'success', text: 'Application settings saved.' });
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to save settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    setBanner(null);
    try {
      const res = await apiRequest<{ filename: string }>('/backups/create', {
        method: 'POST',
      });
      setBanner({ type: 'success', text: `Backup created: ${res.filename}` });
      await loadBackups();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Backup creation failed.',
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleRestoreBackup = async () => {
    if (!restoreTarget) return;
    setRestoreBusy(true);
    try {
      const res = await apiRequest<{ safetySnapshot: string }>(
        `/backups/${encodeURIComponent(restoreTarget.filename)}/restore`,
        { method: 'POST' }
      );
      setRestoreTarget(null);
      setBanner({
        type: 'success',
        text: `Database restored from ${restoreTarget.filename}. Pre-restore safety snapshot saved as ${res.safetySnapshot}.`,
      });
      await loadBackups();
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Restore failed.',
      });
      setRestoreTarget(null);
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleLoadSample = async () => {
    setSampleBusy(true);
    try {
      await apiRequest('/sample-data/load', { method: 'POST' });
      setBanner({
        type: 'success',
        text: 'Loaded clearly-marked [SAMPLE] test dataset.',
      });
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not load sample data.',
      });
    } finally {
      setSampleBusy(false);
    }
  };

  const handleClearSample = async () => {
    setSampleBusy(true);
    try {
      await apiRequest('/sample-data/clear', { method: 'POST' });
      setBanner({
        type: 'success',
        text: 'Removed all [SAMPLE] test records. Real PHIFA records remain untouched.',
      });
      onRefreshNotifications();
    } catch (err) {
      setBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not clear sample data.',
      });
    } finally {
      setSampleBusy(false);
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

      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        <button
          type="button"
          onClick={() => setTab('general')}
          className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
            tab === 'general' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          Company & Operational Config
        </button>
        {canManageBackups && (
          <button
            type="button"
            onClick={() => setTab('backups')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'backups' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Database Backups & Restore
          </button>
        )}
        {canViewAudit && (
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
              tab === 'audit' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Security & Audit Log
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab('guide')}
          className={`px-4 py-1.5 text-sm font-medium rounded-md cursor-pointer ${
            tab === 'guide' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
          }`}
        >
          LAN & Architecture Guide
        </button>
      </div>

      {tab === 'general' && (
        <div className="space-y-6">
          <form
            onSubmit={handleSaveSettings}
            className="bg-white border border-slate-200 rounded-lg p-6 space-y-5"
          >
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                PHIFA Organization & Document Header Configuration
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                These values appear on Stock Issue / Sales Slips, Reception Documents, and PDF/Excel reports.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Company Name
                </label>
                <input
                  type="text"
                  value={form.companyName}
                  onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Default Branch / Depot Name
                </label>
                <input
                  type="text"
                  value={form.branchName}
                  onChange={(e) => setForm({ ...form, branchName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Company Address
                </label>
                <input
                  type="text"
                  value={form.companyAddress}
                  onChange={(e) => setForm({ ...form, companyAddress: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Company Phone(s)
                </label>
                <input
                  type="text"
                  value={form.companyPhone}
                  onChange={(e) => setForm({ ...form, companyPhone: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Company Email
                </label>
                <input
                  type="text"
                  value={form.companyEmail}
                  onChange={(e) => setForm({ ...form, companyEmail: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Currency Code
                </label>
                <input
                  type="text"
                  value={form.currencyCode}
                  onChange={(e) => setForm({ ...form, currencyCode: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Issue / Sales Slip Return Conditions
              </label>
              <textarea
                rows={2}
                value={form.returnPolicyText}
                onChange={(e) => setForm({ ...form, returnPolicyText: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div className="border-t border-slate-200 pt-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Configurable Business Rules
              </h3>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.enableFinancialFields}
                  onChange={(e) =>
                    setForm({ ...form, enableFinancialFields: e.target.checked })
                  }
                />
                <span>
                  Enable financial pricing fields (Unit Price, Total Invoiced, Balance Due) on Stock Issue / Sales Slips
                </span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.enableSuppliers}
                  onChange={(e) => setForm({ ...form, enableSuppliers: e.target.checked })}
                />
                <span>Enable Supplier information fields on Purchase Orders</span>
              </label>
              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.allowOverReceiveWithAuth}
                  onChange={(e) =>
                    setForm({ ...form, allowOverReceiveWithAuth: e.target.checked })
                  }
                />
                <span>
                  Allow authorized users to over-receive beyond ordered Purchase Order quantity
                </span>
              </label>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>

          {/* Sample Data Controls */}
          <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Development & Testing Sample Dataset
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                Load or remove clearly labeled [SAMPLE] products, purchase orders, partial receptions, and alerts without affecting real PHIFA records.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                disabled={sampleBusy}
                onClick={handleLoadSample}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#17365D] border border-[#17365D] rounded-md hover:bg-[#EBF1F8] cursor-pointer disabled:opacity-50"
              >
                <Database className="w-4 h-4" />
                <span>Load Sample Data</span>
              </button>
              <button
                type="button"
                disabled={sampleBusy}
                onClick={handleClearSample}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-[#C84B4B] border border-[#C84B4B]/40 rounded-md hover:bg-[#C84B4B]/10 cursor-pointer disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Sample Data</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'backups' && canManageBackups && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Centralized SQLite Database Backups
              </h2>
              <p className="text-xs text-slate-600 mt-1 font-mono">
                Active DB: {dbPath} · Backup Folder: {backupDir}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Backups are created using SQLite online backup outside the active database file. Restoring automatically saves a pre-restore safety snapshot first.
              </p>
            </div>
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleCreateBackup}
              className="px-4 py-2 text-sm font-medium text-white bg-[#17365D] hover:bg-[#112947] rounded-md cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {backupBusy ? 'Creating Backup...' : 'Create Manual Backup Now'}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {backups.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No backups created yet. Click "Create Manual Backup Now" to create your first snapshot.
              </div>
            ) : (
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Backup Filename</th>
                    <th className="text-left px-4 py-3 font-semibold">Created At</th>
                    <th className="text-left px-4 py-3 font-semibold">Type</th>
                    <th className="text-left px-4 py-3 font-semibold">Created By</th>
                    <th className="text-right px-4 py-3 font-semibold">Size</th>
                    <th className="text-right px-4 py-3 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {backups.map((b) => (
                    <tr key={b.filename} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-900">
                        {b.filename}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600">
                        {b.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{b.triggerType}</td>
                      <td className="px-4 py-3 text-xs text-slate-700">{b.createdBy}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-xs">
                        {(b.sizeBytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedFile(
                                `/backups/${encodeURIComponent(b.filename)}/download`,
                                b.filename
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setRestoreTarget(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#C84B4B] border border-[#C84B4B]/40 rounded hover:bg-[#C84B4B]/10 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Restore</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && canViewAudit && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search audit log by user, action, or details..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="text-left px-4 py-3 font-semibold">Timestamp</th>
                    <th className="text-left px-4 py-3 font-semibold">User</th>
                    <th className="text-left px-4 py-3 font-semibold">Action</th>
                    <th className="text-left px-4 py-3 font-semibold">Entity</th>
                    <th className="text-left px-4 py-3 font-semibold">Details</th>
                    <th className="text-left px-4 py-3 font-semibold">IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {auditLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {log.createdAt.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">
                        {log.username}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#17365D]">{log.action}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-600">
                        {log.entityType} {log.entityId ? `#${log.entityId}` : ''}
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">{log.details}</td>
                      <td className="px-4 py-2.5 font-mono text-slate-500">{log.ipAddress || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'guide' && (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-4 text-sm text-slate-700 leading-relaxed">
          <h2 className="text-base font-semibold text-slate-900">
            LAN Deployment & Backup / Migration Guide
          </h2>
          <div>
            <h3 className="font-semibold text-slate-900">1. Centralized LAN Operation (Up to 5 Workstations)</h3>
            <p className="mt-1">
              Run the application on one central host computer (`npm install && npm run build && NODE_ENV=production npm start`). The server binds to `0.0.0.0:3000`. Other PHIFA workstations on the same local network open a browser to `http://&lt;HOST-LOCAL-IP&gt;:3000`. All stock, purchase order, and reception updates execute inside SQLite `BEGIN IMMEDIATE` transactions with WAL concurrency control.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">2. Documented Backup & Restore Procedure</h3>
            <p className="mt-1">
              Regularly create manual backups (or copy files from `/data/backups/`) to an external USB drive or network share. Before any restore, the system automatically creates a `phifa_prerestore_*.db` snapshot so you can never lose your current state accidentally.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-slate-900">3. Future Migration to PostgreSQL</h3>
            <p className="mt-1">
              All database connections, schema tables, and transactional blocks are isolated inside `src/server/db.ts`. Replacing `node:sqlite` with a `pg` connection pool requires only adapting `src/server/db.ts` and SQL parameter placeholders while preserving every business rule and API route unchanged.
            </p>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(restoreTarget)}
        title={`Restore database from ${restoreTarget?.filename}?`}
        message="This will replace the active PHIFA database with the selected backup snapshot. A pre-restore safety backup of the current database will be created automatically first."
        confirmLabel="Confirm Restore"
        danger
        busy={restoreBusy}
        onConfirm={handleRestoreBackup}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
}
