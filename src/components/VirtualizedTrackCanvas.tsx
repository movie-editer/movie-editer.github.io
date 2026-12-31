import React, { useEffect, useRef } from 'react';
import { PEAKS_PER_SECOND, getClipPeaks } from '../engine/clientMediaEngine';
import type { Clip, Track, TrackColorKey } from '../types/studio';
import { formatLongTime } from '../utils/zoomLod';

interface VirtualizedTrackCanvasProps {
  track: Track;
  trackIndex: number;
  viewportWidth: number;
  scrollLeft: number;
  pixelsPerSecond: number;
  selectedClipId: string | null;
  isSilenced: boolean;
  isPinching: boolean;
  highlightedIds: Set<string>;
  onSelectClip: (trackId: string, clipId: string) => void;
}

const LANE_HEIGHT = 72;
const CLIP_TOP = 8;
const CLIP_HEIGHT = LANE_HEIGHT - 16;

const COLOR_HEX: Record<TrackColorKey, { bg: string; border: string; wave: string }> = {
  violet: { bg: 'rgba(124, 58, 237, 0.30)', border: 'rgba(167, 139, 250, 0.72)', wave: '#c4b5fd' },
  emerald: { bg: 'rgba(5, 150, 105, 0.26)', border: 'rgba(52, 211, 153, 0.68)', wave: '#6ee7b7' },
  amber: { bg: 'rgba(217, 119, 6, 0.26)', border: 'rgba(251, 191, 36, 0.68)', wave: '#fcd34d' },
  cyan: { bg: 'rgba(8, 145, 178, 0.26)', border: 'rgba(34, 211, 238, 0.68)', wave: '#67e8f9' },
  rose: { bg: 'rgba(225, 29, 72, 0.26)', border: 'rgba(251, 113, 133, 0.68)', wave: '#fda4af' },
};

/**
 * Viewport-virtualized <canvas> track lane.
 * Canvas width is ALWAYS fixed to viewportWidth (~280-320px), NEVER scaled to full 1-2h timeline width,
 * preventing mobile GPU Canvas size crashes while keeping 60fps waveform + fade rendering.
 */
export const VirtualizedTrackCanvas: React.FC<VirtualizedTrackCanvasProps> = ({
  track,
  trackIndex,
  viewportWidth,
  scrollLeft,
  pixelsPerSecond,
  selectedClipId,
  isSilenced,
  isPinching,
  highlightedIds,
  onSelectClip,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || viewportWidth <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(viewportWidth));
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(LANE_HEIGHT * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, LANE_HEIGHT);

    const visibleStartTime = scrollLeft / pixelsPerSecond;
    const visibleEndTime = (scrollLeft + w) / pixelsPerSecond;
    const colors = COLOR_HEX[track.color];

    ctx.save();
    if (isSilenced) ctx.globalAlpha = 0.35;

    for (const clip of track.clips) {
      const clipEnd = clip.startTime + clip.duration;
      // Virtual culling: skip clips completely outside viewport
      if (clipEnd < visibleStartTime || clip.startTime > visibleEndTime) continue;

      const rawX = clip.startTime * pixelsPerSecond - scrollLeft;
      const rawW = Math.max(6, clip.duration * pixelsPerSecond);

      const drawX = Math.max(-2, rawX);
      const drawRight = Math.min(w + 2, rawX + rawW);
      const drawW = Math.max(4, drawRight - drawX);
      const isSel = selectedClipId === clip.id;
      const isHi = highlightedIds.has(clip.id);

      // Clip rounded background
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(drawX, CLIP_TOP, drawW, CLIP_HEIGHT, 10);
      ctx.clip();

      ctx.fillStyle = isHi ? 'rgba(139, 92, 246, 0.55)' : colors.bg;
      ctx.fillRect(drawX, CLIP_TOP, drawW, CLIP_HEIGHT);

      // Downsampled waveform strictly within visible pixel span [drawX, drawRight]
      const peaks = getClipPeaks(clip);
      const waveMidY = CLIP_TOP + CLIP_HEIGHT * 0.62;
      const waveHalfH = CLIP_HEIGHT * 0.3;
      const barStep = 3;

      ctx.fillStyle = colors.wave;
      for (let px = Math.floor(drawX) + 2; px < drawRight - 2; px += barStep) {
        const t0 = (scrollLeft + px) / pixelsPerSecond - clip.startTime + clip.trimStart;
        const t1 = (scrollLeft + px + barStep) / pixelsPerSecond - clip.startTime + clip.trimStart;
        const b0 = Math.max(0, Math.min(peaks.length - 1, Math.floor(t0 * PEAKS_PER_SECOND)));
        const b1 = Math.max(b0, Math.min(peaks.length - 1, Math.floor(t1 * PEAKS_PER_SECOND)));
        let peak = 0;
        for (let b = b0; b <= b1; b++) {
          if (peaks[b] > peak) peak = peaks[b];
        }
        const bh = Math.max(2, peak * waveHalfH * 2);
        ctx.fillRect(px, waveMidY - bh / 2, 1.8, bh);
      }

      // Left diagonal Fade-In visual overlay
      if (clip.fadeIn > 0) {
        const fiPx = Math.min(rawW, clip.fadeIn * pixelsPerSecond);
        const fiStartX = rawX;
        const fiEndX = rawX + fiPx;
        if (fiEndX > 0 && fiStartX < w && fiPx >= 4) {
          ctx.fillStyle = 'rgba(6, 6, 12, 0.52)';
          ctx.beginPath();
          ctx.moveTo(fiStartX, CLIP_TOP);
          ctx.lineTo(fiEndX, CLIP_TOP);
          ctx.lineTo(fiStartX, CLIP_TOP + CLIP_HEIGHT);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(fiStartX, CLIP_TOP + CLIP_HEIGHT);
          ctx.lineTo(fiEndX, CLIP_TOP);
          ctx.stroke();
        }
      }

      // Right diagonal Fade-Out visual overlay (proportional to fadeOut seconds)
      if (clip.fadeOut > 0) {
        const foPx = Math.max(8, Math.min(rawW, clip.fadeOut * pixelsPerSecond));
        const foEndX = rawX + rawW;
        const foStartX = foEndX - foPx;
        if (foEndX > 0 && foStartX < w) {
          const grad = ctx.createLinearGradient(foStartX, 0, foEndX, 0);
          grad.addColorStop(0, 'rgba(6, 6, 12, 0.15)');
          grad.addColorStop(1, 'rgba(6, 6, 12, 0.85)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(foStartX, CLIP_TOP);
          ctx.lineTo(foEndX, CLIP_TOP);
          ctx.lineTo(foEndX, CLIP_TOP + CLIP_HEIGHT);
          ctx.closePath();
          ctx.fill();

          ctx.strokeStyle = 'rgba(167, 139, 250, 0.95)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(foStartX, CLIP_TOP);
          ctx.lineTo(foEndX, CLIP_TOP + CLIP_HEIGHT);
          ctx.stroke();
        }
      }

      // Top label text (clamped inside visible clip area)
      if (drawW > 38) {
        const label = `T${trackIndex + 1}: ${formatLongTime(clip.startTime)}-${formatLongTime(clipEnd)}`;
        ctx.fillStyle = '#f4f4f5';
        ctx.font = '600 9px "JetBrains Mono", monospace';
        ctx.fillText(label, drawX + 6, CLIP_TOP + 13, Math.max(10, drawW - (clip.fadeOut > 0 ? 52 : 12)));

        if (clip.fadeOut > 0 && drawW > 80) {
          const tag = `OUT ${clip.fadeOut}s`;
          const tw = ctx.measureText(tag).width + 8;
          ctx.fillStyle = 'rgba(46, 16, 101, 0.85)';
          ctx.beginPath();
          ctx.roundRect(drawRight - tw - 5, CLIP_TOP + 4, tw, 13, 3);
          ctx.fill();
          ctx.fillStyle = '#a5f3fc';
          ctx.font = '600 8px "JetBrains Mono", monospace';
          ctx.fillText(tag, drawRight - tw - 1, CLIP_TOP + 13);
        }
      }

      ctx.restore();

      // Clip border
      ctx.beginPath();
      ctx.roundRect(drawX, CLIP_TOP, drawW, CLIP_HEIGHT, 10);
      ctx.strokeStyle = isSel ? '#ffffff' : isHi ? '#38bdf8' : colors.border;
      ctx.lineWidth = isSel ? 2 : 1;
      ctx.stroke();
    }

    ctx.restore();
  }, [highlightedIds, isSilenced, pixelsPerSecond, scrollLeft, selectedClipId, track, trackIndex, viewportWidth]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isPinching) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickTime = (scrollLeft + clickX) / pixelsPerSecond;

    // Hit-test clips on this track (with slight tap tolerance for very narrow zoomed-out clips)
    const tapToleranceSec = 8 / pixelsPerSecond;
    const hit: Clip | undefined = track.clips.find(
      (c) => clickTime >= c.startTime - tapToleranceSec && clickTime <= c.startTime + c.duration + tapToleranceSec
    );
    if (hit) {
      onSelectClip(track.id, hit.id);
    }
  };

  return (
    <div
      data-virtual-track={track.id}
      className="h-[72px] border-b border-white/5 relative"
    >
      <canvas
        ref={canvasRef}
        onClick={handleCanvasClick}
        style={{ width: `${viewportWidth}px`, height: `${LANE_HEIGHT}px` }}
        className="block cursor-pointer"
      />
      {/* Semantic invisible marker for selected clip fade-out state & accessibility */}
      {track.clips.map((c) => {
        const left = c.startTime * pixelsPerSecond - scrollLeft;
        const w = Math.max(8, c.duration * pixelsPerSecond);
        if (left + w < 0 || left > viewportWidth) return null;
        return (
          <span
            key={c.id}
            data-clip-id={c.id}
            data-fade-out-active={c.fadeOut > 0 ? 'true' : 'false'}
            className="sr-only"
          >
            {c.fileName}
          </span>
        );
      })}
    </div>
  );
};
