import mongoose, { Schema, Document, Model } from 'mongoose';

export type InvoiceStatus = 'draft' | 'sent' | 'paid' | 'overdue' | 'canceled';
export type InvoicePaymentStatus = 'paid' | 'partially_paid' | 'unpaid';

export interface IInvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface IInvoiceStudioDetails {
  studioName: string;
  logoUrl?: string;
  address?: string;
  phone?: string;
  email?: string;
}

export interface IInvoiceCustomerDetails {
  name: string;
  phone?: string;
  address?: string;
  email?: string;
}

export interface IInvoice extends Document {
  studioId: mongoose.Types.ObjectId;
  clientId?: mongoose.Types.ObjectId;
  bookingId?: mongoose.Types.ObjectId;
  invoiceNumber: string;
  studioDetails?: IInvoiceStudioDetails;
  customerDetails?: IInvoiceCustomerDetails;
  eventId?: mongoose.Types.ObjectId;
  eventName?: string;
  invoiceDate: Date;
  eventDate?: Date;
  serviceDescription: string;
  items: IInvoiceItem[];
  subtotal: number;
  gstPercent: number;
  tax: number;
  total: number;
  totalAmount: number;
  advanceAmount: number;
  balanceAmount: number;
  currency: string;
  status: InvoiceStatus;
  paymentStatus: InvoicePaymentStatus;
  paymentMethod?: string;
  paymentTerms?: string;
  dueDate?: Date;
  paidAt?: Date;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const InvoiceItemSchema = new Schema<IInvoiceItem>(
  {
    description: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const InvoiceStudioDetailsSchema = new Schema<IInvoiceStudioDetails>(
  {
    studioName: { type: String, required: true, trim: true },
    logoUrl: { type: String },
    address: { type: String },
    phone: { type: String },
    email: { type: String },
  },
  { _id: false }
);

const InvoiceCustomerDetailsSchema = new Schema<IInvoiceCustomerDetails>(
  {
    name: { type: String, required: true, trim: true },
    phone: { type: String },
    address: { type: String },
    email: { type: String },
  },
  { _id: false }
);

const InvoiceSchema = new Schema<IInvoice>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', index: true },
    bookingId: { type: Schema.Types.ObjectId, ref: 'Booking' },
    invoiceNumber: { type: String, required: true, trim: true },
    studioDetails: { type: InvoiceStudioDetailsSchema },
    customerDetails: { type: InvoiceCustomerDetailsSchema },
    eventId: { type: Schema.Types.ObjectId, ref: 'Event' },
    eventName: { type: String, trim: true },
    invoiceDate: { type: Date, default: Date.now },
    eventDate: { type: Date },
    serviceDescription: { type: String, default: '' },
    items: { type: [InvoiceItemSchema], default: [] },
    subtotal: { type: Number, required: true, min: 0 },
    gstPercent: { type: Number, default: 0, min: 0, max: 100 },
    tax: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    totalAmount: { type: Number, min: 0 },
    advanceAmount: { type: Number, default: 0, min: 0 },
    balanceAmount: { type: Number, default: 0, min: 0 },
    currency: { type: String, default: 'INR' },
    status: {
      type: String,
      enum: ['draft', 'sent', 'paid', 'overdue', 'canceled'],
      default: 'sent',
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ['paid', 'partially_paid', 'unpaid'],
      default: 'unpaid',
      index: true,
    },
    paymentMethod: { type: String, trim: true },
    paymentTerms: { type: String, default: '' },
    dueDate: { type: Date },
    paidAt: { type: Date },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

InvoiceSchema.index({ studioId: 1, invoiceNumber: 1 }, { unique: true });
InvoiceSchema.index({ studioId: 1, invoiceDate: -1 });
InvoiceSchema.index({ studioId: 1, paymentStatus: 1 });

export const Invoice: Model<IInvoice> =
  mongoose.models.Invoice || mongoose.model<IInvoice>('Invoice', InvoiceSchema);
