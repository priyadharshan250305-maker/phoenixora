import archiver from 'archiver';
import { Response } from 'express';
import mongoose from 'mongoose';
import { Gallery, IPhoto, Photo, StorageUsage, Studio, SystemConfig } from '../models';
import { getObjectBufferForZip } from './storage';

export function buildGalleryPhotoFilter(
  galleryId: mongoose.Types.ObjectId | string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const oid = new mongoose.Types.ObjectId(String(galleryId));
  return {
    ...extra,
    $or: [{ galleryId: oid }, { galleryIds: oid }],
  };
}

export async function syncGalleryStats(galleryId?: mongoose.Types.ObjectId | string | null): Promise<void> {
  if (!galleryId) return;
  const oid = new mongoose.Types.ObjectId(String(galleryId));

  const agg = await Photo.aggregate([
    {
      $match: {
        uploadStatus: 'completed',
        $or: [{ galleryId: oid }, { galleryIds: oid }],
      },
    },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        bytes: { $sum: '$sizeBytes' },
        ids: { $push: '$_id' },
      },
    },
  ]);

  const count = agg[0]?.count || 0;
  const bytes = agg[0]?.bytes || 0;
  const ids: mongoose.Types.ObjectId[] = agg[0]?.ids || [];

  const gallery = await Gallery.findById(oid);
  if (!gallery) return;

  gallery.photoCount = count;
  gallery.totalSizeBytes = bytes;

  const coverInGallery =
    gallery.coverPhotoId && ids.some((id) => String(id) === String(gallery.coverPhotoId));
  if (!coverInGallery) {
    gallery.coverPhotoId = ids[0] || undefined;
  }

  await gallery.save();
}

export async function syncStudioStorage(studioId: mongoose.Types.ObjectId | string): Promise<number> {
  const oid = new mongoose.Types.ObjectId(String(studioId));
  const agg = await Photo.aggregate([
    { $match: { studioId: oid, uploadStatus: 'completed' } },
    { $group: { _id: null, bytes: { $sum: '$sizeBytes' } } },
  ]);
  const bytes = agg[0]?.bytes || 0;
  const studio = await Studio.findByIdAndUpdate(oid, { storageUsedBytes: bytes }, { new: true }).lean();
  if (studio) {
    await StorageUsage.findOneAndUpdate(
      { studioId: oid },
      [
        {
          $set: {
            totalQuota: { $ifNull: ['$totalQuota', studio.storageQuotaBytes || 2147483648] },
            usedStorage: bytes,
            reservedStorage: { $ifNull: ['$reservedStorage', 0] },
            remainingStorage: {
              $max: [
                0,
                {
                  $subtract: [
                    { $ifNull: ['$totalQuota', studio.storageQuotaBytes || 2147483648] },
                    { $add: [bytes, { $ifNull: ['$reservedStorage', 0] }] },
                  ],
                },
              ],
            },
          },
        },
      ],
      { upsert: true }
    );
  }
  return bytes;
}

export async function nextSubmissionReference(): Promise<string> {
  const updated = await SystemConfig.findOneAndUpdate(
    { key: 'submission_seq' },
    {
      $inc: { 'value.seq': 1 },
      $setOnInsert: { description: 'Atomic counter for PNX-SEL-XXXX submission references' },
    },
    { upsert: true, new: true }
  ).lean();

  const seq = Number((updated?.value as { seq?: number } | undefined)?.seq || 1);
  return `PNX-SEL-${String(seq).padStart(4, '0')}`;
}

export async function streamPhotosAsZip(
  res: Response,
  photos: IPhoto[],
  zipFilename: string
): Promise<void> {
  const safeName = zipFilename.replace(/[^a-zA-Z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);

  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('error', (err) => {
    console.error('[ZIP] Archive error:', err);
    if (!res.headersSent) res.status(500).end();
  });
  archive.pipe(res);

  const usedNames = new Set<string>();
  for (const photo of photos) {
    const stream = await getObjectBufferForZip(photo.storageProvider, photo.storageKey);
    if (!stream) continue;
    let entryName = photo.originalFilename || photo.filename;
    if (usedNames.has(entryName)) {
      entryName = `${String(photo._id).slice(-5)}-${entryName}`;
    }
    usedNames.add(entryName);
    archive.append(stream as unknown as import('stream').Readable, { name: entryName });
  }

  await archive.finalize();
}
