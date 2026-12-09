import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FileArchive,
  Heart,
  Images,
  Lock,
  MessageSquare,
  PanelRightOpen,
  Send,
  Shield,
  Square,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { cn, formatDate } from '@/lib/constants';
import { GalleryComment, PhotoItem, PublicGalleryPayload } from '@/types';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { Modal } from '@/components/ui/Modal';

export const ClientGalleryPortalPage: React.FC = () => {
  const { shareToken = '' } = useParams<{ shareToken: string }>();
  const { toast } = useToast();

  const [payload, setPayload] = useState<PublicGalleryPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const [favorites, setFavorites] = useState<Set<string>>(new Set());
  const [comments, setComments] = useState<GalleryComment[]>([]);
  const [filterMode, setFilterMode] = useState<'all' | 'favorites'>('all');

  const [panelOpen, setPanelOpen] = useState(false);
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [zoomLevel, setZoomLevel] = useState<1 | 1.5 | 2>(1);
  const [commentAuthor, setCommentAuthor] = useState('');
  const [commentText, setCommentText] = useState('');

  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitForm, setSubmitForm] = useState({ clientName: '', clientEmail: '', message: '' });
  const [submittingSelection, setSubmittingSelection] = useState(false);

  const loadGallery = useCallback(async () => {
    if (!shareToken) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.publicGalleries.get(shareToken);
      setPayload(res);
      setFavorites(new Set(res.favorites || []));
      setComments(res.comments || []);
      setSubmitForm((prev) => ({
        clientName: prev.clientName || res.submission?.clientName || res.gallery.clientName || '',
        clientEmail: prev.clientEmail || res.submission?.clientEmail || res.gallery.clientEmail || '',
        message: prev.message || '',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gallery unavailable or expired');
    } finally {
      setLoading(false);
    }
  }, [shareToken]);

  useEffect(() => {
    void loadGallery();
  }, [loadGallery]);

  const allPhotos = payload?.photos || [];
  const gallery = payload?.gallery;
  const isSubmitted = gallery?.selectionStatus === 'submitted';
  const selectionLimit = gallery?.selectionLimit ?? null;
  const limitReached = selectionLimit !== null && favorites.size >= selectionLimit;

  const photoNumberMap = useMemo(() => {
    const map = new Map<string, number>();
    allPhotos.forEach((p, idx) => map.set(p.id || p._id || '', idx + 1));
    return map;
  }, [allPhotos]);

  const visiblePhotos = useMemo(() => {
    if (filterMode === 'favorites') {
      return allPhotos.filter((p) => favorites.has(p.id || p._id || ''));
    }
    return allPhotos;
  }, [allPhotos, filterMode, favorites]);

  const selectedPhotoObjects = useMemo(
    () => allPhotos.filter((p) => favorites.has(p.id || p._id || '')),
    [allPhotos, favorites]
  );

  useEffect(() => {
    if (lightboxIdx === null) {
      setZoomLevel(1);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIdx(null);
      if (e.key === 'ArrowRight') {
        setZoomLevel(1);
        setLightboxIdx((i) => (i === null ? null : Math.min(visiblePhotos.length - 1, i + 1)));
      }
      if (e.key === 'ArrowLeft') {
        setZoomLevel(1);
        setLightboxIdx((i) => (i === null ? null : Math.max(0, i - 1)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIdx, visiblePhotos.length]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setUnlocking(true);
    try {
      const res = await api.publicGalleries.unlock(shareToken, password);
      setPayload(res);
      setFavorites(new Set(res.favorites || []));
      setComments(res.comments || []);
      toast('Gallery unlocked', { variant: 'success' });
    } catch (err) {
      toast('Incorrect gallery password', {
        description: err instanceof Error ? err.message : 'Please verify the password and try again.',
        variant: 'error',
      });
    } finally {
      setUnlocking(false);
    }
  };

  const toggleFavorite = async (photo: PhotoItem) => {
    if (isSubmitted) {
      toast('Selection locked', {
        description: 'This selection has already been submitted to the studio.',
        variant: 'info',
      });
      return;
    }

    const pid = photo.id || photo._id || '';
    const currentlyFav = favorites.has(pid);

    if (!currentlyFav && selectionLimit !== null && favorites.size >= selectionLimit) {
      toast('Selection limit reached', {
        description: `You can select up to ${selectionLimit} photo(s) for this gallery.`,
        variant: 'error',
      });
      return;
    }

    const next = new Set(favorites);
    if (currentlyFav) next.delete(pid);
    else next.add(pid);
    setFavorites(next);

    try {
      await api.publicGalleries.favorite(shareToken, {
        photoId: pid,
        clientName: submitForm.clientName || undefined,
        clientEmail: submitForm.clientEmail || undefined,
      });
    } catch (err) {
      // revert optimistic change on server error
      setFavorites(favorites);
      toast('Could not update favorite', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleClearFavorites = async () => {
    if (isSubmitted) return;
    setClearing(true);
    try {
      await api.publicGalleries.clearFavorites(shareToken);
      setFavorites(new Set());
      setClearModalOpen(false);
      toast('All selections cleared', { variant: 'success' });
    } catch (err) {
      toast('Could not clear selection', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setClearing(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lightboxIdx === null || !visiblePhotos[lightboxIdx] || !commentText.trim()) return;
    const photo = visiblePhotos[lightboxIdx];
    const pid = photo.id || photo._id || '';
    try {
      const created = await api.publicGalleries.comment(shareToken, {
        photoId: pid,
        authorName: commentAuthor.trim() || submitForm.clientName || 'Client',
        text: commentText.trim(),
      });
      setComments((prev) => [
        ...prev,
        (created as GalleryComment) || {
          id: `${Date.now()}`,
          photoId: pid,
          authorName: commentAuthor.trim() || 'Client',
          text: commentText.trim(),
          createdAt: new Date().toISOString(),
        },
      ]);
      setCommentText('');
      toast('Comment added', { variant: 'success' });
    } catch (err) {
      toast('Could not post comment', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleSubmitSelection = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingSelection(true);
    try {
      const res = await api.publicGalleries.submitSelection(shareToken, {
        clientName: submitForm.clientName.trim(),
        clientEmail: submitForm.clientEmail.trim(),
        message: submitForm.message.trim() || undefined,
      });
      toast('Final selection submitted!', {
        description: res.submissionReference ? `Reference: ${res.submissionReference}` : undefined,
        variant: 'success',
      });
      setSubmitModalOpen(false);
      await loadGallery();
    } catch (err) {
      toast('Could not submit selection', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSubmittingSelection(false);
    }
  };

  const handleZipDownload = async (onlyFavorites: boolean) => {
    const targetIds = onlyFavorites
      ? allPhotos.filter((p) => favorites.has(p.id || p._id || '')).map((p) => p.id || p._id || '')
      : allPhotos.map((p) => p.id || p._id || '');

    if (targetIds.length === 0) {
      toast('No photos selected for download', { variant: 'info' });
      return;
    }

    try {
      toast('Preparing ZIP download…', { variant: 'info' });
      await api.publicGalleries.downloadZip(shareToken, targetIds);
      toast('Download started', { variant: 'success' });
    } catch (err) {
      toast('ZIP download failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#080B14] flex flex-col items-center justify-center gap-4">
        <PhoenixLogo size="lg" />
        <p className="text-xs text-[#94A3B8]">Loading luxury client gallery…</p>
      </div>
    );
  }

  if (error || !payload || !gallery) {
    return (
      <div className="min-h-screen bg-[#080B14] flex flex-col items-center justify-center p-6 text-center">
        <PhoenixLogo size="md" />
        <h1 className="mt-6 text-2xl font-bold">Gallery Unavailable</h1>
        <p className="mt-2 text-sm text-[#94A3B8] max-w-md">{error || 'This link may have expired or been removed.'}</p>
        <Link to="/" className="btn-secondary mt-6 text-xs">
          Visit PHOENIXORA
        </Link>
      </div>
    );
  }

  const locked = Boolean(gallery.requiresPassword && !gallery.unlocked);

  if (locked) {
    return (
      <div className="min-h-screen bg-[#080B14] bg-phoenix-glow flex items-center justify-center p-4">
        <div className="glass-panel max-w-md w-full p-8 text-center space-y-5">
          {gallery.studioLogoUrl ? (
            <img
              src={gallery.studioLogoUrl}
              alt={gallery.studioName || 'Studio Logo'}
              className="w-14 h-14 rounded-2xl object-contain bg-white p-1.5 mx-auto"
            />
          ) : (
            <div className="w-12 h-12 rounded-2xl bg-[#F59E0B]/15 border border-[#F59E0B]/30 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6 text-[#F59E0B]" />
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-widest text-[#94A3B8]">
              {gallery.studioName || 'PHOENIXORA Client Portal'}
            </p>
            <h1 className="mt-1 text-2xl font-extrabold">{gallery.title}</h1>
            <p className="mt-2 text-xs text-[#94A3B8]">
              This private collection is password protected. Enter the access PIN shared by your photographer.
            </p>
          </div>
          <form onSubmit={handleUnlock} className="space-y-3 text-left">
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter gallery password"
              className="input-field"
            />
            <button type="submit" disabled={unlocking} className="btn-primary w-full justify-center">
              {unlocking ? 'Unlocking…' : 'Unlock Gallery'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const activePhoto = lightboxIdx !== null ? visiblePhotos[lightboxIdx] : null;
  const activePhotoId = activePhoto ? activePhoto.id || activePhoto._id || '' : '';
  const activePhotoNum = activePhotoId ? photoNumberMap.get(activePhotoId) || 0 : 0;
  const activePhotoComments = comments.filter((c) => c.photoId === activePhotoId);
  const subRef = gallery.submissionReference || payload.submission?.submissionReference;
  const subAt = gallery.selectionSubmittedAt || payload.submission?.submittedAt;

  return (
    <div className="min-h-screen bg-[#080B14] text-[#F8FAFC] flex flex-col">
      {/* Sticky Luxury Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#080B14]/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {gallery.studioLogoUrl ? (
              <img
                src={gallery.studioLogoUrl}
                alt={gallery.studioName || 'Studio'}
                className="w-10 h-10 rounded-xl object-contain bg-white p-1 border border-white/15 shrink-0"
              />
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#F59E0B]/15 border border-[#F59E0B]/30 text-[#F59E0B] font-extrabold flex items-center justify-center shrink-0">
                {(gallery.studioName || 'P').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-[0.18em] text-[#F59E0B] font-semibold truncate">
                {gallery.studioName || 'PHOENIXORA STUDIO'}
              </p>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight truncate">{gallery.title}</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-[#111827] border border-white/10 p-1">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5',
                  filterMode === 'all' ? 'bg-white/15 text-[#F8FAFC]' : 'text-[#94A3B8]'
                )}
              >
                <Images className="w-3.5 h-3.5" />
                All ({allPhotos.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('favorites')}
                className={cn(
                  'px-3 py-1.5 rounded-lg text-xs font-semibold transition-all inline-flex items-center gap-1.5',
                  filterMode === 'favorites' ? 'bg-[#F59E0B] text-[#080B14]' : 'text-[#94A3B8]'
                )}
              >
                <Heart className="w-3.5 h-3.5" />
                Favorites ({favorites.size}
                {selectionLimit ? ` / ${selectionLimit}` : ''})
              </button>
            </div>

            <button
              type="button"
              onClick={() => setPanelOpen(true)}
              className="btn-secondary py-2 px-3 text-xs"
            >
              <PanelRightOpen className="w-3.5 h-3.5 text-[#F59E0B]" />
              Selected ({favorites.size})
            </button>

            {gallery.allowDownload !== false && (
              <button
                type="button"
                onClick={() => void handleZipDownload(favorites.size > 0)}
                className="btn-secondary py-2 px-3 text-xs"
              >
                <FileArchive className="w-3.5 h-3.5" />
                {favorites.size > 0 ? `ZIP (${favorites.size})` : 'ZIP All'}
              </button>
            )}

            <button
              type="button"
              disabled={isSubmitted || favorites.size === 0}
              onClick={() => setSubmitModalOpen(true)}
              className="btn-primary py-2 px-4 text-xs"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              {isSubmitted ? 'SUBMITTED' : 'SUBMIT MY FAVORITES'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Cover Hero Banner */}
        <div className="glass-panel overflow-hidden relative">
          {gallery.coverUrl && (
            <div className="relative h-48 sm:h-64 w-full overflow-hidden">
              <img src={gallery.coverUrl} alt={gallery.title} className="w-full h-full object-cover opacity-55" />
              <div className="absolute inset-0 bg-gradient-to-t from-[#080B14] via-[#080B14]/40 to-transparent" />
            </div>
          )}
          <div className="p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
                {gallery.eventType && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30 font-semibold">
                    {gallery.eventType}
                  </span>
                )}
                {gallery.eventDate && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#F59E0B]" />
                    {formatDate(gallery.eventDate)}
                  </span>
                )}
                <span>{allPhotos.length} total photos</span>
                {gallery.expiresAt && <span>• Expires {formatDate(gallery.expiresAt)}</span>}
              </div>
              {gallery.description && <p className="text-sm text-[#94A3B8] max-w-2xl">{gallery.description}</p>}
            </div>

            {gallery.watermarkEnabled && (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#60A5FA] shrink-0">
                <Shield className="w-3.5 h-3.5" /> Watermark Protected
              </span>
            )}
          </div>
        </div>

        {/* Locked Post-Submission Banner */}
        {isSubmitted && (
          <div className="glass-panel p-5 border-emerald-500/40 bg-emerald-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-base font-bold text-emerald-200">
                  Final Selection Submitted &amp; Locked
                </h2>
                <p className="text-xs text-emerald-200/80 mt-0.5">
                  Thank you! Your {favorites.size} favorited photo(s) have been sent to{' '}
                  {gallery.studioName || 'the studio'}.
                  {subAt ? ` Submitted on ${formatDate(subAt)}.` : ''} Contact the studio if you need them to reopen edits.
                </p>
              </div>
            </div>
            {subRef && (
              <div className="px-3.5 py-2 rounded-xl bg-[#080B14]/80 border border-emerald-500/30 text-xs font-mono text-emerald-300 shrink-0">
                Ref: {subRef}
              </div>
            )}
          </div>
        )}

        {/* Selection Limit Warning Banner */}
        {!isSubmitted && limitReached && (
          <div className="glass-panel p-4 border-[#F59E0B]/40 bg-[#F59E0B]/10 flex items-center gap-3 text-xs text-amber-200">
            <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0" />
            <span>
              You have reached your selection limit of <strong>{selectionLimit}</strong> photos. Unselect a photo to choose another, or click{' '}
              <strong>SUBMIT MY FAVORITES</strong> when ready.
            </span>
          </div>
        )}

        {/* Photo Grid */}
        {visiblePhotos.length === 0 ? (
          <div className="glass-panel p-16 text-center text-sm text-[#94A3B8]">
            {filterMode === 'favorites'
              ? 'You have not selected any photos yet. Click the Heart or Checkbox on any photo to add it to your Favorites.'
              : 'No photos in this gallery yet.'}
          </div>
        ) : (
          <div className="columns-1 sm:columns-2 lg:columns-3 gap-4 space-y-4">
            {visiblePhotos.map((photo, idx) => {
              const pid = photo.id || photo._id || '';
              const isFav = favorites.has(pid);
              const photoNum = photoNumberMap.get(pid) || idx + 1;
              const labelNum = `#${String(photoNum).padStart(3, '0')}`;

              return (
                <div
                  key={pid}
                  className={cn(
                    'break-inside-avoid glass-panel overflow-hidden group relative transition-all',
                    isFav && 'border-[#F59E0B] ring-2 ring-[#F59E0B]/35'
                  )}
                >
                  <div
                    onClick={() => {
                      setZoomLevel(1);
                      setLightboxIdx(idx);
                    }}
                    className="relative cursor-pointer bg-[#111827]"
                  >
                    <img
                      src={photo.thumbnailUrl || photo.url || `/api/photos/${pid}/file`}
                      alt={photo.filename}
                      className="w-full h-auto object-cover block"
                      loading="lazy"
                    />

                    <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md bg-black/70 text-[11px] font-mono text-[#F8FAFC] border border-white/15">
                      {labelNum}
                    </span>

                    <button
                      type="button"
                      disabled={isSubmitted}
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleFavorite(photo);
                      }}
                      className={cn(
                        'absolute top-2.5 right-2.5 p-1.5 rounded-lg backdrop-blur-md border transition-all disabled:opacity-60',
                        isFav
                          ? 'bg-[#F59E0B] text-[#080B14] border-[#F59E0B]'
                          : 'bg-black/60 text-white border-white/20 hover:border-[#F59E0B]'
                      )}
                      aria-label={`Select photo ${labelNum}`}
                    >
                      {isFav ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
                    </button>

                    {gallery.watermarkEnabled && (
                      <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-30 select-none">
                        <span className="text-sm sm:text-base font-extrabold tracking-[0.28em] uppercase -rotate-12 text-white drop-shadow">
                          {gallery.studioName || 'PHOENIXORA PROOF'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-3 flex items-center justify-between gap-2 bg-[#080B14]/85">
                    <span className="text-xs font-mono text-[#94A3B8] truncate">
                      {labelNum} • {photo.filename}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setZoomLevel(1);
                          setLightboxIdx(idx);
                        }}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                        aria-label="Comment or zoom photo"
                      >
                        <MessageSquare className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={isSubmitted}
                        onClick={() => void toggleFavorite(photo)}
                        className={cn(
                          'p-1.5 rounded-lg transition-colors disabled:opacity-60',
                          isFav
                            ? 'text-[#F59E0B] bg-[#F59E0B]/15'
                            : 'text-[#94A3B8] hover:text-[#F59E0B] hover:bg-white/10'
                        )}
                        aria-label="Favorite photo"
                      >
                        <Heart className={cn('w-4 h-4', isFav && 'fill-[#F59E0B]')} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <footer className="border-t border-white/10 py-6 text-center text-xs text-[#94A3B8]">
        Powered by <Link to="/" className="text-[#F59E0B] font-semibold">PHOENIXORA</Link>
      </footer>

      {/* Dedicated Selected Photos / Favorites Drawer */}
      {panelOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div className="fixed inset-0 bg-black/70" onClick={() => setPanelOpen(false)} />
          <aside className="relative z-10 w-full max-w-md bg-[#111827] border-l border-white/15 flex flex-col h-full">
            <div className="p-5 border-b border-white/10 flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold">
                  Selected Photos ({favorites.size}
                  {selectionLimit ? ` / ${selectionLimit}` : ''})
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  {isSubmitted ? 'Final selection submitted & locked' : 'Review your picks before submitting'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {selectedPhotoObjects.length === 0 ? (
                <p className="text-xs text-[#94A3B8] text-center py-12">
                  No photos selected yet. Heart or check photos in the gallery grid to add them here.
                </p>
              ) : (
                selectedPhotoObjects.map((p) => {
                  const pid = p.id || p._id || '';
                  const num = photoNumberMap.get(pid) || 0;
                  return (
                    <div
                      key={pid}
                      className="rounded-xl bg-[#080B14]/80 border border-white/10 p-2.5 flex items-center gap-3"
                    >
                      <img
                        src={p.thumbnailUrl || p.url || `/api/photos/${pid}/file`}
                        alt={p.filename}
                        className="w-14 h-12 rounded-lg object-cover shrink-0"
                      />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-mono font-bold text-[#F59E0B]">
                          #{String(num).padStart(3, '0')}
                        </p>
                        <p className="text-xs text-[#F8FAFC] truncate">{p.filename}</p>
                      </div>
                      {!isSubmitted && (
                        <button
                          type="button"
                          onClick={() => void toggleFavorite(p)}
                          className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                          title="Remove from selection"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-4 border-t border-white/10 space-y-2.5 bg-[#080B14]/70">
              {!isSubmitted && favorites.size > 0 && (
                <button
                  type="button"
                  onClick={() => setClearModalOpen(true)}
                  className="btn-secondary w-full justify-center text-xs text-rose-300 border-rose-500/30"
                >
                  Clear Selection
                </button>
              )}
              <button
                type="button"
                disabled={isSubmitted || favorites.size === 0}
                onClick={() => {
                  setPanelOpen(false);
                  setSubmitModalOpen(true);
                }}
                className="btn-primary w-full justify-center text-xs"
              >
                <CheckCircle2 className="w-4 h-4" />
                {isSubmitted ? `Submitted (${subRef || 'Locked'})` : 'SUBMIT MY FAVORITES'}
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Fullscreen Lightbox + Zoom + Comment Panel */}
      {activePhoto && lightboxIdx !== null && (
        <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col lg:flex-row">
          <div className="flex-1 relative flex items-center justify-center p-4 overflow-auto">
            <div className="absolute top-4 left-4 z-10 flex items-center gap-2">
              <span className="px-2.5 py-1 rounded-lg bg-black/70 border border-white/15 text-xs font-mono text-[#F59E0B]">
                #{String(activePhotoNum).padStart(3, '0')}
              </span>
              <button
                type="button"
                onClick={() => setZoomLevel((z) => (z === 1 ? 1.5 : z === 1.5 ? 2 : 1))}
                className="px-3 py-1 rounded-lg bg-black/70 border border-white/15 text-xs font-semibold text-white hover:bg-white/10 inline-flex items-center gap-1.5"
              >
                <ZoomIn className="w-3.5 h-3.5 text-[#F59E0B]" />
                Zoom: {zoomLevel}x
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLightboxIdx(null)}
              className="absolute top-4 right-4 z-10 p-2 rounded-full bg-black/60 border border-white/15 text-white hover:bg-white/10"
              aria-label="Close lightbox"
            >
              <X className="w-5 h-5" />
            </button>

            <button
              type="button"
              disabled={lightboxIdx === 0}
              onClick={() => {
                setZoomLevel(1);
                setLightboxIdx((i) => (i !== null && i > 0 ? i - 1 : i));
              }}
              className="absolute left-4 z-10 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30"
              aria-label="Previous"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div className="relative flex items-center justify-center">
              <img
                src={activePhoto.url || activePhoto.thumbnailUrl || `/api/photos/${activePhotoId}/file`}
                alt={activePhoto.filename}
                style={{ transform: `scale(${zoomLevel})` }}
                className="max-h-[85vh] max-w-full object-contain rounded-lg transition-transform duration-200 origin-center"
              />
              {gallery.watermarkEnabled && (
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center opacity-30">
                  <span className="text-xl font-extrabold tracking-[0.3em] uppercase -rotate-12 text-white">
                    {gallery.studioName || 'PHOENIXORA PROOF'}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={lightboxIdx >= visiblePhotos.length - 1}
              onClick={() => {
                setZoomLevel(1);
                setLightboxIdx((i) => (i !== null && i < visiblePhotos.length - 1 ? i + 1 : i));
              }}
              className="absolute right-4 z-10 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30"
              aria-label="Next"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          <aside className="w-full lg:w-96 border-t lg:border-t-0 lg:border-l border-white/10 bg-[#111827] p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-center justify-between pb-3 border-b border-white/10">
                <div className="min-w-0">
                  <p className="text-xs font-mono text-[#F59E0B]">#{String(activePhotoNum).padStart(3, '0')}</p>
                  <p className="text-sm font-bold truncate">{activePhoto.filename}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isSubmitted}
                    onClick={() => void toggleFavorite(activePhoto)}
                    className={cn(
                      'p-2 rounded-lg border disabled:opacity-60',
                      favorites.has(activePhotoId)
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]'
                        : 'border-white/15 text-[#94A3B8]'
                    )}
                    title={isSubmitted ? 'Selection locked' : 'Toggle favorite'}
                  >
                    <Heart className={cn('w-4 h-4', favorites.has(activePhotoId) && 'fill-[#F59E0B]')} />
                  </button>
                  {gallery.allowDownload !== false && (
                    <button
                      type="button"
                      onClick={() => void handleZipDownload(false)}
                      className="p-2 rounded-lg border border-white/15 text-[#94A3B8] hover:text-[#F8FAFC]"
                      title="Download ZIP"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-4 space-y-2 max-h-60 overflow-y-auto">
                <p className="text-xs font-bold uppercase tracking-wider text-[#94A3B8]">
                  Comments ({activePhotoComments.length})
                </p>
                {activePhotoComments.length === 0 ? (
                  <p className="text-xs text-[#94A3B8]/80">Leave a retouching or crop note below.</p>
                ) : (
                  activePhotoComments.map((c) => (
                    <div key={c.id || c._id} className="p-2.5 rounded-lg bg-[#080B14] border border-white/10 text-xs">
                      <p className="font-semibold text-[#F8FAFC]">{c.authorName}</p>
                      <p className="text-[#94A3B8] mt-0.5">{c.text}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            <form onSubmit={handleAddComment} className="space-y-2.5 pt-3 border-t border-white/10">
              <input
                type="text"
                value={commentAuthor}
                onChange={(e) => setCommentAuthor(e.target.value)}
                placeholder="Your name"
                className="input-field text-xs py-2"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  required
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Write a comment…"
                  className="input-field text-xs py-2"
                />
                <button type="submit" className="btn-primary px-3 py-2">
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </aside>
        </div>
      )}

      {/* Clear Selection Confirmation Modal */}
      <Modal
        open={clearModalOpen}
        onClose={() => setClearModalOpen(false)}
        title="Clear Selected Photos"
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-sm text-[#94A3B8]">
            Remove all <strong>{favorites.size}</strong> favorited photo(s) from your current selection?
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setClearModalOpen(false)} className="btn-secondary text-xs">
              Keep Selections
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleClearFavorites()}
              className="btn-primary bg-gradient-to-r from-rose-500 to-rose-600 text-white shadow-none text-xs"
            >
              {clearing ? 'Clearing…' : 'Clear All'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Submit Final Selection Confirmation Modal */}
      <Modal
        open={submitModalOpen}
        onClose={() => setSubmitModalOpen(false)}
        title="Submit Final Selection"
        subtitle={`You have selected ${favorites.size} photo(s). Are you sure you want to submit your final selection?`}
        size="sm"
      >
        <form onSubmit={handleSubmitSelection} className="space-y-4">
          <div className="rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/30 p-3 text-xs text-amber-200">
            You have selected <strong>{favorites.size}</strong> photo(s). Once submitted, your selection is locked
            and sent directly to {gallery.studioName || 'the studio'}.
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Your Name *</label>
            <input
              type="text"
              required
              value={submitForm.clientName}
              onChange={(e) => setSubmitForm({ ...submitForm, clientName: e.target.value })}
              placeholder="Aarav & Meera"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Your Email *</label>
            <input
              type="email"
              required
              value={submitForm.clientEmail}
              onChange={(e) => setSubmitForm({ ...submitForm, clientEmail: e.target.value })}
              placeholder="client@example.com"
              className="input-field"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Album / Retouching Notes</label>
            <textarea
              rows={3}
              value={submitForm.message}
              onChange={(e) => setSubmitForm({ ...submitForm, message: e.target.value })}
              placeholder="Any specific framing or retouching notes for the studio…"
              className="input-field resize-none"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setSubmitModalOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={submittingSelection} className="btn-primary text-xs">
              {submittingSelection ? 'Submitting…' : 'Confirm & Submit Selection'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
