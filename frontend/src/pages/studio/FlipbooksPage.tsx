import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Copy, ExternalLink, Eye, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/constants';
import { useToast } from '@/context/ToastContext';
import { FlipbookRecord, Gallery } from '@/types';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const FlipbooksPage: React.FC = () => {
  const { toast } = useToast();
  const [flipbooks, setFlipbooks] = useState<FlipbookRecord[]>([]);
  const [galleries, setGalleries] = useState<Gallery[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);

  const [galleryId, setGalleryId] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [password, setPassword] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [fbRes, galList] = await Promise.all([
        api.flipbooks.list(),
        api.galleries.list().catch(() => [] as Gallery[]),
      ]);
      setFlipbooks(fbRes.flipbooks || []);
      setGalleries(Array.isArray(galList) ? galList : []);
      if (Array.isArray(galList) && galList.length > 0 && !galleryId) {
        const firstId = galList[0].id || galList[0]._id || '';
        setGalleryId(firstId);
        if (!title) setTitle(`${galList[0].title} Album`);
      }
    } catch (err) {
      toast('Could not load flipbooks', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [galleryId, title, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    if (!galleryId) {
      toast('Select a client gallery first', { variant: 'error' });
      return;
    }
    if (!title.trim()) {
      toast('Enter a flipbook title', { variant: 'error' });
      return;
    }

    setCreating(true);
    try {
      const res = await api.flipbooks.create({
        title: title.trim(),
        subtitle: subtitle.trim() || undefined,
        galleryId,
        password: password.trim() || undefined,
        status: 'published',
      });
      const fullLink = `${window.location.origin}${res.flipbook.shareUrl}`;
      await navigator.clipboard?.writeText(fullLink).catch(() => {});
      toast('Digital Flipbook created! Link copied to clipboard.', { variant: 'success' });
      setSubtitle('');
      setPassword('');
      await loadData();
    } catch (err) {
      toast('Could not create flipbook', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  };

  const copyLink = async (shareUrl: string) => {
    const full = `${window.location.origin}${shareUrl}`;
    await navigator.clipboard?.writeText(full).catch(() => {});
    toast('Flipbook link copied', { variant: 'success' });
  };

  const toggleStatus = async (fb: FlipbookRecord) => {
    const next = fb.status === 'published' ? 'draft' : 'published';
    try {
      await api.flipbooks.update(fb.id, { status: next });
      toast(`Flipbook marked as ${next}`, { variant: 'info' });
      await loadData();
    } catch (err) {
      toast('Could not update flipbook', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.flipbooks.remove(id);
      toast('Flipbook deleted', { variant: 'info' });
      await loadData();
    } catch (err) {
      toast('Could not delete flipbook', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold">Digital Flipbooks</h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Turn any Client Gallery into an interactive 3D page-turning album with a shareable client link.
        </p>
      </div>

      <form onSubmit={handleCreate} className="glass-panel p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Source Client Gallery</label>
            <select
              value={galleryId}
              onChange={(e) => {
                const id = e.target.value;
                setGalleryId(id);
                const selected = galleries.find((g) => (g.id || g._id) === id);
                if (selected) setTitle(`${selected.title} Album`);
              }}
              className="input-field"
              disabled={creating}
            >
              {galleries.length === 0 ? (
                <option value="">No galleries found — create a gallery first</option>
              ) : (
                galleries.map((g) => {
                  const gid = g.id || g._id || '';
                  return (
                    <option key={gid} value={gid}>
                      {g.title} ({g.photoCount || 0} photos)
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Flipbook Title</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Aarav & Meera Wedding Album"
              className="input-field"
              disabled={creating}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Subtitle / Cover Note (Optional)</label>
            <input
              type="text"
              value={subtitle}
              onChange={(e) => setSubtitle(e.target.value)}
              placeholder="Captured by Priyadharshan's Studio"
              className="input-field"
              disabled={creating}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Access Password (Optional)</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 4 characters"
              className="input-field"
              disabled={creating}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating || galleries.length === 0}
            className="btn-primary text-xs"
          >
            <Plus className="w-4 h-4" />
            {creating ? 'Creating Flipbook…' : 'Create 3D Flipbook'}
          </button>
        </div>
      </form>

      <div className="glass-panel overflow-hidden">
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-bold">Your Flipbooks</h2>
          <span className="text-xs text-[#94A3B8]">{flipbooks.length} albums</span>
        </div>

        {loading ? (
          <p className="p-8 text-center text-xs text-[#94A3B8]">Loading flipbooks…</p>
        ) : flipbooks.length === 0 ? (
          <p className="p-8 text-center text-xs text-[#94A3B8]">
            No digital flipbooks yet. Select a gallery above to publish your first interactive album.
          </p>
        ) : (
          <div className="divide-y divide-white/5">
            {flipbooks.map((fb) => (
              <div
                key={fb.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <BookOpen className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold truncate">{fb.title}</p>
                      <StatusBadge status={fb.status} />
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-0.5">
                      {fb.pageCount} pages • {fb.viewCount} views • Created {formatDate(fb.createdAt)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void toggleStatus(fb)}
                    className="btn-secondary py-1.5 px-3 text-xs"
                  >
                    {fb.status === 'published' ? 'Unpublish' : 'Publish'}
                  </button>
                  {fb.status === 'published' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void copyLink(fb.shareUrl)}
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </button>
                      <a
                        href={fb.shareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-primary py-1.5 px-3 text-xs"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Open
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDelete(fb.id)}
                    className="btn-secondary py-1.5 px-3 text-xs text-rose-300 border-rose-500/30 hover:bg-rose-500/10"
                    title="Delete flipbook"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
