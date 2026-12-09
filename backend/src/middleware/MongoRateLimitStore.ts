import type { ClientRateLimitInfo, Options, Store } from 'express-rate-limit';
import { RateLimitBucket } from '../models/RateLimitBucket';

export class MongoRateLimitStore implements Store {
  private windowMs = 0;
  private indexesReady: Promise<void> | null = null;

  constructor(private readonly namespace: string, initialWindowMs = 0) {
    this.windowMs = initialWindowMs;
  }

  init(options: Options): void {
    this.windowMs = options.windowMs;
  }

  async increment(key: string): Promise<ClientRateLimitInfo> {
    if (this.windowMs <= 0) {
      throw new Error('Rate-limit store must be initialized with a positive windowMs.');
    }
    if (!this.indexesReady) {
      this.indexesReady = RateLimitBucket.init().then(() => undefined).catch((error: unknown) => {
        this.indexesReady = null;
        throw error;
      });
    }
    await this.indexesReady;

    const now = new Date();
    const nextReset = new Date(now.getTime() + this.windowMs);
    const bucket = await RateLimitBucket.findOneAndUpdate(
      { _id: `${this.namespace}:${key}` },
      [
        {
          $set: {
            totalHits: {
              $cond: [
                { $gt: ['$resetTime', now] },
                { $add: [{ $ifNull: ['$totalHits', 0] }, 1] },
                1,
              ],
            },
            resetTime: {
              $cond: [{ $gt: ['$resetTime', now] }, '$resetTime', nextReset],
            },
          },
        },
      ],
      { new: true, upsert: true }
    )
      .lean()
      .exec();

    if (!bucket) {
      throw new Error('Mongo rate-limit counter update returned no bucket.');
    }

    return { totalHits: bucket.totalHits, resetTime: bucket.resetTime };
  }

  async decrement(key: string): Promise<void> {
    await RateLimitBucket.updateOne(
      { _id: `${this.namespace}:${key}`, totalHits: { $gt: 0 } },
      { $inc: { totalHits: -1 } }
    ).exec();
  }

  async resetKey(key: string): Promise<void> {
    await RateLimitBucket.deleteOne({ _id: `${this.namespace}:${key}` }).exec();
  }

  async resetAll(): Promise<void> {
    const escapedNamespace = this.namespace.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    await RateLimitBucket.deleteMany({ _id: { $regex: `^${escapedNamespace}:` } }).exec();
  }
}
