import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  FileAudio,
  Film,
  Loader2,
  Mic,
  Minus,
  Music,
  Pause,
  Play,
  Plus,
  SkipBack,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { executeAiJsonCommand } from '../ai/aiCommandEngine';
import {
  importLocalFileClientSide,
  importSampleTrackWithProgress,
  playPreviewAudio,
  releaseClipResources,
  stopPreviewAudio,
  syncStreamingPlayback,
  updateLivePreviewAudio,
} from '../engine/clientMediaEngine';
import type {
  AiChatMessage,
  Clip,
  ExportSettings,
  ProgressState,
  Project,
  Track,
  TrackColorKey,
} from '../types/studio';
import { formatBytes, formatTimecode } from '../utils/format';
import { clampPps, getAdaptiveRulerConfig } from '../utils/zoomLod';
import { ExportModal } from './ExportModal';
import { JsonInspectorModal } from './JsonInspectorModal';
import { TimelineMinimapBar } from './TimelineMinimapBar';
import { VirtualizedTrackCanvas } from './VirtualizedTrackCanvas';

interface EditorScreenProps {
  project: Project;
  isActive: boolean;
  onBack: () => void;
  onRenameProject: (title: string) => void;
  onToggleMute: (trackId: string) => void;
  onToggleSolo: (trackId: string) => void;
  onSetTrackVolume: (trackId: string, volume: number) => void;
  onAddTrackWithClip: (name: string, type: Track['type'], clip: Clip) => { trackId: string; clipId: string };
  onDeleteTrack: (trackId: string) => void;
  onUpdateClip: (trackId: string, clipId: string, patch: Partial<Clip>) => void;
  onDeleteClip: (trackId: string, clipId: string) => void;
  onUpdateExportSettings: (patch: Partial<ExportSettings>) => void;
  onReplaceProject: (nextProject: Project) => void;
}

const TRACK_BADGE: Record<TrackColorKey, { badgeBg: string; badgeText: string }> = {
  violet: { badgeBg: 'bg-violet-500/20 border-violet-500/40', badgeText: 'text-violet-300' },
  emerald: { badgeBg: 'bg-emerald-500/20 border-emerald-500/40', badgeText: 'text-emerald-300' },
  amber: { badgeBg: 'bg-amber-500/20 border-amber-500/40', badgeText: 'text-amber-300' },
  cyan: { badgeBg: 'bg-cyan-500/20 border-cyan-500/40', badgeText: 'text-cyan-300' },
  rose: { badgeBg: 'bg-rose-500/20 border-rose-500/40', badgeText: 'text-rose-300' },
};

const QUICK_AI_CHIPS = [
  'BGMを25%に下げる',
  'Track 2を3秒後から開始',
  '最初5秒をカット',
  'SNS用に最適化',
  'Track 2をミュート',
  'WAVに変換',
];

const SAMPLE_IMPORT_PRESETS = [
  {
    name: 'ラジオ本編 (60分)',
    fileName: 'radio_show_60min.mp3',
    type: 'audio' as const,
    duration: 3600,
    format: 'MP3',
    sizeBytes: 86_400_000,
  },
  {
    name: 'チルBGM (60分)',
    fileName: 'radio_bgm_60min.mp3',
    type: 'audio' as const,
    duration: 3600,
    format: 'MP3',
    sizeBytes: 57_600_000,
  },
  {
    name: 'ナレーション追加',
    fileName: 'narration_take2.wav',
    type: 'audio' as const,
    duration: 24,
    format: 'WAV',
    sizeBytes: 4_233_600,
  },
  {
    name: '効果音ベル',
    fileName: 'chime_sparkle.wav',
    type: 'audio' as const,
    duration: 4,
    format: 'WAV',
    sizeBytes: 705_600,
  },
];

export const EditorScreen: React.FC<EditorScreenProps> = ({
  project,
  isActive,
  onBack,
  onRenameProject,
  onToggleMute,
  onToggleSolo,
  onSetTrackVolume,
  onAddTrackWithClip,
  onDeleteTrack,
  onUpdateClip,
  onDeleteClip,
  onUpdateExportSettings,
  onReplaceProject,
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [meterLevel, setMeterLevel] = useState(0);
  const [selected, setSelected] = useState<{ trackId: string; clipId: string } | null>(() => {
    const firstTrack = project.tracks.find((t) => t.clips.length > 0);
    return firstTrack ? { trackId: firstTrack.id, clipId: firstTrack.clips[0].id } : null;
  });

  // Virtualized viewport & zoom state (0.04 px/s for 2h overview -> 100 px/s for 1s precision)
  const timelineViewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(290);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(7.5);
  const [scrollLeft, setScrollLeft] = useState(0);
  const [isPinching, setIsPinching] = useState(false);

  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(project.title);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [addSheetOpen, setAddSheetOpen] = useState(false);

  const [importProgress, setImportProgress] = useState<ProgressState>({
    phase: 'idle',
    percentage: 0,
    statusText: '',
  });
  const importAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [aiInput, setAiInput] = useState('');
  const [aiMessages, setAiMessages] = useState<AiChatMessage[]>([]);
  const [chatExpanded, setChatExpanded] = useState(false);
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());

  const rafRef = useRef<number | null>(null);
  const lastFrameRef = useRef(0);
  const projectRef = useRef(project);
  projectRef.current = project;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const ppsRef = useRef(pixelsPerSecond);
  ppsRef.current = pixelsPerSecond;
  const scrollLeftRef = useRef(scrollLeft);
  scrollLeftRef.current = scrollLeft;

  // Touch pinch & horizontal pan refs
  const pinchRef = useRef<{
    startDist: number;
    startPps: number;
    anchorTime: number;
    midX: number;
  } | null>(null);
  const panRef = useRef<{
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  } | null>(null);

  const totalTimelineDuration = useMemo(
    () => Math.max(45, project.duration + Math.max(10, project.duration * 0.05)),
    [project.duration]
  );

  const clampScroll = useCallback(
    (rawScroll: number, pps: number) => {
      const maxScroll = Math.max(0, totalTimelineDuration * pps - viewportWidth * 0.65);
      return Math.max(0, Math.min(maxScroll, rawScroll));
    },
    [totalTimelineDuration, viewportWidth]
  );

  // Measure timeline viewport width cleanly
  useEffect(() => {
    const el = timelineViewportRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      if (w > 0) setViewportWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset transient state & fit zoom nicely when switching projects
  useEffect(() => {
    setIsPlaying(false);
    stopPreviewAudio();
    setCurrentTime(0);
    setMeterLevel(0);
    setScrollLeft(0);
    setDraftTitle(project.title);
    const fitPps = clampPps((280 - 20) / Math.max(15, project.duration || 45));
    setPixelsPerSecond(Math.max(fitPps, project.duration > 300 ? fitPps : 7.5));
    const first = project.tracks.find((t) => t.clips.length > 0);
    setSelected(first ? { trackId: first.id, clipId: first.clips[0].id } : null);
    setAiMessages([]);
  }, [project.id]);

  // Stop & release active streaming decks on navigation or unmount
  useEffect(() => {
    if (!isActive && isPlaying) {
      setIsPlaying(false);
      stopPreviewAudio();
    }
  }, [isActive, isPlaying]);

  useEffect(() => {
    return () => {
      stopPreviewAudio();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  // Live-update streaming GainNodes when Fade Out / volume / mute / solo changes during playback
  useEffect(() => {
    if (isPlaying) {
      updateLivePreviewAudio(project, currentTimeRef.current);
    }
  }, [isPlaying, project]);

  // Master-clock playback loop + streaming audio sync + fade-attenuated Master Out meter
  useEffect(() => {
    if (!isPlaying) {
      stopPreviewAudio();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      setMeterLevel(0);
      return;
    }

    void playPreviewAudio(projectRef.current, currentTimeRef.current);
    lastFrameRef.current = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastFrameRef.current) / 1000;
      lastFrameRef.current = now;
      const liveProject = projectRef.current;
      const totalDur = Math.max(1, liveProject.duration);

      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= totalDur) {
          setIsPlaying(false);
          stopPreviewAudio();
          setMeterLevel(0);
          return totalDur;
        }

        // Synchronize all HTML5 <audio> streaming decks & GainNodes to master clock
        syncStreamingPlayback(liveProject, next);

        // Compute visual master output level with Fade-In / Fade-Out attenuation
        const anySolo = liveProject.tracks.some((t) => t.solo);
        let energy = 0;
        for (const tr of liveProject.tracks) {
          if (tr.muted || (anySolo && !tr.solo) || tr.volume <= 0) continue;
          for (const c of tr.clips) {
            const clipEnd = c.startTime + c.duration;
            if (next >= c.startTime && next <= clipEnd) {
              const elapsed = next - c.startTime;
              const remaining = clipEnd - next;
              let fadeMult = 1;
              if (c.fadeIn > 0 && elapsed < c.fadeIn) {
                fadeMult = Math.min(fadeMult, Math.max(0, elapsed / c.fadeIn));
              }
              if (c.fadeOut > 0 && remaining < c.fadeOut) {
                fadeMult = Math.min(fadeMult, Math.max(0, remaining / c.fadeOut));
              }

              const rel = elapsed / Math.max(0.1, c.duration);
              const bars = c.metadata.waveformPreview;
              const barIdx = Math.min(bars.length - 1, Math.floor(rel * bars.length));
              const samplePeak = bars[barIdx] ?? 0.5;
              const pulse = 0.78 + 0.22 * Math.sin(next * 19 + barIdx);
              energy += samplePeak * pulse * fadeMult * (tr.volume / 100) * (c.volume / 100) * 0.55;
            }
          }
        }
        setMeterLevel(Math.min(100, Math.round(energy * 100)));
        return next;
      });

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      stopPreviewAudio();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying]);

  // Anchor-preserving zoom helper (keeps anchorTime pinned at anchorScreenX)
  const applyAnchoredZoom = useCallback(
    (nextPpsRaw: number, anchorScreenX?: number) => {
      const nextPps = clampPps(nextPpsRaw);
      const oldPps = ppsRef.current;
      const anchorX =
        anchorScreenX !== undefined
          ? anchorScreenX
          : Math.max(
              0,
              Math.min(viewportWidth, currentTimeRef.current * oldPps - scrollLeftRef.current)
            );
      const anchorTime = (scrollLeftRef.current + anchorX) / oldPps;
      const nextScroll = clampScroll(anchorTime * nextPps - anchorX, nextPps);
      setPixelsPerSecond(nextPps);
      setScrollLeft(nextScroll);
    },
    [clampScroll, viewportWidth]
  );

  // Zoom presets for 1-2h radio editing: 全体 (Fit), 1分, 5秒
  const handleZoomFit = () => {
    const dur = Math.max(15, project.duration);
    const fitPps = clampPps((viewportWidth - 16) / dur);
    setPixelsPerSecond(fitPps);
    setScrollLeft(0);
  };

  const handleZoomPresetWindow = (windowSeconds: number) => {
    const nextPps = clampPps(viewportWidth / windowSeconds);
    const nextScroll = clampScroll(currentTimeRef.current * nextPps - viewportWidth * 0.35, nextPps);
    setPixelsPerSecond(nextPps);
    setScrollLeft(nextScroll);
  };

  // Two-finger Pinch-to-Zoom & single-finger horizontal pan on timeline viewport
  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      panRef.current = null;
      setIsPinching(true);
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const rect = e.currentTarget.getBoundingClientRect();
      const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
      const anchorTime = (scrollLeftRef.current + midX) / ppsRef.current;
      pinchRef.current = {
        startDist: dist,
        startPps: ppsRef.current,
        anchorTime,
        midX,
      };
    } else if (e.touches.length === 1 && !pinchRef.current) {
      panRef.current = {
        startX: e.touches[0].clientX,
        startScrollLeft: scrollLeftRef.current,
        moved: false,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current) {
      e.preventDefault();
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const ratio = dist / pinchRef.current.startDist;
      const nextPps = clampPps(pinchRef.current.startPps * ratio);
      const nextScroll = clampScroll(
        pinchRef.current.anchorTime * nextPps - pinchRef.current.midX,
        nextPps
      );
      setPixelsPerSecond(nextPps);
      setScrollLeft(nextScroll);
    } else if (e.touches.length === 1 && panRef.current && !pinchRef.current) {
      const dx = e.touches[0].clientX - panRef.current.startX;
      if (Math.abs(dx) > 4) panRef.current.moved = true;
      setScrollLeft(clampScroll(panRef.current.startScrollLeft - dx, ppsRef.current));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2 && pinchRef.current) {
      pinchRef.current = null;
      // Delay re-enabling tap slightly to avoid accidental clip tap on finger lift
      window.setTimeout(() => setIsPinching(false), 120);
    }
    if (e.touches.length === 0) {
      panRef.current = null;
    }
  };

  // Desktop Ctrl/Cmd+Wheel anchor zoom + horizontal wheel pan
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const factor = Math.exp(-e.deltaY * 0.0045);
      applyAnchoredZoom(ppsRef.current * factor, cursorX);
    } else if (Math.abs(e.deltaX) > 0 || e.shiftKey) {
      const delta = Math.abs(e.deltaX) > 0 ? e.deltaX : e.deltaY;
      setScrollLeft((prev) => clampScroll(prev + delta, ppsRef.current));
    }
  };

  const selectedTrack = useMemo(
    () => (selected ? project.tracks.find((t) => t.id === selected.trackId) ?? null : null),
    [project.tracks, selected]
  );

  const selectedClip = useMemo(
    () =>
      selectedTrack && selected
        ? selectedTrack.clips.find((c) => c.id === selected.clipId) ?? null
        : null,
    [selected, selectedTrack]
  );

  const triggerHighlight = (ids: string[]) => {
    if (ids.length === 0) return;
    setHighlightedIds(new Set(ids));
    window.setTimeout(() => setHighlightedIds(new Set()), 1250);
  };

  const handleAiSubmit = (promptText: string) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setIsPlaying(false);

    const result = executeAiJsonCommand(project, trimmed, selected?.trackId ?? null);
    onReplaceProject(result.project);
    triggerHighlight([...result.affectedTrackIds, ...result.affectedClipIds]);

    const nowLabel = new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
    setAiMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, role: 'user', text: trimmed, timestamp: nowLabel },
      {
        id: `a_${Date.now() + 1}`,
        role: 'assistant',
        text: result.summary,
        toolCall: result.toolCall,
        timestamp: nowLabel,
      },
    ]);
    setAiInput('');
  };

  const handleLocalFileChange = async (files: FileList) => {
    const file = files[0];
    if (!file) return;
    setAddSheetOpen(false);
    setIsPlaying(false);

    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      const { trackName, trackType, clip } = await importLocalFileClientSide(
        file,
        setImportProgress,
        controller.signal
      );
      const created = onAddTrackWithClip(trackName, trackType, clip);
      setSelected(created);
      triggerHighlight([created.trackId, created.clipId]);
      // Auto-fit timeline when a long-form (>5 min) file is added so the full track is visible
      if (clip.duration > 300) {
        const fitPps = clampPps((viewportWidth - 16) / clip.duration);
        setPixelsPerSecond(fitPps);
        setScrollLeft(0);
      }
      window.setTimeout(() => {
        setImportProgress({ phase: 'idle', percentage: 0, statusText: '' });
      }, 900);
    } catch (err) {
      if (controller.signal.aborted) {
        setImportProgress({ phase: 'idle', percentage: 0, statusText: '' });
        return;
      }
      setImportProgress({
        phase: 'error',
        percentage: 0,
        statusText: err instanceof Error ? err.message : '読み込みエラー',
      });
    }
  };

  const handleSampleImport = async (preset: (typeof SAMPLE_IMPORT_PRESETS)[number]) => {
    setAddSheetOpen(false);
    setIsPlaying(false);
    const controller = new AbortController();
    importAbortRef.current = controller;

    try {
      const { trackName, trackType, clip } = await importSampleTrackWithProgress(
        preset,
        setImportProgress,
        controller.signal
      );
      const created = onAddTrackWithClip(trackName, trackType, clip);
      setSelected(created);
      triggerHighlight([created.trackId, created.clipId]);
      if (clip.duration > 300) {
        const fitPps = clampPps((viewportWidth - 16) / clip.duration);
        setPixelsPerSecond(fitPps);
        setScrollLeft(0);
      }
      window.setTimeout(() => {
        setImportProgress({ phase: 'idle', percentage: 0, statusText: '' });
      }, 900);
    } catch {
      setImportProgress({ phase: 'idle', percentage: 0, statusText: '' });
    }
  };

  // Virtualized visible window & adaptive LOD ruler ticks
  const visibleStartTime = scrollLeft / pixelsPerSecond;
  const visibleEndTime = (scrollLeft + viewportWidth) / pixelsPerSecond;
  const rulerLod = getAdaptiveRulerConfig(pixelsPerSecond);

  const visibleRulerTicks = useMemo(() => {
    const first = Math.max(0, Math.floor(visibleStartTime / rulerLod.majorSec) * rulerLod.majorSec);
    const last = visibleEndTime + rulerLod.majorSec;
    const ticks: number[] = [];
    for (let t = first; t <= last && ticks.length < 40; t += rulerLod.majorSec) {
      ticks.push(Number(t.toFixed(2)));
    }
    return ticks;
  }, [rulerLod.majorSec, visibleEndTime, visibleStartTime]);

  const playheadScreenX = currentTime * pixelsPerSecond - scrollLeft;
  const latestAiReply = [...aiMessages].reverse().find((m) => m.role === 'assistant');

  return (
    <div id="screen-editor" className="w-1/2 h-full flex flex-col bg-[#0a0a0f] relative">
      {/* Hidden local file input */}
      <input
        ref={fileInputRef}
        id="editor-file-input"
        type="file"
        accept="audio/*,video/*,.mp3,.wav,.m4a,.mp4,.mov,.mid,.midi"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleLocalFileChange(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* A. Top Header */}
      <header className="shrink-0 glass border-b border-white/10 px-3 py-2.5 flex items-center justify-between gap-2 z-20">
        <button
          id="btn-back-projects"
          type="button"
          onClick={() => {
            setIsPlaying(false);
            stopPreviewAudio();
            onBack();
          }}
          className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 active:scale-95 text-xs font-medium text-zinc-200 flex items-center gap-1 shrink-0 transition cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>プロジェクト</span>
        </button>

        <div className="min-w-0 flex-1 text-center">
          {editingTitle ? (
            <input
              id="editor-title-input"
              type="text"
              autoFocus
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={() => {
                onRenameProject(draftTitle);
                setEditingTitle(false);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  onRenameProject(draftTitle);
                  setEditingTitle(false);
                }
              }}
              className="w-full bg-[#1b1b26] border border-violet-500 rounded-lg px-2 py-0.5 text-xs font-bold text-white text-center outline-none"
            />
          ) : (
            <button
              id="editor-project-title"
              type="button"
              onClick={() => {
                setDraftTitle(project.title);
                setEditingTitle(true);
              }}
              className="w-full text-xs font-bold text-white truncate hover:text-violet-300 transition cursor-pointer"
              title="タップしてプロジェクト名を変更"
            >
              {project.title}
            </button>
          )}
          <div className="text-[10px] font-mono-tabular text-cyan-400 truncate">
            {project.exportSettings.format} • {project.tracks.length} Tracks • 品質{' '}
            {project.exportSettings.quality}%
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            id="btn-open-json"
            type="button"
            onClick={() => setJsonOpen(true)}
            className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 active:scale-95 border border-violet-500/30 text-[10px] font-mono-tabular font-semibold text-violet-300 transition cursor-pointer"
          >
            {'{ } JSON'}
          </button>
          <button
            id="btn-open-export"
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setExportOpen(true);
            }}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:brightness-110 active:scale-95 text-[11px] font-bold text-white shadow shadow-violet-600/30 transition cursor-pointer"
          >
            書き出し
          </button>
        </div>
      </header>

      {/* B. Transport & Preview Bar */}
      <section className="shrink-0 bg-[#12121a]/95 border-b border-white/10 px-3.5 py-2 flex items-center justify-between gap-2 z-10">
        <div className="flex items-center gap-1.5">
          <button
            id="btn-rewind"
            type="button"
            onClick={() => {
              setIsPlaying(false);
              setCurrentTime(0);
              setScrollLeft(0);
            }}
            className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 active:scale-95 flex items-center justify-center text-zinc-300 transition cursor-pointer"
            title="先頭へ戻る"
            aria-label="先頭へ戻る"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            id="btn-play-pause"
            type="button"
            onClick={() => {
              if (!isPlaying && currentTime >= project.duration) setCurrentTime(0);
              setIsPlaying((v) => !v);
            }}
            className="w-11 h-10 rounded-xl bg-violet-600 hover:bg-violet-500 active:scale-95 flex items-center justify-center text-white shadow-md shadow-violet-600/30 transition cursor-pointer"
            title="再生 / 一時停止"
            aria-label={isPlaying ? '一時停止' : '再生'}
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>
        </div>

        {/* Timecode (supports H:MM:SS.f for 1-2h radio) */}
        <div className="flex items-baseline gap-1 font-mono-tabular bg-black/45 px-2.5 py-1.5 rounded-lg border border-white/5">
          <span id="time-current" className="text-xs font-bold text-white">
            {formatTimecode(currentTime, true)}
          </span>
          <span className="text-[10px] text-zinc-500">/</span>
          <span id="time-total" className="text-[11px] text-zinc-400">
            {formatTimecode(project.duration, false)}
          </span>
        </div>

        {/* Master Out Level Meter */}
        <div className="flex flex-col items-end gap-1">
          <span className="text-[9px] font-mono-tabular text-zinc-500 uppercase">Master Out</span>
          <div className="w-16 h-2.5 rounded-full bg-black/65 overflow-hidden p-[1px] border border-white/10">
            <div
              id="master-level-meter"
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-all duration-75"
              style={{ width: `${meterLevel}%` }}
            />
          </div>
        </div>
      </section>

      {/* Scrollable Main Area: Minimap + Zoom Presets + Virtualized Timeline + Clip Editor */}
      <main className="flex-1 overflow-y-auto flex flex-col">
        {/* C. Multi-Track Virtualized Timeline */}
        <section className="border-b border-white/10 bg-[#0d0d14] relative">
          {/* Full-Project Overview Minimap (instant jump for 1-2h radio) */}
          <TimelineMinimapBar
            tracks={project.tracks}
            totalDuration={Math.max(project.duration, 10)}
            currentTime={currentTime}
            visibleStartTime={visibleStartTime}
            visibleEndTime={visibleEndTime}
            onJumpToTime={(targetSec) => {
              setCurrentTime(targetSec);
              const nextScroll = clampScroll(
                targetSec * pixelsPerSecond - viewportWidth * 0.35,
                pixelsPerSecond
              );
              setScrollLeft(nextScroll);
              if (isPlaying) syncStreamingPlayback(project, targetSec);
            }}
          />

          {/* One-Tap Zoom Presets + Adaptive LOD Indicator */}
          <div className="px-3 py-1.5 bg-[#0e0e17] border-b border-white/10 flex items-center justify-between gap-1.5 text-[10px] select-none">
            <div className="flex items-center gap-1">
              <button
                id="btn-zoom-fit"
                type="button"
                onClick={handleZoomFit}
                className="min-h-[28px] px-2 rounded-md bg-[#1b1b26] hover:bg-violet-600/30 border border-white/10 text-zinc-200 font-medium transition cursor-pointer"
              >
                全体
              </button>
              <button
                id="btn-zoom-1m"
                type="button"
                onClick={() => handleZoomPresetWindow(60)}
                className="min-h-[28px] px-2 rounded-md bg-[#1b1b26] hover:bg-violet-600/30 border border-white/10 text-zinc-200 font-medium transition cursor-pointer"
              >
                1分
              </button>
              <button
                id="btn-zoom-5s"
                type="button"
                onClick={() => handleZoomPresetWindow(5)}
                className="min-h-[28px] px-2 rounded-md bg-[#1b1b26] hover:bg-violet-600/30 border border-white/10 text-zinc-200 font-medium transition cursor-pointer"
              >
                5秒
              </button>
            </div>

            <span id="zoom-lod-badge" className="font-mono-tabular text-cyan-300 font-semibold">
              {rulerLod.lodLabel}
            </span>

            <div className="flex items-center gap-1">
              <button
                id="btn-zoom-out"
                type="button"
                onClick={() => applyAnchoredZoom(pixelsPerSecond / 1.8)}
                className="w-7 h-7 rounded-md bg-[#1b1b26] hover:bg-white/10 border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                aria-label="タイムライン縮小"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                id="btn-zoom-in"
                type="button"
                onClick={() => applyAnchoredZoom(pixelsPerSecond * 1.8)}
                className="w-7 h-7 rounded-md bg-[#1b1b26] hover:bg-white/10 border border-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                aria-label="タイムライン拡大"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Import Progress Inline Overlay */}
          {importProgress.phase !== 'idle' && (
            <div
              id="import-progress-overlay"
              className="px-3.5 py-2.5 bg-violet-950/85 border-b border-violet-500/40 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 text-violet-100 font-medium truncate">
                  {importProgress.phase === 'importing' && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400 shrink-0" />
                  )}
                  <span id="import-status-text">{importProgress.statusText}</span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {importProgress.totalSize && (
                    <span className="text-[10px] font-mono-tabular text-zinc-400">
                      {formatBytes(importProgress.transferredSize ?? 0)} /{' '}
                      {formatBytes(importProgress.totalSize)}
                    </span>
                  )}
                  <span
                    id="import-percentage-value"
                    className="font-mono-tabular text-sm font-bold text-cyan-300"
                  >
                    {importProgress.percentage}%
                  </span>
                  {importProgress.phase === 'importing' && (
                    <button
                      type="button"
                      onClick={() => importAbortRef.current?.abort()}
                      className="text-[10px] text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded bg-rose-500/20 cursor-pointer"
                    >
                      中断
                    </button>
                  )}
                </div>
              </div>
              <div className="w-full h-1.5 rounded-full bg-black/60 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-400 to-cyan-400 transition-all duration-100"
                  style={{ width: `${importProgress.percentage}%` }}
                />
              </div>
            </div>
          )}

          {/* Timeline Split Grid: Fixed Left Track Headers + Virtualized Pinch-Zoomable Viewport */}
          <div className="flex">
            {/* Fixed Left Track Header Column */}
            <div className="w-[122px] shrink-0 border-r border-white/10 bg-[#12121a] z-10">
              <div className="h-8 px-2.5 border-b border-white/10 flex items-center justify-between">
                <span className="text-[10px] font-mono-tabular font-semibold text-zinc-400 uppercase">
                  TRACKS
                </span>
                <button
                  id="btn-add-track-header"
                  type="button"
                  onClick={() => setAddSheetOpen(true)}
                  className="px-2 py-0.5 rounded-md bg-violet-500/20 hover:bg-violet-500/35 border border-violet-500/40 text-[10px] font-bold text-violet-200 transition cursor-pointer"
                >
                  + 追加
                </button>
              </div>

              {project.tracks.map((track) => {
                const isHi = highlightedIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    data-track-header={track.id}
                    className={`h-[72px] px-2.5 py-2 border-b border-white/5 flex flex-col justify-between ${
                      isHi ? 'ai-updated' : ''
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {track.type === 'video' ? (
                        <Film className="w-3 h-3 text-cyan-400 shrink-0" />
                      ) : track.type === 'midi' ? (
                        <Sparkles className="w-3 h-3 text-amber-400 shrink-0" />
                      ) : track.color === 'violet' ? (
                        <Mic className="w-3 h-3 text-violet-400 shrink-0" />
                      ) : (
                        <Music className="w-3 h-3 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-[11px] font-semibold text-zinc-100 truncate">
                        {track.name}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onToggleMute(track.id)}
                          className={`w-7 h-7 rounded-md text-[10px] font-bold transition cursor-pointer ${
                            track.muted
                              ? 'bg-rose-500 text-white'
                              : 'bg-[#1b1b26] text-zinc-400 hover:text-white'
                          }`}
                          title="ミュート"
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleSolo(track.id)}
                          className={`w-7 h-7 rounded-md text-[10px] font-bold transition cursor-pointer ${
                            track.solo
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-[#1b1b26] text-zinc-400 hover:text-white'
                          }`}
                          title="ソロ"
                        >
                          S
                        </button>
                      </div>
                      <span className="font-mono-tabular text-[10px] text-zinc-400">
                        {track.volume}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Right Virtualized Pinch-Zoomable Viewport (touch-action: pan-y prevents page pinch zoom!) */}
            <div
              ref={timelineViewportRef}
              id="timeline-pinch-viewport"
              style={{ touchAction: 'pan-y' }}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              onTouchCancel={handleTouchEnd}
              onWheel={handleWheel}
              className="flex-1 overflow-hidden relative select-none"
            >
              {/* Virtualized Adaptive Time Ruler */}
              <div
                id="timeline-ruler"
                onClick={(e) => {
                  if (isPinching) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const sec = Math.max(0, (scrollLeft + (e.clientX - rect.left)) / pixelsPerSecond);
                  setCurrentTime(Number(sec.toFixed(1)));
                  if (isPlaying) syncStreamingPlayback(project, sec);
                }}
                className="h-8 border-b border-white/10 bg-[#0f0f17] relative cursor-pointer overflow-hidden"
              >
                {visibleRulerTicks.map((sec) => {
                  const x = sec * pixelsPerSecond - scrollLeft;
                  return (
                    <div
                      key={sec}
                      style={{ left: `${x}px` }}
                      className="absolute top-0 bottom-0 border-l border-white/15 pl-1 flex items-center pointer-events-none"
                    >
                      <span className="font-mono-tabular text-[9px] text-zinc-400 whitespace-nowrap">
                        {rulerLod.formatTick(sec)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Viewport-Fixed Virtualized Canvas Track Lanes */}
              {project.tracks.map((track, tIdx) => {
                const anySolo = project.tracks.some((t) => t.solo);
                const isSilenced = track.muted || (anySolo && !track.solo);
                return (
                  <VirtualizedTrackCanvas
                    key={track.id}
                    track={track}
                    trackIndex={tIdx}
                    viewportWidth={viewportWidth}
                    scrollLeft={scrollLeft}
                    pixelsPerSecond={pixelsPerSecond}
                    selectedClipId={selected?.clipId ?? null}
                    isSilenced={isSilenced}
                    isPinching={isPinching}
                    highlightedIds={highlightedIds}
                    onSelectClip={(trackId, clipId) => setSelected({ trackId, clipId })}
                  />
                );
              })}

              {/* Red Vertical Playhead (positioned inside viewport) */}
              {playheadScreenX >= -4 && playheadScreenX <= viewportWidth + 4 && (
                <div
                  id="timeline-playhead"
                  style={{ left: `${playheadScreenX}px` }}
                  className="absolute top-0 bottom-0 w-[2px] bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] pointer-events-none z-20"
                >
                  <div className="w-2.5 h-2.5 -ml-[4px] bg-rose-500 rounded-b-sm" />
                </div>
              )}
            </div>
          </div>

          {/* Add Track / File Button */}
          <div className="p-3 bg-[#0a0a0f]">
            <button
              id="btn-add-track-bottom"
              type="button"
              onClick={() => setAddSheetOpen(true)}
              className="w-full min-h-[44px] rounded-xl border border-dashed border-white/15 hover:border-violet-400/60 hover:bg-violet-500/10 text-zinc-300 text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="w-4 h-4 text-violet-400" />
              <span>トラックを追加（音声・長尺ラジオ・ファイル読込）</span>
            </button>
          </div>
        </section>

        {/* D. Clip Individual Edit Panel (Manual Controls) */}
        <section className="p-3.5 space-y-3 bg-[#0a0a0f]">
          {selectedTrack && selectedClip ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-mono-tabular font-bold shrink-0 ${
                      TRACK_BADGE[selectedTrack.color].badgeBg
                    } ${TRACK_BADGE[selectedTrack.color].badgeText}`}
                  >
                    Track {project.tracks.findIndex((t) => t.id === selectedTrack.id) + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">{selectedTrack.name}</div>
                    <div className="text-[10px] font-mono-tabular text-zinc-500 truncate">
                      {selectedClip.fileName} ({selectedClip.metadata.format} •{' '}
                      {formatBytes(selectedClip.metadata.sizeBytes)})
                    </div>
                  </div>
                </div>

                <button
                  id="btn-delete-selected-clip"
                  type="button"
                  onClick={() => {
                    releaseClipResources(selectedClip);
                    onDeleteClip(selectedTrack.id, selectedClip.id);
                    if (selectedTrack.clips.length <= 1 && project.tracks.length > 1) {
                      onDeleteTrack(selectedTrack.id);
                    }
                    setSelected(null);
                  }}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-[11px] font-medium text-rose-300 flex items-center gap-1 shrink-0 transition cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>削除</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {/* Start Time */}
                <div className="bg-[#12121a] border border-white/10 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">開始位置</span>
                    <span className="font-mono-tabular font-bold text-cyan-300">
                      {selectedClip.startTime}s
                    </span>
                  </div>
                  <input
                    id="slider-clip-start"
                    type="range"
                    min={0}
                    max={Math.max(60, Math.ceil(project.duration))}
                    step={0.5}
                    value={selectedClip.startTime}
                    onChange={(e) =>
                      onUpdateClip(selectedTrack.id, selectedClip.id, {
                        startTime: Number(e.target.value),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Duration / Trim End */}
                <div className="bg-[#12121a] border border-white/10 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">長さ (トリム)</span>
                    <span className="font-mono-tabular font-bold text-cyan-300">
                      {selectedClip.duration}s
                    </span>
                  </div>
                  <input
                    id="slider-clip-duration"
                    type="range"
                    min={1}
                    max={Math.max(1, selectedClip.metadata.sourceDuration - selectedClip.trimStart)}
                    step={0.5}
                    value={selectedClip.duration}
                    onChange={(e) => {
                      const nextDur = Number(e.target.value);
                      const nextTrimEnd = Math.max(
                        0,
                        Number(
                          (
                            selectedClip.metadata.sourceDuration -
                            selectedClip.trimStart -
                            nextDur
                          ).toFixed(1)
                        )
                      );
                      onUpdateClip(selectedTrack.id, selectedClip.id, {
                        duration: nextDur,
                        trimEnd: nextTrimEnd,
                      });
                    }}
                    className="studio-slider w-full"
                  />
                </div>

                {/* Trim Start */}
                <div className="bg-[#12121a] border border-white/10 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">先頭トリム</span>
                    <span className="font-mono-tabular font-bold text-cyan-300">
                      {selectedClip.trimStart}s
                    </span>
                  </div>
                  <input
                    id="slider-clip-trim-start"
                    type="range"
                    min={0}
                    max={Math.max(0, selectedClip.metadata.sourceDuration - 1)}
                    step={0.5}
                    value={selectedClip.trimStart}
                    onChange={(e) => {
                      const nextTrimStart = Number(e.target.value);
                      const maxDur = Math.max(
                        1,
                        selectedClip.metadata.sourceDuration - nextTrimStart
                      );
                      onUpdateClip(selectedTrack.id, selectedClip.id, {
                        trimStart: nextTrimStart,
                        duration: Math.min(selectedClip.duration, maxDur),
                      });
                    }}
                    className="studio-slider w-full"
                  />
                </div>

                {/* Volume */}
                <div className="bg-[#12121a] border border-white/10 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">音量</span>
                    <span className="font-mono-tabular font-bold text-violet-300">
                      {selectedTrack.volume}%
                    </span>
                  </div>
                  <input
                    id="slider-track-volume"
                    type="range"
                    min={0}
                    max={150}
                    step={1}
                    value={selectedTrack.volume}
                    onChange={(e) => onSetTrackVolume(selectedTrack.id, Number(e.target.value))}
                    className="studio-slider w-full"
                  />
                </div>

                {/* Fade In */}
                <div className="bg-[#12121a] border border-white/10 rounded-xl p-2.5 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-400">フェードイン</span>
                    <span className="font-mono-tabular font-bold text-cyan-300">
                      {selectedClip.fadeIn}s
                    </span>
                  </div>
                  <input
                    id="slider-clip-fade-in"
                    type="range"
                    min={0}
                    max={Math.min(10, selectedClip.duration)}
                    step={0.5}
                    value={selectedClip.fadeIn}
                    onChange={(e) =>
                      onUpdateClip(selectedTrack.id, selectedClip.id, {
                        fadeIn: Math.min(selectedClip.duration, Number(e.target.value)),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                {/* Fade Out (Active Toggle Button + Clamped Slider) */}
                <div
                  className={`rounded-xl p-2.5 space-y-2 border transition ${
                    selectedClip.fadeOut > 0
                      ? 'bg-violet-950/35 border-violet-500/50'
                      : 'bg-[#12121a] border-white/10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5 text-[11px]">
                    <button
                      id="btn-toggle-fade-out"
                      type="button"
                      aria-pressed={selectedClip.fadeOut > 0}
                      onClick={() => {
                        const nextFadeOut =
                          selectedClip.fadeOut > 0
                            ? 0
                            : Number(Math.min(2.0, selectedClip.duration).toFixed(1));
                        onUpdateClip(selectedTrack.id, selectedClip.id, {
                          fadeOut: nextFadeOut,
                        });
                      }}
                      className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[10px] font-bold transition cursor-pointer flex items-center gap-1 ${
                        selectedClip.fadeOut > 0
                          ? 'bg-gradient-to-r from-violet-600 to-cyan-500 text-white shadow shadow-violet-600/40'
                          : 'bg-[#1b1b26] hover:bg-[#262636] text-zinc-300 border border-white/10'
                      }`}
                    >
                      <span>フェードアウト</span>
                      <span className="font-mono-tabular text-[9px] opacity-90">
                        {selectedClip.fadeOut > 0 ? 'ON' : 'OFF'}
                      </span>
                    </button>
                    <span
                      id="fade-out-value-label"
                      className="font-mono-tabular font-bold text-cyan-300"
                    >
                      {selectedClip.fadeOut}s
                    </span>
                  </div>
                  <input
                    id="slider-clip-fade-out"
                    type="range"
                    min={0}
                    max={Math.min(10, selectedClip.duration)}
                    step={0.5}
                    value={selectedClip.fadeOut}
                    onChange={(e) =>
                      onUpdateClip(selectedTrack.id, selectedClip.id, {
                        fadeOut: Math.min(selectedClip.duration, Number(e.target.value)),
                      })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="py-6 text-center text-xs text-zinc-500 bg-[#12121a] border border-white/5 rounded-xl">
              タイムライン上のクリップをタップすると詳細調整パネルが開きます
            </div>
          )}
        </section>
      </main>

      {/* E. Docked AI Agent Bar */}
      <footer className="shrink-0 glass border-t border-white/10 px-3 pt-2 pb-3 space-y-2 z-20">
        {latestAiReply && (
          <div
            id="ai-response-banner"
            onClick={() => setChatExpanded((v) => !v)}
            className="bg-violet-500/12 border border-violet-500/35 rounded-xl px-3 py-2 text-[11px] space-y-1 cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-violet-200 font-medium">
              <span className="flex items-center gap-1 truncate">
                <Sparkles className="w-3 h-3 text-cyan-300 shrink-0" />
                <span className="truncate">{latestAiReply.text}</span>
              </span>
              <span className="text-[9px] text-zinc-400 shrink-0">
                {chatExpanded ? '閉じる' : `履歴 (${aiMessages.length})`}
              </span>
            </div>
            {latestAiReply.toolCall && (
              <div className="text-[9px] font-mono-tabular text-cyan-300/85 truncate">
                JSON Patch: {latestAiReply.toolCall}
              </div>
            )}
            {chatExpanded && aiMessages.length > 2 && (
              <div className="pt-1.5 mt-1.5 border-t border-white/10 max-h-28 overflow-y-auto space-y-1">
                {aiMessages.slice(0, -1).map((m) => (
                  <div
                    key={m.id}
                    className={`text-[10px] ${
                      m.role === 'user' ? 'text-zinc-400' : 'text-violet-200'
                    }`}
                  >
                    {m.role === 'user' ? '▶ ' : '✦ '}
                    {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          {QUICK_AI_CHIPS.map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => handleAiSubmit(chip)}
              className="min-h-[34px] px-3 py-1 rounded-full bg-[#171722] hover:bg-violet-600/25 border border-white/10 hover:border-violet-400/50 text-[11px] text-zinc-200 whitespace-nowrap transition cursor-pointer shrink-0"
            >
              {chip}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAiSubmit(aiInput);
          }}
          className="flex items-center gap-2"
        >
          <input
            id="ai-chat-input"
            type="text"
            value={aiInput}
            onChange={(e) => setAiInput(e.target.value)}
            placeholder="AIに指示... (例: トラック2を5秒ずらして / MP3にして)"
            className="flex-1 min-h-[44px] bg-[#0a0a0f] border border-white/15 focus:border-violet-500 rounded-xl px-3.5 py-2 text-xs text-white placeholder-zinc-500 outline-none"
          />
          <button
            id="btn-ai-send"
            type="submit"
            disabled={!aiInput.trim()}
            className="w-11 h-11 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-40 text-white flex items-center justify-center shadow-md shadow-violet-600/30 transition cursor-pointer shrink-0"
            aria-label="AI指示を送信"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </footer>

      {/* Add Track / Local File / 1-Hour Radio Sample Sheet */}
      {addSheetOpen && (
        <div
          id="add-track-sheet"
          className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end justify-center p-3"
          onClick={() => setAddSheetOpen(false)}
        >
          <div
            className="w-full bg-[#15151f] border border-white/15 rounded-2xl p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">トラック追加（省メモリストリーミング対応）</h3>
              <button
                type="button"
                onClick={() => setAddSheetOpen(false)}
                className="w-8 h-8 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              id="btn-pick-local-file"
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:brightness-110 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-md cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>ローカルファイルを選択（1時間超の長尺も安全読込）</span>
            </button>

            <div className="text-[10px] text-zinc-400 pt-1">
              またはサンプル素材（60分ラジオ含む）で動作テスト:
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SAMPLE_IMPORT_PRESETS.map((preset) => (
                <button
                  key={preset.fileName}
                  type="button"
                  data-sample-import={preset.fileName}
                  onClick={() => void handleSampleImport(preset)}
                  className="min-h-[44px] px-3 py-2 rounded-xl bg-[#1d1d2b] hover:bg-[#262638] border border-white/10 text-left transition cursor-pointer"
                >
                  <div className="text-xs font-semibold text-zinc-100 flex items-center gap-1.5">
                    <FileAudio className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span className="truncate">{preset.name}</span>
                  </div>
                  <div className="text-[10px] font-mono-tabular text-zinc-500 mt-0.5">
                    {preset.format} • {preset.duration >= 60 ? `${preset.duration / 60}分` : `${preset.duration}s`}
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <JsonInspectorModal
        isOpen={jsonOpen}
        project={project}
        onClose={() => setJsonOpen(false)}
      />

      <ExportModal
        isOpen={exportOpen}
        project={project}
        onUpdateSettings={onUpdateExportSettings}
        onClose={() => setExportOpen(false)}
      />
    </div>
  );
};
