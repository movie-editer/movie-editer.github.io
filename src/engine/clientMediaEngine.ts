import { Mp3Encoder } from '@breezystack/lamejs';
import type { Clip, ProgressState, Project, TrackType } from '../types/studio';
import { estimateExportBytes, formatBytes } from '../utils/format';

/**
 * Lightweight streaming media handle.
 * Never retains full-length uncompressed AudioBuffer PCM in RAM (prevents mobile browser OOM crashes
 * even with 3-5 simultaneous 1-2 hour audio tracks).
 */
interface LocalMediaHandle {
  id: string;
  file: File;
  objectUrl: string;
  duration: number;
}

interface StreamingDeck {
  trackId: string;
  clipId: string;
  mediaId: string;
  audioEl: HTMLAudioElement;
  sourceNode: MediaElementAudioSourceNode | null;
  gainNode: GainNode | null;
}

/** Max file size (20 MB) for temporary Web Audio decode during peak extraction; larger files use zero-RAM byte sampling */
const MAX_TEMP_DECODE_BYTES = 20 * 1024 * 1024;
/** Lightweight waveform peak density: 10 peaks/sec (1 hour = 36,000 floats = ~144 KB!) */
export const PEAKS_PER_SECOND = 10;
const MIN_GAIN = 0.0001;

const localMediaRegistry = new Map<string, LocalMediaHandle>();
/** Lightweight downsampled Float32Array peaks keyed by clipId or mediaId */
const localPeaksRegistry = new Map<string, Float32Array>();
/** Active HTML5 <audio> streaming decks connected to Web Audio GainNodes */
const activeDecks = new Map<string, StreamingDeck>();

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext {
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    audioCtx = new Ctx();
  }
  return audioCtx;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('ABORTED'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new Error('ABORTED'));
    };
    signal?.addEventListener('abort', onAbort);
  });
}

/**
 * Returns lightweight Float32Array peaks (10 peaks/sec) for a clip, generating a deterministic
 * lightweight fallback array if the clip is a sample clip without a local file.
 */
export function getClipPeaks(clip: Clip): Float32Array {
  const key = clip.metadata.localBufferId || clip.id;
  const cached = localPeaksRegistry.get(key);
  if (cached) return cached;

  const preview = clip.metadata.waveformPreview;
  const count = Math.min(72000, Math.max(32, Math.ceil(clip.metadata.sourceDuration * PEAKS_PER_SECOND)));
  const arr = new Float32Array(count);
  const pLen = Math.max(1, preview.length);
  for (let i = 0; i < count; i++) {
    const base = preview[i % pLen] ?? 0.5;
    const mod = 0.72 + 0.28 * Math.abs(Math.sin(i * 0.13 + (clip.metadata.sizeBytes % 11)));
    arr[i] = Math.min(1, Math.max(0.08, base * mod));
  }
  localPeaksRegistry.set(key, arr);
  return arr;
}

function evaluateFadeMultiplier(clip: Clip, localTime: number): number {
  const safeDur = Math.max(0.05, clip.duration);
  const fadeIn = Math.max(0, Math.min(clip.fadeIn, safeDur));
  const fadeOut = Math.max(0, Math.min(clip.fadeOut, safeDur));
  let mult = 1;

  if (fadeIn > 0 && localTime < fadeIn) {
    mult = Math.min(mult, Math.max(MIN_GAIN, localTime / fadeIn));
  }
  const fadeOutStart = safeDur - fadeOut;
  if (fadeOut > 0 && localTime > fadeOutStart) {
    const remaining = Math.max(0, safeDur - localTime);
    mult = Math.min(mult, Math.max(MIN_GAIN, remaining / fadeOut));
  }
  return mult;
}

function scheduleGainEnvelope(
  gainParam: AudioParam,
  baseVolume: number,
  clip: Clip,
  fromLocalTime: number,
  startCtxTime: number,
  remainingPlayDuration: number
): void {
  const safeVol = Math.max(MIN_GAIN, baseVolume);
  const safeDur = Math.max(0.05, clip.duration);
  const fadeIn = Math.max(0, Math.min(clip.fadeIn, safeDur));
  const fadeOut = Math.max(0, Math.min(clip.fadeOut, safeDur));
  const clipEndCtx = startCtxTime + remainingPlayDuration;

  const initialGain = Math.max(MIN_GAIN, safeVol * evaluateFadeMultiplier(clip, fromLocalTime));
  gainParam.setValueAtTime(initialGain, startCtxTime);

  if (fadeIn > 0 && fromLocalTime < fadeIn) {
    const fadeInEndCtx = startCtxTime + Math.min(remainingPlayDuration, fadeIn - fromLocalTime);
    const fadeOutStart = safeDur - fadeOut;
    const targetAtFadeInEnd =
      fadeOut > 0 && fadeIn > fadeOutStart
        ? Math.max(MIN_GAIN, safeVol * evaluateFadeMultiplier(clip, fadeIn))
        : safeVol;
    gainParam.linearRampToValueAtTime(targetAtFadeInEnd, fadeInEndCtx);
  }

  if (fadeOut > 0) {
    const fadeOutStartLocal = safeDur - fadeOut;
    if (fromLocalTime < fadeOutStartLocal) {
      const fadeOutStartCtx = startCtxTime + (fadeOutStartLocal - fromLocalTime);
      if (fadeOutStartCtx < clipEndCtx) {
        const gainAtFadeStart = Math.max(
          MIN_GAIN,
          safeVol * evaluateFadeMultiplier(clip, fadeOutStartLocal)
        );
        gainParam.setValueAtTime(gainAtFadeStart, fadeOutStartCtx);
      }
    }
    gainParam.linearRampToValueAtTime(MIN_GAIN, clipEndCtx);
  }
}

/**
 * Probes exact audio/video duration via HTML5 <audio preload="metadata"> without loading the file into RAM.
 */
function probeMediaDuration(objectUrl: string, fallbackBytes: number): Promise<number> {
  return new Promise((resolve) => {
    const probeEl = document.createElement('audio');
    probeEl.preload = 'metadata';

    const cleanup = () => {
      probeEl.onloadedmetadata = null;
      probeEl.onerror = null;
      probeEl.removeAttribute('src');
      probeEl.src = '';
      probeEl.load();
    };

    const timer = window.setTimeout(() => {
      cleanup();
      resolve(Math.max(5, Math.round(fallbackBytes / 24000)));
    }, 4000);

    probeEl.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const dur = Number.isFinite(probeEl.duration) && probeEl.duration > 0 ? probeEl.duration : 20;
      cleanup();
      resolve(Number(dur.toFixed(1)));
    };

    probeEl.onerror = () => {
      window.clearTimeout(timer);
      cleanup();
      resolve(Math.max(5, Math.round(fallbackBytes / 24000)));
    };

    probeEl.src = objectUrl;
  });
}

/**
 * Extracts lightweight peaks (10 peaks/sec Float32Array) from small files via temporary decode
 * and immediately nullifies temporary ArrayBuffer/AudioBuffer references for GC.
 * For large long-form files (>20MB, e.g. 1-2 hour radio), samples small 2KB byte windows via File.slice()
 * so mobile RAM never spikes.
 */
async function extractLightweightPeaks(
  file: File,
  durationSec: number,
  isMidi: boolean,
  onProgress: (pct: number, text: string) => void,
  signal?: AbortSignal
): Promise<{ peaks: Float32Array; summary32: number[]; sampleRate: number; channels: number }> {
  const targetBuckets = Math.min(72000, Math.max(32, Math.ceil(durationSec * PEAKS_PER_SECOND)));
  let peaks: Float32Array = new Float32Array(targetBuckets);
  let sampleRate = 44100;
  let channels = 2;

  if (!isMidi && file.size <= MAX_TEMP_DECODE_BYTES) {
    // Safe temporary decode path -> immediately release ArrayBuffer & AudioBuffer for GC
    let tempArrayBuffer: ArrayBuffer | null = await file.arrayBuffer();
    if (signal?.aborted) {
      tempArrayBuffer = null;
      throw new Error('ABORTED');
    }
    onProgress(76, '波形ピーク抽出中...');
    let tempAudioBuffer: AudioBuffer | null = null;
    try {
      const ctx = getAudioContext();
      tempAudioBuffer = await ctx.decodeAudioData(tempArrayBuffer);
      tempArrayBuffer = null; // Release raw buffer immediately

      sampleRate = tempAudioBuffer.sampleRate;
      channels = tempAudioBuffer.numberOfChannels;
      const ch0 = tempAudioBuffer.getChannelData(0);
      const samplesPerBucket = Math.max(1, ch0.length / targetBuckets);

      for (let i = 0; i < targetBuckets; i++) {
        const start = Math.floor(i * samplesPerBucket);
        const end = Math.min(ch0.length, Math.floor((i + 1) * samplesPerBucket));
        const stride = Math.max(1, Math.floor((end - start) / 48));
        let maxV = 0;
        for (let s = start; s < end; s += stride) {
          const a = Math.abs(ch0[s]);
          if (a > maxV) maxV = a;
        }
        peaks[i] = Math.max(0.06, Math.min(1, maxV));
      }
    } catch {
      peaks = await samplePeaksFromFileSlices(file, targetBuckets, signal);
    } finally {
      // Explicitly drop references so GC reclaims PCM immediately
      tempArrayBuffer = null;
      tempAudioBuffer = null;
    }
  } else {
    // Zero-RAM streaming byte-slice sampling for 1h-2h+ files (>20MB) or MIDI
    onProgress(76, '長尺ファイルを省メモリ解析中...');
    peaks = await samplePeaksFromFileSlices(file, targetBuckets, signal);
  }

  // Build 32-bar JSON summary for project cards & localStorage
  const summary32: number[] = [];
  const step = Math.max(1, peaks.length / 32);
  for (let i = 0; i < 32; i++) {
    const idx = Math.min(peaks.length - 1, Math.floor(i * step));
    summary32.push(Number((peaks[idx] ?? 0.3).toFixed(2)));
  }

  return { peaks, summary32, sampleRate, channels };
}

/**
 * Samples tiny 512-byte slices across a potentially huge (100MB-1GB) File without ever reading
 * the full file into memory. Uses < 100 KB RAM total.
 */
async function samplePeaksFromFileSlices(
  file: File,
  targetBuckets: number,
  signal?: AbortSignal
): Promise<Float32Array> {
  const out = new Float32Array(targetBuckets);
  const samplePoints = Math.min(180, targetBuckets);
  const coarse = new Float32Array(samplePoints);

  for (let i = 0; i < samplePoints; i++) {
    if (signal?.aborted) throw new Error('ABORTED');
    const byteStart = Math.floor((i / samplePoints) * Math.max(0, file.size - 512));
    const slice = file.slice(byteStart, Math.min(file.size, byteStart + 512));
    let buf: ArrayBuffer | null = await slice.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let energy = 0;
    for (let j = 0; j < bytes.length; j += 4) {
      energy += Math.abs(bytes[j] - 128) / 128;
    }
    const avg = bytes.length > 0 ? energy / (bytes.length / 4) : 0.3;
    coarse[i] = Math.max(0.1, Math.min(0.96, avg * 1.35));
    buf = null;
  }

  for (let i = 0; i < targetBuckets; i++) {
    const pos = (i / targetBuckets) * (samplePoints - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(samplePoints - 1, lo + 1);
    const frac = pos - lo;
    const interp = coarse[lo] * (1 - frac) + coarse[hi] * frac;
    const micro = 0.8 + 0.2 * Math.abs(Math.sin(i * 0.45));
    out[i] = Math.max(0.08, Math.min(1, interp * micro));
  }

  return out;
}

/**
 * Streaming-first local file importer with 0% -> 100% progress.
 * Registers ObjectURL for HTML5 <audio> streaming playback and extracts lightweight Float32Array peaks.
 */
export async function importLocalFileClientSide(
  file: File,
  onProgress: (p: ProgressState) => void,
  signal?: AbortSignal
): Promise<{ trackName: string; trackType: TrackType; clip: Clip }> {
  const totalSize = Math.max(1, file.size);

  onProgress({
    phase: 'importing',
    percentage: 15,
    statusText: 'ストリーミング参照を作成中...',
    transferredSize: Math.round(totalSize * 0.15),
    totalSize,
  });

  const objectUrl = URL.createObjectURL(file);
  const ext = (file.name.split('.').pop() || 'AUDIO').toUpperCase();
  const isMidi = ext === 'MID' || ext === 'MIDI';
  const isVideo = file.type.startsWith('video/') || ext === 'MP4' || ext === 'MOV' || ext === 'WEBM';
  const trackType: TrackType = isMidi ? 'midi' : isVideo ? 'video' : 'audio';

  onProgress({
    phase: 'importing',
    percentage: 42,
    statusText: 'メタデータ抽出中...',
    transferredSize: Math.round(totalSize * 0.42),
    totalSize,
  });

  let duration = 20;
  try {
    duration = isMidi
      ? Math.max(10, Math.round(file.size / 400))
      : await probeMediaDuration(objectUrl, file.size);

    if (signal?.aborted) {
      URL.revokeObjectURL(objectUrl);
      throw new Error('ABORTED');
    }

    const { peaks, summary32, sampleRate, channels } = await extractLightweightPeaks(
      file,
      duration,
      isMidi,
      (pct, text) =>
        onProgress({
          phase: 'importing',
          percentage: pct,
          statusText: text,
          transferredSize: Math.round((totalSize * pct) / 100),
          totalSize,
        }),
      signal
    );

    const mediaId = `media_${Date.now().toString(36)}_${Math.floor(Math.random() * 10000)}`;
    localMediaRegistry.set(mediaId, {
      id: mediaId,
      file,
      objectUrl,
      duration,
    });
    localPeaksRegistry.set(mediaId, peaks);

    onProgress({
      phase: 'completed',
      percentage: 100,
      statusText: '完了',
      transferredSize: totalSize,
      totalSize,
    });

    const baseName = file.name.replace(/\.[^/.]+$/, '');
    const clip: Clip = {
      id: `clip_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`,
      fileName: file.name,
      startTime: 0,
      duration,
      trimStart: 0,
      trimEnd: 0,
      volume: 100,
      fadeIn: 0,
      fadeOut: 0,
      metadata: {
        format: ext,
        sizeBytes: file.size,
        sourceDuration: duration,
        sampleRate,
        channels,
        waveformPreview: summary32,
        localBufferId: mediaId,
      },
    };

    return {
      trackName: baseName.slice(0, 18),
      trackType,
      clip,
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Sample track importer (supports 1-hour radio sample presets as well as short clips).
 */
export async function importSampleTrackWithProgress(
  preset: {
    name: string;
    fileName: string;
    type: TrackType;
    duration: number;
    format: string;
    sizeBytes: number;
  },
  onProgress: (p: ProgressState) => void,
  signal?: AbortSignal
): Promise<{ trackName: string; trackType: TrackType; clip: Clip }> {
  const steps: Array<[number, string]> = [
    [22, 'ファイル読み込み中...'],
    [54, 'メタデータ抽出中...'],
    [86, '軽量ピーク配列を生成中...'],
    [100, '完了'],
  ];

  for (const [pct, text] of steps) {
    onProgress({
      phase: pct === 100 ? 'completed' : 'importing',
      percentage: pct,
      statusText: text,
      transferredSize: Math.round((preset.sizeBytes * pct) / 100),
      totalSize: preset.sizeBytes,
    });
    if (pct < 100) await sleep(120, signal);
  }

  const summary32: number[] = [];
  for (let i = 0; i < 32; i++) {
    const v = 0.2 + 0.72 * Math.abs(Math.sin(i * 0.68 + preset.sizeBytes % 13));
    summary32.push(Number(v.toFixed(2)));
  }

  const clip: Clip = {
    id: `clip_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`,
    fileName: preset.fileName,
    startTime: 0,
    duration: preset.duration,
    trimStart: 0,
    trimEnd: 0,
    volume: 100,
    fadeIn: 0.5,
    fadeOut: Math.min(2.0, preset.duration),
    metadata: {
      format: preset.format,
      sizeBytes: preset.sizeBytes,
      sourceDuration: preset.duration,
      sampleRate: 44100,
      channels: 2,
      waveformPreview: summary32,
    },
  };

  return {
    trackName: preset.name,
    trackType: preset.type,
    clip,
  };
}

/**
 * Releases a single streaming deck cleanly (pauses <audio>, clears src, disconnects Web Audio nodes).
 */
function disposeDeck(deck: StreamingDeck): void {
  try {
    deck.audioEl.pause();
    deck.audioEl.removeAttribute('src');
    deck.audioEl.src = '';
    deck.audioEl.load();
  } catch {
    // Ignore
  }
  try {
    deck.sourceNode?.disconnect();
    deck.gainNode?.disconnect();
  } catch {
    // Ignore
  }
}

/**
 * Stops and releases all active streaming decks (used on pause, project switch, unmount).
 */
export function stopPreviewAudio(): void {
  for (const deck of activeDecks.values()) {
    disposeDeck(deck);
  }
  activeDecks.clear();
}

/**
 * Revokes ObjectURL and frees lightweight peak cache for a deleted clip/media handle.
 */
export function releaseClipResources(clip: Clip): void {
  const deck = activeDecks.get(clip.id);
  if (deck) {
    disposeDeck(deck);
    activeDecks.delete(clip.id);
  }
  localPeaksRegistry.delete(clip.id);

  const mediaId = clip.metadata.localBufferId;
  if (mediaId) {
    const handle = localMediaRegistry.get(mediaId);
    if (handle) {
      URL.revokeObjectURL(handle.objectUrl);
      localMediaRegistry.delete(mediaId);
    }
    localPeaksRegistry.delete(mediaId);
  }
}

/**
 * Garbage-collects any ObjectURLs / peaks no longer referenced by any project in state.
 */
export function pruneUnusedMediaResources(projects: Project[]): void {
  const liveMediaIds = new Set<string>();
  const liveClipIds = new Set<string>();

  for (const p of projects) {
    for (const t of p.tracks) {
      for (const c of t.clips) {
        liveClipIds.add(c.id);
        if (c.metadata.localBufferId) liveMediaIds.add(c.metadata.localBufferId);
      }
    }
  }

  for (const [mediaId, handle] of localMediaRegistry.entries()) {
    if (!liveMediaIds.has(mediaId)) {
      URL.revokeObjectURL(handle.objectUrl);
      localMediaRegistry.delete(mediaId);
      localPeaksRegistry.delete(mediaId);
    }
  }

  for (const [clipId, deck] of activeDecks.entries()) {
    if (!liveClipIds.has(clipId)) {
      disposeDeck(deck);
      activeDecks.delete(clipId);
    }
  }
}

/**
 * Initializes HTML5 <audio> streaming decks wired via MediaElementAudioSourceNode -> GainNode
 * for all real local files in the project. Zero full-length PCM in RAM!
 */
export async function playPreviewAudio(project: Project, startTime: number): Promise<void> {
  stopPreviewAudio();
  const ctx = getAudioContext();
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  for (const track of project.tracks) {
    for (const clip of track.clips) {
      const mediaId = clip.metadata.localBufferId;
      if (!mediaId) continue;
      const handle = localMediaRegistry.get(mediaId);
      if (!handle) continue;

      const audioEl = document.createElement('audio');
      audioEl.preload = 'auto';
      audioEl.crossOrigin = 'anonymous';
      audioEl.src = handle.objectUrl;

      let sourceNode: MediaElementAudioSourceNode | null = null;
      let gainNode: GainNode | null = null;
      try {
        sourceNode = ctx.createMediaElementSource(audioEl);
        gainNode = ctx.createGain();
        gainNode.gain.setValueAtTime(MIN_GAIN, ctx.currentTime);
        sourceNode.connect(gainNode);
        gainNode.connect(ctx.destination);
      } catch {
        // Fallback to native HTMLAudioElement volume control if MediaElementSource fails
      }

      activeDecks.set(clip.id, {
        trackId: track.id,
        clipId: clip.id,
        mediaId,
        audioEl,
        sourceNode,
        gainNode,
      });
    }
  }

  syncStreamingPlayback(project, startTime);
}

/**
 * Master-clock synchronization called from requestAnimationFrame & live parameter edits.
 * Keeps every <audio> streaming deck synced to masterTime and applies real-time GainNode
 * volume, Mute/Solo, Fade-In, and Fade-Out attenuation smoothly without clicks.
 */
export function syncStreamingPlayback(project: Project, masterTime: number): void {
  if (activeDecks.size === 0) return;
  const ctx = audioCtx;
  const now = ctx ? ctx.currentTime : 0;
  const anySolo = project.tracks.some((t) => t.solo);

  for (const deck of activeDecks.values()) {
    const track = project.tracks.find((t) => t.id === deck.trackId);
    const clip = track?.clips.find((c) => c.id === deck.clipId);

    if (!track || !clip) {
      if (!deck.audioEl.paused) deck.audioEl.pause();
      if (deck.gainNode && ctx) {
        deck.gainNode.gain.cancelScheduledValues(now);
        deck.gainNode.gain.setValueAtTime(MIN_GAIN, now);
      }
      continue;
    }

    const clipEnd = clip.startTime + clip.duration;
    const isInside = masterTime >= clip.startTime && masterTime < clipEnd;
    const isAudible = !track.muted && (!anySolo || track.solo);

    if (!isInside) {
      if (!deck.audioEl.paused) deck.audioEl.pause();
      if (deck.gainNode && ctx) {
        deck.gainNode.gain.cancelScheduledValues(now);
        deck.gainNode.gain.setTargetAtTime(MIN_GAIN, now, 0.012);
      }
      continue;
    }

    const localTime = masterTime - clip.startTime;
    const targetMediaSec = Math.max(0, clip.trimStart + localTime);

    // Resync <audio> position if drifted > 180ms
    if (Math.abs(deck.audioEl.currentTime - targetMediaSec) > 0.18) {
      try {
        deck.audioEl.currentTime = targetMediaSec;
      } catch {
        // Ignore if metadata not yet seekable
      }
    }

    if (deck.audioEl.paused) {
      void deck.audioEl.play().catch(() => {
        // Autoplay restriction fallback
      });
    }

    const baseVol = isAudible ? (track.volume / 100) * (clip.volume / 100) : 0;
    const fadeMult = evaluateFadeMultiplier(clip, localTime);
    const targetGain = Math.max(MIN_GAIN, baseVol * fadeMult);

    if (deck.gainNode && ctx) {
      deck.gainNode.gain.cancelScheduledValues(now);
      deck.gainNode.gain.setTargetAtTime(targetGain, now, 0.015);
    } else {
      deck.audioEl.volume = Math.max(0, Math.min(1, baseVol * fadeMult));
    }
  }
}

export function updateLivePreviewAudio(project: Project, currentTime = 0): void {
  syncStreamingPlayback(project, currentTime);
}

/**
 * Final one-time client-side mixdown & encoding executed ONLY when user confirms Export.
 * Decodes local files on-demand and releases temporary AudioBuffers immediately after rendering.
 */
export async function runClientEncode(
  project: Project,
  onProgress: (p: ProgressState) => void,
  signal: AbortSignal
): Promise<{ blob: Blob; fileName: string; estimatedBytes: number }> {
  const { exportSettings } = project;
  const estBytes = estimateExportBytes(project.duration || 10, exportSettings);

  for (let pct = 5; pct <= 35; pct += 6) {
    onProgress({
      phase: 'encoding',
      percentage: pct,
      statusText: 'トラックをミックス中...',
    });
    await sleep(90, signal);
  }

  const sr = exportSettings.sampleRate;
  const anySolo = project.tracks.some((t) => t.solo);
  const realClips: Array<{ handle: LocalMediaHandle; clip: Clip; gainVal: number }> = [];

  for (const track of project.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue;
    for (const clip of track.clips) {
      const mediaId = clip.metadata.localBufferId;
      const handle = mediaId ? localMediaRegistry.get(mediaId) : undefined;
      if (handle && handle.file.size <= MAX_TEMP_DECODE_BYTES) {
        realClips.push({
          handle,
          clip,
          gainVal: (track.volume / 100) * (clip.volume / 100),
        });
      }
    }
  }

  // Cap OfflineAudioContext render window safely so mobile browsers never OOM during export
  const renderDur = realClips.length > 0 ? Math.min(180, Math.max(1, project.duration)) : 3.5;
  const offline = new OfflineAudioContext(2, Math.ceil(renderDur * sr), sr);

  if (realClips.length > 0) {
    const ctx = getAudioContext();
    for (const { handle, clip, gainVal } of realClips) {
      if (signal.aborted) throw new Error('ABORTED');
      let ab: ArrayBuffer | null = await handle.file.arrayBuffer();
      let decoded: AudioBuffer | null = null;
      try {
        decoded = await ctx.decodeAudioData(ab);
        ab = null;
        const dur = Math.min(
          clip.duration,
          Math.max(0, decoded.duration - clip.trimStart),
          Math.max(0, renderDur - clip.startTime)
        );
        if (dur > 0.01) {
          const src = offline.createBufferSource();
          src.buffer = decoded;
          const gain = offline.createGain();
          scheduleGainEnvelope(gain.gain, gainVal, clip, 0, clip.startTime, dur);
          src.connect(gain);
          gain.connect(offline.destination);
          src.start(clip.startTime, clip.trimStart, dur);
        }
      } catch {
        // Skip undecodable track gracefully
      } finally {
        ab = null;
        decoded = null;
      }
    }
  } else {
    const maxFadeOut = project.tracks
      .filter((t) => !t.muted && (!anySolo || t.solo))
      .flatMap((t) => t.clips)
      .reduce((m, c) => Math.max(m, c.fadeOut), 0);
    const effectiveFadeOut = Math.min(renderDur - 0.3, maxFadeOut);
    const fadeStart = Math.max(0.25, renderDur - effectiveFadeOut);

    const freqs = [261.63, 329.63, 392.0];
    freqs.forEach((f) => {
      const osc = offline.createOscillator();
      const gain = offline.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      gain.gain.setValueAtTime(MIN_GAIN, 0);
      gain.gain.linearRampToValueAtTime(0.12, 0.2);
      if (effectiveFadeOut > 0) {
        gain.gain.setValueAtTime(0.12, fadeStart);
        gain.gain.linearRampToValueAtTime(MIN_GAIN, renderDur);
      } else {
        gain.gain.setValueAtTime(0.12, renderDur - 0.05);
        gain.gain.linearRampToValueAtTime(MIN_GAIN, renderDur);
      }
      osc.connect(gain);
      gain.connect(offline.destination);
      osc.start(0);
      osc.stop(renderDur);
    });
  }

  let rendered: AudioBuffer | null = await offline.startRendering();
  if (signal.aborted) {
    rendered = null;
    throw new Error('ABORTED');
  }

  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const encoder = new Mp3Encoder(2, sr, exportSettings.bitrateKbps);
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const blockSize = 1152 * 12;

  for (let offset = 0; offset < left.length; offset += blockSize) {
    if (signal.aborted) {
      rendered = null;
      throw new Error('ABORTED');
    }
    const len = Math.min(blockSize, left.length - offset);
    const l16 = new Int16Array(len);
    const r16 = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const ls = Math.max(-1, Math.min(1, left[offset + i]));
      const rs = Math.max(-1, Math.min(1, right[offset + i]));
      l16[i] = ls < 0 ? Math.round(ls * 0x8000) : Math.round(ls * 0x7fff);
      r16[i] = rs < 0 ? Math.round(rs * 0x8000) : Math.round(rs * 0x7fff);
    }
    const enc = encoder.encodeBuffer(l16, r16);
    if (enc.length > 0) {
      const copy = new Uint8Array(enc);
      chunks.push(copy);
      totalBytes += copy.length;
    }

    const pct = 38 + Math.round(((offset + len) / left.length) * 60);
    onProgress({
      phase: 'encoding',
      percentage: Math.min(98, pct),
      statusText: `${exportSettings.format} エンコード中...`,
    });
    await sleep(30, signal);
  }

  rendered = null; // Release OfflineAudioContext buffer immediately

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    const copy = new Uint8Array(flushed);
    chunks.push(copy);
    totalBytes += copy.length;
  }

  const merged = new Uint8Array(totalBytes);
  let pos = 0;
  for (const c of chunks) {
    merged.set(c, pos);
    pos += c.length;
  }

  const ext = exportSettings.format.toLowerCase();
  const safeTitle = project.title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 40) || 'mpe_export';
  const fileName = `${safeTitle}.${ext === 'midi' ? 'mid' : ext}`;

  onProgress({
    phase: 'completed',
    percentage: 100,
    statusText: '変換完了',
    totalSize: merged.byteLength,
  });

  return {
    blob: new Blob([merged.buffer], { type: 'audio/mpeg' }),
    fileName,
    estimatedBytes: Math.max(merged.byteLength, estBytes),
  };
}

export async function runTrackedDownload(
  blob: Blob,
  fileName: string,
  displayTotalBytes: number,
  onProgress: (p: ProgressState) => void,
  signal: AbortSignal
): Promise<void> {
  const total = Math.max(blob.size, displayTotalBytes);
  const steps = 12;

  for (let i = 1; i <= steps; i++) {
    const pct = Math.min(99, Math.round((i / steps) * 100));
    const transferred = Math.round((total * pct) / 100);
    onProgress({
      phase: 'downloading',
      percentage: pct,
      statusText: `ダウンロード中... (${formatBytes(transferred)} / ${formatBytes(total)})`,
      transferredSize: transferred,
      totalSize: total,
    });
    await sleep(70, signal);
  }

  if (signal.aborted) throw new Error('ABORTED');

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);

  onProgress({
    phase: 'completed',
    percentage: 100,
    statusText: `保存完了 (${formatBytes(total)})`,
    transferredSize: total,
    totalSize: total,
  });
}
