import React from 'react';
import { cn, formatBytes } from '@/lib/constants';

export interface BarDatum {
  label: string;
  primary: number;
  secondary?: number;
}

export const DualBarChart: React.FC<{
  data: BarDatum[];
  primaryLabel?: string;
  secondaryLabel?: string;
  height?: number;
  className?: string;
}> = ({ data, primaryLabel = 'Views', secondaryLabel = 'Selections', height = 190, className }) => {
  const safeData = data.length > 0 ? data : [{ label: 'No data', primary: 0, secondary: 0 }];
  const maxVal = Math.max(
    1,
    ...safeData.map((d) => Math.max(d.primary || 0, d.secondary || 0))
  );

  return (
    <div className={cn('w-full', className)}>
      <div className="flex items-center gap-4 mb-3 text-xs text-[#94A3B8]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm bg-[#F59E0B]" />
          {primaryLabel}
        </span>
        {secondaryLabel && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-[#3B82F6]" />
            {secondaryLabel}
          </span>
        )}
      </div>
      <div className="flex items-end justify-between gap-2 pt-4" style={{ height }}>
        {safeData.map((item) => {
          const pPct = Math.max(4, Math.round(((item.primary || 0) / maxVal) * 100));
          const sPct = item.secondary !== undefined ? Math.max(4, Math.round((item.secondary / maxVal) * 100)) : 0;
          return (
            <div key={item.label} className="flex-1 flex flex-col items-center gap-2 h-full justify-end min-w-0">
              <div className="w-full flex items-end justify-center gap-1 flex-1">
                <div
                  title={`${item.label} ${primaryLabel}: ${item.primary}`}
                  className="w-full max-w-[16px] rounded-t-md bg-gradient-to-t from-[#D97706] to-[#FBBF24] transition-all duration-500"
                  style={{ height: `${pPct}%` }}
                />
                {item.secondary !== undefined && (
                  <div
                    title={`${item.label} ${secondaryLabel}: ${item.secondary}`}
                    className="w-full max-w-[16px] rounded-t-md bg-gradient-to-t from-[#2563EB] to-[#60A5FA] transition-all duration-500"
                    style={{ height: `${sPct}%` }}
                  />
                )}
              </div>
              <span className="text-[11px] text-[#94A3B8] truncate max-w-full">{item.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const StorageDonutChart: React.FC<{
  usedBytes: number;
  limitBytes: number;
  size?: number;
}> = ({ usedBytes, limitBytes, size = 148 }) => {
  const safeLimit = Math.max(1, limitBytes);
  const pct = Math.min(100, Math.round((usedBytes / safeLimit) * 100));
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (pct / 100) * circumference;

  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth={strokeWidth}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={pct > 85 ? '#F43F5E' : '#F59E0B'}
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-700"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-2">
        <span className="text-xl font-extrabold text-[#F8FAFC]">{pct}%</span>
        <span className="text-[10px] text-[#94A3B8] mt-0.5">{formatBytes(usedBytes)}</span>
      </div>
    </div>
  );
};

export const AreaTrendChart: React.FC<{
  points: Array<{ label: string; value: number }>;
  color?: string;
  valueFormatter?: (v: number) => string;
  height?: number;
}> = ({ points, color = '#3B82F6', valueFormatter = (v) => String(v), height = 160 }) => {
  const safe = points.length > 1 ? points : [...points, { label: 'Now', value: points[0]?.value ?? 0 }];
  const max = Math.max(1, ...safe.map((p) => p.value));
  const w = 480;
  const h = height;
  const padX = 16;
  const padY = 18;
  const innerW = w - padX * 2;
  const innerH = h - padY * 2;

  const coords = safe.map((p, idx) => {
    const x = padX + (idx / (safe.length - 1)) * innerW;
    const y = padY + innerH - (p.value / max) * innerH;
    return { x, y, ...p };
  });

  const linePath = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${h - padY} L ${coords[0].x} ${h - padY} Z`;
  const gradId = `grad-${color.replace('#', '')}`;

  return (
    <div className="w-full">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-auto overflow-visible">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.35" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
        {coords.map((c) => (
          <g key={c.label}>
            <circle cx={c.x} cy={c.y} r="4" fill="#080B14" stroke={color} strokeWidth="2">
              <title>{`${c.label}: ${valueFormatter(c.value)}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-[11px] text-[#94A3B8] px-1 mt-1">
        {safe.map((p) => (
          <span key={p.label} className="truncate">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
};
