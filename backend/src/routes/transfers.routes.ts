import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import express, { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getPlanDefinition } from '../config/plans';
import { FileTransfer } from '../models';
import { resolveEffectiveSubscriptionState } from '../services/razorpay';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { recordActivity } from '../services/activity';
import {
  completeTransferStorageUpload,
  createTransferStorageKey,
  createTransferUploadTargets,
  deleteStorageObject,
  getTransferDownloadUrl,
  saveLocalUploadChunk,
  verifyLocalAccessToken,
} from '../services/storage';
import {
  commitStorageReservation,
  releaseStorageReservation,
  decrementUsedStorage,
  reserveStorageAtomically,
} from '../services/storageUsage';

const router = Router();

const initTransferSchema = z.object({
  title: z.string().min(1).max(160).optional(),
  message: z.string().max(1000).optional(),
  recipientEmail: z.string().email().optional().or(z.literal('')),
  filename: z.string().min(1).max(255),
  mimeType: z.string().max(150).optional(),
  fileSizeBytes: z.number().int().positive(),
  expiresInDays: z.number().int().min(1).max(30).default(7),
  password: z.string().min(4).max(64).optional().or(z.literal('')),
  maxDownloads: z.number().int().min(1).max(1000).optional(),
});

// Local disk fallback binary upload (PUT /api/transfers/local-upload/:id)
router.put(
  '/local-upload/:id',
  express.raw({ type: '*/*', limit: '512mb' }),
  asyncHandler(async (req, res) => {
    const token = String(req.query.token || '');
    if (!verifyLocalAccessToken(`transfer:${req.params.id}`, token)) {
      throw new AppError('Invalid or expired transfer upload signature.', 403, 'INVALID_UPLOAD_TOKEN');
    }

    const transfer = await FileTransfer.findById(req.params.id);
    if (!transfer) throw new AppError('Transfer session not found.', 404, 'TRANSFER_NOT_FOUND');

    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (buffer.length === 0) {
      throw new AppError('Empty upload body.', 400, 'EMPTY_UPLOAD');
    }

    const uploadId = typeof req.query.uploadId === 'string' ? req.query.uploadId : undefined;
    const partNumber = req.query.partNumber ? Number(req.query.partNumber) : undefined;

    const etag = await saveLocalUploadChunk({
      storageKey: transfer.storageKey,
      buffer,
      uploadId,
      partNumber,
    });

    res.setHeader('ETag', etag);
    res.json({ success: true, etag, bytesReceived: buffer.length });
  })
);

router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

// List studio file transfers
router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const [{ studio }, transfers] = await Promise.all([
      resolveEffectiveSubscriptionState(studioId),
      FileTransfer.find({ studioId })
        .select('-passwordHash')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
    ]);
    const plan = getPlanDefinition(studio.planId);

    res.json({
      success: true,
      planId: studio.planId,
      planName: plan.name,
      maxTransferBytes: plan.maxTransferBytes,
      transfers: transfers.map((t) => ({
        ...t,
        id: String(t._id),
        shareUrl: `/t/${t.shareToken}`,
        isExpired: new Date(t.expiresAt).getTime() <= Date.now(),
      })),
    });
  })
);

// Initiate a 10 GB-capable file transfer (single PUT or R2/local multipart upload)
router.post(
  '/init',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = initTransferSchema.parse(req.body);
    const { studio, effectiveStatus } = await resolveEffectiveSubscriptionState(studioId);
    if (effectiveStatus === 'expired') {
      throw new AppError(
        'Your subscription or 10-day free trial has expired. Upgrade your plan to send file transfers.',
        402,
        'SUBSCRIPTION_EXPIRED'
      );
    }

    const plan = getPlanDefinition(studio.planId);
    if (body.fileSizeBytes > plan.maxTransferBytes) {
      const limitGb = Math.round(plan.maxTransferBytes / (1024 * 1024 * 1024));
      throw new AppError(
        `File exceeds the ${limitGb} GB file transfer limit on the ${plan.name} plan. Upgrade your plan for larger transfers.`,
        413,
        'FILE_TOO_LARGE'
      );
    }

    await reserveStorageAtomically(studioId, body.fileSizeBytes);

    const transferId = new mongoose.Types.ObjectId();
    const storageKey = createTransferStorageKey(studioId, String(transferId), body.filename);
    const mimeType = body.mimeType || 'application/octet-stream';
    const shareToken = crypto.randomBytes(12).toString('hex');
    const expiresAt = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000);
    const passwordHash =
      body.password && body.password.trim().length >= 4 ? await bcrypt.hash(body.password.trim(), 10) : undefined;

    let target;
    try {
      target = await createTransferUploadTargets({
        transferId: String(transferId),
        storageKey,
        mimeType,
        fileSizeBytes: body.fileSizeBytes,
      });
    } catch (err) {
      await releaseStorageReservation(studioId, body.fileSizeBytes);
      throw err;
    }

    const transfer = await FileTransfer.create({
      _id: transferId,
      studioId,
      createdByUserId: req.user!._id,
      title: body.title?.trim() || body.filename,
      message: body.message?.trim() || undefined,
      recipientEmail: body.recipientEmail?.trim() || undefined,
      shareToken,
      originalFilename: body.filename,
      mimeType,
      fileSizeBytes: body.fileSizeBytes,
      storageProvider: target.provider,
      storageKey,
      uploadId: target.uploadId,
      uploadStatus: 'uploading',
      passwordHash,
      expiresAt,
      maxDownloads: body.maxDownloads,
      downloadCount: 0,
    });

    res.status(201).json({
      success: true,
      transfer: {
        id: String(transfer._id),
        title: transfer.title,
        shareToken: transfer.shareToken,
        shareUrl: `/t/${transfer.shareToken}`,
        originalFilename: transfer.originalFilename,
        fileSizeBytes: transfer.fileSizeBytes,
        expiresAt: transfer.expiresAt,
      },
      provider: target.provider,
      multipart: target.multipart,
      uploadId: target.uploadId,
      partSizeBytes: target.partSizeBytes,
      uploadUrl: target.uploadUrl,
      parts: target.parts,
    });
  })
);

// Complete upload and activate shareable transfer link
router.post(
  '/:id/complete',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invalid transfer ID.', 400, 'INVALID_TRANSFER_ID');
    }

    const transfer = await FileTransfer.findOne({ _id: req.params.id, studioId });
    if (!transfer) throw new AppError('Transfer not found.', 404, 'TRANSFER_NOT_FOUND');

    if (transfer.uploadStatus === 'completed') {
      const downloadUrl = await getTransferDownloadUrl({
        transferId: String(transfer._id),
        shareToken: transfer.shareToken,
        provider: transfer.storageProvider,
        storageKey: transfer.storageKey,
        downloadFilename: transfer.originalFilename,
      });
      res.json({
        success: true,
        transfer: {
          ...transfer.toObject(),
          id: String(transfer._id),
          passwordHash: undefined,
          shareUrl: `/t/${transfer.shareToken}`,
          downloadUrl,
        },
      });
      return;
    }

    const body = z
      .object({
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

    const actualSize = await completeTransferStorageUpload({
      provider: transfer.storageProvider,
      storageKey: transfer.storageKey,
      uploadId: transfer.uploadId,
      parts: body.parts,
    });

    await commitStorageReservation(studioId, transfer.fileSizeBytes, actualSize);

    transfer.fileSizeBytes = actualSize;
    transfer.uploadStatus = 'completed';
    await transfer.save();

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'transfer.created',
      resourceType: 'FileTransfer',
      resourceId: String(transfer._id),
      details: {
        filename: transfer.originalFilename,
        fileSizeBytes: actualSize,
        provider: transfer.storageProvider,
      },
    });

    const downloadUrl = await getTransferDownloadUrl({
      transferId: String(transfer._id),
      shareToken: transfer.shareToken,
      provider: transfer.storageProvider,
      storageKey: transfer.storageKey,
      downloadFilename: transfer.originalFilename,
    });

    res.json({
      success: true,
      transfer: {
        ...transfer.toObject(),
        id: String(transfer._id),
        passwordHash: undefined,
        shareUrl: `/t/${transfer.shareToken}`,
        downloadUrl,
      },
    });
  })
);

const updateTransferSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  message: z.string().max(1000).optional().nullable(),
  recipientEmail: z.string().email().optional().or(z.literal('')).nullable(),
  expiresInDays: z.number().int().min(1).max(30).optional(),
  password: z.string().min(4).max(64).optional().or(z.literal('')).nullable(),
  clearPassword: z.boolean().optional(),
  maxDownloads: z.number().int().min(1).max(1000).optional().nullable(),
});

// Update transfer metadata / expiry / password
router.patch(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invalid transfer ID.', 400, 'INVALID_TRANSFER_ID');
    }

    const body = updateTransferSchema.parse(req.body || {});
    const transfer = await FileTransfer.findOne({ _id: req.params.id, studioId });
    if (!transfer) throw new AppError('Transfer not found.', 404, 'TRANSFER_NOT_FOUND');

    if (body.title !== undefined) transfer.title = body.title;
    if (body.message !== undefined) transfer.message = body.message?.trim() || undefined;
    if (body.recipientEmail !== undefined) {
      transfer.recipientEmail = body.recipientEmail?.trim() || undefined;
    }
    if (body.expiresInDays !== undefined) {
      transfer.expiresAt = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000);
    }
    if (body.clearPassword) {
      transfer.passwordHash = undefined;
    } else if (body.password && body.password.trim().length >= 4) {
      transfer.passwordHash = await bcrypt.hash(body.password.trim(), 10);
    }
    if (body.maxDownloads !== undefined) {
      transfer.maxDownloads = body.maxDownloads ?? undefined;
    }

    await transfer.save();

    res.json({
      success: true,
      transfer: {
        ...transfer.toObject(),
        id: String(transfer._id),
        passwordHash: undefined,
        shareUrl: `/t/${transfer.shareToken}`,
        isExpired: new Date(transfer.expiresAt).getTime() <= Date.now(),
      },
    });
  })
);

// Delete a file transfer and reclaim storage quota
router.delete(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invalid transfer ID.', 400, 'INVALID_TRANSFER_ID');
    }

    const transfer = await FileTransfer.findOne({ _id: req.params.id, studioId });
    if (!transfer) throw new AppError('Transfer not found.', 404, 'TRANSFER_NOT_FOUND');

    await deleteStorageObject(transfer.storageProvider, transfer.storageKey);

    if (transfer.uploadStatus === 'completed') {
      await decrementUsedStorage(studioId, transfer.fileSizeBytes);
    } else if (transfer.uploadStatus === 'uploading') {
      await releaseStorageReservation(studioId, transfer.fileSizeBytes);
    }

    await FileTransfer.deleteOne({ _id: transfer._id });

    res.json({ success: true, message: 'File transfer deleted and storage reclaimed.' });
  })
);

export default router;
