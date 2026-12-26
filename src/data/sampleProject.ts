import type { ProjectSnapshot, TimelineClip, TimelineMarker, TimelineTrack } from '../types/editor';

export const WAVEFORM_SAMPLES_PER_SEC = 20;

/**
 * Generates realistic speech-like waveform with intentional silent gaps
 * and returns both the peak Float32Array and detected silence boundary timestamps.
 */
function buildSyntheticSpeechWaveform(
  durationSec: number,
  silenceRanges: Array<[number, number]>,
  seed: number
): { waveform: Float32Array; silenceBoundaries: number[] } {
  const count = Math.ceil(durationSec * WAVEFORM_SAMPLES_PER_SEC);
  const data = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const t = i / WAVEFORM_SAMPLES_PER_SEC;
    const inSilence = silenceRanges.some(([s, e]) => t >= s && t <= e);
    if (inSilence) {
      data[i] = 0.03 + 0.02 * Math.abs(Math.sin(t * 17 + seed));
    } else {
      const phrase = 0.55 + 0.45 * Math.sin(t * 2.7 + seed);
      const syllable = Math.abs(Math.sin(t * 9.3 + seed * 1.7));
      const detail = 0.25 * Math.abs(Math.cos(t * 23.1 + seed * 0.5));
      data[i] = Math.min(0.98, Math.max(0.12, phrase * syllable + detail));
    }
  }

  const silenceBoundaries: number[] = [];
  for (const [s, e] of silenceRanges) {
    if (s > 0 && s < durationSec) silenceBoundaries.push(s);
    if (e > 0 && e < durationSec) silenceBoundaries.push(e);
  }

  return { waveform: data, silenceBoundaries };
}

function buildSyntheticBgmWaveform(durationSec: number, seed: number): Float32Array {
  const count = Math.ceil(durationSec * WAVEFORM_SAMPLES_PER_SEC);
  const data = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / WAVEFORM_SAMPLES_PER_SEC;
    const beat = 0.45 + 0.4 * Math.pow(Math.abs(Math.sin(t * Math.PI * 2.1 + seed)), 2);
    const shimmer = 0.15 * Math.abs(Math.sin(t * 11.4));
    const fadeOut = t > durationSec - 3 ? Math.max(0.05, (durationSec - t) / 3) : 1;
    data[i] = Math.min(0.95, (beat + shimmer) * fadeOut);
  }
  return data;
}

export function createSampleProject(): ProjectSnapshot {
  const tracks: TimelineTrack[] = [
    { id: 'trk_video', type: 'video', name: '映像', muted: false, volume: 1.0 },
    { id: 'trk_audio', type: 'audio', name: '音声', muted: false, volume: 1.0 },
    { id: 'trk_text', type: 'text', name: 'テロップ', muted: false, volume: 1.0 },
  ];

  const mainSpeech = buildSyntheticSpeechWaveform(
    162,
    [
      [18.5, 21.0],
      [54.2, 57.5],
      [98.0, 101.2],
      [134.5, 137.0],
    ],
    1.3
  );

  const bgmWave = buildSyntheticBgmWaveform(18, 0.7);

  const clips: TimelineClip[] = [
    // Video track (total 181s = 3:01)
    {
      id: 'clip_v1',
      trackId: 'trk_video',
      type: 'video',
      name: 'OP タイトル映像',
      startTime: 0,
      duration: 15,
      sourceOffset: 0,
      sourceDuration: 18,
      palette: ['#1d4ed8', '#0ea5e9'],
    },
    {
      id: 'clip_v2',
      trackId: 'trk_video',
      type: 'video',
      name: 'メイン解説 Part 1',
      startTime: 15,
      duration: 53,
      sourceOffset: 0,
      sourceDuration: 60,
      palette: ['#0f766e', '#0284c7'],
    },
    {
      id: 'clip_v3',
      trackId: 'trk_video',
      type: 'video',
      name: '操作デモ (Bロール)',
      startTime: 68,
      duration: 42,
      sourceOffset: 0,
      sourceDuration: 48,
      palette: ['#1e3a8a', '#2563eb'],
    },
    {
      id: 'clip_v4',
      trackId: 'trk_video',
      type: 'video',
      name: 'メイン解説 Part 2',
      startTime: 110,
      duration: 54,
      sourceOffset: 0,
      sourceDuration: 60,
      palette: ['#0369a1', '#0d9488'],
    },
    {
      id: 'clip_v5',
      trackId: 'trk_video',
      type: 'video',
      name: 'エンディング',
      startTime: 164,
      duration: 17,
      sourceOffset: 0,
      sourceDuration: 20,
      palette: ['#1e293b', '#3b82f6'],
    },

    // Audio track
    {
      id: 'clip_a1',
      trackId: 'trk_audio',
      type: 'audio',
      name: 'OP_BGM_Chill.mp3',
      startTime: 0,
      duration: 18,
      sourceOffset: 0,
      sourceDuration: 18,
      palette: ['#0284c7', '#38bdf8'],
      waveform: bgmWave,
    },
    {
      id: 'clip_a2',
      trackId: 'trk_audio',
      type: 'audio',
      name: 'メイン収録トーク.wav',
      startTime: 14,
      duration: 162,
      sourceOffset: 0,
      sourceDuration: 162,
      palette: ['#0d9488', '#2dd4bf'],
      waveform: mainSpeech.waveform,
      silenceBoundaries: mainSpeech.silenceBoundaries,
    },

    // Text overlay track
    {
      id: 'clip_t1',
      trackId: 'trk_text',
      type: 'text',
      name: '縦型編集の極意',
      startTime: 2,
      duration: 11,
      sourceOffset: 0,
      sourceDuration: 20,
      palette: ['#d97706', '#f59e0b'],
      textContent: '縦型タイムライン編集の極意',
    },
    {
      id: 'clip_t2',
      trackId: 'trk_text',
      type: 'text',
      name: '① ピンチズームで精密調整',
      startTime: 24,
      duration: 28,
      sourceOffset: 0,
      sourceDuration: 40,
      palette: ['#d97706', '#f59e0b'],
      textContent: '① ピンチズームで0.1秒・フレーム調整',
    },
    {
      id: 'clip_t3',
      trackId: 'trk_text',
      type: 'text',
      name: '② 無音区間へスマート吸着',
      startTime: 70,
      duration: 32,
      sourceOffset: 0,
      sourceDuration: 40,
      palette: ['#d97706', '#f59e0b'],
      textContent: '② 無音区間の境目にスマートスナップ',
    },
    {
      id: 'clip_t4',
      trackId: 'trk_text',
      type: 'text',
      name: 'ご視聴ありがとう！',
      startTime: 165,
      duration: 15,
      sourceOffset: 0,
      sourceDuration: 20,
      palette: ['#d97706', '#f59e0b'],
      textContent: 'ご視聴ありがとうございました！',
    },
  ];

  const markers: TimelineMarker[] = [
    { id: 'mk_1', time: 15, label: '本編開始', color: '#38bdf8' },
    { id: 'mk_2', time: 68, label: '操作デモ', color: '#60a5fa' },
    { id: 'mk_3', time: 164, label: 'ED', color: '#fbbf24' },
  ];

  return { tracks, clips, markers };
}
