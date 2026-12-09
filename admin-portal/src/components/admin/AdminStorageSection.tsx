import React from 'react';
import { AlertTriangle, HardDrive } from 'lucide-react';
import { AdminStorageReport } from '@/types';
import { formatBytes } from '@/lib/constants';
import { AreaTrendChart } from '@/components/ui/Charts';

export const AdminStorageSection: React.FC<{
  report: AdminStorageReport | null;
}> = ({ report }) => {
  if (!report) {
    return <div className="glass-panel p-8 text-center text-sm text-[#94A3B8]">Loading storage telemetry…</div>;
  }

  const totalUploadedPhotos =
    report.summary.totalPhotos ??
    report.storageByStudio.reduce((sum, r) => sum + (r.photoCount || 0), 0);
  const studioRows = report.storageByStudio || [];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total Allocated Cloud Storage</p>
          <p className="mt-1 text-2xl font-extrabold text-[#F8FAFC]">
            {formatBytes(report.summary.totalAllocatedBytes)}
          </p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total Storage Used</p>
          <p className="mt-1 text-2xl font-extrabold text-[#FBBF24]">
            {formatBytes(report.summary.totalUsedBytes)}
          </p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total Remaining Capacity</p>
          <p className="mt-1 text-2xl font-extrabold text-emerald-400">
            {formatBytes(report.summary.totalRemainingBytes)}
          </p>
        </div>
        <div className="glass-panel p-4">
          <p className="text-[11px] uppercase text-[#94A3B8]">Total Uploaded Photos</p>
          <p className="mt-1 text-2xl font-extrabold text-[#60A5FA]">
            {totalUploadedPhotos.toLocaleString()}
          </p>
        </div>
      </div>

      {report.alerts.length > 0 && (
        <div className="glass-panel p-4 border-amber-500/30 space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase text-amber-300">
            <AlertTriangle className="w-4 h-4" />
            High Storage Consumption Alerts
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            {report.alerts.map((a) => (
              <div
                key={a.studioId}
                className="rounded-lg bg-[#080B14] border border-amber-500/20 px-3 py-2 text-xs text-[#F8FAFC] flex justify-between"
              >
                <span>{a.message}</span>
                <span className="font-mono font-bold text-amber-400">{a.percentUsed}%</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="glass-panel p-5">
          <h3 className="text-sm font-bold text-[#F8FAFC] mb-1">Monthly Upload Growth</h3>
          <p className="text-xs text-[#94A3B8] mb-4">Uploaded media volume across all studios</p>
          <AreaTrendChart
            points={report.monthlyUploadGrowth.map((m) => ({
              label: m.month,
              value: Number((m.bytes / (1024 * 1024)).toFixed(2)),
            }))}
            color="#3B82F6"
            valueFormatter={(mb) => `${mb} MB`}
          />
        </div>

        <div className="glass-panel p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#F8FAFC]">Storage Usage by Plan</h3>
          {report.storageByPlan.map((p) => {
            const pct = p.quotaBytes > 0 ? Math.min(100, Math.round((p.usedBytes / p.quotaBytes) * 100)) : 0;
            return (
              <div key={p.planId} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="capitalize font-semibold text-[#F8FAFC]">
                    {p.planId} ({p.studioCount} studios)
                  </span>
                  <span className="font-mono text-[#94A3B8]">
                    {formatBytes(p.usedBytes)} / {formatBytes(p.quotaBytes)}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                  <div className="h-full bg-[#F59E0B] rounded-full" style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="glass-panel overflow-x-auto">
        <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#F59E0B]" />
            <h3 className="text-sm font-bold text-[#F8FAFC]">Storage Used by Studio</h3>
          </div>
          <span className="text-xs font-mono text-[#94A3B8]">{studioRows.length} studios</span>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/10 text-left text-[11px] uppercase text-[#94A3B8]">
              <th className="py-3 px-4">Studio</th>
              <th className="py-3 px-4">Plan</th>
              <th className="py-3 px-4">Photos</th>
              <th className="py-3 px-4">Used</th>
              <th className="py-3 px-4">Quota</th>
              <th className="py-3 px-4">Utilization</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {studioRows.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 px-4 text-center text-xs text-[#94A3B8]">
                  No studio storage records found.
                </td>
              </tr>
            ) : (
              studioRows.map((s) => (
                <tr key={s.studioId} className="hover:bg-white/[0.02]">
                  <td className="py-3 px-4 font-semibold text-[#F8FAFC]">{s.studioName}</td>
                  <td className="py-3 px-4 capitalize text-xs text-[#FBBF24]">{s.planId}</td>
                  <td className="py-3 px-4 font-mono text-xs">{s.photoCount}</td>
                  <td className="py-3 px-4 font-mono text-xs">{formatBytes(s.usedBytes)}</td>
                  <td className="py-3 px-4 font-mono text-xs text-[#94A3B8]">{formatBytes(s.quotaBytes)}</td>
                  <td className="py-3 px-4 text-xs font-mono">{s.percentUsed}%</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
