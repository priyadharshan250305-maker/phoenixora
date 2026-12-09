import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Cloud, FolderHeart, HardDrive, Images, UploadCloud } from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes, formatDate, PLAN_MAP } from '@/lib/constants';
import { StorageSummary } from '@/types';
import { AreaTrendChart, StorageDonutChart } from '@/components/ui/Charts';

export const StorageManagementPage: React.FC = () => {
  const [summary, setSummary] = useState<StorageSummary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.storage
      .summary()
      .then((res) => setSummary(res))
      .catch(() => setSummary(null))
      .finally(() => setLoading(false));
  }, []);

  const totalBytes = summary?.totalBytes || PLAN_MAP.free.storageLimitBytes;
  const usedBytes = summary?.usedBytes || 0;
  const reservedBytes = summary?.reservedBytes ?? summary?.reservedStorage ?? 0;
  const availableBytes = summary?.availableBytes ?? Math.max(0, totalBytes - usedBytes - reservedBytes);
  const usedPct = Math.min(100, Math.round((usedBytes / Math.max(1, totalBytes)) * 100));
  const isR2Provider = summary?.provider === 'r2' || summary?.provider === 'cloudflare-r2';
  const providerLabel = isR2Provider ? 'Cloudflare R2' : 'Local Fallback';

  const trendPoints = (summary?.consumptionTrend || []).map((pt) => ({
    label: pt.label,
    value: pt.usedGb,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold">Storage Management</h1>
            {summary?.provider && (
              <span
                className={
                  isR2Provider
                    ? 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#3B82F6]/15 text-blue-300 border border-[#3B82F6]/30'
                    : 'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F59E0B]/15 text-amber-300 border border-[#F59E0B]/30'
                }
              >
                <Cloud className="w-3 h-3" />
                {providerLabel}
              </span>
            )}
          </div>
          <p className="text-sm text-[#94A3B8] mt-1">
            Cloudflare R2 storage usage, per-gallery footprint, and recent ingest history.
          </p>
        </div>
        <Link to="/studio/billing" className="btn-primary py-2.5 px-4 text-xs self-start">
          Upgrade Storage
          <ArrowUpRight className="w-4 h-4" />
        </Link>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Total Quota</span>
            <HardDrive className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold font-mono">{formatBytes(totalBytes)}</p>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Storage Used</span>
            <UploadCloud className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold font-mono">{formatBytes(usedBytes)}</p>
          <p className="text-xs text-[#94A3B8] mt-1">{usedPct}% utilized</p>
          {reservedBytes > 0 && (
            <p className="text-[11px] font-mono text-[#60A5FA] mt-0.5">
              +{formatBytes(reservedBytes)} reserved
            </p>
          )}
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Available Space</span>
            <HardDrive className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-extrabold font-mono">{formatBytes(availableBytes)}</p>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Total Photos</span>
            <Images className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-2xl font-extrabold font-mono">
            {loading ? '—' : (summary?.photoCount ?? 0).toLocaleString()}
          </p>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="glass-panel p-6 flex flex-col items-center justify-between text-center">
          <div className="w-full text-left">
            <h2 className="text-base font-bold">Quota Capacity</h2>
            <p className="text-xs text-[#94A3B8]">R2 bucket allocation</p>
          </div>
          <div className="my-5">
            <StorageDonutChart usedBytes={usedBytes} limitBytes={totalBytes} size={160} />
          </div>
          {reservedBytes > 0 && (
            <p className="text-[11px] font-mono text-[#60A5FA] mb-2">
              In-flight reserved: {formatBytes(reservedBytes)}
            </p>
          )}
          {usedPct > 80 && (
            <Link to="/studio/billing" className="btn-primary w-full justify-center text-xs">
              Expand Storage Capacity
            </Link>
          )}
        </div>

        <div className="glass-panel p-6 lg:col-span-2">
          <h2 className="text-base font-bold mb-1">Storage Consumption Trend (GB)</h2>
          <p className="text-xs text-[#94A3B8] mb-4">Cumulative studio footprint over time</p>
          <AreaTrendChart
            points={trendPoints}
            color="#3B82F6"
            valueFormatter={(v) => `${v} GB`}
          />
        </div>
      </div>

      {/* Breakdown by Gallery & Recent Uploads */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel p-6">
          <h2 className="text-base font-bold mb-4 flex items-center gap-2">
            <FolderHeart className="w-4 h-4 text-[#F59E0B]" /> Storage by Gallery
          </h2>
          {!summary?.byGallery || summary.byGallery.length === 0 ? (
            <p className="text-xs text-[#94A3B8] py-6 text-center">No gallery storage breakdown yet.</p>
          ) : (
            <div className="space-y-3">
              {summary.byGallery.map((row) => {
                const pct = Math.min(100, Math.round((row.usedBytes / Math.max(1, totalBytes)) * 100));
                return (
                  <div key={row.galleryId} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold truncate">{row.galleryTitle}</span>
                      <span className="font-mono text-[#94A3B8]">
                        {formatBytes(row.usedBytes)} ({row.photoCount} photos)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                      <div className="h-full bg-[#F59E0B]" style={{ width: `${Math.max(2, pct)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="glass-panel p-6">
          <h2 className="text-base font-bold mb-4">Recent Uploads</h2>
          {!summary?.recentUploads || summary.recentUploads.length === 0 ? (
            <p className="text-xs text-[#94A3B8] py-6 text-center">No recent uploads recorded.</p>
          ) : (
            <div className="space-y-2.5">
              {summary.recentUploads.map((p) => (
                <div
                  key={p.id || p._id}
                  className="p-3 rounded-xl bg-[#080B14]/75 border border-white/10 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold truncate">{p.filename}</p>
                    <p className="text-[11px] text-[#94A3B8]">{formatDate(p.createdAt)}</p>
                  </div>
                  <span className="font-mono text-[#60A5FA] shrink-0">{formatBytes(p.sizeBytes)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
