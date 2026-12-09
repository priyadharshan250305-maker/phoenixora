import { Router } from 'express';
import { z } from 'zod';
import { Folder, Photo } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { recordActivity } from '../services/activity';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

router.get(
  '/folders',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const filter: Record<string, unknown> = { studioId };

    if (req.query.parentId === 'root' || req.query.parentId === '') {
      filter.parentId = null;
    } else if (req.query.parentId) {
      filter.parentId = req.query.parentId;
    }
    if (req.query.galleryId) {
      filter.galleryId = req.query.galleryId;
    }

    const folders = await Folder.find(filter).sort({ name: 1 }).lean();
    res.json({ success: true, folders });
  })
);

router.post(
  '/folders',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        name: z.string().min(1).max(120),
        parentId: z.string().nullable().optional(),
        galleryId: z.string().nullable().optional(),
      })
      .parse(req.body);

    let parentPath = '';
    if (body.parentId) {
      const parent = await Folder.findOne({ _id: body.parentId, studioId });
      if (!parent) throw new AppError('Parent folder not found.', 404, 'FOLDER_NOT_FOUND');
      parentPath = parent.path;
    }

    const folder = await Folder.create({
      studioId,
      name: body.name.trim(),
      parentId: body.parentId || null,
      galleryId: body.galleryId || undefined,
      path: `${parentPath}/${body.name.trim()}`,
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'folder.created',
      resourceType: 'Folder',
      resourceId: String(folder._id),
      details: { name: folder.name },
    });

    res.status(201).json({ success: true, folder });
  })
);

router.patch(
  '/folders/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = z
      .object({
        name: z.string().min(1).max(120).optional(),
        parentId: z.string().nullable().optional(),
      })
      .parse(req.body);

    const folder = await Folder.findOne({ _id: req.params.id, studioId });
    if (!folder) throw new AppError('Folder not found.', 404, 'FOLDER_NOT_FOUND');

    if (body.name) folder.name = body.name.trim();
    if (body.parentId !== undefined) folder.parentId = body.parentId ? (body.parentId as never) : undefined;
    await folder.save();

    res.json({ success: true, folder });
  })
);

router.delete(
  '/folders/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const folder = await Folder.findOne({ _id: req.params.id, studioId });
    if (!folder) throw new AppError('Folder not found.', 404, 'FOLDER_NOT_FOUND');

    // Move child photos and subfolders up to parent instead of orphaning
    await Photo.updateMany({ studioId, folderId: folder._id }, { $set: { folderId: folder.parentId || null } });
    await Folder.updateMany({ studioId, parentId: folder._id }, { $set: { parentId: folder.parentId || null } });
    await folder.deleteOne();

    res.json({ success: true, message: 'Folder deleted.' });
  })
);

export default router;
