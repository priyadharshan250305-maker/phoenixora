import mongoose, { Schema, Document, Model } from 'mongoose';
import { BillingCycle, PlanId } from '../config/plans';

export type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'grace_period' | 'canceled' | 'expired';

export interface IStudio extends Document {
  name: string;
  slug: string;
  ownerId: mongoose.Types.ObjectId;
  supabaseStudioId?: string;
  planId: PlanId;
  billingCycle: BillingCycle;
  subscriptionStatus: SubscriptionStatus;
  razorpayCustomerId?: string;
  razorpaySubscriptionId?: string;
  pendingPlanId?: PlanId;
  pendingBillingCycle?: BillingCycle;
  currentPeriodStart: Date;
  currentPeriodEnd?: Date;
  gracePeriodEnd?: Date;
  cancelAtPeriodEnd: boolean;
  canceledAt?: Date;
  storageUsedBytes: number;
  storageQuotaBytes: number;
  maxGalleries: number;
  whiteLabelEnabled: boolean;
  watermarkText?: string;
  brandColor?: string;
  contactEmail?: string;
  phone?: string;
  address?: string;
  logoUrl?: string;
  invoiceSeq: number;
  eventsInitialized: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const StudioSchema = new Schema<IStudio>(
  {
    name: { type: String, required: true, trim: true, maxlength: 140 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    supabaseStudioId: {
      type: String,
      match: /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      unique: true,
      sparse: true,
    },
    planId: {
      type: String,
      enum: ['free', 'starter', 'professional', 'business'],
      default: 'free',
      index: true,
    },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    subscriptionStatus: {
      type: String,
      enum: ['active', 'trialing', 'past_due', 'grace_period', 'canceled', 'expired'],
      default: 'active',
      index: true,
    },
    razorpayCustomerId: { type: String },
    razorpaySubscriptionId: { type: String, index: true },
    pendingPlanId: { type: String, enum: ['free', 'starter', 'professional', 'business'] },
    pendingBillingCycle: { type: String, enum: ['monthly', 'annual'] },
    currentPeriodStart: { type: Date, default: Date.now },
    currentPeriodEnd: { type: Date },
    gracePeriodEnd: { type: Date },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    canceledAt: { type: Date },
    storageUsedBytes: { type: Number, default: 0, min: 0 },
    storageQuotaBytes: { type: Number, default: 2147483648, min: 0 },
    maxGalleries: { type: Number, default: 2 },
    whiteLabelEnabled: { type: Boolean, default: false },
    watermarkText: { type: String, default: '' },
    brandColor: { type: String, default: '#F59E0B' },
    contactEmail: { type: String },
    phone: { type: String },
    address: { type: String },
    logoUrl: { type: String },
    invoiceSeq: { type: Number, default: 0, min: 0 },
    eventsInitialized: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export const Studio: Model<IStudio> = mongoose.models.Studio || mongoose.model<IStudio>('Studio', StudioSchema);
