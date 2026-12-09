import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { Flipbook, IFlipbookPage, Studio } from '../models';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { getPresignedReadUrl } from '../services/storage';

const router = Router();

async function hydrateFlipbookPages(pages: IFlipbookPage[]) {
  const sorted = [...pages].sort((a, b) => a.order - b.order);
  return Promise.all(
    sorted.map(async (page, idx) => {
      const targetId = page.photoId ? String(page.photoId) : `page-${idx}`;
      const url = await getPresignedReadUrl({
        photoId: targetId,
        provider: page.storageProvider,
        storageKey: page.storageKey,
        expiresInSeconds: 3600,
      });
      return {
        order: idx,
        title: page.title || `Page ${idx + 1}`,
        url,
      };
    })
  );
}

router.get(
  '/:shareToken',
  asyncHandler(async (req, res) => {
    const flipbook = await Flipbook.findOne({
      shareToken: req.params.shareToken,
      status: 'published',
    });

    if (!flipbook) {
      throw new AppError('Flipbook not found or not published.', 404, 'FLIPBOOK_NOT_FOUND');
    }

    const studio = await Studio.findById(flipbook.studioId).select('name logoUrl').lean();
    const requiresPassword = Boolean(flipbook.passwordHash);

    if (!requiresPassword) {
      flipbook.viewCount += 1;
      flipbook.lastViewedAt = new Date();
      await flipbook.save();
    }

    const pages = requiresPassword ? [] : await hydrateFlipbookPages(flipbook.pages);

    res.json({
      success: true,
      flipbook: {
        title: flipbook.title,
        subtitle: flipbook.subtitle || null,
        requiresPassword,
        pageCount: flipbook.pages.length,
        viewCount: flipbook.viewCount,
        studioName: studio?.name || 'PHOENIXORA Studio',
        pages,
      },
    });
  })
);

router.post(
  '/:shareToken/unlock',
  asyncHandler(async (req, res) => {
    const body = z.object({ password: z.string().min(1) }).parse(req.body || {});
    const flipbook = await Flipbook.findOne({
      shareToken: req.params.shareToken,
      status: 'published',
    });

    if (!flipbook) {
      throw new AppError('Flipbook not found.', 404, 'FLIPBOOK_NOT_FOUND');
    }

    if (flipbook.passwordHash) {
      const valid = await bcrypt.compare(body.password.trim(), flipbook.passwordHash);
      if (!valid) {
        throw new AppError('Incorrect flipbook password.', 401, 'INVALID_PASSWORD');
      }
    }

    flipbook.viewCount += 1;
    flipbook.lastViewedAt = new Date();
    await flipbook.save();

    const pages = await hydrateFlipbookPages(flipbook.pages);

    res.json({
      success: true,
      pages,
    });
  })
);

export default router;
