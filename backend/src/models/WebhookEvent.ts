import mongoose, { Schema, Document, Model } from 'mongoose';

export type WebhookEventStatus = 'processed' | 'ignored';

export interface IWebhookEvent extends Document {
  eventId: string;
  eventType: string;
  payloadHash: string;
  status: WebhookEventStatus;
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WebhookEventSchema = new Schema<IWebhookEvent>(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    eventType: { type: String, required: true, index: true },
    payloadHash: { type: String, required: true },
    status: { type: String, enum: ['processed', 'ignored'], default: 'processed' },
    processedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const WebhookEvent: Model<IWebhookEvent> =
  mongoose.models.WebhookEvent || mongoose.model<IWebhookEvent>('WebhookEvent', WebhookEventSchema);
