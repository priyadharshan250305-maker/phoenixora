import React, { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Bell,
  BookOpen,
  CalendarDays,
  CalendarRange,
  CreditCard,
  FolderHeart,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Send,
  Users,
  X,
} from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { cn, formatRelativeTime } from '@/lib/constants';
import { useToast } from '@/context/ToastContext';
import { CrmNotification } from '@/types';

const STUDIO_NAV = [
  { to: '/studio/dashboard', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/studio/galleries', label: 'Client Galleries', icon: FolderHeart },
  { to: '/studio/events', label: 'Events', icon: CalendarRange },
  { to: '/studio/bookings', label: 'Client Booking', icon: CalendarDays },
  { to: '/studio/invoices', label: 'Invoices', icon: Receipt },
  { to: '/studio/crm', label: 'Studio CRM', icon: Users },
  { to: '/studio/storage', label: 'Storage', icon: HardDrive },
  { to: '/studio/transfers', label: 'File Transfer', icon: Send },
  { to: '/studio/flipbooks', label: 'Flipbooks', icon: BookOpen },
  { to: '/studio/billing', label: 'Billing & Plans', icon: CreditCard },
];

export const StudioLayout: React.FC = () => {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<CrmNotification[]>([]);

  useEffect(() => {
    api.crm
      .listNotifications()
      .then((list) => setNotifications(Array.isArray(list) ? list : []))
      .catch(() => setNotifications([]));
  }, []);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markRead = async (id: string) => {
    try {
      await api.crm.markNotificationRead(id);
      setNotifications((prev) => prev.map((n) => (n.id === id || n._id === id ? { ...n, read: true } : n)));
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    let logoutError: unknown;
    try {
      await logout();
    } catch (error) {
      logoutError = error;
    } finally {
      navigate('/login', { replace: true });
    }
    if (logoutError) {
      toast('Sign-out warning', {
        description:
          logoutError instanceof Error
            ? logoutError.message
            : 'Your local session was cleared, but a remote sign-out request failed.',
        variant: 'error',
      });
    }
  };

  const SidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-5 flex items-center justify-between border-b border-white/10">
        <Link to="/" onClick={() => setSidebarOpen(false)}>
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
        <div className="rounded-xl bg-[#080B14]/75 border border-white/10 p-3">
          <p className="text-xs font-bold text-[#F8FAFC] truncate">
            {user?.studioName || user?.name || 'Studio Workspace'}
          </p>
          <p className="text-[11px] text-[#94A3B8] truncate">{user?.email}</p>
          <div className="mt-2 flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/30 uppercase">
              {user?.role?.replace('_', ' ')}
            </span>
            {user?.planId && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30 uppercase">
                {user.planId}
              </span>
            )}
          </div>
        </div>
      </div>

      <nav className="flex-1 px-3 space-y-1 overflow-y-auto">
        {STUDIO_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all',
                  isActive
                    ? 'bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/30'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5 border border-transparent'
                )
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-white/10">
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
      <aside className="hidden lg:block w-64 shrink-0 border-r border-white/10 bg-[#111827]/55 backdrop-blur-xl sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/70" onClick={() => setSidebarOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#111827] border-r border-white/10 h-full">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 border-b border-white/10 bg-[#080B14]/80 backdrop-blur-xl px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-xs font-mono text-[#94A3B8] hidden sm:inline">
              PHOENIXORA Studio OS
            </span>
          </div>

          <div className="flex items-center gap-3 relative">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              className="relative p-2 rounded-xl bg-white/5 border border-white/10 text-[#94A3B8] hover:text-[#F8FAFC] transition-colors"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[#F59E0B] text-[#080B14] text-[10px] font-extrabold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 glass-panel bg-[#111827]/95 border-white/15 p-3 z-50">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
                  <span className="text-xs font-bold">Notifications</span>
                  <button
                    type="button"
                    onClick={() => setNotifOpen(false)}
                    className="text-xs text-[#94A3B8] hover:text-[#F8FAFC]"
                  >
                    Close
                  </button>
                </div>
                {notifications.length === 0 ? (
                  <p className="text-xs text-[#94A3B8] py-4 text-center">No recent notifications.</p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {notifications.slice(0, 8).map((n) => {
                      const nid = n.id || n._id || '';
                      return (
                        <button
                          key={nid}
                          type="button"
                          onClick={() => markRead(nid)}
                          className={cn(
                            'w-full text-left p-2.5 rounded-lg border transition-colors',
                            n.read
                              ? 'bg-white/[0.02] border-white/5 text-[#94A3B8]'
                              : 'bg-[#F59E0B]/10 border-[#F59E0B]/25 text-[#F8FAFC]'
                          )}
                        >
                          <p className="text-xs font-semibold">{n.title}</p>
                          <p className="text-[11px] text-[#94A3B8] mt-0.5">{n.message}</p>
                          <p className="text-[10px] font-mono text-[#94A3B8]/70 mt-1">
                            {formatRelativeTime(n.createdAt)}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
