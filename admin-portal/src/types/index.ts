export type UserRole = 'super_admin' | 'studio_owner' | 'studio_team' | 'client';

export type PlanId = 'free' | 'starter' | 'professional' | 'business';
export type BillingCycle = 'monthly' | 'annual';

export interface User {
  id: string;
  _id?: string;
  name: string;
  email: string;
  role: UserRole;
  studioName?: string;
  isVerified?: boolean;
  isSuspended?: boolean;
  avatarUrl?: string;
  planId?: PlanId;
  createdAt?: string;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  storageLimitBytes: number;
  storageLabel: string;
  galleryLimit: number;
  galleryLabel: string;
  tagline: string;
  popular?: boolean;
  features: string[];
}

export interface Subscription {
  id?: string;
  studioId?: string;
  planId: PlanId;
  planName?: string;
  plan?: PlanDefinition;
  billingCycle: BillingCycle;
  status: 'active' | 'trialing' | 'grace_period' | 'past_due' | 'cancelled' | 'canceled' | 'expired';
  currentPeriodStart?: string;
  currentPeriodEnd?: string | null;
  gracePeriodEnd?: string | null;
  razorpaySubscriptionId?: string;
  razorpayCustomerId?: string;
  razorpayPlanId?: string;
  cancelAtPeriodEnd?: boolean;
  canceledAt?: string | null;
  storageUsedBytes?: number;
  storageQuotaBytes?: number;
  reservedStorage?: number;
  maxGalleries?: number;
}

export interface PaymentRecord {
  id: string;
  _id?: string;
  userId?: string;
  userEmail?: string;
  subscriptionId?: string;
  planId: PlanId;
  billingCycle: BillingCycle;
  amountInr: number;
  status: 'captured' | 'created' | 'pending' | 'failed' | 'refunded';
  paymentId?: string;
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  razorpaySubscriptionId?: string;
  paymentMethod?: string;
  invoiceNumber?: string;
  createdAt: string;
}

export interface AdminStorageByStudioRow {
  studioId: string;
  studioName?: string;
  name?: string;
  planId: PlanId;
  usedBytes: number;
  quotaBytes: number;
  reservedBytes?: number;
  percentUsed?: number;
  photoCount?: number;
}

export interface AdminRecentTransactionRow {
  id: string;
  _id?: string;
  studioId?: string;
  studioName?: string;
  userEmail?: string;
  planId?: PlanId;
  billingCycle?: BillingCycle;
  amountInr: number;
  status: string;
  paymentMethod?: string;
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  razorpaySubscriptionId?: string;
  invoiceNumber?: string;
  createdAt: string;
}

export interface AdminOverview {
  totalUsers: number;
  activeUsers?: number;
  totalStudios?: number;
  activeStudios: number;
  inactiveStudios?: number;
  suspendedUsers?: number;
  activeSessions?: number;
  totalSubscriptions?: number;
  freeSubscriptions?: number;
  paidSubscriptions?: number;
  activeStarterPlans?: number;
  activeProfessionalPlans?: number;
  activeBusinessPlans?: number;
  expiredSubscriptions?: number;
  canceledSubscriptions?: number;
  totalGalleries?: number;
  totalPhotos: number;
  totalStorageBytes: number;
  totalStorageAllocatedBytes?: number;
  mrrInr: number;
  arrInr?: number;
  yearlyRevenueInr?: number;
  totalRevenueInr?: number;
  activeSubscriptions: number;
  failedPaymentsCount?: number;
  failedPaymentsAmountInr?: number;
  monthlyCloudCostEstimateUsd?: number;
  monthlyCloudCostEstimateInr?: number;
  revenueSeries: Array<{
    month: string;
    mrrInr: number;
    newSubscribers: number;
  }>;
  planDistribution: Array<{
    planId: PlanId;
    count: number;
  }>;
  storageAlerts?: Array<{
    studioId: string;
    studioName: string;
    planId: PlanId;
    usedBytes: number;
    quotaBytes: number;
    percentUsed: number;
    severity: 'warning' | 'critical';
  }>;
  storageByStudio?: AdminStorageByStudioRow[];
  recentTransactions?: AdminRecentTransactionRow[];
}

export interface AdminUserRow extends User {
  username?: string | null;
  phoneNumber?: string | null;
  studioName?: string;
  accountStatus?: 'active' | 'suspended';
  subscriptionStatus?: string | null;
  paymentStatus?: string | null;
  subscriptionExpiryDate?: string | null;
  lastLoginAt?: string | null;
  lastActivityAt?: string | null;
}

export interface AdminStudioRow {
  id: string;
  name: string;
  slug: string;
  ownerName: string;
  ownerEmail: string;
  phone?: string;
  address?: string;
  planId: PlanId;
  billingCycle: BillingCycle;
  subscriptionStatus: string;
  accountStatus: 'active' | 'suspended';
  ownerSuspended?: boolean;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  totalGalleries: number;
  totalPhotos: number;
  createdAt: string;
}

export interface AdminSessionRow {
  sessionId: string;
  userId: string;
  userName: string;
  userEmail: string;
  role: UserRole;
  studioName: string;
  loginAt: string;
  lastActivity: string;
  expiresAt: string;
  deviceType: string;
  browser: string;
  ipAddress?: string;
  status: 'active';
}

export interface AdminPaymentSummary {
  successfulCount: number;
  failedCount: number;
  pendingCount: number;
  refundedCount: number;
  dailyRevenueInr: number;
  monthlyRevenueInr: number;
  yearlyRevenueInr: number;
}

export interface AdminPaymentRow extends PaymentRecord {
  studioName?: string;
  paymentMethod?: string;
  gatewayReference?: string;
  verified?: boolean;
}

export interface SaasBillingSettings {
  companyName: string;
  address: string;
  gstRegistered: boolean;
  gstin: string;
  defaultTaxRate: number;
  email: string;
  phone: string;
  invoicePrefix: string;
  nextSeq: number;
}

export type PlatformInvoicePaymentStatus = 'unpaid' | 'partially_paid' | 'paid' | 'overdue';

export interface PlatformInvoice {
  id: string;
  _id?: string;
  invoiceNumber: string;
  studioId?: string;
  businessDetails: {
    companyName: string;
    address?: string;
    gstin?: string;
    email?: string;
    phone?: string;
  };
  customerDetails: {
    studioName: string;
    ownerName?: string;
    email: string;
    billingAddress?: string;
    gstin?: string;
  };
  invoiceDate: string;
  dueDate?: string;
  planId: PlanId;
  billingCycle: BillingCycle;
  subscriptionPeriod?: string;
  planAmount: number;
  discount: number;
  taxRate: number;
  taxAmount: number;
  totalAmount: number;
  amountPaid: number;
  balanceDue: number;
  paymentStatus: PlatformInvoicePaymentStatus;
  paymentMethod?: string;
  paymentReference?: string;
  paidAt?: string;
  notes?: string;
}

export interface AdminStorageReport {
  summary: {
    totalAllocatedBytes: number;
    totalUsedBytes: number;
    totalRemainingBytes: number;
    totalPhotos?: number;
  };
  storageByStudio: Array<{
    studioId: string;
    studioName: string;
    planId: PlanId;
    usedBytes: number;
    quotaBytes: number;
    remainingBytes: number;
    percentUsed: number;
    photoCount: number;
  }>;
  largestConsumers: Array<{
    studioId: string;
    studioName: string;
    planId: PlanId;
    usedBytes: number;
    quotaBytes: number;
    percentUsed: number;
    photoCount: number;
  }>;
  storageByPlan: Array<{
    planId: PlanId;
    studioCount: number;
    usedBytes: number;
    quotaBytes: number;
  }>;
  monthlyUploadGrowth: Array<{
    month: string;
    bytes: number;
    uploads: number;
  }>;
  alerts: Array<{
    studioId: string;
    studioName: string;
    planId: PlanId;
    percentUsed: number;
    severity: 'warning' | 'critical';
    message: string;
  }>;
}

export interface AdminAnalyticsReport {
  range: { start: string; end: string };
  series: Array<{
    label: string;
    users: number;
    studios: number;
    revenueInr: number;
    storageBytes: number;
  }>;
  planWiseRevenue: Array<{ planId: PlanId; revenueInr: number }>;
  subscriptionDistribution: Array<{ planId: PlanId; count: number }>;
  paymentSuccessRate: number;
  capturedCount: number;
  failedCount: number;
  churnRate: number;
  activeStudiosCount: number;
  churnedStudiosCount: number;
}

export interface AdminLog {
  id: string;
  _id?: string;
  actorEmail?: string;
  action: string;
  targetType?: string;
  targetId?: string;
  details?: string;
  ip?: string;
  createdAt: string;
}

export interface SystemConfig {
  maintenanceMode: boolean;
  allowNewRegistrations: boolean;
  defaultFreeStorageGb: number;
  maxUploadFileSizeMb: number;
  razorpayTestMode: boolean;
  r2Enabled: boolean;
  announcementBanner?: string;
}

export interface AdminLoginChallenge {
  mfaRequired?: boolean;
  mfaEnrollmentRequired?: boolean;
  challengeToken?: string;
  factorId?: string;
  challengeId?: string;
  qrCode?: string;
  otpauthUrl?: string;
  manualSecret?: string;
  user?: User;
}
