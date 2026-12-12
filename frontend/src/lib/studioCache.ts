/**
 * Lightweight in-memory stale-while-revalidate cache for studio workspace data.
 * Prevents full-page loading spinners when navigating back and forth between
 * Client Galleries, Client Booking, Studio CRM, and Invoices.
 */
const studioDataCache = new Map<string, unknown>();

export const STUDIO_CACHE_KEYS = {
  galleries: 'studio:galleries',
  clients: 'studio:clients',
  bookings: 'studio:bookings',
  invoices: 'studio:invoices',
  activeEvents: 'studio:events:active',
  allEvents: 'studio:events:all',
  billingPlans: 'studio:billing:plans',
  billingSubscription: 'studio:billing:subscription',
  billingPayments: 'studio:billing:payments',
  billingInvoices: 'studio:billing:invoices',
  transfers: 'studio:transfers',
  transferMaxBytes: 'studio:transferMaxBytes',
} as const;

export function getStudioCache<T>(key: string): T | undefined {
  return studioDataCache.get(key) as T | undefined;
}

export function setStudioCache<T>(key: string, value: T): T {
  studioDataCache.set(key, value);
  return value;
}

export function clearStudioCache(): void {
  studioDataCache.clear();
}
