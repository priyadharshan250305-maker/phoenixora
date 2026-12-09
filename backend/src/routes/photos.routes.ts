import express, { Router } from 'express';
import mongoose from 'mongoose';
import { existsSync } from 'fs';
import { z } from 'zod';
import { Comment, Favorite, FileModel, Gallery, Photo } from '../models';
import { AuthenticatedRequest, optionalAuth, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { storageLimiter } from '../middleware/rateLimiter';
import {
  deleteStorageObject,
  getLocalFilePath,
  getPresignedReadUrl,
  saveLocalUploadChunk,
  verifyLocalAccessToken,
} from '../services/storage';
import {
  completeStudioUpload,
  deleteStudioStoredFile,
  initiateStudioUpload,
} from '../services/storageFiles';
import { recalculateStorageUsage } from '../services/storageUsage';
import {
  buildGalleryPhotoFilter,
  streamPhotosAsZip,
  syncGalleryStats,
} from '../services/gallerySync';

const router = Router();

// List / Search / Filter / Sort photos
router.get(
  '/',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const filter: Record<string, unknown> = { studioId, uploadStatus: 'completed' };

    if (req.query.folderId === 'root') filter.folderId = null;
    else if (req.query.folderId) filter.folderId = req.query.folderId;

    if (typeof req.query.galleryId === 'string' && mongoose.isValidObjectId(req.query.galleryId)) {
      Object.assign(filter, buildGalleryPhotoFilter(req.query.galleryId));
    }
    if (req.query.type === 'image' || req.query.type === 'raw') filter.fileType = req.query.type;
    if (typeof req.query.search === 'string' && req.query.search.trim()) {
      filter.filename = { $regex: req.query.search.trim(), $options: 'i' };
    }

    let sortObj: Record<string, 1 | -1> = { createdAt: -1 };
    if (req.query.sort === 'oldest') sortObj = { createdAt: 1 };
    else if (req.query.sort === 'name_asc') sortObj = { filename: 1 };
    else if (req.query.sort === 'name_desc') sortObj = { filename: -1 };
    else if (req.query.sort === 'size_desc') sortObj = { sizeBytes: -1 };
    else if (req.query.sort === 'size_asc') sortObj = { sizeBytes: 1 };

    const photos = await Photo.find(filter).sort(sortObj).limit(500).lean();

    const enriched = await Promise.all(
      photos.map(async (p) => {
        const previewKey = p.thumbnailKey || p.storageKey;
        const thumbnailUrl = await getPresignedReadUrl({
          photoId: String(p._id),
          provider: p.storageProvider,
          storageKey: previewKey,
          variant: p.thumbnailKey ? 'thumb' : 'original',
        });
        return {
          ...p,
          id: String(p._id),
          thumbnailUrl,
        };
      })
    );

    res.json({ success: true, photos: enriched });
  })
);

// Presign upload (single PUT or multipart/resumable)
router.post(
  '/presign',
  storageLimiter,
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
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

    if (initiated.multipart) {
      res.status(201).json({
        success: true,
        fileId: String(initiated.file._id),
        photoId: String(initiated.photo._id),
        multipart: true,
        provider: initiated.provider,
        uploadId: initiated.uploadId,
        parts: initiated.parts,
        storageKey: initiated.storageKey,
      });
      return;
    }

    res.status(201).json({
      success: true,
      fileId: String(initiated.file._id),
      photoId: String(initiated.photo._id),
      multipart: false,
      provider: initiated.provider,
      uploadUrl: initiated.uploadUrl,
      method: initiated.method,
      headers: initiated.headers,
      storageKey: initiated.storageKey,
    });
  })
);

// Local disk fallback binary upload (PUT /api/photos/local-upload/:id)
router.put(
  '/local-upload/:id',
  express.raw({ type: '*/*', limit: '512mb' }),
  asyncHandler(async (req, res) => {
    const token = String(req.query.token || '');
    if (!verifyLocalAccessToken(req.params.id, token)) {
      throw new AppError('Invalid or expired upload signature.', 403, 'INVALID_UPLOAD_TOKEN');
    }

    const photo = await Photo.findById(req.params.id);
    if (!photo) throw new AppError('Photo upload session not found.', 404, 'PHOTO_NOT_FOUND');

    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (buffer.length === 0) {
      throw new AppError('Empty upload body.', 400, 'EMPTY_UPLOAD');
    }

    const uploadId = typeof req.query.uploadId === 'string' ? req.query.uploadId : undefined;
    const partNumber = req.query.partNumber ? Number(req.query.partNumber) : undefined;

    const etag = await saveLocalUploadChunk({
      storageKey: photo.storageKey,
      buffer,
      uploadId,
      partNumber,
    });

    res.setHeader('ETag', etag);
    res.json({ success: true, etag, bytesReceived: buffer.length });
  })
);

// Complete upload & generate thumbnail
router.post(
  '/:id/complete',
  storageLimiter,
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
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
      photoId: req.params.id,
      width: body.width,
      height: body.height,
      uploadId: body.uploadId,
      parts: body.parts,
    });

    res.json({
      success: true,
      photo: {
        ...completed.photo!.toObject(),
        id: String(completed.photo!._id),
        url: completed.url,
      },
    });
  })
);

// Get secure presigned GET URL
router.get(
  '/:id/url',
  requireAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const photo = await Photo.findOne({ _id: req.params.id, studioId });
    if (!photo) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');

    const variant = req.query.variant === 'thumb' && photo.thumbnailKey ? 'thumb' : 'original';
    const key = variant === 'thumb' && photo.thumbnailKey ? photo.thumbnailKey : photo.storageKey;
    const downloadFilename = req.query.download === '1' ? photo.originalFilename : undefined;

    const url = await getPresignedReadUrl({
      photoId: String(photo._id),
      provider: photo.storageProvider,
      storageKey: key,
      variant,
      downloadFilename,
    });

    res.json({ success: true, url, expiresInSeconds: 900 });
  })
);

// Authenticated or signed-token local file stream
router.get(
  '/:id/file',
  optionalAuth,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const photo = await Photo.findById(req.params.id);
    if (!photo) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');

    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const hasSignedToken = token ? verifyLocalAccessToken(String(photo._id), token) : false;
    const hasStudioAuth =
      req.user &&
      (req.user.role === 'super_admin' || String(req.user.studioId) === String(photo.studioId));

    if (!hasSignedToken && !hasStudioAuth) {
      throw new AppError('Unauthorized access to media file.', 403, 'FORBIDDEN');
    }

    const useThumb = req.query.variant === 'thumb' && photo.thumbnailKey;
    const targetKey = useThumb && photo.thumbnailKey ? photo.thumbnailKey : photo.storageKey;
    const fullPath = getLocalFilePath(targetKey);

    if (!existsSync(fullPath)) {
      throw new AppError('Media file not found on disk.', 404, 'FILE_NOT_FOUND');
    }

    res.setHeader('Content-Type', useThumb ? 'image/jpeg' : photo.mimeType || 'application/octet-stream');
    if (req.query.download === '1') {
      res.setHeader('Content-Disposition', `attachment; filename="${photo.originalFilename}"`);
    }
    res.sendFile(fullPath);
  })
);

// Update photo metadata (rename / move folder / assign gallery)
router.patch(
  '/:id',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        filename: z.string().min(1).max(255).optional(),
        folderId: z.string().nullable().optional(),
        galleryId: z.string().nullable().optional(),
      })
      .parse(req.body);

    const photo = await Photo.findOne({ _id: req.params.id, studioId });
    if (!photo) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');

    const affectedGalleries = new Set<string>([
      ...(photo.galleryId ? [String(photo.galleryId)] : []),
      ...(photo.galleryIds || []).map((g) => String(g)),
    ]);
    if (body.filename) photo.filename = body.filename.trim();
    if (body.folderId !== undefined) photo.folderId = body.folderId ? (body.folderId as never) : undefined;
    if (body.galleryId !== undefined) {
      if (body.galleryId) {
        if (!mongoose.isValidObjectId(body.galleryId)) {
          throw new AppError('Invalid gallery ID.', 400, 'INVALID_GALLERY_ID');
        }
        const targetGallery = await Gallery.findOne({ _id: body.galleryId, studioId });
        if (!targetGallery) throw new AppError('Target gallery not found.', 404, 'GALLERY_NOT_FOUND');
        photo.galleryId = targetGallery._id;
        if (!(photo.galleryIds || []).some((gid) => String(gid) === String(targetGallery._id))) {
          photo.galleryIds = [...(photo.galleryIds || []), targetGallery._id];
        }
        affectedGalleries.add(String(targetGallery._id));
      } else {
        photo.galleryId = undefined;
      }
    }
    await photo.save();

    for (const gid of affectedGalleries) {
      await syncGalleryStats(gid);
    }

    res.json({ success: true, photo });
  })
);

// Bulk delete photos
router.post(
  '/bulk-delete',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const { ids } = z.object({ ids: z.array(z.string()).min(1).max(200) }).parse(req.body);

    const photos = await Photo.find({ _id: { $in: ids }, studioId });
    const touchedGalleries = new Set<string>();

    for (const photo of photos) {
      if (photo.galleryId) touchedGalleries.add(String(photo.galleryId));
      for (const gid of photo.galleryIds || []) {
        touchedGalleries.add(String(gid));
      }
      await deleteStorageObject(photo.storageProvider, photo.storageKey);
      if (photo.thumbnailKey) await deleteStorageObject(photo.storageProvider, photo.thumbnailKey);
    }

    const deletedIds = photos.map((p) => p._id);
    await Promise.all([
      Photo.deleteMany({ _id: { $in: deletedIds }, studioId }),
      FileModel.deleteMany({ photoId: { $in: deletedIds }, studioId }),
      Favorite.deleteMany({ photoId: { $in: deletedIds }, studioId }),
      Comment.deleteMany({ photoId: { $in: deletedIds }, studioId }),
    ]);
    const usage = await recalculateStorageUsage(studioId);
    const storageUsedBytes = usage.usedStorage;

    for (const gid of touchedGalleries) {
      await syncGalleryStats(gid);
    }

    res.json({
      success: true,
      deletedCount: photos.length,
      storageUsedBytes,
    });
  })
);

// Delete single photo
router.delete(
  '/:id',
  storageLimiter,
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const usage = await deleteStudioStoredFile({
      studioId,
      targetId: req.params.id,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
    });

    res.json({ success: true, message: 'Photo deleted.', storageUsedBytes: usage.usedStorage });
  })
);

// ZIP export streaming
router.post(
  '/zip',
  requireAuth,
  requireRole('studio_owner', 'studio_team', 'super_admin'),
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        photoIds: z.array(z.string()).optional(),
        galleryId: z.string().optional(),
      })
      .parse(req.body || {});

    let filter: Record<string, unknown> = { studioId, uploadStatus: 'completed' };
    if (body.galleryId && mongoose.isValidObjectId(body.galleryId)) {
      filter = buildGalleryPhotoFilter(body.galleryId, filter);
    }
    if (body.photoIds && body.photoIds.length > 0) filter._id = { $in: body.photoIds };

    const photos = await Photo.find(filter).limit(500);
    if (photos.length === 0) {
      throw new AppError('No photos matched for ZIP export.', 404, 'NO_PHOTOS');
    }

    await streamPhotosAsZip(res, photos, 'phoenixora-photos.zip');
  })
);

export default router;
