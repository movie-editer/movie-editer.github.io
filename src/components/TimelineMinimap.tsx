import React, { useRef } from 'react';
import type { TimelineClip, TimelineMarker } from '../types/editor';

interface TimelineMinimapProps {
  clips: TimelineClip[];
  markers: TimelineMarker[];
  totalDuration: number;
  currentTime: number;
  viewportWidth: number;
  pixelsPerSecond: number;
  onSeek: (time: number) => void;
}

export const TimelineMinimap: React.FC<TimelineMinimapProps> = ({
  clips,
  markers,
  totalDuration,
  currentTime,
  viewportWidth,
  pixelsPerSecond,
  onSeek,
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const safeTotal = Math.max(1, totalDuration);

  // Visible time window centered on playhead
  const halfVisibleSec = viewportWidth / 2 / pixelsPerSecond;
  const winStart = Math.max(0, currentTime - halfVisibleSec);
  const winEnd = Math.min(safeTotal, currentTime + halfVisibleSec);

  const leftPct = (winStart / safeTotal) * 100;
  const widthPct = Math.max(4, ((winEnd - winStart) / safeTotal) * 100);
  const playheadPct = Math.max(0, Math.min(100, (currentTime / safeTotal) * 100));

  const seekFromPointer = (clientX: number) => {
    const el = barRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * safeTotal);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    seekFromPointer(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (e.buttons !== 1) return;
    seekFromPointer(e.clientX);
  };

  return (
    <div
      id="timeline-minimap"
      className="px-3 py-1.5 bg-[#090e19] border-b border-slate-800/80 flex items-center gap-2"
    >
      <span className="text-[9px] font-semibold uppercase tracking-wider text-slate-500 shrink-0">
        全体
      </span>
      <div
        ref={barRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        className="relative flex-1 h-5 rounded bg-[#111827] border border-slate-800 overflow-hidden cursor-ew-resize touch-none"
        title="ドラッグしてプロジェクト全体を高速移動"
      >
        {/* Miniature clips */}
        {clips.map((clip) => {
          const cLeft = (clip.startTime / safeTotal) * 100;
          const cWidth = Math.max(0.6, (clip.duration / safeTotal) * 100);
          const topClass =
            clip.type === 'video'
              ? 'top-[2px] h-[5px] bg-blue-500/70'
              : clip.type === 'audio'
                ? 'top-[8px] h-[4px] bg-teal-400/70'
                : 'top-[13px] h-[3px] bg-amber-400/70';
          return (
            <div
              key={clip.id}
              style={{ left: `${cLeft}%`, width: `${cWidth}%` }}
              className={`absolute rounded-[1px] pointer-events-none ${topClass}`}
            />
          );
        })}

        {/* Markers */}
        {markers.map((mk) => (
          <div
            key={mk.id}
            style={{ left: `${(mk.time / safeTotal) * 100}%` }}
            className="absolute top-0 bottom-0 w-[1.5px] bg-sky-300/60 pointer-events-none"
          />
        ))}

        {/* Active Viewport Highlight Window */}
        <div
          id="minimap-viewport-window"
          style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
          className="absolute top-0 bottom-0 bg-blue-400/20 border border-blue-400/85 rounded-[2px] pointer-events-none transition-[left,width] duration-75"
        />

        {/* Minimap Playhead */}
        <div
          style={{ left: `${playheadPct}%` }}
          className="absolute top-0 bottom-0 w-[2px] -ml-[1px] bg-blue-400 shadow-[0_0_6px_rgba(59,130,246,0.9)] pointer-events-none"
        />
      </div>
    </div>
  );
};
