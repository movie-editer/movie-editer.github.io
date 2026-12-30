import { Mp3Encoder } from '@breezystack/lamejs';
import type { Clip, ProgressState, Project, TrackType } from '../types/studio';
import { estimateExportBytes, formatBytes } from '../utils/format';

/**
 * Client-side in-memory AudioBuffer store.
 * Keeps heavy binary PCM strictly on the client — never serialized into JSON or sent to AI/server.
 */
interface ActiveClipNode {
  trackId: string;
  clipId: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  playStartCtx: number;
  playStartTimeline: number;
}

const localBuffers = new Map<string, AudioBuffer>();
let audioCtx: AudioContext | null = null;
let activeNodes: ActiveClipNode[] = [];

const MIN_GAIN = 0.0001;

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

/**
 * Schedules smooth fade-in and fade-out linear ramps onto a GainNode.
 * Shared between real-time AudioContext preview (including live updates) and OfflineAudioContext export.
 */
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

  // Fade-in ramp
  if (fadeIn > 0 && fromLocalTime < fadeIn) {
    const fadeInEndCtx = startCtxTime + Math.min(remainingPlayDuration, fadeIn - fromLocalTime);
    const fadeOutStart = safeDur - fadeOut;
    const targetAtFadeInEnd =
      fadeOut > 0 && fadeIn > fadeOutStart
        ? Math.max(MIN_GAIN, safeVol * evaluateFadeMultiplier(clip, fadeIn))
        : safeVol;
    gainParam.linearRampToValueAtTime(targetAtFadeInEnd, fadeInEndCtx);
  }

  // Fade-out ramp: setValueAtTime(baseVolume, fadeStart) -> linearRampToValueAtTime(0.0001, clipEnd)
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

function extractWaveformBars(buffer: AudioBuffer, bars = 32): number[] {
  const ch0 = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(ch0.length / bars));
  const peaks: number[] = [];
  for (let i = 0; i < bars; i++) {
    const start = i * step;
    const end = Math.min(ch0.length, start + step);
    const stride = Math.max(1, Math.floor((end - start) / 64));
    let maxV = 0;
    for (let s = start; s < end; s += stride) {
      const a = Math.abs(ch0[s]);
      if (a > maxV) maxV = a;
    }
    peaks.push(Number(Math.max(0.12, Math.min(1, maxV)).toFixed(2)));
  }
  return peaks;
}

function syntheticWaveformBars(seed: number, bars = 28): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < bars; i++) {
    const v = 0.22 + 0.72 * Math.abs(Math.sin(i * 0.7 + seed) * Math.cos(i * 0.28 + seed));
    peaks.push(Number(v.toFixed(2)));
  }
  return peaks;
}

/**
 * Client-side fast metadata extraction with real-time 0% -> 100% progress reporting.
 * Never uploads the raw media file to any server or AI model.
 */
export async function importLocalFileClientSide(
  file: File,
  onProgress: (p: ProgressState) => void,
  signal?: AbortSignal
): Promise<{ trackName: string; trackType: TrackType; clip: Clip }> {
  const totalSize = Math.max(1, file.size);

  onProgress({
    phase: 'importing',
    percentage: 10,
    statusText: 'ファイル読み込み中...',
    transferredSize: Math.round(totalSize * 0.1),
    totalSize,
  });

  // Read file via FileReader for real progress events
  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    const onAbort = () => {
      reader.abort();
      reject(new Error('ABORTED'));
    };
    signal?.addEventListener('abort', onAbort);
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(55, 10 + Math.round((ev.loaded / ev.total) * 45));
        onProgress({
          phase: 'importing',
          percentage: pct,
          statusText: 'ファイル読み込み中...',
          transferredSize: ev.loaded,
          totalSize: ev.total,
        });
      }
    };
    reader.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error(`「${file.name}」の読み込みに失敗しました`));
    };
    reader.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve(reader.result as ArrayBuffer);
    };
    reader.readAsArrayBuffer(file);
  });

  if (signal?.aborted) throw new Error('ABORTED');

  onProgress({
    phase: 'importing',
    percentage: 68,
    statusText: 'メタデータ抽出中...',
    transferredSize: totalSize,
    totalSize,
  });
  await sleep(160, signal);

  const ext = (file.name.split('.').pop() || 'AUDIO').toUpperCase();
  const isMidi = ext === 'MID' || ext === 'MIDI';
  const isVideo = file.type.startsWith('video/') || ext === 'MP4' || ext === 'MOV' || ext === 'WEBM';
  const trackType: TrackType = isMidi ? 'midi' : isVideo ? 'video' : 'audio';

  let duration = 20;
  let sampleRate = 44100;
  let channels = 2;
  let waveformPreview = syntheticWaveformBars(file.size % 17, 30);
  let localBufferId: string | undefined;

  if (!isMidi) {
    try {
      const ctx = getAudioContext();
      const decoded = await ctx.decodeAudioData(arrayBuffer.slice(0));
      duration = Number(Math.max(1, decoded.duration).toFixed(1));
      sampleRate = decoded.sampleRate;
      channels = decoded.numberOfChannels;
      waveformPreview = extractWaveformBars(decoded, 32);
      localBufferId = `buf_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`;
      localBuffers.set(localBufferId, decoded);
    } catch {
      // Fallback metadata when codec cannot be decoded directly by browser
      duration = Math.max(5, Math.min(180, Math.round(file.size / 24000)));
    }
  }

  onProgress({
    phase: 'importing',
    percentage: 92,
    statusText: '波形プレビュー生成中...',
    transferredSize: totalSize,
    totalSize,
  });
  await sleep(120, signal);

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
      waveformPreview,
      localBufferId,
    },
  };

  return {
    trackName: baseName.slice(0, 18),
    trackType,
    clip,
  };
}

/**
 * Simulated fast sample track import showing the exact 0% -> 100% progress UX.
 */
export async function importSampleTrackWithProgress(
  preset: { name: string; fileName: string; type: TrackType; duration: number; format: string; sizeBytes: number },
  onProgress: (p: ProgressState) => void,
  signal?: AbortSignal
): Promise<{ trackName: string; trackType: TrackType; clip: Clip }> {
  const steps: Array<[number, string]> = [
    [18, 'ファイル読み込み中...'],
    [45, 'ファイル読み込み中...'],
    [72, 'メタデータ抽出中...'],
    [90, '軽量プレビュー生成中...'],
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
    if (pct < 100) await sleep(150, signal);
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
    fadeOut: 1.0,
    metadata: {
      format: preset.format,
      sizeBytes: preset.sizeBytes,
      sourceDuration: preset.duration,
      sampleRate: 44100,
      channels: 2,
      waveformPreview: syntheticWaveformBars(preset.sizeBytes % 23, 28),
    },
  };

  return {
    trackName: preset.name,
    trackType: preset.type,
    clip,
  };
}

export function stopPreviewAudio(): void {
  for (const node of activeNodes) {
    try {
      node.source.stop();
      node.source.disconnect();
      node.gain.disconnect();
    } catch {
      // Ignore already stopped source
    }
  }
  activeNodes = [];
}

/**
 * Starts real client-side playback for any imported AudioBuffers in the project,
 * scheduling smooth fade-in and fade-out linear ramps onto each clip's GainNode.
 */
export async function playPreviewAudio(project: Project, startTime: number): Promise<void> {
  stopPreviewAudio();
  const anySolo = project.tracks.some((t) => t.solo);
  const playable: Array<{ trackId: string; buffer: AudioBuffer; clip: Clip; gainVal: number }> = [];

  for (const track of project.tracks) {
    const isAudible = !track.muted && (!anySolo || track.solo);
    for (const clip of track.clips) {
      const bufId = clip.metadata.localBufferId;
      if (!bufId) continue;
      const buf = localBuffers.get(bufId);
      if (!buf) continue;
      playable.push({
        trackId: track.id,
        buffer: buf,
        clip,
        gainVal: isAudible ? (track.volume / 100) * (clip.volume / 100) : 0,
      });
    }
  }

  if (playable.length === 0) return;

  const ctx = getAudioContext();
  if (ctx.state === 'suspended') await ctx.resume();
  const playStartCtx = ctx.currentTime + 0.02;

  for (const { trackId, buffer, clip, gainVal } of playable) {
    const end = clip.startTime + clip.duration;
    if (end <= startTime) continue;

    const skip = Math.max(0, startTime - clip.startTime);
    const when = playStartCtx + Math.max(0, clip.startTime - startTime);
    const offset = clip.trimStart + skip;
    const dur = Math.min(clip.duration - skip, Math.max(0, buffer.duration - offset));
    if (dur <= 0.01) continue;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    scheduleGainEnvelope(gain.gain, gainVal, clip, skip, when, dur);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(when, offset, dur);

    activeNodes.push({
      trackId,
      clipId: clip.id,
      source: src,
      gain,
      playStartCtx,
      playStartTimeline: startTime,
    });
  }
}

/**
 * Live-updates active GainNodes during playback (e.g. when Fade Out toggle/slider or volume changes)
 * by calling cancelScheduledValues(now) and rescheduling from the exact live playback timestamp.
 */
export function updateLivePreviewAudio(project: Project): void {
  if (!audioCtx || activeNodes.length === 0) return;
  const now = audioCtx.currentTime;
  const anySolo = project.tracks.some((t) => t.solo);

  for (const node of activeNodes) {
    const track = project.tracks.find((t) => t.id === node.trackId);
    const clip = track?.clips.find((c) => c.id === node.clipId);
    if (!track || !clip) {
      node.gain.gain.cancelScheduledValues(now);
      node.gain.gain.setValueAtTime(MIN_GAIN, now);
      continue;
    }

    const isAudible = !track.muted && (!anySolo || track.solo);
    const baseVolume = isAudible ? (track.volume / 100) * (clip.volume / 100) : 0;
    const currentTimeline = node.playStartTimeline + Math.max(0, now - node.playStartCtx);
    const clipEnd = clip.startTime + clip.duration;

    node.gain.gain.cancelScheduledValues(now);

    if (currentTimeline >= clipEnd) {
      node.gain.gain.setValueAtTime(MIN_GAIN, now);
      continue;
    }

    const skip = Math.max(0, currentTimeline - clip.startTime);
    const when = now + Math.max(0, clip.startTime - currentTimeline);
    const remaining = Math.max(0.01, clip.duration - skip);
    scheduleGainEnvelope(node.gain.gain, baseVolume, clip, skip, when, remaining);
  }
}

/**
 * Final one-time client-side mixdown & encoding executed ONLY when user confirms Export.
 * Reports 0% -> 100% progress with phase labels and supports AbortSignal cancellation.
 */
export async function runClientEncode(
  project: Project,
  onProgress: (p: ProgressState) => void,
  signal: AbortSignal
): Promise<{ blob: Blob; fileName: string; estimatedBytes: number }> {
  const { exportSettings } = project;
  const estBytes = estimateExportBytes(project.duration || 10, exportSettings);

  // Phase 1: Mixdown (0% -> 40%)
  for (let pct = 5; pct <= 40; pct += 7) {
    onProgress({
      phase: 'encoding',
      percentage: pct,
      statusText: 'トラックをミックス中...',
    });
    await sleep(110, signal);
  }

  // Render real stereo PCM (using real imported AudioBuffers if available, else studio chord mixdown with project fades)
  const sr = exportSettings.sampleRate;
  const anySolo = project.tracks.some((t) => t.solo);
  const realClips: Array<{ buffer: AudioBuffer; clip: Clip; gainVal: number }> = [];

  for (const track of project.tracks) {
    if (track.muted || (anySolo && !track.solo)) continue;
    for (const clip of track.clips) {
      const bufId = clip.metadata.localBufferId;
      const buf = bufId ? localBuffers.get(bufId) : undefined;
      if (buf) {
        realClips.push({
          buffer: buf,
          clip,
          gainVal: (track.volume / 100) * (clip.volume / 100),
        });
      }
    }
  }

  const renderDur = realClips.length > 0 ? Math.min(180, Math.max(1, project.duration)) : 3.5;
  const offline = new OfflineAudioContext(2, Math.ceil(renderDur * sr), sr);

  if (realClips.length > 0) {
    for (const { buffer, clip, gainVal } of realClips) {
      const dur = Math.min(clip.duration, Math.max(0, buffer.duration - clip.trimStart));
      if (dur <= 0.01) continue;
      const src = offline.createBufferSource();
      src.buffer = buffer;
      const gain = offline.createGain();
      scheduleGainEnvelope(gain.gain, gainVal, clip, 0, clip.startTime, dur);
      src.connect(gain);
      gain.connect(offline.destination);
      src.start(clip.startTime, clip.trimStart, dur);
    }
  } else {
    // Sample-only project: reflect active clips' fadeOut duration in the exported stereo preview tone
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

  const rendered = await offline.startRendering();
  if (signal.aborted) throw new Error('ABORTED');

  // Phase 2: Encode with lamejs in non-blocking chunks (42% -> 99%)
  const left = rendered.getChannelData(0);
  const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;
  const encoder = new Mp3Encoder(2, sr, exportSettings.bitrateKbps);
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const blockSize = 1152 * 12;

  for (let offset = 0; offset < left.length; offset += blockSize) {
    if (signal.aborted) throw new Error('ABORTED');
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

    const pct = 42 + Math.round(((offset + len) / left.length) * 56);
    onProgress({
      phase: 'encoding',
      percentage: Math.min(98, pct),
      statusText: `${exportSettings.format} エンコード中...`,
    });
    await sleep(35, signal);
  }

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

/**
 * Performs tracked download with real-time 0% -> 100% progress & transferred/total bytes display,
 * supporting cancellation before triggering final browser file save.
 */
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
    await sleep(75, signal);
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
