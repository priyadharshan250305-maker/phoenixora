import mongoose, { Schema, Document, Model } from 'mongoose';
import { BillingCycle, PlanId } from '../config/plans';

export type PaymentType = 'subscription' | 'invoice';
export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';

export interface IPayment extends Document {
  studioId: mongoose.Types.ObjectId;
  subscriptionId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  invoiceId?: mongoose.Types.ObjectId;
  type: PaymentType;
  planId?: PlanId;
  billingCycle?: BillingCycle;
  amount: number;
  currency: string;
  status: PaymentStatus;
  paymentId?: string;
  paymentMethod?: string;
  razorpayOrderId?: string;
  razorpaySubscriptionId?: string;
  razorpayPaymentId?: string;
  razorpaySignature?: string;
  razorpayEventId?: string;
  invoiceNumber?: string;
  verifiedAt?: Date;
  failureReason?: string;
  rawPayload?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const PaymentSchema = new Schema<IPayment>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    invoiceId: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    type: { type: String, enum: ['subscription', 'invoice'], default: 'subscription', index: true },
    planId: { type: String, enum: ['free', 'starter', 'professional', 'business'] },
    billingCycle: { type: String, enum: ['monthly', 'annual'] },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['created', 'authorized', 'captured', 'failed', 'refunded'],
      default: 'created',
      index: true,
    },
    paymentId: { type: String, index: true },
    paymentMethod: { type: String },
    razorpayOrderId: { type: String, index: true },
    razorpaySubscriptionId: { type: String, index: true },
    razorpayPaymentId: { type: String, index: true },
    razorpaySignature: { type: String },
    razorpayEventId: { type: String, sparse: true, index: true },
    invoiceNumber: { type: String },
    verifiedAt: { type: Date },
    failureReason: { type: String },
    rawPayload: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

PaymentSchema.pre('save', function (next) {
  if (this.razorpayPaymentId && !this.paymentId) {
    this.paymentId = this.razorpayPaymentId;
  } else if (this.paymentId && !this.razorpayPaymentId) {
    this.razorpayPaymentId = this.paymentId;
  }
  next();
});

export const Payment: Model<IPayment> =
  mongoose.models.Payment || mongoose.model<IPayment>('Payment', PaymentSchema);
