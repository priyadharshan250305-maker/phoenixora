import React from 'react';
import { cn } from '@/lib/constants';

const VARIANT_STYLES: Record<string, string> = {
  active: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  paid: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  captured: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  published: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  confirmed: 'bg-[#3B82F6]/15 text-blue-300 border-[#3B82F6]/30',
  sent: 'bg-[#3B82F6]/15 text-blue-300 border-[#3B82F6]/30',
  trialing: 'bg-[#3B82F6]/15 text-blue-300 border-[#3B82F6]/30',
  inquiry: 'bg-[#F59E0B]/15 text-amber-300 border-[#F59E0B]/30',
  pending: 'bg-[#F59E0B]/15 text-amber-300 border-[#F59E0B]/30',
  partially_paid: 'bg-[#F59E0B]/15 text-amber-300 border-[#F59E0B]/30',
  grace_period: 'bg-[#F59E0B]/20 text-amber-300 border-[#F59E0B]/40',
  past_due: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  overdue: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  unpaid: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  cancelled: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  suspended: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  inactive: 'bg-white/10 text-[#94A3B8] border-white/15',
  draft: 'bg-white/10 text-[#94A3B8] border-white/15',
  archived: 'bg-white/10 text-[#94A3B8] border-white/15',
};

interface StatusBadgeProps {
  status: string;
  label?: string;
  className?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ status, label, className }) => {
  const safeStatus = String(status || 'inactive');
  const key = safeStatus.toLowerCase();
  const style = VARIANT_STYLES[key] || 'bg-white/10 text-[#94A3B8] border-white/15';
  const text = label || safeStatus.replace(/_/g, ' ');

  return (
    <span
      className={cn(
        'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold capitalize border',
        style,
        className
      )}
    >
      {text}
    </span>
  );
};
