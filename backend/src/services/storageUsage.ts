import mongoose from 'mongoose';
import { CANONICAL_PLANS, getPlanDefinition } from '../config/plans';
import { AppError } from '../middleware/errorHandler';
import { IStorageUsage, Photo, StorageUsage, Studio, Subscription } from '../models';

/**
 * Ensures a StorageUsage record exists for the given studio, initializing it
 * from the studio's current quota and used storage if missing.
 */
export async function ensureStorageUsage(studioId: mongoose.Types.ObjectId | string): Promise<IStorageUsage> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const existing = await StorageUsage.findOne({ studioId: oid });
  if (existing) {
    return existing;
  }

  const studio = await Studio.findById(oid).lean();
  if (!studio) {
    throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
  }

  const plan = getPlanDefinition(studio.planId);
  const totalQuota = Math.max(0, studio.storageQuotaBytes || plan.storageQuotaBytes || CANONICAL_PLANS.free.storageQuotaBytes);
  const usedStorage = Math.max(0, studio.storageUsedBytes || 0);
  const remainingStorage = Math.max(0, totalQuota - usedStorage);

  try {
    return await StorageUsage.findOneAndUpdate(
      { studioId: oid },
      {
        $setOnInsert: {
          studioId: oid,
          totalQuota,
          usedStorage,
          reservedStorage: 0,
          remainingStorage,
        },
      },
      { upsert: true, new: true }
    );
  } catch (err: unknown) {
    // Handle concurrent first-time initialization race
    const mongoErr = err as { code?: number };
    if (mongoErr?.code === 11000) {
      const retry = await StorageUsage.findOne({ studioId: oid });
      if (retry) return retry;
    }
    throw err;
  }
}

/**
 * Verifies the studio's subscription is eligible to upload media.
 * Transitions lapsed grace-period or canceled-past-period subscriptions to expired (402).
 */
export async function verifyActiveSubscriptionForStorage(studioId: mongoose.Types.ObjectId | string): Promise<void> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const [studio, sub] = await Promise.all([
    Studio.findById(oid),
    Subscription.findOne({ studioId: oid }),
  ]);

  if (!studio) {
    throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
  }

  const now = new Date();
  const status = sub?.status || studio.subscriptionStatus;
  const planId = sub?.planId || studio.planId;
  const gracePeriodEnd = sub?.gracePeriodEnd || studio.gracePeriodEnd;
  const currentPeriodEnd = sub?.currentPeriodEnd || studio.currentPeriodEnd;

  if (status === 'expired') {
    throw new AppError(
      'Your subscription has expired. Renew your plan to upload new media.',
      402,
      'SUBSCRIPTION_EXPIRED'
    );
  }

  if (status === 'trialing' && currentPeriodEnd && currentPeriodEnd <= now) {
    studio.subscriptionStatus = 'expired';
    await studio.save();
    if (sub) {
      sub.status = 'expired';
      await sub.save();
    }
    throw new AppError(
      'Your 10-day free trial has expired. Choose a paid plan to continue uploading media.',
      402,
      'SUBSCRIPTION_EXPIRED'
    );
  }

  if (planId !== 'free') {
    const graceLapsed = status === 'grace_period' && gracePeriodEnd && gracePeriodEnd <= now;
    const canceledLapsed = status === 'canceled' && currentPeriodEnd && currentPeriodEnd <= now;
    const pastDueLapsed = status === 'past_due' && gracePeriodEnd && gracePeriodEnd <= now;
    const periodLapsedBeyondGrace =
      status === 'active' &&
      currentPeriodEnd &&
      currentPeriodEnd.getTime() + 7 * 24 * 60 * 60 * 1000 <= now.getTime();

    if (graceLapsed || canceledLapsed || pastDueLapsed || periodLapsedBeyondGrace) {
      studio.subscriptionStatus = 'expired';
      await studio.save();
      if (sub) {
        sub.status = 'expired';
        await sub.save();
      }
      throw new AppError(
        'Your subscription grace period has ended. Renew your plan to upload new media.',
        402,
        'SUBSCRIPTION_EXPIRED'
      );
    }
  }
}

/**
 * Atomically reserves incomingBytes in StorageUsage so concurrent uploads cannot exceed quota.
 */
export async function reserveStorageAtomically(
  studioId: mongoose.Types.ObjectId | string,
  incomingBytes: number
): Promise<IStorageUsage> {
  if (!Number.isFinite(incomingBytes) || incomingBytes <= 0) {
    throw new AppError('Incoming file size must be positive.', 400, 'INVALID_FILE_SIZE');
  }

  await verifyActiveSubscriptionForStorage(studioId);
  await ensureStorageUsage(studioId);

  const oid = new mongoose.Types.ObjectId(String(studioId));
  const updated = await StorageUsage.findOneAndUpdate(
    {
      studioId: oid,
      $expr: {
        $lte: [{ $add: ['$usedStorage', '$reservedStorage', incomingBytes] }, '$totalQuota'],
      },
    },
    {
      $inc: {
        reservedStorage: incomingBytes,
        remainingStorage: -incomingBytes,
      },
    },
    { new: true }
  );

  if (!updated) {
    const current = await StorageUsage.findOne({ studioId: oid }).lean();
    const used = (current?.usedStorage || 0) + (current?.reservedStorage || 0);
    const quota = current?.totalQuota || 0;
    throw new AppError(
      `Storage quota exceeded (${used + incomingBytes} > ${quota} bytes). Upgrade your plan or free up space.`,
      413,
      'STORAGE_QUOTA_EXCEEDED'
    );
  }

  if (updated.remainingStorage < 0) {
    updated.remainingStorage = Math.max(0, updated.totalQuota - updated.usedStorage - updated.reservedStorage);
    await updated.save();
  }

  return updated;
}

/**
 * Atomically converts a pending reservation into committed usedStorage and syncs Studio.storageUsedBytes.
 */
export async function commitStorageReservation(
  studioId: mongoose.Types.ObjectId | string,
  reservedBytes: number,
  actualBytes: number
): Promise<IStorageUsage> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const safeReserved = Math.max(0, reservedBytes);
  const safeActual = Math.max(0, actualBytes);

  await ensureStorageUsage(oid);

  // If actual file turned out larger than reserved, verify delta fits in quota before committing
  if (safeActual > safeReserved) {
    const updated = await StorageUsage.findOneAndUpdate(
      {
        studioId: oid,
        $expr: {
          $lte: [
            {
              $add: [
                '$usedStorage',
                { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
                safeActual,
              ],
            },
            '$totalQuota',
          ],
        },
      },
      [
        {
          $set: {
            usedStorage: { $add: ['$usedStorage', safeActual] },
            reservedStorage: { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
            remainingStorage: {
              $max: [
                0,
                {
                  $subtract: [
                    '$totalQuota',
                    {
                      $add: [
                        '$usedStorage',
                        safeActual,
                        { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        },
      ],
      { new: true }
    );

    if (!updated) {
      await releaseStorageReservation(oid, safeReserved);
      throw new AppError(
        'Uploaded file exceeds your remaining storage quota.',
        413,
        'STORAGE_QUOTA_EXCEEDED'
      );
    }

    await Studio.findByIdAndUpdate(oid, { storageUsedBytes: updated.usedStorage });
    return updated;
  }

  const updated = await StorageUsage.findOneAndUpdate(
    { studioId: oid },
    [
      {
        $set: {
          usedStorage: { $add: ['$usedStorage', safeActual] },
          reservedStorage: { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
          remainingStorage: {
            $max: [
              0,
              {
                $subtract: [
                  '$totalQuota',
                  {
                    $add: [
                      '$usedStorage',
                      safeActual,
                      { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    ],
    { new: true }
  );

  if (!updated) {
    throw new AppError('Storage usage record not found.', 404, 'STORAGE_USAGE_NOT_FOUND');
  }

  await Studio.findByIdAndUpdate(oid, { storageUsedBytes: updated.usedStorage });
  return updated;
}

/**
 * Releases a pending storage reservation without modifying usedStorage.
 */
export async function releaseStorageReservation(
  studioId: mongoose.Types.ObjectId | string,
  reservedBytes: number
): Promise<IStorageUsage | null> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const safeReserved = Math.max(0, reservedBytes);
  if (safeReserved === 0) {
    return StorageUsage.findOne({ studioId: oid });
  }

  return StorageUsage.findOneAndUpdate(
    { studioId: oid },
    [
      {
        $set: {
          reservedStorage: { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
          remainingStorage: {
            $max: [
              0,
              {
                $subtract: [
                  '$totalQuota',
                  {
                    $add: [
                      '$usedStorage',
                      { $max: [0, { $subtract: ['$reservedStorage', safeReserved] }] },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    ],
    { new: true }
  );
}

/**
 * Atomically decrements usedStorage upon file deletion and keeps Studio.storageUsedBytes synced.
 */
export async function decrementUsedStorage(
  studioId: mongoose.Types.ObjectId | string,
  freedBytes: number
): Promise<IStorageUsage> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const safeFreed = Math.max(0, freedBytes);
  await ensureStorageUsage(oid);

  const updated = await StorageUsage.findOneAndUpdate(
    { studioId: oid },
    [
      {
        $set: {
          usedStorage: { $max: [0, { $subtract: ['$usedStorage', safeFreed] }] },
          remainingStorage: {
            $max: [
              0,
              {
                $subtract: [
                  '$totalQuota',
                  {
                    $add: [
                      { $max: [0, { $subtract: ['$usedStorage', safeFreed] }] },
                      '$reservedStorage',
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
    ],
    { new: true }
  );

  if (!updated) {
    throw new AppError('Storage usage record not found.', 404, 'STORAGE_USAGE_NOT_FOUND');
  }

  await Studio.findByIdAndUpdate(oid, { storageUsedBytes: updated.usedStorage });
  return updated;
}

/**
 * Updates StorageUsage.totalQuota when a studio upgrades, downgrades, or has quota overridden.
 */
export async function syncStorageUsageQuota(
  studioId: mongoose.Types.ObjectId | string,
  newTotalQuota: number
): Promise<IStorageUsage> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const quota = Math.max(0, newTotalQuota);
  await ensureStorageUsage(oid);

  const updated = await StorageUsage.findOneAndUpdate(
    { studioId: oid },
    [
      {
        $set: {
          totalQuota: quota,
          remainingStorage: {
            $max: [0, { $subtract: [quota, { $add: ['$usedStorage', '$reservedStorage'] }] }],
          },
        },
      },
    ],
    { new: true }
  );

  if (!updated) {
    throw new AppError('Storage usage record not found.', 404, 'STORAGE_USAGE_NOT_FOUND');
  }
  return updated;
}

/**
 * Recalculates usedStorage from completed Photo records while preserving reservedStorage.
 */
export async function recalculateStorageUsage(studioId: mongoose.Types.ObjectId | string): Promise<IStorageUsage> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  await ensureStorageUsage(oid);

  const agg = await Photo.aggregate([
    { $match: { studioId: oid, uploadStatus: 'completed' } },
    { $group: { _id: null, bytes: { $sum: '$sizeBytes' } } },
  ]);
  const usedBytes = Math.max(0, Number(agg[0]?.bytes || 0));

  const updated = await StorageUsage.findOneAndUpdate(
    { studioId: oid },
    [
      {
        $set: {
          usedStorage: usedBytes,
          remainingStorage: {
            $max: [0, { $subtract: ['$totalQuota', { $add: [usedBytes, '$reservedStorage'] }] }],
          },
        },
      },
    ],
    { new: true }
  );

  await Studio.findByIdAndUpdate(oid, { storageUsedBytes: usedBytes });
  return updated!;
}
