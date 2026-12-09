import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Clock } from 'lucide-react';
import { useTrialCountdown } from '@/lib/trialTimer';

interface TrialStatusBannerProps {
  currentPeriodEnd?: string | null;
  actionTo?: string;
  onAction?: () => void;
  actionLabel?: string;
}

export const TrialStatusBanner: React.FC<TrialStatusBannerProps> = ({
  currentPeriodEnd,
  actionTo,
  onAction,
  actionLabel = 'Upgrade',
}) => {
  const { daysRemaining, formattedCountdown } = useTrialCountdown(currentPeriodEnd, true);

  return (
    <div className="w-fit rounded-xl border border-[#F59E0B]/35 bg-[#0F172A]/90 px-3 py-2 shadow-sm space-y-1">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#FDE68A] whitespace-nowrap">
        <span className="w-1.5 h-1.5 rounded-full bg-[#F59E0B] animate-pulse shrink-0" />
        <span>
          10-Day Free Trial – {daysRemaining} {daysRemaining === 1 ? 'Day' : 'Days'} Remaining
        </span>
      </div>

      <div className="flex items-center justify-between gap-2.5">
        <span className="inline-flex items-center gap-1 font-mono text-[10px] text-[#FBBF24] whitespace-nowrap">
          <Clock className="w-3 h-3 text-[#F59E0B]" />
          {formattedCountdown}
        </span>

        {actionTo ? (
          <Link
            to={actionTo}
            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#F59E0B] hover:bg-[#FBBF24] text-[#080B14] text-[10px] font-bold transition-colors shrink-0"
          >
            {actionLabel}
            <ArrowUpRight className="w-2.5 h-2.5" />
          </Link>
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-[#F59E0B] hover:bg-[#FBBF24] text-[#080B14] text-[10px] font-bold transition-colors shrink-0"
          >
            {actionLabel}
            <ArrowUpRight className="w-2.5 h-2.5" />
          </button>
        ) : null}
      </div>
    </div>
  );
};
