import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Volume2, VolumeX } from 'lucide-react';
import type {
  SnapTarget,
  TimelineClip,
  TimelineMarker,
  TimelineTrack,
  TrackType,
} from '../types/editor';
import {
  clampPps,
  computeSmartSnap,
  formatPlayheadBadge,
  getInertiaFriction,
  getRulerLodConfig,
  triggerHaptic,
} from '../utils/timelineMath';
import { TimelineClipView } from './TimelineClipView';

interface MobileTimelineProps {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
  totalDuration: number;
  currentTime: number;
  pixelsPerSecond: number;
  selectedClipId: string | null;
  snapEnabled: boolean;
  onSelectClip: (clipId: string | null) => void;
  onSeek: (time: number) => void;
  onZoomChange: (nextPps: number, anchorTime?: number) => void;
  onMoveClip: (clipId: string, startTime: number) => void;
  onTrimClip: (clipId: string, startTime: number, sourceOffset: number, duration: number) => void;
  onToggleMute: (trackId: string) => void;
  onAddClipAtEnd: (trackType: TrackType) => void;
  onImportAudioClick: () => void;
  onDropAudioFiles: (files: FileList) => void;
  onViewportWidthChange: (width: number) => void;
}

type ClipDragState =
  | {
      mode: 'move';
      clipId: string;
      origStartTime: number;
      startClientX: number;
      previewStartTime: number;
      longPressBypass: boolean;
    }
  | {
      mode: 'trim-left';
      clipId: string;
      origStartTime: number;
      origOffset: number;
      origDuration: number;
      startClientX: number;
      previewStartTime: number;
      previewOffset: number;
      previewDuration: number;
      longPressBypass: boolean;
    }
  | {
      mode: 'trim-right';
      clipId: string;
      origStartTime: number;
      origOffset: number;
      origDuration: number;
      maxDuration: number;
      startClientX: number;
      previewDuration: number;
      longPressBypass: boolean;
    };

export const MobileTimeline: React.FC<MobileTimelineProps> = ({
  tracks,
  clips,
  markers,
  totalDuration,
  currentTime,
  pixelsPerSecond,
  selectedClipId,
  snapEnabled,
  onSelectClip,
  onSeek,
  onZoomChange,
  onMoveClip,
  onTrimClip,
  onToggleMute,
  onAddClipAtEnd,
  onImportAudioClick,
  onDropAudioFiles,
  onViewportWidthChange,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(390);
  const [overscrollPx, setOverscrollPx] = useState(0);
  const [clipDrag, setClipDrag] = useState<ClipDragState | null>(null);
  const [activeSnapGuide, setActiveSnapGuide] = useState<SnapTarget | null>(null);

  // Refs for scrub physics & pinch zoom
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const ppsRef = useRef(pixelsPerSecond);
  ppsRef.current = pixelsPerSecond;
  const totalDurRef = useRef(totalDuration);
  totalDurRef.current = totalDuration;

  const inertiaRafRef = useRef<number | null>(null);
  const velocityPxPerMsRef = useRef(0);
  const scrubActiveRef = useRef<{
    pointerId: number;
    lastX: number;
    lastTimeMs: number;
    rawTime: number;
  } | null>(null);

  const pinchRef = useRef<{
    startDist: number;
    startPps: number;
    anchorTime: number;
    focalOffsetPx: number;
  } | null>(null);

  const lastSnapTimeRef = useRef<number | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth || 390;
      setViewportWidth(w);
      onViewportWidthChange(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onViewportWidthChange]);

  const cancelInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  useEffect(() => () => cancelInertia(), [cancelInertia]);

  // Build snap target list (clip edges, playhead, markers, audio silence boundaries)
  const buildSnapTargets = useCallback(
    (excludeClipId: string): SnapTarget[] => {
      const targets: SnapTarget[] = [
        { time: currentTimeRef.current, kind: 'playhead', label: '再生ヘッド' },
      ];
      for (const mk of markers) {
        targets.push({ time: mk.time, kind: 'marker', label: `マーカー: ${mk.label}` });
      }
      for (const c of clips) {
        if (c.id === excludeClipId) continue;
        targets.push({ time: c.startTime, kind: 'clip-edge', label: 'クリップ先頭' });
        targets.push({ time: c.startTime + c.duration, kind: 'clip-edge', label: 'クリップ末尾' });
        if (c.silenceBoundaries) {
          for (const sb of c.silenceBoundaries) {
            const rel = sb - c.sourceOffset;
            if (rel > 0 && rel < c.duration) {
              targets.push({
                time: c.startTime + rel,
                kind: 'silence',
                label: '無音区間',
              });
            }
          }
        }
      }
      return targets;
    },
    [clips, markers]
  );

  // Clip move / trim global pointer handlers
  useEffect(() => {
    if (!clipDrag) return;
    const targets = buildSnapTargets(clipDrag.clipId);

    const resetLongPress = () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };

    const handleMove = (e: PointerEvent) => {
      const dx = e.clientX - clipDrag.startClientX;
      const dt = dx / ppsRef.current;
      const bypassSnap = !snapEnabled || e.altKey || clipDrag.longPressBypass;

      // Restart stationary long-press timer (550ms hold bypasses snap for fine adjustment)
      resetLongPress();
      if (!clipDrag.longPressBypass && snapEnabled) {
        longPressTimerRef.current = window.setTimeout(() => {
          setClipDrag((prev) => (prev ? { ...prev, longPressBypass: true } : prev));
          setActiveSnapGuide(null);
          triggerHaptic(14);
        }, 550);
      }

      if (clipDrag.mode === 'move') {
        const rawStart = Math.max(0, clipDrag.origStartTime + dt);
        const snap = computeSmartSnap(rawStart, targets, ppsRef.current, bypassSnap);
        if (snap.snapped && snap.target) {
          if (lastSnapTimeRef.current !== snap.target.time) {
            lastSnapTimeRef.current = snap.target.time;
            triggerHaptic(8);
          }
          setActiveSnapGuide(snap.target);
        } else {
          lastSnapTimeRef.current = null;
          setActiveSnapGuide(null);
        }
        setClipDrag((prev) =>
          prev && prev.mode === 'move' ? { ...prev, previewStartTime: snap.time } : prev
        );
      } else if (clipDrag.mode === 'trim-left') {
        const minDt = Math.max(-clipDrag.origOffset, -clipDrag.origStartTime);
        const maxDt = clipDrag.origDuration - 0.1;
        const rawStart = clipDrag.origStartTime + Math.max(minDt, Math.min(maxDt, dt));
        const snap = computeSmartSnap(rawStart, targets, ppsRef.current, bypassSnap);
        const clampedDt = Math.max(minDt, Math.min(maxDt, snap.time - clipDrag.origStartTime));
        setActiveSnapGuide(snap.snapped ? snap.target : null);
        if (snap.snapped && snap.target && lastSnapTimeRef.current !== snap.target.time) {
          lastSnapTimeRef.current = snap.target.time;
          triggerHaptic(8);
        }
        setClipDrag((prev) =>
          prev && prev.mode === 'trim-left'
            ? {
                ...prev,
                previewStartTime: clipDrag.origStartTime + clampedDt,
                previewOffset: clipDrag.origOffset + clampedDt,
                previewDuration: clipDrag.origDuration - clampedDt,
              }
            : prev
        );
      } else if (clipDrag.mode === 'trim-right') {
        const rawEnd = clipDrag.origStartTime + Math.max(0.1, Math.min(clipDrag.maxDuration, clipDrag.origDuration + dt));
        const snap = computeSmartSnap(rawEnd, targets, ppsRef.current, bypassSnap);
        const snappedDur = Math.max(
          0.1,
          Math.min(clipDrag.maxDuration, snap.time - clipDrag.origStartTime)
        );
        setActiveSnapGuide(snap.snapped ? snap.target : null);
        if (snap.snapped && snap.target && lastSnapTimeRef.current !== snap.target.time) {
          lastSnapTimeRef.current = snap.target.time;
          triggerHaptic(8);
        }
        setClipDrag((prev) =>
          prev && prev.mode === 'trim-right' ? { ...prev, previewDuration: snappedDur } : prev
        );
      }
    };

    const handleUp = () => {
      resetLongPress();
      if (clipDrag.mode === 'move') {
        onMoveClip(clipDrag.clipId, clipDrag.previewStartTime);
      } else if (clipDrag.mode === 'trim-left') {
        onTrimClip(
          clipDrag.clipId,
          clipDrag.previewStartTime,
          clipDrag.previewOffset,
          clipDrag.previewDuration
        );
      } else if (clipDrag.mode === 'trim-right') {
        onTrimClip(
          clipDrag.clipId,
          clipDrag.origStartTime,
          clipDrag.origOffset,
          clipDrag.previewDuration
        );
      }
      setClipDrag(null);
      setActiveSnapGuide(null);
      lastSnapTimeRef.current = null;
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      resetLongPress();
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [buildSnapTargets, clipDrag, onMoveClip, onTrimClip, snapEnabled]);

  // Wheel zoom (Ctrl/Cmd+Wheel or trackpad pinch) & horizontal wheel scrub
  const handleWheel = (e: React.WheelEvent) => {
    cancelInertia();
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0045);
      const nextPps = clampPps(ppsRef.current * factor);
      onZoomChange(nextPps, currentTimeRef.current);
    } else {
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const nextT = Math.max(0, Math.min(totalDurRef.current, currentTimeRef.current + delta / ppsRef.current));
      onSeek(nextT);
    }
  };

  // Two-finger Pinch-to-Zoom anchored to 2-finger midpoint / playhead
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      cancelInertia();
      scrubActiveRef.current = null;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const midX = (t0.clientX + t1.clientX) / 2;
      const rect = viewportRef.current?.getBoundingClientRect();
      const focalOffsetPx = rect ? midX - (rect.left + rect.width / 2) : 0;
      const anchorTime = Math.max(0, currentTimeRef.current + focalOffsetPx / ppsRef.current);
      pinchRef.current = {
        startDist: Math.max(10, dist),
        startPps: ppsRef.current,
        anchorTime,
        focalOffsetPx,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchRef.current) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      const ratio = dist / pinchRef.current.startDist;
      const nextPps = clampPps(pinchRef.current.startPps * ratio);
      // Keep anchorTime under the 2-finger midpoint
      const nextCenterTime = Math.max(
        0,
        Math.min(totalDurRef.current, pinchRef.current.anchorTime - pinchRef.current.focalOffsetPx / nextPps)
      );
      onZoomChange(nextPps, nextCenterTime);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  // Scrubbing with zoom-adaptive inertia & overscroll rubberband snap-back
  const handleScrubPointerDown = (e: React.PointerEvent) => {
    if (pinchRef.current) return;
    if ((e.target as HTMLElement).closest('[data-clip-id],[data-no-scrub]')) return;

    cancelInertia();
    onSelectClip(null);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrubActiveRef.current = {
      pointerId: e.pointerId,
      lastX: e.clientX,
      lastTimeMs: performance.now(),
      rawTime: currentTimeRef.current,
    };
    velocityPxPerMsRef.current = 0;
  };

  const handleScrubPointerMove = (e: React.PointerEvent) => {
    const scrub = scrubActiveRef.current;
    if (!scrub || scrub.pointerId !== e.pointerId || pinchRef.current) return;

    const now = performance.now();
    const dx = e.clientX - scrub.lastX;
    const dtMs = Math.max(1, now - scrub.lastTimeMs);

    // Dragging content right moves playhead backward in time (natural mobile scrub)
    const nextRawTime = scrub.rawTime - dx / ppsRef.current;
    scrub.rawTime = nextRawTime;
    scrub.lastX = e.clientX;
    scrub.lastTimeMs = now;
    velocityPxPerMsRef.current = (-dx / dtMs) * 0.8 + velocityPxPerMsRef.current * 0.2;

    if (nextRawTime < 0) {
      setOverscrollPx(Math.min(48, Math.abs(nextRawTime * ppsRef.current) * 0.35));
      onSeek(0);
    } else if (nextRawTime > totalDurRef.current) {
      setOverscrollPx(-Math.min(56, (nextRawTime - totalDurRef.current) * ppsRef.current * 0.35));
      onSeek(totalDurRef.current);
    } else {
      if (overscrollPx !== 0) setOverscrollPx(0);
      onSeek(nextRawTime);
    }
  };

  const handleScrubPointerUp = (e: React.PointerEvent) => {
    const scrub = scrubActiveRef.current;
    if (!scrub || scrub.pointerId !== e.pointerId) return;
    scrubActiveRef.current = null;

    // Smooth snap-back from overscroll
    if (overscrollPx !== 0) {
      setOverscrollPx(0);
      velocityPxPerMsRef.current = 0;
      return;
    }

    // Launch zoom-adaptive inertia glide
    let vPxPerFrame = velocityPxPerMsRef.current * 16;
    const friction = getInertiaFriction(ppsRef.current);

    if (Math.abs(vPxPerFrame) < 0.8) return;

    const step = () => {
      vPxPerFrame *= friction;
      if (Math.abs(vPxPerFrame) < 0.35) {
        inertiaRafRef.current = null;
        return;
      }
      const nextT = currentTimeRef.current + vPxPerFrame / ppsRef.current;
      if (nextT <= 0) {
        onSeek(0);
        inertiaRafRef.current = null;
        return;
      }
      if (nextT >= totalDurRef.current) {
        onSeek(totalDurRef.current);
        inertiaRafRef.current = null;
        return;
      }
      onSeek(nextT);
      inertiaRafRef.current = requestAnimationFrame(step);
    };
    inertiaRafRef.current = requestAnimationFrame(step);
  };

  // Merge active clip drag preview
  const displayClips = useMemo(() => {
    if (!clipDrag) return clips;
    return clips.map((c) => {
      if (c.id !== clipDrag.clipId) return c;
      if (clipDrag.mode === 'move') return { ...c, startTime: clipDrag.previewStartTime };
      if (clipDrag.mode === 'trim-left') {
        return {
          ...c,
          startTime: clipDrag.previewStartTime,
          sourceOffset: clipDrag.previewOffset,
          duration: clipDrag.previewDuration,
        };
      }
      return { ...c, duration: clipDrag.previewDuration };
    });
  }, [clipDrag, clips]);

  // Center-fixed playhead coordinate transform:
  // A timestamp `t` renders at screen X = (viewportWidth / 2) + (t - currentTime) * pps + overscrollPx
  const centerX = viewportWidth / 2;
  const contentTranslateX = centerX - currentTime * pixelsPerSecond + overscrollPx;
  const visibleLeftPx = Math.max(0, currentTime * pixelsPerSecond - centerX);
  const visibleStartSec = Math.max(0, currentTime - centerX / pixelsPerSecond);
  const visibleEndSec = currentTime + centerX / pixelsPerSecond;

  // Virtualized LOD Ruler Ticks
  const lod = getRulerLodConfig(pixelsPerSecond);
  const firstMajor = Math.max(0, Math.floor(visibleStartSec / lod.majorStepSec) * lod.majorStepSec);
  const lastMajor = visibleEndSec + lod.majorStepSec;
  const majorTicks: number[] = [];
  for (let t = firstMajor; t <= lastMajor; t = Number((t + lod.majorStepSec).toFixed(4))) {
    majorTicks.push(t);
  }
  const minorStep = lod.majorStepSec / lod.minorDivisions;

  return (
    <div
      ref={viewportRef}
      id="mobile-timeline-viewport"
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onPointerDown={handleScrubPointerDown}
      onPointerMove={handleScrubPointerMove}
      onPointerUp={handleScrubPointerUp}
      onPointerCancel={handleScrubPointerUp}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          onDropAudioFiles(e.dataTransfer.files);
        }
      }}
      className="relative flex-1 min-h-[215px] bg-[#0a0f1a] overflow-hidden touch-none select-none cursor-grab active:cursor-grabbing"
    >
      {/* Top Floating Current Time Badge (MM:SS.f) aligned to Center Playhead */}
      <div className="absolute top-1 left-1/2 -translate-x-1/2 z-40 pointer-events-none flex items-center gap-1.5">
        <div
          id="playhead-time-badge"
          className="px-2 py-0.5 rounded-full bg-blue-500 text-white font-mono-time text-[10px] font-semibold shadow-md shadow-blue-500/40"
        >
          {formatPlayheadBadge(currentTime)}
        </div>
        {activeSnapGuide && (
          <div
            id="snap-active-badge"
            className="px-2 py-0.5 rounded-full bg-sky-500/95 text-slate-950 text-[9px] font-bold shadow"
          >
            吸着: {activeSnapGuide.label}
          </div>
        )}
        {clipDrag?.longPressBypass && (
          <div className="px-2 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[9px] font-bold shadow">
            スナップ解除中
          </div>
        )}
      </div>

      {/* Scrollable Inner Canvas Layer (translated so currentTime sits at centerX) */}
      <div
        style={{
          transform: `translate3d(${contentTranslateX}px, 0, 0)`,
          transition: overscrollPx === 0 && !scrubActiveRef.current ? 'transform 60ms linear' : 'none',
        }}
        className="absolute inset-0 will-change-transform"
      >
        {/* Dynamic LOD Time Ruler */}
        <div
          id="lod-time-ruler"
          data-lod-level={lod.lodLevel}
          className="h-7 border-b border-slate-800/80 relative bg-[#0c1322]/90"
        >
          {majorTicks.map((t) => {
            const x = t * pixelsPerSecond;
            return (
              <React.Fragment key={t}>
                <div
                  style={{ left: `${x}px` }}
                  className="absolute bottom-0 h-3.5 border-l border-slate-500/80 pl-1 flex items-start pointer-events-none"
                >
                  <span className="font-mono-time text-[9px] text-slate-400 leading-none -mt-0.5 whitespace-nowrap">
                    {lod.formatLabel(t)}
                  </span>
                </div>
                {Array.from({ length: lod.minorDivisions - 1 }).map((_, idx) => {
                  const mt = t + minorStep * (idx + 1);
                  const mx = mt * pixelsPerSecond;
                  if (mx < visibleLeftPx - 20 || mx > visibleLeftPx + viewportWidth + 20) return null;
                  return (
                    <div
                      key={idx}
                      style={{ left: `${mx}px` }}
                      className="absolute bottom-0 h-1.5 border-l border-slate-700/80 pointer-events-none"
                    />
                  );
                })}
              </React.Fragment>
            );
          })}

          {/* Markers on Ruler */}
          {markers.map((mk) => (
            <div
              key={mk.id}
              style={{ left: `${mk.time * pixelsPerSecond}px` }}
              className="absolute bottom-0 z-20 -ml-1.5 pointer-events-none"
              title={`${mk.label} (${formatPlayheadBadge(mk.time)})`}
            >
              <div
                className="w-2.5 h-2.5 rotate-45 rounded-[1px] shadow"
                style={{ backgroundColor: mk.color }}
              />
            </div>
          ))}
        </div>

        {/* Multi-track Lanes */}
        <div className="pt-2 space-y-2 relative">
          {tracks.map((track) => {
            const laneClips = displayClips.filter((c) => c.trackId === track.id);
            const laneHeight =
              track.type === 'audio' ? 'h-16' : track.type === 'video' ? 'h-14' : 'h-8';
            const laneEndPx =
              laneClips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0) * pixelsPerSecond;

            return (
              <div
                key={track.id}
                data-track-id={track.id}
                className={`relative ${laneHeight} border-y border-slate-800/50 bg-[#0d1424]/70`}
              >
                {laneClips.map((clip) => (
                  <TimelineClipView
                    key={clip.id}
                    clip={clip}
                    pixelsPerSecond={pixelsPerSecond}
                    viewportLeftPx={visibleLeftPx}
                    viewportWidth={viewportWidth}
                    isSelected={clip.id === selectedClipId}
                    isMuted={track.muted}
                    onSelectAndDrag={(e, c) => {
                      e.stopPropagation();
                      cancelInertia();
                      onSelectClip(c.id);
                      setClipDrag({
                        mode: 'move',
                        clipId: c.id,
                        origStartTime: c.startTime,
                        startClientX: e.clientX,
                        previewStartTime: c.startTime,
                        longPressBypass: false,
                      });
                    }}
                    onStartTrim={(e, c, side) => {
                      cancelInertia();
                      onSelectClip(c.id);
                      if (side === 'left') {
                        setClipDrag({
                          mode: 'trim-left',
                          clipId: c.id,
                          origStartTime: c.startTime,
                          origOffset: c.sourceOffset,
                          origDuration: c.duration,
                          startClientX: e.clientX,
                          previewStartTime: c.startTime,
                          previewOffset: c.sourceOffset,
                          previewDuration: c.duration,
                          longPressBypass: false,
                        });
                      } else {
                        setClipDrag({
                          mode: 'trim-right',
                          clipId: c.id,
                          origStartTime: c.startTime,
                          origOffset: c.sourceOffset,
                          origDuration: c.duration,
                          maxDuration: Math.max(0.1, c.sourceDuration - c.sourceOffset),
                          startClientX: e.clientX,
                          previewDuration: c.duration,
                          longPressBypass: false,
                        });
                      }
                    }}
                  />
                ))}

                {/* End-of-Track Quick Add (+) Button */}
                {track.type === 'video' && (
                  <button
                    id="btn-add-video-clip"
                    data-no-scrub="true"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAddClipAtEnd('video');
                    }}
                    style={{ left: `${laneEndPx + 12}px` }}
                    className="absolute top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg bg-slate-800/90 hover:bg-blue-500 text-slate-200 hover:text-white border border-slate-700 flex items-center justify-center shadow transition-colors cursor-pointer"
                    title="末尾にクリップを追加"
                    aria-label="クリップを追加"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}

                {track.type === 'audio' && laneClips.length === 0 && (
                  <button
                    data-no-scrub="true"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onImportAudioClick();
                    }}
                    style={{ left: '12px' }}
                    className="absolute top-1/2 -translate-y-1/2 px-2.5 py-1 rounded-md border border-dashed border-teal-500/45 bg-teal-500/10 hover:bg-teal-500/20 text-teal-200 text-[10px] font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>ここに音源・MP4を追加（タップまたはドロップ）</span>
                  </button>
                )}

                {track.type === 'audio' && laneClips.length > 0 && (
                  <button
                    id={`btn-add-audio-clip-${track.id}`}
                    data-no-scrub="true"
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onImportAudioClick();
                    }}
                    style={{ left: `${laneEndPx + 12}px` }}
                    className="absolute top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg bg-teal-500/20 hover:bg-teal-500 text-teal-300 hover:text-slate-950 border border-teal-500/50 flex items-center justify-center shadow transition-colors cursor-pointer"
                    title="上の音声トラックに音源・MP4を追加"
                    aria-label="音源・MP4を追加"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}

          {/* Glowing Magnetic Snap Vertical Guideline */}
          {activeSnapGuide && (
            <div
              id="magnetic-snap-guideline"
              style={{ left: `${activeSnapGuide.time * pixelsPerSecond}px` }}
              className="absolute -top-7 bottom-0 w-[2px] -ml-[1px] bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.95)] z-30 pointer-events-none"
            />
          )}
        </div>
      </div>

      {/* Pinned Left Track Mute Gutter */}
      <div
        data-no-scrub="true"
        className="absolute left-0 top-7 bottom-0 w-10 z-30 bg-gradient-to-r from-[#0a0f1a] via-[#0a0f1a]/90 to-transparent pt-2 space-y-2 flex flex-col items-center pointer-events-none"
      >
        {tracks.map((track) => {
          const hClass = track.type === 'audio' ? 'h-16' : track.type === 'video' ? 'h-14' : 'h-8';
          return (
            <div key={track.id} className={`${hClass} flex items-center justify-center`}>
              <button
                id={`btn-track-mute-${track.id}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMute(track.id);
                }}
                className={`pointer-events-auto w-7 h-7 rounded-md flex items-center justify-center border transition-colors cursor-pointer ${
                  track.muted
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-400'
                    : 'bg-[#0f172a]/90 border-slate-700/80 text-slate-300 hover:text-white'
                }`}
                title={`${track.name}をミュート切替`}
                aria-label={`${track.name}のミュート切替`}
              >
                {track.muted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Center-Fixed Accent Blue Playhead */}
      <div
        id="center-playhead"
        className="absolute top-6 bottom-0 left-1/2 -translate-x-1/2 z-40 pointer-events-none flex flex-col items-center"
      >
        <div className="w-2.5 h-2.5 rounded-full bg-blue-400 border-2 border-white shadow-[0_0_8px_rgba(59,130,246,0.9)]" />
        <div className="w-[2px] flex-1 bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.85)]" />
      </div>
    </div>
  );
};
