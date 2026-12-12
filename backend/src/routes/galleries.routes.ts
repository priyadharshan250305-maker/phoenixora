import { Router } from 'express';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Client, Comment, Favorite, Gallery, IPhoto, Photo, Studio, Submission } from '../models';
import { AuthenticatedRequest, requireAuth, requireRole, resolveStudioId } from '../middleware/auth';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { getPlanDefinition } from '../config/plans';
import { resolveEffectiveSubscriptionState } from '../services/razorpay';
import { getPresignedReadUrl } from '../services/storage';
import { deleteStudioStoredFile } from '../services/storageFiles';
import { buildGalleryPhotoFilter, streamPhotosAsZip, syncGalleryStats } from '../services/gallerySync';
import { recordActivity } from '../services/activity';
import {
  countSupabaseActiveGalleries,
  createSupabaseGallery,
  deleteSupabaseFavorite,
  deleteSupabaseGallery,
  getMappedSupabaseStudioId,
  getMongoPhotosForSupabaseIds,
  getSupabaseFavoriteCounts,
  getSupabaseComments,
  getSupabaseFavorites,
  getSupabaseGallery,
  getSupabaseGalleryPhotos,
  getSupabaseSubmissions,
  isUuid,
  listSupabaseGalleries,
  reopenSupabaseGallerySelection,
  syncMongoPhotosToSupabase,
  unlinkSupabasePhoto,
  updateSupabaseGallery,
} from '../services/supabaseGalleries';
import { SupabaseGalleryRow } from '../services/supabaseDatabase.types';

const router = Router();
router.use(requireAuth, requireRole('studio_owner', 'studio_team', 'super_admin'));

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  return `${base || 'gallery'}-${crypto.randomBytes(3).toString('hex')}`;
}

function parseOptionalDate(val?: string | null): Date | undefined {
  if (!val) return undefined;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) {
    throw new AppError(`Invalid date value: "${val}"`, 400, 'INVALID_DATE');
  }
  return d;
}

function mapSupabaseGallery(row: SupabaseGalleryRow, studioId: string, favoritesCount = 0) {
  return {
    _id: row.id,
    id: row.id,
    studioId,
    clientId: row.client_id,
    clientName: row.client_name,
    clientEmail: row.client_email,
    clientPhone: row.client_phone,
    eventType: row.event_type,
    eventDate: row.event_date,
    title: row.title,
    slug: row.slug,
    description: row.description,
    shareToken: row.share_token,
    coverPhotoId: row.cover_photo_id,
    status: row.status,
    isPasswordProtected: Boolean(row.password_hash),
    expiresAt: row.expires_at,
    allowDownloads: row.allow_downloads,
    allowFavorites: row.allow_favorites,
    allowComments: row.allow_comments,
    allowSelection: row.allow_selection,
    selectionLimit: row.selection_limit,
    selectionStatus: row.selection_status,
    watermarkEnabled: row.watermark_enabled,
    whiteLabel: row.white_label,
    photoCount: row.photo_count,
    totalSizeBytes: Number(row.total_size_bytes),
    viewCount: Number(row.view_count),
    lastAccessedAt: row.last_accessed_at,
    selectionSubmittedAt: row.selection_submitted_at,
    selectionSubmittedBy: row.selection_submitted_by,
    selectionSubmittedEmail: row.selection_submitted_email,
    selectionMessage: row.selection_message,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    favoritesCount,
  };
}

const createGallerySchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().max(1500).optional(),
  clientId: z.string().optional().nullable(),
  clientName: z.string().max(140).optional().nullable(),
  clientEmail: z.string().email().optional().nullable().or(z.literal('')),
  clientPhone: z.string().max(50).optional().nullable(),
  eventType: z.string().max(120).optional().nullable(),
  eventDate: z.string().optional().nullable(),
  coverPhotoId: z.string().optional().nullable(),
  selectionLimit: z.number().int().min(1).optional().nullable(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  password: z.string().min(4).max(64).optional().nullable().or(z.literal('')),
  expiresAt: z.string().optional().nullable(),
  allowDownloads: z.boolean().optional(),
  allowFavorites: z.boolean().optional(),
  allowComments: z.boolean().optional(),
  allowSelection: z.boolean().optional(),
  watermarkEnabled: z.boolean().optional(),
  whiteLabel: z.boolean().optional(),
});

const updateGallerySchema = createGallerySchema.partial();

router.get(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const filter: Record<string, unknown> = { studioId };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.clientId) filter.clientId = req.query.clientId;

    const [supabaseStudioId, galleries] = await Promise.all([
      getMappedSupabaseStudioId(studioId),
      Gallery.find(filter)
        .populate('clientId', 'name email phone')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const galleryIds = galleries.map((g) => g._id);
    const explicitCoverIds = galleries
      .map((g) => g.coverPhotoId)
      .filter((id): id is mongoose.Types.ObjectId => Boolean(id));

    const [favoriteAgg, explicitCovers] = await Promise.all([
      galleryIds.length
        ? Favorite.aggregate<{ _id: mongoose.Types.ObjectId; count: number }>([
            { $match: { galleryId: { $in: galleryIds } } },
            { $group: { _id: '$galleryId', count: { $sum: 1 } } },
          ])
        : Promise.resolve([]),
      explicitCoverIds.length
        ? Photo.find({ _id: { $in: explicitCoverIds } }).lean()
        : Promise.resolve([]),
    ]);

    const favoriteCountByGalleryId = new Map(
      favoriteAgg.map((entry) => [String(entry._id), entry.count])
    );
    const explicitCoverById = new Map(explicitCovers.map((photo) => [String(photo._id), photo]));

    const enriched = await Promise.all(
      galleries.map(async (g) => {
        let coverUrl: string | null = null;
        const coverPhoto = g.coverPhotoId
          ? explicitCoverById.get(String(g.coverPhotoId)) || null
          : await Photo.findOne(buildGalleryPhotoFilter(g._id, { uploadStatus: 'completed' }))
              .sort({ sortOrder: 1, createdAt: 1 })
              .lean();

        if (coverPhoto) {
          coverUrl = await getPresignedReadUrl({
            photoId: String(coverPhoto._id),
            provider: coverPhoto.storageProvider,
            storageKey: coverPhoto.thumbnailKey || coverPhoto.storageKey,
            variant: coverPhoto.thumbnailKey ? 'thumb' : 'original',
          });
        }

        const favoritesCount = favoriteCountByGalleryId.get(String(g._id)) || 0;
        const safe = { ...g, id: String(g._id), coverUrl, favoritesCount };
        delete (safe as { passwordHash?: string }).passwordHash;
        delete (safe as { viewedSessionIds?: string[] }).viewedSessionIds;
        return safe;
      })
    );

    const mappedGalleries =
      supabaseStudioId && !req.query.clientId
        ? await listSupabaseGalleries(
            supabaseStudioId,
            typeof req.query.status === 'string' ? req.query.status : undefined
          )
        : [];
    const supabaseFavoriteCounts =
      supabaseStudioId && mappedGalleries.length > 0
        ? await getSupabaseFavoriteCounts(
            supabaseStudioId,
            mappedGalleries.map((gallery) => gallery.id)
          )
        : new Map<string, number>();
    const coverIds = mappedGalleries
      .map((gallery) => gallery.cover_photo_id)
      .filter((id): id is string => Boolean(id));
    const coverPhotos = coverIds.length
      ? await Photo.find({ studioId, supabasePhotoId: { $in: coverIds } }).lean()
      : [];
    const coverById = new Map(coverPhotos.map((photo) => [photo.supabasePhotoId, photo]));
    const mappedEnriched = await Promise.all(
      mappedGalleries.map(async (gallery) => {
        const cover = gallery.cover_photo_id ? coverById.get(gallery.cover_photo_id) : undefined;
        const coverUrl = cover
          ? await getPresignedReadUrl({
              photoId: String(cover._id),
              provider: cover.storageProvider,
              storageKey: cover.thumbnailKey || cover.storageKey,
              variant: cover.thumbnailKey ? 'thumb' : 'original',
            })
          : null;
        return {
          ...mapSupabaseGallery(gallery, studioId, supabaseFavoriteCounts.get(gallery.id) || 0),
          coverUrl,
        };
      })
    );

    const combinedGalleries = [...enriched, ...mappedEnriched].sort(
      (left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
    );
    res.json({ success: true, galleries: combinedGalleries });
  })
);

router.post(
  '/',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = createGallerySchema.parse(req.body);

    const { studio, effectiveStatus } = await resolveEffectiveSubscriptionState(studioId);
    if (effectiveStatus === 'expired') {
      throw new AppError(
        'Your subscription or 10-day free trial has expired. Upgrade your plan to create new galleries.',
        402,
        'SUBSCRIPTION_EXPIRED'
      );
    }

    const plan = getPlanDefinition(studio.planId);
    const maxGalleries = studio.maxGalleries ?? plan.maxGalleries;
    const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
    if (maxGalleries !== -1) {
      const [mongoCount, supabaseCount] = await Promise.all([
        Gallery.countDocuments({ studioId, status: { $ne: 'archived' } }),
        supabaseStudioId ? countSupabaseActiveGalleries(supabaseStudioId) : Promise.resolve(0),
      ]);
      const activeCount = mongoCount + supabaseCount;
      if (activeCount >= maxGalleries) {
        throw new AppError(
          `Gallery limit reached (${activeCount}/${maxGalleries} on ${plan.name} plan). Upgrade to create more galleries.`,
          403,
          'GALLERY_LIMIT_REACHED'
        );
      }
    }

    if (supabaseStudioId) {
      let linkedClient:
        | { name?: string; email?: string; phone?: string }
        | null = null;
      if (body.clientId) {
        if (!mongoose.isValidObjectId(body.clientId)) {
          throw new AppError('Invalid client ID.', 400, 'INVALID_CLIENT_ID');
        }
        linkedClient = await Client.findOne({ _id: body.clientId, studioId })
          .select('name email phone')
          .lean();
        if (!linkedClient) throw new AppError('Client not found in this studio.', 404, 'CLIENT_NOT_FOUND');
      }

      const passwordHash =
        body.password && body.password.trim().length > 0 ? await bcrypt.hash(body.password, 10) : null;
      let coverPhoto: IPhoto | null = null;
      if (body.coverPhotoId) {
        if (!mongoose.isValidObjectId(body.coverPhotoId)) {
          throw new AppError('Invalid cover photo ID.', 400, 'INVALID_PHOTO_ID');
        }
        coverPhoto = await Photo.findOne({ _id: body.coverPhotoId, studioId, uploadStatus: 'completed' });
        if (!coverPhoto) throw new AppError('Cover photo not found in studio.', 404, 'PHOTO_NOT_FOUND');
      }

      let gallery = await createSupabaseGallery(supabaseStudioId, {
        title: body.title.trim(),
        slug: slugify(body.title),
        description: body.description || '',
        client_name: body.clientName?.trim() || linkedClient?.name || null,
        client_email: body.clientEmail
          ? body.clientEmail.toLowerCase().trim()
          : linkedClient?.email?.toLowerCase() || null,
        client_phone: body.clientPhone?.trim() || linkedClient?.phone || null,
        event_type: body.eventType?.trim() || null,
        event_date: parseOptionalDate(body.eventDate)?.toISOString() || null,
        status: body.status || 'published',
        password_hash: passwordHash,
        expires_at: parseOptionalDate(body.expiresAt)?.toISOString() || null,
        allow_downloads: body.allowDownloads ?? true,
        allow_favorites: body.allowFavorites ?? true,
        allow_comments: body.allowComments ?? true,
        allow_selection: body.allowSelection ?? true,
        selection_limit: body.selectionLimit ?? null,
        watermark_enabled: body.watermarkEnabled ?? false,
        white_label: Boolean(body.whiteLabel && plan.capabilities.whiteLabelGalleries),
      });

      if (coverPhoto) {
        await syncMongoPhotosToSupabase(studioId, gallery.id, [coverPhoto]);
        if (!coverPhoto.supabasePhotoId) {
          throw new AppError('Unable to map the gallery cover photo.', 502, 'PHOTO_METADATA_SYNC_FAILED');
        }
        const updated = await updateSupabaseGallery(supabaseStudioId, gallery.id, {
          cover_photo_id: coverPhoto.supabasePhotoId,
        });
        if (!updated) throw new AppError('Created gallery could not be reloaded.', 502, 'GALLERY_RELOAD_FAILED');
        gallery = updated;
      }

      await recordActivity({
        studioId,
        userId: req.user!._id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'gallery.created',
        resourceType: 'Gallery',
        resourceId: gallery.id,
        details: { title: gallery.title, shareToken: gallery.share_token },
      });
      res.status(201).json({ success: true, gallery: mapSupabaseGallery(gallery, studioId) });
      return;
    }

    const shareToken = crypto.randomBytes(16).toString('hex');
    const passwordHash =
      body.password && body.password.trim().length > 0 ? await bcrypt.hash(body.password, 10) : undefined;

    const gallery = await Gallery.create({
      studioId,
      clientId: body.clientId || undefined,
      clientName: body.clientName?.trim() || undefined,
      clientEmail: body.clientEmail ? body.clientEmail.toLowerCase().trim() : undefined,
      clientPhone: body.clientPhone?.trim() || undefined,
      eventType: body.eventType?.trim() || undefined,
      eventDate: parseOptionalDate(body.eventDate),
      coverPhotoId: body.coverPhotoId && mongoose.isValidObjectId(body.coverPhotoId) ? body.coverPhotoId : undefined,
      selectionLimit: body.selectionLimit ?? null,
      selectionStatus: 'open',
      title: body.title.trim(),
      slug: slugify(body.title),
      description: body.description || '',
      shareToken,
      status: body.status || 'published',
      isPasswordProtected: Boolean(passwordHash),
      passwordHash,
      expiresAt: parseOptionalDate(body.expiresAt),
      allowDownloads: body.allowDownloads ?? true,
      allowFavorites: body.allowFavorites ?? true,
      allowComments: body.allowComments ?? true,
      allowSelection: body.allowSelection ?? true,
      watermarkEnabled: body.watermarkEnabled ?? false,
      whiteLabel: Boolean(body.whiteLabel && plan.capabilities.whiteLabelGalleries),
    });

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'gallery.created',
      resourceType: 'Gallery',
      resourceId: String(gallery._id),
      details: { title: gallery.title, shareToken: gallery.shareToken },
    });

    const obj = gallery.toObject();
    delete obj.passwordHash;
    res.status(201).json({ success: true, gallery: { ...obj, id: String(gallery._id) } });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const gallery = await getSupabaseGallery(supabaseStudioId, req.params.id);
      if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

      const [photoPairs, favorites, comments, submissions] = await Promise.all([
        getSupabaseGalleryPhotos(supabaseStudioId, gallery.id),
        getSupabaseFavorites(supabaseStudioId, gallery.id),
        getSupabaseComments(supabaseStudioId, gallery.id),
        getSupabaseSubmissions(supabaseStudioId, gallery.id),
      ]);
      const completedPairs = photoPairs.filter((entry) => entry.photo.upload_status === 'completed');
      const mongoPhotos = await getMongoPhotosForSupabaseIds(
        studioId,
        completedPairs.map((entry) => entry.photo.id)
      );
      const visiblePairs = completedPairs.filter((entry) => mongoPhotos.has(entry.photo.id));
      const photoBySupabaseId = new Map(visiblePairs.map((entry) => [entry.photo.id, entry]));
      const enrichedPhotos = await Promise.all(
        visiblePairs.map(async ({ photo }, index) => {
          const mongoPhoto = mongoPhotos.get(photo.id);
          if (!mongoPhoto) throw new AppError('Photo storage mapping is unavailable.', 502, 'PHOTO_MAPPING_MISSING');
          const [url, thumbnailUrl] = await Promise.all([
            getPresignedReadUrl({
              photoId: String(mongoPhoto._id),
              provider: mongoPhoto.storageProvider,
              storageKey: mongoPhoto.storageKey,
            }),
            getPresignedReadUrl({
              photoId: String(mongoPhoto._id),
              provider: mongoPhoto.storageProvider,
              storageKey: mongoPhoto.thumbnailKey || mongoPhoto.storageKey,
              variant: mongoPhoto.thumbnailKey ? 'thumb' : 'original',
            }),
          ]);
          return {
            _id: String(mongoPhoto._id),
            id: String(mongoPhoto._id),
            supabasePhotoId: photo.id,
            filename: photo.filename,
            originalFilename: photo.original_filename,
            mimeType: photo.mime_type,
            fileType: photo.file_type,
            extension: photo.extension,
            sortOrder: photo.sort_order,
            sizeBytes: Number(photo.size_bytes),
            width: photo.width,
            height: photo.height,
            uploadStatus: photo.upload_status,
            createdAt: photo.created_at,
            updatedAt: photo.updated_at,
            url,
            thumbnailUrl,
            photoNumber: index + 1,
            favoritesCount: favorites.filter((favorite) => favorite.photo_id === photo.id).length,
            comments: comments
              .filter((comment) => comment.photo_id === photo.id)
              .map((comment) => ({
                id: comment.id,
                photoId: String(mongoPhoto._id),
                authorName: comment.author_name,
                text: comment.body,
                createdAt: comment.created_at,
              })),
          };
        })
      );

      const mongoIdBySupabaseId = new Map(
        Array.from(mongoPhotos.entries()).map(([supabaseId, photo]) => [supabaseId, String(photo._id)])
      );
      const enrichedFavorites = favorites.flatMap((favorite) => {
        const photoId = mongoIdBySupabaseId.get(favorite.photo_id);
        const photo = photoBySupabaseId.get(favorite.photo_id);
        if (!photoId) return [];
        const enrichedPhoto = enrichedPhotos.find((entry) => entry.supabasePhotoId === favorite.photo_id);
        return [
          {
            ...favorite,
            id: favorite.id,
            photoId,
            photoNumber: enrichedPhoto?.photoNumber || null,
            filename: photo?.photo.original_filename || null,
            url: enrichedPhoto?.url || null,
            thumbnailUrl: enrichedPhoto?.thumbnailUrl || null,
          },
        ];
      });
      const mappedComments = comments.map((comment) => ({
        ...comment,
        id: comment.id,
        photoId: comment.photo_id ? mongoIdBySupabaseId.get(comment.photo_id) || null : null,
        text: comment.body,
      }));
      const mappedSubmissions = submissions.map((submission) => ({
        ...submission,
        id: submission.id,
        selectedPhotoIds: submission.selected_photo_ids
          .map((id) => mongoIdBySupabaseId.get(id))
          .filter((id): id is string => Boolean(id)),
        submissionReference: submission.submission_reference,
        submissionStatus: submission.submission_status,
        submittedAt: submission.submitted_at,
      }));
      const uniqueSelectedPhotoIds = new Set(favorites.map((favorite) => favorite.photo_id));
      const analytics = {
        totalPhotos: enrichedPhotos.length,
        totalSizeBytes: enrichedPhotos.reduce((sum, photo) => sum + photo.sizeBytes, 0),
        viewCount: Number(gallery.view_count),
        totalFavorites: favorites.length,
        uniqueSelectedPhotos: uniqueSelectedPhotoIds.size,
        totalComments: comments.length,
        totalSubmissions: submissions.length,
        selectionStatus: gallery.selection_status,
        submissionReference: submissions[0]?.submission_reference || null,
        lastAccessedAt: gallery.last_accessed_at,
      };
      const coverPhoto =
        (gallery.cover_photo_id &&
          enrichedPhotos.find((photo) => photo.supabasePhotoId === gallery.cover_photo_id)) ||
        enrichedPhotos[0] ||
        null;

      res.json({
        success: true,
        gallery: {
          ...mapSupabaseGallery(gallery, studioId),
          coverUrl: coverPhoto?.thumbnailUrl || coverPhoto?.url || null,
          analytics,
        },
        analytics,
        photos: enrichedPhotos,
        favorites: enrichedFavorites,
        submissions: mappedSubmissions,
        comments: mappedComments,
      });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId })
      .populate('clientId', 'name email phone')
      .lean();
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const [photos, favorites, comments, submissions] = await Promise.all([
      Photo.find(buildGalleryPhotoFilter(gallery._id, { uploadStatus: 'completed' }))
        .sort({ sortOrder: 1, createdAt: 1 })
        .lean(),
      Favorite.find({ galleryId: gallery._id }).sort({ createdAt: 1 }).lean(),
      Comment.find({ galleryId: gallery._id }).sort({ createdAt: 1 }).lean(),
      Submission.find({ galleryId: gallery._id, studioId }).sort({ submittedAt: -1 }).lean(),
    ]);

    const photoNumberMap = new Map<string, number>();
    photos.forEach((p, idx) => photoNumberMap.set(String(p._id), idx + 1));

    const enrichedPhotos = await Promise.all(
      photos.map(async (p, idx) => {
        const [url, thumbnailUrl] = await Promise.all([
          getPresignedReadUrl({ photoId: String(p._id), provider: p.storageProvider, storageKey: p.storageKey }),
          getPresignedReadUrl({
            photoId: String(p._id),
            provider: p.storageProvider,
            storageKey: p.thumbnailKey || p.storageKey,
            variant: p.thumbnailKey ? 'thumb' : 'original',
          }),
        ]);
        return {
          ...p,
          id: String(p._id),
          photoNumber: idx + 1,
          url,
          thumbnailUrl,
          favoritesCount: favorites.filter((f) => String(f.photoId) === String(p._id)).length,
          comments: comments.filter((c) => String(c.photoId) === String(p._id)),
        };
      })
    );

    const photoById = new Map(enrichedPhotos.map((p) => [p.id, p]));
    const enrichedFavorites = favorites.map((f) => {
      const p = photoById.get(String(f.photoId));
      return {
        ...f,
        id: String(f._id),
        photoId: String(f.photoId),
        photoNumber: photoNumberMap.get(String(f.photoId)) || null,
        filename: p?.filename || null,
        url: p?.url || null,
        thumbnailUrl: p?.thumbnailUrl || null,
      };
    });

    const coverPhoto =
      (gallery.coverPhotoId && photoById.get(String(gallery.coverPhotoId))) || enrichedPhotos[0] || null;
    const uniqueFavPhotoIds = new Set(favorites.map((f) => String(f.photoId)));

    const analytics = {
      totalPhotos: enrichedPhotos.length,
      totalSizeBytes: enrichedPhotos.reduce((sum, p) => sum + (p.sizeBytes || 0), 0),
      viewCount: gallery.viewCount || 0,
      totalFavorites: favorites.length,
      uniqueSelectedPhotos: uniqueFavPhotoIds.size,
      totalComments: comments.length,
      totalSubmissions: submissions.length,
      selectionStatus: gallery.selectionStatus || 'open',
      submissionReference: gallery.submissionReference || submissions[0]?.submissionReference || null,
      lastAccessedAt: gallery.lastAccessedAt || null,
    };

    const safeGallery = {
      ...gallery,
      id: String(gallery._id),
      coverUrl: coverPhoto?.thumbnailUrl || coverPhoto?.url || null,
      analytics,
    };
    delete (safeGallery as { passwordHash?: string }).passwordHash;
    delete (safeGallery as { viewedSessionIds?: string[] }).viewedSessionIds;

    res.json({
      success: true,
      gallery: safeGallery,
      analytics,
      photos: enrichedPhotos,
      favorites: enrichedFavorites,
      submissions: submissions.map((s) => ({ ...s, id: String(s._id) })),
      comments: comments.map((c) => ({ ...c, id: String(c._id) })),
    });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const body = updateGallerySchema.parse(req.body);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const current = await getSupabaseGallery(supabaseStudioId, req.params.id);
      if (!current) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

      const updates: Partial<SupabaseGalleryRow> = {};
      if (body.title !== undefined) {
        updates.title = body.title.trim();
        updates.slug = slugify(body.title);
      }
      if (body.description !== undefined) updates.description = body.description;
      if (body.clientId !== undefined && body.clientId) {
        if (!mongoose.isValidObjectId(body.clientId)) {
          throw new AppError('Invalid client ID.', 400, 'INVALID_CLIENT_ID');
        }
        const client = await Client.findOne({ _id: body.clientId, studioId }).select('name email phone').lean();
        if (!client) throw new AppError('Client not found in this studio.', 404, 'CLIENT_NOT_FOUND');
        updates.client_name = body.clientName?.trim() || client.name;
        updates.client_email = body.clientEmail
          ? body.clientEmail.toLowerCase().trim()
          : client.email.toLowerCase();
        updates.client_phone = body.clientPhone?.trim() || client.phone || null;
      } else {
        if (body.clientName !== undefined) updates.client_name = body.clientName?.trim() || null;
        if (body.clientEmail !== undefined) {
          updates.client_email = body.clientEmail ? body.clientEmail.toLowerCase().trim() : null;
        }
        if (body.clientPhone !== undefined) updates.client_phone = body.clientPhone?.trim() || null;
      }
      if (body.eventType !== undefined) updates.event_type = body.eventType?.trim() || null;
      if (body.eventDate !== undefined) updates.event_date = parseOptionalDate(body.eventDate)?.toISOString() || null;
      if (body.selectionLimit !== undefined) updates.selection_limit = body.selectionLimit ?? null;
      if (body.status !== undefined) updates.status = body.status;
      if (body.expiresAt !== undefined) updates.expires_at = parseOptionalDate(body.expiresAt)?.toISOString() || null;
      if (body.allowDownloads !== undefined) updates.allow_downloads = body.allowDownloads;
      if (body.allowFavorites !== undefined) updates.allow_favorites = body.allowFavorites;
      if (body.allowComments !== undefined) updates.allow_comments = body.allowComments;
      if (body.allowSelection !== undefined) updates.allow_selection = body.allowSelection;
      if (body.watermarkEnabled !== undefined) updates.watermark_enabled = body.watermarkEnabled;
      if (body.whiteLabel !== undefined) {
        const studio = await Studio.findById(studioId);
        if (!studio) throw new AppError('Studio not found.', 404, 'STUDIO_NOT_FOUND');
        updates.white_label = Boolean(body.whiteLabel && getPlanDefinition(studio.planId).capabilities.whiteLabelGalleries);
      }
      if (body.password !== undefined) {
        updates.password_hash =
          body.password === null || body.password === '' ? null : await bcrypt.hash(body.password, 10);
      }
      if (body.coverPhotoId !== undefined) {
        if (!body.coverPhotoId) {
          updates.cover_photo_id = null;
        } else {
          if (!mongoose.isValidObjectId(body.coverPhotoId)) {
            throw new AppError('Invalid cover photo ID.', 400, 'INVALID_PHOTO_ID');
          }
          const cover = await Photo.findOne({
            _id: body.coverPhotoId,
            studioId,
            uploadStatus: 'completed',
          });
          if (!cover) throw new AppError('Cover photo not found in studio.', 404, 'PHOTO_NOT_FOUND');
          await syncMongoPhotosToSupabase(studioId, current.id, [cover]);
          if (!cover.supabasePhotoId) {
            throw new AppError('Unable to map the gallery cover photo.', 502, 'PHOTO_METADATA_SYNC_FAILED');
          }
          updates.cover_photo_id = cover.supabasePhotoId;
        }
      }

      const updated = Object.keys(updates).length
        ? await updateSupabaseGallery(supabaseStudioId, current.id, updates)
        : current;
      if (!updated) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      res.json({ success: true, gallery: mapSupabaseGallery(updated, studioId) });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId });
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    if (body.title !== undefined) gallery.title = body.title.trim();
    if (body.description !== undefined) gallery.description = body.description;
    if (body.clientId !== undefined) gallery.clientId = body.clientId ? (body.clientId as never) : undefined;
    if (body.clientName !== undefined) gallery.clientName = body.clientName?.trim() || undefined;
    if (body.clientEmail !== undefined) {
      gallery.clientEmail = body.clientEmail ? body.clientEmail.toLowerCase().trim() : undefined;
    }
    if (body.clientPhone !== undefined) gallery.clientPhone = body.clientPhone?.trim() || undefined;
    if (body.eventType !== undefined) gallery.eventType = body.eventType?.trim() || undefined;
    if (body.eventDate !== undefined) gallery.eventDate = parseOptionalDate(body.eventDate);
    if (body.selectionLimit !== undefined) gallery.selectionLimit = body.selectionLimit ?? null;
    if (body.status !== undefined) gallery.status = body.status;
    if (body.expiresAt !== undefined) gallery.expiresAt = parseOptionalDate(body.expiresAt);
    if (body.allowDownloads !== undefined) gallery.allowDownloads = body.allowDownloads;
    if (body.allowFavorites !== undefined) gallery.allowFavorites = body.allowFavorites;
    if (body.allowComments !== undefined) gallery.allowComments = body.allowComments;
    if (body.allowSelection !== undefined) gallery.allowSelection = body.allowSelection;
    if (body.watermarkEnabled !== undefined) gallery.watermarkEnabled = body.watermarkEnabled;
    if (body.coverPhotoId !== undefined) {
      if (body.coverPhotoId) {
        if (!mongoose.isValidObjectId(body.coverPhotoId)) {
          throw new AppError('Invalid cover photo ID.', 400, 'INVALID_PHOTO_ID');
        }
        const cover = await Photo.findOne({ _id: body.coverPhotoId, studioId });
        if (!cover) throw new AppError('Cover photo not found in studio.', 404, 'PHOTO_NOT_FOUND');
        gallery.coverPhotoId = cover._id;
      } else {
        gallery.coverPhotoId = undefined;
      }
    }

    if (body.password !== undefined) {
      if (body.password === null || body.password === '') {
        gallery.isPasswordProtected = false;
        gallery.passwordHash = undefined;
      } else {
        gallery.isPasswordProtected = true;
        gallery.passwordHash = await bcrypt.hash(body.password, 10);
      }
    }

    await gallery.save();
    const obj = gallery.toObject();
    delete obj.passwordHash;
    delete (obj as { viewedSessionIds?: string[] }).viewedSessionIds;
    res.json({ success: true, gallery: { ...obj, id: String(gallery._id) } });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const deleted = await deleteSupabaseGallery(supabaseStudioId, req.params.id);
      if (!deleted) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      res.json({ success: true, message: 'Gallery metadata deleted; original photo files were preserved.' });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId });
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const galleryPhotos = await Photo.find(buildGalleryPhotoFilter(gallery._id, { studioId }))
      .select('_id galleryId galleryIds')
      .lean();

    for (const p of galleryPhotos) {
      const remaining = (p.galleryIds || []).filter((gid) => String(gid) !== String(gallery._id));
      const hasOther =
        remaining.length > 0 || (p.galleryId && String(p.galleryId) !== String(gallery._id));
      if (!hasOther) {
        await deleteStudioStoredFile({
          studioId,
          targetId: String(p._id),
          userId: req.user?.id,
          actorEmail: req.user?.email,
          actorRole: req.user?.role,
        });
      }
    }

    await Photo.updateMany(
      { studioId, galleryIds: gallery._id },
      { $pull: { galleryIds: gallery._id } }
    );
    await Photo.updateMany({ galleryId: gallery._id, studioId }, { $unset: { galleryId: 1 } });
    await Promise.all([
      Favorite.deleteMany({ galleryId: gallery._id }),
      Comment.deleteMany({ galleryId: gallery._id }),
      Submission.deleteMany({ galleryId: gallery._id }),
    ]);
    await gallery.deleteOne();

    res.json({ success: true, message: 'Gallery and its exclusive photos deleted from cloud storage.' });
  })
);

// Link existing Cloud Photos to this gallery WITHOUT duplicating storage objects
router.post(
  '/:id/link-photos',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    const { photoIds } = z
      .object({
        photoIds: z.array(z.string().min(1)).min(1).max(500),
      })
      .parse(req.body);

    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const gallery = await getSupabaseGallery(supabaseStudioId, req.params.id);
      if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const invalidId = photoIds.find((id) => !mongoose.isValidObjectId(id));
      if (invalidId) {
        throw new AppError(`Invalid photo ID: ${invalidId}`, 400, 'INVALID_PHOTO_ID');
      }
      const uniqueIds = Array.from(new Set(photoIds));
      const photos = await Photo.find({ _id: { $in: uniqueIds }, studioId });
      if (photos.length !== uniqueIds.length) {
        throw new AppError('One or more photos were not found in your studio.', 404, 'PHOTO_NOT_FOUND');
      }
      await syncMongoPhotosToSupabase(studioId, gallery.id, photos);
      await recordActivity({
        studioId,
        userId: req.user!._id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'gallery.photos_linked',
        resourceType: 'Gallery',
        resourceId: gallery.id,
        details: { linkedCount: uniqueIds.length },
      });
      const updatedGallery = await getSupabaseGallery(supabaseStudioId, gallery.id);
      res.json({
        success: true,
        linkedCount: uniqueIds.length,
        gallery: updatedGallery ? mapSupabaseGallery(updatedGallery, studioId) : null,
      });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId });
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const invalidId = photoIds.find((id) => !mongoose.isValidObjectId(id));
    if (invalidId) {
      throw new AppError(`Invalid photo ID: ${invalidId}`, 400, 'INVALID_PHOTO_ID');
    }

    const uniqueIds = Array.from(new Set(photoIds));
    const ownedPhotos = await Photo.find({ _id: { $in: uniqueIds }, studioId }).select('_id galleryId');
    if (ownedPhotos.length !== uniqueIds.length) {
      throw new AppError('One or more photos were not found in your studio.', 404, 'PHOTO_NOT_FOUND');
    }

    // Link via $addToSet on galleryIds; set primary galleryId only if unset
    await Photo.updateMany(
      { _id: { $in: uniqueIds }, studioId },
      { $addToSet: { galleryIds: gallery._id } }
    );
    await Photo.updateMany(
      { _id: { $in: uniqueIds }, studioId, galleryId: { $exists: false } },
      { $set: { galleryId: gallery._id } }
    );
    await Photo.updateMany(
      { _id: { $in: uniqueIds }, studioId, galleryId: null },
      { $set: { galleryId: gallery._id } }
    );

    await syncGalleryStats(gallery._id);
    const updatedGallery = await Gallery.findById(gallery._id).select('-passwordHash -viewedSessionIds').lean();

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'gallery.photos_linked',
      resourceType: 'Gallery',
      resourceId: String(gallery._id),
      details: { linkedCount: uniqueIds.length },
    });

    res.json({
      success: true,
      linkedCount: uniqueIds.length,
      gallery: updatedGallery ? { ...updatedGallery, id: String(updatedGallery._id) } : null,
    });
  })
);

// Unlink a photo from this gallery WITHOUT deleting its R2/local storage object
router.delete(
  '/:id/photos/:photoId',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      if (!mongoose.isValidObjectId(req.params.photoId)) {
        throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');
      }
      const gallery = await getSupabaseGallery(supabaseStudioId, req.params.id);
      if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const photo = await Photo.findOne({
        _id: req.params.photoId,
        studioId,
        supabasePhotoId: { $exists: true },
      });
      if (!photo?.supabasePhotoId) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');
      await unlinkSupabasePhoto(supabaseStudioId, gallery.id, photo.supabasePhotoId);
      res.json({ success: true, message: 'Photo removed from gallery; original file was preserved.' });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.photoId)) {
      throw new AppError('Gallery or photo not found.', 404, 'NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId });
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const photo = await Photo.findOne({ _id: req.params.photoId, studioId });
    if (!photo) throw new AppError('Photo not found.', 404, 'PHOTO_NOT_FOUND');

    const remainingGalleryIds = (photo.galleryIds || []).filter((gid) => String(gid) !== String(gallery._id));
    const hasOtherGallery =
      remainingGalleryIds.length > 0 ||
      Boolean(photo.galleryId && String(photo.galleryId) !== String(gallery._id));

    if (!hasOtherGallery) {
      await deleteStudioStoredFile({
        studioId,
        targetId: String(photo._id),
        userId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
      });
    } else {
      photo.galleryIds = remainingGalleryIds;
      if (photo.galleryId && String(photo.galleryId) === String(gallery._id)) {
        photo.galleryId = remainingGalleryIds[0] || undefined;
      }
      await photo.save();

      await Favorite.deleteMany({ galleryId: gallery._id, photoId: photo._id });
      await syncGalleryStats(gallery._id);
    }

    res.json({
      success: true,
      message: hasOtherGallery
        ? 'Photo removed from gallery (kept in other linked galleries).'
        : 'Photo deleted from gallery and cloud storage.',
    });
  })
);

router.get(
  '/:id/selections',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
  if (isUuid(req.params.id)) {
    const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
    if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    const gallery = await getSupabaseGallery(supabaseStudioId, req.params.id);
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    const [photoPairs, favorites, comments, submissions] = await Promise.all([
      getSupabaseGalleryPhotos(supabaseStudioId, gallery.id),
      getSupabaseFavorites(supabaseStudioId, gallery.id),
      getSupabaseComments(supabaseStudioId, gallery.id),
      getSupabaseSubmissions(supabaseStudioId, gallery.id),
    ]);
    const completedPairs = photoPairs.filter((entry) => entry.photo.upload_status === 'completed');
    const mongoPhotos = await getMongoPhotosForSupabaseIds(
      studioId,
      completedPairs.map((entry) => entry.photo.id)
    );
    const visiblePairs = completedPairs.filter((entry) => mongoPhotos.has(entry.photo.id));
    const photoBySupabaseId = new Map(visiblePairs.map((entry, index) => [entry.photo.id, { entry, index }]));
    const mongoIdBySupabaseId = new Map(
      Array.from(mongoPhotos.entries()).map(([supabaseId, photo]) => [supabaseId, String(photo._id)])
    );
    const enrichedFavorites = await Promise.all(
      favorites.map(async (favorite) => {
        const entry = photoBySupabaseId.get(favorite.photo_id);
        const mongoPhoto = mongoPhotos.get(favorite.photo_id);
        const [url, thumbnailUrl] = mongoPhoto
          ? await Promise.all([
              getPresignedReadUrl({
                photoId: String(mongoPhoto._id),
                provider: mongoPhoto.storageProvider,
                storageKey: mongoPhoto.storageKey,
              }),
              getPresignedReadUrl({
                photoId: String(mongoPhoto._id),
                provider: mongoPhoto.storageProvider,
                storageKey: mongoPhoto.thumbnailKey || mongoPhoto.storageKey,
                variant: mongoPhoto.thumbnailKey ? 'thumb' : 'original',
              }),
            ])
          : [null, null];
        return {
          ...favorite,
          id: favorite.id,
          photoId: mongoIdBySupabaseId.get(favorite.photo_id) || favorite.photo_id,
          photoNumber: entry ? entry.index + 1 : null,
          filename: entry?.entry.photo.original_filename || null,
          url,
          thumbnailUrl,
        };
      })
    );
    const mappedSubmissions = submissions.map((submission) => ({
      ...submission,
      id: submission.id,
      selectedPhotoIds: submission.selected_photo_ids
        .map((id) => mongoIdBySupabaseId.get(id))
        .filter((id): id is string => Boolean(id)),
      submissionReference: submission.submission_reference,
      submissionStatus: submission.submission_status,
      submittedAt: submission.submitted_at,
    }));
    const mappedComments = comments.map((comment) => ({
      ...comment,
      id: comment.id,
      photoId: comment.photo_id ? mongoIdBySupabaseId.get(comment.photo_id) || null : null,
      text: comment.body,
    }));
    const uniqueSelected = new Set(favorites.map((favorite) => favorite.photo_id));
    const analytics = {
      totalPhotos: visiblePairs.length,
      viewCount: Number(gallery.view_count),
      totalFavorites: favorites.length,
      uniqueSelectedPhotos: uniqueSelected.size,
      totalComments: comments.length,
      totalSubmissions: submissions.length,
      selectionStatus: gallery.selection_status,
      submissionReference: submissions[0]?.submission_reference || null,
      lastAccessedAt: gallery.last_accessed_at,
    };
    res.json({
      success: true,
      gallery: mapSupabaseGallery(gallery, studioId),
      analytics,
      selectionSummary: {
        submittedAt: gallery.selection_submitted_at,
        submittedBy: gallery.selection_submitted_by,
        submittedEmail: gallery.selection_submitted_email,
        message: gallery.selection_message,
        selectionStatus: gallery.selection_status,
        submissionReference: submissions[0]?.submission_reference || null,
        totalSelected: uniqueSelected.size,
      },
      favorites: enrichedFavorites,
      submissions: mappedSubmissions,
      comments: mappedComments,
    });
    return;
  }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId })
      .select('-passwordHash -viewedSessionIds')
      .lean();
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const [photos, favorites, comments, submissions] = await Promise.all([
      Photo.find(buildGalleryPhotoFilter(gallery._id, { uploadStatus: 'completed' }))
        .sort({ sortOrder: 1, createdAt: 1 })
        .lean(),
      Favorite.find({ galleryId: gallery._id }).sort({ createdAt: 1 }).lean(),
      Comment.find({ galleryId: gallery._id }).sort({ createdAt: -1 }).lean(),
      Submission.find({ galleryId: gallery._id, studioId }).sort({ submittedAt: -1 }).lean(),
    ]);

    const photoIndexMap = new Map<string, { index: number; photo: (typeof photos)[number] }>();
    photos.forEach((p, idx) => photoIndexMap.set(String(p._id), { index: idx + 1, photo: p }));

    const enrichedFavorites = await Promise.all(
      favorites.map(async (f) => {
        const entry = photoIndexMap.get(String(f.photoId));
        const p = entry?.photo;
        const [url, thumbnailUrl] = p
          ? await Promise.all([
              getPresignedReadUrl({ photoId: String(p._id), provider: p.storageProvider, storageKey: p.storageKey }),
              getPresignedReadUrl({
                photoId: String(p._id),
                provider: p.storageProvider,
                storageKey: p.thumbnailKey || p.storageKey,
                variant: p.thumbnailKey ? 'thumb' : 'original',
              }),
            ])
          : [null, null];

        return {
          ...f,
          id: String(f._id),
          photoId: String(f.photoId),
          photoNumber: entry?.index || null,
          filename: p?.filename || null,
          url,
          thumbnailUrl,
        };
      })
    );

    const uniqueSelected = new Set(favorites.map((f) => String(f.photoId)));
    const analytics = {
      totalPhotos: photos.length,
      viewCount: gallery.viewCount || 0,
      totalFavorites: favorites.length,
      uniqueSelectedPhotos: uniqueSelected.size,
      totalComments: comments.length,
      totalSubmissions: submissions.length,
      selectionStatus: gallery.selectionStatus || 'open',
      submissionReference: gallery.submissionReference || submissions[0]?.submissionReference || null,
      lastAccessedAt: gallery.lastAccessedAt || null,
    };

    res.json({
      success: true,
      gallery: { ...gallery, id: String(gallery._id) },
      analytics,
      selectionSummary: {
        submittedAt: gallery.selectionSubmittedAt || null,
        submittedBy: gallery.selectionSubmittedBy || null,
        submittedEmail: gallery.selectionSubmittedEmail || null,
        message: gallery.selectionMessage || null,
        selectionStatus: gallery.selectionStatus || 'open',
        submissionReference: gallery.submissionReference || submissions[0]?.submissionReference || null,
        totalSelected: uniqueSelected.size,
      },
      favorites: enrichedFavorites,
      submissions: submissions.map((s) => ({ ...s, id: String(s._id) })),
      comments: comments.map((c) => ({ ...c, id: String(c._id) })),
    });
  })
);

router.delete(
  '/:id/favorites/:favoriteId',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId || !isUuid(req.params.favoriteId)) {
        throw new AppError('Favorite not found.', 404, 'FAVORITE_NOT_FOUND');
      }
      const deleted = await deleteSupabaseFavorite(supabaseStudioId, req.params.id, req.params.favoriteId);
      if (!deleted) throw new AppError('Favorite not found.', 404, 'FAVORITE_NOT_FOUND');
      res.json({ success: true, message: 'Favorite removed.' });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.favoriteId)) {
      throw new AppError('Favorite not found.', 404, 'FAVORITE_NOT_FOUND');
    }

    const deleted = await Favorite.findOneAndDelete({
      _id: req.params.favoriteId,
      galleryId: req.params.id,
      studioId,
    });
    if (!deleted) throw new AppError('Favorite not found.', 404, 'FAVORITE_NOT_FOUND');

    res.json({ success: true, message: 'Favorite removed.' });
  })
);

router.post(
  '/:id/reopen-selection',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const gallery = await reopenSupabaseGallerySelection(supabaseStudioId, req.params.id);
      if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      await recordActivity({
        studioId,
        userId: req.user!._id,
        actorEmail: req.user!.email,
        actorRole: req.user!.role,
        action: 'gallery.selection_reopened',
        resourceType: 'Gallery',
        resourceId: gallery.id,
        details: { submissionReference: gallery.selection_submitted_at },
      });
      res.json({
        success: true,
        message: 'Gallery selection reopened for client edits.',
        gallery: mapSupabaseGallery(gallery, studioId),
      });
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId });
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    gallery.selectionStatus = 'reopened';
    await gallery.save();

    const latestSubmission = await Submission.findOneAndUpdate(
      { galleryId: gallery._id, studioId },
      { $set: { submissionStatus: 'reopened', reopenedAt: new Date() } },
      { sort: { submittedAt: -1 }, new: true }
    );

    await recordActivity({
      studioId,
      userId: req.user!._id,
      actorEmail: req.user!.email,
      actorRole: req.user!.role,
      action: 'gallery.selection_reopened',
      resourceType: 'Gallery',
      resourceId: String(gallery._id),
      details: { submissionReference: latestSubmission?.submissionReference || gallery.submissionReference },
    });

    const obj = gallery.toObject();
    delete obj.passwordHash;
    delete (obj as { viewedSessionIds?: string[] }).viewedSessionIds;

    res.json({
      success: true,
      message: 'Gallery selection reopened for client edits.',
      gallery: { ...obj, id: String(gallery._id) },
      submission: latestSubmission ? { ...latestSubmission.toObject(), id: String(latestSubmission._id) } : null,
    });
  })
);

router.post(
  '/:id/download-favorites-zip',
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const studioId = resolveStudioId(req);
    if (isUuid(req.params.id)) {
      const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
      if (!supabaseStudioId) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const gallery = await getSupabaseGallery(supabaseStudioId, req.params.id);
      if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
      const body = z
        .object({
          photoIds: z.array(z.string()).optional(),
          clientSessionId: z.string().optional(),
        })
        .parse(req.body || {});
      const [photoPairs, favorites, submissions] = await Promise.all([
        getSupabaseGalleryPhotos(supabaseStudioId, gallery.id),
        getSupabaseFavorites(supabaseStudioId, gallery.id),
        getSupabaseSubmissions(supabaseStudioId, gallery.id),
      ]);
      const galleryPhotoIds = new Set(
        photoPairs.filter((entry) => entry.photo.upload_status === 'completed').map((entry) => entry.photo.id)
      );
      let targetSupabasePhotoIds: string[] = [];

      if (body.photoIds?.length) {
        const requestedPhotos = await Photo.find({
          _id: { $in: body.photoIds.filter((id) => mongoose.isValidObjectId(id)) },
          studioId,
        })
          .select('_id supabasePhotoId')
          .lean();
        if (requestedPhotos.length !== body.photoIds.length) {
          throw new AppError('One or more selected photos are invalid.', 400, 'INVALID_PHOTO_SELECTION');
        }
        targetSupabasePhotoIds = requestedPhotos
          .map((photo) => photo.supabasePhotoId)
          .filter((id): id is string => Boolean(id));
      } else {
        const matchingFavorites = body.clientSessionId
          ? favorites.filter(
              (favorite) =>
                favorite.client_session_id === body.clientSessionId ||
                favorite.visitor_id === body.clientSessionId
            )
          : favorites;
        targetSupabasePhotoIds = Array.from(new Set(matchingFavorites.map((favorite) => favorite.photo_id)));
        if (!targetSupabasePhotoIds.length && submissions.length) {
          const submission = body.clientSessionId
            ? submissions.find((item) => item.client_session_id === body.clientSessionId)
            : submissions[0];
          targetSupabasePhotoIds = submission?.selected_photo_ids || [];
        }
      }

      const invalidSelection = targetSupabasePhotoIds.some((id) => !galleryPhotoIds.has(id));
      if (invalidSelection) {
        throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
      }
      if (!targetSupabasePhotoIds.length) {
        throw new AppError('No favorite or selected photos found to export.', 404, 'NO_FAVORITES');
      }

      const photos = await Photo.find({
        studioId,
        supabasePhotoId: { $in: targetSupabasePhotoIds },
        uploadStatus: 'completed',
      });
      if (photos.length === 0) {
        throw new AppError('No matching original photos found in gallery.', 404, 'NO_PHOTOS');
      }
      const safeGalleryTitle = gallery.title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/(^_|_$)/g, '').slice(0, 48);
      await streamPhotosAsZip(res, photos, `${safeGalleryTitle || 'Gallery'}_Favorites.zip`);
      return;
    }

    if (!mongoose.isValidObjectId(req.params.id)) {
      throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
    }

    const gallery = await Gallery.findOne({ _id: req.params.id, studioId }).lean();
    if (!gallery) throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');

    const body = z
      .object({
        photoIds: z.array(z.string()).optional(),
        clientSessionId: z.string().optional(),
      })
      .parse(req.body || {});

    let targetPhotoIds: string[] = [];

    if (body.photoIds && body.photoIds.length > 0) {
      targetPhotoIds = body.photoIds;
    } else {
      const favFilter: Record<string, unknown> = { galleryId: gallery._id };
      if (body.clientSessionId) {
        favFilter.$or = [{ clientSessionId: body.clientSessionId }, { clientKey: body.clientSessionId }];
      }
      const favorites = await Favorite.find(favFilter).select('photoId').lean();
      if (favorites.length > 0) {
        targetPhotoIds = Array.from(new Set(favorites.map((f) => String(f.photoId))));
      } else {
        const latestSubmission = await Submission.findOne({ galleryId: gallery._id, studioId })
          .sort({ submittedAt: -1 })
          .lean();
        if (latestSubmission) {
          targetPhotoIds = latestSubmission.selectedPhotoIds.map((id) => String(id));
        }
      }
    }

    if (targetPhotoIds.length === 0) {
      throw new AppError('No favorite or selected photos found to export.', 404, 'NO_FAVORITES');
    }

    const photos = await Photo.find(
      buildGalleryPhotoFilter(gallery._id, {
        _id: { $in: targetPhotoIds },
        studioId,
        uploadStatus: 'completed',
      })
    );

    if (photos.length === 0) {
      throw new AppError('No matching original photos found in gallery.', 404, 'NO_PHOTOS');
    }

    const safeGalleryTitle = gallery.title
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/(^_|_$)/g, '')
      .slice(0, 48);
    await streamPhotosAsZip(res, photos, `${safeGalleryTitle || 'Gallery'}_Favorites.zip`);
  })
);

export default router;
