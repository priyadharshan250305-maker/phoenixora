import React, { useCallback, useEffect, useState } from 'react';
import {
  Copy,
  ExternalLink,
  FileArchive,
  Send,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '@/lib/api';
import { formatBytes, formatDate } from '@/lib/constants';
import { useToast } from '@/context/ToastContext';
import { FileTransferRecord } from '@/types';
import { StatusBadge } from '@/components/ui/StatusBadge';

const MAX_10GB_BYTES = 10 * 1024 * 1024 * 1024;

export const FileTransferPage: React.FC = () => {
  const { toast } = useToast();
  const [transfers, setTransfers] = useState<FileTransferRecord[]>([]);
  const [maxBytes, setMaxBytes] = useState<number>(MAX_10GB_BYTES);
  const [loading, setLoading] = useState(true);

  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [expiresInDays, setExpiresInDays] = useState(7);
  const [password, setPassword] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const loadTransfers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.transfers.list();
      setTransfers(res.transfers || []);
      if (res.maxTransferBytes) setMaxBytes(res.maxTransferBytes);
    } catch (err) {
      toast('Could not load file transfers', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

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

    setUploading(true);
    setProgressPct(0);
    try {
      const init = await api.transfers.init({
        title: title.trim() || file.name,
        message: message.trim() || undefined,
        recipientEmail: recipientEmail.trim() || undefined,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        fileSizeBytes: file.size,
        expiresInDays,
        password: password.trim() || undefined,
      });

      const completedParts: Array<{ partNumber: number; etag?: string }> = [];

      if (init.multipart && init.parts && init.parts.length > 0) {
        const partSize = init.partSizeBytes;
        for (let i = 0; i < init.parts.length; i++) {
          const part = init.parts[i];
          const start = (part.partNumber - 1) * partSize;
          const end = Math.min(file.size, start + partSize);
          const chunk = file.slice(start, end);

          const putRes = await fetch(part.uploadUrl, {
            method: 'PUT',
            body: chunk,
            headers: { 'Content-Type': file.type || 'application/octet-stream' },
          });
          if (!putRes.ok) {
            throw new Error(`Chunk ${part.partNumber} upload failed (${putRes.status})`);
          }
          const etag = putRes.headers.get('etag') || undefined;
          completedParts.push({ partNumber: part.partNumber, etag });
          setProgressPct(Math.round(((i + 1) / init.parts.length) * 100));
        }
      } else if (init.uploadUrl) {
        const putRes = await fetch(init.uploadUrl, {
          method: 'PUT',
          body: file,
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
        });
        if (!putRes.ok) {
          throw new Error(`Upload failed (${putRes.status})`);
        }
        setProgressPct(100);
      }

      const done = await api.transfers.complete(
        init.transfer.id,
        completedParts.length > 0 ? completedParts : undefined
      );

      const fullLink = `${window.location.origin}${done.transfer.shareUrl}`;
      await navigator.clipboard?.writeText(fullLink).catch(() => {});
      toast('Transfer ready! Link copied to clipboard.', { variant: 'success' });

      setFile(null);
      setTitle('');
      setMessage('');
      setRecipientEmail('');
      setPassword('');
      setProgressPct(0);
      await loadTransfers();
    } catch (err) {
      toast('File transfer failed', {
        description: err instanceof Error ? err.message : 'Error',
        variant: 'error',
      });
    } finally {
      setUploading(false);
    }
  };

  const copyShareLink = async (shareUrl: string) => {
    const full = `${window.location.origin}${shareUrl}`;
    await navigator.clipboard?.writeText(full).catch(() => {});
    toast('Share link copied', { variant: 'success' });
  };

  const handleDelete = async (id: string) => {
    try {
      await api.transfers.remove(id);
      toast('Transfer deleted and storage reclaimed', { variant: 'info' });
      await loadTransfers();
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
              <span>Uploading to cloud transfer storage…</span>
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
    </div>
  );
};
