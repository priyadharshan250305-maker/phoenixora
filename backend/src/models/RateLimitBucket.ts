import mongoose, { Document, Model, Schema } from 'mongoose';

export interface IRateLimitBucket extends Document<string> {
  _id: string;
  totalHits: number;
  resetTime: Date;
}

const RateLimitBucketSchema = new Schema<IRateLimitBucket>(
  {
    _id: { type: String, required: true },
    totalHits: { type: Number, required: true, min: 0 },
    resetTime: { type: Date, required: true },
  },
  { versionKey: false, collection: 'rate_limit_buckets' }
);

RateLimitBucketSchema.index({ resetTime: 1 }, { expireAfterSeconds: 0 });

export const RateLimitBucket: Model<IRateLimitBucket> =
  mongoose.models.RateLimitBucket ||
  mongoose.model<IRateLimitBucket>('RateLimitBucket', RateLimitBucketSchema);
