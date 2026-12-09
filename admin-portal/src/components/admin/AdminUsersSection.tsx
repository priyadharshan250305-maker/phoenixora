import React, { useState } from 'react';
import { Eye, Search, UserCheck, UserX, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { AdminUserRow, PlanId } from '@/types';
import { formatDate, formatINR } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const AdminUsersSection: React.FC<{
  users: AdminUserRow[];
  onRefresh: () => Promise<void>;
}> = ({ users, onRefresh }) => {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | PlanId>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [subStatusFilter, setSubStatusFilter] = useState<'all' | 'active' | 'expired' | 'canceled' | 'free'>('all');
  const [detail, setDetail] = useState<{
    user: AdminUserRow;
    studio: Record<string, unknown> | null;
    subscriptionHistory: Array<Record<string, unknown>>;
    recentActivity: Array<Record<string, unknown>>;
  } | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const filtered = users.filter((u) => {
    const q = search.trim().toLowerCase();
    const matchQ =
      !q ||
      (u.name || '').toLowerCase().includes(q) ||
      (u.username || '').toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.phoneNumber || '').toLowerCase().includes(q) ||
      (u.studioName || '').toLowerCase().includes(q) ||
      (u.id || '').toLowerCase().includes(q);
    const matchPlan = planFilter === 'all' || u.planId === planFilter;
    const isSusp = Boolean(u.isSuspended);
    const matchStatus =
      statusFilter === 'all' || (statusFilter === 'suspended' ? isSusp : !isSusp);
    const matchSubStatus =
      subStatusFilter === 'all' ||
      (subStatusFilter === 'free' ? u.planId === 'free' : u.subscriptionStatus === subStatusFilter);
    return matchQ && matchPlan && matchStatus && matchSubStatus;
  });

  const handleToggleSuspend = async (u: AdminUserRow) => {
    const uid = u.id || u._id || '';
    try {
      await api.admin.suspendUser(uid, !u.isSuspended);
      toast(u.isSuspended ? 'Account reactivated' : 'Account suspended', { variant: 'success' });
      await onRefresh();
    } catch (err) {
      toast('Failed to update user status', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const openProfile = async (u: AdminUserRow) => {
    const uid = u.id || u._id || '';
    setLoadingDetail(true);
    try {
      const res = await api.admin.userDetail(uid);
      setDetail(res);
    } catch (err) {
      toast('Could not load user profile', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setLoadingDetail(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="glass-panel p-4 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by User ID, name, email, or studio..."
            className="input-field pl-9"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value as 'all' | PlanId)}
            className="input-field w-auto text-xs"
          >
            <option value="all">All Plans</option>
            <option value="free">Free</option>
            <option value="starter">Starter</option>
            <option value="professional">Professional</option>
            <option value="business">Business</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'active' | 'suspended')}
            className="input-field w-auto text-xs"
          >
            <option value="all">All Account Statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
          <select
            value={subStatusFilter}
            onChange={(e) =>
              setSubStatusFilter(e.target.value as 'all' | 'active' | 'expired' | 'canceled' | 'free')
            }
            className="input-field w-auto text-xs"
          >
            <option value="all">All Sub Statuses</option>
            <option value="active">Active Sub</option>
            <option value="free">Free Plan</option>
            <option value="expired">Expired</option>
            <option value="canceled">Canceled</option>
          </select>
        </div>
      </div>

      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-3 px-4">User ID</th>
              <th className="py-3 px-4">Owner / Email</th>
              <th className="py-3 px-4">Studio Name</th>
              <th className="py-3 px-4">Subscription</th>
              <th className="py-3 px-4">Registered</th>
              <th className="py-3 px-4">Last Login</th>
              <th className="py-3 px-4">Last Activity</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.map((u) => (
              <tr key={u.id || u._id || u.email} className="hover:bg-white/[0.02]">
                <td className="py-3 px-4 font-mono text-[11px] text-[#94A3B8]">{(u.id || u._id || '').slice(-8)}</td>
                <td className="py-3 px-4">
                  <p className="font-semibold text-[#F8FAFC]">{u.name}</p>
                  <p className="text-xs text-[#94A3B8]">
                    {u.username ? `@${u.username} · ` : ''}
                    {u.email}
                  </p>
                  {u.phoneNumber && <p className="text-[11px] text-[#64748B]">{u.phoneNumber}</p>}
                </td>
                <td className="py-3 px-4 text-xs text-[#F8FAFC]">{u.studioName || '—'}</td>
                <td className="py-3 px-4">
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#F59E0B]/10 text-[#FBBF24] border border-[#F59E0B]/25 capitalize">
                    {u.planId || u.role.replace('_', ' ')}
                  </span>
                  <p className="text-[11px] text-[#94A3B8] mt-1 capitalize">
                    {u.subscriptionStatus || '—'} · Pay: {u.paymentStatus || 'none'}
                  </p>
                  {u.subscriptionExpiryDate && (
                    <p className="text-[10px] text-[#64748B]">Exp: {formatDate(u.subscriptionExpiryDate)}</p>
                  )}
                </td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(u.createdAt)}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(u.lastLoginAt)}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(u.lastActivityAt)}</td>
                <td className="py-3 px-4">
                  <StatusBadge status={u.isSuspended ? 'suspended' : 'active'} />
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void openProfile(u)}
                      disabled={loadingDetail}
                      className="btn-secondary text-xs px-2.5 py-1.5"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Inspect
                    </button>
                    {u.role !== 'super_admin' && (
                      <button
                        type="button"
                        onClick={() => void handleToggleSuspend(u)}
                        className={
                          u.isSuspended
                            ? 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25'
                            : 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-300 border border-rose-500/30 hover:bg-rose-500/25'
                        }
                      >
                        {u.isSuspended ? <UserCheck className="w-3.5 h-3.5" /> : <UserX className="w-3.5 h-3.5" />}
                        {u.isSuspended ? 'Reactivate' : 'Suspend'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="py-10 text-center text-xs text-[#94A3B8]">
                  No users matched your search or filter criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#F8FAFC]">{detail.user.name}</h3>
                <p className="text-xs text-[#94A3B8]">
                  {detail.user.email} · ID: <span className="font-mono">{detail.user.id}</span>
                </p>
                {detail.user.role !== 'super_admin' && (
                  <div className="mt-2 flex items-center gap-2">
                    <span className="text-xs text-[#94A3B8]">Account Role:</span>
                    <select
                      value={detail.user.role}
                      onChange={async (e) => {
                        const nextRole = e.target.value as 'studio_owner' | 'studio_team' | 'client';
                        try {
                          await api.admin.changeUserRole(detail.user.id || detail.user._id || '', nextRole);
                          setDetail((prev) =>
                            prev ? { ...prev, user: { ...prev.user, role: nextRole } } : prev
                          );
                          toast(`Updated role to ${nextRole.replace('_', ' ')}`, { variant: 'success' });
                          await onRefresh();
                        } catch (err) {
                          toast('Failed to update role', {
                            description: err instanceof Error ? err.message : 'Error',
                            variant: 'error',
                          });
                        }
                      }}
                      className="input-field w-auto py-1 px-2 text-xs"
                    >
                      <option value="studio_owner">Studio Owner</option>
                      <option value="studio_team">Studio Team</option>
                      <option value="client">Client</option>
                    </select>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {detail.studio && (
              <div className="rounded-xl bg-[#080B14] border border-white/10 p-4 space-y-1.5">
                <p className="text-xs font-bold uppercase text-[#FBBF24]">Associated Studio</p>
                <p className="text-sm font-semibold text-[#F8FAFC]">{String(detail.studio.name || '')}</p>
                <p className="text-xs text-[#94A3B8]">
                  Plan: <span className="capitalize text-[#F8FAFC]">{String(detail.studio.planId || 'free')}</span> ·
                  Cycle: <span className="capitalize">{String(detail.studio.billingCycle || 'monthly')}</span> · Status:{' '}
                  <span>{String(detail.studio.subscriptionStatus || 'active')}</span>
                </p>
              </div>
            )}

            <div>
              <p className="text-xs font-bold uppercase text-[#94A3B8] mb-2">Subscription Payment History</p>
              {detail.subscriptionHistory.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No subscription payments recorded.</p>
              ) : (
                <div className="space-y-2">
                  {detail.subscriptionHistory.map((p) => (
                    <div
                      key={String(p._id || p.id)}
                      className="flex items-center justify-between text-xs rounded-lg bg-white/5 px-3 py-2"
                    >
                      <span className="capitalize text-[#F8FAFC]">
                        {String(p.planId || 'plan')} ({String(p.billingCycle || 'monthly')})
                      </span>
                      <span className="font-mono text-[#FBBF24]">{formatINR(Number(p.amount || 0))}</span>
                      <StatusBadge status={String(p.status || 'captured')} />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-xs font-bold uppercase text-[#94A3B8] mb-2">Recent Activity</p>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {detail.recentActivity.map((a) => (
                  <div key={String(a._id || a.id)} className="flex justify-between text-xs text-[#94A3B8] border-b border-white/5 pb-1">
                    <span className="font-mono text-[#60A5FA]">{String(a.action || '')}</span>
                    <span>{formatDate(String(a.createdAt || ''))}</span>
                  </div>
                ))}
                {detail.recentActivity.length === 0 && (
                  <p className="text-xs text-[#94A3B8]">No recent activity recorded.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
