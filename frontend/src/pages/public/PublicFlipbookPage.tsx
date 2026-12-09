import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Lock,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';
import { api } from '@/lib/api';
import { PublicFlipbookPageItem, PublicFlipbookPayload } from '@/types';

export const PublicFlipbookPage: React.FC = () => {
  const { shareToken = '' } = useParams<{ shareToken: string }>();
  const containerRef = useRef<HTMLDivElement>(null);

  const [flipbook, setFlipbook] = useState<PublicFlipbookPayload | null>(null);
  const [pages, setPages] = useState<PublicFlipbookPageItem[]>([]);
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState('');

  // Spread index: 0 = cover, 1..N = two-page spreads (0-1, 2-3, ...), last = back cover
  const [spreadIndex, setSpreadIndex] = useState(0);
  const [flipping, setFlipping] = useState<'next' | 'prev' | null>(null);
  const [zoom, setZoom] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.publicFlipbooks
      .get(shareToken)
      .then((res) => {
        if (!active) return;
        setFlipbook(res.flipbook);
        setLocked(res.flipbook.requiresPassword);
        setPages(res.flipbook.pages || []);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Flipbook not found');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [shareToken]);

  const totalSpreads = Math.ceil(pages.length / 2);
  const maxIndex = totalSpreads + 1; // 0 = cover, 1..totalSpreads = photo spreads, maxIndex = back cover

  const goNext = useCallback(() => {
    if (spreadIndex >= maxIndex || flipping) return;
    setFlipping('next');
    window.setTimeout(() => {
      setSpreadIndex((i) => Math.min(maxIndex, i + 1));
      setFlipping(null);
    }, 240);
  }, [spreadIndex, maxIndex, flipping]);

  const goPrev = useCallback(() => {
    if (spreadIndex <= 0 || flipping) return;
    setFlipping('prev');
    window.setTimeout(() => {
      setSpreadIndex((i) => Math.max(0, i - 1));
      setFlipping(null);
    }, 240);
  }, [spreadIndex, flipping]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (locked) return;
      if (e.key === 'ArrowRight') goNext();
      if (e.key === 'ArrowLeft') goPrev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, goNext, goPrev]);

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      await containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      await document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setUnlocking(true);
    try {
      const res = await api.publicFlipbooks.unlock(shareToken, password);
      setPages(res.pages || []);
      setLocked(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect password');
    } finally {
      setUnlocking(false);
    }
  };

  const leftPage = spreadIndex >= 1 && spreadIndex <= totalSpreads ? pages[(spreadIndex - 1) * 2] : null;
  const rightPage = spreadIndex >= 1 && spreadIndex <= totalSpreads ? pages[(spreadIndex - 1) * 2 + 1] : null;

  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-[#080B14] bg-phoenix-glow text-[#F8FAFC] flex flex-col justify-between p-4 sm:p-6"
    >
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/" className="shrink-0">
            <PhoenixLogo size="sm" />
          </Link>
          {flipbook && (
            <div className="border-l border-white/10 pl-3">
              <p className="text-[11px] uppercase tracking-wider text-[#F59E0B] font-bold">
                {flipbook.studioName}
              </p>
              <h1 className="text-sm sm:text-base font-bold truncate max-w-[260px] sm:max-w-md">
                {flipbook.title}
              </h1>
            </div>
          )}
        </div>

        {!loading && flipbook && !locked && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
              className="btn-secondary p-2"
              title="Zoom out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono text-[#94A3B8] w-12 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
              className="btn-secondary p-2"
              title="Zoom in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              className="btn-secondary p-2"
              title="Toggle fullscreen"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        )}
      </header>

      {/* Main Book Stage */}
      <main className="flex-1 flex items-center justify-center py-6">
        {loading ? (
          <p className="text-sm text-[#94A3B8]">Loading Digital Flipbook…</p>
        ) : !flipbook ? (
          <div className="glass-panel p-8 text-center max-w-md space-y-3">
            <AlertCircle className="w-8 h-8 text-rose-400 mx-auto" />
            <p className="text-sm font-semibold text-rose-200">{error || 'Flipbook unavailable'}</p>
          </div>
        ) : locked ? (
          <form onSubmit={handleUnlock} className="glass-panel p-6 sm:p-8 max-w-sm w-full space-y-4">
            <div className="flex items-center gap-2.5 text-[#F59E0B]">
              <Lock className="w-5 h-5" />
              <h2 className="text-base font-bold text-[#F8FAFC]">Password Protected Flipbook</h2>
            </div>
            {error && <p className="text-xs text-rose-300">{error}</p>}
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter album password"
              className="input-field"
            />
            <button type="submit" disabled={unlocking} className="btn-primary w-full justify-center">
              {unlocking ? 'Unlocking…' : 'Open Flipbook'}
            </button>
          </form>
        ) : (
          <div
            className="w-full max-w-5xl flex items-center justify-center gap-3 sm:gap-5 transition-transform duration-200"
            style={{ transform: `scale(${zoom})`, perspective: '1800px' }}
          >
            <button
              type="button"
              onClick={goPrev}
              disabled={spreadIndex <= 0}
              className="p-2.5 rounded-full bg-white/10 hover:bg-[#F59E0B] hover:text-[#080B14] disabled:opacity-30 transition-colors shrink-0"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>

            <div
              className="w-full max-w-4xl aspect-[16/10] rounded-2xl border border-white/15 bg-[#0F172A] shadow-2xl overflow-hidden transition-transform duration-300"
              style={{
                transformStyle: 'preserve-3d',
                transform:
                  flipping === 'next'
                    ? 'rotateY(-12deg)'
                    : flipping === 'prev'
                      ? 'rotateY(12deg)'
                      : 'rotateY(0deg)',
              }}
            >
              {spreadIndex === 0 ? (
                <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#0F172A] via-[#1E293B] to-[#080B14]">
                  <BookOpen className="w-12 h-12 text-[#F59E0B] mb-4" />
                  <p className="text-xs uppercase tracking-[0.25em] text-[#F59E0B] font-bold">
                    {flipbook.studioName}
                  </p>
                  <h2 className="mt-3 text-2xl sm:text-4xl font-extrabold">{flipbook.title}</h2>
                  {flipbook.subtitle && (
                    <p className="mt-2 text-sm text-[#94A3B8] max-w-md">{flipbook.subtitle}</p>
                  )}
                  <button
                    type="button"
                    onClick={goNext}
                    className="mt-8 btn-primary text-xs px-5 py-2.5"
                  >
                    Open Album ({pages.length} Pages)
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              ) : spreadIndex >= maxIndex ? (
                <div className="h-full w-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-[#080B14] to-[#111827]">
                  <p className="text-xs uppercase tracking-widest text-[#F59E0B] font-bold">The End</p>
                  <h2 className="mt-2 text-2xl font-extrabold">{flipbook.title}</h2>
                  <p className="mt-2 text-xs text-[#94A3B8]">Presented by {flipbook.studioName}</p>
                  <button
                    type="button"
                    onClick={() => setSpreadIndex(0)}
                    className="mt-6 btn-secondary text-xs"
                  >
                    Back to Cover
                  </button>
                </div>
              ) : (
                <div className="h-full w-full grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-white/10 bg-[#080B14]">
                  <div className="h-full w-full flex items-center justify-center p-3 sm:p-4 bg-black/30">
                    {leftPage && (
                      <img
                        src={leftPage.url}
                        alt={leftPage.title}
                        className="max-h-full max-w-full object-contain rounded-lg shadow-lg"
                      />
                    )}
                  </div>
                  <div className="h-full w-full flex items-center justify-center p-3 sm:p-4 bg-black/30">
                    {rightPage ? (
                      <img
                        src={rightPage.url}
                        alt={rightPage.title}
                        className="max-h-full max-w-full object-contain rounded-lg shadow-lg"
                      />
                    ) : (
                      <span className="text-xs text-[#64748B]">End of spread</span>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={goNext}
              disabled={spreadIndex >= maxIndex}
              className="p-2.5 rounded-full bg-white/10 hover:bg-[#F59E0B] hover:text-[#080B14] disabled:opacity-30 transition-colors shrink-0"
              aria-label="Next page"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        )}
      </main>

      {/* Footer Page Indicator */}
      {!loading && flipbook && !locked && (
        <footer className="max-w-4xl w-full mx-auto flex items-center justify-between text-xs text-[#94A3B8]">
          <span>Use ← / → arrow keys to turn pages</span>
          <span className="font-mono">
            {spreadIndex === 0
              ? 'Cover'
              : spreadIndex >= maxIndex
                ? 'Back Cover'
                : `Spread ${spreadIndex} / ${totalSpreads}`}
          </span>
        </footer>
      )}
    </div>
  );
};
