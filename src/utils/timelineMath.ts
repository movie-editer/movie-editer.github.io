import type { SnapResult, SnapTarget, TimelineClip } from '../types/editor';

export const FPS = 30;
export const FRAME_DURATION = 1 / FPS;

/** 1.0x standard zoom = 40 pixels per second */
export const BASE_PPS = 40;
/** Minimum zoom (overview 3-6 min projects on ~380px viewport) */
export const MIN_PPS = 1.6;
/** Maximum zoom (9.0x = 360 px/sec -> 12px per 30fps frame) */
export const MAX_PPS = 360;
/** Threshold above which precision micro-controls (1-frame step & split) appear */
export const MICRO_CONTROL_PPS_THRESHOLD = 68;
/** Threshold above which the top overview minimap appears */
export const MINIMAP_PPS_THRESHOLD = 10;

export function clampPps(pps: number): number {
  return Math.max(MIN_PPS, Math.min(MAX_PPS, pps));
}

export function ppsToZoomFactor(pps: number): number {
  return pps / BASE_PPS;
}

/**
 * Logarithmic slider mapping (0..100) <-> (MIN_PPS..MAX_PPS)
 * so pinch/slider zoom feels perceptually linear across 225x dynamic range.
 */
export function ppsToSliderValue(pps: number): number {
  const minLog = Math.log(MIN_PPS);
  const maxLog = Math.log(MAX_PPS);
  return ((Math.log(clampPps(pps)) - minLog) / (maxLog - minLog)) * 100;
}

export function sliderValueToPps(val: number): number {
  const minLog = Math.log(MIN_PPS);
  const maxLog = Math.log(MAX_PPS);
  const ratio = Math.max(0, Math.min(1, val / 100));
  return clampPps(Math.exp(minLog + ratio * (maxLog - minLog)));
}

export interface RulerLodConfig {
  majorStepSec: number;
  minorDivisions: number;
  lodLevel: 'minutes' | 'coarse-sec' | 'seconds' | 'tenths' | 'frames';
  lodLabel: string;
  formatLabel: (sec: number) => string;
}

/**
 * Dynamic Level-of-Detail (LOD) ruler calculation based on current pixels-per-second.
 * Automatically transitions seamlessly from multi-minute overview down to 0.1s and 30fps frames.
 */
export function getRulerLodConfig(pps: number): RulerLodConfig {
  if (pps < 3.2) {
    return {
      majorStepSec: 120,
      minorDivisions: 4, // 30s
      lodLevel: 'minutes',
      lodLabel: '分単位 (俯瞰)',
      formatLabel: (s) => formatMmSs(s),
    };
  }
  if (pps < 7.5) {
    return {
      majorStepSec: 60,
      minorDivisions: 4, // 15s
      lodLevel: 'minutes',
      lodLabel: '1分単位',
      formatLabel: (s) => formatMmSs(s),
    };
  }
  if (pps < 18) {
    return {
      majorStepSec: 15,
      minorDivisions: 3, // 5s
      lodLevel: 'coarse-sec',
      lodLabel: '15秒単位',
      formatLabel: (s) => formatMmSs(s),
    };
  }
  if (pps < 48) {
    return {
      majorStepSec: 5,
      minorDivisions: 5, // 1s
      lodLevel: 'seconds',
      lodLabel: '1秒単位 (標準)',
      formatLabel: (s) => formatMmSs(s),
    };
  }
  if (pps < 140) {
    return {
      majorStepSec: 1,
      minorDivisions: 10, // 0.1s
      lodLevel: 'tenths',
      lodLabel: '0.1秒単位 (詳細)',
      formatLabel: (s) => `${formatMmSs(s)}.0`,
    };
  }
  return {
    majorStepSec: 0.5,
    minorDivisions: 15, // 1 frame (1/30s)
    lodLevel: 'frames',
    lodLabel: 'フレーム単位 (30fps)',
    formatLabel: (s) => {
      const whole = Math.floor(s);
      const frames = Math.round((s - whole) * FPS);
      return `${formatMmSs(whole)}:${String(frames).padStart(2, '0')}f`;
    },
  };
}

export function formatMmSs(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Formats playhead badge as MM:SS.f (tenth-of-second precision as specified)
 */
export function formatPlayheadBadge(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatCompactDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function getProjectDuration(clips: TimelineClip[]): number {
  let maxEnd = 0;
  for (const c of clips) {
    const end = c.startTime + c.duration;
    if (end > maxEnd) maxEnd = end;
  }
  return maxEnd;
}

/**
 * Zoom-adaptive magnetic snap engine.
 * - Zoomed out: wider snap radius in screen pixels (15px) for quick coarse cuts
 * - Zoomed in: finer snap radius (6px) for millisecond precision
 * - Disabled when user holds Alt or triggers long-press snap override
 */
export function computeSmartSnap(
  candidateTime: number,
  targets: SnapTarget[],
  pps: number,
  bypassSnap: boolean
): SnapResult {
  if (bypassSnap || targets.length === 0) {
    return { snapped: false, time: Math.max(0, candidateTime), target: null };
  }

  const thresholdPx = pps < 15 ? 15 : pps < 80 ? 10 : 6;
  const thresholdSec = thresholdPx / pps;

  let bestTarget: SnapTarget | null = null;
  let bestDist = Infinity;

  for (const target of targets) {
    const dist = Math.abs(candidateTime - target.time);
    if (dist <= thresholdSec && dist < bestDist) {
      bestDist = dist;
      bestTarget = target;
    }
  }

  if (bestTarget) {
    return {
      snapped: true,
      time: Math.max(0, bestTarget.time),
      target: bestTarget,
    };
  }

  return { snapped: false, time: Math.max(0, candidateTime), target: null };
}

/**
 * Zoom-adaptive scroll inertia friction.
 * - Zoomed out: glides smoothly across long timelines (0.945)
 * - Zoomed in: tight 1:1 tracking with rapid stop (0.72)
 */
export function getInertiaFriction(pps: number): number {
  if (pps <= 10) return 0.945;
  if (pps <= 45) return 0.89;
  if (pps <= 110) return 0.81;
  return 0.72;
}

/**
 * Lightweight haptic pulse on mobile devices when snapping or stepping frames.
 */
export function triggerHaptic(durationMs = 8): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(durationMs);
    } catch {
      // Ignore if vibration blocked by browser policy
    }
  }
}
