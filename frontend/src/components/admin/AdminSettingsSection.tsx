import React, { useState } from 'react';
import { Save, Search, Shield, Sliders } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { AdminLog, PlanDefinition, SystemConfig } from '@/types';
import { formatDate, formatINR } from '@/lib/constants';

export const AdminSettingsSection: React.FC<{
  plans: PlanDefinition[];
  config: SystemConfig & { trialPeriodDays?: number; gracePeriodDays?: number };
  logs: AdminLog[];
  onRefresh: () => Promise<void>;
}> = ({ plans, config: initialConfig, logs, onRefresh }) => {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  const [config, setConfig] = useState(initialConfig);
  const [savingConfig, setSavingConfig] = useState(false);

  const [adminName, setAdminName] = useState(user?.name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [logSearch, setLogSearch] = useState('');

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    try {
      await api.admin.updateConfig(config);
      toast('Platform settings saved', { variant: 'success' });
      await onRefresh();
    } catch (err) {
      toast('Failed to save settings', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSavePlan = async (plan: PlanDefinition, patch: Partial<PlanDefinition>) => {
    try {
      await api.admin.updatePlan(plan.id, patch);
      toast(`Updated ${plan.name} plan`, { variant: 'success' });
      await onRefresh();
    } catch (err) {
      toast('Plan update failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await api.admin.updateProfile({
        name: adminName.trim(),
        ...(newPassword ? { currentPassword, newPassword } : {}),
      });
      setCurrentPassword('');
      setNewPassword('');
      await refreshUser();
      toast('Super Admin profile updated', { variant: 'success' });
    } catch (err) {
      toast('Profile update failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const filteredLogs = logs.filter((l) => {
    const q = logSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      l.action.toLowerCase().includes(q) ||
      (l.actorEmail || '').toLowerCase().includes(q) ||
      (l.targetType || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveConfig} className="glass-panel p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F8FAFC]">
            <Sliders className="w-4 h-4 text-[#F59E0B]" />
            Platform Settings, Storage & Trial Periods
          </div>

          <div className="space-y-3 text-xs">
            <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#080B14] border border-white/10">
              <div>
                <p className="font-semibold text-[#F8FAFC]">Maintenance Mode</p>
                <p className="text-[#94A3B8]">Show maintenance notice to non-admin traffic</p>
              </div>
              <input
                type="checkbox"
                checked={config.maintenanceMode}
                onChange={(e) => setConfig((c) => ({ ...c, maintenanceMode: e.target.checked }))}
              />
            </label>

            <label className="flex items-center justify-between gap-4 p-3 rounded-xl bg-[#080B14] border border-white/10">
              <div>
                <p className="font-semibold text-[#F8FAFC]">Allow New Studio Registrations</p>
                <p className="text-[#94A3B8]">Enable public sign-ups on /register</p>
              </div>
              <input
                type="checkbox"
                checked={config.allowNewRegistrations}
                onChange={(e) => setConfig((c) => ({ ...c, allowNewRegistrations: e.target.checked }))}
              />
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block text-[#94A3B8] mb-1">Trial Period (Days)</label>
              <input
                type="number"
                min={0}
                max={90}
                value={config.trialPeriodDays ?? 14}
                onChange={(e) => setConfig((c) => ({ ...c, trialPeriodDays: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Grace Period (Days)</label>
              <input
                type="number"
                min={0}
                max={30}
                value={config.gracePeriodDays ?? 7}
                onChange={(e) => setConfig((c) => ({ ...c, gracePeriodDays: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Max Upload File Size (MB)</label>
              <input
                type="number"
                min={10}
                max={5000}
                value={config.maxUploadFileSizeMb}
                onChange={(e) => setConfig((c) => ({ ...c, maxUploadFileSizeMb: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Default Free Storage (GB)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={config.defaultFreeStorageGb}
                onChange={(e) => setConfig((c) => ({ ...c, defaultFreeStorageGb: Number(e.target.value) }))}
                className="input-field"
              />
            </div>
          </div>

          <button type="submit" disabled={savingConfig} className="btn-primary text-xs">
            <Save className="w-3.5 h-3.5" />
            {savingConfig ? 'Saving…' : 'Save Platform Settings'}
          </button>
        </form>

        <form onSubmit={handleSaveProfile} className="glass-panel p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm font-bold text-[#F8FAFC]">
            <Shield className="w-4 h-4 text-[#60A5FA]" />
            Super Admin Profile & Security
          </div>
          <div className="text-xs space-y-3">
            <div>
              <label className="block text-[#94A3B8] mb-1">Admin Email</label>
              <input type="text" disabled value={user?.email || ''} className="input-field opacity-70" />
            </div>
            <div>
              <label className="block text-[#94A3B8] mb-1">Display Name</label>
              <input
                type="text"
                required
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="input-field"
              />
            </div>
            <div className="pt-2 border-t border-white/10">
              <p className="text-[11px] uppercase text-[#94A3B8] mb-2">Rotate Password (Optional)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="input-field"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 8 chars)"
                  className="input-field"
                />
              </div>
            </div>
          </div>
          <button type="submit" disabled={savingProfile} className="btn-secondary text-xs">
            <Save className="w-3.5 h-3.5" />
            {savingProfile ? 'Updating…' : 'Update Admin Profile'}
          </button>
        </form>
      </div>

      {/* Manage Subscription Plans */}
      <div className="glass-panel p-6 space-y-4">
        <h3 className="text-sm font-bold text-[#F8FAFC]">Subscription Plan Definitions & Storage Limits</h3>
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {plans.map((p) => (
            <div key={p.id} className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#FBBF24]">{p.name}</span>
                <span className="font-mono text-[#F8FAFC]">{formatINR(p.monthlyPriceInr)}/mo</span>
              </div>
              <p className="text-[#94A3B8]">
                Storage: {(p.storageLimitBytes / (1024 * 1024 * 1024)).toFixed(0)} GB · Galleries:{' '}
                {p.galleryLimit === -1 ? 'Unlimited' : p.galleryLimit}
              </p>
              {p.id !== 'free' && (
                <button
                  type="button"
                  onClick={() => void handleSavePlan(p, { monthlyPriceInr: p.monthlyPriceInr })}
                  className="btn-secondary w-full justify-center text-[11px] py-1.5"
                >
                  Sync Plan Override
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Audit Logs */}
      <div className="glass-panel overflow-hidden">
        <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-[#F8FAFC]">Security & Admin Audit Logs</h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Filter logs by action or email..."
              className="input-field pl-8 text-xs py-1.5"
            />
          </div>
        </div>
        <div className="overflow-x-auto max-h-96">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-white/10 text-left text-[11px] uppercase text-[#94A3B8]">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Target</th>
                <th className="py-2.5 px-4">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {filteredLogs.map((l) => (
                <tr key={l.id} className="hover:bg-white/[0.02]">
                  <td className="py-2.5 px-4 text-[#94A3B8] whitespace-nowrap">{formatDate(l.createdAt)}</td>
                  <td className="py-2.5 px-4 text-[#F8FAFC]">{l.actorEmail || 'system'}</td>
                  <td className="py-2.5 px-4 font-mono text-[#60A5FA]">{l.action}</td>
                  <td className="py-2.5 px-4 text-[#94A3B8]">
                    {l.targetType} {l.targetId ? `#${l.targetId.slice(-6)}` : ''}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-[#94A3B8] max-w-xs truncate">
                    {l.details || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
