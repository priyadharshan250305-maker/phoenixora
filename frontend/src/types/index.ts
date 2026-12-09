export type UserRole = 'super_admin' | 'studio_owner' | 'studio_team' | 'client';

export type PlanId = 'free' | 'starter' | 'professional' | 'business';
export type BillingCycle = 'monthly' | 'annual';

export interface User {
  id: string;
  _id?: string;
  name: string;
  email: string;
  role: UserRole;
  phoneNumber?: string;
  studioName?: string;
  isVerified?: boolean;
  isSuspended?: boolean;
  avatarUrl?: string;
  planId?: PlanId;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  monthlyPriceInr: number;
  annualPriceInr: number;
  storageLimitBytes: number;
  storageLabel: string;
  galleryLimit: number; // -1 for unlimited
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

export interface DashboardOverview {
  stats: {
    totalGalleries: number;
    totalClients: number;
    totalPhotos: number;
    storageUsedBytes: number;
    storageLimitBytes: number;
    storageRemainingBytes?: number;
    monthlyUploadsCount?: number;
    monthlyBandwidthBytes?: number;
  };
  subscription: Subscription;
  monthlyUsage: Array<{
    month: string;
    uploads: number;
    storageMb: number;
  }>;
  galleryActivity: Array<{
    label: string;
    views: number;
    selections: number;
  }>;
  recentActivities: Array<{
    id: string;
    type: string;
    message: string;
    createdAt: string;
  }>;
  recentGalleries: Gallery[];
}

export interface CloudFolder {
  id: string;
  _id?: string;
  name: string;
  parentId?: string | null;
  galleryId?: string | null;
  photoCount?: number;
  createdAt?: string;
}

export interface PhotoItem {
  id: string;
  _id?: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  folderId?: string | null;
  galleryId?: string | null;
  galleryIds?: string[];
  url?: string;
  thumbnailUrl?: string;
  isRaw?: boolean;
  isFavorite?: boolean;
  commentsCount?: number;
  createdAt: string;
}

export type GallerySelectionStatus = 'open' | 'submitted' | 'reopened';

export interface Gallery {
  id: string;
  _id?: string;
  title: string;
  description?: string;
  clientId?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  eventType?: string;
  eventDate?: string | null;
  shareToken: string;
  isPasswordProtected?: boolean;
  expiresAt?: string | null;
  watermarkEnabled?: boolean;
  allowDownload?: boolean;
  status?: 'draft' | 'published' | 'archived';
  coverPhotoId?: string | null;
  coverUrl?: string;
  selectionLimit?: number | null;
  selectionStatus?: GallerySelectionStatus;
  submissionReference?: string;
  selectionSubmittedAt?: string | null;
  lastAccessedAt?: string | null;
  totalSizeBytes?: number;
  photoCount?: number;
  selectionCount?: number;
  viewCount?: number;
  studioName?: string;
  studioLogoUrl?: string;
  createdAt?: string;
}

export interface GalleryComment {
  id: string;
  _id?: string;
  photoId: string;
  authorName: string;
  authorEmail?: string;
  text: string;
  createdAt: string;
}

export interface GalleryFavorite {
  id?: string;
  _id?: string;
  photoId: string;
  photo?: PhotoItem;
  photoNumber?: number;
  clientSessionId?: string;
  clientName?: string;
  clientEmail?: string;
  note?: string;
  createdAt?: string;
}

export interface GallerySubmission {
  id?: string;
  _id?: string;
  clientSessionId?: string;
  clientName: string;
  clientEmail: string;
  message?: string;
  photoIds?: string[];
  selectedPhotoIds?: string[];
  submissionStatus?: 'submitted' | 'reopened';
  submissionReference?: string;
  submittedAt: string;
  reopenedAt?: string;
}

export interface GalleryAnalytics {
  totalViews: number;
  totalPhotos: number;
  totalFavorites: number;
  selectionCompletionPercent?: number | null;
  lastAccessedAt?: string | null;
  submissionStatus?: GallerySelectionStatus;
}

export interface GallerySelectionSummary {
  gallery: Gallery;
  analytics?: GalleryAnalytics;
  photos?: PhotoItem[];
  favorites: GalleryFavorite[];
  comments: GalleryComment[];
  submissions: GallerySubmission[];
}

export interface PublicGalleryPayload {
  gallery: Gallery & {
    studioName?: string;
    studioLogoUrl?: string;
    requiresPassword?: boolean;
    unlocked?: boolean;
  };
  photos: PhotoItem[];
  favorites: string[];
  submission?: GallerySubmission | null;
  comments: GalleryComment[];
}

export interface CrmClient {
  id: string;
  _id?: string;
  name: string;
  email: string;
  phone?: string;
  address?: string;
  eventType?: string;
  notes?: string;
  totalSpent?: number;
  bookingsCount?: number;
  galleriesCount?: number;
  createdAt?: string;
}

export interface CrmBooking {
  id: string;
  _id?: string;
  title: string;
  clientId?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  eventType: string;
  eventDate: string;
  venue?: string;
  packageAmount?: number;
  status: 'inquiry' | 'confirmed' | 'completed' | 'cancelled';
  notes?: string;
  createdAt?: string;
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
}

export interface CrmInvoice {
  id: string;
  _id?: string;
  invoiceNumber: string;
  clientId?: string;
  clientName?: string;
  bookingId?: string;
  items: InvoiceLineItem[];
  subtotal: number;
  taxPercent?: number;
  totalAmount: number;
  dueDate: string;
  status: 'draft' | 'sent' | 'paid' | 'overdue';
  paidAt?: string;
  notes?: string;
  createdAt?: string;
}

export interface CrmNotification {
  id: string;
  _id?: string;
  title: string;
  message: string;
  type: string;
  read: boolean;
  createdAt: string;
}

export interface StorageSummary {
  totalBytes: number;
  usedBytes: number;
  reservedBytes?: number;
  reservedStorage?: number;
  availableBytes: number;
  totalQuota?: number;
  usedStorage?: number;
  remainingStorage?: number;
  percentUsed?: number;
  provider?: 'r2' | 'local' | 'cloudflare-r2' | 'local-fallback' | string;
  photoCount: number;
  byGallery: Array<{
    galleryId: string;
    galleryTitle: string;
    photoCount: number;
    usedBytes: number;
  }>;
  recentUploads: PhotoItem[];
  consumptionTrend?: Array<{
    label: string;
    usedGb: number;
  }>;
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
  phoneNumber?: string;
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

export type StudioEventStatus = 'active' | 'inactive';

export interface StudioEvent {
  id: string;
  _id?: string;
  studioId?: string;
  eventName: string;
  description?: string;
  price?: number | null;
  status: StudioEventStatus;
  isDefault?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface InvoiceStudioDetails {
  studioName: string;
  logoUrl?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export interface InvoiceCustomerDetails {
  name: string;
  email?: string;
  phone?: string;
  address?: string;
}

export type StudioInvoicePaymentStatus = 'paid' | 'partially_paid' | 'unpaid';

export interface StudioInvoice {
  id: string;
  _id?: string;
  clientId?: string;
  invoiceNumber: string;
  studioDetails: InvoiceStudioDetails;
  customerDetails: InvoiceCustomerDetails;
  eventId?: string;
  eventName?: string;
  invoiceDate: string;
  eventDate?: string;
  serviceDescription?: string;
  items?: InvoiceLineItem[];
  subtotal?: number;
  gstPercent?: number;
  tax?: number;
  taxPercent?: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  paymentStatus: StudioInvoicePaymentStatus;
  paymentMethod?: string;
  paidAt?: string;
  paymentTerms?: string;
  createdAt?: string;
  updatedAt?: string;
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

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount?: number;
  currency?: string;
  name: string;
  description?: string;
  order_id?: string;
  subscription_id?: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
  };
  theme?: {
    color?: string;
  };
  handler: (response: RazorpaySuccessResponse) => void | Promise<void>;
  modal?: {
    ondismiss?: () => void;
  };
}

export interface RazorpayInstance {
  open: () => void;
  on?: (event: string, handler: (payload: unknown) => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayInstance;
  }
}

export interface FileTransferRecord {
  id: string;
  title: string;
  message?: string;
  recipientEmail?: string;
  shareToken: string;
  shareUrl: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  storageProvider: 'r2' | 'local';
  uploadStatus: 'uploading' | 'completed' | 'failed';
  expiresAt: string;
  isExpired?: boolean;
  maxDownloads?: number;
  downloadCount: number;
  lastDownloadedAt?: string | null;
  createdAt: string;
}

export interface PublicTransferMeta {
  title: string;
  message: string | null;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  expiresAt: string;
  downloadCount: number;
  maxDownloads: number | null;
  requiresPassword: boolean;
  isExpired: boolean;
  studioName: string;
}

export interface FlipbookRecord {
  id: string;
  galleryId?: string;
  title: string;
  subtitle?: string;
  shareToken: string;
  shareUrl: string;
  status: 'draft' | 'published';
  pageCount: number;
  viewCount: number;
  lastViewedAt?: string | null;
  createdAt: string;
}

export interface PublicFlipbookPageItem {
  order: number;
  title: string;
  url: string;
}

export interface PublicFlipbookPayload {
  title: string;
  subtitle: string | null;
  requiresPassword: boolean;
  pageCount: number;
  viewCount: number;
  studioName: string;
  pages: PublicFlipbookPageItem[];
}
