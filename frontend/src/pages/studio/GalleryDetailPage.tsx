import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FolderHeart,
  Heart,
  Image as ImageIcon,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Star,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, uploadWithProgress } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { cn, formatBytes, formatDate, isRawFilename } from '@/lib/constants';
import { GallerySelectionSummary, PhotoItem } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';

type DetailTab = 'photos' | 'favorites' | 'activity';

interface GalleryUploadTask {
  localId: string;
  file: File;
  filename: string;
  sizeBytes: number;
  progress: number;
  status: 'queued' | 'uploading' | 'completed' | 'cancelled' | 'error';
  error?: string;
  controller?: AbortController;
}

const MULTIPART_THRESHOLD_BYTES = 10 * 1024 * 1024;
const DEFAULT_PART_SIZE = 5 * 1024 * 1024;

export const GalleryDetailPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [detail, setDetail] = useState<GallerySelectionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<DetailTab>('photos');

  // Upload state
  const [dragOver, setDragOver] = useState(false);
  const [uploads, setUploads] = useState<GalleryUploadTask[]>([]);

  // Favorites ZIP Download & Reopen
  const [zipDownloading, setZipDownloading] = useState(false);
  const [zipProgress, setZipProgress] = useState<number | null>(null);
  const [reopenModalOpen, setReopenModalOpen] = useState(false);
  const [reopening, setReopening] = useState(false);

  // Lightbox
  const [lightboxList, setLightboxList] = useState<PhotoItem[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const loadDetail = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.galleries.getDetail(id);
      setDetail(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load gallery workspace');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const photos = detail?.photos || [];
  const favorites = detail?.favorites || [];
  const submissions = detail?.submissions || [];
  const comments = detail?.comments || [];
  const gallery = detail?.gallery;

  const photoIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    photos.forEach((p, idx) => map.set(p.id || p._id || '', idx + 1));
    return map;
  }, [photos]);

  const favoritedPhotoIds = useMemo(() => {
    return new Set(favorites.map((f) => f.photoId));
  }, [favorites]);

  const favoriteItemsWithPhotos = useMemo(() => {
    const photoById = new Map<string, PhotoItem>();
    photos.forEach((p) => photoById.set(p.id || p._id || '', p));
    return favorites.map((fav) => ({
      fav,
      photo: fav.photo || photoById.get(fav.photoId),
      number: photoIndexMap.get(fav.photoId) || 0,
    }));
  }, [favorites, photos, photoIndexMap]);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight')
        setLightboxIdx((i) => (i === null ? null : Math.min(lightboxList.length - 1, i + 1)));
      if (e.key === 'ArrowLeft') setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, lightboxList.length]);

  const updateTask = (localId: string, patch: Partial<GalleryUploadTask>) => {
    setUploads((prev) => prev.map((t) => (t.localId === localId ? { ...t, ...patch } : t)));
  };

  const uploadSingleFile = async (task: GalleryUploadTask) => {
    const controller = new AbortController();
    const file = task.file;
    const useMultipart = file.size >= MULTIPART_THRESHOLD_BYTES;
    const partCount = useMultipart ? Math.max(1, Math.ceil(file.size / DEFAULT_PART_SIZE)) : 1;

    updateTask(task.localId, { status: 'uploading', progress: 2, controller, error: undefined });

    try {
      const presign = await api.photos.presign({
        filename: file.name,
        mimeType: file.type || (isRawFilename(file.name) ? 'application/octet-stream' : 'image/jpeg'),
        sizeBytes: file.size,
        galleryId: id,
        multipart: useMultipart,
        partCount: useMultipart ? partCount : undefined,
      });

      const photoId = presign.photoId || presign.id || '';

      if (presign.multipart && presign.partUrls && presign.partUrls.length > 0) {
        const chunkSize = presign.partSizeBytes || DEFAULT_PART_SIZE;
        const completedParts: Array<{ partNumber: number; etag: string }> = [];
        let uploadedBytes = 0;

        for (const part of presign.partUrls) {
          const start = (part.partNumber - 1) * chunkSize;
          const end = Math.min(file.size, start + chunkSize);
          const blob = file.slice(start, end);

          const res = await uploadWithProgress(
            part.url,
            blob,
            file.type || 'application/octet-stream',
            (loaded) => {
              const pct = Math.min(98, Math.round(((uploadedBytes + loaded) / Math.max(1, file.size)) * 100));
              updateTask(task.localId, { progress: pct });
            },
            Boolean(presign.isLocal),
            controller.signal
          );
          uploadedBytes += blob.size;
          completedParts.push({ partNumber: part.partNumber, etag: res.etag || `"part-${part.partNumber}"` });
        }

        await api.photos.complete(photoId, { uploadId: presign.uploadId, parts: completedParts });
      } else {
        const targetUrl = presign.uploadUrl || presign.localUploadUrl || `/api/photos/local-upload/${photoId}`;
        const isLocal = Boolean(presign.isLocal || targetUrl.includes('/local-upload/'));

        await uploadWithProgress(
          targetUrl,
          file,
          file.type || 'application/octet-stream',
          (loaded, total) => {
            const pct = Math.min(98, Math.round((loaded / Math.max(1, total)) * 100));
            updateTask(task.localId, { progress: pct });
          },
          isLocal,
          controller.signal
        );

        await api.photos.complete(photoId, {});
      }

      updateTask(task.localId, { status: 'completed', progress: 100, controller: undefined });
    } catch (err) {
      if (controller.signal.aborted) {
        updateTask(task.localId, { status: 'cancelled', error: 'Cancelled by user', controller: undefined });
      } else {
        updateTask(task.localId, {
          status: 'error',
          error: err instanceof Error ? err.message : 'Upload failed',
          controller: undefined,
        });
      }
    }
  };

  const enqueueFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    if (arr.length === 0) return;

    const valid = arr.filter((f) => {
      const lower = f.name.toLowerCase();
      return (
        f.type.startsWith('image/') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.png') ||
        isRawFilename(lower)
      );
    });

    if (valid.length === 0) {
      toast('Unsupported file type', {
        description: 'Only JPG, JPEG, PNG, and RAW formats are supported.',
        variant: 'error',
      });
      return;
    }

    const existingKeys = new Set(
      photos.map((p) => `${p.filename.trim().toLowerCase()}::${p.sizeBytes}`)
    );
    const seenBatch = new Set<string>();
    const deduped: File[] = [];
    let skippedCount = 0;

    for (const f of valid) {
      const key = `${f.name.trim().toLowerCase()}::${f.size}`;
      if (existingKeys.has(key) || seenBatch.has(key)) {
        skippedCount += 1;
        continue;
      }
      seenBatch.add(key);
      deduped.push(f);
    }

    if (skippedCount > 0) {
      toast(`Skipped ${skippedCount} duplicate photo${skippedCount > 1 ? 's' : ''}`, {
        description: 'Photos with the same filename and size already exist in this gallery.',
        variant: 'info',
      });
    }

    if (deduped.length === 0) return;

    const tasks: GalleryUploadTask[] = deduped.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      filename: file.name,
      sizeBytes: file.size,
      progress: 0,
      status: 'queued',
    }));

    setUploads(tasks);
    await Promise.all(tasks.map((t) => uploadSingleFile(t)));
    await loadDetail();
  };

  const handleRetryFailed = async () => {
    const failed = uploads.filter((t) => t.status === 'error' || t.status === 'cancelled');
    if (failed.length === 0) return;
    await Promise.all(failed.map((t) => uploadSingleFile(t)));
    await loadDetail();
  };

  const handleRetrySingle = async (task: GalleryUploadTask) => {
    await uploadSingleFile(task);
    await loadDetail();
  };

  const handleDeleteOrUnlinkPhoto = async (photo: PhotoItem) => {
    const pid = photo.id || photo._id || '';
    if (!pid) return;
    try {
      if (photo.galleryIds && photo.galleryIds.length > 1) {
        await api.galleries.unlinkPhoto(id, pid);
        toast('Photo removed from this gallery', { variant: 'success' });
      } else {
        await api.photos.delete(pid);
        toast('Photo deleted & storage quota freed', { variant: 'success' });
      }
      await loadDetail();
    } catch (err) {
      toast('Could not remove photo', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleSetCover = async (photoId: string) => {
    try {
      await api.galleries.update(id, { coverPhotoId: photoId });
      toast('Gallery cover photo updated', { variant: 'success' });
      await loadDetail();
    } catch (err) {
      toast('Could not set cover photo', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleRemoveFavorite = async (favoriteId: string) => {
    try {
      await api.galleries.removeFavorite(id, favoriteId);
      toast('Favorite removed', { variant: 'success' });
      await loadDetail();
    } catch (err) {
      toast('Could not remove favorite', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleReopenSelection = async () => {
    setReopening(true);
    try {
      await api.galleries.reopenSelection(id);
      toast('Client selection reopened', {
        description: 'Clients can now modify their favorites again.',
        variant: 'success',
      });
      setReopenModalOpen(false);
      await loadDetail();
    } catch (err) {
      toast('Could not reopen selection', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setReopening(false);
    }
  };

  const handleDownloadFavoritesZip = async () => {
    if (!gallery) return;
    setZipDownloading(true);
    setZipProgress(0);
    try {
      await api.galleries.downloadFavoritesZip(id, gallery.title, (pct) => setZipProgress(pct));
      toast('Favorites ZIP downloaded', { variant: 'success' });
    } catch (err) {
      toast('ZIP download failed', {
        description: err instanceof Error ? err.message : 'No favorited photos available or download error.',
        variant: 'error',
      });
    } finally {
      setZipDownloading(false);
      setZipProgress(null);
    }
  };

  const copyShareLink = () => {
    if (!gallery) return;
    const url = `${window.location.origin}/gallery/${gallery.shareToken}`;
    void navigator.clipboard?.writeText(url);
    toast('Client portal link copied', { description: url, variant: 'success' });
  };

  if (loading) {
    return <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">Loading Gallery Workspace…</div>;
  }

  if (error || !gallery) {
    return (
      <div className="glass-panel p-12 text-center space-y-3">
        <p className="text-sm text-rose-300">{error || 'Gallery not found'}</p>
        <Link to="/studio/galleries" className="btn-secondary text-xs">
          ← Back to Client Galleries
        </Link>
      </div>
    );
  }

  const analytics = detail?.analytics;
  const totalViews = analytics?.totalViews ?? gallery.viewCount ?? 0;
  const totalPhotos = analytics?.totalPhotos ?? photos.length;
  const totalFavorites = analytics?.totalFavorites ?? favorites.length;
  const selStatus = analytics?.submissionStatus ?? gallery.selectionStatus ?? 'open';
  const latestSubmission = submissions[0];

  const uploadedCount = uploads.filter((u) => u.status === 'completed').length;
  const failedUploads = uploads.filter((u) => u.status === 'error' || u.status === 'cancelled');
  const activeUploads = uploads.filter((u) => u.status === 'queued' || u.status === 'uploading');
  const overallProgress =
    uploads.length > 0
      ? Math.round(uploads.reduce((sum, u) => sum + u.progress, 0) / uploads.length)
      : 0;

  const activeLightboxPhoto = lightboxIdx !== null ? lightboxList[lightboxIdx] : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/studio/galleries"
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#F59E0B]"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Client Galleries
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-extrabold">{gallery.title}</h1>
            <StatusBadge
              status={selStatus === 'submitted' ? 'paid' : selStatus === 'reopened' ? 'pending' : 'confirmed'}
              label={`Selection: ${selStatus}`}
            />
          </div>
          <p className="text-xs text-[#94A3B8]">
            {gallery.clientName || 'Client'}
            {gallery.clientEmail ? ` (${gallery.clientEmail})` : ''}
            {gallery.eventType ? ` • ${gallery.eventType}` : ''}
            {gallery.eventDate ? ` • ${formatDate(gallery.eventDate)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={copyShareLink} className="btn-secondary py-2 px-3.5 text-xs">
            <Copy className="w-3.5 h-3.5" />
            Copy Client Link
          </button>
          <Link
            to={`/gallery/${gallery.shareToken}`}
            target="_blank"
            className="btn-primary py-2 px-4 text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Client Portal
          </Link>
        </div>
      </div>

      {/* 4-Card KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-panel p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-[#F59E0B]" /> Total Photos
          </p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono">{totalPhotos}</p>
        </div>

        <div className="glass-panel p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <Eye className="w-3.5 h-3.5 text-[#60A5FA]" /> Total Views
          </p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono">{totalViews}</p>
        </div>

        <div className="glass-panel p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <Heart className="w-3.5 h-3.5 text-[#F59E0B]" /> Total Favorites
          </p>
          <p className="mt-1.5 text-2xl font-extrabold font-mono text-[#F59E0B]">{totalFavorites}</p>
          {gallery.selectionLimit && (
            <p className="text-[10px] text-[#94A3B8]">Limit: {gallery.selectionLimit}</p>
          )}
        </div>

        <div className="glass-panel p-4">
          <p className="text-[11px] text-[#94A3B8] flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> Submission Status
          </p>
          <p className="mt-1.5 text-lg font-extrabold capitalize">{selStatus}</p>
          {gallery.submissionReference && (
            <p className="text-[10px] font-mono text-emerald-300 truncate">{gallery.submissionReference}</p>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-white/10 pb-3">
        {[
          { id: 'photos', label: `Photos (${photos.length})`, icon: ImageIcon },
          { id: 'favorites', label: `Favorites Collection (${favorites.length})`, icon: FolderHeart },
          {
            id: 'activity',
            label: `Comments & Submissions (${comments.length + submissions.length})`,
            icon: MessageSquare,
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as DetailTab)}
              className={cn(
                'inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-all',
                tab === item.id
                  ? 'bg-[#F59E0B] text-[#080B14]'
                  : 'bg-white/5 text-[#94A3B8] hover:text-[#F8FAFC]'
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Photos & Compact Upload */}
      {tab === 'photos' && (
        <div className="space-y-5">
          {/* Compact Upload Bar */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer.files) void enqueueFiles(e.dataTransfer.files);
            }}
            className={cn(
              'glass-panel px-4 py-3.5 border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3',
              dragOver ? 'border-[#F59E0B] bg-[#F59E0B]/10' : 'border-white/10 hover:border-white/25'
            )}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#F59E0B]/15 border border-[#F59E0B]/30 flex items-center justify-center shrink-0">
                <UploadCloud className="w-4 h-4 text-[#F59E0B]" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">
                  Upload photos directly into this gallery
                </p>
                <p className="text-xs text-[#94A3B8] truncate">
                  Multi-select or drag &amp; drop JPG, JPEG, PNG &amp; RAW files. Duplicates are skipped automatically.
                </p>
              </div>
            </div>

            <div className="shrink-0">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="btn-primary py-2 px-4 text-xs w-full sm:w-auto justify-center"
              >
                <UploadCloud className="w-4 h-4" />
                Upload Photos
              </button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
                onChange={(e) => {
                  if (e.target.files) void enqueueFiles(e.target.files);
                  e.target.value = '';
                }}
                className="hidden"
              />
            </div>
          </div>

          {/* Simple Upload Progress Indicator */}
          {uploads.length > 0 && (
            <div className="glass-panel p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold">
                  {activeUploads.length > 0 ? (
                    <span className="text-[#F59E0B]">
                      Uploading… {uploadedCount} of {uploads.length} uploaded ({overallProgress}%)
                    </span>
                  ) : failedUploads.length > 0 ? (
                    <span className="text-rose-300">
                      {uploadedCount} of {uploads.length} uploaded • {failedUploads.length} failed
                    </span>
                  ) : (
                    <span className="text-emerald-300">
                      All {uploadedCount} of {uploads.length} photos uploaded successfully
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {failedUploads.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void handleRetryFailed()}
                      className="btn-secondary py-1 px-2.5 text-xs"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Retry Failed
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      activeUploads.forEach((t) => t.controller?.abort());
                      setUploads([]);
                    }}
                    className="text-xs text-[#94A3B8] hover:text-[#F8FAFC]"
                  >
                    Dismiss
                  </button>
                </div>
              </div>

              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={cn(
                    'h-full transition-all duration-200',
                    failedUploads.length > 0 && activeUploads.length === 0
                      ? 'bg-rose-500'
                      : uploadedCount === uploads.length
                      ? 'bg-emerald-400'
                      : 'bg-[#F59E0B]'
                  )}
                  style={{ width: `${overallProgress}%` }}
                />
              </div>

              {failedUploads.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {failedUploads.map((task) => (
                    <div
                      key={task.localId}
                      className="flex items-center justify-between gap-2 rounded-lg bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-rose-200 truncate">{task.filename}</p>
                        <p className="text-[11px] text-rose-300/80 truncate">{task.error || 'Upload failed'}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRetrySingle(task)}
                        className="btn-secondary py-1 px-2.5 text-xs shrink-0"
                      >
                        <RefreshCw className="w-3 h-3" /> Retry
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Gallery Photo Grid */}
          {photos.length === 0 ? (
            <div className="glass-panel p-12 text-center space-y-3">
              <ImageIcon className="w-10 h-10 text-[#94A3B8]/50 mx-auto" />
              <p className="text-sm font-semibold">No photos in this gallery yet</p>
              <p className="text-xs text-[#94A3B8]">
                Click Upload Photos above to add JPG, JPEG, PNG, or RAW photos to this gallery.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {photos.map((photo, idx) => {
                const pid = photo.id || photo._id || '';
                const isFav = favoritedPhotoIds.has(pid);
                const isCover = gallery.coverPhotoId === pid;
                const photoNum = `#${String(idx + 1).padStart(3, '0')}`;
                const imgSrc = photo.thumbnailUrl || photo.url || `/api/photos/${pid}/file`;

                return (
                  <div key={pid} className="glass-panel overflow-hidden group">
                    <div
                      onClick={() => {
                        setLightboxList(photos);
                        setLightboxIdx(idx);
                      }}
                      className="relative aspect-[4/3] bg-[#080B14] cursor-pointer overflow-hidden"
                    >
                      <img
                        src={imgSrc}
                        alt={photo.filename}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        loading="lazy"
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-mono text-[#F8FAFC] border border-white/15">
                        {photoNum}
                      </span>
                      {isFav && (
                        <span className="absolute top-2 right-2 p-1.5 rounded-full bg-[#F59E0B] text-[#080B14]">
                          <Heart className="w-3 h-3 fill-[#080B14]" />
                        </span>
                      )}
                      {isCover && (
                        <span className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-[#3B82F6] text-white text-[10px] font-bold">
                          COVER
                        </span>
                      )}
                    </div>

                    <div className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate" title={photo.filename}>
                          {photo.filename}
                        </p>
                        <p className="text-[10px] font-mono text-[#94A3B8]">{formatBytes(photo.sizeBytes)}</p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleSetCover(pid)}
                          className={cn(
                            'p-1.5 rounded-lg hover:bg-white/10',
                            isCover ? 'text-[#F59E0B]' : 'text-[#94A3B8] hover:text-[#F59E0B]'
                          )}
                          title="Set as Gallery Cover"
                        >
                          <Star className={cn('w-3.5 h-3.5', isCover && 'fill-[#F59E0B]')} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteOrUnlinkPhoto(photo)}
                          className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                          title={
                            photo.galleryIds && photo.galleryIds.length > 1
                              ? 'Remove from Gallery'
                              : 'Delete Photo'
                          }
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: Favorites Collection */}
      {tab === 'favorites' && (
        <div className="space-y-5">
          {/* Logical Folder & Action Banner */}
          <div className="glass-panel p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-[#F59E0B]/30">
            <div className="space-y-1">
              <p className="text-xs font-mono text-[#F59E0B]">{gallery.title} / Favorites/</p>
              <h2 className="text-lg font-bold">
                Client Favorites Collection ({favoriteItemsWithPhotos.length} selected)
              </h2>
              {latestSubmission ? (
                <p className="text-xs text-[#94A3B8]">
                  Submitted by <span className="text-[#F8FAFC] font-semibold">{latestSubmission.clientName}</span> (
                  {latestSubmission.clientEmail}) • Ref{' '}
                  <span className="font-mono text-emerald-300">{latestSubmission.submissionReference}</span> •{' '}
                  {formatDate(latestSubmission.submittedAt)}
                </p>
              ) : (
                <p className="text-xs text-[#94A3B8]">
                  Live proofing selections from client portal. Client has not locked final submission yet.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {selStatus === 'submitted' && (
                <button
                  type="button"
                  onClick={() => setReopenModalOpen(true)}
                  className="btn-secondary py-2.5 px-4 text-xs"
                >
                  <RotateCcw className="w-4 h-4 text-[#60A5FA]" />
                  Reopen Client Selection
                </button>
              )}

              <button
                type="button"
                disabled={zipDownloading || favoriteItemsWithPhotos.length === 0}
                onClick={() => void handleDownloadFavoritesZip()}
                className="btn-primary py-2.5 px-5 text-xs"
              >
                <FileArchive className="w-4 h-4" />
                {zipDownloading
                  ? zipProgress !== null
                    ? `Downloading ZIP (${zipProgress}%)…`
                    : 'Streaming ZIP…'
                  : 'DOWNLOAD SELECTED PHOTOS'}
              </button>
            </div>
          </div>

          {favoriteItemsWithPhotos.length === 0 ? (
            <div className="glass-panel p-12 text-center space-y-2">
              <Heart className="w-10 h-10 text-[#94A3B8]/40 mx-auto" />
              <p className="text-sm font-semibold">No favorited photos yet</p>
              <p className="text-xs text-[#94A3B8]">
                Once your client hearts photos in the client portal, they appear here automatically for original-quality ZIP export.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
              {favoriteItemsWithPhotos.map(({ fav, photo, number }, idx) => {
                const pid = fav.photoId;
                const fid = fav.id || fav._id || pid;
                const imgSrc = photo?.thumbnailUrl || photo?.url || `/api/photos/${pid}/file`;

                return (
                  <div key={fid} className="glass-panel overflow-hidden group border-[#F59E0B]/30">
                    <div
                      onClick={() => {
                        const list = favoriteItemsWithPhotos.map((item) => item.photo).filter(Boolean) as PhotoItem[];
                        if (list.length > 0) {
                          setLightboxList(list);
                          setLightboxIdx(Math.min(idx, list.length - 1));
                        }
                      }}
                      className="relative aspect-[4/3] bg-[#080B14] cursor-pointer overflow-hidden"
                    >
                      <img src={imgSrc} alt={photo?.filename || pid} className="w-full h-full object-cover" />
                      {number > 0 && (
                        <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/70 text-[10px] font-mono text-[#F8FAFC] border border-white/15">
                          #{String(number).padStart(3, '0')}
                        </span>
                      )}
                      <span className="absolute top-2 right-2 p-1.5 rounded-full bg-[#F59E0B] text-[#080B14]">
                        <Heart className="w-3 h-3 fill-[#080B14]" />
                      </span>
                    </div>

                    <div className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate">{photo?.filename || pid}</p>
                        {fav.clientName && (
                          <p className="text-[10px] text-[#94A3B8] truncate">Picked by {fav.clientName}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveFavorite(fid)}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                        title="Remove from favorites"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Comments & Submissions */}
      {tab === 'activity' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="glass-panel p-5 space-y-3">
            <h3 className="text-base font-bold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" /> Submission History ({submissions.length})
            </h3>
            {submissions.length === 0 ? (
              <p className="text-xs text-[#94A3B8] py-6 text-center">No final submissions recorded yet.</p>
            ) : (
              <div className="space-y-3">
                {submissions.map((sub, i) => (
                  <div key={sub.id || i} className="rounded-xl bg-[#080B14]/75 border border-white/10 p-4 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-emerald-300">
                        {sub.submissionReference || `Submission #${i + 1}`}
                      </span>
                      <StatusBadge
                        status={sub.submissionStatus === 'reopened' ? 'pending' : 'paid'}
                        label={sub.submissionStatus || 'submitted'}
                      />
                    </div>
                    <p className="font-semibold text-[#F8FAFC]">
                      {sub.clientName} ({sub.clientEmail})
                    </p>
                    {sub.message && <p className="text-[#94A3B8]">{sub.message}</p>}
                    <p className="text-[11px] text-[#94A3B8]">
                      {(sub.selectedPhotoIds?.length ?? sub.photoIds?.length ?? 0)} photos •{' '}
                      {formatDate(sub.submittedAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-panel p-5 space-y-3">
            <h3 className="text-base font-bold flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#60A5FA]" /> Client Photo Comments ({comments.length})
            </h3>
            {comments.length === 0 ? (
              <p className="text-xs text-[#94A3B8] py-6 text-center">No client comments yet.</p>
            ) : (
              <div className="space-y-3">
                {comments.map((c) => {
                  const num = photoIndexMap.get(c.photoId);
                  return (
                    <div key={c.id || c._id} className="rounded-xl bg-[#080B14]/75 border border-white/10 p-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between text-[#94A3B8]">
                        <span className="font-semibold text-[#F8FAFC]">{c.authorName}</span>
                        <span>{formatDate(c.createdAt)}</span>
                      </div>
                      {num && <p className="text-[10px] font-mono text-[#F59E0B]">Photo #{String(num).padStart(3, '0')}</p>}
                      <p className="text-[#94A3B8]">{c.text}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Reopen Selection Confirmation Modal */}
      <Modal
        open={reopenModalOpen}
        onClose={() => setReopenModalOpen(false)}
        title="Reopen Client Selection"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#94A3B8]">
            Reopening this gallery unlocks client editing so they can add or remove favorites and re-submit their final selection.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReopenModalOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button
              type="button"
              disabled={reopening}
              onClick={() => void handleReopenSelection()}
              className="btn-primary text-xs"
            >
              {reopening ? 'Reopening…' : 'Confirm Reopen'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Lightbox */}
      {activeLightboxPhoto && lightboxIdx !== null && (
        <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col">
          <div className="h-14 px-4 sm:px-6 flex items-center justify-between border-b border-white/10">
            <div>
              <p className="text-sm font-semibold">{activeLightboxPhoto.filename}</p>
              <p className="text-[11px] font-mono text-[#94A3B8]">
                {formatBytes(activeLightboxPhoto.sizeBytes)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void api.photos.downloadZip([activeLightboxPhoto.id || activeLightboxPhoto._id || ''], id)
                }
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                <Download className="w-3.5 h-3.5" /> Download
              </button>
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
                aria-label="Close lightbox"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 relative flex items-center justify-center p-4 overflow-hidden">
            <button
              type="button"
              disabled={lightboxIdx === 0}
              onClick={() => setLightboxIdx((i) => (i !== null && i > 0 ? i - 1 : i))}
              className="absolute left-4 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <img
              src={
                activeLightboxPhoto.url ||
                activeLightboxPhoto.thumbnailUrl ||
                `/api/photos/${activeLightboxPhoto.id || activeLightboxPhoto._id}/file`
              }
              alt={activeLightboxPhoto.filename}
              className="max-h-full max-w-full object-contain rounded-lg"
            />

            <button
              type="button"
              disabled={lightboxIdx >= lightboxList.length - 1}
              onClick={() =>
                setLightboxIdx((i) => (i !== null && i < lightboxList.length - 1 ? i + 1 : i))
              }
              className="absolute right-4 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
