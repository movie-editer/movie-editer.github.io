/** Minimum zoom: 0.04 px/sec -> 2 hours (7200s) fits in 288px mobile viewport */
export const MIN_PPS = 0.04;
/** Maximum zoom: 100 px/sec -> 1 second = 100px for finger-precision cuts & fade editing */
export const MAX_PPS = 100;

export function clampPps(pps: number): number {
  return Math.max(MIN_PPS, Math.min(MAX_PPS, pps));
}

export interface AdaptiveRulerConfig {
  majorSec: number;
  minorDivisions: number;
  lodLabel: string;
  formatTick: (sec: number) => string;
}

export function formatLongTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Dynamic LOD ruler intervals from 10-minute overview down to 1-second precision.
 */
export function getAdaptiveRulerConfig(pps: number): AdaptiveRulerConfig {
  if (pps < 0.14) {
    return {
      majorSec: 600, // 10 min
      minorDivisions: 5, // 2 min
      lodLabel: '10分目盛',
      formatTick: formatLongTime,
    };
  }
  if (pps < 0.55) {
    return {
      majorSec: 300, // 5 min
      minorDivisions: 5, // 1 min
      lodLabel: '5分目盛',
      formatTick: formatLongTime,
    };
  }
  if (pps < 2.2) {
    return {
      majorSec: 60, // 1 min
      minorDivisions: 4, // 15s
      lodLabel: '1分目盛',
      formatTick: formatLongTime,
    };
  }
  if (pps < 9) {
    return {
      majorSec: 10, // 10s
      minorDivisions: 5, // 2s
      lodLabel: '10秒目盛',
      formatTick: formatLongTime,
    };
  }
  if (pps < 24) {
    return {
      majorSec: 5, // 5s
      minorDivisions: 5, // 1s
      lodLabel: '5秒目盛',
      formatTick: formatLongTime,
    };
  }
  return {
    majorSec: 1, // 1s
    minorDivisions: 5, // 0.2s
    lodLabel: '1秒目盛',
    formatTick: formatLongTime,
  };
}
