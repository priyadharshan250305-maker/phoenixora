import { useEffect, useState } from 'react';

export interface TrialCountdown {
  daysRemaining: number;
  hours: number;
  minutes: number;
  seconds: number;
  isExpired: boolean;
  formattedCountdown: string;
}

function computeTrialCountdown(endDateIso?: string | null): TrialCountdown {
  if (!endDateIso) {
    return {
      daysRemaining: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isExpired: false,
      formattedCountdown: '00d 00h 00m 00s',
    };
  }

  const diffMs = new Date(endDateIso).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return {
      daysRemaining: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      isExpired: true,
      formattedCountdown: '00d 00h 00m 00s',
    };
  }

  const totalSeconds = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const daysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));

  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    daysRemaining,
    hours,
    minutes,
    seconds,
    isExpired: false,
    formattedCountdown: `${pad(days)}d : ${pad(hours)}h : ${pad(minutes)}m : ${pad(seconds)}s`,
  };
}

export function useTrialCountdown(endDateIso?: string | null, enabled = true): TrialCountdown {
  const [countdown, setCountdown] = useState<TrialCountdown>(() => computeTrialCountdown(endDateIso));

  useEffect(() => {
    setCountdown(computeTrialCountdown(endDateIso));
    if (!enabled || !endDateIso) return;

    const timer = window.setInterval(() => {
      setCountdown(computeTrialCountdown(endDateIso));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [endDateIso, enabled]);

  return countdown;
}
