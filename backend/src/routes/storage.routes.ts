import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { FileModel, Folder, Gallery, Photo, Studio } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { storageLimiter } from '../middleware/rateLimiter';
import { getPlanDefinition } from '../config/plans';
import { isR2Configured, isS3Configured } from '../config/env';
import { getPresignedReadUrl } from '../services/storage';
import { ensureStorageUsage } from '../services/storageUsage';
import {
  completeStudioUpload,
  deleteStudioStoredFile,
  initiateStudioUpload,
} from '../services/storageFiles';
import { recordActivity } from '../services/activity';

const router = Router();
router.use(storageLimiter, requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

router.get(
  '/usage',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const usage = await ensureStorageUsage(studioId);
    const percentUsed =
      usage.totalQuota > 0
        ? Math.min(100, Number(((usage.usedStorage / usage.totalQuota) * 100).toFixed(2)))
        : 0;
    const provider = isS3Configured ? 'aws-s3' : isR2Configured ? 'cloudflare-r2' : 'local-fallback';

    res.json({
      success: true,
      totalQuota: usage.totalQuota,
      usedStorage: usage.usedStorage,
      reservedStorage: usage.reservedStorage,
      remainingStorage: usage.remainingStorage,
      percentUsed,
      provider,
      usage: {
        studioId: String(usage.studioId),
        totalQuota: usage.totalQuota,
        usedStorage: usage.usedStorage,
        reservedStorage: usage.reservedStorage,
        remainingStorage: usage.remainingStorage,
        percentUsed,
        provider,
        updatedAt: usage.updatedAt,
      },
    });
  })
);

router.post(
  '/upload-url',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        filename: z.string().min(1).max(255),
        mimeType: z.string().optional().default(''),
        sizeBytes: z.number().int().positive(),
        galleryId: z.string().optional().nullable(),
        folderId: z.string().optional().nullable(),
        multipart: z.boolean().optional().default(false),
        partCount: z.number().int().min(1).max(100).optional(),
      })
      .parse(req.body);

    const initiated = await initiateStudioUpload({
      studioId,
      userId: req.user!._id,
      filename: body.filename,
      mimeType: body.mimeType,
      sizeBytes: body.sizeBytes,
      galleryId: body.galleryId,
      folderId: body.folderId,
      multipart: body.multipart,
      partCount: body.partCount,
    });

    res.status(201).json({
      success: true,
      fileId: String(initiated.file._id),
      photoId: String(initiated.photo._id),
      multipart: initiated.multipart,
      provider: initiated.provider,
      storageKey: initiated.storageKey,
      ...(initiated.multipart
        ? {
            uploadId: initiated.uploadId,
            parts: initiated.parts,
            expiresInSeconds: 3600,
          }
        : {
            uploadUrl: initiated.uploadUrl,
            method: initiated.method,
            headers: initiated.headers,
            expiresInSeconds: 900,
          }),
    });
  })
);

router.post(
  '/complete-upload',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        fileId: z.string().optional(),
        photoId: z.string().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
        uploadId: z.string().optional(),
        parts: z
          .array(
            z.object({
              partNumber: z.number().int().positive(),
              etag: z.string().optional(),
            })
          )
          .optional(),
      })
      .parse(req.body || {});

    const completed = await completeStudioUpload({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      fileId: body.fileId,
      photoId: body.photoId,
      width: body.width,
      height: body.height,
      uploadId: body.uploadId,
      parts: body.parts,
    });

    res.json({
      success: true,
      file: completed.file
        ? { ...completed.file.toObject(), id: String(completed.file._id) }
        : undefined,
      photo: completed.photo
        ? { ...completed.photo.toObject(), id: String(completed.photo._id), url: completed.url }
        : undefined,
      url: completed.url,
      storageUsage: completed.storageUsage,
    });
  })
);

router.get(
  '/download-url',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const fileId = typeof req.query.fileId === 'string' ? req.query.fileId : undefined;
    const photoId = typeof req.query.photoId === 'string' ? req.query.photoId : undefined;
    if (!fileId && !photoId) {
      throw new AppError('fileId or photoId query parameter is required.', 400, 'MISSING_FILE_ID');
    }

    let file = fileId && mongoose.isValidObjectId(fileId)
      ? await FileModel.findOne({ _id: fileId, studioId })
      : null;
    let photo = photoId && mongoose.isValidObjectId(photoId)
      ? await Photo.findOne({ _id: photoId, studioId })
      : file?.photoId
        ? await Photo.findOne({ _id: file.photoId, studioId })
        : null;

    if (!file && photo) {
      file = await FileModel.findOne({ photoId: photo._id, studioId });
    }
    if (!file && !photo) {
      throw new AppError('File not found.', 404, 'FILE_NOT_FOUND');
    }

    const thumbKey = photo?.thumbnailKey || file?.thumbnailKey;
    const variant = req.query.variant === 'thumb' && thumbKey ? 'thumb' : 'original';
    const key = variant === 'thumb' && thumbKey ? thumbKey : (photo?.storageKey || file!.storageKey);
    const downloadFilename =
      req.query.download === '1' ? (photo?.originalFilename || file?.originalFilename) : undefined;
    const provider = photo?.storageProvider || file!.storageProvider;

    const url = await getPresignedReadUrl({
      photoId: String(photo?._id || file!._id),
      provider,
      storageKey: key,
      variant,
      downloadFilename,
      expiresInSeconds: 300,
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'storage.download_url_issued',
      resourceType: 'File',
      resourceId: String(file?._id || photo!._id),
      details: { variant, download: req.query.download === '1' },
    });

    res.json({ success: true, url, expiresInSeconds: 300 });
  })
);

router.delete(
  '/files/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const storageUsage = await deleteStudioStoredFile({
      studioId,
      targetId: req.params.id,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
    });

    res.json({
      success: true,
      message: 'File deleted.',
      storageUsage,
    });
  })
);

router.get(
  '/summary',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const studio = await Studio.findById(studioId).lean();
    if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');

    const objectStudioId = new mongoose.Types.ObjectId(studioId);
    const [usage, breakdown, totalPhotos, totalFolders, totalGalleries, galleryAgg, recentPhotos] =
      await Promise.all([
        ensureStorageUsage(studioId),
        Photo.aggregate([
          { $match: { studioId: objectStudioId, uploadStatus: 'completed' } },
          {
            $group: {
              _id: '$fileType',
              count: { $sum: 1 },
              bytes: { $sum: '$sizeBytes' },
            },
          },
        ]),
        Photo.countDocuments({ studioId, uploadStatus: 'completed' }),
        Folder.countDocuments({ studioId }),
        Gallery.countDocuments({ studioId }),
        Photo.aggregate([
          {
            $match: {
              studioId: objectStudioId,
              uploadStatus: 'completed',
              $or: [{ galleryId: { $ne: null } }, { 'galleryIds.0': { $exists: true } }],
            },
          },
          {
            $project: {
              sizeBytes: 1,
              allGalleries: {
                $setUnion: [
                  { $ifNull: ['$galleryIds', []] },
                  { $cond: [{ $ifNull: ['$galleryId', false] }, ['$galleryId'], []] },
                ],
              },
            },
          },
          { $unwind: '$allGalleries' },
          { $group: { _id: '$allGalleries', photoCount: { $sum: 1 }, usedBytes: { $sum: '$sizeBytes' } } },
          { $sort: { usedBytes: -1 } },
        ]),
        Photo.find({ studioId, uploadStatus: 'completed' }).sort({ createdAt: -1 }).limit(8).lean(),
      ]);

    const galleryIds = galleryAgg.map((g) => g._id);
    const galleryDocs = await Gallery.find({ _id: { $in: galleryIds } }).select('title').lean();
    const titleMap = new Map(galleryDocs.map((g) => [String(g._id), g.title]));

    const byGallery = galleryAgg.map((g) => ({
      galleryId: String(g._id),
      galleryTitle: titleMap.get(String(g._id)) || 'Untitled Gallery',
      photoCount: g.photoCount,
      usedBytes: g.usedBytes,
    }));

    const recentUploads = await Promise.all(
      recentPhotos.map(async (p) => ({
        ...p,
        id: String(p._id),
        thumbnailUrl: await getPresignedReadUrl({
          photoId: String(p._id),
          provider: p.storageProvider,
          storageKey: p.thumbnailKey || p.storageKey,
          variant: p.thumbnailKey ? 'thumb' : 'original',
        }),
      }))
    );

    const plan = getPlanDefinition(studio.planId);
    const quotaBytes = usage.totalQuota || studio.storageQuotaBytes || plan.storageQuotaBytes;
    const usedBytes = usage.usedStorage ?? studio.storageUsedBytes ?? 0;
    const reservedStorage = usage.reservedStorage || 0;
    const remainingBytes = Math.max(0, quotaBytes - usedBytes - reservedStorage);
    const percentUsed = quotaBytes > 0 ? Math.min(100, Number(((usedBytes / quotaBytes) * 100).toFixed(2))) : 0;

    const usedGb = Number((usedBytes / (1024 * 1024 * 1024)).toFixed(3));
    const months = ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const consumptionTrend = months.map((label, idx) => ({
      label,
      usedGb: Number(((usedGb || 0.12) * ((idx + 1) / months.length)).toFixed(2)),
    }));

    res.json({
      success: true,
      storage: {
        provider: isS3Configured ? 'aws-s3' : isR2Configured ? 'cloudflare-r2' : 'local-fallback',
        usedBytes,
        quotaBytes,
        reservedStorage,
        remainingBytes,
        percentUsed,
        totalPhotos,
        totalFolders,
        totalGalleries,
        maxGalleries: studio.maxGalleries,
        byGallery,
        recentUploads,
        consumptionTrend,
        breakdown: {
          image: breakdown.find((b) => b._id === 'image') || { count: 0, bytes: 0 },
          raw: breakdown.find((b) => b._id === 'raw') || { count: 0, bytes: 0 },
        },
      },
    });
  })
);

export default router;
