import React from 'react';
import { Magnet, ZoomIn, ZoomOut } from 'lucide-react';
import {
  BASE_PPS,
  MAX_PPS,
  getRulerLodConfig,
  ppsToSliderValue,
  ppsToZoomFactor,
  sliderValueToPps,
} from '../utils/timelineMath';

interface ZoomControlBarProps {
  pixelsPerSecond: number;
  snapEnabled: boolean;
  onZoomChange: (nextPps: number) => void;
  onFitAll: () => void;
  onToggleSnap: () => void;
}

export const ZoomControlBar: React.FC<ZoomControlBarProps> = ({
  pixelsPerSecond,
  snapEnabled,
  onZoomChange,
  onFitAll,
  onToggleSnap,
}) => {
  const zoomFactor = ppsToZoomFactor(pixelsPerSecond);
  const lod = getRulerLodConfig(pixelsPerSecond);
  const sliderVal = ppsToSliderValue(pixelsPerSecond);

  return (
    <div className="px-3 py-1.5 bg-[#0c1220] border-b border-slate-800/90 flex items-center justify-between gap-2 text-[11px]">
      {/* Left: One-tap Zoom Presets */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          id="btn-zoom-fit"
          type="button"
          onClick={onFitAll}
          className="px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 font-medium border border-slate-700/70 transition-colors cursor-pointer"
          title="プロジェクト全体を表示 (Fit)"
        >
          全体
        </button>
        <button
          id="btn-zoom-standard"
          type="button"
          onClick={() => onZoomChange(BASE_PPS)}
          className={`px-2 py-0.5 rounded font-medium border transition-colors cursor-pointer ${
            Math.abs(pixelsPerSecond - BASE_PPS) < 4
              ? 'bg-blue-500/20 border-blue-400/70 text-blue-300'
              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700/70'
          }`}
          title="標準ズーム (1.0x)"
        >
          標準
        </button>
        <button
          id="btn-zoom-detail"
          type="button"
          onClick={() => onZoomChange(MAX_PPS)}
          className={`px-2 py-0.5 rounded font-medium border transition-colors cursor-pointer ${
            pixelsPerSecond >= 200
              ? 'bg-blue-500/20 border-blue-400/70 text-blue-300'
              : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700/70'
          }`}
          title="最大拡大・フレーム単位編集"
        >
          詳細
        </button>
      </div>

      {/* Center: Logarithmic Zoom Slider + Live Multiplier & LOD */}
      <div className="flex items-center gap-1.5 flex-1 max-w-[170px]">
        <button
          id="btn-zoom-out"
          type="button"
          onClick={() => onZoomChange(pixelsPerSecond / 1.5)}
          className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
          aria-label="縮小"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <input
          id="timeline-zoom-slider"
          type="range"
          min={0}
          max={100}
          step={0.5}
          value={sliderVal}
          onChange={(e) => onZoomChange(sliderValueToPps(Number(e.target.value)))}
          className="zoom-range flex-1 min-w-[54px]"
          aria-label="タイムラインズーム倍率"
        />
        <button
          id="btn-zoom-in"
          type="button"
          onClick={() => onZoomChange(pixelsPerSecond * 1.5)}
          className="p-0.5 text-slate-400 hover:text-white cursor-pointer"
          aria-label="拡大"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right: Multiplier Badge + LOD + Magnetic Snap Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          id="zoom-multiplier-badge"
          className="font-mono-time px-1.5 py-0.5 rounded bg-[#070b14] border border-slate-800 text-blue-300 font-semibold text-[10px]"
          title={`現在の目盛り粒度: ${lod.lodLabel}`}
        >
          {zoomFactor < 0.1 ? zoomFactor.toFixed(2) : zoomFactor.toFixed(1)}x
        </span>
        <button
          id="btn-toggle-snap"
          type="button"
          onClick={onToggleSnap}
          className={`p-1 rounded border transition-colors cursor-pointer ${
            snapEnabled
              ? 'bg-blue-500/20 border-blue-400/60 text-blue-300'
              : 'bg-slate-800/60 border-slate-700/60 text-slate-500'
          }`}
          title={
            snapEnabled
              ? 'スマートマグネット吸着 ON（ドラッグ中の長押し/Altで一時解除）'
              : 'マグネット吸着 OFF'
          }
          aria-label="マグネット吸着切替"
        >
          <Magnet className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
