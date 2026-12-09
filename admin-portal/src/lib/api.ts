import {
  AdminAnalyticsReport,
  AdminLog,
  AdminLoginChallenge,
  AdminOverview,
  AdminPaymentRow,
  AdminPaymentSummary,
  AdminRecentTransactionRow,
  AdminSessionRow,
  AdminStorageByStudioRow,
  AdminStorageReport,
  AdminStudioRow,
  AdminUserRow,
  BillingCycle,
  PlanDefinition,
  PlanId,
  PlatformInvoice,
  SaasBillingSettings,
  Subscription,
  SystemConfig,
  User,
  UserRole,
} from '@/types';
import { requireSupabase } from '@/lib/supabase';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || '/api';

export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(message: string, status: number, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function getAdminAccessToken(refresh = false): Promise<string | null> {
  const client = requireSupabase();
  const { data, error } = refresh
    ? await client.auth.refreshSession()
    : await client.auth.getSession();
  if (error) throw error;
  return data.session?.access_token || null;
}

function unwrap<T>(raw: unknown): T {
  if (raw && typeof raw === 'object' && 'data' in raw && (raw as Record<string, unknown>).data !== undefined) {
    return (raw as { data: T }).data;
  }
  return raw as T;
}

function extractErrorMessage(errJson: unknown, status: number, fallback?: string): string {
  if (errJson && typeof errJson === 'object') {
    const obj = errJson as { message?: unknown; error?: unknown };
    if (obj.error && typeof obj.error === 'object' && 'message' in obj.error) {
      const nestedMsg = (obj.error as { message?: unknown }).message;
      if (typeof nestedMsg === 'string' && nestedMsg.trim()) return nestedMsg;
    }
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error;
  }
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return fallback || `API server unavailable (${status}). Make sure the PHOENIXORA backend is running on port 5000.`;
  }
  return fallback || `Request failed (${status})`;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuthRefresh?: boolean } = {}
): Promise<T> {
  const { skipAuthRefresh, headers, ...rest } = options;
  const isAdminRequest = path.startsWith('/admin');
  let accessToken = isAdminRequest ? await getAdminAccessToken() : null;
  const mergedHeaders: Record<string, string> = {
    ...(rest.body && !(rest.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    ...(headers as Record<string, string> | undefined),
  };
  if (isAdminRequest) {
    if (!accessToken) throw new ApiError('Sign in to Supabase to continue.', 401);
    mergedHeaders.Authorization = `Bearer ${accessToken}`;
  }

  const doFetch = () =>
    fetch(`${API_BASE}${path}`, {
      ...rest,
      credentials: isAdminRequest ? 'omit' : 'include',
      headers: mergedHeaders,
    });

  let response = await doFetch();

  if (response.status === 401 && isAdminRequest && !skipAuthRefresh) {
    accessToken = await getAdminAccessToken(true);
    if (accessToken) {
      mergedHeaders.Authorization = `Bearer ${accessToken}`;
      response = await doFetch();
    }
  }

  if (!response.ok) {
    const errJson = await response.json().catch(() => null);
    throw new ApiError(extractErrorMessage(errJson, response.status), response.status, errJson);
  }

  if (response.status === 204) return undefined as T;
  return unwrap<T>(await response.json());
}

async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const doFetch = async () => {
    const token = await getAdminAccessToken();
    if (!token) throw new ApiError('Sign in to Supabase to continue.', 401);
    return fetch(`${API_BASE}${path}`, {
      method: 'GET',
      credentials: 'omit',
      headers: { Authorization: `Bearer ${token}` },
    });
  };

  let res = await doFetch();
  if (res.status === 401) {
    const token = await getAdminAccessToken(true);
    if (token) {
      res = await fetch(`${API_BASE}${path}`, {
        method: 'GET',
        credentials: 'omit',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new ApiError(extractErrorMessage(err, res.status, 'Failed to download file'), res.status, err);
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition');
  let filename = fallbackFilename;
  if (disposition) {
    const match = disposition.match(/filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/);
    if (match?.[1]) filename = match[1].replace(/['"]/g, '');
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function normalizeUser(raw: Record<string, unknown>): User {
  const studio = (raw.studio as Record<string, unknown> | null | undefined) || undefined;
  return {
    ...(raw as unknown as User),
    id: String(raw.id || raw._id || ''),
    isVerified: Boolean(raw.isVerified ?? raw.emailVerified),
    studioName: (raw.studioName as string | undefined) || (studio?.name as string | undefined),
    planId: (raw.planId as PlanId | undefined) || (studio?.planId as PlanId | undefined),
  };
}

function normalizePlan(raw: Record<string, unknown>): PlanDefinition {
  const storageLimitBytes = Number(raw.storageLimitBytes ?? raw.storageQuotaBytes ?? 0);
  const galleryLimit = Number(raw.galleryLimit ?? raw.maxGalleries ?? 0);
  const gb = Math.round(storageLimitBytes / (1024 * 1024 * 1024));
  return {
    ...(raw as unknown as PlanDefinition),
    storageLimitBytes,
    storageLabel: (raw.storageLabel as string | undefined) || `${gb} GB`,
    galleryLimit,
    galleryLabel:
      (raw.galleryLabel as string | undefined) ||
      (galleryLimit < 0 ? 'Unlimited Galleries' : `${galleryLimit} Galleries`),
  };
}

function normalizeSubStatus(s: unknown): Subscription['status'] {
  if (s === 'canceled') return 'cancelled';
  return (s as Subscription['status']) || 'active';
}

export const api = {
  admin: {
    login: async (payload: { email: string; password: string }): Promise<AdminLoginChallenge> => {
      const res = await apiRequest<{
        mfaRequired?: boolean;
        mfaEnrollmentRequired?: boolean;
        challengeToken?: string;
        otpauthUrl?: string;
        manualSecret?: string;
        user?: Record<string, unknown>;
      }>('/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      return {
        mfaRequired: Boolean(res.mfaRequired),
        mfaEnrollmentRequired: Boolean(res.mfaEnrollmentRequired),
        challengeToken: res.challengeToken || '',
        otpauthUrl: res.otpauthUrl,
        manualSecret: res.manualSecret,
        user: res.user ? normalizeUser(res.user) : undefined,
      };
    },
    verifyMfa: async (payload: { challengeToken: string; code: string }): Promise<{ user: User }> => {
      const res = await apiRequest<{ user: Record<string, unknown> }>('/admin/auth/mfa/verify', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      return { user: normalizeUser(res.user) };
    },
    enrollMfa: async (payload: {
      challengeToken: string;
      code: string;
    }): Promise<{ user: User; recoveryCodes: string[] }> => {
      const res = await apiRequest<{ user: Record<string, unknown>; recoveryCodes?: string[] }>(
        '/admin/auth/mfa/enroll',
        {
          method: 'POST',
          body: JSON.stringify(payload),
          skipAuthRefresh: true,
        }
      );
      return {
        user: normalizeUser(res.user),
        recoveryCodes: res.recoveryCodes || [],
      };
    },
    me: async (): Promise<{ user: User }> => {
      const res = await apiRequest<{ user: Record<string, unknown> }>('/admin/auth/me', {
        skipAuthRefresh: true,
      });
      return { user: normalizeUser(res.user) };
    },
    refresh: async (): Promise<{ user: User }> => {
      const res = await apiRequest<{ user: Record<string, unknown> }>('/admin/auth/refresh', {
        method: 'POST',
        skipAuthRefresh: true,
      });
      return { user: normalizeUser(res.user) };
    },
    logout: () =>
      apiRequest<{ message?: string }>('/admin/auth/logout', {
        method: 'POST',
        skipAuthRefresh: true,
      }),
    bootstrapStatus: () =>
      apiRequest<{ bootstrapAvailable: boolean; recoveryEnabled: boolean }>('/admin/auth/bootstrap-status', {
        skipAuthRefresh: true,
      }),
    bootstrap: async (payload: {
      bootstrapToken: string;
      name: string;
      email: string;
      password: string;
    }): Promise<AdminLoginChallenge> => {
      const res = await apiRequest<{
        mfaRequired?: boolean;
        mfaEnrollmentRequired?: boolean;
        challengeToken?: string;
        otpauthUrl?: string;
        manualSecret?: string;
        user?: Record<string, unknown>;
      }>('/admin/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      return {
        mfaRequired: Boolean(res.mfaRequired),
        mfaEnrollmentRequired: Boolean(res.mfaEnrollmentRequired),
        challengeToken: res.challengeToken || '',
        otpauthUrl: res.otpauthUrl,
        manualSecret: res.manualSecret,
        user: res.user ? normalizeUser(res.user) : undefined,
      };
    },
    recover: (payload: {
      recoveryToken: string;
      email: string;
      code: string;
      newPassword: string;
    }) =>
      apiRequest<{ message?: string }>('/admin/auth/recover', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      }),
    overview: async (): Promise<AdminOverview> => {
      const res = await apiRequest<Record<string, unknown>>('/admin/overview');
      const ov = (res.overview as Record<string, unknown>) || res;
      const distObj = (ov.planDistribution as Record<string, number>) || {};
      const planDistribution = Array.isArray(ov.planDistribution)
        ? (ov.planDistribution as AdminOverview['planDistribution'])
        : (['free', 'starter', 'professional', 'business'] as PlanId[]).map((planId) => ({
            planId,
            count: Number(distObj[planId] || 0),
          }));
      const mrrInr = Number(ov.mrrInr || 0);
      const totalStudios = Number(ov.totalStudios ?? ov.activeStudios ?? 0);
      const totalStorageBytes = Number(ov.totalStorageBytes ?? ov.totalStorageUsedBytes ?? 0);
      const rawStorageByStudio =
        ((ov.storageByStudio ?? res.storageByStudio) as Array<Record<string, unknown>> | undefined) || [];
      const storageByStudio: AdminStorageByStudioRow[] = rawStorageByStudio.map((row) => {
        const used = Number(row.usedBytes ?? row.usedStorage ?? 0);
        const quota = Number(row.quotaBytes ?? row.totalQuota ?? 0);
        return {
          studioId: String(row.studioId || row._id || ''),
          studioName: (row.studioName as string | undefined) || (row.name as string | undefined) || 'Studio',
          name: (row.name as string | undefined) || (row.studioName as string | undefined),
          planId: (row.planId as PlanId) || 'free',
          usedBytes: used,
          quotaBytes: quota,
          reservedBytes: Number(row.reservedBytes ?? row.reservedStorage ?? 0),
          percentUsed:
            row.percentUsed !== undefined
              ? Number(row.percentUsed)
              : quota > 0
                ? Math.min(100, Number(((used / quota) * 100).toFixed(1)))
                : 0,
          photoCount: row.photoCount !== undefined ? Number(row.photoCount) : undefined,
        };
      });
      const rawRecentTx =
        ((ov.recentTransactions ?? res.recentTransactions) as Array<Record<string, unknown>> | undefined) || [];
      const recentTransactions: AdminRecentTransactionRow[] = rawRecentTx.map((t) => ({
        id: String(t.id || t._id || ''),
        studioId: t.studioId ? String(t.studioId) : undefined,
        studioName: t.studioName as string | undefined,
        userEmail: t.userEmail as string | undefined,
        planId: t.planId as PlanId | undefined,
        billingCycle: t.billingCycle as BillingCycle | undefined,
        amountInr: Number(t.amountInr ?? t.amount ?? 0),
        status: String(t.status || 'pending'),
        paymentMethod: t.paymentMethod as string | undefined,
        razorpayPaymentId: (t.razorpayPaymentId as string | undefined) || (t.paymentId as string | undefined),
        razorpayOrderId: t.razorpayOrderId as string | undefined,
        razorpaySubscriptionId: t.razorpaySubscriptionId as string | undefined,
        invoiceNumber: t.invoiceNumber as string | undefined,
        createdAt: String(t.createdAt || ''),
      }));
      return {
        totalUsers: Number(ov.totalUsers || 0),
        activeUsers: Number(ov.activeUsers ?? ov.totalUsers ?? 0),
        totalStudios,
        activeStudios: Number(ov.activeStudios ?? totalStudios),
        inactiveStudios: Number(ov.inactiveStudios || 0),
        suspendedUsers: Number(ov.suspendedUsers || 0),
        activeSessions: Number(ov.activeSessions || 0),
        totalSubscriptions: Number(ov.totalSubscriptions ?? totalStudios),
        freeSubscriptions: Number(ov.freeSubscriptions || 0),
        paidSubscriptions: Number(ov.paidSubscriptions || 0),
        activeStarterPlans: Number(ov.activeStarterPlans || 0),
        activeProfessionalPlans: Number(ov.activeProfessionalPlans || 0),
        activeBusinessPlans: Number(ov.activeBusinessPlans || 0),
        expiredSubscriptions: Number(ov.expiredSubscriptions || 0),
        canceledSubscriptions: Number(ov.canceledSubscriptions || 0),
        totalGalleries: Number(ov.totalGalleries || 0),
        totalPhotos: Number(ov.totalPhotos || 0),
        totalStorageBytes,
        totalStorageAllocatedBytes: Number(ov.totalStorageAllocatedBytes || 0),
        mrrInr,
        arrInr: Number(ov.arrInr ?? mrrInr * 12),
        yearlyRevenueInr: Number(ov.yearlyRevenueInr ?? ov.totalRevenueInr ?? 0),
        totalRevenueInr: Number(ov.totalRevenueInr || 0),
        activeSubscriptions: Number(ov.activeSubscriptions ?? ov.paidSubscriptions ?? totalStudios),
        failedPaymentsCount: Number(ov.failedPaymentsCount || 0),
        failedPaymentsAmountInr: Number(ov.failedPaymentsAmountInr || 0),
        monthlyCloudCostEstimateUsd: Number(ov.monthlyCloudCostEstimateUsd || 0),
        monthlyCloudCostEstimateInr: Number(ov.monthlyCloudCostEstimateInr || 0),
        revenueSeries:
          (ov.revenueSeries as AdminOverview['revenueSeries']) ||
          ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].map((month, idx) => ({
            month,
            mrrInr: Math.round(mrrInr * ((idx + 1) / 6)),
            newSubscribers: Math.max(0, Math.round(totalStudios * ((idx + 1) / 6))),
          })),
        planDistribution,
        storageAlerts:
          (ov.storageAlerts as AdminOverview['storageAlerts']) ??
          (res.storageAlerts as AdminOverview['storageAlerts']) ??
          [],
        storageByStudio,
        recentTransactions,
      };
    },
    users: async (params?: { search?: string; planId?: string; status?: string }): Promise<AdminUserRow[]> => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.planId && params.planId !== 'all') qs.set('planId', params.planId);
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      const q = qs.toString();
      const res = await apiRequest<{ users?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/admin/users${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.users || [];
      return list.map((raw) => ({
        ...normalizeUser(raw),
        studioName: raw.studioName ? String(raw.studioName) : normalizeUser(raw).studioName,
        accountStatus: (raw.accountStatus as 'active' | 'suspended') || (raw.isSuspended ? 'suspended' : 'active'),
        subscriptionStatus: raw.subscriptionStatus ? String(raw.subscriptionStatus) : null,
        lastLoginAt: raw.lastLoginAt ? String(raw.lastLoginAt) : null,
        lastActivityAt: raw.lastActivityAt ? String(raw.lastActivityAt) : null,
      }));
    },
    userDetail: (id: string) =>
      apiRequest<{
        user: AdminUserRow;
        studio: Record<string, unknown> | null;
        subscriptionHistory: Array<Record<string, unknown>>;
        recentActivity: Array<Record<string, unknown>>;
      }>(`/admin/users/${id}`),
    suspendUser: (id: string, suspended: boolean, reason?: string) =>
      apiRequest<User>(`/admin/users/${id}/suspend`, {
        method: 'PATCH',
        body: JSON.stringify({ isSuspended: suspended, suspended, reason }),
      }),
    changeUserRole: (id: string, role: UserRole) =>
      apiRequest<User>(`/admin/users/${id}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }),
    studios: async (params?: { search?: string; planId?: string }): Promise<AdminStudioRow[]> => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.planId && params.planId !== 'all') qs.set('planId', params.planId);
      const q = qs.toString();
      const res = await apiRequest<{ studios?: AdminStudioRow[] }>(`/admin/studios${q ? `?${q}` : ''}`);
      return res.studios || [];
    },
    studioDetail: (id: string) =>
      apiRequest<{
        studio: Record<string, unknown>;
        payments: Array<Record<string, unknown>>;
        saasInvoices: PlatformInvoice[];
      }>(`/admin/studios/${id}`),
    sessions: async (): Promise<AdminSessionRow[]> => {
      const res = await apiRequest<{ sessions?: AdminSessionRow[] }>('/admin/sessions');
      return res.sessions || [];
    },
    revokeSession: (userId: string, sessionId: string) =>
      apiRequest<{ message?: string }>(`/admin/sessions/${userId}/${sessionId}`, { method: 'DELETE' }),
    subscriptions: async () => {
      const res = await apiRequest<{ subscriptions?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/admin/subscriptions'
      );
      const list = Array.isArray(res) ? res : res.subscriptions || [];
      return list.map((s) => {
        const ownerObj = s.ownerId && typeof s.ownerId === 'object' ? (s.ownerId as Record<string, unknown>) : null;
        return {
          ...(s as unknown as Subscription),
          id: String(s.id || s._id || ''),
          status: normalizeSubStatus(s.status ?? s.subscriptionStatus),
          studioName: (s.studioName as string | undefined) || (s.name as string | undefined),
          userEmail: (s.userEmail as string | undefined) || (ownerObj?.email as string | undefined),
          ownerName: (s.ownerName as string | undefined) || (ownerObj?.name as string | undefined),
          paymentStatus: s.paymentStatus ? String(s.paymentStatus) : undefined,
          renewalDate: (s.renewalDate as string | null | undefined) ?? null,
        };
      });
    },
    subscriptionHistory: (id: string) =>
      apiRequest<{ payments: Array<Record<string, unknown>>; renewalHistory: Array<Record<string, unknown>> }>(
        `/admin/subscriptions/${id}/history`
      ),
    updateSubscription: (
      id: string,
      payload: Partial<Subscription> & { authorizedOverride?: boolean; reason?: string }
    ) =>
      apiRequest<Subscription>(`/admin/subscriptions/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          planId: payload.planId,
          billingCycle: payload.billingCycle,
          subscriptionStatus: payload.status === 'cancelled' ? 'canceled' : payload.status,
          authorizedOverride: payload.authorizedOverride,
          reason: payload.reason,
        }),
      }),
    extendSubscription: (id: string, days: number, reason?: string) =>
      apiRequest<Subscription>(`/admin/subscriptions/${id}/extend`, {
        method: 'POST',
        body: JSON.stringify({ days, reason }),
      }),
    cancelSubscription: (id: string) =>
      apiRequest<Subscription>(`/admin/subscriptions/${id}/cancel`, {
        method: 'POST',
      }),
    plans: async () => {
      const res = await apiRequest<{ plans?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/admin/plans'
      );
      const list = Array.isArray(res) ? res : res.plans || [];
      return list.map(normalizePlan);
    },
    updatePlan: (id: string, payload: Partial<PlanDefinition>) =>
      apiRequest<PlanDefinition>(`/admin/plans/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...payload,
          storageQuotaBytes: payload.storageLimitBytes,
          maxGalleries: payload.galleryLimit,
        }),
      }),
    payments: async (): Promise<AdminPaymentRow[]> => {
      const res = await apiRequest<{ payments?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/admin/payments'
      );
      const list = Array.isArray(res) ? res : res.payments || [];
      return list.map((p) => {
        const uObj = p.userId && typeof p.userId === 'object' ? (p.userId as Record<string, unknown>) : null;
        return {
          ...(p as unknown as AdminPaymentRow),
          id: String(p.id || p._id || ''),
          amountInr: Number(p.amountInr ?? p.amount ?? 0),
          userEmail: (p.userEmail as string | undefined) || (uObj?.email as string | undefined),
        };
      });
    },
    paymentsReport: async (status?: string): Promise<{ summary: AdminPaymentSummary; payments: AdminPaymentRow[] }> => {
      const q = status && status !== 'all' ? `?status=${encodeURIComponent(status)}` : '';
      const res = await apiRequest<{ summary: AdminPaymentSummary; payments: Array<Record<string, unknown>> }>(
        `/admin/payments${q}`
      );
      return {
        summary: res.summary,
        payments: (res.payments || []).map((p) => ({
          ...(p as unknown as AdminPaymentRow),
          id: String(p.id || p._id || ''),
          amountInr: Number(p.amountInr ?? p.amount ?? 0),
        })),
      };
    },
    billingNextNumber: () =>
      apiRequest<{ nextInvoiceNumber: string; settings: SaasBillingSettings }>('/admin/billing/next-number'),
    updateBillingSettings: (payload: Partial<SaasBillingSettings>) =>
      apiRequest<{ settings: SaasBillingSettings }>('/admin/billing/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    billingInvoices: (params?: { status?: string; search?: string }) => {
      const qs = new URLSearchParams();
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      if (params?.search) qs.set('search', params.search);
      const q = qs.toString();
      return apiRequest<{
        invoices: PlatformInvoice[];
        summary: {
          totalCount: number;
          totalBilledInr: number;
          totalCollectedInr: number;
          unpaidCount: number;
          overdueCount: number;
        };
      }>(`/admin/billing/invoices${q ? `?${q}` : ''}`);
    },
    createBillingInvoice: (payload: Record<string, unknown>) =>
      apiRequest<{ invoice: PlatformInvoice }>('/admin/billing/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    recordBillingPayment: (
      id: string,
      payload: { amount: number; paymentMethod: string; paymentReference?: string; notes?: string }
    ) =>
      apiRequest<{ invoice: PlatformInvoice }>(`/admin/billing/invoices/${id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    downloadBillingInvoicePdf: (id: string, invoiceNumber: string) =>
      downloadAuthenticatedFile(`/admin/billing/invoices/${id}/pdf`, `${invoiceNumber}.pdf`),
    exportBillingCsv: () => downloadAuthenticatedFile('/admin/billing/export', 'phoenixora-saas-billing.csv'),
    storageReport: () => apiRequest<AdminStorageReport>('/admin/storage'),
    analyticsReport: async (params: { range: string; from?: string; to?: string }) => {
      const qs = new URLSearchParams({ range: params.range });
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      const res = await apiRequest<{ analytics: AdminAnalyticsReport }>(`/admin/analytics?${qs.toString()}`);
      return res.analytics;
    },
    exportAnalyticsCsv: (params: { range: string; from?: string; to?: string }) => {
      const qs = new URLSearchParams({ range: params.range });
      if (params.from) qs.set('from', params.from);
      if (params.to) qs.set('to', params.to);
      return downloadAuthenticatedFile(`/admin/analytics/export?${qs.toString()}`, `phoenixora-analytics-${params.range}.csv`);
    },
    logs: async (params?: { search?: string; action?: string; resourceType?: string }): Promise<AdminLog[]> => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.action) qs.set('action', params.action);
      if (params?.resourceType) qs.set('resourceType', params.resourceType);
      const q = qs.toString();
      const res = await apiRequest<{ logs?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/admin/logs${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.logs || [];
      return list.map((l) => ({
        id: String(l.id || l._id || ''),
        actorEmail: l.actorEmail as string | undefined,
        action: String(l.action || ''),
        targetType: (l.targetType as string | undefined) || (l.resourceType as string | undefined),
        targetId: (l.targetId as string | undefined) || (l.resourceId as string | undefined),
        details: typeof l.details === 'string' ? l.details : l.details ? JSON.stringify(l.details) : undefined,
        ip: (l.ip as string | undefined) || (l.ipAddress as string | undefined),
        createdAt: String(l.createdAt || new Date().toISOString()),
      }));
    },
    getConfig: async (): Promise<SystemConfig & { trialPeriodDays?: number; gracePeriodDays?: number }> => {
      const res = await apiRequest<{ configs?: Array<{ key: string; value: Record<string, unknown> }>; config?: SystemConfig }>(
        '/admin/config'
      );
      if (res.config) return res.config;
      const platform = res.configs?.find((c) => c.key === 'platform_settings')?.value || {};
      return {
        maintenanceMode: Boolean(platform.maintenanceMode ?? false),
        allowNewRegistrations: Boolean(platform.allowNewRegistrations ?? platform.allowPublicRegistration ?? true),
        defaultFreeStorageGb: Number(platform.defaultFreeStorageGb ?? 2),
        maxUploadFileSizeMb: Number(platform.maxUploadFileSizeMb ?? 500),
        razorpayTestMode: Boolean(platform.razorpayTestMode ?? true),
        r2Enabled: Boolean(platform.r2Enabled ?? false),
        announcementBanner: String(platform.announcementBanner ?? ''),
        trialPeriodDays: Number(platform.trialPeriodDays ?? 14),
        gracePeriodDays: Number(platform.gracePeriodDays ?? 7),
      };
    },
    updateConfig: (payload: Partial<SystemConfig> & { trialPeriodDays?: number; gracePeriodDays?: number }) =>
      apiRequest<SystemConfig>('/admin/config', {
        method: 'PATCH',
        body: JSON.stringify({
          key: 'platform_settings',
          value: { ...payload, allowPublicRegistration: payload.allowNewRegistrations },
        }),
      }),
    updateProfile: (payload: { name?: string; currentPassword?: string; newPassword?: string }) =>
      apiRequest<{ user: User }>('/admin/profile', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
  },
};
