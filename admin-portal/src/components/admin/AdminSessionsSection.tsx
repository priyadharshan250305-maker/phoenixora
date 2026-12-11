import React, { useState } from 'react';
import { Monitor, ShieldAlert, Smartphone, Tablet, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { AdminSessionRow } from '@/types';
import { formatDate } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const AdminSessionsSection: React.FC<{
  sessions: AdminSessionRow[];
  onRefresh: () => Promise<void>;
}> = ({ sessions, onRefresh }) => {
  const { toast } = useToast();
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const handleRevoke = async (s: AdminSessionRow) => {
    setRevokingId(s.sessionId);
    try {
      await api.admin.revokeSession(s.userId, s.sessionId);
      toast(`Revoked session for ${s.userEmail}`, { variant: 'success' });
      await onRefresh();
    } catch (err) {
      toast('Could not revoke session', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setRevokingId(null);
    }
  };

  const DeviceIcon = (type: string) => {
    if (type === 'Mobile') return Smartphone;
    if (type === 'Tablet') return Tablet;
    return Monitor;
  };

  return (
    <div className="space-y-4">
      <div className="glass-panel p-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs text-[#94A3B8]">
          <ShieldAlert className="w-4 h-4 text-[#F59E0B] shrink-0" />
          <span>
            Showing live authenticated sessions. Revoking a session immediately invalidates both refresh and active access tokens for that device.
          </span>
        </div>
        <span className="px-2.5 py-1 rounded-full text-xs font-mono bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 shrink-0">
          {sessions.length} Active
        </span>
      </div>

      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-3 px-4">User Email</th>
              <th className="py-3 px-4">Studio Name</th>
              <th className="py-3 px-4">Login Date & Time</th>
              <th className="py-3 px-4">Last Activity</th>
              <th className="py-3 px-4">Device</th>
              <th className="py-3 px-4">Browser</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {sessions.map((s) => {
              const Icon = DeviceIcon(s.deviceType);
              return (
                <tr key={`${s.userId}-${s.sessionId}`} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4">
                    <p className="font-semibold text-[#F8FAFC]">{s.userEmail || '—'}</p>
                    <p className="text-[11px] text-[#94A3B8] capitalize">{(s.role || 'user').replace('_', ' ')}</p>
                  </td>
                  <td className="py-3 px-4 text-xs text-[#F8FAFC]">{s.studioName || '—'}</td>
                  <td className="py-3 px-4 text-xs text-[#94A3B8]">
                    {s.loginAt ? new Date(s.loginAt).toLocaleString('en-IN') : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-[#94A3B8]">
                    {s.lastActivity ? new Date(s.lastActivity).toLocaleString('en-IN') : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-[#F8FAFC]">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon className="w-3.5 h-3.5 text-[#60A5FA]" />
                      {s.deviceType}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-xs text-[#94A3B8]">{s.browser}</td>
                  <td className="py-3 px-4">
                    <StatusBadge status={s.status || 'active'} />
                    <p className="text-[10px] text-[#94A3B8] mt-0.5">Exp {formatDate(s.expiresAt)}</p>
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      type="button"
                      disabled={revokingId === s.sessionId}
                      onClick={() => void handleRevoke(s)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {revokingId === s.sessionId ? 'Revoking…' : 'Revoke'}
                    </button>
                  </td>
                </tr>
              );
            })}
            {sessions.length === 0 && (
              <tr>
                <td colSpan={8} className="py-10 text-center text-xs text-[#94A3B8]">
                  No active user sessions found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
