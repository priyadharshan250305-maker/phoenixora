import React, { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { AdminAnalyticsReport } from '@/types';
import { formatBytes, formatINR } from '@/lib/constants';
import { AreaTrendChart, DualBarChart } from '@/components/ui/Charts';

export const AdminAnalyticsSection: React.FC = () => {
  const { toast } = useToast();
  const [range, setRange] = useState<'today' | '7d' | '30d' | '90d' | 'year' | 'custom'>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [report, setReport] = useState<AdminAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.admin.analyticsReport({
        range,
        from: range === 'custom' ? from : undefined,
        to: range === 'custom' ? to : undefined,
      });
      setReport(data);
    } catch (err) {
      toast('Failed to load analytics', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [range, from, to, toast]);

  useEffect(() => {
    if (range !== 'custom' || (from && to)) {
      void load();
    }
  }, [range, from, to, load]);

  const handleExport = async () => {
    try {
      await api.admin.exportAnalyticsCsv({
        range,
        from: range === 'custom' ? from : undefined,
        to: range === 'custom' ? to : undefined,
      });
      toast('Analytics CSV exported', { variant: 'success' });
    } catch (err) {
      toast('CSV export failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-panel p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              ['today', 'Today'],
              ['7d', 'Last 7 Days'],
              ['30d', 'Last 30 Days'],
              ['90d', 'Last 90 Days'],
              ['year', 'This Year'],
              ['custom', 'Custom Range'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setRange(val)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                range === val
                  ? 'bg-[#F59E0B] text-[#080B14]'
                  : 'bg-white/5 text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {range === 'custom' && (
            <>
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="input-field w-auto text-xs py-1.5"
              />
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="input-field w-auto text-xs py-1.5"
              />
            </>
          )}
          <button type="button" onClick={() => void handleExport()} className="btn-primary text-xs py-2">
            <Download className="w-3.5 h-3.5" />
            Export CSV Report
          </button>
        </div>
      </div>

      {loading && !report ? (
        <div className="glass-panel p-8 text-center text-xs text-[#94A3B8]">Aggregating platform analytics…</div>
      ) : (
        report && (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="glass-panel p-4">
                <p className="text-[11px] uppercase text-[#94A3B8]">Payment Success Rate</p>
                <p className="mt-1 text-2xl font-extrabold text-emerald-400">{report.paymentSuccessRate}%</p>
                <p className="text-[11px] text-[#94A3B8]">
                  {report.capturedCount} captured · {report.failedCount} failed
                </p>
              </div>
              <div className="glass-panel p-4">
                <p className="text-[11px] uppercase text-[#94A3B8]">Customer Churn Rate</p>
                <p className="mt-1 text-2xl font-extrabold text-rose-400">{report.churnRate}%</p>
                <p className="text-[11px] text-[#94A3B8]">
                  {report.churnedStudiosCount} churned / {report.activeStudiosCount} active
                </p>
              </div>
              <div className="glass-panel p-4">
                <p className="text-[11px] uppercase text-[#94A3B8]">Period Verified Revenue</p>
                <p className="mt-1 text-2xl font-extrabold text-[#FBBF24]">
                  {formatINR(report.series.reduce((s, r) => s + r.revenueInr, 0))}
                </p>
              </div>
              <div className="glass-panel p-4">
                <p className="text-[11px] uppercase text-[#94A3B8]">Period Storage Added</p>
                <p className="mt-1 text-2xl font-extrabold text-[#60A5FA]">
                  {formatBytes(report.series.reduce((s, r) => s + r.storageBytes, 0))}
                </p>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              <div className="glass-panel p-5">
                <h3 className="text-sm font-bold text-[#F8FAFC] mb-3">User & Studio Registration Growth</h3>
                <DualBarChart
                  data={report.series.slice(-12).map((s) => ({
                    label: s.label.slice(5),
                    primary: s.users,
                    secondary: s.studios,
                  }))}
                  primaryLabel="New Users"
                  secondaryLabel="New Studios"
                />
              </div>

              <div className="glass-panel p-5">
                <h3 className="text-sm font-bold text-[#F8FAFC] mb-3">Verified Revenue Trend</h3>
                <AreaTrendChart
                  points={report.series.slice(-12).map((s) => ({
                    label: s.label.slice(5),
                    value: s.revenueInr,
                  }))}
                  color="#F59E0B"
                  valueFormatter={(v) => formatINR(v)}
                />
              </div>

              <div className="glass-panel p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#F8FAFC]">Plan-wise Verified Revenue</h3>
                {report.planWiseRevenue.map((r) => (
                  <div key={r.planId} className="flex items-center justify-between text-xs py-1.5 border-b border-white/5">
                    <span className="capitalize font-semibold text-[#F8FAFC]">{r.planId}</span>
                    <span className="font-mono text-[#FBBF24]">{formatINR(r.revenueInr)}</span>
                  </div>
                ))}
              </div>

              <div className="glass-panel p-5 space-y-3">
                <h3 className="text-sm font-bold text-[#F8FAFC]">Subscription Distribution & Storage Growth</h3>
                {report.subscriptionDistribution.map((d) => (
                  <div key={d.planId} className="flex items-center justify-between text-xs py-1.5 border-b border-white/5">
                    <span className="capitalize font-semibold text-[#F8FAFC]">{d.planId}</span>
                    <span className="font-mono text-[#60A5FA]">{d.count} studios</span>
                  </div>
                ))}
              </div>
            </div>
          </>
        )
      )}
    </div>
  );
};
