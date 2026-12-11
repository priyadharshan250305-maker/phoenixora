import crypto from 'crypto';
import mongoose from 'mongoose';
import { isCloudStorageConfigured } from '../config/env';
import { AppError } from '../middleware/errorHandler';
import { Comment, Favorite, FileModel, Gallery, IFile, IPhoto, Photo } from '../models';
import { recordActivity } from './activity';
import { buildGalleryPhotoFilter, syncGalleryStats } from './gallerySync';
import {
  completeStorageUpload,
  createMultipartUploadTarget,
  createSingleUploadTarget,
  deleteStorageObject,
  getPresignedReadUrl,
  validatePhotoFile,
} from './storage';
import {
  commitStorageReservation,
  decrementUsedStorage,
  releaseStorageReservation,
  reserveStorageAtomically,
} from './storageUsage';

export async function initiateStudioUpload(params: {
  studioId: string;
  userId: mongoose.Types.ObjectId | string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  galleryId?: string | null;
  folderId?: string | null;
  multipart?: boolean;
  partCount?: number;
}): Promise<{
  photo: IPhoto;
  file: IFile;
  multipart: boolean;
  provider: 'r2' | 'local';
  storageKey: string;
  uploadId?: string;
  parts?: Array<{ partNumber: number; uploadUrl: string }>;
  uploadUrl?: string;
  method?: 'PUT';
  headers?: Record<string, string>;
}> {
  const validated = validatePhotoFile(params.filename, params.mimeType, params.sizeBytes);

  if (params.galleryId) {
    if (!mongoose.isValidObjectId(params.galleryId)) {
      throw new AppError('Invalid gallery ID.', 400, 'INVALID_GALLERY_ID');
    }
    const gallery = await Gallery.findOne({ _id: params.galleryId, studioId: params.studioId });
    if (!gallery) throw new AppError('Target gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const duplicate = await Photo.findOne(
      buildGalleryPhotoFilter(params.galleryId, {
        studioId: params.studioId,
        originalFilename: params.filename,
        sizeBytes: params.sizeBytes,
        uploadStatus: 'completed',
      })
    )
      .select('_id')
      .lean();
    if (duplicate) {
      throw new AppError(
        `Photo "${params.filename}" already exists in this gallery.`,
        409,
        'DUPLICATE_PHOTO'
      );
    }
  }

  await reserveStorageAtomically(params.studioId, params.sizeBytes);

  try {
    const uniqueId = crypto.randomBytes(6).toString('hex');
    const safeName = params.filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const provider: 'r2' | 'local' = isCloudStorageConfigured ? 'r2' : 'local';
    const storageKey = `studios/${params.studioId}/photos/${uniqueId}-${safeName}`;
    const thumbnailKey = `studios/${params.studioId}/thumbs/${uniqueId}-${safeName}.jpg`;

    const photo = await Photo.create({
      studioId: params.studioId,
      galleryId: params.galleryId || undefined,
      galleryIds: params.galleryId ? [params.galleryId] : [],
      folderId: params.folderId || null,
      uploadedBy: params.userId,
      filename: params.filename,
      originalFilename: params.filename,
      mimeType: validated.normalizedMime,
      fileType: validated.fileType,
      extension: validated.extension,
      sizeBytes: params.sizeBytes,
      storageProvider: provider,
      storageKey,
      thumbnailKey,
      uploadStatus: 'pending',
    });

    const file = await FileModel.create({
      studioId: params.studioId,
      galleryId: params.galleryId || undefined,
      photoId: photo._id,
      storageKey,
      thumbnailKey,
      originalFilename: params.filename,
      fileSize: params.sizeBytes,
      mimeType: validated.normalizedMime,
      storageProvider: provider,
      uploadStatus: 'pending',
    });

    if (params.multipart || params.sizeBytes > 25 * 1024 * 1024) {
      const partCount = params.partCount || Math.max(2, Math.ceil(params.sizeBytes / (5 * 1024 * 1024)));
      const target = await createMultipartUploadTarget({
        photoId: String(photo._id),
        storageKey,
        mimeType: validated.normalizedMime,
        partCount,
      });
      photo.multipartUploadId = target.uploadId;
      await photo.save();

      return {
        photo,
        file,
        multipart: true,
        provider: target.provider,
        uploadId: target.uploadId,
        parts: target.parts,
        storageKey,
      };
    }

    const target = await createSingleUploadTarget({
      photoId: String(photo._id),
      storageKey,
      mimeType: validated.normalizedMime,
    });

    return {
      photo,
      file,
      multipart: false,
      provider: target.provider,
      uploadUrl: target.uploadUrl,
      method: target.method,
      headers: target.headers,
      storageKey,
    };
  } catch (err) {
    await releaseStorageReservation(params.studioId, params.sizeBytes).catch(() => {});
    throw err;
  }
}

export async function completeStudioUpload(params: {
  studioId: string;
  userId: mongoose.Types.ObjectId | string;
  actorEmail?: string;
  actorRole?: string;
  photoId?: string;
  fileId?: string;
  width?: number;
  height?: number;
  uploadId?: string;
  parts?: Array<{ partNumber: number; etag?: string }>;
}) {
  let file: IFile | null = null;
  let photo: IPhoto | null = null;

  if (params.fileId) {
    if (!mongoose.isValidObjectId(params.fileId)) {
      throw new AppError('Invalid fileId.', 400, 'INVALID_FILE_ID');
    }
    file = await FileModel.findOne({ _id: params.fileId, studioId: params.studioId });
    if (!file) throw new AppError('File not found.', 404, 'FILE_NOT_FOUND');
    if (file.photoId) {
      photo = await Photo.findOne({ _id: file.photoId, studioId: params.studioId });
    }
  }

  if (!photo && params.photoId) {
    if (!mongoose.isValidObjectId(params.photoId)) {
      throw new AppError('Invalid photoId.', 400, 'INVALID_PHOTO_ID');
    }
    photo = await Photo.findOne({ _id: params.photoId, studioId: params.studioId });
    if (!photo) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');
    if (!file) {
      file = await FileModel.findOne({ photoId: photo._id, studioId: params.studioId });
    }
  }

  if (!photo && !file) {
    throw new AppError('Either photoId or fileId is required.', 400, 'MISSING_FILE_ID');
  }

  const targetPhoto = photo;
  const targetFile = file;
  const storageKey = targetPhoto?.storageKey || targetFile!.storageKey;
  const provider = targetPhoto?.storageProvider || targetFile!.storageProvider;
  const thumbnailKey = targetPhoto?.thumbnailKey || targetFile?.thumbnailKey || `${storageKey}.thumb.jpg`;
  const reservedBytes = targetPhoto?.sizeBytes ?? targetFile!.fileSize;
  const alreadyCompleted =
    (targetPhoto ? targetPhoto.uploadStatus === 'completed' : true) &&
    (targetFile ? targetFile.uploadStatus === 'completed' : true);

  if (alreadyCompleted) {
    const url = await getPresignedReadUrl({
      photoId: String(targetPhoto?._id || targetFile!._id),
      provider,
      storageKey,
      expiresInSeconds: 300,
    });
    return {
      photo: targetPhoto,
      file: targetFile,
      url,
      alreadyCompleted: true,
    };
  }

  const isStandardImage = targetPhoto
    ? targetPhoto.fileType === 'image'
    : ['image/jpeg', 'image/jpg', 'image/png'].includes((targetFile?.mimeType || '').toLowerCase());

  const result = await completeStorageUpload({
    provider,
    storageKey,
    thumbnailKey,
    uploadId: params.uploadId || targetPhoto?.multipartUploadId,
    parts: params.parts,
    isStandardImage,
  });

  const actualBytes = result.actualSizeBytes ?? reservedBytes;

  let storageUsage;
  try {
    storageUsage = await commitStorageReservation(params.studioId, reservedBytes, actualBytes);
  } catch (err) {
    if (targetPhoto) {
      targetPhoto.uploadStatus = 'failed';
      await targetPhoto.save();
    }
    if (targetFile) {
      targetFile.uploadStatus = 'failed';
      await targetFile.save();
    }
    throw err;
  }

  if (targetPhoto) {
    targetPhoto.sizeBytes = actualBytes;
    targetPhoto.width = params.width || result.width;
    targetPhoto.height = params.height || result.height;
    if (!result.thumbnailGenerated) {
      targetPhoto.thumbnailKey = undefined;
    } else {
      targetPhoto.thumbnailKey = thumbnailKey;
    }
    if (targetPhoto.galleryId) {
      const hasPrimary = (targetPhoto.galleryIds || []).some(
        (gid) => String(gid) === String(targetPhoto.galleryId)
      );
      if (!hasPrimary) {
        targetPhoto.galleryIds = [...(targetPhoto.galleryIds || []), targetPhoto.galleryId];
      }
    }
    targetPhoto.uploadStatus = 'completed';
    await targetPhoto.save();
  }

  if (targetFile) {
    targetFile.fileSize = actualBytes;
    targetFile.thumbnailKey = result.thumbnailGenerated ? thumbnailKey : undefined;
    targetFile.uploadStatus = 'completed';
    await targetFile.save();
  }

  const affectedGalleries = new Set<string>([
    ...(targetPhoto?.galleryId ? [String(targetPhoto.galleryId)] : []),
    ...(targetPhoto?.galleryIds || []).map((g) => String(g)),
    ...(targetFile?.galleryId ? [String(targetFile.galleryId)] : []),
  ]);
  for (const gid of affectedGalleries) {
    await syncGalleryStats(gid);
  }

  await recordActivity({
    studioId: params.studioId,
    userId: params.userId,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'photo.uploaded',
    resourceType: targetPhoto ? 'Photo' : 'File',
    resourceId: String(targetPhoto?._id || targetFile!._id),
    details: {
      filename: targetPhoto?.filename || targetFile?.originalFilename,
      sizeBytes: actualBytes,
      provider,
    },
  });

  const url = await getPresignedReadUrl({
    photoId: String(targetPhoto?._id || targetFile!._id),
    provider,
    storageKey,
    expiresInSeconds: 300,
  });

  return {
    photo: targetPhoto,
    file: targetFile,
    url,
    storageUsage,
    alreadyCompleted: false,
  };
}

export async function deleteStudioStoredFile(params: {
  studioId: string;
  targetId: string;
  userId?: mongoose.Types.ObjectId | string;
  actorEmail?: string;
  actorRole?: string;
}): Promise<{ usedStorage: number; reservedStorage: number; remainingStorage: number; totalQuota: number }> {
  if (!mongoose.isValidObjectId(params.targetId)) {
    throw new AppError('File or photo not found.', 404, 'FILE_NOT_FOUND');
  }

  let file = await FileModel.findOne({ _id: params.targetId, studioId: params.studioId });
  let photo = file?.photoId
    ? await Photo.findOne({ _id: file.photoId, studioId: params.studioId })
    : await Photo.findOne({ _id: params.targetId, studioId: params.studioId });

  if (!file && photo) {
    file = await FileModel.findOne({ photoId: photo._id, studioId: params.studioId });
  }

  if (!file && !photo) {
    throw new AppError('File not found.', 404, 'FILE_NOT_FOUND');
  }

  const provider = photo?.storageProvider || file!.storageProvider;
  const storageKey = photo?.storageKey || file!.storageKey;
  const thumbnailKey = photo?.thumbnailKey || file?.thumbnailKey;
  const uploadStatus = photo?.uploadStatus || file!.uploadStatus;
  const bytes = photo?.sizeBytes ?? file!.fileSize ?? 0;

  const touchedGalleries = new Set<string>([
    ...(photo?.galleryId ? [String(photo.galleryId)] : []),
    ...(photo?.galleryIds || []).map((g) => String(g)),
    ...(file?.galleryId ? [String(file.galleryId)] : []),
  ]);

  await deleteStorageObject(provider, storageKey);
  if (thumbnailKey) {
    await deleteStorageObject(provider, thumbnailKey);
  }

  const deletes: Promise<unknown>[] = [];
  if (file) deletes.push(file.deleteOne());
  if (photo) {
    deletes.push(
      photo.deleteOne(),
      Favorite.deleteMany({ photoId: photo._id, studioId: params.studioId }),
      Comment.deleteMany({ photoId: photo._id, studioId: params.studioId })
    );
  }
  await Promise.all(deletes);

  let updatedUsage;
  if (uploadStatus === 'completed') {
    updatedUsage = await decrementUsedStorage(params.studioId, bytes);
  } else {
    updatedUsage = await releaseStorageReservation(params.studioId, bytes);
  }

  for (const gid of touchedGalleries) {
    await syncGalleryStats(gid);
  }

  await recordActivity({
    studioId: params.studioId,
    userId: params.userId,
    actorEmail: params.actorEmail,
    actorRole: params.actorRole,
    action: 'storage.file_deleted',
    resourceType: 'File',
    resourceId: String(file?._id || photo?._id),
    details: { filename: file?.originalFilename || photo?.filename, bytes },
  });

  return {
    usedStorage: updatedUsage?.usedStorage ?? 0,
    reservedStorage: updatedUsage?.reservedStorage ?? 0,
    remainingStorage: updatedUsage?.remainingStorage ?? 0,
    totalQuota: updatedUsage?.totalQuota ?? 0,
  };
}
