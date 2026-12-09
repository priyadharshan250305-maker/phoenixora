import mongoose, { Schema, Document, Model } from 'mongoose';
import { BillingCycle, PlanId } from '../config/plans';

export type PlatformInvoicePaymentStatus = 'unpaid' | 'partially_paid' | 'paid' | 'overdue';

export interface IPlatformInvoice extends Document {
  invoiceNumber: string;
  studioId?: mongoose.Types.ObjectId;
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
  invoiceDate: Date;
  dueDate?: Date;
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
  currency: string;
  paymentStatus: PlatformInvoicePaymentStatus;
  paymentMethod?: string;
  paymentReference?: string;
  paidAt?: Date;
  notes: string;
  createdBy?: mongoose.Types.ObjectId;
  createdBySupabaseId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PlatformInvoiceSchema = new Schema<IPlatformInvoice>(
  {
    invoiceNumber: { type: String, required: true, unique: true, trim: true, index: true },
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', index: true },
    businessDetails: {
      companyName: { type: String, required: true, default: 'PHOENIXORA' },
      address: { type: String, default: '' },
      gstin: { type: String, default: '' },
      email: { type: String, default: '' },
      phone: { type: String, default: '' },
    },
    customerDetails: {
      studioName: { type: String, required: true, trim: true },
      ownerName: { type: String, default: '' },
      email: { type: String, required: true, lowercase: true, trim: true },
      billingAddress: { type: String, default: '' },
      gstin: { type: String, default: '' },
    },
    invoiceDate: { type: Date, default: Date.now, index: true },
    dueDate: { type: Date },
    planId: {
      type: String,
      enum: ['free', 'starter', 'professional', 'business'],
      required: true,
    },
    billingCycle: { type: String, enum: ['monthly', 'annual'], default: 'monthly' },
    subscriptionPeriod: { type: String, default: '' },
    planAmount: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    taxRate: { type: Number, default: 0, min: 0, max: 100 },
    taxAmount: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    amountPaid: { type: Number, default: 0, min: 0 },
    balanceDue: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR' },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'partially_paid', 'paid', 'overdue'],
      default: 'unpaid',
      index: true,
    },
    paymentMethod: { type: String },
    paymentReference: { type: String },
    paidAt: { type: Date },
    notes: { type: String, default: '' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    createdBySupabaseId: { type: String },
  },
  { timestamps: true }
);

PlatformInvoiceSchema.index({ paymentStatus: 1, invoiceDate: -1 });

export const PlatformInvoice: Model<IPlatformInvoice> =
  mongoose.models.PlatformInvoice || mongoose.model<IPlatformInvoice>('PlatformInvoice', PlatformInvoiceSchema);
