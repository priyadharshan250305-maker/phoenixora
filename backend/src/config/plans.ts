export type PlanId = 'free' | 'starter' | 'professional' | 'business';
export type BillingCycle = 'monthly' | 'annual';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  tagline: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  storageQuotaBytes: number;
  maxGalleries: number; // -1 = unlimited
  maxTransferBytes: number;
  features: string[];
  capabilities: {
    photoSelection: boolean;
    zipDownloads: boolean;
    customWatermark: boolean;
    analytics: boolean;
    passwordProtection: boolean;
    teamMembers: boolean;
    whiteLabelGalleries: boolean;
    advancedAnalytics: boolean;
    prioritySupport: boolean;
  };
  popular?: boolean;
}

export const CANONICAL_PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'Get started with client sharing and cloud backups',
    monthlyPriceInr: 0,
    annualPriceInr: 0,
    storageQuotaBytes: 2147483648, // 2 GB
    maxGalleries: 2,
    maxTransferBytes: 2147483648, // 2 GB
    features: ['2 GB Cloud Storage', 'Up to 2 Client Galleries', 'Basic Photo Sharing', 'Standard Support'],
    capabilities: {
      photoSelection: true,
      zipDownloads: true,
      customWatermark: false,
      analytics: false,
      passwordProtection: false,
      teamMembers: false,
      whiteLabelGalleries: false,
      advancedAnalytics: false,
      prioritySupport: false,
    },
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'For solo photographers delivering polished client galleries',
    monthlyPriceInr: 149,
    annualPriceInr: 1490,
    storageQuotaBytes: 26843545600, // 25 GB
    maxGalleries: 10,
    maxTransferBytes: 10737418240, // 10 GB
    features: ['25 GB Cloud Storage', 'Up to 10 Client Galleries', 'Up to 10 GB File Transfer', 'Client Photo Selection', 'ZIP Archive Downloads'],
    capabilities: {
      photoSelection: true,
      zipDownloads: true,
      customWatermark: false,
      analytics: false,
      passwordProtection: false,
      teamMembers: false,
      whiteLabelGalleries: false,
      advancedAnalytics: false,
      prioritySupport: false,
    },
  },
  professional: {
    id: 'professional',
    name: 'Professional',
    tagline: 'Built for growing studios with brand protection & analytics',
    monthlyPriceInr: 399,
    annualPriceInr: 3990,
    storageQuotaBytes: 107374182400, // 100 GB
    maxGalleries: -1,
    maxTransferBytes: 26843545600, // 25 GB
    popular: true,
    features: [
      '100 GB Cloud Storage',
      'Unlimited Client Galleries',
      'Up to 25 GB File Transfer',
      'Custom Watermarking',
      'Gallery Analytics',
      'Password-Protected Galleries',
    ],
    capabilities: {
      photoSelection: true,
      zipDownloads: true,
      customWatermark: true,
      analytics: true,
      passwordProtection: true,
      teamMembers: false,
      whiteLabelGalleries: false,
      advancedAnalytics: false,
      prioritySupport: false,
    },
  },
  business: {
    id: 'business',
    name: 'Business',
    tagline: 'Full studio suite with team seats, white-label & priority care',
    monthlyPriceInr: 799,
    annualPriceInr: 7990,
    storageQuotaBytes: 322122547200, // 300 GB
    maxGalleries: -1,
    maxTransferBytes: 53687091200, // 50 GB
    features: [
      '300 GB Cloud Storage',
      'Unlimited Client Galleries',
      'Up to 50 GB File Transfer',
      'Studio Team Members',
      'White-Label Client Portals',
      'Advanced Revenue & Storage Analytics',
      'Priority Support',
    ],
    capabilities: {
      photoSelection: true,
      zipDownloads: true,
      customWatermark: true,
      analytics: true,
      passwordProtection: true,
      teamMembers: true,
      whiteLabelGalleries: true,
      advancedAnalytics: true,
      prioritySupport: true,
    },
  },
};

export const TRIAL_DURATION_DAYS = 10;
export const TRIAL_DURATION_MS = TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000;

export const PLAN_ORDER: PlanId[] = ['starter', 'professional', 'business'];

export function getPlanDefinition(planId: string): PlanDefinition {
  if (planId in CANONICAL_PLANS) {
    return CANONICAL_PLANS[planId as PlanId];
  }
  return CANONICAL_PLANS.starter;
}

export function getStarterTrialWindow(createdAt?: string | Date | null): {
  trialStart: Date;
  trialEnd: Date;
  isExpired: boolean;
} {
  const parsed = createdAt ? new Date(createdAt) : new Date();
  const trialStart = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const trialEnd = new Date(trialStart.getTime() + TRIAL_DURATION_MS);
  const isExpired = Date.now() >= trialEnd.getTime();
  return { trialStart, trialEnd, isExpired };
}

export function getPlanAmountInr(planId: PlanId, cycle: BillingCycle): number {
  const plan = CANONICAL_PLANS[planId];
  return cycle === 'annual' ? plan.annualPriceInr : plan.monthlyPriceInr;
}
