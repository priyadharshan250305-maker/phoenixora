import React, { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Calendar,
  Copy,
  Edit3,
  ExternalLink,
  Eye,
  FolderHeart,
  Heart,
  Image as ImageIcon,
  Lock,
  MessageSquare,
  Plus,
  Shield,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { useToast } from '@/context/ToastContext';
import { formatDate } from '@/lib/constants';
import {
  CrmClient,
  Gallery,
  GallerySelectionSummary,
  PhotoItem,
  StudioEvent,
} from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';

export const ClientGalleriesPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [galleries, setGalleries] = useState<Gallery[]>(
    () => getStudioCache<Gallery[]>(STUDIO_CACHE_KEYS.galleries) ?? []
  );
  const [clients, setClients] = useState<CrmClient[]>(
    () => getStudioCache<CrmClient[]>(STUDIO_CACHE_KEYS.clients) ?? []
  );
  const [activeEvents, setActiveEvents] = useState<StudioEvent[]>(
    () => getStudioCache<StudioEvent[]>(STUDIO_CACHE_KEYS.activeEvents) ?? []
  );
  const [loading, setLoading] = useState(
    () => getStudioCache<Gallery[]>(STUDIO_CACHE_KEYS.galleries) === undefined
  );

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Gallery | null>(null);
  const [editingPhotos, setEditingPhotos] = useState<PhotoItem[]>([]);
  const [titleEdited, setTitleEdited] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    title: '',
    description: '',
    clientId: '',
    clientName: '',
    clientEmail: '',
    clientPhone: '',
    eventType: '',
    eventDate: '',
    coverPhotoId: '',
    selectionLimit: '',
    password: '',
    isPasswordProtected: false,
    expiresAt: '',
    watermarkEnabled: false,
    allowDownload: true,
    status: 'published' as Gallery['status'],
  });

  const [selectionModalOpen, setSelectionModalOpen] = useState(false);
  const [selectionData, setSelectionData] = useState<GallerySelectionSummary | null>(null);
  const [selectionLoading, setSelectionLoading] = useState(false);

  const loadData = useCallback(async () => {
    const hasCached = getStudioCache<Gallery[]>(STUDIO_CACHE_KEYS.galleries) !== undefined;
    if (!hasCached) setLoading(true);
    // Fetch modal dropdown data in the background so the gallery list renders immediately.
    void api.crm
      .listClients()
      .then((cList) => {
        const normalized = Array.isArray(cList) ? cList : [];
        setStudioCache(STUDIO_CACHE_KEYS.clients, normalized);
        setClients(normalized);
      })
      .catch(() => {});
    void api.events
      .list({ status: 'active' })
      .then((evList) => {
        const normalized = Array.isArray(evList) ? evList : [];
        setStudioCache(STUDIO_CACHE_KEYS.activeEvents, normalized);
        setActiveEvents(normalized);
      })
      .catch(() => {});

    try {
      const gList = await api.galleries.list();
      const normalized = Array.isArray(gList) ? gList : [];
      setStudioCache(STUDIO_CACHE_KEYS.galleries, normalized);
      setGalleries(normalized);
    } catch (err) {
      if (!hasCached) {
        toast(err instanceof Error ? err.message : 'Failed to load galleries', { variant: 'error' });
        setGalleries([]);
      }
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    setEditing(null);
    setEditingPhotos([]);
    setTitleEdited(false);
    setForm({
      title: '',
      description: '',
      clientId: '',
      clientName: '',
      clientEmail: '',
      clientPhone: '',
      eventType: '',
      eventDate: '',
      coverPhotoId: '',
      selectionLimit: '',
      password: '',
      isPasswordProtected: false,
      expiresAt: '',
      watermarkEnabled: false,
      allowDownload: true,
      status: 'published',
    });
    setFormOpen(true);
  };

  const openEdit = (g: Gallery) => {
    const gid = g.id || g._id || '';
    setEditing(g);
    setEditingPhotos([]);
    setTitleEdited(true);
    setForm({
      title: g.title,
      description: g.description || '',
      clientId: g.clientId || '',
      clientName: g.clientName || '',
      clientEmail: g.clientEmail || '',
      clientPhone: g.clientPhone || '',
      eventType: g.eventType || '',
      eventDate: g.eventDate ? g.eventDate.slice(0, 10) : '',
      coverPhotoId: g.coverPhotoId || '',
      selectionLimit: g.selectionLimit !== null && g.selectionLimit !== undefined ? String(g.selectionLimit) : '',
      password: '',
      isPasswordProtected: Boolean(g.isPasswordProtected),
      expiresAt: g.expiresAt ? g.expiresAt.slice(0, 10) : '',
      watermarkEnabled: Boolean(g.watermarkEnabled),
      allowDownload: g.allowDownload ?? true,
      status: g.status || 'published',
    });
    setFormOpen(true);

    if (gid) {
      api.galleries
        .getDetail(gid)
        .then((res) => setEditingPhotos(res.photos || []))
        .catch(() => setEditingPhotos([]));
    }
  };

  const buildAutoTitle = (clientName: string, eventType: string) =>
    [clientName.trim(), eventType.trim()].filter(Boolean).join(' — ');

  const updateFormWithAutoTitle = (patch: Partial<typeof form>) => {
    setForm((prev) => {
      const next = { ...prev, ...patch };
      if (!editing && !titleEdited) {
        next.title = buildAutoTitle(next.clientName, next.eventType);
      }
      return next;
    });
  };

  const handleCrmClientPick = (clientId: string) => {
    const matched = clients.find((c) => (c.id || c._id) === clientId);
    if (!matched) {
      setForm((prev) => ({ ...prev, clientId: '' }));
      return;
    }
    setForm((prev) => {
      const nextClientName = prev.clientName || matched.name || '';
      const nextEventType = prev.eventType || matched.eventType || '';
      return {
        ...prev,
        clientId,
        clientName: nextClientName,
        clientEmail: prev.clientEmail || matched.email || '',
        clientPhone: prev.clientPhone || matched.phone || '',
        eventType: nextEventType,
        ...(!editing && !titleEdited ? { title: buildAutoTitle(nextClientName, nextEventType) } : {}),
      };
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const parsedLimit = form.selectionLimit.trim() !== '' ? Number(form.selectionLimit) : null;
      if (parsedLimit !== null && (Number.isNaN(parsedLimit) || parsedLimit < 1)) {
        toast('Invalid selection limit', {
          description: 'Selection limit must be at least 1 or left blank for unlimited.',
          variant: 'error',
        });
        setSaving(false);
        return;
      }

      const payload: Partial<Gallery> & { password?: string } = {
        title: form.title.trim(),
        description: form.description.trim() || undefined,
        clientId: form.clientId || undefined,
        clientName: form.clientName.trim() || undefined,
        clientEmail: form.clientEmail.trim() || undefined,
        clientPhone: form.clientPhone.trim() || undefined,
        eventType: form.eventType.trim() || undefined,
        eventDate: form.eventDate || null,
        coverPhotoId: form.coverPhotoId || null,
        selectionLimit: parsedLimit,
        isPasswordProtected: form.isPasswordProtected,
        ...(form.isPasswordProtected && form.password.trim() ? { password: form.password.trim() } : {}),
        expiresAt: form.expiresAt || null,
        watermarkEnabled: form.watermarkEnabled,
        allowDownload: form.allowDownload,
        status: form.status,
      };

      if (editing) {
        await api.galleries.update(editing.id || editing._id || '', payload);
        toast('Gallery updated', { variant: 'success' });
        setFormOpen(false);
        await loadData();
      } else {
        const created = await api.galleries.create(payload);
        toast('Gallery created — ready to upload photos!', { variant: 'success' });
        setFormOpen(false);
        navigate(`/studio/galleries/${created.id}`);
      }
    } catch (err) {
      toast('Could not save gallery', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.galleries.delete(id);
      toast('Gallery deleted', { variant: 'success' });
      await loadData();
    } catch (err) {
      toast('Delete failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  const copyShareLink = (shareToken: string) => {
    const url = `${window.location.origin}/gallery/${shareToken}`;
    void navigator.clipboard?.writeText(url);
    toast('Share link copied', { description: url, variant: 'success' });
  };

  const inspectSelections = async (g: Gallery) => {
    setSelectionModalOpen(true);
    setSelectionLoading(true);
    try {
      const res = await api.galleries.selections(g.id || g._id || '');
      setSelectionData(res);
    } catch (err) {
      toast('Could not load client selections', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
      setSelectionData({ gallery: g, favorites: [], comments: [], submissions: [] });
    } finally {
      setSelectionLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold">Client Galleries</h1>
          <p className="text-sm text-[#94A3B8] mt-1">
            Create proofing galleries, upload shoot photos, manage client favorites, and export final ZIPs.
          </p>
        </div>
        <button type="button" onClick={openCreate} className="btn-primary py-2.5 px-4 text-xs self-start">
          <Plus className="w-4 h-4" />
          Create Gallery
        </button>
      </div>

      {loading ? (
        <div className="glass-panel p-12 text-center text-sm text-[#94A3B8]">Loading galleries…</div>
      ) : galleries.length === 0 ? (
        <div className="glass-panel p-12 text-center space-y-3">
          <FolderHeart className="w-10 h-10 text-[#F59E0B]/70 mx-auto" />
          <h2 className="text-lg font-bold">No client galleries yet</h2>
          <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
            Create a gallery, upload your shoot photos inside it, and share the `/gallery/:token` link with your client.
          </p>
          <button type="button" onClick={openCreate} className="btn-primary text-xs">
            Create First Gallery
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {galleries.map((g) => {
            const gid = g.id || g._id || '';
            const selStatus = g.selectionStatus || 'open';
            return (
              <div key={gid} className="glass-panel overflow-hidden flex flex-col justify-between">
                <div>
                  {/* Cover Banner */}
                  <Link
                    to={`/studio/galleries/${gid}`}
                    className="block relative h-36 bg-gradient-to-br from-[#131B2E] via-[#0B1120] to-[#080B14] border-b border-white/10 overflow-hidden group"
                  >
                    {g.coverUrl ? (
                      <img
                        src={g.coverUrl}
                        alt={g.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center text-[#94A3B8]/50 gap-1">
                        <ImageIcon className="w-7 h-7" />
                        <span className="text-[11px] font-mono">Open Gallery Workspace</span>
                      </div>
                    )}
                    <div className="absolute top-3 left-3 flex items-center gap-1.5">
                      <StatusBadge status={g.status || 'published'} />
                      <StatusBadge
                        status={selStatus === 'submitted' ? 'paid' : selStatus === 'reopened' ? 'pending' : 'confirmed'}
                        label={`Proofing: ${selStatus}`}
                      />
                    </div>
                  </Link>

                  <div className="p-5 space-y-3">
                    <div>
                      <Link
                        to={`/studio/galleries/${gid}`}
                        className="text-lg font-bold hover:text-[#F59E0B] transition-colors block truncate"
                      >
                        {g.title}
                      </Link>
                      <p className="text-xs text-[#94A3B8] truncate">
                        {g.clientName || 'Unassigned Client'}
                        {g.clientEmail ? ` • ${g.clientEmail}` : ''}
                      </p>
                      {(g.eventType || g.eventDate) && (
                        <p className="mt-1 text-[11px] text-[#60A5FA] flex items-center gap-1.5">
                          <Calendar className="w-3 h-3" />
                          <span>{g.eventType || 'Event'}</span>
                          {g.eventDate && <span>• {formatDate(g.eventDate)}</span>}
                        </p>
                      )}
                    </div>

                    {g.description && (
                      <p className="text-xs text-[#94A3B8] line-clamp-2">{g.description}</p>
                    )}

                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      {g.isPasswordProtected && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F59E0B]/15 text-[#FBBF24] border border-[#F59E0B]/30">
                          <Lock className="w-3 h-3" /> Locked
                        </span>
                      )}
                      {g.watermarkEnabled && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30">
                          <Shield className="w-3 h-3" /> Watermark
                        </span>
                      )}
                      {g.selectionLimit && (
                        <span className="px-2 py-0.5 rounded-md bg-white/5 text-[#94A3B8] border border-white/10 font-mono">
                          Limit: {g.selectionLimit}
                        </span>
                      )}
                      {g.submissionReference && (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-mono">
                          {g.submissionReference}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#080B14]/75 border border-white/10 p-3 text-center">
                      <div>
                        <p className="text-xs font-mono font-bold">{g.photoCount ?? 0}</p>
                        <p className="text-[10px] text-[#94A3B8]">Photos</p>
                      </div>
                      <div>
                        <p className="text-xs font-mono font-bold text-[#F59E0B]">
                          {g.selectionCount ?? 0}
                          {g.selectionLimit ? `/${g.selectionLimit}` : ''}
                        </p>
                        <p className="text-[10px] text-[#94A3B8]">Favorites</p>
                      </div>
                      <div>
                        <p className="text-xs font-mono font-bold text-[#60A5FA]">{g.viewCount ?? 0}</p>
                        <p className="text-[10px] text-[#94A3B8]">Views</p>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-5 pt-3 border-t border-white/10 space-y-2.5">
                  <Link
                    to={`/studio/galleries/${gid}`}
                    className="btn-primary w-full justify-center py-2 text-xs"
                  >
                    Open Gallery Workspace
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyShareLink(g.shareToken)}
                        className="btn-secondary py-1.5 px-2.5 text-xs"
                        title="Copy Share Link"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </button>
                      <Link
                        to={`/gallery/${g.shareToken}`}
                        target="_blank"
                        className="btn-secondary py-1.5 px-2.5 text-xs"
                        title="Open Client Portal"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Link>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void inspectSelections(g)}
                        className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F59E0B] hover:bg-white/10"
                        title="Quick Proofing Summary"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(g)}
                        className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/10"
                        title="Edit Gallery"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(gid)}
                        className="p-2 rounded-lg text-[#94A3B8] hover:text-rose-400 hover:bg-white/10"
                        title="Delete Gallery"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Gallery Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit Client Gallery' : 'Create Client Gallery'}
        subtitle="Configure client details, event metadata, selection limits, password protection, and watermark."
        size="lg"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Client Name</label>
              <input
                type="text"
                value={form.clientName}
                onChange={(e) => updateFormWithAutoTitle({ clientName: e.target.value })}
                placeholder="Aarav & Meera"
                className="input-field text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Event Name (from Active Events)</label>
              <select
                value={form.eventType}
                onChange={(e) => updateFormWithAutoTitle({ eventType: e.target.value })}
                className="input-field text-xs"
              >
                <option value="">Select event name…</option>
                {activeEvents.map((ev) => (
                  <option key={ev.id || ev._id} value={ev.eventName}>
                    {ev.eventName}
                  </option>
                ))}
                {form.eventType && !activeEvents.some((e) => e.eventName === form.eventType) && (
                  <option value={form.eventType}>{form.eventType}</option>
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Event Date</label>
              <input
                type="date"
                value={form.eventDate}
                onChange={(e) => setForm({ ...form, eventDate: e.target.value })}
                className="input-field text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Link CRM Client (Optional)</label>
              <select
                value={form.clientId}
                onChange={(e) => handleCrmClientPick(e.target.value)}
                className="input-field text-xs"
              >
                <option value="">Manual / No CRM client linked</option>
                {clients.map((c) => (
                  <option key={c.id || c._id} value={c.id || c._id}>
                    {c.name} ({c.email})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Gallery Title *</label>
              <input
                type="text"
                required
                value={form.title}
                onChange={(e) => {
                  const val = e.target.value;
                  setTitleEdited(val.trim().length > 0);
                  setForm({ ...form, title: val });
                }}
                placeholder="Aarav & Meera — Wedding"
                className="input-field"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Client Email</label>
              <input
                type="email"
                value={form.clientEmail}
                onChange={(e) => setForm({ ...form, clientEmail: e.target.value })}
                placeholder="client@example.com"
                className="input-field text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Client Phone (Optional)</label>
              <input
                type="text"
                value={form.clientPhone}
                onChange={(e) => setForm({ ...form, clientPhone: e.target.value })}
                placeholder="+91 98765 43210"
                className="input-field text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Client Selection Limit (Optional)
              </label>
              <input
                type="number"
                min={1}
                value={form.selectionLimit}
                onChange={(e) => setForm({ ...form, selectionLimit: e.target.value })}
                placeholder="e.g., 50 (leave empty for unlimited)"
                className="input-field text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Expiry Date</label>
              <input
                type="date"
                value={form.expiresAt}
                onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
                className="input-field text-xs"
              />
            </div>

            {editing && (
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Cover Photo</label>
                <select
                  value={form.coverPhotoId}
                  onChange={(e) => setForm({ ...form, coverPhotoId: e.target.value })}
                  className="input-field text-xs"
                >
                  <option value="">Auto / None selected</option>
                  {editingPhotos.map((p, idx) => (
                    <option key={p.id || p._id} value={p.id || p._id}>
                      #{String(idx + 1).padStart(3, '0')} — {p.filename}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as Gallery['status'] })}
                className="input-field text-xs"
              >
                <option value="published">Published</option>
                <option value="draft">Draft</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Description / Welcome Note</label>
            <textarea
              rows={2}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Select up to 60 favorites for your heirloom album."
              className="input-field resize-none text-xs"
            />
          </div>

          <div className="space-y-3 rounded-xl bg-[#080B14]/75 border border-white/10 p-4">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-xs font-medium text-[#F8FAFC]">Password Protection</span>
              <input
                type="checkbox"
                checked={form.isPasswordProtected}
                onChange={(e) => setForm({ ...form, isPasswordProtected: e.target.checked })}
                className="rounded border-white/20 bg-[#080B14]"
              />
            </label>

            {form.isPasswordProtected && (
              <input
                type="text"
                required={!editing?.isPasswordProtected}
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                placeholder={
                  editing?.isPasswordProtected
                    ? 'Enter new password to change (optional)'
                    : 'Set gallery access PIN/password'
                }
                className="input-field text-xs"
              />
            )}

            <label className="flex items-center justify-between cursor-pointer pt-1">
              <span className="text-xs font-medium text-[#F8FAFC]">Enable Watermark Overlay</span>
              <input
                type="checkbox"
                checked={form.watermarkEnabled}
                onChange={(e) => setForm({ ...form, watermarkEnabled: e.target.checked })}
                className="rounded border-white/20 bg-[#080B14]"
              />
            </label>

            <label className="flex items-center justify-between cursor-pointer pt-1">
              <span className="text-xs font-medium text-[#F8FAFC]">Allow Client ZIP Downloads</span>
              <input
                type="checkbox"
                checked={form.allowDownload}
                onChange={(e) => setForm({ ...form, allowDownload: e.target.checked })}
                className="rounded border-white/20 bg-[#080B14]"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setFormOpen(false)} className="btn-secondary text-xs">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="btn-primary text-xs">
              {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Gallery'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Client Selections & Comments Quick Summary Modal */}
      <Modal
        open={selectionModalOpen}
        onClose={() => setSelectionModalOpen(false)}
        title={selectionData ? `Client Proofing — ${selectionData.gallery.title}` : 'Client Proofing'}
        size="lg"
      >
        {selectionLoading ? (
          <p className="text-sm text-[#94A3B8] py-8 text-center">Loading client proofing activity…</p>
        ) : selectionData ? (
          <div className="space-y-6">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#F59E0B] mb-2 flex items-center gap-1.5">
                <Heart className="w-3.5 h-3.5" /> Favorited Frames ({selectionData.favorites.length})
              </h4>
              {selectionData.favorites.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No photos favorited yet.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {selectionData.favorites.map((fav, idx) => (
                    <div key={fav.id || idx} className="rounded-lg bg-[#080B14] border border-white/10 p-2.5 text-xs">
                      <p className="font-mono text-[#F8FAFC] truncate">
                        {fav.photo?.filename || fav.photoId}
                      </p>
                      {fav.clientName && <p className="text-[11px] text-[#94A3B8]">{fav.clientName}</p>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-[#60A5FA] mb-2 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" /> Client Comments ({selectionData.comments.length})
              </h4>
              {selectionData.comments.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No client comments yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectionData.comments.map((c) => (
                    <div key={c.id || c._id} className="rounded-xl bg-[#080B14] border border-white/10 p-3 text-xs">
                      <div className="flex justify-between text-[#94A3B8]">
                        <span className="font-semibold text-[#F8FAFC]">{c.authorName}</span>
                        <span>{formatDate(c.createdAt)}</span>
                      </div>
                      <p className="mt-1 text-[#94A3B8]">{c.text}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-400 mb-2">
                Submitted Final Selections ({selectionData.submissions.length})
              </h4>
              {selectionData.submissions.length === 0 ? (
                <p className="text-xs text-[#94A3B8]">No final selection lists submitted yet.</p>
              ) : (
                <div className="space-y-2">
                  {selectionData.submissions.map((sub, i) => (
                    <div key={sub.id || i} className="rounded-xl bg-[#080B14] border border-emerald-500/20 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-[#F8FAFC]">
                          {sub.clientName} ({sub.clientEmail})
                        </p>
                        {sub.submissionReference && (
                          <span className="font-mono text-[11px] text-emerald-300">{sub.submissionReference}</span>
                        )}
                      </div>
                      {sub.message && <p className="text-[#94A3B8] mt-1">{sub.message}</p>}
                      <p className="text-[11px] text-[#94A3B8] mt-1">Submitted {formatDate(sub.submittedAt)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
};
