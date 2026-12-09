import { PlanDefinition, PlanId } from '@/types';

export const CANONICAL_PLANS: PlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    monthlyPriceInr: 0,
    annualPriceInr: 0,
    storageLimitBytes: 2147483648, // 2 GB
    storageLabel: '2 GB',
    galleryLimit: 2,
    galleryLabel: '2 Galleries',
    tagline: 'Try PHOENIXORA with essential R2 cloud delivery.',
    features: [
      '2 GB Cloudflare R2 cloud storage',
      'Up to 2 active client galleries',
      'JPG, PNG & RAW upload support',
      'Basic studio dashboard & CRM',
    ],
  },
  {
    id: 'starter',
    name: 'Starter',
    monthlyPriceInr: 149,
    annualPriceInr: 1490,
    storageLimitBytes: 26843545600, // 25 GB
    storageLabel: '25 GB',
    galleryLimit: 10,
    galleryLabel: '10 Galleries',
    tagline: 'Built for solo wedding & portrait photographers.',
    features: [
      '25 GB Cloudflare R2 cloud storage',
      'Up to 10 active client galleries',
      'Client photo selection & comments',
      'One-click ZIP archive downloads',
      'Bookings, calendar & invoicing CRM',
    ],
  },
  {
    id: 'professional',
    name: 'Professional',
    monthlyPriceInr: 399,
    annualPriceInr: 3990,
    storageLimitBytes: 107374182400, // 100 GB
    storageLabel: '100 GB',
    galleryLimit: -1,
    galleryLabel: 'Unlimited Galleries',
    tagline: 'Full proofing power, branding protection, and analytics.',
    popular: true,
    features: [
      '100 GB Cloudflare R2 cloud storage',
      'Unlimited client galleries',
      'Custom watermark overlay protection',
      'Password-protected & expiring links',
      'Gallery engagement & selection analytics',
      'Resumable multipart RAW uploads',
    ],
  },
  {
    id: 'business',
    name: 'Business',
    monthlyPriceInr: 799,
    annualPriceInr: 7990,
    storageLimitBytes: 322122547200, // 300 GB
    storageLabel: '300 GB',
    galleryLimit: -1,
    galleryLabel: 'Unlimited Galleries',
    tagline: 'Scale multi-shooter studios with white-label delivery.',
    features: [
      '300 GB Cloudflare R2 cloud storage',
      'Unlimited galleries & team members',
      'White-label client gallery portal',
      'Advanced revenue & client analytics',
      'Priority support & SLA onboarding',
    ],
  },
];

export const PLAN_MAP: Record<PlanId, PlanDefinition> = {
  free: CANONICAL_PLANS[0],
  starter: CANONICAL_PLANS[1],
  professional: CANONICAL_PLANS[2],
  business: CANONICAL_PLANS[3],
};

export const RAW_EXTENSIONS = [
  '.cr2',
  '.cr3',
  '.nef',
  '.nrw',
  '.arw',
  '.srf',
  '.sr2',
  '.dng',
  '.raf',
  '.orf',
  '.rw2',
  '.pef',
  '.raw',
];

export function isRawFilename(filename: string): boolean {
  const lower = filename.toLowerCase();
  return RAW_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(i === 0 ? 0 : dm)} ${sizes[i]}`;
}

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatRelativeTime(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return formatDate(value);
}

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}
