import React, { useState } from 'react';
import { Building2, Eye, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { AdminStudioRow, PlanId } from '@/types';
import { formatBytes, formatDate, formatINR } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const AdminStudiosSection: React.FC<{
  studios: AdminStudioRow[];
}> = ({ studios }) => {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | PlanId>('all');
  const [detail, setDetail] = useState<{
    studio: Record<string, unknown>;
    payments: Array<Record<string, unknown>>;
  } | null>(null);

  const filtered = studios.filter((s) => {
    const q = search.trim().toLowerCase();
    const matchQ =
      !q ||
      (s.name || '').toLowerCase().includes(q) ||
      (s.ownerName || '').toLowerCase().includes(q) ||
      (s.ownerEmail || '').toLowerCase().includes(q);
    const matchPlan = planFilter === 'all' || s.planId === planFilter;
    return matchQ && matchPlan;
  });

  const inspectStudio = async (id: string) => {
    try {
      const res = await api.admin.studioDetail(id);
      setDetail(res);
    } catch (err) {
      toast('Could not inspect studio', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-4">
      <div className="glass-panel p-4 flex flex-col sm:flex-row gap-3 justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search studio name, owner, or email..."
            className="input-field pl-9"
          />
        </div>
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
      </div>

      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-3 px-4">Studio Name</th>
              <th className="py-3 px-4">Owner</th>
              <th className="py-3 px-4">Contact</th>
              <th className="py-3 px-4">Registered</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Storage Used</th>
              <th className="py-3 px-4">Galleries</th>
              <th className="py-3 px-4">Photos</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4 text-right">Inspect</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.map((s) => (
              <tr key={s.id} className="hover:bg-white/[0.02]">
                <td className="py-3 px-4 font-semibold text-[#F8FAFC]">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#F59E0B] shrink-0" />
                    <span>{s.name}</span>
                  </div>
                </td>
                <td className="py-3 px-4 text-xs text-[#F8FAFC]">{s.ownerName}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">
                  <p>{s.ownerEmail}</p>
                  <p>{s.phone || '—'}</p>
                </td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(s.createdAt)}</td>
                <td className="py-3 px-4 capitalize text-xs font-semibold text-[#FBBF24]">{s.planId}</td>
                <td className="py-3 px-4 text-xs font-mono text-[#F8FAFC]">
                  {formatBytes(s.storageUsedBytes)} / {formatBytes(s.storageQuotaBytes)}
                </td>
                <td className="py-3 px-4 text-xs font-mono text-[#F8FAFC]">{s.totalGalleries ?? 0}</td>
                <td className="py-3 px-4 text-xs font-mono text-[#F8FAFC]">{s.totalPhotos ?? 0}</td>
                <td className="py-3 px-4">
                  <StatusBadge status={s.accountStatus || 'active'} />
                </td>
                <td className="py-3 px-4 text-right">
                  <button
                    type="button"
                    onClick={() => void inspectStudio(s.id)}
                    className="btn-secondary text-xs px-2.5 py-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Details
                  </button>
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={10} className="py-10 text-center text-xs text-[#94A3B8]">
                  No studios found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="glass-panel max-w-xl w-full p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-[#F8FAFC]">{String(detail.studio.name || '')}</h3>
                <p className="text-xs text-[#94A3B8]">
                  Tenant ID: <span className="font-mono">{String(detail.studio.id || '')}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl bg-[#080B14] border border-white/10 p-3">
                <p className="text-[#94A3B8]">Galleries</p>
                <p className="text-base font-bold text-[#F8FAFC] mt-0.5">
                  {Number(detail.studio.galleriesCount || 0)}
                </p>
              </div>
              <div className="rounded-xl bg-[#080B14] border border-white/10 p-3">
                <p className="text-[#94A3B8]">Team Seats</p>
                <p className="text-base font-bold text-[#F8FAFC] mt-0.5">
                  {Number(detail.studio.teamCount || 1)}
                </p>
              </div>
            </div>
            <div>
              <p className="text-xs font-bold uppercase text-[#94A3B8] mb-2">Recent Verified Payments</p>
              {detail.payments.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No payments recorded for this studio.</p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {detail.payments.map((p) => (
                    <div key={String(p._id || p.id)} className="flex justify-between text-xs bg-white/5 rounded-lg px-3 py-2">
                      <span className="capitalize text-[#F8FAFC]">{String(p.planId || 'subscription')}</span>
                      <span className="font-mono text-[#FBBF24]">{formatINR(Number(p.amount || 0))}</span>
                      <StatusBadge status={String(p.status || 'created')} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
