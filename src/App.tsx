import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { mobileAudioEngine } from './audio/mobileAudioEngine';
import { BottomToolbar } from './components/BottomToolbar';
import { MobileTimeline } from './components/MobileTimeline';
import { TimelineMinimap } from './components/TimelineMinimap';
import { TopHeader } from './components/TopHeader';
import { VerticalPreview } from './components/VerticalPreview';
import { ZoomControlBar } from './components/ZoomControlBar';
import { useEditorStore } from './store/useEditorStore';
import type { TimelineClip, ToolTabId } from './types/editor';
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

let importedClipCounter = 0;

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
    addImportedAudioClips,
    addMarker,
    undo,
    redo,
  } = useEditorStore();

  const [audioBuffers, setAudioBuffers] = useState<Record<string, AudioBuffer>>({});
  const [currentTime, setCurrentTime] = useState(15.0);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(BASE_PPS);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreenPreview, setIsFullscreenPreview] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [activeTab, setActiveTab] = useState<ToolTabId>('edit');
  const [viewportWidth, setViewportWidth] = useState(390);
  const [toastText, setToastText] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const totalDuration = useMemo(() => Math.max(1, getProjectDuration(clips)), [clips]);
  const rafRef = useRef<number | null>(null);
  const lastFrameMsRef = useRef(0);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    window.setTimeout(() => {
      setToastText((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  // Keep real-time audio mute synced while playing
  useEffect(() => {
    mobileAudioEngine.updateTrackMute(tracks);
  }, [tracks]);

  // Cleanup audio on unmount
  useEffect(() => {
    return () => {
      mobileAudioEngine.stop();
    };
  }, []);

  // Playback animation loop + real Web Audio playback sync
  useEffect(() => {
    if (!isPlaying) {
      mobileAudioEngine.stop();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      return;
    }

    void mobileAudioEngine.play(tracks, clips, audioBuffers, currentTime);
    lastFrameMsRef.current = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastFrameMsRef.current) / 1000;
      lastFrameMsRef.current = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        if (next >= totalDuration) {
          setIsPlaying(false);
          mobileAudioEngine.stop();
          return totalDuration;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      mobileAudioEngine.stop();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const handleImportAudioFiles = useCallback(
    async (fileList: FileList) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setIsPlaying(false);
      const audioTrack = tracks.find((t) => t.type === 'audio') ?? tracks[0];
      if (!audioTrack) return;

      const hasExistingRealAudio = clips.some((c) => c.type === 'audio' && Boolean(c.assetId));
      // On first real audio import, place at 0s and replace placeholder synthetic audio clips;
      // on subsequent imports, append right after the last real audio clip.
      let cursor = hasExistingRealAudio
        ? clips
            .filter((c) => c.trackId === audioTrack.id)
            .reduce((maxEnd, c) => Math.max(maxEnd, c.startTime + c.duration), 0)
        : 0;

      const newBuffers: Record<string, AudioBuffer> = {};
      const newClips: TimelineClip[] = [];
      let convertedMp4 = 0;

      try {
        for (const file of files) {
          const isVideo = /\.(mp4|m4v|mov)$/i.test(file.name) || file.type.startsWith('video/');
          setBusyLabel(
            isVideo
              ? `「${file.name}」から音声を自動変換中...`
              : `「${file.name}」を読み込み中...`
          );
          try {
            const decoded = await mobileAudioEngine.decodeFile(file);
            newBuffers[decoded.assetId] = decoded.buffer;
            if (decoded.convertedFromVideo) convertedMp4 += 1;

            importedClipCounter += 1;
            const clip: TimelineClip = {
              id: `clip_imp_${Date.now().toString(36)}_${importedClipCounter}`,
              trackId: audioTrack.id,
              type: 'audio',
              name: file.name.replace(/\.[^/.]+$/, ''),
              startTime: Number(cursor.toFixed(4)),
              duration: Number(decoded.duration.toFixed(4)),
              sourceOffset: 0,
              sourceDuration: Number(decoded.duration.toFixed(4)),
              palette: ['#0284c7', '#38bdf8'],
              assetId: decoded.assetId,
              waveform: decoded.waveform,
              silenceBoundaries: decoded.silenceBoundaries,
            };
            newClips.push(clip);
            cursor += decoded.duration;
          } catch (err) {
            showToast(
              err instanceof Error ? err.message : `「${file.name}」を読み込めませんでした`
            );
          }
        }
      } finally {
        setBusyLabel(null);
      }

      if (newClips.length > 0) {
        setAudioBuffers((prev) => ({ ...prev, ...newBuffers }));
        addImportedAudioClips(newClips, !hasExistingRealAudio);
        setSelectedClipId(newClips[0].id);
        setCurrentTime(newClips[0].startTime);
        const note = convertedMp4 > 0 ? '（MP4から自動変換）' : '';
        showToast(
          newClips.length === 1
            ? `「${newClips[0].name}」を読み込みました${note}`
            : `${newClips.length}件の音源を読み込みました${note}`
        );
      }
    },
    [addImportedAudioClips, clips, showToast, tracks]
  );

  const handleExport = useCallback(async () => {
    setIsPlaying(false);
    const hasRealAudio = clips.some((c) => c.assetId && audioBuffers[c.assetId]);
    if (!hasRealAudio) {
      showToast('下部の「音源追加」から MP3 / WAV / MP4 を読み込むと MP3 書き出しできます');
      return;
    }

    setBusyLabel('音源をミックスダウンして MP3 書き出し中...');
    try {
      const blob = await mobileAudioEngine.exportImportedAudioToMp3(tracks, clips, audioBuffers);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'velocut_audio.mp3';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      showToast('「velocut_audio.mp3」を書き出しました！');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '書き出しに失敗しました');
    } finally {
      setBusyLabel(null);
    }
  }, [audioBuffers, clips, showToast, tracks]);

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
      {/* Hidden native file input for audio & MP4 video import */}
      <input
        ref={fileInputRef}
        id="mobile-audio-file-input"
        type="file"
        accept="audio/*,video/mp4,video/quicktime,.mp3,.wav,.m4a,.mp4,.mov,.ogg,.aac,.flac"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleImportAudioFiles(e.target.files);
            e.target.value = '';
          }
        }}
      />

      {/* Mobile Vertical Editor Shell */}
      <div className="w-full max-w-[430px] h-full sm:h-[96vh] sm:max-h-[880px] sm:rounded-[28px] sm:border sm:border-slate-800/90 sm:shadow-2xl sm:shadow-black/80 bg-[#0b101b] flex flex-col overflow-hidden relative">
        {/* Top Header */}
        <TopHeader
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={undo}
          onRedo={redo}
          onExport={() => void handleExport()}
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

        {/* Lower Timeline Workspace */}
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
              onImportAudioClick={() => fileInputRef.current?.click()}
              onDropAudioFiles={(files) => void handleImportAudioFiles(files)}
              onViewportWidthChange={setViewportWidth}
            />

            {/* Subtle LOD Status Strip */}
            <div className="px-3 py-1 bg-[#080d17] border-t border-slate-800/70 flex items-center justify-between text-[10px] text-slate-400">
              <span id="lod-status-label">目盛り: {lod.lodLabel}</span>
              <span>音源/MP4をドロップまたは「音源追加」</span>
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
          onImportAudioClick={() => fileInputRef.current?.click()}
          onAddTrackClip={(type) => {
            addClipAtEnd(type);
            showToast('テロップを追加しました');
          }}
        />

        {/* Busy / Converting Indicator */}
        {busyLabel && (
          <div
            role="status"
            className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-1.5 rounded-full bg-[#0f172a]/95 border border-blue-400/50 text-slate-100 text-[11px] font-medium shadow-xl flex items-center gap-2 whitespace-nowrap"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />
            <span>{busyLabel}</span>
          </div>
        )}

        {/* Floating Feedback Toast */}
        {toastText && !busyLabel && (
          <div
            role="status"
            className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 rounded-full bg-slate-900/95 border border-blue-500/40 text-slate-100 text-[11px] font-medium shadow-xl whitespace-nowrap max-w-[92%] truncate"
          >
            {toastText}
          </div>
        )}
      </div>
    </div>
  );
}
