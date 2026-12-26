import React from 'react';
import {
  Layers,
  Music,
  Scissors,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import type { ToolTabId } from '../types/editor';

interface BottomToolbarProps {
  activeTab: ToolTabId;
  hasSelectedClip: boolean;
  onSelectTab: (tab: ToolTabId) => void;
  onSplit: () => void;
  onDeleteSelected: () => void;
  onImportAudioClick: () => void;
  onAddTrackClip: (type: 'video' | 'audio' | 'text') => void;
}

const TOOL_ITEMS: Array<{ id: ToolTabId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'edit', label: 'Edit', icon: Scissors },
  { id: 'audio', label: '音源追加', icon: Music },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'overlay', label: 'Overlay', icon: Layers },
  { id: 'effects', label: 'Effects', icon: Sparkles },
  { id: 'filters', label: 'Filters', icon: SlidersHorizontal },
  { id: 'ratio', label: 'Ratio', icon: Smartphone },
];

export const BottomToolbar: React.FC<BottomToolbarProps> = ({
  activeTab,
  hasSelectedClip,
  onSelectTab,
  onSplit,
  onDeleteSelected,
  onImportAudioClick,
  onAddTrackClip,
}) => {
  return (
    <nav
      aria-label="編集ツールバー"
      className="shrink-0 bg-[#0b101b] border-t border-slate-800/90"
    >
      {/* Contextual quick action bar when a clip is selected */}
      {hasSelectedClip && (
        <div className="px-3 py-1.5 border-b border-slate-800/70 bg-[#0e1525] flex items-center justify-between gap-2 text-[11px]">
          <span className="text-slate-400">選択中クリップを編集</span>
          <div className="flex items-center gap-1.5">
            <button
              id="toolbar-btn-split"
              type="button"
              onClick={onSplit}
              className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-100 font-medium flex items-center gap-1 cursor-pointer"
            >
              <Scissors className="w-3 h-3 text-blue-400" />
              <span>分割</span>
            </button>
            <button
              id="toolbar-btn-delete"
              type="button"
              onClick={onDeleteSelected}
              className="px-2.5 py-1 rounded-md bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-medium flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>削除</span>
            </button>
          </div>
        </div>
      )}

      {/* Horizontally scrollable icon menu */}
      <div className="flex items-center gap-1 px-2 py-2 overflow-x-auto no-scrollbar">
        {TOOL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              id={`tool-tab-${item.id}`}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                if (item.id === 'audio') onImportAudioClick();
                if (item.id === 'text') onAddTrackClip('text');
              }}
              className={`min-w-[62px] py-1.5 px-2 rounded-lg flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer shrink-0 ${
                active
                  ? 'bg-blue-500/15 text-blue-400'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[10px] font-medium tracking-tight">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
