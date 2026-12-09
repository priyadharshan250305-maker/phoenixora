import mongoose, { Schema, Document, Model } from 'mongoose';

export type NotificationType =
  | 'selection_submitted'
  | 'gallery_viewed'
  | 'comment_added'
  | 'payment_received'
  | 'booking_reminder'
  | 'contact_inquiry'
  | 'system';

export interface INotification extends Document {
  studioId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
  metadata?: Record<string, unknown>;
  isRead: boolean;
  readAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    type: {
      type: String,
      enum: [
        'selection_submitted',
        'gallery_viewed',
        'comment_added',
        'payment_received',
        'booking_reminder',
        'contact_inquiry',
        'system',
      ],
      default: 'system',
    },
    title: { type: String, required: true, trim: true },
    message: { type: String, required: true, trim: true },
    link: { type: String },
    metadata: { type: Schema.Types.Mixed },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date },
  },
  { timestamps: true }
);

export const Notification: Model<INotification> =
  mongoose.models.Notification || mongoose.model<INotification>('Notification', NotificationSchema);
