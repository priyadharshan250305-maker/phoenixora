import React, { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  Copy,
  Edit3,
  ExternalLink,
  FileArchive,
  Send,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import {
  getTransferUploadSnapshot,
  startBackgroundFileTransfer,
  subscribeTransferUpload,
} from '@/lib/transferManager';
import { formatBytes, formatDate } from '@/lib/constants';
import { useToast } from '@/context/ToastContext';
import { FileTransferRecord } from '@/types';
import { Modal } from '@/components/ui/Modal';
import { StatusBadge } from '@/components/ui/StatusBadge';

const MAX_10GB_BYTES = 10 * 1024 * 1024 * 1024;

export const FileTransferPage: React.FC = () => {
  const { toast } = useToast();
  const [transfers, setTransfers] = useState<FileTransferRecord[]>(
    () => getStudioCache<FileTransferRecord[]>(STUDIO_CACHE_KEYS.transfers) ?? []
  );
  const [maxBytes, setMaxBytes] = useState<number>(
    () => getStudioCache<number>(STUDIO_CACHE_KEYS.transferMaxBytes) ?? MAX_10GB_BYTES
  );
  const [loading, setLoading] = useState(
    () => getStudioCache<FileTransferRecord[]>(STUDIO_CACHE_KEYS.transfers) === undefined
  );

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [password, setPassword] = useState('');

  const uploadState = useSyncExternalStore(subscribeTransferUpload, getTransferUploadSnapshot);
  const uploading = uploadState.uploading;
  const progressPct = uploadState.progressPct;

  const [editingTransfer, setEditingTransfer] = useState<FileTransferRecord | null>(null);
  const [editSaving, setEditSaving] = useState(false);
  const [editForm, setEditForm] = useState({
    title: '',
    recipientEmail: '',
    expiresInDays: 7,
    password: '',
    clearPassword: false,
    message: '',
  });

  const loadTransfers = useCallback(async () => {
    const hasCached = getStudioCache<FileTransferRecord[]>(STUDIO_CACHE_KEYS.transfers) !== undefined;
    if (!hasCached) setLoading(true);
    try {
      const res = await api.transfers.list();
      const list = res.transfers || [];
      setStudioCache(STUDIO_CACHE_KEYS.transfers, list);
      setTransfers(list);
      if (res.maxTransferBytes) {
        setStudioCache(STUDIO_CACHE_KEYS.transferMaxBytes, res.maxTransferBytes);
        setMaxBytes(res.maxTransferBytes);
      }
    } catch (err) {
      if (!hasCached) {
        toast('Could not load file transfers', {
          description: err instanceof Error ? err.message : 'Error',
          variant: 'error',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

  useEffect(() => {
    if (!uploadState.uploading && uploadState.lastCompletedShareUrl) {
      const cached = getStudioCache<FileTransferRecord[]>(STUDIO_CACHE_KEYS.transfers);
      if (cached) setTransfers(cached);
    }
  }, [uploadState.uploading, uploadState.lastCompletedShareUrl]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      toast('Select a file to transfer', { variant: 'error' });
      return;
    }
    if (file.size > maxBytes) {
      toast(`File exceeds ${formatBytes(maxBytes)} transfer limit`, { variant: 'error' });
      return;
    }

    await startBackgroundFileTransfer({
      file,
      title,
      message,
      recipientEmail,
      expiresInDays,
      password,
      onSuccess: async (shareUrl) => {
        const fullLink = `${window.location.origin}${shareUrl}`;
        await navigator.clipboard?.writeText(fullLink).catch(() => {});
        toast('Transfer ready! Link copied to clipboard.', { variant: 'success' });
        setFile(null);
        setTitle('');
        setMessage('');
        setRecipientEmail('');
        setPassword('');
        await loadTransfers();
      },
      onError: (errMsg) => {
        toast('File transfer failed', {
          description: errMsg,
          variant: 'error',
        });
      },
    });
  };

  const copyShareLink = async (shareUrl: string) => {
    const full = `${window.location.origin}${shareUrl}`;
    await navigator.clipboard?.writeText(full).catch(() => {});
    toast('Share link copied', { variant: 'success' });
  };

  const openEditTransfer = (t: FileTransferRecord) => {
    const msLeft = new Date(t.expiresAt).getTime() - Date.now();
    const daysLeft = Math.max(1, Math.min(30, Math.round(msLeft / (24 * 60 * 60 * 1000)) || 7));
    setEditingTransfer(t);
    setEditForm({
      title: t.title || '',
      recipientEmail: t.recipientEmail || '',
      expiresInDays: daysLeft,
      password: '',
      clearPassword: false,
      message: t.message || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTransfer) return;
    if (!editForm.title.trim()) {
      toast('Title is required', { variant: 'error' });
      return;
    }
    if (!editForm.clearPassword && editForm.password.trim() && editForm.password.trim().length < 4) {
      toast('Password must be at least 4 characters', { variant: 'error' });
      return;
    }

    setEditSaving(true);
    try {
      const res = await api.transfers.update(editingTransfer.id, {
        title: editForm.title.trim(),
        recipientEmail: editForm.recipientEmail.trim() || null,
        expiresInDays: editForm.expiresInDays,
        message: editForm.message.trim() || null,
        ...(editForm.clearPassword
          ? { clearPassword: true }
          : editForm.password.trim()
            ? { password: editForm.password.trim() }
            : {}),
      });
      const updated = transfers.map((item) =>
        item.id === editingTransfer.id ? { ...item, ...res.transfer } : item
      );
      setStudioCache(STUDIO_CACHE_KEYS.transfers, updated);
      setTransfers(updated);
      setEditingTransfer(null);
      toast('Transfer updated', { variant: 'success' });
    } catch (err) {
      toast('Could not update transfer', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setEditSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.transfers.remove(id);
      const next = transfers.filter((item) => item.id !== id);
      setStudioCache(STUDIO_CACHE_KEYS.transfers, next);
      setTransfers(next);
      toast('Transfer deleted and storage reclaimed', { variant: 'info' });
    } catch (err) {
      toast('Could not delete transfer', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold">
          File Transfer (Up to {formatBytes(maxBytes)})
        </h1>
        <p className="text-sm text-[#94A3B8] mt-1">
          Send large ZIPs, RAW archives, and videos up to {formatBytes(maxBytes)} on your current plan via encrypted shareable links.
        </p>
      </div>

      {/* Upload Form */}
      <form onSubmit={handleUpload} className="glass-panel p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              Select File (Max {formatBytes(maxBytes)})
            </label>
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-white/15 hover:border-[#F59E0B]/60 rounded-xl p-6 cursor-pointer bg-[#080B14]/50 transition-colors">
              <UploadCloud className="w-8 h-8 text-[#F59E0B] mb-2" />
              <span className="text-sm font-semibold text-[#F8FAFC]">
                {file ? file.name : 'Choose a file or archive (ZIP, MP4, RAW, PDF...)'}
              </span>
              <span className="text-xs text-[#94A3B8] mt-1">
                {file ? formatBytes(file.size) : `Chunked multipart upload up to ${formatBytes(maxBytes)}`}
              </span>
              <input
                type="file"
                className="hidden"
                disabled={uploading}
                onChange={(e) => {
                  const chosen = e.target.files?.[0] || null;
                  setFile(chosen);
                  if (chosen && !title) setTitle(chosen.name);
                }}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Transfer Title</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Wedding Final Deliverables.zip"
              className="input-field"
              disabled={uploading}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              Recipient Email (Optional)
            </label>
            <input
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="client@example.com"
              className="input-field"
              disabled={uploading}
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Link Expiry</label>
            <select
              value={expiresInDays}
              onChange={(e) => setExpiresInDays(Number(e.target.value))}
              className="input-field"
              disabled={uploading}
            >
              <option value={3}>3 Days</option>
              <option value={7}>7 Days</option>
              <option value={14}>14 Days</option>
              <option value={30}>30 Days</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              Download Password (Optional)
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Min 4 characters"
              className="input-field"
              disabled={uploading}
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              Note for Recipient (Optional)
            </label>
            <textarea
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Here are your high-resolution master files."
              className="input-field"
              disabled={uploading}
            />
          </div>
        </div>

        {uploading && (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-[#94A3B8]">
              <span>
                Uploading {uploadState.filename || 'file'} to cloud transfer storage…
              </span>
              <span className="font-mono text-[#F59E0B]">{progressPct}%</span>
            </div>
            <div className="h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#F59E0B] to-[#3B82F6] transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button type="submit" disabled={uploading || !file} className="btn-primary text-xs">
            <Send className="w-4 h-4" />
            {uploading ? `Uploading (${progressPct}%)…` : 'Upload & Generate Share Link'}
          </button>
        </div>
      </form>

      {/* Transfers List */}
      <div className="glass-panel overflow-hidden">
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-bold">Recent File Transfers</h2>
          <span className="text-xs text-[#94A3B8]">{transfers.length} transfers</span>
        </div>

        {loading ? (
          <p className="p-8 text-center text-xs text-[#94A3B8]">Loading transfers…</p>
        ) : transfers.length === 0 ? (
          <p className="p-8 text-center text-xs text-[#94A3B8]">
            No file transfers yet. Upload a file above to generate a shareable download link.
          </p>
        ) : (
          <div className="divide-y divide-white/5">
            {transfers.map((t) => (
              <div
                key={t.id}
                className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-white/[0.02]"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <FileArchive className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-sm font-bold truncate">{t.title}</p>
                      <StatusBadge status={t.isExpired ? 'expired' : t.uploadStatus === 'completed' ? 'active' : t.uploadStatus} />
                    </div>
                    <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
                      {t.originalFilename} • {formatBytes(t.fileSizeBytes)} • Downloads: {t.downloadCount} • Expires{' '}
                      {formatDate(t.expiresAt)}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {t.uploadStatus === 'completed' && !t.isExpired && (
                    <>
                      <button
                        type="button"
                        onClick={() => void copyShareLink(t.shareUrl)}
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        Copy Link
                      </button>
                      <a
                        href={t.shareUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-secondary py-1.5 px-3 text-xs"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditTransfer(t)}
                    className="btn-secondary py-1.5 px-3 text-xs"
                    title="Edit transfer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(t.id)}
                    className="btn-secondary py-1.5 px-3 text-xs text-rose-300 border-rose-500/30 hover:bg-rose-500/10"
                    title="Delete transfer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Edit Transfer Modal */}
      <Modal
        open={Boolean(editingTransfer)}
        onClose={() => !editSaving && setEditingTransfer(null)}
        title="Edit File Transfer"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Transfer Title</label>
            <input
              type="text"
              required
              value={editForm.title}
              onChange={(e) => setEditForm((f) => ({ ...f, title: e.target.value }))}
              className="input-field"
              disabled={editSaving}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Recipient Email (Optional)
              </label>
              <input
                type="email"
                value={editForm.recipientEmail}
                onChange={(e) => setEditForm((f) => ({ ...f, recipientEmail: e.target.value }))}
                placeholder="client@example.com"
                className="input-field"
                disabled={editSaving}
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Extend / Set Expiry (from today)
              </label>
              <select
                value={editForm.expiresInDays}
                onChange={(e) => setEditForm((f) => ({ ...f, expiresInDays: Number(e.target.value) }))}
                className="input-field"
                disabled={editSaving}
              >
                <option value={3}>3 Days</option>
                <option value={7}>7 Days</option>
                <option value={14}>14 Days</option>
                <option value={30}>30 Days</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              New Download Password (Leave blank to keep existing)
            </label>
            <input
              type="password"
              value={editForm.password}
              onChange={(e) =>
                setEditForm((f) => ({ ...f, password: e.target.value, clearPassword: false }))
              }
              placeholder="Min 4 characters"
              className="input-field"
              disabled={editSaving || editForm.clearPassword}
            />
            <label className="mt-2 inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
              <input
                type="checkbox"
                checked={editForm.clearPassword}
                onChange={(e) =>
                  setEditForm((f) => ({
                    ...f,
                    clearPassword: e.target.checked,
                    password: e.target.checked ? '' : f.password,
                  }))
                }
                disabled={editSaving}
              />
              Remove password protection
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
              Note for Recipient (Optional)
            </label>
            <textarea
              rows={2}
              value={editForm.message}
              onChange={(e) => setEditForm((f) => ({ ...f, message: e.target.value }))}
              className="input-field"
              disabled={editSaving}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditingTransfer(null)}
              disabled={editSaving}
              className="btn-secondary text-xs"
            >
              Cancel
            </button>
            <button type="submit" disabled={editSaving} className="btn-primary text-xs">
              {editSaving ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
