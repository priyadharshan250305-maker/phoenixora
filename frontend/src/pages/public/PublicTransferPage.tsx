import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertCircle, Download, FileArchive, Lock } from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { api } from '@/lib/api';
import { formatBytes, formatDate } from '@/lib/constants';
import { PublicTransferMeta } from '@/types';

export const PublicTransferPage: React.FC = () => {
  const { shareToken = '' } = useParams<{ shareToken: string }>();
  const [transfer, setTransfer] = useState<PublicTransferMeta | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [password, setPassword] = useState('');
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.publicTransfers
      .get(shareToken)
      .then((res) => {
        if (active) setTransfer(res.transfer);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Transfer link not found');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  const handleDownload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setDownloading(true);
    try {
      const res = await api.publicTransfers.download(shareToken, password || undefined);
      window.location.href = res.downloadUrl;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start download');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080B14] bg-phoenix-glow flex flex-col justify-center py-12 px-4 sm:px-6 text-[#F8FAFC]">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center mb-8">
        <Link to="/" className="inline-flex justify-center">
          <PhoenixLogo size="lg" showTagline />
        </Link>
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md glass-panel p-6 sm:p-8 border-white/15">
        {loading ? (
          <p className="text-center text-sm text-[#94A3B8]">Loading transfer…</p>
        ) : !transfer ? (
          <div className="text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
            <p className="text-sm font-semibold text-rose-200">{error || 'Transfer link unavailable'}</p>
          </div>
        ) : (
          <form onSubmit={handleDownload} className="space-y-5">
            <div className="flex items-start gap-3">
              <FileArchive className="w-7 h-7 text-[#F59E0B] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider text-[#F59E0B] font-bold">
                  {transfer.studioName}
                </p>
                <h1 className="text-xl font-extrabold break-words">{transfer.title}</h1>
                <p className="text-xs text-[#94A3B8] mt-1">
                  {transfer.originalFilename} • {formatBytes(transfer.fileSizeBytes)}
                </p>
              </div>
            </div>

            {transfer.message && (
              <div className="rounded-xl bg-[#080B14]/70 border border-white/10 p-3 text-xs text-[#CBD5E1]">
                {transfer.message}
              </div>
            )}

            <p className="text-xs text-[#94A3B8]">
              Expires on {formatDate(transfer.expiresAt)} • Downloaded {transfer.downloadCount} times
            </p>

            {error && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-300">
                {error}
              </div>
            )}

            {transfer.isExpired ? (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-xs text-rose-200 text-center">
                This transfer link has expired or reached its download limit.
              </div>
            ) : (
              <>
                {transfer.requiresPassword && (
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                      <Lock className="w-3.5 h-3.5 inline mr-1" />
                      Transfer Password
                    </label>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter password"
                      className="input-field"
                    />
                  </div>
                )}

                <button type="submit" disabled={downloading} className="btn-primary w-full justify-center py-3">
                  <Download className="w-4 h-4" />
                  {downloading ? 'Preparing Download…' : `Download (${formatBytes(transfer.fileSizeBytes)})`}
                </button>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
};
