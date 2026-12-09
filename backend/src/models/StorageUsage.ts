import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IStorageUsage extends Document {
  studioId: mongoose.Types.ObjectId;
  totalQuota: number;
  usedStorage: number;
  reservedStorage: number;
  remainingStorage: number;
  createdAt: Date;
  updatedAt: Date;
}

const StorageUsageSchema = new Schema<IStorageUsage>(
  {
    studioId: { type: Schema.Types.ObjectId, ref: 'Studio', required: true, unique: true, index: true },
    totalQuota: { type: Number, required: true, min: 0, default: 2147483648 },
    usedStorage: { type: Number, required: true, min: 0, default: 0 },
    reservedStorage: { type: Number, required: true, min: 0, default: 0 },
    remainingStorage: { type: Number, required: true, min: 0, default: 2147483648 },
  },
  { timestamps: true }
);

export const StorageUsage: Model<IStorageUsage> =
  mongoose.models.StorageUsage || mongoose.model<IStorageUsage>('StorageUsage', StorageUsageSchema);
