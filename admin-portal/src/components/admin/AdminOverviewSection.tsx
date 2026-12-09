import React from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  Cloud,
  CreditCard,
  HardDrive,
  Images,
  Receipt,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import { AdminOverview } from '@/types';
import { formatBytes, formatDate, formatINR } from '@/lib/constants';
import { AreaTrendChart, DualBarChart } from '@/components/ui/Charts';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface OverviewKpi {
  label: string;
  value: string | number;
  subValue?: string;
  icon: React.ComponentType<{ className?: string }>;
  color: string;
}

export const AdminOverviewSection: React.FC<{
  overview: AdminOverview | null;
  onNavigateTab: (tab: string) => void;
}> = ({ overview, onNavigateTab }) => {
  const kpis: OverviewKpi[] = [
    { label: 'Total Registered Users', value: overview?.totalUsers ?? 0, icon: Users, color: 'text-[#60A5FA]' },
    {
      label: 'Total Registered Studios',
      value: overview?.totalStudios ?? overview?.activeStudios ?? 0,
      icon: Building2,
      color: 'text-[#FBBF24]',
    },
    {
      label: 'Active / Inactive Studios',
      value: `${overview?.activeStudios ?? 0} / ${overview?.inactiveStudios ?? 0}`,
      icon: Building2,
      color: 'text-emerald-400',
    },
    { label: 'Active Users', value: overview?.activeUsers ?? 0, icon: UserCheck, color: 'text-emerald-400' },
    { label: 'Active Sessions', value: overview?.activeSessions ?? 0, icon: Activity, color: 'text-cyan-400' },
    { label: 'Total Revenue', value: formatINR(overview?.totalRevenueInr ?? 0), icon: CreditCard, color: 'text-emerald-400' },
    { label: 'Monthly Recurring Revenue (MRR)', value: formatINR(overview?.mrrInr ?? 0), icon: TrendingUp, color: 'text-[#FBBF24]' },
    { label: 'Yearly Revenue', value: formatINR(overview?.yearlyRevenueInr ?? 0), icon: CreditCard, color: 'text-emerald-400' },
    {
      label: 'Total Subscriptions',
      value: overview?.totalSubscriptions ?? overview?.activeSubscriptions ?? 0,
      icon: ShieldCheck,
      color: 'text-[#F8FAFC]',
    },
    { label: 'Active Subscriptions', value: overview?.activeSubscriptions ?? 0, icon: ShieldCheck, color: 'text-[#60A5FA]' },
    { label: 'Total Free Subscriptions', value: overview?.freeSubscriptions ?? 0, icon: ShieldCheck, color: 'text-[#94A3B8]' },
    { label: 'Total Paid Subscriptions', value: overview?.paidSubscriptions ?? 0, icon: CreditCard, color: 'text-[#FBBF24]' },
    {
      label: 'Failed Payments',
      value: overview?.failedPaymentsCount ?? 0,
      subValue: formatINR(overview?.failedPaymentsAmountInr ?? 0),
      icon: XCircle,
      color: 'text-rose-400',
    },
    { label: 'Active Starter Plans', value: overview?.activeStarterPlans ?? 0, icon: CreditCard, color: 'text-sky-400' },
    { label: 'Active Professional Plans', value: overview?.activeProfessionalPlans ?? 0, icon: CreditCard, color: 'text-amber-400' },
    { label: 'Active Business Plans', value: overview?.activeBusinessPlans ?? 0, icon: CreditCard, color: 'text-violet-400' },
    {
      label: 'Expired / Cancelled',
      value: `${overview?.expiredSubscriptions ?? 0} / ${overview?.canceledSubscriptions ?? 0}`,
      icon: AlertTriangle,
      color: 'text-rose-400',
    },
    { label: 'Total Cloud Storage Used', value: formatBytes(overview?.totalStorageBytes ?? 0), icon: HardDrive, color: 'text-[#60A5FA]' },
    {
      label: 'Monthly Cloud Cost Estimate',
      value: `$${(overview?.monthlyCloudCostEstimateUsd ?? 0).toFixed(2)}`,
      subValue: `${formatINR(overview?.monthlyCloudCostEstimateInr ?? 0)} / mo`,
      icon: Cloud,
      color: 'text-cyan-400',
    },
    { label: 'Total Photos Uploaded', value: overview?.totalPhotos ?? 0, icon: Images, color: 'text-emerald-400' },
  ];

  const totalDist = Math.max(
    1,
    (overview?.planDistribution || []).reduce((sum, d) => sum + d.count, 0)
  );
  const storageByStudio = overview?.storageByStudio || [];
  const recentTransactions = overview?.recentTransactions || [];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
        {kpis.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className="glass-panel p-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">{card.label}</p>
                <p className="mt-1.5 text-xl font-extrabold text-[#F8FAFC]">{card.value}</p>
                {card.subValue && (
                  <p className="mt-0.5 text-xs font-mono text-[#94A3B8]">{card.subValue}</p>
                )}
              </div>
              <div className={`p-2 rounded-xl bg-white/5 border border-white/10 ${card.color}`}>
                <Icon className="w-4 h-4" />
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 glass-panel p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-bold text-[#F8FAFC]">Monthly Revenue & Studio Growth</h3>
              <p className="text-xs text-[#94A3B8]">Verified platform payments and new studios over trailing 6 months</p>
            </div>
            <span className="text-xs font-mono text-[#FBBF24]">ARR Est: {formatINR(overview?.arrInr ?? 0)}</span>
          </div>
          <DualBarChart
            data={(overview?.revenueSeries || []).map((r) => ({
              label: r.month,
              primary: r.mrrInr,
              secondary: r.newSubscribers,
            }))}
            primaryLabel="Verified Revenue (₹)"
            secondaryLabel="New Studios"
          />
        </div>

        <div className="glass-panel p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#F8FAFC]">Subscription Distribution</h3>
            <button
              type="button"
              onClick={() => onNavigateTab('subscriptions')}
              className="text-xs text-[#F59E0B] hover:underline"
            >
              Manage →
            </button>
          </div>
          <div className="space-y-3">
            {(overview?.planDistribution || []).map((d) => {
              const pct = Math.round((d.count / totalDist) * 100);
              return (
                <div key={d.planId} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="capitalize font-medium text-[#F8FAFC]">{d.planId}</span>
                    <span className="font-mono text-[#94A3B8]">
                      {d.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#F59E0B] to-[#3B82F6]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="pt-3 border-t border-white/10">
            <AreaTrendChart
              points={(overview?.revenueSeries || []).map((r) => ({ label: r.month, value: r.mrrInr }))}
              color="#F59E0B"
              valueFormatter={(v) => formatINR(v)}
              height={110}
            />
          </div>
        </div>
      </div>

      {(overview?.storageAlerts || []).length > 0 && (
        <div className="glass-panel p-5 border-amber-500/30">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
              <AlertTriangle className="w-4 h-4" />
              Storage Consumption Alerts
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('storage')}
              className="text-xs text-[#F59E0B] hover:underline"
            >
              Open Storage Monitor →
            </button>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {overview!.storageAlerts!.map((a) => (
              <div key={a.studioId} className="rounded-xl bg-[#080B14] border border-white/10 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#F8FAFC]">{a.studioName}</span>
                  <span
                    className={
                      a.severity === 'critical'
                        ? 'text-rose-400 font-bold'
                        : 'text-amber-400 font-semibold'
                    }
                  >
                    {a.percentUsed}%
                  </span>
                </div>
                <p className="text-[#94A3B8] mt-1">
                  {formatBytes(a.usedBytes)} / {formatBytes(a.quotaBytes)} ({a.planId})
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Storage by Studio & Recent Transactions */}
      <div className="grid lg:grid-cols-2 gap-6">
        <div className="glass-panel overflow-hidden">
          <div className="p-5 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#60A5FA]" />
              <h3 className="text-sm font-bold text-[#F8FAFC]">Storage by Studio</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('storage')}
              className="text-xs text-[#F59E0B] hover:underline"
            >
              Full Report →
            </button>
          </div>
          {storageByStudio.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#94A3B8]">No studio storage records yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080B14]/70 text-[11px] uppercase text-[#94A3B8]">
                  <tr>
                    <th className="py-2.5 px-4">Studio</th>
                    <th className="py-2.5 px-4">Plan</th>
                    <th className="py-2.5 px-4">Used / Quota</th>
                    <th className="py-2.5 px-4 text-right">Usage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {storageByStudio.map((row) => {
                    const pct =
                      row.percentUsed ??
                      (row.quotaBytes > 0
                        ? Math.min(100, Number(((row.usedBytes / row.quotaBytes) * 100).toFixed(1)))
                        : 0);
                    return (
                      <tr key={row.studioId}>
                        <td className="py-2.5 px-4 font-semibold text-[#F8FAFC]">
                          {row.studioName || row.name || 'Studio'}
                        </td>
                        <td className="py-2.5 px-4 capitalize text-[#94A3B8]">{row.planId}</td>
                        <td className="py-2.5 px-4 font-mono text-[#94A3B8]">
                          {formatBytes(row.usedBytes)} / {formatBytes(row.quotaBytes)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono text-[#FBBF24]">{pct}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="glass-panel overflow-hidden">
          <div className="p-5 border-b border-white/10 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Receipt className="w-4 h-4 text-[#F59E0B]" />
              <h3 className="text-sm font-bold text-[#F8FAFC]">Recent Transactions</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('payments')}
              className="text-xs text-[#F59E0B] hover:underline"
            >
              View All →
            </button>
          </div>
          {recentTransactions.length === 0 ? (
            <p className="p-6 text-center text-xs text-[#94A3B8]">No recent transactions recorded.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#080B14]/70 text-[11px] uppercase text-[#94A3B8]">
                  <tr>
                    <th className="py-2.5 px-4">Date</th>
                    <th className="py-2.5 px-4">Studio / Plan</th>
                    <th className="py-2.5 px-4">Amount</th>
                    <th className="py-2.5 px-4">Reference</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {recentTransactions.map((tx) => (
                    <tr key={tx.id || tx._id}>
                      <td className="py-2.5 px-4 text-[#94A3B8] whitespace-nowrap">
                        {formatDate(tx.createdAt)}
                      </td>
                      <td className="py-2.5 px-4">
                        <p className="font-semibold text-[#F8FAFC] truncate max-w-[150px]">
                          {tx.studioName || tx.userEmail || '—'}
                        </p>
                        {tx.planId && (
                          <p className="text-[11px] uppercase text-[#94A3B8]">
                            {tx.planId}
                            {tx.billingCycle ? ` (${tx.billingCycle})` : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[#F59E0B] whitespace-nowrap">
                        {formatINR(tx.amountInr)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[#94A3B8] truncate max-w-[140px]">
                        {tx.invoiceNumber || tx.razorpayPaymentId || tx.razorpayOrderId || '—'}
                      </td>
                      <td className="py-2.5 px-4">
                        <StatusBadge status={tx.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
