import crypto from 'crypto';
import { AppError } from '../middleware/errorHandler';
import { IPhoto, Photo, Studio } from '../models';
import {
  SupabaseFavoriteRow,
  SupabaseGalleryPhotoRow,
  SupabaseGalleryRow,
  SupabasePhotoRow,
  SupabaseSharedGallery,
  SupabaseCommentRow,
  SupabaseSubmissionRow,
} from './supabaseDatabase.types';
import { getSupabaseServerClient } from './supabaseServer';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function throwSupabaseError(error: { code?: string; message: string }, operation: string): never {
  console.error(`[Supabase] ${operation} failed`, error);
  throw new AppError(`Supabase ${operation} failed.`, 502, 'SUPABASE_OPERATION_FAILED', {
    databaseCode: error.code || null,
  });
}

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export async function getMappedSupabaseStudioId(mongoStudioId: string): Promise<string | null> {
  const studio = await Studio.findById(mongoStudioId).select('supabaseStudioId').lean();
  if (!studio?.supabaseStudioId) return null;
  if (!isUuid(studio.supabaseStudioId)) {
    throw new AppError('The studio Supabase mapping is invalid.', 500, 'SUPABASE_STUDIO_MAPPING_INVALID');
  }
  const duplicateMapping = await Studio.exists({
    _id: { $ne: mongoStudioId },
    supabaseStudioId: studio.supabaseStudioId,
  });
  if (duplicateMapping) {
    throw new AppError('The Supabase studio is mapped to multiple MongoDB studios.', 500, 'SUPABASE_STUDIO_MAPPING_CONFLICT');
  }
  return studio.supabaseStudioId;
}

export async function listSupabaseGalleries(
  studioId: string,
  status?: string
): Promise<SupabaseGalleryRow[]> {
  let query = getSupabaseServerClient().from('galleries').select('*').eq('studio_id', studioId);
  if (status) query = query.eq('status', status as SupabaseGalleryRow['status']);
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throwSupabaseError(error, 'gallery listing');
  return data || [];
}

export async function countSupabaseActiveGalleries(studioId: string): Promise<number> {
  const { count, error } = await getSupabaseServerClient()
    .from('galleries')
    .select('id', { count: 'exact', head: true })
    .eq('studio_id', studioId)
    .neq('status', 'archived');
  if (error) throwSupabaseError(error, 'gallery count');
  return count || 0;
}

export async function getSupabaseGallery(
  studioId: string,
  galleryId: string
): Promise<SupabaseGalleryRow | null> {
  const { data, error } = await getSupabaseServerClient()
    .from('galleries')
    .select('*')
    .eq('studio_id', studioId)
    .eq('id', galleryId)
    .maybeSingle();
  if (error) throwSupabaseError(error, 'gallery lookup');
  return data;
}

export async function createSupabaseGallery(
  studioId: string,
  values: Partial<SupabaseGalleryRow>
): Promise<SupabaseGalleryRow> {
  const { data, error } = await getSupabaseServerClient()
    .from('galleries')
    .insert({ ...values, studio_id: studioId })
    .select('*')
    .single();
  if (error) throwSupabaseError(error, 'gallery creation');
  return data;
}

export async function updateSupabaseGallery(
  studioId: string,
  galleryId: string,
  values: Partial<SupabaseGalleryRow>
): Promise<SupabaseGalleryRow | null> {
  const { data, error } = await getSupabaseServerClient()
    .from('galleries')
    .update(values)
    .eq('studio_id', studioId)
    .eq('id', galleryId)
    .select('*')
    .maybeSingle();
  if (error) throwSupabaseError(error, 'gallery update');
  return data;
}

export async function deleteSupabaseGallery(studioId: string, galleryId: string): Promise<boolean> {
  const { data, error } = await getSupabaseServerClient()
    .from('galleries')
    .delete()
    .eq('studio_id', studioId)
    .eq('id', galleryId)
    .select('id')
    .maybeSingle();
  if (error) throwSupabaseError(error, 'gallery deletion');
  return Boolean(data);
}

export async function getSupabaseGalleryPhotos(
  studioId: string,
  galleryId: string
): Promise<Array<{ link: SupabaseGalleryPhotoRow; photo: SupabasePhotoRow }>> {
  const client = getSupabaseServerClient();
  const { data: links, error: linkError } = await client
    .from('gallery_photos')
    .select('*')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .order('sort_order', { ascending: true });
  if (linkError) throwSupabaseError(linkError, 'gallery photo lookup');
  if (!links?.length) return [];

  const { data: photos, error: photoError } = await client
    .from('photos')
    .select('*')
    .eq('studio_id', studioId)
    .in('id', links.map((link) => link.photo_id));
  if (photoError) throwSupabaseError(photoError, 'photo metadata lookup');

  const photosById = new Map((photos || []).map((photo) => [photo.id, photo]));
  return links.flatMap((link) => {
    const photo = photosById.get(link.photo_id);
    return photo ? [{ link, photo }] : [];
  });
}

export async function syncMongoPhotosToSupabase(
  studioId: string,
  galleryId: string,
  photos: IPhoto[]
): Promise<void> {
  const client = getSupabaseServerClient();
  const metadataRows: Array<Partial<SupabasePhotoRow>> = [];
  const linkRows: Array<Partial<SupabaseGalleryPhotoRow>> = [];
  const supabaseStudioId = await getMappedSupabaseStudioId(studioId);
  if (!supabaseStudioId) {
    throw new AppError('This studio is not mapped to Supabase.', 409, 'SUPABASE_STUDIO_NOT_MAPPED');
  }

  for (const photo of photos) {
    if (String(photo.studioId) !== String(studioId)) {
      throw new AppError('Photo does not belong to the authorized studio.', 403, 'PHOTO_TENANT_MISMATCH');
    }

    if (!photo.supabasePhotoId) {
      photo.supabasePhotoId = crypto.randomUUID();
      await photo.save();
    }

    if (!isUuid(photo.supabasePhotoId)) {
      throw new AppError('The photo Supabase mapping is invalid.', 500, 'SUPABASE_PHOTO_MAPPING_INVALID');
    }

    const exif =
      photo.exif && typeof photo.exif === 'object' && !Array.isArray(photo.exif)
        ? (photo.exif as Record<string, unknown>)
        : {};
    metadataRows.push({
      id: photo.supabasePhotoId,
      studio_id: supabaseStudioId,
      filename: photo.filename,
      original_filename: photo.originalFilename,
      mime_type: photo.mimeType,
      file_type: photo.fileType,
      extension: photo.extension,
      size_bytes: photo.sizeBytes,
      width: photo.width || null,
      height: photo.height || null,
      storage_provider: photo.storageProvider,
      storage_key: photo.storageKey,
      thumbnail_key: photo.thumbnailKey || null,
      upload_status: photo.uploadStatus,
      exif,
      sort_order: photo.sortOrder,
    });
    linkRows.push({
      studio_id: supabaseStudioId,
      gallery_id: galleryId,
      photo_id: photo.supabasePhotoId,
      sort_order: photo.sortOrder,
    });
  }

  if (metadataRows.length) {
    const { error } = await client.from('photos').upsert(metadataRows, { onConflict: 'id' });
    if (error) throwSupabaseError(error, 'photo metadata sync');

    const { error: linkError } = await client
      .from('gallery_photos')
      .upsert(linkRows, { onConflict: 'gallery_id,photo_id' });
    if (linkError) throwSupabaseError(linkError, 'gallery photo linking');
  }

  const galleryPhotos = await getSupabaseGalleryPhotos(supabaseStudioId, galleryId);
  const { error: statsError } = await client
    .from('galleries')
    .update({
      photo_count: galleryPhotos.length,
      total_size_bytes: galleryPhotos.reduce((total, entry) => total + Number(entry.photo.size_bytes), 0),
    })
    .eq('studio_id', supabaseStudioId)
    .eq('id', galleryId);
  if (statsError) throwSupabaseError(statsError, 'gallery statistics update');
}

export async function unlinkSupabasePhoto(
  studioId: string,
  galleryId: string,
  photoId: string
): Promise<void> {
  const client = getSupabaseServerClient();
  const { error: favoriteError } = await client
    .from('favorites')
    .delete()
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('photo_id', photoId);
  if (favoriteError) throwSupabaseError(favoriteError, 'favorite cleanup');

  const { error } = await client
    .from('gallery_photos')
    .delete()
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('photo_id', photoId);
  if (error) throwSupabaseError(error, 'gallery photo unlinking');

  const { error: coverError } = await client
    .from('galleries')
    .update({ cover_photo_id: null })
    .eq('studio_id', studioId)
    .eq('id', galleryId)
    .eq('cover_photo_id', photoId);
  if (coverError) throwSupabaseError(coverError, 'gallery cover cleanup');

  const galleryPhotos = await getSupabaseGalleryPhotos(studioId, galleryId);
  const { error: statsError } = await client
    .from('galleries')
    .update({
      photo_count: galleryPhotos.length,
      total_size_bytes: galleryPhotos.reduce((total, entry) => total + Number(entry.photo.size_bytes), 0),
    })
    .eq('studio_id', studioId)
    .eq('id', galleryId);
  if (statsError) throwSupabaseError(statsError, 'gallery statistics update');
}

export async function deleteSupabaseFavorite(
  studioId: string,
  galleryId: string,
  favoriteId: string
): Promise<boolean> {
  const { data, error } = await getSupabaseServerClient()
    .from('favorites')
    .delete()
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('id', favoriteId)
    .select('id')
    .maybeSingle();
  if (error) throwSupabaseError(error, 'favorite deletion');
  return Boolean(data);
}

export async function reopenSupabaseGallerySelection(
  studioId: string,
  galleryId: string
): Promise<SupabaseGalleryRow | null> {
  const client = getSupabaseServerClient();
  const { data, error } = await client
    .from('galleries')
    .update({ selection_status: 'reopened' })
    .eq('studio_id', studioId)
    .eq('id', galleryId)
    .select('*')
    .maybeSingle();
  if (error) throwSupabaseError(error, 'selection reopening');
  if (!data) return null;

  const { data: latestSubmission, error: submissionLookupError } = await client
    .from('gallery_submissions')
    .select('id')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('submission_status', 'submitted')
    .order('submitted_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (submissionLookupError) throwSupabaseError(submissionLookupError, 'latest submission lookup');
  if (!latestSubmission) return data;

  const { error: submissionError } = await client
    .from('gallery_submissions')
    .update({ submission_status: 'reopened', reopened_at: new Date().toISOString() })
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('id', latestSubmission.id);
  if (submissionError) throwSupabaseError(submissionError, 'submission reopening');
  return data;
}

export async function getSharedSupabaseGallery(shareToken: string): Promise<{
  shared: SupabaseSharedGallery;
  row: SupabaseGalleryRow;
} | null> {
  if (!/^[0-9a-f]{32}$/.test(shareToken)) return null;

  const client = getSupabaseServerClient();
  const { data: shared, error: rpcError } = await client.rpc('get_shared_gallery', {
    p_share_token: shareToken,
  });
  if (rpcError) throwSupabaseError(rpcError, 'shared gallery validation');
  if (!shared) return null;
  if (!shared.gallery || !isUuid(shared.gallery.id)) {
    throw new AppError('Supabase returned an invalid shared gallery response.', 502, 'SUPABASE_RESPONSE_INVALID');
  }

  const { data: row, error: rowError } = await client
    .from('galleries')
    .select('*')
    .eq('id', shared.gallery.id)
    .eq('share_token', shareToken)
    .eq('status', 'published')
    .maybeSingle();
  if (rowError) throwSupabaseError(rowError, 'shared gallery lookup');
  if (!row) return null;
  return { shared, row };
}

export async function getSupabaseFavorites(
  studioId: string,
  galleryId: string
): Promise<SupabaseFavoriteRow[]> {
  const { data, error } = await getSupabaseServerClient()
    .from('favorites')
    .select('*')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .order('created_at', { ascending: true });
  if (error) throwSupabaseError(error, 'favorite lookup');
  return data || [];
}

export async function getSupabaseFavoriteForVisitor(
  studioId: string,
  galleryId: string,
  photoId: string,
  visitorId: string
): Promise<SupabaseFavoriteRow | null> {
  const { data, error } = await getSupabaseServerClient()
    .from('favorites')
    .select('*')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .eq('photo_id', photoId)
    .eq('visitor_id', visitorId)
    .maybeSingle();
  if (error) throwSupabaseError(error, 'visitor favorite lookup');
  return data;
}

export async function clearSupabaseFavoritesForVisitor(
  shareToken: string,
  visitorId: string,
  gatewayUnlocked: boolean
): Promise<number> {
  const { data, error } = await getSupabaseServerClient().rpc('clear_shared_gallery_favorites', {
    p_share_token: shareToken,
    p_guest_session_id: visitorId,
    p_gateway_unlocked: gatewayUnlocked,
  });
  if (error) throwSupabaseError(error, 'visitor favorite cleanup');
  return data;
}

export async function createSupabaseComment(values: {
  studioId: string;
  galleryId: string;
  photoId: string;
  visitorId: string;
  authorName: string;
  authorEmail?: string;
  body: string;
}): Promise<SupabaseCommentRow> {
  const { data, error } = await getSupabaseServerClient()
    .from('comments')
    .insert({
      studio_id: values.studioId,
      gallery_id: values.galleryId,
      photo_id: values.photoId,
      visitor_id: values.visitorId,
      author_name: values.authorName,
      author_email: values.authorEmail || null,
      author_role: 'client',
      body: values.body,
    })
    .select('*')
    .single();
  if (error) throwSupabaseError(error, 'comment creation');
  return data;
}

export async function getSupabaseComments(
  studioId: string,
  galleryId: string
): Promise<SupabaseCommentRow[]> {
  const { data, error } = await getSupabaseServerClient()
    .from('comments')
    .select('*')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .order('created_at', { ascending: true });
  if (error) throwSupabaseError(error, 'comment lookup');
  return data || [];
}

export async function getSupabaseSubmissions(
  studioId: string,
  galleryId: string
): Promise<SupabaseSubmissionRow[]> {
  const { data, error } = await getSupabaseServerClient()
    .from('gallery_submissions')
    .select('*')
    .eq('studio_id', studioId)
    .eq('gallery_id', galleryId)
    .order('submitted_at', { ascending: false });
  if (error) throwSupabaseError(error, 'selection submission lookup');
  return data || [];
}

export async function getSupabaseFavoriteCounts(
  studioId: string,
  galleryIds: string[]
): Promise<Map<string, number>> {
  if (!galleryIds.length) return new Map();
  const { data, error } = await getSupabaseServerClient()
    .from('favorites')
    .select('gallery_id')
    .eq('studio_id', studioId)
    .in('gallery_id', galleryIds);
  if (error) throwSupabaseError(error, 'favorite counts');

  const counts = new Map<string, number>();
  for (const row of data || []) {
    counts.set(row.gallery_id, (counts.get(row.gallery_id) || 0) + 1);
  }
  return counts;
}

export async function submitSupabaseGallerySelection(params: {
  shareToken: string;
  photoIds: string[];
  guestSessionId: string;
  clientName: string;
  clientEmail: string;
  message: string;
  gatewayUnlocked: boolean;
}): Promise<{ submissionReference: string; selectedPhotoIds: string[] }> {
  if (!isUuid(params.guestSessionId) || params.photoIds.some((id) => !isUuid(id))) {
    throw new AppError('Invalid server-verified gallery selection.', 400, 'INVALID_PHOTO_SELECTION');
  }
  const { data, error } = await getSupabaseServerClient().rpc('submit_shared_gallery_favorites_v2', {
    p_share_token: params.shareToken,
    p_photo_ids: params.photoIds,
    p_guest_session_id: params.guestSessionId,
    p_client_name: params.clientName,
    p_client_email: params.clientEmail,
    p_message: params.message,
    p_gateway_unlocked: params.gatewayUnlocked,
  });
  if (error) throwSupabaseError(error, 'gallery selection submission');
  return data;
}

export async function toggleSupabaseGalleryFavorite(params: {
  shareToken: string;
  photoId: string;
  guestSessionId: string;
  favorited: boolean;
  gatewayUnlocked: boolean;
  clientName?: string;
  clientEmail?: string;
  note?: string;
}): Promise<{
  favorited: boolean;
  favoritesCount: number;
  selectedCount: number;
  selectionLimit: number | null;
}> {
  if (!isUuid(params.photoId) || !isUuid(params.guestSessionId)) {
    throw new AppError('Invalid photo or server-verified guest session.', 400, 'INVALID_PHOTO_SELECTION');
  }
  const { data, error } = await getSupabaseServerClient().rpc('toggle_shared_gallery_favorite', {
    p_share_token: params.shareToken,
    p_photo_id: params.photoId,
    p_guest_session_id: params.guestSessionId,
    p_favorited: params.favorited,
    p_gateway_unlocked: params.gatewayUnlocked,
    p_client_name: params.clientName || null,
    p_client_email: params.clientEmail || null,
    p_note: params.note || null,
  });
  if (error) throwSupabaseError(error, 'gallery favorite update');
  return data;
}

export async function getMongoPhotosForSupabaseIds(
  studioId: string,
  supabasePhotoIds: string[]
): Promise<
  Map<
    string,
    Pick<
      IPhoto,
      | '_id'
      | 'supabasePhotoId'
      | 'filename'
      | 'originalFilename'
      | 'mimeType'
      | 'fileType'
      | 'sizeBytes'
      | 'width'
      | 'height'
      | 'storageProvider'
      | 'storageKey'
      | 'thumbnailKey'
      | 'sortOrder'
      | 'createdAt'
    >
  >
> {
  if (!supabasePhotoIds.length) return new Map();
  const photos = await Photo.find({
    studioId,
    supabasePhotoId: { $in: supabasePhotoIds },
    uploadStatus: 'completed',
  }).lean();
  return new Map(
    photos.flatMap((photo) =>
      photo.supabasePhotoId ? [[photo.supabasePhotoId, photo] as const] : []
    )
  );
}
