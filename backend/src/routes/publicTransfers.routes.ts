import bcrypt from 'bcryptjs';
import { createReadStream, existsSync } from 'fs';
import { Router } from 'express';
import { z } from 'zod';
import { FileTransfer, Studio } from '../models';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { getLocalFilePath, getTransferDownloadUrl, verifyLocalAccessToken } from '../services/storage';

const router = Router();

// Public metadata for a shared transfer link
router.get(
  '/:shareToken',
  asyncHandler(async (req, res) => {
    const transfer = await FileTransfer.findOne({
      shareToken: req.params.shareToken,
      uploadStatus: 'completed',
    }).lean();

    if (!transfer) {
      throw new AppError('Transfer link not found or incomplete.', 404, 'TRANSFER_NOT_FOUND');
    }

    const studio = await Studio.findById(transfer.studioId).select('name logoUrl').lean();
    const isExpired = new Date(transfer.expiresAt).getTime() <= Date.now();
    const limitReached =
      typeof transfer.maxDownloads === 'number' && transfer.downloadCount >= transfer.maxDownloads;

    res.json({
      success: true,
      transfer: {
        title: transfer.title,
        message: transfer.message || null,
        originalFilename: transfer.originalFilename,
        mimeType: transfer.mimeType,
        fileSizeBytes: transfer.fileSizeBytes,
        expiresAt: transfer.expiresAt,
        downloadCount: transfer.downloadCount,
        maxDownloads: transfer.maxDownloads || null,
        requiresPassword: Boolean(transfer.passwordHash),
        isExpired: isExpired || limitReached,
        studioName: studio?.name || 'PHOENIXORA Studio',
      },
    });
  })
);

// Request a signed download URL (verifying optional password & expiry)
router.post(
  '/:shareToken/download',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        password: z.string().optional(),
      })
      .parse(req.body || {});

    const transfer = await FileTransfer.findOne({
      shareToken: req.params.shareToken,
      uploadStatus: 'completed',
    });

    if (!transfer) {
      throw new AppError('Transfer link not found.', 404, 'TRANSFER_NOT_FOUND');
    }

    if (new Date(transfer.expiresAt).getTime() <= Date.now()) {
      throw new AppError('This transfer link has expired.', 410, 'TRANSFER_EXPIRED');
    }

    if (typeof transfer.maxDownloads === 'number' && transfer.downloadCount >= transfer.maxDownloads) {
      throw new AppError('Maximum download limit reached for this transfer.', 410, 'DOWNLOAD_LIMIT_REACHED');
    }

    if (transfer.passwordHash) {
      const provided = (body.password || '').trim();
      const valid = provided ? await bcrypt.compare(provided, transfer.passwordHash) : false;
      if (!valid) {
        throw new AppError('Incorrect transfer password.', 401, 'INVALID_PASSWORD');
      }
    }

    transfer.downloadCount += 1;
    transfer.lastDownloadedAt = new Date();
    await transfer.save();

    const downloadUrl = await getTransferDownloadUrl({
      transferId: String(transfer._id),
      shareToken: transfer.shareToken,
      provider: transfer.storageProvider,
      storageKey: transfer.storageKey,
      downloadFilename: transfer.originalFilename,
      expiresInSeconds: 3600,
    });

    res.json({
      success: true,
      downloadUrl,
      filename: transfer.originalFilename,
      fileSizeBytes: transfer.fileSizeBytes,
    });
  })
);

// Local disk fallback streaming download
router.get(
  '/:shareToken/file',
  asyncHandler(async (req, res) => {
    const transfer = await FileTransfer.findOne({
      shareToken: req.params.shareToken,
      uploadStatus: 'completed',
    }).lean();

    if (!transfer) {
      throw new AppError('Transfer not found.', 404, 'TRANSFER_NOT_FOUND');
    }

    const token = String(req.query.token || '');
    if (!verifyLocalAccessToken(`transfer-dl:${String(transfer._id)}`, token)) {
      throw new AppError('Invalid or expired download token.', 403, 'INVALID_DOWNLOAD_TOKEN');
    }

    const fullPath = getLocalFilePath(transfer.storageKey);
    if (!existsSync(fullPath)) {
      throw new AppError('Transfer file missing from storage.', 404, 'FILE_NOT_FOUND');
    }

    const safeName = transfer.originalFilename.replace(/"/g, '');
    res.setHeader('Content-Type', transfer.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    createReadStream(fullPath).pipe(res);
  })
);

export default router;
