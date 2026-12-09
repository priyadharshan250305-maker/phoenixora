import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Flipbook, Gallery, Photo } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { recordActivity } from '../services/activity';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

const createFlipbookSchema = z.object({
  title: z.string().min(1).max(160),
  subtitle: z.string().max(240).optional(),
  galleryId: z.string().min(1),
  password: z.string().min(4).max(64).optional().or(z.literal('')),
  status: z.enum(['draft', 'published']).default('published'),
});

router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const flipbooks = await Flipbook.find({ studioId })
      .select('-passwordHash')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.json({
      success: true,
      flipbooks: flipbooks.map((fb) => ({
        ...fb,
        id: String(fb._id),
        galleryId: fb.galleryId ? String(fb.galleryId) : undefined,
        pageCount: fb.pages.length,
        shareUrl: `/f/${fb.shareToken}`,
      })),
    });
  })
);

router.post(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = createFlipbookSchema.parse(req.body);

    if (!mongoose.isValidObjectId(body.galleryId)) {
      throw new AppError('Invalid gallery ID.', 400, 'INVALID_GALLERY_ID');
    }

    const gallery = await Gallery.findOne({ _id: body.galleryId, studioId }).lean();
    if (!gallery) {
      throw new AppError('Gallery not found in this studio.', 404, 'GALLERY_NOT_FOUND');
    }

    const photos = await Photo.find({
      studioId,
      galleryId: gallery._id,
      uploadStatus: 'completed',
    })
      .sort({ createdAt: 1 })
      .limit(200)
      .lean();

    if (photos.length === 0) {
      throw new AppError(
        'This gallery has no completed photos yet. Upload photos to the gallery before creating a flipbook.',
        400,
        'EMPTY_GALLERY'
      );
    }

    const shareToken = crypto.randomBytes(12).toString('hex');
    const passwordHash =
      body.password && body.password.trim().length >= 4
        ? await bcrypt.hash(body.password.trim(), 10)
        : undefined;

    const flipbook = await Flipbook.create({
      studioId,
      createdByUserId: req.user!._id,
      galleryId: gallery._id,
      title: body.title.trim(),
      subtitle: body.subtitle?.trim() || undefined,
      shareToken,
      passwordHash,
      status: body.status,
      pages: photos.map((p, idx) => ({
        photoId: p._id,
        title: p.originalFilename,
        storageProvider: p.storageProvider,
        storageKey: p.storageKey,
        thumbnailKey: p.thumbnailKey,
        order: idx,
      })),
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'flipbook.created',
      resourceType: 'Flipbook',
      resourceId: String(flipbook._id),
      details: { title: flipbook.title, pageCount: flipbook.pages.length },
    });

    res.status(201).json({
      success: true,
      flipbook: {
        ...flipbook.toObject(),
        id: String(flipbook._id),
        passwordHash: undefined,
        pageCount: flipbook.pages.length,
        shareUrl: `/f/${flipbook.shareToken}`,
      },
    });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invalid flipbook ID.', 400, 'INVALID_FLIPBOOK_ID');
    }

    const body = z
      .object({
        title: z.string().min(1).max(160).optional(),
        subtitle: z.string().max(240).optional(),
        status: z.enum(['draft', 'published']).optional(),
      })
      .parse(req.body || {});

    const flipbook = await Flipbook.findOne({ _id: req.params.id, studioId });
    if (!flipbook) throw new AppError('Flipbook not found.', 404, 'FLIPBOOK_NOT_FOUND');

    if (body.title !== undefined) flipbook.title = body.title.trim();
    if (body.subtitle !== undefined) flipbook.subtitle = body.subtitle.trim() || undefined;
    if (body.status !== undefined) flipbook.status = body.status;
    await flipbook.save();

    res.json({
      success: true,
      flipbook: {
        ...flipbook.toObject(),
        id: String(flipbook._id),
        passwordHash: undefined,
        pageCount: flipbook.pages.length,
        shareUrl: `/f/${flipbook.shareToken}`,
      },
    });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Invalid flipbook ID.', 400, 'INVALID_FLIPBOOK_ID');
    }

    const deleted = await Flipbook.findOneAndDelete({ _id: req.params.id, studioId });
    if (!deleted) throw new AppError('Flipbook not found.', 404, 'FLIPBOOK_NOT_FOUND');

    res.json({ success: true, message: 'Flipbook deleted.' });
  })
);

export default router;
