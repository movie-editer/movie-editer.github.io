import type { ProjectSnapshot, TimelineClip, TimelineMarker, TimelineTrack } from '../types/editor';

export const WAVEFORM_SAMPLES_PER_SEC = 20;

export function createSampleProject(): ProjectSnapshot {
  const tracks: TimelineTrack[] = [
    { id: 'trk_audio_1', type: 'audio', name: '音声 1', muted: false, volume: 1.0 },
    { id: 'trk_video', type: 'video', name: '映像', muted: false, volume: 1.0 },
    { id: 'trk_text', type: 'text', name: 'テロップ', muted: false, volume: 1.0 },
  ];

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
