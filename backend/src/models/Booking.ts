import mongoose, { Schema, Document, Model } from 'mongoose';

export type BookingStatus = 'inquiry' | 'confirmed' | 'completed' | 'canceled';

export interface IBooking extends Document {
  studioId: mongoose.Types.ObjectId;
  clientId?: mongoose.Types.ObjectId;
  title: string;
  eventType: string;
  eventDate: Date;
  endDate?: Date;
  location?: string;
  status: BookingStatus;
  amount: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BookingSchema = new Schema<IBooking>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    clientId: { type: Schema.Types.ObjectId, ref: 'Client', index: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    eventType: { type: String, default: 'Shoot', trim: true },
    eventDate: { type: Date, required: true, index: true },
    endDate: { type: Date },
    location: { type: String, trim: true },
    status: {
      type: String,
      enum: ['inquiry', 'confirmed', 'completed', 'canceled'],
      default: 'confirmed',
      index: true,
    },
    amount: { type: Number, default: 0, min: 0 },
    notes: { type: String, default: '' },
  },
  { timestamps: true }
);

export const Booking: Model<IBooking> =
  mongoose.models.Booking || mongoose.model<IBooking>('Booking', BookingSchema);
