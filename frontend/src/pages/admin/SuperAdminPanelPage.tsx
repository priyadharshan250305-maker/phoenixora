import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Building2,
  CreditCard,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  RefreshCw,
  Settings,
  Shield,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/context/ToastContext';
import { cn } from '@/lib/constants';
import {
  AdminLog,
  AdminOverview,
  AdminPaymentRow,
  AdminPaymentSummary,
  AdminSessionRow,
  AdminStorageReport,
  AdminStudioRow,
  AdminUserRow,
  PlanDefinition,
  Subscription,
  SystemConfig,
} from '@/types';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { AdminOverviewSection } from '@/components/admin/AdminOverviewSection';
import { AdminUsersSection } from '@/components/admin/AdminUsersSection';
import { AdminStudiosSection } from '@/components/admin/AdminStudiosSection';
import { AdminSessionsSection } from '@/components/admin/AdminSessionsSection';
import { AdminSubscriptionsSection } from '@/components/admin/AdminSubscriptionsSection';
import { AdminPaymentsSection } from '@/components/admin/AdminPaymentsSection';
import { AdminBillingInvoicesSection } from '@/components/admin/AdminBillingInvoicesSection';
import { AdminStorageSection } from '@/components/admin/AdminStorageSection';
import { AdminAnalyticsSection } from '@/components/admin/AdminAnalyticsSection';
import { AdminSettingsSection } from '@/components/admin/AdminSettingsSection';

type AdminTab =
  | 'overview'
  | 'users'
  | 'studios'
  | 'sessions'
  | 'subscriptions'
  | 'payments'
  | 'billing'
  | 'storage'
  | 'analytics'
  | 'settings';

const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'studios', label: 'Studios', icon: Building2 },
  { id: 'sessions', label: 'Active Sessions', icon: Activity },
  { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
  { id: 'payments', label: 'Payments & Revenue', icon: Wallet },
  { id: 'billing', label: 'SaaS Billing & Invoices', icon: Receipt },
  { id: 'storage', label: 'Storage Monitor', icon: HardDrive },
  { id: 'analytics', label: 'Analytics & Reports', icon: BarChart3 },
  { id: 'settings', label: 'Settings & Audit Logs', icon: Settings },
];

export const SuperAdminPanelPage: React.FC = () => {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [tab, setTab] = useState<AdminTab>('overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [studios, setStudios] = useState<AdminStudioRow[]>([]);
  const [sessions, setSessions] = useState<AdminSessionRow[]>([]);
  const [subscriptions, setSubscriptions] = useState<
    Array<
      Subscription & {
        userEmail?: string;
        studioName?: string;
        ownerName?: string;
        paymentStatus?: string;
        renewalDate?: string | null;
      }
    >
  >([]);
  const [payments, setPayments] = useState<AdminPaymentRow[]>([]);
  const [paymentSummary, setPaymentSummary] = useState<AdminPaymentSummary | null>(null);
  const [storageReport, setStorageReport] = useState<AdminStorageReport | null>(null);
  const [plans, setPlans] = useState<PlanDefinition[]>([]);
  const [logs, setLogs] = useState<AdminLog[]>([]);
  const [config, setConfig] = useState<SystemConfig & { trialPeriodDays?: number; gracePeriodDays?: number }>({
    maintenanceMode: false,
    allowNewRegistrations: true,
    defaultFreeStorageGb: 2,
    maxUploadFileSizeMb: 500,
    razorpayTestMode: true,
    r2Enabled: false,
    announcementBanner: '',
    trialPeriodDays: 14,
    gracePeriodDays: 7,
  });

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, u, st, sess, subs, payRep, stor, pl, lg, cfg] = await Promise.all([
        api.admin.overview().catch(() => null),
        api.admin.users().catch(() => []),
        api.admin.studios().catch(() => []),
        api.admin.sessions().catch(() => []),
        api.admin.subscriptions().catch(() => []),
        api.admin.paymentsReport().catch(() => ({ summary: null as unknown as AdminPaymentSummary, payments: [] })),
        api.admin.storageReport().catch(() => null),
        api.admin.plans().catch(() => []),
        api.admin.logs().catch(() => []),
        api.admin.getConfig().catch(() => null),
      ]);
      if (ov) setOverview(ov);
      setUsers(Array.isArray(u) ? u : []);
      setStudios(Array.isArray(st) ? st : []);
      setSessions(Array.isArray(sess) ? sess : []);
      setSubscriptions(Array.isArray(subs) ? subs : []);
      setPayments(payRep.payments || []);
      if (payRep.summary) setPaymentSummary(payRep.summary);
      if (stor) setStorageReport(stor);
      setPlans(Array.isArray(pl) ? pl : []);
      setLogs(Array.isArray(lg) ? lg : []);
      if (cfg) setConfig(cfg);
    } catch (err) {
      toast('Failed to refresh platform telemetry', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAdmin();
  }, [loadAdmin]);

  const handleLogout = async () => {
    await logout();
    navigate('/admin/login', { replace: true });
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === tab);

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
        <Link to="/admin" onClick={() => setSidebarOpen(false)}>
          <PhoenixLogo size="sm" />
        </Link>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
          aria-label="Close sidebar"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="px-4 py-4">
        <div className="rounded-xl bg-[#080B14]/85 border border-[#3B82F6]/30 p-3">
          <div className="flex items-center gap-2 text-[11px] font-bold text-[#60A5FA] uppercase tracking-wider">
            <Shield className="w-3.5 h-3.5" />
            Platform Owner Control
          </div>
          <p className="mt-1 text-xs font-semibold text-[#F8FAFC] truncate">{user?.name || 'Super Admin'}</p>
          <p className="text-[11px] text-[#94A3B8] truncate">{user?.email}</p>
        </div>
      </div>

      <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setTab(item.id);
                setSidebarOpen(false);
              }}
              className={cn(
                'w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all text-left',
                active
                  ? 'bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/35'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5 border border-transparent'
              )}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10 space-y-1">
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#94A3B8] hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#080B14] text-[#F8FAFC] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col bg-[#111827]/75 border-r border-white/10 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <aside className="relative w-72 max-w-[85vw] bg-[#111827] border-r border-white/10 h-full z-10">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-4 sm:px-8 border-b border-white/10 bg-[#080B14]/90 backdrop-blur-md sticky top-0 z-30 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-[#F8FAFC]">
                {activeNav?.label || 'Super Admin Control Panel'}
              </h1>
              <p className="text-[11px] text-[#94A3B8] hidden sm:block">
                PHOENIXORA Platform Governance, Telemetry, Billing & Audit Control
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadAdmin()}
              disabled={loading}
              className="btn-secondary text-xs py-2"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', loading && 'animate-spin')} />
              <span className="hidden sm:inline">{loading ? 'Syncing…' : 'Refresh'}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {tab === 'overview' && (
            <AdminOverviewSection
              overview={overview}
              onNavigateTab={(t) => setTab(t as AdminTab)}
            />
          )}
          {tab === 'users' && <AdminUsersSection users={users} onRefresh={loadAdmin} />}
          {tab === 'studios' && <AdminStudiosSection studios={studios} />}
          {tab === 'sessions' && <AdminSessionsSection sessions={sessions} onRefresh={loadAdmin} />}
          {tab === 'subscriptions' && (
            <AdminSubscriptionsSection
              subscriptions={subscriptions}
              failedPaymentsCount={overview?.failedPaymentsCount ?? 0}
              onRefresh={loadAdmin}
            />
          )}
          {tab === 'payments' && <AdminPaymentsSection payments={payments} summary={paymentSummary} />}
          {tab === 'billing' && (
            <AdminBillingInvoicesSection studios={studios} onRefreshParent={loadAdmin} />
          )}
          {tab === 'storage' && <AdminStorageSection report={storageReport} />}
          {tab === 'analytics' && <AdminAnalyticsSection />}
          {tab === 'settings' && (
            <AdminSettingsSection plans={plans} config={config} logs={logs} onRefresh={loadAdmin} />
          )}
        </main>
      </div>
    </div>
  );
};
