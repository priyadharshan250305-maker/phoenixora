import React, { useState } from 'react';
import { CheckCircle2, Clock, CreditCard, RotateCcw, XCircle } from 'lucide-react';
import { AdminPaymentRow, AdminPaymentSummary } from '@/types';
import { formatDate, formatINR } from '@/lib/constants';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const AdminPaymentsSection: React.FC<{
  payments: AdminPaymentRow[];
  summary: AdminPaymentSummary | null;
}> = ({ payments, summary }) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'captured' | 'failed' | 'created' | 'refunded'>('all');

  const filtered = payments.filter((p) => (statusFilter === 'all' ? true : p.status === statusFilter));

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Verified Daily Revenue</p>
          <p className="mt-1 text-2xl font-extrabold text-[#FBBF24]">{formatINR(summary?.dailyRevenueInr ?? 0)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Verified Monthly Revenue</p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-400">{formatINR(summary?.monthlyRevenueInr ?? 0)}</p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Verified Yearly Revenue</p>
          <p className="mt-1 text-2xl font-extrabold text-[#60A5FA]">{formatINR(summary?.yearlyRevenueInr ?? 0)}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="glass-panel p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[#94A3B8]">Successful</p>
            <p className="text-lg font-bold text-emerald-400">{summary?.successfulCount ?? 0}</p>
          </div>
          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
        </div>
        <div className="glass-panel p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[#94A3B8]">Failed</p>
            <p className="text-lg font-bold text-rose-400">{summary?.failedCount ?? 0}</p>
          </div>
          <XCircle className="w-4 h-4 text-rose-400" />
        </div>
        <div className="glass-panel p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[#94A3B8]">Pending</p>
            <p className="text-lg font-bold text-amber-400">{summary?.pendingCount ?? 0}</p>
          </div>
          <Clock className="w-4 h-4 text-amber-400" />
        </div>
        <div className="glass-panel p-3.5 flex items-center justify-between">
          <div>
            <p className="text-[#94A3B8]">Refunded</p>
            <p className="text-lg font-bold text-sky-400">{summary?.refundedCount ?? 0}</p>
          </div>
          <RotateCcw className="w-4 h-4 text-sky-400" />
        </div>
      </div>

      <div className="glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
          <CreditCard className="w-4 h-4 text-[#F59E0B]" />
          <span>Only backend-verified & webhook-verified transactions count toward revenue.</span>
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
          className="input-field w-auto text-xs"
        >
          <option value="all">All Payment Statuses</option>
          <option value="captured">Successful (Captured)</option>
          <option value="failed">Failed</option>
          <option value="created">Pending</option>
          <option value="refunded">Refunded</option>
        </select>
      </div>

      <div className="glass-panel overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase tracking-wider text-[#94A3B8]">
              <th className="py-3 px-4">Transaction ID</th>
              <th className="py-3 px-4">Studio Name</th>
              <th className="py-3 px-4">Customer Email</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Amount</th>
              <th className="py-3 px-4">Method</th>
              <th className="py-3 px-4">Date</th>
              <th className="py-3 px-4">Gateway Ref</th>
              <th className="py-3 px-4">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filtered.map((p) => (
              <tr key={p.id} className="hover:bg-white/[0.02]">
                <td className="py-3 px-4 font-mono text-xs text-[#94A3B8]">{p.id.slice(-10)}</td>
                <td className="py-3 px-4 font-semibold text-[#F8FAFC]">{p.studioName || '—'}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{p.userEmail || '—'}</td>
                <td className="py-3 px-4 capitalize text-xs">
                  {p.planId} ({p.billingCycle})
                </td>
                <td className="py-3 px-4 font-mono font-semibold text-[#FBBF24]">{formatINR(p.amountInr)}</td>
                <td className="py-3 px-4 text-xs text-[#F8FAFC]">{p.paymentMethod || 'Razorpay'}</td>
                <td className="py-3 px-4 text-xs text-[#94A3B8]">{formatDate(p.createdAt)}</td>
                <td className="py-3 px-4 font-mono text-xs text-[#94A3B8]">{p.gatewayReference || '—'}</td>
                <td className="py-3 px-4">
                  <StatusBadge status={p.status} />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={9} className="py-10 text-center text-xs text-[#94A3B8]">
                  No payment transactions found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
