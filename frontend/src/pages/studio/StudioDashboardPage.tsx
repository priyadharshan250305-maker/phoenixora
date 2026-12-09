import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  CreditCard,
  FolderHeart,
  HardDrive,
  Images,
  Plus,
  UserPlus,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { api } from '@/lib/api';
import { DashboardOverview } from '@/types';
import { formatBytes, formatDate, formatRelativeTime, PLAN_MAP } from '@/lib/constants';
import { useTrialCountdown } from '@/lib/trialTimer';
import { AreaTrendChart, DualBarChart, StorageDonutChart } from '@/components/ui/Charts';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TrialStatusBanner } from '@/components/ui/TrialStatusBanner';

export const StudioDashboardPage: React.FC = () => {
  const [data, setData] = useState<DashboardOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api.dashboard
      .overview()
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load dashboard overview');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const stats = data?.stats ?? {
    totalGalleries: 0,
    totalClients: 0,
    totalPhotos: 0,
    storageUsedBytes: 0,
    storageLimitBytes: PLAN_MAP.starter.storageLimitBytes,
    monthlyUploadsCount: 0,
  };

  const plan = PLAN_MAP[data?.subscription?.planId ?? 'starter'] || PLAN_MAP.starter;
  const subStatus = data?.subscription?.status;
  const isTrialing = subStatus === 'trialing';
  const isTrialExpired = subStatus === 'expired';
  const { daysRemaining: trialDaysRemaining } = useTrialCountdown(
    data?.subscription?.currentPeriodEnd,
    isTrialing
  );
  const storageLimit = stats.storageLimitBytes || plan.storageLimitBytes;
  const remainingBytes = Math.max(0, storageLimit - (stats.storageUsedBytes || 0));

  const activityBars = (data?.galleryActivity || []).map((g) => ({
    label: g.label,
    primary: g.views,
    secondary: g.selections,
  }));

  const usagePoints = (data?.monthlyUsage || []).map((m) => ({
    label: m.month,
    value: m.uploads,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Studio Overview</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Monitor galleries, R2 storage headroom, client activity, and monthly usage.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {isTrialing && data?.subscription && (
            <TrialStatusBanner
              currentPeriodEnd={data.subscription.currentPeriodEnd}
              actionTo="/studio/billing"
              actionLabel="Upgrade"
            />
          )}
          <Link to="/studio/galleries" className="btn-primary py-2 px-4 text-xs">
            <Plus className="w-4 h-4" />
            New Gallery
          </Link>
        </div>
      </div>

      {error && (
        <div className="glass-panel p-4 border-[#F59E0B]/40 bg-[#F59E0B]/10 flex items-center gap-3 text-xs text-amber-200">
          <AlertTriangle className="w-4 h-4 text-[#F59E0B] shrink-0" />
          <span>Backend connection notice: {error}. Showing baseline workspace layout.</span>
        </div>
      )}

      {isTrialExpired && (
        <div className="glass-panel p-4 border-rose-500/40 bg-rose-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-sm font-bold text-rose-200">
              Your 10-Day Starter Trial Has Expired
            </p>
            <p className="text-xs text-rose-200/80 mt-0.5">
              {data?.subscription?.currentPeriodEnd
                ? `Trial ended on ${formatDate(data.subscription.currentPeriodEnd)}. `
                : ''}
              Upgrade to Starter, Professional, or Business to continue uploading and creating galleries.
            </p>
          </div>
          <Link to="/studio/billing" className="btn-primary py-1.5 px-4 text-xs shrink-0">
            Choose a Plan
          </Link>
        </div>
      )}

      {data?.subscription?.status === 'grace_period' && (
        <div className="glass-panel p-4 border-rose-500/40 bg-rose-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs sm:text-sm text-rose-200">
            Your subscription is currently in a <strong>grace period</strong>. Renew before{' '}
            {formatDate(data.subscription.gracePeriodEnd)} to avoid upload restrictions.
          </p>
          <Link to="/studio/billing" className="btn-primary py-1.5 px-4 text-xs shrink-0">
            Renew Plan
          </Link>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Total Galleries</span>
            <FolderHeart className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-3xl font-extrabold font-mono">
            {loading ? '—' : stats.totalGalleries}
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">Plan cap: {plan.galleryLabel}</p>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Studio Clients</span>
            <Users className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <p className="mt-2 text-3xl font-extrabold font-mono">
            {loading ? '—' : stats.totalClients}
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">Active CRM directory</p>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Photos Stored</span>
            <Images className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <p className="mt-2 text-3xl font-extrabold font-mono">
            {loading ? '—' : stats.totalPhotos.toLocaleString()}
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">JPG, PNG &amp; RAW assets</p>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Storage Used / Remaining</span>
            <HardDrive className="w-4 h-4 text-[#3B82F6]" />
          </div>
          <p className="mt-2 text-xl font-extrabold font-mono">
            {formatBytes(stats.storageUsedBytes)}{' '}
            <span className="text-xs font-normal text-[#94A3B8]">
              / {formatBytes(remainingBytes)} free
            </span>
          </p>
          <div className="mt-3 h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#F59E0B] to-[#3B82F6]"
              style={{
                width: `${Math.min(100, Math.round((stats.storageUsedBytes / Math.max(1, storageLimit)) * 100))}%`,
              }}
            />
          </div>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Current Plan</span>
            <CreditCard className="w-4 h-4 text-[#F59E0B]" />
          </div>
          <div className="mt-2 flex items-center gap-2.5">
            <span className="text-2xl font-extrabold">{plan.name}</span>
            <StatusBadge status={data?.subscription?.status || 'active'} />
          </div>
          {isTrialing && (
            <p className="mt-1 text-xs font-medium text-[#FDE68A]">
              10-Day Free Trial – {trialDaysRemaining} {trialDaysRemaining === 1 ? 'Day' : 'Days'} Remaining
            </p>
          )}
          <Link to="/studio/billing" className="mt-2 inline-flex items-center gap-1 text-xs text-[#F59E0B] hover:underline">
            Manage subscription <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="glass-panel p-5">
          <div className="flex items-center justify-between text-[#94A3B8]">
            <span className="text-xs font-medium">Monthly Uploads</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-3xl font-extrabold font-mono">
            {loading ? '—' : stats.monthlyUploadsCount ?? 0}
          </p>
          <p className="mt-1 text-xs text-[#94A3B8]">Frames ingested this billing cycle</p>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="glass-panel p-6 lg:col-span-2">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-base font-bold">Gallery Activity</h2>
              <p className="text-xs text-[#94A3B8]">Client portal views vs. photo selections</p>
            </div>
          </div>
          <DualBarChart data={activityBars} primaryLabel="Views" secondaryLabel="Selections" />
        </div>

        <div className="glass-panel p-6 flex flex-col items-center justify-between text-center">
          <div className="w-full text-left">
            <h2 className="text-base font-bold">Storage Utilization</h2>
            <p className="text-xs text-[#94A3B8]">Cloudflare R2 quota ({plan.storageLabel})</p>
          </div>
          <div className="my-4">
            <StorageDonutChart usedBytes={stats.storageUsedBytes} limitBytes={storageLimit} />
          </div>
          <Link to="/studio/storage" className="btn-secondary w-full justify-center text-xs py-2">
            Inspect Storage Breakdown
          </Link>
        </div>
      </div>

      {/* Monthly Usage & Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="glass-panel p-6 lg:col-span-2">
          <h2 className="text-base font-bold mb-1">Monthly Upload Volume</h2>
          <p className="text-xs text-[#94A3B8] mb-4">Upload trend across recent months</p>
          <AreaTrendChart points={usagePoints} color="#F59E0B" />
        </div>

        <div className="glass-panel p-6 space-y-3">
          <h2 className="text-base font-bold">Quick Actions</h2>
          <Link
            to="/studio/galleries"
            className="flex items-center justify-between p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <span className="flex items-center gap-2.5 text-sm font-medium">
              <FolderHeart className="w-4 h-4 text-[#F59E0B]" /> Open Client Galleries
            </span>
            <ArrowUpRight className="w-4 h-4 text-[#94A3B8]" />
          </Link>
          <Link
            to="/studio/storage"
            className="flex items-center justify-between p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <span className="flex items-center gap-2.5 text-sm font-medium">
              <HardDrive className="w-4 h-4 text-[#3B82F6]" /> Inspect Storage Quota
            </span>
            <ArrowUpRight className="w-4 h-4 text-[#94A3B8]" />
          </Link>
          <Link
            to="/studio/crm"
            className="flex items-center justify-between p-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 transition-colors"
          >
            <span className="flex items-center gap-2.5 text-sm font-medium">
              <UserPlus className="w-4 h-4 text-emerald-400" /> Add Client or Booking
            </span>
            <ArrowUpRight className="w-4 h-4 text-[#94A3B8]" />
          </Link>
        </div>
      </div>

      {/* Recent Activities & Recent Galleries */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-base font-bold">Recent Galleries</h2>
            <Link to="/studio/galleries" className="text-xs text-[#F59E0B] hover:underline">
              View all
            </Link>
          </div>
          {(!data?.recentGalleries || data.recentGalleries.length === 0) ? (
            <p className="text-xs text-[#94A3B8] py-6 text-center">
              No galleries created yet. Create your first client gallery to start proofing.
            </p>
          ) : (
            <div className="space-y-3">
              {data.recentGalleries.map((g) => (
                <div
                  key={g.id || g._id}
                  className="p-3.5 rounded-xl bg-[#080B14]/70 border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate">{g.title}</p>
                    <p className="text-xs text-[#94A3B8]">
                      {g.photoCount ?? 0} photos • {g.selectionCount ?? 0} favorites
                    </p>
                  </div>
                  <Link
                    to={`/g/${g.shareToken}`}
                    target="_blank"
                    className="btn-secondary py-1.5 px-3 text-xs shrink-0"
                  >
                    Open Portal
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-panel p-6">
          <h2 className="text-base font-bold mb-4">Recent Activity</h2>
          {(!data?.recentActivities || data.recentActivities.length === 0) ? (
            <p className="text-xs text-[#94A3B8] py-6 text-center">No recent studio activity recorded.</p>
          ) : (
            <div className="space-y-3">
              {data.recentActivities.map((act) => (
                <div
                  key={act.id}
                  className="p-3 rounded-xl bg-[#080B14]/70 border border-white/10 flex items-start justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-medium text-[#F8FAFC]">{act.message}</p>
                    <p className="text-[11px] font-mono text-[#94A3B8] mt-1">{act.type}</p>
                  </div>
                  <span className="text-[11px] text-[#94A3B8] shrink-0">
                    {formatRelativeTime(act.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
