import React, { useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Scissors,
} from 'lucide-react';
import { WAVEFORM_SAMPLES_PER_SEC } from '../data/sampleProject';
import type { TimelineClip, TimelineTrack } from '../types/editor';
import { FPS, formatCompactDuration } from '../utils/timelineMath';

interface VerticalPreviewProps {
  currentTime: number;
  totalDuration: number;
  isPlaying: boolean;
  isFullscreen: boolean;
  showMicroControls: boolean;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  onTogglePlay: () => void;
  onToggleFullscreen: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onSplit: () => void;
}

export const VerticalPreview: React.FC<VerticalPreviewProps> = ({
  currentTime,
  totalDuration,
  isPlaying,
  isFullscreen,
  showMicroControls,
  tracks,
  clips,
  onTogglePlay,
  onToggleFullscreen,
  onStepFrame,
  onSplit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const videoTrack = tracks.find((t) => t.type === 'video');
  const audioTrack = tracks.find((t) => t.type === 'audio');
  const textTrack = tracks.find((t) => t.type === 'text');

  const activeVideo =
    videoTrack && !videoTrack.muted
      ? clips.find(
          (c) =>
            c.trackId === videoTrack.id &&
            currentTime >= c.startTime &&
            currentTime < c.startTime + c.duration
        )
      : undefined;

  const activeText =
    textTrack && !textTrack.muted
      ? clips.find(
          (c) =>
            c.trackId === textTrack.id &&
            currentTime >= c.startTime &&
            currentTime < c.startTime + c.duration
        )
      : undefined;

  const activeAudio =
    audioTrack && !audioTrack.muted
      ? clips.find(
          (c) =>
            c.trackId === audioTrack.id &&
            currentTime >= c.startTime &&
            currentTime < c.startTime + c.duration
        )
      : undefined;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (activeVideo) {
      const localT = currentTime - activeVideo.startTime + activeVideo.sourceOffset;
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, activeVideo.palette[0]);
      grad.addColorStop(1, activeVideo.palette[1]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle cinematic animated light rings synced to frame time
      ctx.save();
      ctx.globalAlpha = 0.22;
      const cx = w * (0.5 + 0.18 * Math.sin(localT * 0.8));
      const cy = h * (0.38 + 0.12 * Math.cos(localT * 0.6));
      const radial = ctx.createRadialGradient(cx, cy, 8, cx, cy, w * 0.72);
      radial.addColorStop(0, '#ffffff');
      radial.addColorStop(1, 'transparent');
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      // Subtle horizon silhouette & camera frame guides
      ctx.strokeStyle = 'rgba(255,255,255,0.14)';
      ctx.lineWidth = 1;
      ctx.strokeRect(14, 14, w - 28, h - 28);

      // Scene label
      ctx.fillStyle = 'rgba(6, 10, 20, 0.55)';
      ctx.beginPath();
      ctx.roundRect(18, 20, w - 36, 26, 6);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 11px Inter, "Noto Sans JP", sans-serif';
      ctx.fillText(activeVideo.name, 26, 37);
    } else {
      ctx.fillStyle = '#070b14';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#475569';
      ctx.font = '500 12px Inter, "Noto Sans JP", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('映像クリップなし', w / 2, h / 2);
      ctx.textAlign = 'start';
    }

    // Live audio level meter bars (bottom-left of preview)
    if (activeAudio?.waveform) {
      const localT = currentTime - activeAudio.startTime + activeAudio.sourceOffset;
      const idx = Math.max(
        0,
        Math.min(activeAudio.waveform.length - 1, Math.floor(localT * WAVEFORM_SAMPLES_PER_SEC))
      );
      const level = activeAudio.waveform[idx] ?? 0;
      const bars = 7;
      for (let i = 0; i < bars; i++) {
        const barH = Math.max(3, Math.round(level * 26 * (0.55 + 0.45 * Math.sin(i * 1.3 + currentTime * 8))));
        ctx.fillStyle = 'rgba(56, 189, 248, 0.85)';
        ctx.fillRect(20 + i * 5, h - 20 - barH, 3, barH);
      }
    }

    // Live Text overlay
    if (activeText?.textContent) {
      ctx.save();
      ctx.font = '700 13px Inter, "Noto Sans JP", sans-serif';
      ctx.textAlign = 'center';
      const boxY = h * 0.72;
      ctx.fillStyle = 'rgba(11, 16, 27, 0.78)';
      ctx.beginPath();
      ctx.roundRect(14, boxY - 18, w - 28, 30, 8);
      ctx.fill();
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.75)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(activeText.textContent, w / 2, boxY + 2);
      ctx.restore();
    }

    // Frame indicator pill (bottom-right)
    const frameNum = Math.floor((currentTime - Math.floor(currentTime)) * FPS);
    ctx.fillStyle = 'rgba(6, 10, 20, 0.65)';
    ctx.beginPath();
    ctx.roundRect(w - 58, h - 30, 44, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#93c5fd';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.fillText(`${String(frameNum).padStart(2, '0')}f`, w - 48, h - 17);
  }, [activeAudio, activeText, activeVideo, currentTime]);

  return (
    <section
      className={`flex flex-col items-center justify-between bg-[#080d17] px-3 pt-2.5 pb-2 border-b border-slate-800/80 transition-all ${
        isFullscreen ? 'flex-1' : 'flex-1 min-h-[210px]'
      }`}
    >
      {/* 9:16 Vertical Preview Canvas */}
      <div className="flex-1 min-h-0 w-full flex items-center justify-center py-1">
        <div className="h-full max-h-full aspect-[9/16] rounded-xl overflow-hidden bg-black ring-1 ring-slate-700/80 shadow-2xl shadow-black/70 relative">
          <canvas ref={canvasRef} width={216} height={384} className="w-full h-full block" />
        </div>
      </div>

      {/* Playback Control Bar + Zoom-In Precision Micro Controls */}
      <div className="w-full pt-2 flex items-center justify-between gap-2">
        {/* Left: Current / Total Time */}
        <div className="flex items-center gap-1 font-mono-time text-xs min-w-[86px]">
          <span id="preview-time-current" className="text-slate-100 font-semibold">
            {formatCompactDuration(currentTime)}
          </span>
          <span className="text-slate-500">/</span>
          <span id="preview-time-total" className="text-slate-400">
            {formatCompactDuration(totalDuration)}
          </span>
        </div>

        {/* Center: Play/Pause + Zoom-linked Precision Micro Controls */}
        <div className="flex items-center gap-1.5">
          {showMicroControls && (
            <button
              id="btn-step-prev-frame"
              type="button"
              onClick={() => onStepFrame(-1)}
              className="h-7 px-2 rounded-md bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/40 text-blue-300 text-[11px] font-medium flex items-center gap-0.5 transition-all cursor-pointer"
              title="1フレーム戻る (-1/30秒)"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span className="font-mono-time">1f</span>
            </button>
          )}

          <button
            id="btn-play-pause"
            type="button"
            onClick={onTogglePlay}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-white text-slate-950 flex items-center justify-center shadow-md transition-transform active:scale-95 cursor-pointer"
            title="再生 / 一時停止 (Space)"
            aria-label={isPlaying ? '一時停止' : '再生'}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          {showMicroControls && (
            <>
              <button
                id="btn-step-next-frame"
                type="button"
                onClick={() => onStepFrame(1)}
                className="h-7 px-2 rounded-md bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/40 text-blue-300 text-[11px] font-medium flex items-center gap-0.5 transition-all cursor-pointer"
                title="1フレーム進む (+1/30秒)"
              >
                <span className="font-mono-time">1f</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                id="btn-micro-split"
                type="button"
                onClick={onSplit}
                className="h-7 px-2 rounded-md bg-blue-500 hover:bg-blue-400 text-white text-[11px] font-semibold flex items-center gap-1 shadow-sm transition-all cursor-pointer"
                title="現在位置で分割 (S)"
              >
                <Scissors className="w-3 h-3" />
                <span>分割</span>
              </button>
            </>
          )}
        </div>

        {/* Right: Fullscreen Toggle */}
        <div className="flex items-center justify-end min-w-[86px]">
          <button
            id="btn-fullscreen-preview"
            type="button"
            onClick={onToggleFullscreen}
            className="w-8 h-8 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
            title={isFullscreen ? '通常表示へ戻す' : 'プレビュー拡大'}
            aria-label="全画面表示切替"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </section>
  );
};
