import React from 'react';
import { cn } from '@/lib/constants';

interface PhoenixLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
  showTagline?: boolean;
  className?: string;
}

const SIZE_MAP = {
  sm: 28,
  md: 36,
  lg: 48,
};

export const PhoenixLogo: React.FC<PhoenixLogoProps> = ({
  size = 'md',
  showWordmark = true,
  showTagline = false,
  className,
}) => {
  const px = SIZE_MAP[size];

  return (
    <div className={cn('inline-flex items-center gap-3 select-none', className)}>
      <div className="relative flex items-center justify-center">
        <div
          className="absolute inset-0 rounded-xl bg-[#F59E0B]/20 blur-md"
          aria-hidden="true"
        />
        <svg
          width={px}
          height={px}
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="relative drop-shadow-[0_0_10px_rgba(245,158,11,0.4)]"
          aria-label="PHOENIXORA Phoenix Emblem"
        >
          <defs>
            <linearGradient id="phoenixFlame" x1="8" y1="54" x2="56" y2="8" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#D97706" />
              <stop offset="55%" stopColor="#F59E0B" />
              <stop offset="100%" stopColor="#FBBF24" />
            </linearGradient>
            <linearGradient id="phoenixTech" x1="16" y1="16" x2="52" y2="52" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="100%" stopColor="#F59E0B" />
            </linearGradient>
          </defs>
          {/* Outer camera-aperture hex frame */}
          <rect
            x="4"
            y="4"
            width="56"
            height="56"
            rx="15"
            fill="#0B1020"
            stroke="url(#phoenixTech)"
            strokeWidth="2"
            strokeOpacity="0.65"
          />
          {/* Left rising phoenix wing */}
          <path
            d="M12 22L28 35L21 49L12 22Z"
            fill="url(#phoenixFlame)"
            fillOpacity="0.92"
          />
          {/* Right rising phoenix wing */}
          <path
            d="M52 22L36 35L43 49L52 22Z"
            fill="url(#phoenixFlame)"
            fillOpacity="0.92"
          />
          {/* Phoenix crown / aperture crest */}
          <path
            d="M32 11L22 27L32 34L42 27L32 11Z"
            fill="#F8FAFC"
          />
          {/* Inner tech blue lens core */}
          <circle cx="32" cy="24" r="3.6" fill="#3B82F6" />
          {/* Tail spark */}
          <path d="M32 38L27 51L32 47L37 51L32 38Z" fill="#FBBF24" />
        </svg>
      </div>

      {showWordmark && (
        <div className="flex flex-col leading-none">
          <span
            className={cn(
              'font-extrabold tracking-[0.14em] text-[#F8FAFC]',
              size === 'sm' && 'text-sm',
              size === 'md' && 'text-base',
              size === 'lg' && 'text-xl'
            )}
          >
            PHOENIX<span className="text-[#F59E0B]">ORA</span>
          </span>
          {showTagline && (
            <span className="mt-1 text-[10px] font-medium tracking-wider text-[#94A3B8] uppercase">
              Create. Store. Share. Grow.
            </span>
          )}
        </div>
      )}
    </div>
  );
};
