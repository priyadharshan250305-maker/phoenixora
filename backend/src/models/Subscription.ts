import mongoose, { Schema, Document, Model } from 'mongoose';
import { BillingCycle, PlanId } from '../config/plans';
import { SubscriptionStatus } from './Studio';

export interface ISubscription extends Document {
  studioId: mongoose.Types.ObjectId;
  planId: PlanId;
  razorpaySubscriptionId?: string;
  razorpayCustomerId?: string;
  razorpayPlanId?: string;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  currentPeriodStart: Date;
  currentPeriodEnd?: Date;
  gracePeriodEnd?: Date;
  cancelAtPeriodEnd: boolean;
  canceledAt?: Date;
  pendingPlanId?: PlanId;
  pendingBillingCycle?: BillingCycle;
  createdAt: Date;
  updatedAt: Date;
}

const SubscriptionSchema = new Schema<ISubscription>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, unique: true, index: true },
    planId: {
      type: String,
      enum: ['free', 'starter', 'professional', 'business'],
      default: 'free',
      index: true,
    },
    razorpaySubscriptionId: { type: String, unique: true, sparse: true },
    razorpayCustomerId: { type: String },
    razorpayPlanId: { type: String },
    status: {
      type: String,
      enum: ['active', 'trialing', 'past_due', 'grace_period', 'canceled', 'expired'],
      default: 'active',
      index: true,
    },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    currentPeriodStart: { type: Date, default: Date.now },
    currentPeriodEnd: { type: Date },
    gracePeriodEnd: { type: Date },
    cancelAtPeriodEnd: { type: Boolean, default: false },
    canceledAt: { type: Date },
    pendingPlanId: { type: String, enum: ['free', 'starter', 'professional', 'business'] },
    pendingBillingCycle: { type: String, enum: ['monthly', 'annual'] },
  },
  { timestamps: true }
);

export const Subscription: Model<ISubscription> =
  mongoose.models.Subscription || mongoose.model<ISubscription>('Subscription', SubscriptionSchema);
