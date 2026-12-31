import React, { useRef } from 'react';
import type { Track, TrackColorKey } from '../types/studio';
import { formatLongTime } from '../utils/zoomLod';

interface TimelineMinimapBarProps {
  tracks: Track[];
  totalDuration: number;
  currentTime: number;
  visibleStartTime: number;
  visibleEndTime: number;
  onJumpToTime: (timeSec: number) => void;
}

const MINI_COLOR: Record<TrackColorKey, string> = {
  violet: 'bg-violet-400',
  emerald: 'bg-emerald-400',
  amber: 'bg-amber-400',
  cyan: 'bg-cyan-400',
  rose: 'bg-rose-400',
};

/**
 * Ultra-slim full-project overview minimap for 1-2 hour radio timelines.
 * Highlights the visible zoomed window and lets users tap or drag to jump instantly (e.g. to 45:00).
 */
export const TimelineMinimapBar: React.FC<TimelineMinimapBarProps> = ({
  tracks,
  totalDuration,
  currentTime,
  visibleStartTime,
  visibleEndTime,
  onJumpToTime,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const safeTotal = Math.max(10, totalDuration);

  const winLeftPct = Math.max(0, Math.min(100, (visibleStartTime / safeTotal) * 100));
  const winWidthPct = Math.max(
    4,
    Math.min(100 - winLeftPct, ((visibleEndTime - visibleStartTime) / safeTotal) * 100)
  );
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeTotal) * 100));

  const jumpFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onJumpToTime(Number((ratio * safeTotal).toFixed(1)));
  };

  return (
    <div
      id="timeline-minimap"
      className="px-3 py-1.5 bg-[#0b0b12] border-b border-white/10 flex items-center gap-2 select-none"
    >
      <span className="text-[9px] font-mono-tabular text-zinc-500 shrink-0">
        {formatLongTime(visibleStartTime)}
      </span>

      <div
        ref={trackRef}
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          jumpFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return;
          jumpFromClientX(e.clientX);
        }}
        className="relative flex-1 h-5 rounded-md bg-[#141420] border border-white/10 overflow-hidden cursor-ew-resize touch-none"
        title="タップまたはドラッグで任意の位置へ高速ジャンプ"
      >
        {/* Miniature clips across entire 1-2h project */}
        {tracks.slice(0, 4).map((tr, idx) => (
          <div
            key={tr.id}
            style={{ top: `${2 + idx * 4}px` }}
            className="absolute left-0 right-0 h-[3px] pointer-events-none"
          >
            {tr.clips.map((c) => {
              const l = (c.startTime / safeTotal) * 100;
              const w = Math.max(0.8, (c.duration / safeTotal) * 100);
              return (
                <div
                  key={c.id}
                  style={{ left: `${l}%`, width: `${w}%` }}
                  className={`absolute top-0 bottom-0 rounded-full ${MINI_COLOR[tr.color]} ${
                    tr.muted ? 'opacity-25' : 'opacity-80'
                  }`}
                />
              );
            })}
          </div>
        ))}

        {/* Highlighted Visible Viewport Window */}
        <div
          id="minimap-viewport-box"
          style={{ left: `${winLeftPct}%`, width: `${winWidthPct}%` }}
          className="absolute inset-y-0 bg-violet-400/20 border border-cyan-300/85 rounded-[3px] pointer-events-none transition-[left,width] duration-75"
        />

        {/* Red Playhead */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="absolute inset-y-0 w-[2px] -ml-[1px] bg-rose-500 pointer-events-none"
        />
      </div>

      <span className="text-[9px] font-mono-tabular text-zinc-500 shrink-0">
        {formatLongTime(safeTotal)}
      </span>
    </div>
  );
};
