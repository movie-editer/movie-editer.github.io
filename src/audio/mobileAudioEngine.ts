import { Mp3Encoder } from '@breezystack/lamejs';
import { WAVEFORM_SAMPLES_PER_SEC } from '../data/sampleProject';
import type { TimelineClip, TimelineTrack } from '../types/editor';
import { extractAudioFromMp4, isMp4LikeFile } from './mp4AudioExtractor';

export interface DecodedMobileAudio {
  assetId: string;
  fileName: string;
  buffer: AudioBuffer;
  duration: number;
  waveform: Float32Array;
  silenceBoundaries: number[];
  convertedFromVideo: boolean;
}

let assetCounter = 0;

/**
 * Builds a 20 peaks/sec normalized envelope and automatically detects silence boundaries
 * (quiet spans < 0.04 lasting >= 0.35s) for Smart Magnetic Snapping.
 */
function analyzeWaveformAndSilence(buffer: AudioBuffer): {
  waveform: Float32Array;
  silenceBoundaries: number[];
} {
  const sr = buffer.sampleRate;
  const totalSamples = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  const numBuckets = Math.max(1, Math.ceil(buffer.duration * WAVEFORM_SAMPLES_PER_SEC));
  const samplesPerBucket = sr / WAVEFORM_SAMPLES_PER_SEC;
  const waveform = new Float32Array(numBuckets);

  for (let i = 0; i < numBuckets; i++) {
    const start = Math.floor(i * samplesPerBucket);
    const end = Math.min(totalSamples, Math.floor((i + 1) * samplesPerBucket));
    const stride = end - start > 256 ? Math.floor((end - start) / 128) : 1;
    let peak = 0;
    for (let s = start; s < end; s += stride) {
      const v = ch1 ? Math.abs((ch0[s] + ch1[s]) * 0.5) : Math.abs(ch0[s]);
      if (v > peak) peak = v;
    }
    waveform[i] = Math.min(1, peak);
  }

  // Detect natural silence intervals (>= 7 buckets = 0.35s below threshold)
  const SILENCE_THRESH = 0.04;
  const MIN_SILENCE_BUCKETS = 7;
  const silenceBoundaries: number[] = [];
  let runStart = -1;

  for (let i = 0; i < numBuckets; i++) {
    if (waveform[i] < SILENCE_THRESH) {
      if (runStart === -1) runStart = i;
    } else if (runStart !== -1) {
      const runLen = i - runStart;
      if (runLen >= MIN_SILENCE_BUCKETS) {
        if (runStart > 0) silenceBoundaries.push(Number((runStart / WAVEFORM_SAMPLES_PER_SEC).toFixed(2)));
        silenceBoundaries.push(Number((i / WAVEFORM_SAMPLES_PER_SEC).toFixed(2)));
      }
      runStart = -1;
    }
  }

  return { waveform, silenceBoundaries };
}

class MobileAudioEngine {
  private ctx: AudioContext | null = null;
  private activeSources: AudioBufferSourceNode[] = [];
  private activeTrackGains = new Map<string, GainNode>();

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    return this.ctx;
  }

  async decodeFile(file: File): Promise<DecodedMobileAudio> {
    const ctx = this.ensureContext();
    let arrayBuffer: ArrayBuffer;
    try {
      arrayBuffer = await file.arrayBuffer();
    } catch {
      throw new Error(`「${file.name}」の読み込みに失敗しました。`);
    }

    if (arrayBuffer.byteLength === 0) {
      throw new Error(`「${file.name}」は空のファイルです。`);
    }

    const isVideo = /\.(mp4|m4v|mov)$/i.test(file.name) || file.type.startsWith('video/');
    let audioBuffer: AudioBuffer;

    try {
      audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
    } catch {
      if (isMp4LikeFile(file, arrayBuffer)) {
        audioBuffer = await extractAudioFromMp4(arrayBuffer, ctx);
      } else {
        throw new Error(
          `「${file.name}」は非対応の形式です（対応: MP3 / WAV / M4A / MP4 / MOV 等）。`
        );
      }
    }

    const { waveform, silenceBoundaries } = analyzeWaveformAndSilence(audioBuffer);
    assetCounter += 1;

    return {
      assetId: `audio_asset_${Date.now().toString(36)}_${assetCounter}`,
      fileName: file.name,
      buffer: audioBuffer,
      duration: audioBuffer.duration,
      waveform,
      silenceBoundaries,
      convertedFromVideo: isVideo,
    };
  }

  async play(
    tracks: TimelineTrack[],
    clips: TimelineClip[],
    buffers: Record<string, AudioBuffer>,
    startTime: number
  ): Promise<void> {
    this.stop();
    const hasRealAudio = clips.some((c) => c.assetId && buffers[c.assetId]);
    if (!hasRealAudio) return;

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const now = ctx.currentTime + 0.02;

    for (const track of tracks) {
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(track.muted ? 0 : track.volume, now);
      gain.connect(ctx.destination);
      this.activeTrackGains.set(track.id, gain);
    }

    for (const clip of clips) {
      if (!clip.assetId) continue;
      const buf = buffers[clip.assetId];
      const trackGain = this.activeTrackGains.get(clip.trackId);
      if (!buf || !trackGain) continue;

      const clipEnd = clip.startTime + clip.duration;
      if (clipEnd <= startTime) continue;

      const skip = Math.max(0, startTime - clip.startTime);
      const when = now + Math.max(0, clip.startTime - startTime);
      const offset = clip.sourceOffset + skip;
      const dur = Math.min(clip.duration - skip, Math.max(0, buf.duration - offset));
      if (dur <= 0.005) continue;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(trackGain);
      src.start(when, offset, dur);
      this.activeSources.push(src);
    }
  }

  updateTrackMute(tracks: TimelineTrack[]): void {
    if (!this.ctx || this.activeTrackGains.size === 0) return;
    const now = this.ctx.currentTime;
    for (const track of tracks) {
      const gain = this.activeTrackGains.get(track.id);
      if (gain) {
        gain.gain.setTargetAtTime(track.muted ? 0 : track.volume, now, 0.015);
      }
    }
  }

  stop(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped source
      }
    }
    for (const g of this.activeTrackGains.values()) {
      try {
        g.disconnect();
      } catch {
        // Ignore
      }
    }
    this.activeSources = [];
    this.activeTrackGains.clear();
  }

  /**
   * Mixes down all real imported audio clips via OfflineAudioContext and encodes to 192kbps MP3.
   */
  async exportImportedAudioToMp3(
    tracks: TimelineTrack[],
    clips: TimelineClip[],
    buffers: Record<string, AudioBuffer>
  ): Promise<Blob> {
    const playableClips = clips.filter((c) => {
      if (!c.assetId || !buffers[c.assetId]) return false;
      const tr = tracks.find((t) => t.id === c.trackId);
      return Boolean(tr && !tr.muted);
    });

    if (playableClips.length === 0) {
      throw new Error('書き出せる読み込み済み音源がありません（Audio ボタンから音源を追加してください）。');
    }

    const totalDuration = playableClips.reduce(
      (maxEnd, c) => Math.max(maxEnd, c.startTime + c.duration),
      0
    );

    const sr = 44100;
    const offlineCtx = new OfflineAudioContext(2, Math.ceil(totalDuration * sr), sr);

    for (const clip of playableClips) {
      const buf = buffers[clip.assetId!];
      const tr = tracks.find((t) => t.id === clip.trackId);
      const gain = offlineCtx.createGain();
      gain.gain.setValueAtTime(tr?.volume ?? 1.0, 0);
      gain.connect(offlineCtx.destination);

      const src = offlineCtx.createBufferSource();
      src.buffer = buf;
      src.connect(gain);
      const dur = Math.min(clip.duration, Math.max(0, buf.duration - clip.sourceOffset));
      if (dur > 0.005) {
        src.start(clip.startTime, clip.sourceOffset, dur);
      }
    }

    const rendered = await offlineCtx.startRendering();
    const left = rendered.getChannelData(0);
    const right = rendered.numberOfChannels > 1 ? rendered.getChannelData(1) : left;

    const encoder = new Mp3Encoder(2, sr, 192);
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    const blockSize = 1152 * 16;
    const lInt16 = new Int16Array(blockSize);
    const rInt16 = new Int16Array(blockSize);

    for (let offset = 0; offset < left.length; offset += blockSize) {
      const len = Math.min(blockSize, left.length - offset);
      const lBuf = len === blockSize ? lInt16 : new Int16Array(len);
      const rBuf = len === blockSize ? rInt16 : new Int16Array(len);
      for (let i = 0; i < len; i++) {
        const ls = Math.max(-1, Math.min(1, left[offset + i]));
        const rs = Math.max(-1, Math.min(1, right[offset + i]));
        lBuf[i] = ls < 0 ? Math.round(ls * 0x8000) : Math.round(ls * 0x7fff);
        rBuf[i] = rs < 0 ? Math.round(rs * 0x8000) : Math.round(rs * 0x7fff);
      }
      const encoded = encoder.encodeBuffer(lBuf, rBuf);
      if (encoded.length > 0) {
        const copy = new Uint8Array(encoded);
        chunks.push(copy);
        totalBytes += copy.length;
      }
      await new Promise<void>((r) => window.setTimeout(r, 0));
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

    return new Blob([merged.buffer], { type: 'audio/mpeg' });
  }
}

export const mobileAudioEngine = new MobileAudioEngine();
