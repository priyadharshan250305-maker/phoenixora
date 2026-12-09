import { NextFunction, Router, Request, Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { z } from 'zod';
import { Comment, Favorite, Gallery, IGallery, IStudio, Photo, Studio, Submission } from '../models';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import {
  publicGallerySubmitLimiter,
  publicGalleryUnlockLimiter,
  publicGalleryWriteLimiter,
  publicLimiter,
} from '../middleware/rateLimiter';
import {
  getGalleryAccessCookieName,
  getGalleryCookieOptions,
  getGalleryGuestCookieName,
  signGalleryAccessToken,
  signGalleryGuestSessionToken,
  verifyGalleryAccessToken,
  verifyGalleryGuestSessionToken,
} from '../services/token';
import { getPresignedReadUrl } from '../services/storage';
import {
  buildGalleryPhotoFilter,
  nextSubmissionReference,
  streamPhotosAsZip,
} from '../services/gallerySync';
import { createNotification, recordActivity } from '../services/activity';
import { env } from '../config/env';
import {
  getMongoPhotosForSupabaseIds,
  getSharedSupabaseGallery,
  clearSupabaseFavoritesForVisitor,
  getSupabaseComments,
  getSupabaseFavoriteForVisitor,
  getSupabaseFavorites,
  getSupabaseGalleryPhotos,
  getSupabaseSubmissions,
  createSupabaseComment,
  submitSupabaseGallerySelection,
  toggleSupabaseGalleryFavorite,
} from '../services/supabaseGalleries';
import { SupabaseGalleryRow, SupabaseSharedGallery } from '../services/supabaseDatabase.types';
import { isSupabaseServerConfigured } from '../services/supabaseServer';

const router = Router();
router.use(publicLimiter);

interface SupabasePublicGalleryContext {
  row: SupabaseGalleryRow;
  shared: SupabaseSharedGallery;
  studio: IStudio;
  mongoStudioId: string;
}

async function resolveSupabasePublicGallery(shareToken: string): Promise<SupabasePublicGalleryContext | null> {
  if (!isSupabaseServerConfigured()) return null;
  const resolved = await getSharedSupabaseGallery(shareToken);
  if (!resolved) return null;
  const studio = await Studio.findOne({ supabaseStudioId: resolved.row.studio_id });
  if (!studio) {
    throw new AppError('The shared gallery has no verified storage mapping.', 503, 'SUPABASE_STUDIO_MAPPING_MISSING');
  }
  return {
    row: resolved.row,
    shared: resolved.shared,
    studio,
    mongoStudioId: String(studio._id),
  };
}

function getGalleryIdentity(gallery: IGallery | SupabaseGalleryRow): { id: string; shareToken: string } {
  if ('share_token' in gallery) return { id: gallery.id, shareToken: gallery.share_token };
  return { id: String(gallery._id), shareToken: gallery.shareToken };
}

async function resolvePublicGallery(shareToken: string): Promise<IGallery> {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(shareToken)) {
    throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
  }
  const gallery = await Gallery.findOne({ shareToken });
  if (!gallery || gallery.status !== 'published') {
    throw new AppError('Gallery not found.', 404, 'GALLERY_NOT_FOUND');
  }
  if (gallery.expiresAt && gallery.expiresAt <= new Date()) {
    throw new AppError('This gallery link has expired.', 410, 'GALLERY_EXPIRED');
  }
  return gallery;
}

function resolveGuestSessionId(req: Request, res: Response, gallery: IGallery | SupabaseGalleryRow): string {
  const identity = getGalleryIdentity(gallery);
  const cookieName = getGalleryGuestCookieName(identity.shareToken);
  const cookieToken = req.cookies?.[cookieName] as string | undefined;
  if (cookieToken) {
    try {
      const payload = verifyGalleryGuestSessionToken(cookieToken);
      if (payload.shareToken === identity.shareToken && payload.galleryId === identity.id) {
        return payload.sessionId;
      }
    } catch {
      // Replace invalid or expired guest cookies with a new server-issued session.
    }
  }

  const sessionId = crypto.randomUUID();
  const token = signGalleryGuestSessionToken({
    sessionId,
    shareToken: identity.shareToken,
    galleryId: identity.id,
  });
  res.cookie(cookieName, token, getGalleryCookieOptions(identity.shareToken, 7 * 24 * 60 * 60 * 1000));
  return sessionId;
}

function sessionFilter(galleryId: mongoose.Types.ObjectId, sessionId: string): Record<string, unknown> {
  return {
    galleryId,
    $or: [{ clientSessionId: sessionId }, { clientKey: sessionId }],
  };
}

function hasValidGalleryUnlock(req: Request, gallery: IGallery | SupabaseGalleryRow): boolean {
  const identity = getGalleryIdentity(gallery);
  const passwordProtected =
    'password_hash' in gallery ? Boolean(gallery.password_hash) : gallery.isPasswordProtected;
  if (!passwordProtected) return true;
  const token = req.cookies?.[getGalleryAccessCookieName(identity.shareToken)] as string | undefined;
  if (!token) return false;
  try {
    const payload = verifyGalleryAccessToken(token);
    return payload.shareToken === identity.shareToken && payload.galleryId === identity.id;
  } catch {
    return false;
  }
}

function assertGalleryUnlocked(req: Request, gallery: IGallery): void {
  if (!hasValidGalleryUnlock(req, gallery)) {
    throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
  }
}

function assertSelectionEditable(gallery: IGallery): void {
  if (gallery.selectionStatus === 'submitted') {
    throw new AppError(
      'Your selection has been submitted and locked. Ask the studio to reopen selection if changes are needed.',
      423,
      'SELECTION_LOCKED'
    );
  }
}

function requireAllowedGalleryOrigin(req: Request, _res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  if (!origin || !env.CORS_ORIGINS.includes(origin)) {
    next(new AppError('Gallery changes require an approved browser origin.', 403, 'INVALID_ORIGIN'));
    return;
  }
  next();
}

router.get(
  '/:shareToken',
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row, studio } = supabaseContext;
      const unlocked = hasValidGalleryUnlock(req, row);
      if (!unlocked) {
        res.json({
          success: true,
          locked: true,
          gallery: {
            id: row.id,
            title: row.title,
            description: row.description,
            shareToken: row.share_token,
            isPasswordProtected: true,
            expiresAt: row.expires_at,
            eventType: row.event_type,
            eventDate: row.event_date,
            whiteLabel: row.white_label,
            studioName: studio.name || 'PHOENIXORA Studio',
            studioLogoUrl: studio.logoUrl || null,
            brandColor: studio.brandColor || '#F59E0B',
          },
          photos: [],
          favorites: [],
          comments: [],
          submission: null,
        });
        return;
      }

      const sessionId = resolveGuestSessionId(req, res, row);
      const [photoPairs, allFavorites, comments, submissions] = await Promise.all([
        getSupabaseGalleryPhotos(row.studio_id, row.id),
        getSupabaseFavorites(row.studio_id, row.id),
        row.allow_comments ? getSupabaseComments(row.studio_id, row.id) : Promise.resolve([]),
        getSupabaseSubmissions(row.studio_id, row.id),
      ]);
      const completePairs = photoPairs.filter((entry) => entry.photo.upload_status === 'completed');
      const mongoPhotos = await getMongoPhotosForSupabaseIds(
        supabaseContext.mongoStudioId,
        completePairs.map((entry) => entry.photo.id)
      );
      const visiblePairs = completePairs.filter((entry) => mongoPhotos.has(entry.photo.id));
      const mongoIdBySupabaseId = new Map(
        Array.from(mongoPhotos.entries()).map(([supabaseId, photo]) => [supabaseId, String(photo._id)])
      );
      const sessionFavorites = allFavorites.filter((favorite) => favorite.visitor_id === sessionId);
      const sessionFavoriteIds = new Set(
        sessionFavorites
          .map((favorite) => mongoIdBySupabaseId.get(favorite.photo_id))
          .filter((id): id is string => Boolean(id))
      );
      const publicComments = comments.flatMap((comment) => {
        const photoId = comment.photo_id ? mongoIdBySupabaseId.get(comment.photo_id) : null;
        if (comment.photo_id && !photoId) return [];
        return [{
          id: comment.id,
          photoId,
          authorName: comment.author_name,
          text: comment.body,
          createdAt: comment.created_at,
        }];
      });
      const enrichedPhotos = await Promise.all(
        visiblePairs.map(async ({ photo }, index) => {
          const mongoPhoto = mongoPhotos.get(photo.id);
          if (!mongoPhoto) return null;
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
            id: String(mongoPhoto._id),
            photoNumber: index + 1,
            filename: photo.original_filename,
            mimeType: photo.mime_type,
            fileType: photo.file_type,
            sizeBytes: Number(photo.size_bytes),
            width: photo.width,
            height: photo.height,
            url,
            thumbnailUrl,
            isFavorited: sessionFavoriteIds.has(String(mongoPhoto._id)),
            favoritesCount: allFavorites.filter((favorite) => favorite.photo_id === photo.id).length,
            comments: publicComments.filter((comment) => comment.photoId === String(mongoPhoto._id)),
          };
        })
      );
      const photos = enrichedPhotos.filter((photo): photo is NonNullable<typeof photo> => Boolean(photo));
      const coverEntry =
        photos.find((photo) => {
          const pair = visiblePairs.find((entry) => mongoIdBySupabaseId.get(entry.photo.id) === photo.id);
          return pair?.photo.id === row.cover_photo_id;
        }) ||
        photos[0] ||
        null;
      const latestSubmission = submissions.find((submission) => submission.client_session_id === sessionId);

      res.json({
        success: true,
        locked: false,
        gallery: {
          id: row.id,
          title: row.title,
          description: row.description,
          shareToken: row.share_token,
          isPasswordProtected: Boolean(row.password_hash),
          expiresAt: row.expires_at,
          eventType: row.event_type,
          eventDate: row.event_date,
          clientName: row.client_name,
          coverUrl: coverEntry?.thumbnailUrl || coverEntry?.url || null,
          allowDownloads: row.allow_downloads,
          allowFavorites: row.allow_favorites,
          allowComments: row.allow_comments,
          allowSelection: row.allow_selection,
          selectionLimit: row.selection_limit,
          selectionStatus: row.selection_status,
          submissionReference: latestSubmission?.submission_reference || null,
          watermarkEnabled: row.watermark_enabled,
          watermarkText: studio.watermarkText || studio.name || 'PHOENIXORA',
          whiteLabel: row.white_label,
          studioName: studio.name || 'PHOENIXORA Studio',
          studioLogoUrl: studio.logoUrl || null,
          brandColor: studio.brandColor || '#F59E0B',
          selectionSubmittedAt: row.selection_submitted_at,
          lastAccessedAt: row.last_accessed_at,
          viewCount: Number(row.view_count),
        },
        photos,
        favorites: Array.from(sessionFavoriteIds),
        submission: latestSubmission
          ? {
              id: latestSubmission.id,
              clientName: latestSubmission.client_name,
              clientEmail: latestSubmission.client_email,
              message: latestSubmission.message,
              submissionReference: latestSubmission.submission_reference,
              submissionStatus: latestSubmission.submission_status,
              submittedAt: latestSubmission.submitted_at,
            }
          : null,
        comments: publicComments,
      });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    const studio = await Studio.findById(gallery.studioId).lean();
    const unlocked = hasValidGalleryUnlock(req, gallery);

    if (!unlocked) {
      res.json({
        success: true,
        locked: true,
        gallery: {
          id: String(gallery._id),
          title: gallery.title,
          description: gallery.description,
          shareToken: gallery.shareToken,
          isPasswordProtected: true,
          expiresAt: gallery.expiresAt || null,
          eventType: gallery.eventType || null,
          eventDate: gallery.eventDate || null,
          whiteLabel: gallery.whiteLabel,
          studioName: studio?.name || 'PHOENIXORA Studio',
          studioLogoUrl: studio?.logoUrl || null,
          brandColor: studio?.brandColor || '#F59E0B',
        },
        photos: [],
        favorites: [],
        comments: [],
        submission: null,
      });
      return;
    }

    const sessionId = resolveGuestSessionId(req, res, gallery);
    const now = new Date();

    // Deduplicated view count per client session
    const viewBump = await Gallery.updateOne(
      { _id: gallery._id, viewedSessionIds: { $ne: sessionId } },
      {
        $inc: { viewCount: 1 },
        $push: { viewedSessionIds: { $each: [sessionId], $slice: -500 } },
        $set: { lastAccessedAt: now },
      }
    );

    if (viewBump.matchedCount === 0) {
      await Gallery.updateOne({ _id: gallery._id }, { $set: { lastAccessedAt: now } });
    }

    const [photos, allGalleryFavs, comments, latestSubmission] = await Promise.all([
      Photo.find(buildGalleryPhotoFilter(gallery._id, { uploadStatus: 'completed' }))
        .sort({ sortOrder: 1, createdAt: 1 })
        .lean(),
      Favorite.find({ galleryId: gallery._id }).lean(),
      gallery.allowComments
        ? Comment.find({ galleryId: gallery._id }).sort({ createdAt: 1 }).lean()
        : Promise.resolve([]),
      Submission.findOne({ galleryId: gallery._id, clientSessionId: sessionId })
        .sort({ submittedAt: -1 })
        .lean(),
    ]);
    const publicComments = comments.map((comment) => ({
      id: String(comment._id),
      photoId: String(comment.photoId),
      authorName: comment.authorName,
      text: comment.text,
      createdAt: comment.createdAt,
    }));

    const sessionFavPhotoIds = new Set(
      allGalleryFavs
        .filter((f) => f.clientSessionId === sessionId || f.clientKey === sessionId)
        .map((f) => String(f.photoId))
    );

    const enrichedPhotos = await Promise.all(
      photos.map(async (p, idx) => {
        const [url, thumbnailUrl] = await Promise.all([
          getPresignedReadUrl({
            photoId: String(p._id),
            provider: p.storageProvider,
            storageKey: p.storageKey,
          }),
          getPresignedReadUrl({
            photoId: String(p._id),
            provider: p.storageProvider,
            storageKey: p.thumbnailKey || p.storageKey,
            variant: p.thumbnailKey ? 'thumb' : 'original',
          }),
        ]);
        const photoFavs = allGalleryFavs.filter((f) => String(f.photoId) === String(p._id));
        const photoComments = publicComments.filter((c) => c.photoId === String(p._id));
        return {
          id: String(p._id),
          photoNumber: idx + 1,
          filename: p.filename,
          mimeType: p.mimeType,
          fileType: p.fileType,
          sizeBytes: p.sizeBytes,
          width: p.width,
          height: p.height,
          url,
          thumbnailUrl,
          isFavorited: sessionFavPhotoIds.has(String(p._id)),
          favoritesCount: photoFavs.length,
          comments: photoComments,
        };
      })
    );

    const coverEntry =
      (gallery.coverPhotoId && enrichedPhotos.find((p) => p.id === String(gallery.coverPhotoId))) ||
      enrichedPhotos[0] ||
      null;

    res.json({
      success: true,
      locked: false,
      gallery: {
        id: String(gallery._id),
        title: gallery.title,
        description: gallery.description,
        shareToken: gallery.shareToken,
        isPasswordProtected: gallery.isPasswordProtected,
        expiresAt: gallery.expiresAt || null,
        eventType: gallery.eventType || null,
        eventDate: gallery.eventDate || null,
        clientName: gallery.clientName || null,
        coverUrl: coverEntry?.thumbnailUrl || coverEntry?.url || null,
        allowDownloads: gallery.allowDownloads,
        allowFavorites: gallery.allowFavorites,
        allowComments: gallery.allowComments,
        allowSelection: gallery.allowSelection,
        selectionLimit: gallery.selectionLimit ?? null,
        selectionStatus: gallery.selectionStatus || 'open',
        submissionReference: latestSubmission?.submissionReference || null,
        watermarkEnabled: gallery.watermarkEnabled,
        watermarkText: studio?.watermarkText || studio?.name || 'PHOENIXORA',
        whiteLabel: gallery.whiteLabel,
        studioName: studio?.name || 'PHOENIXORA Studio',
        studioLogoUrl: studio?.logoUrl || null,
        brandColor: studio?.brandColor || '#F59E0B',
        selectionSubmittedAt: gallery.selectionSubmittedAt || null,
        lastAccessedAt: now,
        viewCount: gallery.viewCount + (viewBump.modifiedCount > 0 ? 1 : 0),
      },
      photos: enrichedPhotos,
      favorites: Array.from(sessionFavPhotoIds),
      submission: latestSubmission
        ? {
            id: String(latestSubmission._id),
            clientName: latestSubmission.clientName,
            clientEmail: latestSubmission.clientEmail,
            message: latestSubmission.message,
            submissionReference: latestSubmission.submissionReference,
            submissionStatus: latestSubmission.submissionStatus,
            submittedAt: latestSubmission.submittedAt,
          }
        : null,
      comments: publicComments,
    });
  })
);

router.post(
  '/:shareToken/unlock',
  publicGalleryUnlockLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
      if (!supabaseContext.row.password_hash) {
        resolveGuestSessionId(req, res, supabaseContext.row);
        res.json({ success: true, unlocked: true });
        return;
      }

      const ok = await bcrypt.compare(password, supabaseContext.row.password_hash);
      if (!ok) {
        throw new AppError('Incorrect gallery password.', 401, 'INVALID_GALLERY_PASSWORD');
      }

      const token = signGalleryAccessToken({
        shareToken: supabaseContext.row.share_token,
        galleryId: supabaseContext.row.id,
      });
      res.cookie(
        getGalleryAccessCookieName(supabaseContext.row.share_token),
        token,
        getGalleryCookieOptions(supabaseContext.row.share_token, 24 * 60 * 60 * 1000)
      );
      resolveGuestSessionId(req, res, supabaseContext.row);
      res.json({ success: true, unlocked: true });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    const { password } = z.object({ password: z.string().min(1) }).parse(req.body);

    if (!gallery.isPasswordProtected || !gallery.passwordHash) {
      resolveGuestSessionId(req, res, gallery);
      res.json({ success: true, unlocked: true });
      return;
    }

    const ok = await bcrypt.compare(password, gallery.passwordHash);
    if (!ok) {
      throw new AppError('Incorrect gallery password.', 401, 'INVALID_GALLERY_PASSWORD');
    }

    const token = signGalleryAccessToken({ shareToken: gallery.shareToken, galleryId: String(gallery._id) });
    res.cookie(
      getGalleryAccessCookieName(gallery.shareToken),
      token,
      getGalleryCookieOptions(gallery.shareToken, 24 * 60 * 60 * 1000)
    );
    resolveGuestSessionId(req, res, gallery);

    res.json({ success: true, unlocked: true });
  })
);

router.post(
  '/:shareToken/favorite',
  publicGalleryWriteLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row, mongoStudioId } = supabaseContext;
      if (!hasValidGalleryUnlock(req, row)) {
        throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
      }
      if (!row.allow_favorites) {
        throw new AppError('Favorites are disabled on this gallery.', 403, 'FAVORITES_DISABLED');
      }
      if (row.selection_status === 'submitted') {
        throw new AppError('Your selection has been submitted and locked.', 423, 'SELECTION_LOCKED');
      }

      const body = z
        .object({
          photoId: z.string().min(1),
          clientName: z.string().max(100).optional(),
          clientEmail: z.string().email().optional(),
          note: z.string().max(500).optional(),
        })
        .parse(req.body);
      if (!mongoose.isValidObjectId(body.photoId)) {
        throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
      }

      const [photo, galleryPhotos] = await Promise.all([
        Photo.findOne({
          _id: body.photoId,
          studioId: mongoStudioId,
          uploadStatus: 'completed',
          supabasePhotoId: { $exists: true },
        }),
        getSupabaseGalleryPhotos(row.studio_id, row.id),
      ]);
      if (!photo?.supabasePhotoId || !galleryPhotos.some((entry) => entry.photo.id === photo.supabasePhotoId)) {
        throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
      }

      const sessionId = resolveGuestSessionId(req, res, row);
      const existing = await getSupabaseFavoriteForVisitor(
        row.studio_id,
        row.id,
        photo.supabasePhotoId,
        sessionId
      );
      const result = await toggleSupabaseGalleryFavorite({
        shareToken: row.share_token,
        photoId: photo.supabasePhotoId,
        guestSessionId: sessionId,
        favorited: !existing,
        gatewayUnlocked: hasValidGalleryUnlock(req, row),
        clientName: body.clientName,
        clientEmail: body.clientEmail,
        note: body.note,
      });
      res.json({
        success: true,
        favorited: result.favorited,
        favoritesCount: result.favoritesCount,
        selectedCount: result.selectedCount,
        selectionLimit: result.selectionLimit,
      });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    assertGalleryUnlocked(req, gallery);
    if (!gallery.allowFavorites) {
      throw new AppError('Favorites are disabled on this gallery.', 403, 'FAVORITES_DISABLED');
    }
    assertSelectionEditable(gallery);

    const body = z
      .object({
        photoId: z.string().min(1),
        clientName: z.string().max(100).optional(),
        clientEmail: z.string().email().optional(),
        note: z.string().max(500).optional(),
      })
      .parse(req.body);

    if (!mongoose.isValidObjectId(body.photoId)) {
      throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
    }

    const photo = await Photo.findOne(
      buildGalleryPhotoFilter(gallery._id, { _id: body.photoId, uploadStatus: 'completed' })
    );
    if (!photo) throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');

    const sessionId = resolveGuestSessionId(req, res, gallery);
    const existing = await Favorite.findOne({
      galleryId: gallery._id,
      photoId: photo._id,
      $or: [{ clientSessionId: sessionId }, { clientKey: sessionId }],
    });

    if (existing) {
      await existing.deleteOne();
      const [photoCount, sessionTotal] = await Promise.all([
        Favorite.countDocuments({ galleryId: gallery._id, photoId: photo._id }),
        Favorite.countDocuments(sessionFilter(gallery._id, sessionId)),
      ]);
      res.json({
        success: true,
        favorited: false,
        favoritesCount: photoCount,
        selectedCount: sessionTotal,
        selectionLimit: gallery.selectionLimit ?? null,
      });
      return;
    }

    // Enforce selectionLimit on the server
    if (gallery.selectionLimit !== null && gallery.selectionLimit !== undefined) {
      const currentSessionCount = await Favorite.countDocuments(sessionFilter(gallery._id, sessionId));
      if (currentSessionCount >= gallery.selectionLimit) {
        throw new AppError(
          `Selection limit reached (${currentSessionCount}/${gallery.selectionLimit}). Remove a favorite to select another photo.`,
          400,
          'SELECTION_LIMIT_REACHED'
        );
      }
    }

    await Favorite.create({
      studioId: gallery.studioId,
      galleryId: gallery._id,
      photoId: photo._id,
      clientKey: sessionId,
      clientSessionId: sessionId,
      clientName: body.clientName,
      clientEmail: body.clientEmail,
      note: body.note,
    });

    const [photoCount, sessionTotal] = await Promise.all([
      Favorite.countDocuments({ galleryId: gallery._id, photoId: photo._id }),
      Favorite.countDocuments(sessionFilter(gallery._id, sessionId)),
    ]);

    res.json({
      success: true,
      favorited: true,
      favoritesCount: photoCount,
      selectedCount: sessionTotal,
      selectionLimit: gallery.selectionLimit ?? null,
    });
  })
);

router.post(
  '/:shareToken/clear-favorites',
  publicGalleryWriteLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row } = supabaseContext;
      if (!hasValidGalleryUnlock(req, row)) {
        throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
      }
      if (!row.allow_favorites) {
        throw new AppError('Favorites are disabled on this gallery.', 403, 'FAVORITES_DISABLED');
      }
      if (row.selection_status === 'submitted') {
        throw new AppError('Your selection has been submitted and locked.', 423, 'SELECTION_LOCKED');
      }
      const sessionId = resolveGuestSessionId(req, res, row);
      const clearedCount = await clearSupabaseFavoritesForVisitor(
        row.share_token,
        sessionId,
        hasValidGalleryUnlock(req, row)
      );
      res.json({ success: true, clearedCount, selectedCount: 0 });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    assertGalleryUnlocked(req, gallery);
    if (!gallery.allowFavorites) {
      throw new AppError('Favorites are disabled on this gallery.', 403, 'FAVORITES_DISABLED');
    }
    assertSelectionEditable(gallery);

    const sessionId = resolveGuestSessionId(req, res, gallery);
    const result = await Favorite.deleteMany(sessionFilter(gallery._id, sessionId));

    res.json({
      success: true,
      clearedCount: result.deletedCount || 0,
      selectedCount: 0,
    });
  })
);

router.post(
  '/:shareToken/comment',
  publicGalleryWriteLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row, mongoStudioId, studio } = supabaseContext;
      if (!hasValidGalleryUnlock(req, row)) {
        throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
      }
      if (!row.allow_comments) {
        throw new AppError('Comments are disabled on this gallery.', 403, 'COMMENTS_DISABLED');
      }

      const body = z
        .object({
          photoId: z.string().min(1),
          authorName: z.string().min(1).max(100),
          authorEmail: z.string().email().optional(),
          text: z.string().min(1).max(1500),
        })
        .parse(req.body);
      if (!mongoose.isValidObjectId(body.photoId)) {
        throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
      }
      const [photo, galleryPhotos] = await Promise.all([
        Photo.findOne({
          _id: body.photoId,
          studioId: mongoStudioId,
          uploadStatus: 'completed',
          supabasePhotoId: { $exists: true },
        }),
        getSupabaseGalleryPhotos(row.studio_id, row.id),
      ]);
      if (!photo?.supabasePhotoId || !galleryPhotos.some((entry) => entry.photo.id === photo.supabasePhotoId)) {
        throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
      }

      const sessionId = resolveGuestSessionId(req, res, row);
      const comment = await createSupabaseComment({
        studioId: row.studio_id,
        galleryId: row.id,
        photoId: photo.supabasePhotoId,
        visitorId: sessionId,
        authorName: body.authorName.trim(),
        authorEmail: body.authorEmail,
        body: body.text.trim(),
      });
      await createNotification({
        studioId: mongoStudioId,
        type: 'comment_added',
        title: `New comment on ${row.title}`,
        message: `${body.authorName.trim()} commented on ${photo.filename}: "${body.text.trim().slice(0, 80)}"`,
        link: `/studio/galleries/${row.id}`,
        metadata: { galleryId: row.id, photoId: String(photo._id) },
      });
      res.status(201).json({
        success: true,
        comment: {
          id: comment.id,
          photoId: String(photo._id),
          authorName: comment.author_name,
          text: comment.body,
          createdAt: comment.created_at,
          studioName: studio.name,
        },
      });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    assertGalleryUnlocked(req, gallery);
    if (!gallery.allowComments) {
      throw new AppError('Comments are disabled on this gallery.', 403, 'COMMENTS_DISABLED');
    }

    const body = z
      .object({
        photoId: z.string().min(1),
        authorName: z.string().min(1).max(100),
        authorEmail: z.string().email().optional(),
        text: z.string().min(1).max(1500),
      })
      .parse(req.body);

    if (!mongoose.isValidObjectId(body.photoId)) {
      throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');
    }

    const photo = await Photo.findOne(
      buildGalleryPhotoFilter(gallery._id, { _id: body.photoId, uploadStatus: 'completed' })
    );
    if (!photo) throw new AppError('Photo not found in this gallery.', 404, 'PHOTO_NOT_FOUND');

    const comment = await Comment.create({
      studioId: gallery.studioId,
      galleryId: gallery._id,
      photoId: photo._id,
      authorName: body.authorName.trim(),
      authorEmail: body.authorEmail,
      authorRole: 'client',
      text: body.text.trim(),
    });

    await createNotification({
      studioId: gallery.studioId,
      type: 'comment_added',
      title: `New comment on ${gallery.title}`,
      message: `${body.authorName.trim()} commented on ${photo.filename}: "${body.text.trim().slice(0, 80)}"`,
      link: `/studio/galleries/${gallery._id}`,
      metadata: { galleryId: String(gallery._id), photoId: String(photo._id) },
    });

    res.status(201).json({ success: true, comment });
  })
);

router.post(
  '/:shareToken/submit-selection',
  publicGallerySubmitLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row, mongoStudioId } = supabaseContext;
      if (!hasValidGalleryUnlock(req, row)) {
        throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
      }
      if (!row.allow_selection || !row.allow_favorites) {
        throw new AppError('Selection submission is disabled on this gallery.', 403, 'SELECTION_DISABLED');
      }
      if (row.selection_status === 'submitted') {
        throw new AppError('Selection has already been submitted and locked for this gallery.', 409, 'SELECTION_ALREADY_SUBMITTED');
      }

      const body = z
        .object({
          clientName: z.string().min(1).max(120),
          clientEmail: z.string().email(),
          message: z.string().max(1500).optional(),
          photoIds: z.array(z.string()).optional(),
        })
        .parse(req.body);
      if (row.client_email && body.clientEmail.toLowerCase() !== row.client_email.toLowerCase()) {
        throw new AppError('The supplied email does not match this gallery recipient.', 403, 'GALLERY_RECIPIENT_MISMATCH');
      }

      const sessionId = resolveGuestSessionId(req, res, row);
      const currentFavorites = await getSupabaseFavorites(row.studio_id, row.id);
      let selectedSupabasePhotoIds = Array.from(
        new Set(
          currentFavorites
            .filter((favorite) => favorite.visitor_id === sessionId)
            .map((favorite) => favorite.photo_id)
        )
      );

      if (!selectedSupabasePhotoIds.length && body.photoIds?.length) {
        const uniqueMongoPhotoIds = Array.from(new Set(body.photoIds));
        if (uniqueMongoPhotoIds.some((id) => !mongoose.isValidObjectId(id))) {
          throw new AppError('Selection contains invalid photo identifiers.', 400, 'INVALID_PHOTO_SELECTION');
        }
        const [photos, galleryPhotos] = await Promise.all([
          Photo.find({
            _id: { $in: uniqueMongoPhotoIds },
            studioId: mongoStudioId,
            uploadStatus: 'completed',
            supabasePhotoId: { $exists: true },
          })
            .select('_id supabasePhotoId')
            .lean(),
          getSupabaseGalleryPhotos(row.studio_id, row.id),
        ]);
        if (photos.length !== uniqueMongoPhotoIds.length) {
          throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
        }
        const availablePhotoIds = new Set(galleryPhotos.map((entry) => entry.photo.id));
        selectedSupabasePhotoIds = photos
          .map((photo) => photo.supabasePhotoId)
          .filter((id): id is string => Boolean(id && availablePhotoIds.has(id)));
        if (selectedSupabasePhotoIds.length !== uniqueMongoPhotoIds.length) {
          throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
        }
      }

      if (!selectedSupabasePhotoIds.length) {
        throw new AppError('Please select at least one favorite photo before submitting.', 400, 'NO_PHOTOS_SELECTED');
      }

      const submissionResult = await submitSupabaseGallerySelection({
        shareToken: row.share_token,
        photoIds: selectedSupabasePhotoIds,
        guestSessionId: sessionId,
        clientName: body.clientName.trim(),
        clientEmail: body.clientEmail.toLowerCase(),
        message: body.message || '',
        gatewayUnlocked: hasValidGalleryUnlock(req, row),
      });
      const submittedAt = new Date();
      const submissionReference = submissionResult.submissionReference;
      await createNotification({
        studioId: mongoStudioId,
        type: 'selection_submitted',
        title: `Selection Submitted (${submissionReference}): ${row.title}`,
        message: `${body.clientName} (${body.clientEmail}) submitted ${selectedSupabasePhotoIds.length} favorite photos.`,
        link: `/studio/galleries/${row.id}`,
        metadata: {
          galleryId: row.id,
          submissionReference,
          selectedCount: selectedSupabasePhotoIds.length,
          clientEmail: body.clientEmail,
        },
      });
      await recordActivity({
        studioId: mongoStudioId,
        actorEmail: body.clientEmail,
        actorRole: 'client',
        action: 'gallery.selection_submitted',
        resourceType: 'Gallery',
        resourceId: row.id,
        details: { submissionReference, selectedCount: selectedSupabasePhotoIds.length, clientName: body.clientName },
      });
      const mongoPhotos = await getMongoPhotosForSupabaseIds(mongoStudioId, selectedSupabasePhotoIds);
      res.json({
        success: true,
        message: 'Your photo selection has been submitted and locked.',
        selectedCount: selectedSupabasePhotoIds.length,
        submittedAt,
        submissionReference,
        submission: {
          id: submissionReference,
          clientName: body.clientName.trim(),
          clientEmail: body.clientEmail.toLowerCase(),
          message: body.message || '',
          selectedPhotoIds: submissionResult.selectedPhotoIds
            .map((id) => mongoPhotos.get(id)?._id)
            .filter((id): id is NonNullable<typeof id> => Boolean(id))
            .map(String),
          submissionReference,
          submissionStatus: 'submitted',
          submittedAt,
        },
      });
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    assertGalleryUnlocked(req, gallery);
    if (!gallery.allowSelection || !gallery.allowFavorites) {
      throw new AppError('Selection submission is disabled on this gallery.', 403, 'SELECTION_DISABLED');
    }
    if (gallery.selectionStatus === 'submitted') {
      throw new AppError(
        'Selection has already been submitted and locked for this gallery.',
        409,
        'SELECTION_ALREADY_SUBMITTED'
      );
    }

    const body = z
      .object({
        clientName: z.string().min(1).max(120),
        clientEmail: z.string().email(),
        message: z.string().max(1500).optional(),
        photoIds: z.array(z.string()).optional(),
      })
      .parse(req.body);

    if (gallery.clientEmail && body.clientEmail.toLowerCase() !== gallery.clientEmail.toLowerCase()) {
      throw new AppError('The supplied email does not match this gallery recipient.', 403, 'GALLERY_RECIPIENT_MISMATCH');
    }

    const sessionId = resolveGuestSessionId(req, res, gallery);
    let sessionFavorites = await Favorite.find(sessionFilter(gallery._id, sessionId)).lean();

    if (sessionFavorites.length === 0 && body.photoIds && body.photoIds.length > 0) {
      const uniquePhotoIds = Array.from(new Set(body.photoIds));
      if (uniquePhotoIds.some((id) => !mongoose.isValidObjectId(id))) {
        throw new AppError('Selection contains invalid photo identifiers.', 400, 'INVALID_PHOTO_SELECTION');
      }
      if (gallery.selectionLimit && uniquePhotoIds.length > gallery.selectionLimit) {
        throw new AppError(
          `Selection exceeds limit (${uniquePhotoIds.length}/${gallery.selectionLimit}).`,
          400,
          'SELECTION_LIMIT_REACHED'
        );
      }
      const validPhotos = await Photo.find(
        buildGalleryPhotoFilter(gallery._id, { _id: { $in: uniquePhotoIds }, uploadStatus: 'completed' })
      )
        .select('_id')
        .lean();

      if (validPhotos.length !== uniquePhotoIds.length) {
        throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
      }

      for (const vp of validPhotos) {
        await Favorite.updateOne(
          { galleryId: gallery._id, photoId: vp._id, clientKey: sessionId },
          {
            $setOnInsert: {
              studioId: gallery.studioId,
              galleryId: gallery._id,
              photoId: vp._id,
              clientKey: sessionId,
              clientSessionId: sessionId,
              clientName: body.clientName.trim(),
              clientEmail: body.clientEmail.toLowerCase(),
            },
          },
          { upsert: true }
        );
      }
      sessionFavorites = await Favorite.find(sessionFilter(gallery._id, sessionId)).lean();
    }

    const selectedPhotoIds = Array.from(new Set(sessionFavorites.map((f) => String(f.photoId))));
    if (selectedPhotoIds.length === 0) {
      throw new AppError('Please select at least one favorite photo before submitting.', 400, 'NO_PHOTOS_SELECTED');
    }

    if (gallery.selectionLimit && selectedPhotoIds.length > gallery.selectionLimit) {
      throw new AppError(
        `Selection exceeds limit (${selectedPhotoIds.length}/${gallery.selectionLimit}).`,
        400,
        'SELECTION_LIMIT_REACHED'
      );
    }

    const now = new Date();
    const submissionReference = await nextSubmissionReference();

    const submission = await Submission.create({
      studioId: gallery.studioId,
      galleryId: gallery._id,
      clientSessionId: sessionId,
      clientName: body.clientName.trim(),
      clientEmail: body.clientEmail.toLowerCase(),
      message: body.message || '',
      selectedPhotoIds,
      submissionStatus: 'submitted',
      submissionReference,
      submittedAt: now,
    });

    gallery.selectionStatus = 'submitted';
    gallery.submissionReference = submissionReference;
    gallery.selectionSubmittedAt = now;
    gallery.selectionSubmittedBy = body.clientName.trim();
    gallery.selectionSubmittedEmail = body.clientEmail.toLowerCase();
    gallery.selectionMessage = body.message || '';
    await gallery.save();

    await createNotification({
      studioId: gallery.studioId,
      type: 'selection_submitted',
      title: `Selection Submitted (${submissionReference}): ${gallery.title}`,
      message: `${body.clientName} (${body.clientEmail}) submitted ${selectedPhotoIds.length} favorite photos.${
        body.message ? ` Note: "${body.message}"` : ''
      }`,
      link: `/studio/galleries/${gallery._id}`,
      metadata: {
        galleryId: String(gallery._id),
        submissionId: String(submission._id),
        submissionReference,
        selectedCount: selectedPhotoIds.length,
        clientEmail: body.clientEmail,
      },
    });

    await recordActivity({
      studioId: gallery.studioId,
      actorEmail: body.clientEmail,
      actorRole: 'client',
      action: 'gallery.selection_submitted',
      resourceType: 'Submission',
      resourceId: String(submission._id),
      details: {
        galleryId: String(gallery._id),
        submissionReference,
        selectedCount: selectedPhotoIds.length,
        clientName: body.clientName,
      },
    });

    res.json({
      success: true,
      message: 'Your photo selection has been submitted and locked.',
      selectedCount: selectedPhotoIds.length,
      submittedAt: now,
      submissionReference,
      submission: {
        id: String(submission._id),
        clientName: submission.clientName,
        clientEmail: submission.clientEmail,
        message: submission.message,
        submissionReference: submission.submissionReference,
        submissionStatus: submission.submissionStatus,
        submittedAt: submission.submittedAt,
      },
    });
  })
);

router.post(
  '/:shareToken/zip',
  publicGalleryWriteLimiter,
  requireAllowedGalleryOrigin,
  asyncHandler(async (req, res) => {
    const supabaseContext = await resolveSupabasePublicGallery(req.params.shareToken);
    if (supabaseContext) {
      const { row, mongoStudioId } = supabaseContext;
      if (!hasValidGalleryUnlock(req, row)) {
        throw new AppError('This gallery is password protected. Unlock it first.', 401, 'GALLERY_LOCKED');
      }
      if (!row.allow_downloads) {
        throw new AppError('Downloads are disabled on this gallery.', 403, 'DOWNLOADS_DISABLED');
      }

      const { photoIds } = z
        .object({ photoIds: z.array(z.string()).optional() })
        .parse(req.body || {});
      const galleryPhotos = await getSupabaseGalleryPhotos(row.studio_id, row.id);
      const availablePhotoIds = new Set(
        galleryPhotos.filter((entry) => entry.photo.upload_status === 'completed').map((entry) => entry.photo.id)
      );
      let targetPhotoIds = Array.from(availablePhotoIds);
      if (photoIds?.length) {
        const uniqueMongoPhotoIds = Array.from(new Set(photoIds));
        if (uniqueMongoPhotoIds.some((id) => !mongoose.isValidObjectId(id))) {
          throw new AppError('Selection contains invalid photo identifiers.', 400, 'INVALID_PHOTO_SELECTION');
        }
        const mongoPhotos = await Photo.find({
          _id: { $in: uniqueMongoPhotoIds },
          studioId: mongoStudioId,
          uploadStatus: 'completed',
          supabasePhotoId: { $exists: true },
        })
          .select('_id supabasePhotoId')
          .lean();
        if (mongoPhotos.length !== uniqueMongoPhotoIds.length) {
          throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
        }
        targetPhotoIds = mongoPhotos
          .map((photo) => photo.supabasePhotoId)
          .filter((id): id is string => Boolean(id && availablePhotoIds.has(id)));
        if (targetPhotoIds.length !== uniqueMongoPhotoIds.length) {
          throw new AppError('Selection contains photos that are not in this gallery.', 400, 'INVALID_PHOTO_SELECTION');
        }
      }
      if (!targetPhotoIds.length) {
        throw new AppError('No photos available for download.', 404, 'NO_PHOTOS');
      }

      const photos = await Photo.find({
        studioId: mongoStudioId,
        supabasePhotoId: { $in: targetPhotoIds },
        uploadStatus: 'completed',
      });
      if (photos.length !== targetPhotoIds.length) {
        throw new AppError('One or more original photo files are unavailable.', 404, 'PHOTO_STORAGE_MISSING');
      }
      const safeSlug = row.slug.replace(/[^a-zA-Z0-9-_]/g, '');
      await streamPhotosAsZip(res, photos, `${safeSlug || 'gallery'}-selection.zip`);
      return;
    }

    const gallery = await resolvePublicGallery(req.params.shareToken);
    assertGalleryUnlocked(req, gallery);
    if (!gallery.allowDownloads) {
      throw new AppError('Downloads are disabled on this gallery.', 403, 'DOWNLOADS_DISABLED');
    }

    const { photoIds } = z
      .object({
        photoIds: z.array(z.string()).optional(),
      })
      .parse(req.body || {});

    const filter = buildGalleryPhotoFilter(gallery._id, {
      uploadStatus: 'completed',
      ...(photoIds && photoIds.length > 0 ? { _id: { $in: photoIds } } : {}),
    });

    const photos = await Photo.find(filter).limit(300);
    if (photos.length === 0) {
      throw new AppError('No photos available for download.', 404, 'NO_PHOTOS');
    }

    const safeSlug = gallery.slug.replace(/[^a-zA-Z0-9-_]/g, '');
    await streamPhotosAsZip(res, photos, `${safeSlug || 'gallery'}-selection.zip`);
  })
);

export default router;
