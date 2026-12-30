import React, { useMemo, useState } from 'react';
import { Copy, Music, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import type { Project, TrackColorKey } from '../types/studio';
import { formatRelativeTime, formatTimecode } from '../utils/format';

interface ProjectListScreenProps {
  projects: Project[];
  onOpenProject: (projectId: string) => void;
  onCreateProject: (mode: 'empty' | 'sample', title?: string) => void;
  onDuplicateProject: (projectId: string) => void;
  onDeleteProject: (projectId: string) => void;
}

const BAR_COLOR: Record<TrackColorKey, string> = {
  violet: 'bg-violet-400',
  emerald: 'bg-emerald-400',
  amber: 'bg-amber-400',
  cyan: 'bg-cyan-400',
  rose: 'bg-rose-400',
};

export const ProjectListScreen: React.FC<ProjectListScreenProps> = ({
  projects,
  onOpenProject,
  onCreateProject,
  onDuplicateProject,
  onDeleteProject,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.exportSettings.format.toLowerCase().includes(q) ||
        p.tracks.some((t) => t.name.toLowerCase().includes(q))
    );
  }, [projects, searchQuery]);

  const handleCreate = (mode: 'empty' | 'sample') => {
    onCreateProject(mode, newTitle);
    setNewTitle('');
    setNewModalOpen(false);
  };

  return (
    <div id="screen-projects" className="w-1/2 h-full flex flex-col bg-[#0a0a0f] relative">
      {/* Header */}
      <header className="shrink-0 glass border-b border-white/10 px-4 pt-3.5 pb-3 space-y-3 z-20">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-violet-500/25">
              <Music className="w-4 h-4 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white leading-none">
                MPE AI Studio
              </h1>
              <span className="text-[10px] text-cyan-400 font-medium">
                Multitrack AI Converter
              </span>
            </div>
          </div>

          <button
            id="btn-new-project"
            type="button"
            onClick={() => setNewModalOpen(true)}
            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:brightness-110 active:scale-95 text-white text-xs font-bold shadow-md shadow-violet-600/25 transition flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新規作成</span>
          </button>
        </div>

        {/* Search Input */}
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            id="project-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="プロジェクト名や形式で検索..."
            className="w-full min-h-[40px] bg-[#12121a] border border-white/10 focus:border-violet-500 rounded-xl pl-9 pr-8 py-2 text-xs text-white placeholder-zinc-500 outline-none transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 p-1 cursor-pointer"
              aria-label="検索クリア"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </header>

      {/* Project List */}
      <main className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3">
        <div className="flex items-center justify-between text-[11px] text-zinc-400 px-0.5">
          <span>最近のプロジェクト</span>
          <span id="project-count-label" className="font-mono-tabular text-zinc-500">
            {filtered.length} 件
          </span>
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-500 bg-[#12121a] border border-white/5 rounded-2xl">
            該当するプロジェクトがありません
          </div>
        ) : (
          <div id="project-list" className="space-y-3 pb-6">
            {filtered.map((project) => {
              const safeDur = Math.max(1, project.duration);
              return (
                <article
                  key={project.id}
                  data-project-card={project.id}
                  onClick={() => onOpenProject(project.id)}
                  className="bg-[#12121a] hover:bg-[#171722] border border-white/10 hover:border-violet-500/45 rounded-2xl p-3.5 space-y-2.5 transition cursor-pointer active:scale-[0.99]"
                >
                  {/* Card Top Row */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1.5">
                      <h2 className="text-sm font-bold text-white truncate">{project.title}</h2>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/15 border border-violet-500/30 text-[10px] font-medium text-violet-300">
                          {project.tracks.length} トラック
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[10px] font-mono-tabular text-zinc-300">
                          {formatTimecode(project.duration, false)}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/30 text-[10px] font-mono-tabular font-semibold text-cyan-300">
                          {project.exportSettings.format}
                        </span>
                      </div>
                    </div>

                    {/* Duplicate / Delete Actions */}
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        data-action="duplicate-project"
                        onClick={() => onDuplicateProject(project.id)}
                        className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400 hover:text-white flex items-center justify-center transition cursor-pointer"
                        title="複製"
                        aria-label="プロジェクトを複製"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        data-action="delete-project"
                        onClick={() => onDeleteProject(project.id)}
                        className="w-9 h-9 rounded-xl bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-400 flex items-center justify-center transition cursor-pointer"
                        title="削除"
                        aria-label="プロジェクトを削除"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Mini Multi-track Visual Preview */}
                  <div className="bg-[#09090e] border border-white/5 rounded-xl p-2 space-y-1.5 min-h-[40px] flex flex-col justify-center">
                    {project.tracks.slice(0, 3).map((track) => (
                      <div key={track.id} className="relative h-2 w-full rounded-full bg-white/[0.03] overflow-hidden">
                        {track.clips.map((clip) => {
                          const leftPct = Math.min(95, (clip.startTime / safeDur) * 100);
                          const widthPct = Math.max(8, Math.min(100 - leftPct, (clip.duration / safeDur) * 100));
                          return (
                            <div
                              key={clip.id}
                              style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                              className={`absolute top-0 bottom-0 rounded-full ${BAR_COLOR[track.color]} ${
                                track.muted ? 'opacity-30' : 'opacity-90'
                              }`}
                            />
                          );
                        })}
                      </div>
                    ))}
                  </div>

                  {/* Card Footer */}
                  <div className="flex items-center justify-between text-[11px] pt-0.5">
                    <span className="text-zinc-500">更新: {formatRelativeTime(project.updatedAt)}</span>
                    <span className="text-violet-400 font-medium">編集を開く →</span>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Footer Status */}
      <footer className="shrink-0 px-4 py-2.5 border-t border-white/5 bg-[#060609]/90 flex items-center justify-between text-[10px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          Client-Side Engine Ready
        </span>
        <span className="font-mono-tabular">Local Storage Sync</span>
      </footer>

      {/* New Project Modal */}
      {newModalOpen && (
        <div
          className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          onClick={() => setNewModalOpen(false)}
        >
          <div
            className="w-full bg-[#15151f] border border-white/15 rounded-2xl p-4 space-y-3.5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">新規プロジェクト作成</h3>
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="w-8 h-8 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              id="new-project-title-input"
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="プロジェクト名（任意）"
              className="w-full min-h-[42px] bg-[#0a0a0f] border border-white/15 focus:border-violet-500 rounded-xl px-3 py-2 text-xs text-white placeholder-zinc-500 outline-none"
            />

            <div className="grid grid-cols-2 gap-2.5">
              <button
                id="btn-create-empty-project"
                type="button"
                onClick={() => handleCreate('empty')}
                className="min-h-[48px] px-3 py-2.5 rounded-xl bg-[#1e1e2b] hover:bg-[#262636] border border-white/10 text-left transition cursor-pointer"
              >
                <div className="text-xs font-bold text-white">空で作成</div>
                <div className="text-[10px] text-zinc-400 mt-0.5">自分のファイルを追加</div>
              </button>
              <button
                id="btn-create-sample-project"
                type="button"
                onClick={() => handleCreate('sample')}
                className="min-h-[48px] px-3 py-2.5 rounded-xl bg-gradient-to-br from-violet-600/30 to-cyan-500/20 hover:brightness-110 border border-violet-500/40 text-left transition cursor-pointer"
              >
                <div className="text-xs font-bold text-white flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                  サンプル入り
                </div>
                <div className="text-[10px] text-zinc-300 mt-0.5">3トラック構成ですぐ試す</div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
