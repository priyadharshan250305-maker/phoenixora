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
  CloudFolder,
  CrmBooking,
  CrmClient,
  CrmInvoice,
  CrmNotification,
  DashboardOverview,
  FileTransferRecord,
  FlipbookRecord,
  Gallery,
  PublicFlipbookPageItem,
  PublicFlipbookPayload,
  PublicTransferMeta,
  GalleryAnalytics,
  GallerySelectionStatus,
  GallerySelectionSummary,
  GallerySubmission,
  InvoiceCustomerDetails,
  InvoiceStudioDetails,
  PaymentRecord,
  PhotoItem,
  PlanDefinition,
  PlanId,
  PlatformInvoice,
  PublicGalleryPayload,
  SaasBillingSettings,
  StorageSummary,
  StudioEvent,
  StudioEventStatus,
  StudioInvoice,
  StudioInvoicePaymentStatus,
  Subscription,
  SystemConfig,
  User,
  UserRole,
} from '@/types';
import { requireSupabase, supabase } from '@/lib/supabase';
import { clearStudioCache } from '@/lib/studioCache';

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '/api').trim().replace(/\/+$/, '');
const TOKEN_KEY = 'phoenixora_access_token';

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

export function getAccessToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAccessToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
      clearStudioCache();
    }
  } catch {
    // ignore storage errors
  }
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const raw = await res.json();
      const payload = raw?.data ?? raw;
      const newToken: string | null = payload?.accessToken ?? payload?.token ?? null;
      if (newToken) {
        setAccessToken(newToken);
      } else {
        setAccessToken(null);
      }
      return newToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function getAdminAccessToken(refresh = false): Promise<string | null> {
  const client = requireSupabase();
  const { data, error } = refresh
    ? await client.auth.refreshSession()
    : await client.auth.getSession();
  if (error) throw error;
  return data.session?.access_token || null;
}

async function getSupabaseAccessToken(refresh = false): Promise<string | null> {
  if (!supabase) return null;
  const { data, error } = refresh
    ? await supabase.auth.refreshSession()
    : await supabase.auth.getSession();
  if (error) return null;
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
  options: RequestInit & { skipAuthRefresh?: boolean; authTokenOverride?: string | null } = {}
): Promise<T> {
  const { skipAuthRefresh, authTokenOverride, headers, ...rest } = options;
  const isAdminPath = path.startsWith('/admin');
  let token = isAdminPath
    ? await getAdminAccessToken()
    : authTokenOverride !== undefined
      ? authTokenOverride
      : (await getSupabaseAccessToken()) || getAccessToken();

  const mergedHeaders: Record<string, string> = {
    ...(rest.body && !(rest.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    ...(headers as Record<string, string> | undefined),
  };

  if (token) {
    mergedHeaders.Authorization = `Bearer ${token}`;
  } else if (isAdminPath) {
    throw new ApiError('Sign in to Supabase to continue.', 401);
  }

  const doFetch = () =>
    fetch(`${API_BASE}${path}`, {
      ...rest,
      credentials: isAdminPath ? 'omit' : 'include',
      headers: mergedHeaders,
    });

  let response = await doFetch();

  if (response.status === 401 && !skipAuthRefresh) {
    if (isAdminPath) {
      token = await getAdminAccessToken(true);
      if (token) {
        mergedHeaders.Authorization = `Bearer ${token}`;
        response = await doFetch();
      }
    } else if (token && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
      const newToken = (await getSupabaseAccessToken(true)) || (await refreshAccessToken());
      if (newToken) {
        mergedHeaders.Authorization = `Bearer ${newToken}`;
        const retryRes = await doFetch();
        if (!retryRes.ok) {
          const errJson = await retryRes.json().catch(() => null);
          throw new ApiError(extractErrorMessage(errJson, retryRes.status), retryRes.status, errJson);
        }
        if (retryRes.status === 204) return undefined as T;
        return unwrap<T>(await retryRes.json());
      }
    }
  }

  if (!response.ok) {
    const errJson = await response.json().catch(() => null);
    throw new ApiError(
      extractErrorMessage(errJson, response.status),
      response.status,
      errJson
    );
  }

  if (response.status === 204) return undefined as T;
  const json = await response.json();
  return unwrap<T>(json);
}

async function fetchAuthenticatedBlob(
  path: string,
  fallbackFilename: string
): Promise<{ blob: Blob; filename: string }> {
  const isAdminPath = path.startsWith('/admin');
  let token = isAdminPath
    ? await getAdminAccessToken()
    : (await getSupabaseAccessToken()) || getAccessToken();
  if (isAdminPath && !token) throw new ApiError('Sign in to Supabase to continue.', 401);
  const doFetch = (authToken: string | null) =>
    fetch(`${API_BASE}${path}`, {
      method: 'GET',
      credentials: isAdminPath ? 'omit' : 'include',
      headers: authToken ? { Authorization: `Bearer ${authToken}` } : {},
    });

  let res = await doFetch(token);
  if (res.status === 401) {
    if (isAdminPath) {
      token = await getAdminAccessToken(true);
      if (token) res = await doFetch(token);
    } else if (token) {
      token = (await getSupabaseAccessToken(true)) || (await refreshAccessToken());
      if (token) {
        res = await doFetch(token);
      }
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

  return { blob, filename };
}

async function downloadAuthenticatedFile(path: string, fallbackFilename: string): Promise<void> {
  const { blob, filename } = await fetchAuthenticatedBlob(path, fallbackFilename);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function downloadBlobPost(path: string, body: unknown, fallbackFilename: string): Promise<void> {
  let token = (await getSupabaseAccessToken()) || getAccessToken();
  if (!token) {
    throw new ApiError('Authentication required. Please sign in again.', 401);
  }
  const doFetch = (authToken: string | null) =>
    fetch(`${API_BASE}${path}`, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      },
      body: JSON.stringify(body),
    });

  let res = await doFetch(token);
  if (res.status === 401) {
    token = (await getSupabaseAccessToken(true)) || (await refreshAccessToken());
    if (token) {
      res = await doFetch(token);
    }
  }

  if (!res.ok) {
    const err = await res.json().catch(() => null);
    if (res.status === 401) {
      throw new ApiError('Your session has expired. Please sign in again.', 401, err);
    }
    throw new ApiError(extractErrorMessage(err, res.status, 'Failed to export ZIP archive'), res.status, err);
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

export function uploadWithProgress(
  url: string,
  fileOrBlob: Blob,
  mimeType: string,
  onProgress: (loaded: number, total: number) => void,
  includeAuthHeader = false,
  signal?: AbortSignal
): Promise<{ etag?: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ApiError('Upload cancelled', 499));
      return;
    }

    const xhr = new XMLHttpRequest();
    const resolvedUrl = url.startsWith('http') ? url : url.startsWith('/api') ? url : `${API_BASE}${url}`;
    xhr.open('PUT', resolvedUrl, true);
    xhr.setRequestHeader('Content-Type', mimeType || 'application/octet-stream');
    if (includeAuthHeader) {
      const token = getAccessToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.withCredentials = true;
    }

    const onAbort = () => {
      xhr.abort();
      reject(new ApiError('Upload cancelled', 499));
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        onProgress(ev.loaded, ev.total);
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('ETag') || undefined;
        resolve({ etag });
      } else {
        reject(new ApiError(`Upload failed with status ${xhr.status}`, xhr.status));
      }
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new ApiError('Network error during file upload', 0));
    };
    xhr.send(fileOrBlob);
  });
}

export interface PresignResponse {
  photoId: string;
  id?: string;
  uploadUrl?: string;
  localUploadUrl?: string;
  isLocal?: boolean;
  multipart?: boolean;
  uploadId?: string;
  partUrls?: Array<{ partNumber: number; url: string }>;
  partSizeBytes?: number;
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

function normalizePhoto(raw: Record<string, unknown>): PhotoItem {
  const fileType = raw.fileType as string | undefined;
  return {
    ...(raw as unknown as PhotoItem),
    id: String(raw.id || raw._id || ''),
    galleryIds: Array.isArray(raw.galleryIds) ? raw.galleryIds.map(String) : undefined,
    isRaw: Boolean(raw.isRaw ?? fileType === 'raw'),
  };
}

function normalizeGallery(raw: Record<string, unknown>): Gallery {
  const clientObj = raw.clientId && typeof raw.clientId === 'object' ? (raw.clientId as Record<string, unknown>) : null;
  const coverObj = raw.coverPhotoId && typeof raw.coverPhotoId === 'object' ? (raw.coverPhotoId as Record<string, unknown>) : null;
  return {
    ...(raw as unknown as Gallery),
    id: String(raw.id || raw._id || ''),
    clientId: clientObj ? String(clientObj._id || clientObj.id || '') : (raw.clientId as string | undefined),
    clientName: (raw.clientName as string | undefined) || (clientObj?.name as string | undefined),
    clientEmail: (raw.clientEmail as string | undefined) || (clientObj?.email as string | undefined),
    clientPhone: (raw.clientPhone as string | undefined) || (clientObj?.phone as string | undefined),
    eventType: raw.eventType as string | undefined,
    eventDate: raw.eventDate as string | null | undefined,
    coverPhotoId: coverObj ? String(coverObj._id || coverObj.id || '') : (raw.coverPhotoId as string | null | undefined),
    coverUrl: (raw.coverUrl as string | undefined) || (coverObj?.thumbnailUrl as string | undefined) || (coverObj?.url as string | undefined),
    selectionLimit: raw.selectionLimit !== undefined && raw.selectionLimit !== null ? Number(raw.selectionLimit) : null,
    selectionStatus: (raw.selectionStatus as GallerySelectionStatus | undefined) || 'open',
    submissionReference: raw.submissionReference as string | undefined,
    selectionSubmittedAt: raw.selectionSubmittedAt as string | null | undefined,
    lastAccessedAt: raw.lastAccessedAt as string | null | undefined,
    totalSizeBytes: raw.totalSizeBytes !== undefined ? Number(raw.totalSizeBytes) : undefined,
    allowDownload: raw.allowDownload !== undefined ? Boolean(raw.allowDownload) : Boolean(raw.allowDownloads ?? true),
    selectionCount: (raw.selectionCount as number | undefined) ?? (raw.favoritesCount as number | undefined),
    studioName: raw.studioName as string | undefined,
    studioLogoUrl: raw.studioLogoUrl as string | undefined,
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

function normalizePaymentRecord(p: Record<string, unknown>): PaymentRecord {
  return {
    ...(p as unknown as PaymentRecord),
    id: String(p.id || p._id || ''),
    amountInr: Number(p.amountInr ?? p.amount ?? 0),
    razorpayPaymentId: (p.razorpayPaymentId as string | undefined) || (p.paymentId as string | undefined),
    paymentId: (p.paymentId as string | undefined) || (p.razorpayPaymentId as string | undefined),
    razorpayOrderId: p.razorpayOrderId as string | undefined,
    razorpaySubscriptionId: p.razorpaySubscriptionId as string | undefined,
    paymentMethod: p.paymentMethod as string | undefined,
    invoiceNumber: p.invoiceNumber as string | undefined,
  };
}

function normalizeStorageSummary(s: Record<string, unknown>): StorageSummary {
  const totalBytes = Number(s.totalBytes ?? s.quotaBytes ?? s.totalQuota ?? 0);
  const usedBytes = Number(s.usedBytes ?? s.usedStorage ?? 0);
  const reservedBytes = Number(s.reservedBytes ?? s.reservedStorage ?? 0);
  const availableBytes = Number(
    s.availableBytes ?? s.remainingBytes ?? s.remainingStorage ?? Math.max(0, totalBytes - usedBytes - reservedBytes)
  );
  return {
    totalBytes,
    usedBytes,
    reservedBytes,
    reservedStorage: reservedBytes,
    availableBytes,
    totalQuota: totalBytes,
    usedStorage: usedBytes,
    remainingStorage: availableBytes,
    percentUsed:
      s.percentUsed !== undefined
        ? Number(s.percentUsed)
        : totalBytes > 0
          ? Math.min(100, Number(((usedBytes / totalBytes) * 100).toFixed(2)))
          : 0,
    provider: s.provider as StorageSummary['provider'],
    photoCount: Number(s.photoCount ?? s.totalPhotos ?? 0),
    byGallery: (s.byGallery as StorageSummary['byGallery']) || [],
    recentUploads: ((s.recentUploads as Array<Record<string, unknown>>) || []).map(normalizePhoto),
    consumptionTrend: (s.consumptionTrend as StorageSummary['consumptionTrend']) || [],
  };
}

function normalizeCheckoutInit(res: Record<string, unknown>) {
  const c = (res.checkout as Record<string, unknown> | undefined) || res;
  const mode = (c.mode as string | undefined) || (res.mode as string | undefined);
  return {
    requiresPayment: res.requiresPayment !== undefined ? Boolean(res.requiresPayment) : true,
    mode,
    orderId: c.orderId as string | undefined,
    subscriptionId: c.subscriptionId as string | undefined,
    amountInr: c.amountInr !== undefined ? Number(c.amountInr) : undefined,
    currency: (c.currency as string | undefined) || 'INR',
    keyId: c.keyId as string | undefined,
    planId: c.planId as PlanId | undefined,
    billingCycle: c.billingCycle as BillingCycle | undefined,
    testMode: mode === 'test_simulation' || Boolean(c.testMode),
  };
}

function normalizeDateInput(val?: string | null): string | null | undefined {
  if (val === undefined || val === null || val === '') return val === null ? null : undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return `${val}T23:59:59.000Z`;
  return val;
}

export const api = {
  health: () => apiRequest<{ status: string; timestamp?: string }>('/health'),

  auth: {
    register: async (payload: { name: string; email: string; password: string; studioName?: string; role?: UserRole }) => {
      const res = await apiRequest<{ user: Record<string, unknown>; accessToken?: string; message?: string }>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return { ...res, user: normalizeUser(res.user) };
    },
    login: async (payload: { email: string; password: string }) => {
      const res = await apiRequest<{ user: Record<string, unknown>; accessToken: string }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuthRefresh: true,
      });
      return { ...res, user: normalizeUser(res.user) };
    },
    logout: () =>
      apiRequest<void>('/auth/logout', { method: 'POST', skipAuthRefresh: true }),
    me: async () => {
      const res = await apiRequest<{ user?: Record<string, unknown> } & Record<string, unknown>>('/auth/me');
      const rawUser: Record<string, unknown> = res.user ? res.user : res;
      return { user: normalizeUser(rawUser) };
    },
    forgotPassword: (email: string) =>
      apiRequest<{ message: string; resetToken?: string }>('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      }),
    resetPassword: (payload: { token: string; password: string }) =>
      apiRequest<{ message: string }>('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    verifyEmail: (token: string) =>
      apiRequest<{ message: string }>('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ token }),
      }),
  },

  dashboard: {
    overview: async (): Promise<DashboardOverview> => {
      const raw = await apiRequest<Record<string, unknown>>('/dashboard/overview');
      const statsRaw = (raw.stats as Record<string, unknown>) || {};
      const subRaw = (raw.subscription as Record<string, unknown>) || {};
      const monthlyRaw = (raw.monthlyUsage as Array<Record<string, unknown>>) || [];
      const activityRaw = (raw.galleryActivity as Array<Record<string, unknown>>) || [];
      const recentActRaw = (raw.recentActivities as Array<Record<string, unknown>>) || [];
      const recentGalRaw = (raw.recentGalleries as Array<Record<string, unknown>>) || [];

      const storageUsedBytes = Number(statsRaw.storageUsedBytes || 0);
      const storageLimitBytes = Number(statsRaw.storageLimitBytes ?? statsRaw.storageQuotaBytes ?? 2147483648);
      const lastMonthUploads = monthlyRaw.length > 0 ? Number(monthlyRaw[monthlyRaw.length - 1].uploads || 0) : 0;

      return {
        stats: {
          totalGalleries: Number(statsRaw.totalGalleries || 0),
          totalClients: Number(statsRaw.totalClients || 0),
          totalPhotos: Number(statsRaw.totalPhotos || 0),
          storageUsedBytes,
          storageLimitBytes,
          storageRemainingBytes: Math.max(0, storageLimitBytes - storageUsedBytes),
          monthlyUploadsCount: Number(statsRaw.monthlyUploadsCount ?? lastMonthUploads),
        },
        subscription: {
          planId: (subRaw.planId as PlanId) || 'starter',
          planName: subRaw.planName as string | undefined,
          billingCycle: (subRaw.billingCycle as BillingCycle) || 'monthly',
          status: normalizeSubStatus(subRaw.status),
          currentPeriodStart: subRaw.currentPeriodStart as string | undefined,
          currentPeriodEnd: subRaw.currentPeriodEnd as string | undefined,
        },
        monthlyUsage: monthlyRaw.map((m) => ({
          month: String(m.month || ''),
          uploads: Number(m.uploads || 0),
          storageMb: Number(m.storageMb ?? Math.round(Number(m.storageGb || 0) * 1024)),
        })),
        galleryActivity: activityRaw.map((g) => ({
          label: String(g.label ?? g.title ?? 'Gallery'),
          views: Number(g.views || 0),
          selections: Number(g.selections ?? g.photos ?? 0),
        })),
        recentActivities: recentActRaw.map((a) => ({
          id: String(a.id || a._id || Math.random()),
          type: String(a.type || a.action || 'activity'),
          message: String(a.message || `${String(a.action || 'Event')} (${String(a.resourceType || 'studio')})`),
          createdAt: String(a.createdAt || new Date().toISOString()),
        })),
        recentGalleries: recentGalRaw.map(normalizeGallery),
      };
    },
  },

  cloud: {
    listFolders: async (params?: { parentId?: string; galleryId?: string }) => {
      const qs = new URLSearchParams();
      if (params?.parentId) qs.set('parentId', params.parentId);
      if (params?.galleryId) qs.set('galleryId', params.galleryId);
      const q = qs.toString();
      const res = await apiRequest<{ folders?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/cloud/folders${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.folders || [];
      return list.map((f) => ({ ...(f as unknown as CloudFolder), id: String(f.id || f._id || '') }));
    },
    createFolder: async (payload: { name: string; parentId?: string | null; galleryId?: string | null }) => {
      const res = await apiRequest<{ folder?: CloudFolder } | CloudFolder>('/cloud/folders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const f = 'folder' in res && res.folder ? res.folder : (res as CloudFolder);
      return { ...f, id: String(f.id || f._id || '') };
    },
    renameFolder: async (id: string, name: string) => {
      const res = await apiRequest<{ folder?: CloudFolder } | CloudFolder>(`/cloud/folders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      });
      return 'folder' in res && res.folder ? res.folder : (res as CloudFolder);
    },
    deleteFolder: (id: string) =>
      apiRequest<void>(`/cloud/folders/${id}`, { method: 'DELETE' }),
  },

  photos: {
    list: async (params?: { folderId?: string; galleryId?: string; search?: string; type?: string; sort?: string }) => {
      const qs = new URLSearchParams();
      if (params?.folderId) qs.set('folderId', params.folderId);
      if (params?.galleryId) qs.set('galleryId', params.galleryId);
      if (params?.search) qs.set('search', params.search);
      if (params?.type && params.type !== 'all') {
        if (params.type === 'raw') qs.set('type', 'raw');
        else if (params.type === 'jpg' || params.type === 'png') qs.set('type', 'image');
      }
      if (params?.sort) qs.set('sort', params.sort);
      const q = qs.toString();
      const res = await apiRequest<{ photos?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/photos${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.photos || [];
      return list.map(normalizePhoto);
    },
    presign: async (payload: {
      filename: string;
      mimeType: string;
      sizeBytes: number;
      galleryId?: string | null;
      folderId?: string | null;
      multipart?: boolean;
      partCount?: number;
    }): Promise<PresignResponse> => {
      const res = await apiRequest<Record<string, unknown>>('/photos/presign', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const rawParts = (res.parts as Array<{ partNumber: number; uploadUrl: string }> | undefined) || undefined;
      const partUrls =
        (res.partUrls as Array<{ partNumber: number; url: string }> | undefined) ||
        rawParts?.map((p) => ({ partNumber: p.partNumber, url: p.uploadUrl }));
      return {
        photoId: String(res.photoId || res.id || ''),
        id: String(res.photoId || res.id || ''),
        uploadUrl: res.uploadUrl as string | undefined,
        localUploadUrl: res.localUploadUrl as string | undefined,
        isLocal: Boolean(res.isLocal ?? res.provider === 'local'),
        multipart: Boolean(res.multipart),
        uploadId: res.uploadId as string | undefined,
        partUrls,
        partSizeBytes: (res.partSizeBytes as number | undefined) || 5 * 1024 * 1024,
      };
    },
    complete: async (
      id: string,
      payload: { width?: number; height?: number; uploadId?: string; parts?: Array<{ partNumber: number; etag: string }> }
    ) => {
      const res = await apiRequest<{ photo?: Record<string, unknown> } | Record<string, unknown>>(`/photos/${id}/complete`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const p = 'photo' in res && res.photo ? (res.photo as Record<string, unknown>) : res;
      return normalizePhoto(p);
    },
    getUrl: (id: string) => apiRequest<{ url: string }>(`/photos/${id}/url`),
    rename: async (id: string, payload: { filename?: string; folderId?: string | null }) => {
      const res = await apiRequest<{ photo?: Record<string, unknown> } | Record<string, unknown>>(`/photos/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const p = 'photo' in res && res.photo ? (res.photo as Record<string, unknown>) : res;
      return normalizePhoto(p);
    },
    delete: (id: string) => apiRequest<void>(`/photos/${id}`, { method: 'DELETE' }),
    bulkDelete: (ids: string[]) =>
      apiRequest<{ deletedCount: number }>('/photos/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids }),
      }),
    downloadZip: (photoIds: string[], galleryId?: string) =>
      downloadBlobPost('/photos/zip', { photoIds, galleryId }, 'phoenixora-photos.zip'),
  },

  galleries: {
    list: async () => {
      const res = await apiRequest<{ galleries?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/galleries');
      const list = Array.isArray(res) ? res : res.galleries || [];
      return list.map(normalizeGallery);
    },
    get: async (id: string) => {
      const res = await apiRequest<{ gallery?: Record<string, unknown> } | Record<string, unknown>>(`/galleries/${id}`);
      const g = 'gallery' in res && res.gallery ? (res.gallery as Record<string, unknown>) : res;
      return normalizeGallery(g);
    },
    getDetail: async (id: string): Promise<GallerySelectionSummary> => {
      const res = await apiRequest<Record<string, unknown>>(`/galleries/${id}`);
      const rawGallery = (res.gallery as Record<string, unknown>) || res;
      const gallery = normalizeGallery(rawGallery);
      const rawPhotos = (res.photos as Array<Record<string, unknown>>) || [];
      const photos = rawPhotos.map(normalizePhoto);
      const favoritesRaw = (res.favorites as Array<Record<string, unknown>>) || [];
      const commentsRaw = (res.comments as Array<Record<string, unknown>>) || [];
      const submissionsRaw = (res.submissions as Array<Record<string, unknown>>) || [];
      const analyticsRaw = (res.analytics as Record<string, unknown> | undefined) || (rawGallery.analytics as Record<string, unknown> | undefined);

      return {
        gallery,
        analytics: analyticsRaw
          ? {
              totalViews: Number(analyticsRaw.totalViews ?? gallery.viewCount ?? 0),
              totalPhotos: Number(analyticsRaw.totalPhotos ?? photos.length),
              totalFavorites: Number(analyticsRaw.totalFavorites ?? favoritesRaw.length),
              selectionCompletionPercent:
                analyticsRaw.selectionCompletionPercent !== undefined && analyticsRaw.selectionCompletionPercent !== null
                  ? Number(analyticsRaw.selectionCompletionPercent)
                  : null,
              lastAccessedAt: (analyticsRaw.lastAccessedAt as string | null | undefined) ?? gallery.lastAccessedAt,
              submissionStatus: (analyticsRaw.submissionStatus as GallerySelectionStatus | undefined) ?? gallery.selectionStatus,
            }
          : {
              totalViews: gallery.viewCount ?? 0,
              totalPhotos: photos.length,
              totalFavorites: favoritesRaw.length,
              selectionCompletionPercent: gallery.selectionLimit
                ? Math.min(100, Math.round((favoritesRaw.length / gallery.selectionLimit) * 100))
                : null,
              lastAccessedAt: gallery.lastAccessedAt,
              submissionStatus: gallery.selectionStatus,
            },
        photos,
        favorites: favoritesRaw.map((f) => {
          const pObj = f.photoId && typeof f.photoId === 'object' ? (f.photoId as Record<string, unknown>) : null;
          return {
            id: String(f._id || f.id || ''),
            _id: f._id ? String(f._id) : undefined,
            photoId: pObj ? String(pObj._id || pObj.id || '') : String(f.photoId || ''),
            photo: pObj ? normalizePhoto(pObj) : undefined,
            clientSessionId: f.clientSessionId as string | undefined,
            clientName: f.clientName as string | undefined,
            clientEmail: f.clientEmail as string | undefined,
            note: f.note as string | undefined,
            createdAt: f.createdAt as string | undefined,
          };
        }),
        comments: commentsRaw.map((c) => ({
          id: String(c._id || c.id || ''),
          photoId: String(c.photoId || ''),
          authorName: String(c.authorName || 'Client'),
          authorEmail: c.authorEmail as string | undefined,
          text: String(c.text || ''),
          createdAt: String(c.createdAt || new Date().toISOString()),
        })),
        submissions: submissionsRaw.map((s) => ({
          id: String(s._id || s.id || ''),
          _id: s._id ? String(s._id) : undefined,
          clientSessionId: s.clientSessionId as string | undefined,
          clientName: String(s.clientName || 'Client'),
          clientEmail: String(s.clientEmail || ''),
          message: s.message as string | undefined,
          selectedPhotoIds: Array.isArray(s.selectedPhotoIds) ? s.selectedPhotoIds.map(String) : [],
          photoIds: Array.isArray(s.selectedPhotoIds)
            ? s.selectedPhotoIds.map(String)
            : Array.isArray(s.photoIds)
            ? s.photoIds.map(String)
            : [],
          submissionStatus: (s.submissionStatus as 'submitted' | 'reopened' | undefined) || 'submitted',
          submissionReference: s.submissionReference as string | undefined,
          submittedAt: String(s.submittedAt || s.createdAt || new Date().toISOString()),
          reopenedAt: s.reopenedAt as string | undefined,
        })),
      };
    },
    create: async (payload: Partial<Gallery> & { password?: string }) => {
      const body = {
        ...payload,
        allowDownloads: payload.allowDownload,
        expiresAt: normalizeDateInput(payload.expiresAt),
        eventDate: normalizeDateInput(payload.eventDate),
      };
      const res = await apiRequest<{ gallery?: Record<string, unknown> } | Record<string, unknown>>('/galleries', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      const g = 'gallery' in res && res.gallery ? (res.gallery as Record<string, unknown>) : res;
      return normalizeGallery(g);
    },
    update: async (id: string, payload: Partial<Gallery> & { password?: string | null }) => {
      const body = {
        ...payload,
        allowDownloads: payload.allowDownload,
        expiresAt: normalizeDateInput(payload.expiresAt),
        eventDate: normalizeDateInput(payload.eventDate),
      };
      const res = await apiRequest<{ gallery?: Record<string, unknown> } | Record<string, unknown>>(`/galleries/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      const g = 'gallery' in res && res.gallery ? (res.gallery as Record<string, unknown>) : res;
      return normalizeGallery(g);
    },
    delete: (id: string) => apiRequest<void>(`/galleries/${id}`, { method: 'DELETE' }),
    linkPhotos: (id: string, photoIds: string[]) =>
      apiRequest<{ linkedCount?: number; gallery?: Record<string, unknown> }>(`/galleries/${id}/link-photos`, {
        method: 'POST',
        body: JSON.stringify({ photoIds }),
      }),
    unlinkPhoto: (id: string, photoId: string) =>
      apiRequest<{ message?: string }>(`/galleries/${id}/photos/${photoId}`, {
        method: 'DELETE',
      }),
    removeFavorite: (id: string, favoriteId: string) =>
      apiRequest<{ message?: string }>(`/galleries/${id}/favorites/${favoriteId}`, {
        method: 'DELETE',
      }),
    reopenSelection: async (id: string) => {
      const res = await apiRequest<{ gallery?: Record<string, unknown> } & Record<string, unknown>>(
        `/galleries/${id}/reopen-selection`,
        { method: 'POST' }
      );
      return res.gallery ? normalizeGallery(res.gallery) : null;
    },
    downloadFavoritesZip: async (
      id: string,
      galleryTitle: string,
      onProgress?: (pct: number | null) => void
    ): Promise<void> => {
      let token = (await getSupabaseAccessToken()) || getAccessToken();
      if (!token) {
        throw new ApiError('Authentication required. Please sign in again.', 401);
      }
      const doFetch = (authToken: string | null) =>
        fetch(`${API_BASE}/galleries/${id}/download-favorites-zip`, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify({}),
        });

      let res = await doFetch(token);
      if (res.status === 401) {
        token = (await getSupabaseAccessToken(true)) || (await refreshAccessToken());
        if (token) res = await doFetch(token);
      }

      if (!res.ok) {
        const err = await res.json().catch(() => null);
        if (res.status === 401) {
          throw new ApiError('Your session has expired. Please sign in again.', 401, err);
        }
        throw new ApiError(extractErrorMessage(err, res.status, 'Failed to download selected favorites ZIP'), res.status, err);
      }

      const contentLength = Number(res.headers.get('Content-Length') || 0);
      let blob: Blob;
      if (res.body && contentLength > 0 && onProgress) {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let received = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.length;
            onProgress(Math.min(99, Math.round((received / contentLength) * 100)));
          }
        }
        blob = new Blob(chunks, { type: 'application/zip' });
        onProgress(100);
      } else {
        onProgress?.(null);
        blob = await res.blob();
        onProgress?.(100);
      }

      const disposition = res.headers.get('Content-Disposition');
      const safeTitle = (galleryTitle || 'Gallery').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
      let filename = `${safeTitle || 'Gallery'}_Favorites.zip`;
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
    },
    selections: async (id: string): Promise<GallerySelectionSummary> => {
      const res = await apiRequest<Record<string, unknown>>(`/galleries/${id}/selections`);
      const summary = (res.selectionSummary as Record<string, unknown> | undefined) || {};
      const favoritesRaw = (res.favorites as Array<Record<string, unknown>>) || [];
      const commentsRaw = (res.comments as Array<Record<string, unknown>>) || [];
      const submissionsRaw = (res.submissions as Array<Record<string, unknown>> | undefined) || [];
      const submissions: GallerySubmission[] =
        submissionsRaw.length > 0
          ? submissionsRaw.map((s) => ({
              id: String(s._id || s.id || ''),
              clientName: String(s.clientName || 'Client'),
              clientEmail: String(s.clientEmail || ''),
              message: s.message as string | undefined,
              selectedPhotoIds: Array.isArray(s.selectedPhotoIds) ? s.selectedPhotoIds.map(String) : [],
              submissionStatus: (s.submissionStatus as 'submitted' | 'reopened' | undefined) || 'submitted',
              submissionReference: s.submissionReference as string | undefined,
              submittedAt: String(s.submittedAt || new Date().toISOString()),
            }))
          : summary.submittedAt
          ? [
              {
                clientName: String(summary.submittedBy || 'Client'),
                clientEmail: String(summary.submittedEmail || ''),
                message: summary.message as string | undefined,
                submittedAt: String(summary.submittedAt),
              },
            ]
          : [];

      return {
        gallery: res.gallery ? normalizeGallery(res.gallery as Record<string, unknown>) : { id, title: 'Gallery', shareToken: '' },
        analytics: (res.analytics as GalleryAnalytics | undefined) || undefined,
        favorites: favoritesRaw.map((f) => {
          const pObj = f.photoId && typeof f.photoId === 'object' ? (f.photoId as Record<string, unknown>) : null;
          return {
            id: String(f._id || f.id || ''),
            photoId: pObj ? String(pObj._id || pObj.id || '') : String(f.photoId || ''),
            photo: pObj ? normalizePhoto(pObj) : undefined,
            clientName: f.clientName as string | undefined,
            clientEmail: f.clientEmail as string | undefined,
            note: f.note as string | undefined,
            createdAt: f.createdAt as string | undefined,
          };
        }),
        comments: commentsRaw.map((c) => ({
          id: String(c._id || c.id || ''),
          photoId: String(c.photoId || ''),
          authorName: String(c.authorName || 'Client'),
          authorEmail: c.authorEmail as string | undefined,
          text: String(c.text || ''),
          createdAt: String(c.createdAt || new Date().toISOString()),
        })),
        submissions,
      };
    },
  },

  publicGalleries: {
    get: async (shareToken: string): Promise<PublicGalleryPayload> => {
      const res = await apiRequest<Record<string, unknown>>(`/public/galleries/${shareToken}`);
      const locked = Boolean(res.locked);
      const rawGallery = (res.gallery as Record<string, unknown>) || {};
      const rawPhotos = (res.photos as Array<Record<string, unknown>>) || [];
      const photos = rawPhotos.map(normalizePhoto);
      const favoritesFromApi = Array.isArray(res.favorites) ? res.favorites.map(String) : null;
      const favorites =
        favoritesFromApi ??
        rawPhotos
          .filter((p) => Boolean(p.isFavorited))
          .map((p) => String(p.id || p._id || ''));
      const rawSubmission = (res.submission as Record<string, unknown> | null | undefined) || null;
      const comments: PublicGalleryPayload['comments'] = Array.isArray(res.comments)
        ? (res.comments as Array<Record<string, unknown>>).map((c) => ({
            id: String(c._id || c.id || ''),
            photoId: String(c.photoId || ''),
            authorName: String(c.authorName || 'Client'),
            authorEmail: c.authorEmail as string | undefined,
            text: String(c.text || ''),
            createdAt: String(c.createdAt || new Date().toISOString()),
          }))
        : [];

      if (comments.length === 0) {
        for (const p of rawPhotos) {
          const pComments = (p.comments as Array<Record<string, unknown>>) || [];
          for (const c of pComments) {
            comments.push({
              id: String(c._id || c.id || ''),
              photoId: String(c.photoId || p.id || p._id || ''),
              authorName: String(c.authorName || 'Client'),
              authorEmail: c.authorEmail as string | undefined,
              text: String(c.text || ''),
              createdAt: String(c.createdAt || new Date().toISOString()),
            });
          }
        }
      }

      return {
        gallery: {
          ...normalizeGallery(rawGallery),
          studioName: rawGallery.studioName as string | undefined,
          studioLogoUrl: rawGallery.studioLogoUrl as string | undefined,
          requiresPassword: Boolean(rawGallery.isPasswordProtected ?? rawGallery.requiresPassword),
          unlocked: !locked,
        },
        photos,
        favorites,
        submission: rawSubmission
          ? {
              id: String(rawSubmission._id || rawSubmission.id || ''),
              clientName: String(rawSubmission.clientName || ''),
              clientEmail: String(rawSubmission.clientEmail || ''),
              message: rawSubmission.message as string | undefined,
              submissionReference: rawSubmission.submissionReference as string | undefined,
              submissionStatus: rawSubmission.submissionStatus as 'submitted' | 'reopened' | undefined,
              submittedAt: String(rawSubmission.submittedAt || new Date().toISOString()),
            }
          : null,
        comments,
      };
    },
    unlock: async (shareToken: string, password: string): Promise<PublicGalleryPayload & { unlocked?: boolean }> => {
      await apiRequest<{ unlocked?: boolean }>(`/public/galleries/${shareToken}/unlock`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      });
      const unlockedPayload = await api.publicGalleries.get(shareToken);
      return { ...unlockedPayload, unlocked: true };
    },
    favorite: (
      shareToken: string,
      payload: { photoId: string; clientName?: string; clientEmail?: string; note?: string }
    ) =>
      apiRequest<{ favorited: boolean; favoritesCount?: number }>(`/public/galleries/${shareToken}/favorite`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    clearFavorites: (shareToken: string) =>
      apiRequest<{ clearedCount?: number }>(`/public/galleries/${shareToken}/clear-favorites`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    comment: async (
      shareToken: string,
      payload: { photoId: string; authorName: string; authorEmail?: string; text: string }
    ) => {
      const res = await apiRequest<{ comment?: Record<string, unknown> } | Record<string, unknown>>(
        `/public/galleries/${shareToken}/comment`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      const c = ('comment' in res && res.comment ? res.comment : res) as Record<string, unknown>;
      return {
        id: String(c._id || c.id || Date.now()),
        photoId: String(c.photoId || payload.photoId),
        authorName: String(c.authorName || payload.authorName),
        authorEmail: c.authorEmail as string | undefined,
        text: String(c.text || payload.text),
        createdAt: String(c.createdAt || new Date().toISOString()),
      };
    },
    submitSelection: (shareToken: string, payload: { clientName: string; clientEmail: string; message?: string }) =>
      apiRequest<{
        message: string;
        submissionReference?: string;
        submission?: GallerySubmission;
      }>(`/public/galleries/${shareToken}/submit-selection`, {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    downloadZip: async (shareToken: string, photoIds: string[]) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      const res = await fetch(`${API_BASE}/public/galleries/${shareToken}/zip`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ photoIds }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new ApiError(extractErrorMessage(err, res.status, 'Failed to export ZIP archive'), res.status, err);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gallery-${shareToken}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    },
  },

  crm: {
    listClients: async () => {
      const res = await apiRequest<{ clients?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/crm/clients');
      const list = Array.isArray(res) ? res : res.clients || [];
      return list.map((c) => ({
        ...(c as unknown as CrmClient),
        id: String(c.id || c._id || ''),
        totalSpent: Number(c.totalSpent ?? c.totalSpend ?? 0),
        eventType: (c.eventType as string | undefined) || (Array.isArray(c.tags) ? String(c.tags[0] || '') : undefined),
      }));
    },
    createClient: async (payload: Partial<CrmClient>) => {
      const body = { ...payload, tags: payload.eventType ? [payload.eventType] : undefined };
      const res = await apiRequest<{ client?: CrmClient } | CrmClient>('/crm/clients', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return 'client' in res && res.client ? res.client : (res as CrmClient);
    },
    updateClient: async (id: string, payload: Partial<CrmClient>) => {
      const res = await apiRequest<{ client?: CrmClient } | CrmClient>(`/crm/clients/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return 'client' in res && res.client ? res.client : (res as CrmClient);
    },
    deleteClient: (id: string) => apiRequest<void>(`/crm/clients/${id}`, { method: 'DELETE' }),

    listBookings: async () => {
      const res = await apiRequest<{ bookings?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/crm/bookings');
      const list = Array.isArray(res) ? res : res.bookings || [];
      return list.map((b) => {
        const cObj = b.clientId && typeof b.clientId === 'object' ? (b.clientId as Record<string, unknown>) : null;
        return {
          ...(b as unknown as CrmBooking),
          id: String(b.id || b._id || ''),
          clientId: cObj ? String(cObj._id || cObj.id || '') : (b.clientId as string | undefined),
          clientName: (b.clientName as string | undefined) || (cObj?.name as string | undefined),
          clientEmail: (b.clientEmail as string | undefined) || (cObj?.email as string | undefined),
          clientPhone: (b.clientPhone as string | undefined) || (cObj?.phone as string | undefined),
          venue: (b.venue as string | undefined) || (b.location as string | undefined),
          packageAmount: Number(b.packageAmount ?? b.amount ?? 0),
          status: b.status === 'canceled' ? 'cancelled' : (b.status as CrmBooking['status']),
        };
      });
    },
    createBooking: async (payload: Partial<CrmBooking>) => {
      const body = {
        ...payload,
        location: payload.venue,
        amount: payload.packageAmount,
        status: payload.status === 'cancelled' ? 'canceled' : payload.status,
      };
      const res = await apiRequest<{ booking?: CrmBooking } | CrmBooking>('/crm/bookings', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return 'booking' in res && res.booking ? res.booking : (res as CrmBooking);
    },
    updateBooking: async (id: string, payload: Partial<CrmBooking>) => {
      const body = {
        ...payload,
        location: payload.venue,
        amount: payload.packageAmount,
        status: payload.status === 'cancelled' ? 'canceled' : payload.status,
      };
      const res = await apiRequest<{ booking?: CrmBooking } | CrmBooking>(`/crm/bookings/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });
      return 'booking' in res && res.booking ? res.booking : (res as CrmBooking);
    },
    deleteBooking: (id: string) => apiRequest<void>(`/crm/bookings/${id}`, { method: 'DELETE' }),

    listInvoices: async () => {
      const res = await apiRequest<{ invoices?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/crm/invoices');
      const list = Array.isArray(res) ? res : res.invoices || [];
      return list.map((inv) => {
        const cObj = inv.clientId && typeof inv.clientId === 'object' ? (inv.clientId as Record<string, unknown>) : null;
        return {
          ...(inv as unknown as CrmInvoice),
          id: String(inv.id || inv._id || ''),
          clientId: cObj ? String(cObj._id || cObj.id || '') : (inv.clientId as string | undefined),
          clientName: (inv.clientName as string | undefined) || (cObj?.name as string | undefined),
          totalAmount: Number(inv.totalAmount ?? inv.total ?? 0),
        };
      });
    },
    createInvoice: async (payload: Partial<CrmInvoice>) => {
      const subtotal = (payload.items || []).reduce((s, it) => s + it.quantity * it.unitPrice, 0);
      const tax = Math.round((subtotal * (payload.taxPercent || 0)) / 100);
      const body = {
        ...payload,
        tax,
        dueDate: normalizeDateInput(payload.dueDate),
      };
      const res = await apiRequest<{ invoice?: CrmInvoice } | CrmInvoice>('/crm/invoices', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      return 'invoice' in res && res.invoice ? res.invoice : (res as CrmInvoice);
    },
    updateInvoice: async (id: string, payload: Partial<CrmInvoice>) => {
      const res = await apiRequest<{ invoice?: CrmInvoice } | CrmInvoice>(`/crm/invoices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return 'invoice' in res && res.invoice ? res.invoice : (res as CrmInvoice);
    },
    markInvoicePaid: async (id: string) => {
      const res = await apiRequest<{ invoice?: CrmInvoice } | CrmInvoice>(`/crm/invoices/${id}/mark-paid`, { method: 'POST' });
      return 'invoice' in res && res.invoice ? res.invoice : (res as CrmInvoice);
    },

    listNotifications: async () => {
      const res = await apiRequest<{ notifications?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        '/crm/notifications'
      );
      const list = Array.isArray(res) ? res : res.notifications || [];
      return list.map((n) => ({
        ...(n as unknown as CrmNotification),
        id: String(n.id || n._id || ''),
        read: Boolean(n.read ?? n.isRead),
      }));
    },
    markNotificationRead: async (id: string) => {
      const res = await apiRequest<{ notification?: CrmNotification } | CrmNotification>(`/crm/notifications/${id}/read`, {
        method: 'PATCH',
      });
      return 'notification' in res && res.notification ? res.notification : (res as CrmNotification);
    },
  },

  storage: {
    summary: async (): Promise<StorageSummary> => {
      const res = await apiRequest<{ storage?: Record<string, unknown> } | Record<string, unknown>>('/storage/summary');
      const s = ('storage' in res && res.storage ? res.storage : res) as Record<string, unknown>;
      return normalizeStorageSummary(s);
    },
    usage: async (): Promise<StorageSummary> => {
      const res = await apiRequest<{ storage?: Record<string, unknown>; usage?: Record<string, unknown> } | Record<string, unknown>>(
        '/storage/usage'
      );
      const s = (
        ('usage' in res && res.usage) ||
        ('storage' in res && res.storage) ||
        res
      ) as Record<string, unknown>;
      return normalizeStorageSummary(s);
    },
  },

  subscriptions: {
    create: async (payload: { planId: PlanId; billingCycle: BillingCycle }) => {
      const res = await apiRequest<Record<string, unknown>>('/subscriptions/create', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return normalizeCheckoutInit(res);
    },
    verify: (payload: {
      razorpay_payment_id: string;
      razorpay_subscription_id?: string;
      razorpay_order_id?: string;
      razorpay_signature: string;
      planId: PlanId;
      billingCycle: BillingCycle;
    }) =>
      apiRequest<{ subscription: Subscription; payment?: PaymentRecord; invoice?: PlatformInvoice }>('/subscriptions/verify', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    current: async () => {
      const res = await apiRequest<{
        subscription?: Record<string, unknown>;
        storageUsage?: Record<string, unknown>;
        status?: string;
      }>('/subscriptions/current');
      const sub = (res.subscription || {}) as Record<string, unknown>;
      return {
        subscription: {
          ...(sub as unknown as Subscription),
          status: normalizeSubStatus(res.status ?? sub.status),
        },
        storageUsage: res.storageUsage ? normalizeStorageSummary(res.storageUsage) : undefined,
      };
    },
    history: async () => {
      const res = await apiRequest<{
        payments?: Array<Record<string, unknown>>;
        invoices?: PlatformInvoice[];
      }>('/subscriptions/history');
      return {
        payments: (res.payments || []).map(normalizePaymentRecord),
        invoices: res.invoices || [],
      };
    },
    cancel: () => apiRequest<{ subscription?: Subscription; message?: string }>('/subscriptions/cancel', { method: 'POST' }),
    changePlan: (payload: { planId: PlanId; billingCycle: BillingCycle }) =>
      apiRequest<{ subscription?: Subscription; requiresPayment?: boolean } & Record<string, unknown>>(
        '/subscriptions/change-plan',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      ),
  },

  billing: {
    plans: async () => {
      const res = await apiRequest<{ plans?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/billing/plans');
      const list = Array.isArray(res) ? res : res.plans || [];
      return list.map(normalizePlan);
    },
    subscription: async () => {
      const res = await apiRequest<{
        subscription: Record<string, unknown>;
        payments?: Array<Record<string, unknown>>;
        invoices?: PlatformInvoice[];
      }>('/billing/subscription');
      return {
        subscription: {
          ...(res.subscription as unknown as Subscription),
          status: normalizeSubStatus(res.subscription?.status),
        },
        payments: (res.payments || []).map(normalizePaymentRecord),
        invoices: res.invoices || [],
      };
    },
    subscribe: async (payload: { planId: PlanId; billingCycle: BillingCycle }) => {
      const res = await apiRequest<Record<string, unknown>>('/billing/subscribe', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return normalizeCheckoutInit(res);
    },
    testSimulatePayment: (orderId: string) =>
      apiRequest<{ razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }>(
        '/billing/test-simulate-payment',
        {
          method: 'POST',
          body: JSON.stringify({ orderId }),
        }
      ),
    verify: (payload: {
      razorpay_payment_id: string;
      razorpay_subscription_id?: string;
      razorpay_order_id?: string;
      razorpay_signature: string;
      planId: PlanId;
      billingCycle: BillingCycle;
    }) =>
      apiRequest<{ subscription: Subscription; payment?: PaymentRecord }>('/billing/verify', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    changePlan: (payload: { planId: PlanId; billingCycle: BillingCycle }) =>
      apiRequest<Subscription>('/billing/change-plan', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    cancel: () => apiRequest<Subscription>('/billing/cancel', { method: 'POST' }),
  },

  publicContact: (payload: { name: string; email: string; studioName?: string; subject: string; message: string }) =>
    apiRequest<{ message: string }>('/public/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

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
        : (['starter', 'professional', 'business'] as PlanId[]).map((planId) => ({
            planId,
            count: Number(distObj[planId] || 0),
          }));
      const mrrInr = Number(ov.mrrInr || 0);
      const totalStudios = Number(ov.totalStudios ?? ov.activeStudios ?? 0);
      const totalStorageBytes = Number(ov.totalStorageBytes ?? ov.totalStorageUsedBytes ?? 0);
      const rawStorageByStudio = ((ov.storageByStudio ?? res.storageByStudio) as Array<Record<string, unknown>> | undefined) || [];
      const storageByStudio: AdminStorageByStudioRow[] = rawStorageByStudio.map((row) => {
        const used = Number(row.usedBytes ?? row.usedStorage ?? 0);
        const quota = Number(row.quotaBytes ?? row.totalQuota ?? 0);
        return {
          studioId: String(row.studioId || row._id || ''),
          studioName: (row.studioName as string | undefined) || (row.name as string | undefined) || 'Studio',
          name: (row.name as string | undefined) || (row.studioName as string | undefined),
          planId: (row.planId as PlanId) || 'starter',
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
      const rawRecentTx = ((ov.recentTransactions ?? res.recentTransactions) as Array<Record<string, unknown>> | undefined) || [];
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
        storageAlerts: (ov.storageAlerts as AdminOverview['storageAlerts']) ?? (res.storageAlerts as AdminOverview['storageAlerts']) ?? [],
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
      const res = await apiRequest<{ plans?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/admin/plans');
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
      const res = await apiRequest<{ payments?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>('/admin/payments');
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

  events: {
    list: async (params?: { search?: string; status?: 'all' | StudioEventStatus }): Promise<StudioEvent[]> => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.status && params.status !== 'all') qs.set('status', params.status);
      const q = qs.toString();
      const res = await apiRequest<{ events?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/events${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.events || [];
      return list.map((ev) => ({
        id: String(ev.id || ev._id || ''),
        _id: ev._id ? String(ev._id) : undefined,
        studioId: ev.studioId ? String(ev.studioId) : undefined,
        eventName: String(ev.eventName || ''),
        description: String(ev.description || ''),
        price: ev.price !== undefined && ev.price !== null ? Number(ev.price) : null,
        status: (ev.status as StudioEventStatus) || 'active',
        isDefault: Boolean(ev.isDefault),
        createdAt: ev.createdAt as string | undefined,
        updatedAt: ev.updatedAt as string | undefined,
      }));
    },
    create: async (payload: {
      eventName: string;
      description?: string;
      price?: number | null;
      status?: StudioEventStatus;
    }): Promise<StudioEvent> => {
      const res = await apiRequest<{ event?: Record<string, unknown> } & Record<string, unknown>>('/events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const ev = (res.event || res) as Record<string, unknown>;
      return {
        id: String(ev.id || ev._id || ''),
        _id: ev._id ? String(ev._id) : undefined,
        eventName: String(ev.eventName || payload.eventName),
        description: String(ev.description || ''),
        price: ev.price !== undefined && ev.price !== null ? Number(ev.price) : null,
        status: (ev.status as StudioEventStatus) || 'active',
        isDefault: Boolean(ev.isDefault),
        createdAt: ev.createdAt as string | undefined,
      };
    },
    update: async (
      id: string,
      payload: Partial<{ eventName: string; description: string; price: number | null; status: StudioEventStatus }>
    ): Promise<StudioEvent> => {
      const res = await apiRequest<{ event?: Record<string, unknown> } & Record<string, unknown>>(`/events/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const ev = (res.event || res) as Record<string, unknown>;
      return {
        id: String(ev.id || ev._id || id),
        _id: ev._id ? String(ev._id) : undefined,
        eventName: String(ev.eventName || ''),
        description: String(ev.description || ''),
        price: ev.price !== undefined && ev.price !== null ? Number(ev.price) : null,
        status: (ev.status as StudioEventStatus) || 'active',
        isDefault: Boolean(ev.isDefault),
        createdAt: ev.createdAt as string | undefined,
      };
    },
    delete: (id: string) => apiRequest<{ message?: string }>(`/events/${id}`, { method: 'DELETE' }),
  },

  invoices: {
    nextNumber: async (): Promise<{
      nextInvoiceNumber: string;
      studioDetails: InvoiceStudioDetails;
    }> => {
      const res = await apiRequest<{
        nextInvoiceNumber?: string;
        studioDetails?: Partial<InvoiceStudioDetails>;
      }>('/invoices/next-number');
      return {
        nextInvoiceNumber: res.nextInvoiceNumber || 'PNX-INV-0001',
        studioDetails: {
          studioName: res.studioDetails?.studioName || '',
          logoUrl: res.studioDetails?.logoUrl || '',
          address: res.studioDetails?.address || '',
          phone: res.studioDetails?.phone || '',
          email: res.studioDetails?.email || '',
        },
      };
    },
    list: async (params?: {
      search?: string;
      paymentStatus?: 'all' | StudioInvoicePaymentStatus;
      from?: string;
      to?: string;
    }): Promise<StudioInvoice[]> => {
      const qs = new URLSearchParams();
      if (params?.search) qs.set('search', params.search);
      if (params?.paymentStatus && params.paymentStatus !== 'all') qs.set('paymentStatus', params.paymentStatus);
      if (params?.from) qs.set('from', params.from);
      if (params?.to) qs.set('to', params.to);
      const q = qs.toString();
      const res = await apiRequest<{ invoices?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
        `/invoices${q ? `?${q}` : ''}`
      );
      const list = Array.isArray(res) ? res : res.invoices || [];
      return list.map(normalizeStudioInvoice);
    },
    get: async (id: string): Promise<StudioInvoice> => {
      const res = await apiRequest<{ invoice?: Record<string, unknown> } & Record<string, unknown>>(`/invoices/${id}`);
      return normalizeStudioInvoice((res.invoice || res) as Record<string, unknown>);
    },
    create: async (payload: Partial<StudioInvoice>): Promise<StudioInvoice> => {
      const res = await apiRequest<{ invoice?: Record<string, unknown> } & Record<string, unknown>>('/invoices', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      return normalizeStudioInvoice((res.invoice || res) as Record<string, unknown>);
    },
    update: async (id: string, payload: Partial<StudioInvoice>): Promise<StudioInvoice> => {
      const res = await apiRequest<{ invoice?: Record<string, unknown> } & Record<string, unknown>>(`/invoices/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      return normalizeStudioInvoice((res.invoice || res) as Record<string, unknown>);
    },
    delete: (id: string) => apiRequest<{ message?: string }>(`/invoices/${id}`, { method: 'DELETE' }),
    downloadPdf: async (id: string, fallbackFilename: string): Promise<void> => {
      await downloadAuthenticatedFile(
        `/invoices/${id}/pdf`,
        fallbackFilename.endsWith('.pdf') ? fallbackFilename : `${fallbackFilename}.pdf`
      );
    },
    fetchPdfBlob: async (id: string, fallbackFilename: string): Promise<{ blob: Blob; filename: string }> =>
      fetchAuthenticatedBlob(
        `/invoices/${id}/pdf`,
        fallbackFilename.endsWith('.pdf') ? fallbackFilename : `${fallbackFilename}.pdf`
      ),
  },

  transfers: {
    list: () =>
      apiRequest<{ maxTransferBytes: number; transfers: FileTransferRecord[] }>('/transfers'),
    init: (payload: {
      title?: string;
      message?: string;
      recipientEmail?: string;
      filename: string;
      mimeType: string;
      fileSizeBytes: number;
      expiresInDays?: number;
      password?: string;
      maxDownloads?: number;
    }) =>
      apiRequest<{
        transfer: FileTransferRecord;
        provider: 'r2' | 'local';
        multipart: boolean;
        uploadId?: string;
        partSizeBytes: number;
        uploadUrl?: string;
        parts?: Array<{ partNumber: number; uploadUrl: string }>;
      }>('/transfers/init', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    complete: (id: string, parts?: Array<{ partNumber: number; etag?: string }>) =>
      apiRequest<{ transfer: FileTransferRecord & { downloadUrl?: string } }>(`/transfers/${id}/complete`, {
        method: 'POST',
        body: JSON.stringify({ parts }),
      }),
    update: (
      id: string,
      payload: {
        title?: string;
        message?: string | null;
        recipientEmail?: string | null;
        expiresInDays?: number;
        password?: string;
        clearPassword?: boolean;
        maxDownloads?: number | null;
      }
    ) =>
      apiRequest<{ transfer: FileTransferRecord }>(`/transfers/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    remove: (id: string) =>
      apiRequest<{ message?: string }>(`/transfers/${id}`, { method: 'DELETE' }),
  },

  publicTransfers: {
    get: (shareToken: string) =>
      apiRequest<{ transfer: PublicTransferMeta }>(`/public/transfers/${encodeURIComponent(shareToken)}`, {
        skipAuthRefresh: true,
        authTokenOverride: null,
      }),
    download: (shareToken: string, password?: string) =>
      apiRequest<{ downloadUrl: string; filename: string; fileSizeBytes: number }>(
        `/public/transfers/${encodeURIComponent(shareToken)}/download`,
        {
          method: 'POST',
          body: JSON.stringify({ password }),
          skipAuthRefresh: true,
          authTokenOverride: null,
        }
      ),
  },

  flipbooks: {
    list: () => apiRequest<{ flipbooks: FlipbookRecord[] }>('/flipbooks'),
    create: (payload: {
      title: string;
      subtitle?: string;
      galleryId: string;
      password?: string;
      status?: 'draft' | 'published';
    }) =>
      apiRequest<{ flipbook: FlipbookRecord }>('/flipbooks', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    update: (id: string, payload: { title?: string; subtitle?: string; status?: 'draft' | 'published' }) =>
      apiRequest<{ flipbook: FlipbookRecord }>(`/flipbooks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    remove: (id: string) => apiRequest<{ message?: string }>(`/flipbooks/${id}`, { method: 'DELETE' }),
  },

  publicFlipbooks: {
    get: (shareToken: string) =>
      apiRequest<{ flipbook: PublicFlipbookPayload }>(
        `/public/flipbooks/${encodeURIComponent(shareToken)}`,
        { skipAuthRefresh: true, authTokenOverride: null }
      ),
    unlock: (shareToken: string, password: string) =>
      apiRequest<{ pages: PublicFlipbookPageItem[] }>(
        `/public/flipbooks/${encodeURIComponent(shareToken)}/unlock`,
        {
          method: 'POST',
          body: JSON.stringify({ password }),
          skipAuthRefresh: true,
          authTokenOverride: null,
        }
      ),
  },
};

function normalizeStudioInvoice(raw: Record<string, unknown>): StudioInvoice {
  const studioRaw = (raw.studioDetails as Record<string, unknown> | undefined) || {};
  const customerRaw = (raw.customerDetails as Record<string, unknown> | undefined) || {};
  const clientObj = raw.clientId && typeof raw.clientId === 'object' ? (raw.clientId as Record<string, unknown>) : null;
  const totalAmount = Number(raw.totalAmount ?? raw.total ?? 0);
  const advanceAmount = Number(raw.advanceAmount ?? 0);
  const balanceAmount =
    raw.balanceAmount !== undefined ? Number(raw.balanceAmount) : Math.max(0, totalAmount - advanceAmount);

  const studioDetails: InvoiceStudioDetails = {
    studioName: String(studioRaw.studioName || ''),
    logoUrl: studioRaw.logoUrl ? String(studioRaw.logoUrl) : undefined,
    address: studioRaw.address ? String(studioRaw.address) : undefined,
    phone: studioRaw.phone ? String(studioRaw.phone) : undefined,
    email: studioRaw.email ? String(studioRaw.email) : undefined,
  };

  const customerDetails: InvoiceCustomerDetails = {
    name: String(customerRaw.name || raw.customerName || clientObj?.name || 'Customer'),
    email: customerRaw.email ? String(customerRaw.email) : clientObj?.email ? String(clientObj.email) : undefined,
    phone: customerRaw.phone ? String(customerRaw.phone) : undefined,
    address: customerRaw.address ? String(customerRaw.address) : undefined,
  };

  return {
    id: String(raw.id || raw._id || ''),
    _id: raw._id ? String(raw._id) : undefined,
    clientId: clientObj ? String(clientObj._id || clientObj.id || '') : raw.clientId ? String(raw.clientId) : undefined,
    invoiceNumber: String(raw.invoiceNumber || ''),
    studioDetails,
    customerDetails,
    eventId: raw.eventId ? String(raw.eventId) : undefined,
    eventName: raw.eventName ? String(raw.eventName) : undefined,
    invoiceDate: String(raw.invoiceDate || raw.createdAt || new Date().toISOString()),
    eventDate: raw.eventDate ? String(raw.eventDate) : undefined,
    serviceDescription: raw.serviceDescription ? String(raw.serviceDescription) : '',
    items: Array.isArray(raw.items) ? (raw.items as StudioInvoice['items']) : [],
    subtotal: raw.subtotal !== undefined ? Number(raw.subtotal) : totalAmount,
    gstPercent: raw.gstPercent !== undefined ? Number(raw.gstPercent) : raw.taxPercent !== undefined ? Number(raw.taxPercent) : 0,
    tax: raw.tax !== undefined ? Number(raw.tax) : 0,
    taxPercent: raw.gstPercent !== undefined ? Number(raw.gstPercent) : raw.taxPercent !== undefined ? Number(raw.taxPercent) : 0,
    totalAmount,
    advanceAmount,
    balanceAmount,
    paymentStatus: (raw.paymentStatus as StudioInvoicePaymentStatus) || (balanceAmount === 0 && totalAmount > 0 ? 'paid' : advanceAmount > 0 ? 'partially_paid' : 'unpaid'),
    paymentMethod: raw.paymentMethod ? String(raw.paymentMethod) : undefined,
    paidAt: raw.paidAt ? String(raw.paidAt) : undefined,
    paymentTerms: raw.paymentTerms ? String(raw.paymentTerms) : undefined,
    createdAt: raw.createdAt as string | undefined,
    updatedAt: raw.updatedAt as string | undefined,
  };
}
