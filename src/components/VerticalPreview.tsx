import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Scissors,
  SkipBack,
} from 'lucide-react';
import { formatCompactDuration } from '../utils/timelineMath';

interface PlaybackBarProps {
  currentTime: number;
  totalDuration: number;
  isPlaying: boolean;
  hasClips: boolean;
  showMicroControls: boolean;
  onRewind: () => void;
  onTogglePlay: () => void;
  onStepFrame: (deltaFrames: number) => void;
  onSplit: () => void;
}

export const VerticalPreview: React.FC<PlaybackBarProps> = ({
  currentTime,
  totalDuration,
  isPlaying,
  hasClips,
  showMicroControls,
  onRewind,
  onTogglePlay,
  onStepFrame,
  onSplit,
}) => {
  return (
    <section className="shrink-0 bg-[#080d17] px-3 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
      {/* Left: Current / Total Time */}
      <div className="flex items-center gap-1 font-mono-time text-xs min-w-[84px]">
        <span id="preview-time-current" className="text-slate-100 font-semibold">
          {formatCompactDuration(currentTime)}
        </span>
        <span className="text-slate-500">/</span>
        <span id="preview-time-total" className="text-slate-400">
          {formatCompactDuration(totalDuration)}
        </span>
      </div>

      {/* Center: Rewind + Play/Pause + Zoom-linked Precision Micro Controls */}
      <div className="flex items-center gap-1.5">
        <button
          id="btn-rewind"
          type="button"
          onClick={onRewind}
          className="w-7 h-7 rounded-md bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          title="先頭へ戻る"
          aria-label="先頭へ戻る"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>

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
          disabled={!hasClips}
          className="w-9 h-9 rounded-full bg-slate-100 hover:bg-white text-slate-950 disabled:opacity-35 flex items-center justify-center shadow-md transition-transform active:scale-95 cursor-pointer disabled:cursor-not-allowed"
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
              disabled={!hasClips}
              className="h-7 px-2 rounded-md bg-blue-500 hover:bg-blue-400 text-white text-[11px] font-semibold flex items-center gap-1 shadow-sm disabled:opacity-35 transition-all cursor-pointer disabled:cursor-not-allowed"
              title="現在位置で分割 (S)"
            >
              <Scissors className="w-3 h-3" />
              <span>分割</span>
            </button>
          </>
        )}
      </div>

      {/* Right Spacer for visual balance */}
      <div className="min-w-[44px]" />
    </section>
  );
};
