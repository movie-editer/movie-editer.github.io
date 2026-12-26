import React, { useEffect, useRef } from 'react';
import { WAVEFORM_SAMPLES_PER_SEC } from '../data/sampleProject';
import type { TimelineClip } from '../types/editor';

interface TimelineClipViewProps {
  clip: TimelineClip;
  pixelsPerSecond: number;
  viewportLeftPx: number;
  viewportWidth: number;
  isSelected: boolean;
  isMuted: boolean;
  onSelectAndDrag: (e: React.PointerEvent, clip: TimelineClip) => void;
  onStartTrim: (e: React.PointerEvent, clip: TimelineClip, side: 'left' | 'right') => void;
}

const AUDIO_CANVAS_H = 34;

export const TimelineClipView: React.FC<TimelineClipViewProps> = ({
  clip,
  pixelsPerSecond,
  viewportLeftPx,
  viewportWidth,
  isSelected,
  isMuted,
  onSelectAndDrag,
  onStartTrim,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const leftPx = clip.startTime * pixelsPerSecond;
  const widthPx = Math.max(10, clip.duration * pixelsPerSecond);

  // Virtualized slice: only render visible portion of clip so 3-60 min clips stay 60fps at 9.0x zoom
  const buffer = 80;
  const visStart = Math.max(0, Math.floor(viewportLeftPx - leftPx - buffer));
  const visEnd = Math.min(Math.ceil(widthPx), Math.ceil(viewportLeftPx + viewportWidth - leftPx + buffer));
  const sliceWidth = Math.max(0, visEnd - visStart);

  // Virtualized Audio Waveform Canvas
  useEffect(() => {
    if (clip.type !== 'audio' || !clip.waveform || sliceWidth <= 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const drawW = Math.min(sliceWidth, 2048);
    canvas.width = Math.max(1, Math.floor(drawW * dpr));
    canvas.height = Math.floor(AUDIO_CANVAS_H * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, drawW, AUDIO_CANVAS_H);

    const midY = AUDIO_CANVAS_H / 2;
    const maxAmp = AUDIO_CANVAS_H * 0.44;
    const stepPx = pixelsPerSecond >= 120 ? 2 : 2.5;
    const wf = clip.waveform;

    ctx.fillStyle = isMuted ? 'rgba(148, 163, 184, 0.35)' : clip.palette[1];

    for (let x = 0; x < drawW; x += stepPx) {
      const localPx = visStart + (x / drawW) * sliceWidth;
      const t0 = clip.sourceOffset + localPx / pixelsPerSecond;
      const t1 = clip.sourceOffset + (localPx + stepPx) / pixelsPerSecond;
      const i0 = Math.max(0, Math.min(wf.length - 1, Math.floor(t0 * WAVEFORM_SAMPLES_PER_SEC)));
      const i1 = Math.max(i0, Math.min(wf.length - 1, Math.floor(t1 * WAVEFORM_SAMPLES_PER_SEC)));

      let peak = 0;
      for (let i = i0; i <= i1; i++) {
        if (wf[i] > peak) peak = wf[i];
      }

      const barH = Math.max(2, peak * maxAmp * 2);
      ctx.fillRect(x, midY - barH / 2, Math.max(1.2, stepPx - 0.8), barH);
    }

    // Highlight silence boundaries with crisp sky markers when zoomed in enough
    if (clip.silenceBoundaries && pixelsPerSecond >= 15) {
      ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
      for (const bSec of clip.silenceBoundaries) {
        const relSec = bSec - clip.sourceOffset;
        if (relSec <= 0 || relSec >= clip.duration) continue;
        const bx = relSec * pixelsPerSecond - visStart;
        if (bx >= 0 && bx <= sliceWidth) {
          const drawX = (bx / sliceWidth) * drawW;
          ctx.fillRect(drawX - 0.75, 2, 1.5, AUDIO_CANVAS_H - 4);
        }
      }
    }
  }, [clip, isMuted, pixelsPerSecond, sliceWidth, visStart]);

  // Virtualized Video Filmstrip Tiles (more dense frames as you zoom in!)
  const videoTiles: number[] = [];
  if (clip.type === 'video' && sliceWidth > 0) {
    const tileWidth = 42;
    const firstTile = Math.floor(visStart / tileWidth);
    const lastTile = Math.ceil(visEnd / tileWidth);
    for (let idx = firstTile; idx <= lastTile; idx++) {
      videoTiles.push(idx * tileWidth);
    }
  }

  return (
    <div
      data-clip-id={clip.id}
      style={{
        left: `${leftPx}px`,
        width: `${widthPx}px`,
      }}
      onPointerDown={(e) => onSelectAndDrag(e, clip)}
      className={`absolute top-1 bottom-1 rounded-md select-none touch-none transition-shadow ${
        isSelected
          ? 'ring-2 ring-blue-400 shadow-[0_0_12px_rgba(59,130,246,0.45)] z-20'
          : 'ring-1 ring-white/15 hover:ring-white/30 z-10'
      } ${isMuted ? 'opacity-45' : 'opacity-100'}`}
    >
      {/* Inner clipped visual body */}
      <div className="relative w-full h-full rounded-md overflow-hidden">
        {clip.type === 'video' && (
          <div
            className="w-full h-full relative"
            style={{
              background: `linear-gradient(135deg, ${clip.palette[0]}, ${clip.palette[1]})`,
            }}
          >
            {/* Virtualized Filmstrip Frame Dividers */}
            {videoTiles.map((tx) => (
              <div
                key={tx}
                style={{ left: `${tx}px`, width: '42px' }}
                className="absolute top-0 bottom-0 border-r border-black/35 flex items-end p-1 pointer-events-none"
              >
                <div
                  className="w-full h-2/3 rounded-[2px] opacity-25"
                  style={{
                    background:
                      tx % 84 === 0
                        ? 'radial-gradient(circle at 30% 30%, #ffffff, transparent 70%)'
                        : 'radial-gradient(circle at 70% 60%, #ffffff, transparent 70%)',
                  }}
                />
              </div>
            ))}
            {widthPx > 32 && (
              <div className="absolute top-1 left-1.5 right-1.5 text-[10px] font-semibold text-white/95 drop-shadow truncate pointer-events-none">
                {clip.name}
              </div>
            )}
          </div>
        )}

        {clip.type === 'audio' && (
          <div className="w-full h-full relative bg-[#0c1d2b]">
            {sliceWidth > 0 && (
              <canvas
                ref={canvasRef}
                style={{
                  position: 'absolute',
                  left: `${visStart}px`,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  width: `${sliceWidth}px`,
                  height: `${AUDIO_CANVAS_H}px`,
                  pointerEvents: 'none',
                }}
              />
            )}
            {widthPx > 40 && (
              <div className="absolute top-0.5 left-1.5 right-1.5 text-[9px] font-medium text-sky-200/90 truncate pointer-events-none">
                {clip.name}
              </div>
            )}
          </div>
        )}

        {clip.type === 'text' && (
          <div className="w-full h-full bg-amber-500/20 border border-amber-400/35 px-1.5 flex items-center">
            <span className="text-[10px] font-semibold text-amber-200 truncate pointer-events-none">
              T {clip.name}
            </span>
          </div>
        )}
      </div>

      {/* Selected-only Expanded Trim Handles (min 28px touch target outside clip edge to prevent mis-taps!) */}
      {isSelected && (
        <>
          <div
            data-trim-handle="left"
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartTrim(e, clip, 'left');
            }}
            className="absolute -left-3.5 -top-0.5 -bottom-0.5 w-7 flex items-center justify-center cursor-ew-resize z-30 touch-none"
            title="左端をドラッグしてトリミング"
          >
            <div className="w-3.5 h-full rounded-l-md bg-blue-500 border border-blue-200/80 shadow-md flex items-center justify-center">
              <div className="w-[2px] h-4 rounded-full bg-white" />
            </div>
          </div>

          <div
            data-trim-handle="right"
            onPointerDown={(e) => {
              e.stopPropagation();
              onStartTrim(e, clip, 'right');
            }}
            className="absolute -right-3.5 -top-0.5 -bottom-0.5 w-7 flex items-center justify-center cursor-ew-resize z-30 touch-none"
            title="右端をドラッグしてトリミング"
          >
            <div className="w-3.5 h-full rounded-r-md bg-blue-500 border border-blue-200/80 shadow-md flex items-center justify-center">
              <div className="w-[2px] h-4 rounded-full bg-white" />
            </div>
          </div>
        </>
      )}
    </div>
  );
};
