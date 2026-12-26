import React from 'react';
import { Download, Home, MoreHorizontal, Redo2, Undo2 } from 'lucide-react';

interface TopHeaderProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onExport: () => void;
  onMenuAction: () => void;
}

export const TopHeader: React.FC<TopHeaderProps> = ({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onExport,
  onMenuAction,
}) => {
  return (
    <header className="h-12 shrink-0 bg-[#0b101b] border-b border-slate-800/80 px-3 flex items-center justify-between gap-2">
      {/* Left: Home */}
      <div className="flex items-center gap-1.5">
        <button
          id="btn-home"
          type="button"
          className="w-8 h-8 rounded-lg bg-slate-800/70 hover:bg-slate-700/80 text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
          title="ホーム"
          aria-label="ホーム"
        >
          <Home className="w-4 h-4" />
        </button>
      </div>

      {/* Center: Undo / Redo / Menu */}
      <div className="flex items-center gap-1">
        <button
          id="btn-undo"
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          className="w-8 h-8 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
          title="元に戻す (Ctrl/Cmd+Z)"
          aria-label="元に戻す"
        >
          <Undo2 className="w-4 h-4" />
        </button>
        <button
          id="btn-redo"
          type="button"
          onClick={onRedo}
          disabled={!canRedo}
          className="w-8 h-8 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-not-allowed"
          title="やり直す"
          aria-label="やり直す"
        >
          <Redo2 className="w-4 h-4" />
        </button>
        <button
          id="btn-more-menu"
          type="button"
          onClick={onMenuAction}
          className="w-8 h-8 rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
          title="マーカーを現在位置に追加"
          aria-label="メニュー"
        >
          <MoreHorizontal className="w-4 h-4" />
        </button>
      </div>

      {/* Right: Highlighted Export */}
      <button
        id="btn-export"
        type="button"
        onClick={onExport}
        className="px-3.5 py-1.5 rounded-lg bg-blue-500 hover:bg-blue-400 active:bg-blue-600 text-white text-xs font-semibold shadow-md shadow-blue-500/25 flex items-center gap-1.5 transition-colors cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Export</span>
      </button>
    </header>
  );
};
