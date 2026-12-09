import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IActivityLog extends Document {
  studioId?: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId;
  actorSupabaseId?: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ActivityLogSchema = new Schema<IActivityLog>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', index: true },
    actorSupabaseId: { type: String, index: true },
    actorEmail: { type: String },
    actorRole: { type: String },
    action: { type: String, required: true, index: true },
    resourceType: { type: String, required: true, index: true },
    resourceId: { type: String },
    details: { type: Schema.Types.Mixed },
    ipAddress: { type: String },
    userAgent: { type: String },
  },
  { timestamps: true }
);

export const ActivityLog: Model<IActivityLog> =
  mongoose.models.ActivityLog || mongoose.model<IActivityLog>('ActivityLog', ActivityLogSchema);
