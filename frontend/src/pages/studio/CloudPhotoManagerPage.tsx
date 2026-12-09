import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit3,
  FileArchive,
  Folder,
  FolderPlus,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api, uploadWithProgress } from '@/lib/api';
import { useToast } from '@/context/ToastContext';
import { cn, formatBytes, formatDate, isRawFilename } from '@/lib/constants';
import { CloudFolder, Gallery, PhotoItem } from '@/types';
import { Modal } from '@/components/ui/Modal';

interface UploadTask {
  localId: string;
  file: File;
  filename: string;
  sizeBytes: number;
  progress: number;
  status: 'queued' | 'uploading' | 'completed' | 'error';
  error?: string;
  isMultipart?: boolean;
}

const MULTIPART_THRESHOLD_BYTES = 10 * 1024 * 1024; // 10 MB
const DEFAULT_PART_SIZE = 5 * 1024 * 1024; // 5 MB

export const CloudPhotoManagerPage: React.FC = () => {
  const { toast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeFolderId, setActiveFolderId] = useState<string>('');
  const [activeGalleryId, setActiveGalleryId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useState<'all' | 'jpg' | 'png' | 'raw'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name_asc' | 'name_desc'>('newest');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragOver, setDragOver] = useState(false);
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [forceResumable, setForceResumable] = useState(false);

  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [renameTarget, setRenameTarget] = useState<{ type: 'photo' | 'folder'; id: string; name: string } | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [photoUrls, setPhotoUrls] = useState<Record<string, string>>({});

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    try {
      const [folderRes, galleryRes, photoRes] = await Promise.all([
        api.cloud.listFolders({ galleryId: activeGalleryId || undefined }).catch(() => []),
        api.galleries.list().catch(() => []),
        api.photos
          .list({
            folderId: activeFolderId || undefined,
            galleryId: activeGalleryId || undefined,
            search: search.trim() || undefined,
            type: fileTypeFilter,
            sort: sortBy,
          })
          .catch(() => []),
      ]);
      setFolders(Array.isArray(folderRes) ? folderRes : []);
      setGalleries(Array.isArray(galleryRes) ? galleryRes : []);
      setPhotos(Array.isArray(photoRes) ? photoRes : []);
    } finally {
      setLoading(false);
    }
  }, [activeFolderId, activeGalleryId, search, fileTypeFilter, sortBy]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const filteredPhotos = useMemo(() => {
    let list = [...photos];
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((p) => p.filename.toLowerCase().includes(q));
    }
    if (fileTypeFilter !== 'all') {
      list = list.filter((p) => {
        const lower = p.filename.toLowerCase();
        if (fileTypeFilter === 'raw') return p.isRaw || isRawFilename(lower);
        if (fileTypeFilter === 'png') return lower.endsWith('.png') || p.mimeType === 'image/png';
        return lower.endsWith('.jpg') || lower.endsWith('.jpeg') || p.mimeType === 'image/jpeg';
      });
    }
    list.sort((a, b) => {
      if (sortBy === 'name_asc') return a.filename.localeCompare(b.filename);
      if (sortBy === 'name_desc') return b.filename.localeCompare(a.filename);
      const da = new Date(a.createdAt).getTime();
      const db = new Date(b.createdAt).getTime();
      return sortBy === 'oldest' ? da - db : db - da;
    });
    return list;
  }, [photos, search, fileTypeFilter, sortBy]);

  const resolvePhotoUrl = useCallback(
    async (photo: PhotoItem): Promise<string> => {
      const pid = photo.id || photo._id || '';
      if (photo.thumbnailUrl || photo.url) return photo.thumbnailUrl || photo.url || '';
      if (photoUrls[pid]) return photoUrls[pid];
      try {
        const res = await api.photos.getUrl(pid);
        if (res?.url) {
          setPhotoUrls((prev) => ({ ...prev, [pid]: res.url }));
          return res.url;
        }
      } catch {
        // fallback to authenticated stream endpoint
      }
      return `/api/photos/${pid}/file`;
    },
    [photoUrls]
  );

  useEffect(() => {
    if (lightboxIndex === null) return;
    const activePhoto = filteredPhotos[lightboxIndex];
    if (activePhoto) {
      void resolvePhotoUrl(activePhoto);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxIndex(null);
      if (e.key === 'ArrowRight') setLightboxIndex((i) => (i === null ? null : Math.min(filteredPhotos.length - 1, i + 1)));
      if (e.key === 'ArrowLeft') setLightboxIndex((i) => (i === null ? null : Math.max(0, i - 1)));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxIndex, filteredPhotos, resolvePhotoUrl]);

  const updateTask = (localId: string, patch: Partial<UploadTask>) => {
    setUploads((prev) => prev.map((t) => (t.localId === localId ? { ...t, ...patch } : t)));
  };

  const uploadSingleFile = async (task: UploadTask) => {
    const file = task.file;
    const useMultipart = forceResumable || file.size >= MULTIPART_THRESHOLD_BYTES;
    const partCount = useMultipart ? Math.max(1, Math.ceil(file.size / DEFAULT_PART_SIZE)) : 1;

    updateTask(task.localId, { status: 'uploading', progress: 2, isMultipart: useMultipart });

    try {
      const presign = await api.photos.presign({
        filename: file.name,
        mimeType: file.type || (isRawFilename(file.name) ? 'application/octet-stream' : 'image/jpeg'),
        sizeBytes: file.size,
        folderId: activeFolderId || null,
        galleryId: activeGalleryId || null,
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

          let attempt = 0;
          let etag = '';
          while (attempt < 3) {
            try {
              const res = await uploadWithProgress(
                part.url,
                blob,
                file.type || 'application/octet-stream',
                (loaded) => {
                  const pct = Math.min(98, Math.round(((uploadedBytes + loaded) / Math.max(1, file.size)) * 100));
                  updateTask(task.localId, { progress: pct });
                },
                Boolean(presign.isLocal)
              );
              etag = res.etag || `"part-${part.partNumber}"`;
              break;
            } catch (err) {
              attempt += 1;
              if (attempt >= 3) throw err;
            }
          }

          uploadedBytes += blob.size;
          completedParts.push({ partNumber: part.partNumber, etag });
        }

        await api.photos.complete(photoId, {
          uploadId: presign.uploadId,
          parts: completedParts,
        });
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
          isLocal
        );

        await api.photos.complete(photoId, {});
      }

      updateTask(task.localId, { status: 'completed', progress: 100 });
    } catch (err) {
      updateTask(task.localId, {
        status: 'error',
        error: err instanceof Error ? err.message : 'Upload failed',
      });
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

    const tasks: UploadTask[] = valid.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      file,
      filename: file.name,
      sizeBytes: file.size,
      progress: 0,
      status: 'queued',
    }));

    setUploads((prev) => [...tasks, ...prev].slice(0, 20));
    await Promise.all(tasks.map((t) => uploadSingleFile(t)));
    await loadWorkspace();
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    try {
      await api.cloud.createFolder({
        name: newFolderName.trim(),
        parentId: activeFolderId || null,
        galleryId: activeGalleryId || null,
      });
      toast('Folder created', { variant: 'success' });
      setNewFolderName('');
      setFolderModalOpen(false);
      await loadWorkspace();
    } catch (err) {
      toast('Could not create folder', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renameTarget || !renameTarget.name.trim()) return;
    try {
      if (renameTarget.type === 'photo') {
        await api.photos.rename(renameTarget.id, { filename: renameTarget.name.trim() });
      } else {
        await api.cloud.renameFolder(renameTarget.id, renameTarget.name.trim());
      }
      toast('Renamed successfully', { variant: 'success' });
      setRenameTarget(null);
      await loadWorkspace();
    } catch (err) {
      toast('Rename failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleDeleteFolder = async (id: string) => {
    try {
      await api.cloud.deleteFolder(id);
      if (activeFolderId === id) setActiveFolderId('');
      toast('Folder deleted', { variant: 'success' });
      await loadWorkspace();
    } catch (err) {
      toast('Could not delete folder', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleDeletePhoto = async (id: string) => {
    try {
      await api.photos.delete(id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      toast('Photo deleted', { variant: 'success' });
      await loadWorkspace();
    } catch (err) {
      toast('Delete failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    try {
      await api.photos.bulkDelete(Array.from(selectedIds));
      toast(`Deleted ${selectedIds.size} photo(s)`, { variant: 'success' });
      setSelectedIds(new Set());
      await loadWorkspace();
    } catch (err) {
      toast('Bulk delete failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleZipDownload = async (ids?: string[]) => {
    const targetIds = ids ?? Array.from(selectedIds);
    if (targetIds.length === 0) return;
    try {
      toast('Preparing ZIP archive…', { variant: 'info' });
      await api.photos.downloadZip(targetIds, activeGalleryId || undefined);
      toast('ZIP download started', { variant: 'success' });
    } catch (err) {
      toast('ZIP export failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === filteredPhotos.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredPhotos.map((p) => p.id || p._id || '')));
    }
  };

  const activeLightboxPhoto = lightboxIndex !== null ? filteredPhotos[lightboxIndex] : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Cloud Photo Manager</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Resumable Cloudflare R2 uploads, folders, RAW support, lightbox &amp; ZIP export.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFolderModalOpen(true)}
            className="btn-secondary py-2 px-3.5 text-xs"
          >
            <FolderPlus className="w-4 h-4" />
            New Folder
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-primary py-2 px-4 text-xs"
          >
            <UploadCloud className="w-4 h-4" />
            Upload Photos
          </button>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/*,.cr2,.cr3,.nef,.arw,.dng,.raf,.orf,.rw2"
            onChange={(e) => e.target.files && void enqueueFiles(e.target.files)}
            className="hidden"
          />
        </div>
      </div>

      {/* Drag & Drop Upload Zone */}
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
          'glass-panel p-6 border-2 border-dashed transition-all text-center',
          dragOver ? 'border-[#F59E0B] bg-[#F59E0B]/10' : 'border-white/15 hover:border-white/30'
        )}
      >
        <UploadCloud className="w-8 h-8 text-[#F59E0B] mx-auto mb-2" />
        <p className="text-sm font-semibold">
          Drag &amp; drop JPG, PNG, or RAW files here, or{' '}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="text-[#F59E0B] underline"
          >
            browse computer
          </button>
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-xs text-[#94A3B8]">
          <span>Supports JPG / JPEG / PNG / CR2 / CR3 / NEF / ARW / DNG</span>
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#60A5FA]">
            <input
              type="checkbox"
              checked={forceResumable}
              onChange={(e) => setForceResumable(e.target.checked)}
              className="rounded border-white/20 bg-[#080B14]"
            />
            Force chunked resumable upload (default auto &ge; 10 MB)
          </label>
        </div>
      </div>

      {/* Active Upload Progress List */}
      {uploads.length > 0 && (
        <div className="glass-panel p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-[#F59E0B]">
              Upload Queue ({uploads.length})
            </span>
            <button
              type="button"
              onClick={() => setUploads([])}
              className="text-xs text-[#94A3B8] hover:text-[#F8FAFC]"
            >
              Clear completed
            </button>
          </div>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {uploads.map((task) => (
              <div
                key={task.localId}
                className="rounded-xl bg-[#080B14]/75 border border-white/10 p-3 flex items-center gap-3"
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium truncate">
                      {task.filename}{' '}
                      {task.isMultipart && (
                        <span className="text-[10px] font-mono text-[#60A5FA] ml-1">[Resumable]</span>
                      )}
                    </span>
                    <span className="font-mono text-[#94A3B8] ml-2">
                      {formatBytes(task.sizeBytes)} • {task.progress}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={cn(
                        'h-full transition-all duration-200',
                        task.status === 'error'
                          ? 'bg-rose-500'
                          : task.status === 'completed'
                          ? 'bg-emerald-400'
                          : 'bg-[#F59E0B]'
                      )}
                      style={{ width: `${task.progress}%` }}
                    />
                  </div>
                  {task.error && <p className="text-[11px] text-rose-400 mt-1">{task.error}</p>}
                </div>
                {task.status === 'error' && (
                  <button
                    type="button"
                    onClick={() => void uploadSingleFile(task)}
                    className="btn-secondary py-1 px-2.5 text-xs"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Retry
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Workspace Split: Folders Sidebar + Photos Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Folders & Gallery Filter */}
        <div className="glass-panel p-4 space-y-4 h-fit">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#94A3B8] mb-2">
              Filter by Gallery
            </label>
            <select
              value={activeGalleryId}
              onChange={(e) => setActiveGalleryId(e.target.value)}
              className="input-field text-xs"
            >
              <option value="">All Studio Photos</option>
              {galleries.map((g) => (
                <option key={g.id || g._id} value={g.id || g._id}>
                  {g.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-[#94A3B8]">
                Folders &amp; Albums
              </span>
              <button
                type="button"
                onClick={() => setFolderModalOpen(true)}
                className="inline-flex items-center gap-1 text-xs text-[#F59E0B] hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => setActiveFolderId('')}
                className={cn(
                  'w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors',
                  activeFolderId === ''
                    ? 'bg-[#F59E0B]/15 text-[#FBBF24]'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5'
                )}
              >
                <Folder className="w-4 h-4" />
                <span>All Folders</span>
              </button>
              {folders.map((f) => {
                const fid = f.id || f._id || '';
                return (
                  <div
                    key={fid}
                    className={cn(
                      'group flex items-center justify-between px-3 py-2 rounded-lg text-xs transition-colors',
                      activeFolderId === fid
                        ? 'bg-[#F59E0B]/15 text-[#FBBF24]'
                        : 'text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/5'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveFolderId(fid)}
                      className="flex items-center gap-2 flex-1 min-w-0 text-left"
                    >
                      <Folder className="w-4 h-4 shrink-0" />
                      <span className="truncate">{f.name}</span>
                    </button>
                    <div className="hidden group-hover:flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setRenameTarget({ type: 'folder', id: fid, name: f.name })}
                        className="p-1 hover:text-[#F8FAFC]"
                        aria-label="Rename folder"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteFolder(fid)}
                        className="p-1 hover:text-rose-400"
                        aria-label="Delete folder"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Main Photo Grid */}
        <div className="lg:col-span-3 space-y-4">
          {/* Toolbar */}
          <div className="glass-panel p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search filenames…"
                  className="input-field pl-9 py-2 text-xs"
                />
              </div>

              <select
                value={fileTypeFilter}
                onChange={(e) => setFileTypeFilter(e.target.value as typeof fileTypeFilter)}
                className="input-field w-auto py-2 text-xs"
              >
                <option value="all">All Types</option>
                <option value="jpg">JPG / JPEG</option>
                <option value="png">PNG</option>
                <option value="raw">RAW</option>
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="input-field w-auto py-2 text-xs"
              >
                <option value="newest">Newest First</option>
                <option value="oldest">Oldest First</option>
                <option value="name_asc">Name A–Z</option>
                <option value="name_desc">Name Z–A</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                {selectedIds.size > 0 && selectedIds.size === filteredPhotos.length ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#F59E0B]" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
                Select All
              </button>

              {selectedIds.size > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleZipDownload()}
                    className="btn-primary py-1.5 px-3 text-xs"
                  >
                    <FileArchive className="w-3.5 h-3.5" />
                    ZIP ({selectedIds.size})
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBulkDelete()}
                    className="btn-secondary py-1.5 px-3 text-xs text-rose-300 border-rose-500/30 hover:bg-rose-500/15"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Photo Cards */}
          {loading ? (
            <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">
              Loading cloud photos…
            </div>
          ) : filteredPhotos.length === 0 ? (
            <div className="glass-panel p-12 text-center space-y-2">
              <ImageIcon className="w-10 h-10 text-[#94A3B8]/50 mx-auto" />
              <p className="text-sm font-semibold">No photos found</p>
              <p className="text-xs text-[#94A3B8]">
                Upload JPG, PNG, or RAW frames above or adjust your active filters.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredPhotos.map((photo, idx) => {
                const pid = photo.id || photo._id || '';
                const isSelected = selectedIds.has(pid);
                const imgSrc = photo.thumbnailUrl || photo.url || photoUrls[pid];
                const rawBadge = photo.isRaw || isRawFilename(photo.filename);

                return (
                  <div
                    key={pid}
                    className={cn(
                      'glass-panel overflow-hidden group transition-all',
                      isSelected && 'border-[#F59E0B] ring-2 ring-[#F59E0B]/30'
                    )}
                  >
                    <div
                      onClick={() => setLightboxIndex(idx)}
                      className="relative aspect-[4/3] bg-[#080B14] cursor-pointer overflow-hidden flex items-center justify-center"
                    >
                      {imgSrc && !rawBadge ? (
                        <img
                          src={imgSrc}
                          alt={photo.filename}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          loading="lazy"
                        />
                      ) : (
                        <div className="text-center px-3">
                          <ImageIcon className="w-8 h-8 text-[#94A3B8]/60 mx-auto" />
                          {rawBadge && (
                            <span className="mt-1.5 inline-block px-2 py-0.5 rounded bg-[#3B82F6]/20 text-[#60A5FA] font-mono text-[10px]">
                              RAW MASTER
                            </span>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelect(pid);
                        }}
                        className={cn(
                          'absolute top-2 left-2 p-1.5 rounded-lg backdrop-blur-md border transition-all',
                          isSelected
                            ? 'bg-[#F59E0B] text-[#080B14] border-[#F59E0B]'
                            : 'bg-black/50 text-white border-white/20 opacity-0 group-hover:opacity-100'
                        )}
                        aria-label="Select photo"
                      >
                        {isSelected ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    <div className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold truncate" title={photo.filename}>
                          {photo.filename}
                        </p>
                        <p className="text-[10px] font-mono text-[#94A3B8]">
                          {formatBytes(photo.sizeBytes)} • {formatDate(photo.createdAt)}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setRenameTarget({ type: 'photo', id: pid, name: photo.filename })}
                          className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                          title="Rename"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleZipDownload([pid])}
                          className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F59E0B] hover:bg-white/10"
                          title="Download"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeletePhoto(pid)}
                          className="p-1.5 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                          title="Delete"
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
      </div>

      {/* Create Folder Modal */}
      <Modal
        open={folderModalOpen}
        onClose={() => setFolderModalOpen(false)}
        title="Create Studio Folder"
        size="sm"
      >
        <form onSubmit={handleCreateFolder} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Folder Name</label>
            <input
              type="text"
              required
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="Haldi Ceremony / RAW Selects"
              className="input-field"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setFolderModalOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" className="btn-primary text-xs">
              Create Folder
            </button>
          </div>
        </form>
      </Modal>

      {/* Rename Modal */}
      <Modal
        open={Boolean(renameTarget)}
        onClose={() => setRenameTarget(null)}
        title={renameTarget?.type === 'photo' ? 'Rename Photo' : 'Rename Folder'}
        size="sm"
      >
        {renameTarget && (
          <form onSubmit={handleRenameSubmit} className="space-y-4">
            <input
              type="text"
              required
              autoFocus
              value={renameTarget.name}
              onChange={(e) => setRenameTarget({ ...renameTarget, name: e.target.value })}
              className="input-field"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRenameTarget(null)} className="btn-secondary text-xs">
                Cancel
              </button>
              <button type="submit" className="btn-primary text-xs">
                Save Name
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Lightbox Modal */}
      {activeLightboxPhoto && lightboxIndex !== null && (
        <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col">
          <div className="h-14 px-4 sm:px-6 flex items-center justify-between border-b border-white/10">
            <div>
              <p className="text-sm font-semibold">{activeLightboxPhoto.filename}</p>
              <p className="text-[11px] font-mono text-[#94A3B8]">
                {formatBytes(activeLightboxPhoto.sizeBytes)} • {activeLightboxPhoto.mimeType}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleZipDownload([activeLightboxPhoto.id || activeLightboxPhoto._id || ''])}
                className="btn-secondary py-1.5 px-3 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
              <button
                type="button"
                onClick={() => setLightboxIndex(null)}
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                aria-label="Close lightbox"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="flex-1 relative flex items-center justify-center p-4 overflow-hidden">
            <button
              type="button"
              disabled={lightboxIndex === 0}
              onClick={() => setLightboxIndex((i) => (i !== null && i > 0 ? i - 1 : i))}
              className="absolute left-4 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30 hover:bg-white/10"
              aria-label="Previous photo"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <img
              src={
                activeLightboxPhoto.url ||
                activeLightboxPhoto.thumbnailUrl ||
                photoUrls[activeLightboxPhoto.id || activeLightboxPhoto._id || ''] ||
                `/api/photos/${activeLightboxPhoto.id || activeLightboxPhoto._id}/file`
              }
              alt={activeLightboxPhoto.filename}
              className="max-h-full max-w-full object-contain rounded-lg"
            />

            <button
              type="button"
              disabled={lightboxIndex >= filteredPhotos.length - 1}
              onClick={() =>
                setLightboxIndex((i) => (i !== null && i < filteredPhotos.length - 1 ? i + 1 : i))
              }
              className="absolute right-4 p-3 rounded-full bg-black/60 border border-white/15 text-white disabled:opacity-30 hover:bg-white/10"
              aria-label="Next photo"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
