import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomToolbar } from './components/BottomToolbar';
import { MobileTimeline } from './components/MobileTimeline';
import { TimelineMinimap } from './components/TimelineMinimap';
import { TopHeader } from './components/TopHeader';
import { VerticalPreview } from './components/VerticalPreview';
import { ZoomControlBar } from './components/ZoomControlBar';
import { useEditorStore } from './store/useEditorStore';
import type { ToolTabId } from './types/editor';
import {
  BASE_PPS,
  FRAME_DURATION,
  MICRO_CONTROL_PPS_THRESHOLD,
  MINIMAP_PPS_THRESHOLD,
  clampPps,
  getProjectDuration,
  getRulerLodConfig,
  triggerHaptic,
} from './utils/timelineMath';

export default function App() {
  const {
    tracks,
    clips,
    markers,
    canUndo,
    canRedo,
    toggleMute,
    moveClip,
    trimClip,
    splitAtTime,
    deleteClip,
    addClipAtEnd,
    addMarker,
    undo,
    redo,
  } = useEditorStore();

  const [currentTime, setCurrentTime] = useState(15.0);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(BASE_PPS);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [activeTab, setActiveTab] = useState<ToolTabId>('edit');
  const [viewportWidth, setViewportWidth] = useState(390);
  const [toastText, setToastText] = useState<string | null>(null);

  const totalDuration = useMemo(() => Math.max(1, getProjectDuration(clips)), [clips]);
  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((prev) => (prev === msg ? null : prev));
    }, 2400);
  }, []);

  // Playback animation loop
  useEffect(() => {
    if (!isPlaying) {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      return;
    }
    lastFrameMsRef.current = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastFrameMsRef.current) / 1000;
      lastFrameMsRef.current = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setIsPlaying(false);
          return totalDuration;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [isPlaying, totalDuration]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && currentTime >= totalDuration - 0.05) {
        setCurrentTime(0);
      }
      return !prev;
    });
  }, [currentTime, totalDuration]);

  const handleSeek = useCallback(
    (time: number) => {
      setCurrentTime(Math.max(0, Math.min(totalDuration, time)));
    },
    [totalDuration]
  );

  const handleZoomChange = useCallback(
    (nextPps: number, anchorTime?: number) => {
      const clamped = clampPps(nextPps);
      setPixelsPerSecond(clamped);
      if (anchorTime !== undefined) {
        setCurrentTime(Math.max(0, Math.min(totalDuration, anchorTime)));
      }
    },
    [totalDuration]
  );

  const handleFitAll = useCallback(() => {
    const targetPps = clampPps((viewportWidth - 56) / Math.max(1, totalDuration));
    setPixelsPerSecond(targetPps);
    setCurrentTime(totalDuration / 2);
    showToast('全体表示（Fit）に切り替えました');
  }, [showToast, totalDuration, viewportWidth]);

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      setIsPlaying(false);
      triggerHaptic(6);
      setCurrentTime((prev) =>
        Math.max(0, Math.min(totalDuration, Number((prev + deltaFrames * FRAME_DURATION).toFixed(4))))
      );
    },
    [totalDuration]
  );

  const handleSplit = useCallback(() => {
    setIsPlaying(false);
    splitAtTime(currentTime, selectedClipId);
    triggerHaptic(10);
    showToast('現在位置でクリップを分割しました');
  }, [currentTime, selectedClipId, showToast, splitAtTime]);

  // Keyboard shortcuts for desktop testing (Space, S, Left/Right 1f, Ctrl+Z)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        e.preventDefault();
        handleTogglePlay();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSplit();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSplit, handleStepFrame, handleTogglePlay, redo, undo]);

  const showMinimap =
    pixelsPerSecond >= MINIMAP_PPS_THRESHOLD && totalDuration * pixelsPerSecond > viewportWidth;
  const showMicroControls = pixelsPerSecond >= MICRO_CONTROL_PPS_THRESHOLD;
  const lod = getRulerLodConfig(pixelsPerSecond);

  return (
    <div className="h-screen w-screen bg-[#04070e] flex items-center justify-center overflow-hidden">
      {/* Mobile Vertical Editor Shell (full-bleed on phones, sleek 430px device viewport on desktop) */}
      <div className="w-full max-w-[430px] h-full sm:h-[96vh] sm:max-h-[880px] sm:rounded-[28px] sm:border sm:border-slate-800/90 sm:shadow-2xl sm:shadow-black/80 bg-[#0b101b] flex flex-col overflow-hidden relative">
        {/* Top Header */}
        <TopHeader
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onExport={() => showToast('書き出し準備が完了しました（1080×1920 / 30fps）')}
          onMenuAction={() => {
            addMarker(currentTime);
            showToast('現在位置にマーカーを追加しました');
          }}
        />

        {/* Center 9:16 Preview + Transport Bar + Precision Micro Controls */}
        <VerticalPreview
          currentTime={currentTime}
          totalDuration={totalDuration}
          isPlaying={isPlaying}
          isFullscreen={isFullscreenPreview}
          showMicroControls={showMicroControls}
          tracks={tracks}
          clips={clips}
          onTogglePlay={handleTogglePlay}
          onToggleFullscreen={() => setIsFullscreenPreview((v) => !v)}
          onStepFrame={handleStepFrame}
          onSplit={handleSplit}
        />

        {/* Lower Timeline Workspace (hidden only in fullscreen preview) */}
        {!isFullscreenPreview && (
          <section className="flex flex-col shrink-0 h-[44%] min-h-[275px] bg-[#0a0f1a]">
            {/* Zoom Presets, Log Slider, LOD & Snap Toggle */}
            <ZoomControlBar
              pixelsPerSecond={pixelsPerSecond}
              snapEnabled={snapEnabled}
              onZoomChange={(pps) => handleZoomChange(pps, currentTime)}
              onFitAll={handleFitAll}
              onToggleSnap={() => {
                setSnapEnabled((prev) => {
                  const next = !prev;
                  showToast(next ? 'スマートマグネット吸着 ON' : 'スマートマグネット吸着 OFF');
                  return next;
                });
              }}
            />

            {/* Auto-Appearing Minimap Overview Bar when zoomed in */}
            {showMinimap && (
              <TimelineMinimap
                clips={clips}
                markers={markers}
                totalDuration={totalDuration}
                currentTime={currentTime}
                viewportWidth={viewportWidth}
                pixelsPerSecond={pixelsPerSecond}
                onSeek={(t) => {
                  setIsPlaying(false);
                  handleSeek(t);
                }}
              />
            )}

            {/* Center-Playhead Zoomable Multi-track Timeline */}
            <MobileTimeline
              tracks={tracks}
              clips={clips}
              markers={markers}
              totalDuration={totalDuration}
              currentTime={currentTime}
              pixelsPerSecond={pixelsPerSecond}
              selectedClipId={selectedClipId}
              snapEnabled={snapEnabled}
              onSelectClip={setSelectedClipId}
              onSeek={(t) => {
                setIsPlaying(false);
                handleSeek(t);
              }}
              onZoomChange={handleZoomChange}
              onMoveClip={moveClip}
              onTrimClip={trimClip}
              onToggleMute={toggleMute}
              onAddClipAtEnd={(type) => {
                addClipAtEnd(type);
                showToast('トラック末尾にクリップを追加しました');
              }}
              onViewportWidthChange={setViewportWidth}
            />

            {/* Subtle LOD Status Strip */}
            <div className="px-3 py-1 bg-[#080d17] border-t border-slate-800/70 flex items-center justify-between text-[10px] text-slate-400">
              <span id="lod-status-label">目盛り: {lod.lodLabel}</span>
              <span>ピンチ / Ctrl+ホイールで拡大縮小</span>
            </div>
          </section>
        )}

        {/* Bottom Scrollable Icon Toolbar */}
        <BottomToolbar
          activeTab={activeTab}
          hasSelectedClip={Boolean(selectedClipId)}
          onSelectTab={setActiveTab}
          onSplit={handleSplit}
          onDeleteSelected={() => {
            if (!selectedClipId) return;
            deleteClip(selectedClipId);
            setSelectedClipId(null);
            showToast('選択クリップを削除しました');
          }}
          onAddTrackClip={(type) => {
            addClipAtEnd(type);
            showToast(type === 'audio' ? '音声クリップを追加しました' : 'テロップを追加しました');
          }}
        />

        {/* Floating Feedback Toast */}
        {toastText && (
          <div
            role="status"
            className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-full bg-slate-900/95 border border-blue-500/40 text-slate-100 text-[11px] font-medium shadow-xl whitespace-nowrap"
          >
            {toastText}
          </div>
        )}
      </div>
    </div>
  );
}
