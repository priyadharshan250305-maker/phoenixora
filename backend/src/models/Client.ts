import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IClientReminder {
  id: string;
  text: string;
  dueDate?: Date;
  completed: boolean;
}

export interface IClient extends Document {
  studioId: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  address?: string;
  eventType?: string;
  tags: string[];
  notes: string;
  reminders: IClientReminder[];
  totalSpend: number;
  lastInteractionAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const ReminderSchema = new Schema<IClientReminder>(
  {
    id: { type: String, required: true },
    text: { type: String, required: true },
    dueDate: { type: Date },
    completed: { type: Boolean, default: false },
  },
  { _id: false }
);

const ClientSchema = new Schema<IClient>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User' },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    email: { type: String, required: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    company: { type: String, trim: true },
    address: { type: String, trim: true },
    eventType: { type: String, trim: true },
    tags: { type: [String], default: [] },
    notes: { type: String, default: '' },
    reminders: { type: [ReminderSchema], default: [] },
    totalSpend: { type: Number, default: 0, min: 0 },
    lastInteractionAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

ClientSchema.index({ studioId: 1, email: 1 });

export const Client: Model<IClient> = mongoose.models.Client || mongoose.model<IClient>('Client', ClientSchema);
