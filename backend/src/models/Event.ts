import mongoose, { Schema, Document, Model } from 'mongoose';

export type EventStatus = 'active' | 'inactive';

export interface IEvent extends Document {
  studioId: mongoose.Types.ObjectId;
  eventName: string;
  description: string;
  price?: number;
  status: EventStatus;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const EventSchema = new Schema<IEvent>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    eventName: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', trim: true, maxlength: 1000 },
    price: { type: Number, min: 0 },
    status: {
      type: String,
      enum: ['active', 'inactive'],
      default: 'active',
      index: true,
    },
    isDefault: { type: Boolean, default: false },
  },
  { timestamps: true }
);

EventSchema.index({ studioId: 1, eventName: 1 }, { unique: true });
EventSchema.index({ studioId: 1, status: 1 });

export const Event: Model<IEvent> = mongoose.models.Event || mongoose.model<IEvent>('Event', EventSchema);
