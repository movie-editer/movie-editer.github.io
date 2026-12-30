import type { Project, Track } from '../types/studio';

function makeWave(seed: number, count = 28): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const v = 0.25 + 0.7 * Math.abs(Math.sin(i * 0.65 + seed) * Math.cos(i * 0.23 + seed * 0.5));
    out.push(Number(v.toFixed(2)));
  }
  return out;
}

export function computeProjectDuration(tracks: Track[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      const end = clip.startTime + clip.duration;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return Number(maxEnd.toFixed(2));
}

export function createInitialProjects(): Project[] {
  const now = Date.now();

  const p1Tracks: Track[] = [
    {
      id: 'trk_1',
      name: 'メイン収録 (声)',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 100,
      color: 'violet',
      clips: [
        {
          id: 'clip_101',
          fileName: 'podcast_ep12_voice.wav',
          startTime: 0,
          duration: 40,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0.3,
          fadeOut: 0.5,
          metadata: {
            format: 'WAV',
            sizeBytes: 7_056_000,
            sourceDuration: 40,
            sampleRate: 44100,
            channels: 2,
            waveformPreview: makeWave(1.2, 32),
          },
        },
      ],
    },
    {
      id: 'trk_2',
      name: 'Lo-Fi BGM',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 45,
      color: 'emerald',
      clips: [
        {
          id: 'clip_102',
          fileName: 'lofi_midnight_loop.mp3',
          startTime: 2,
          duration: 43,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 1.5,
          fadeOut: 3.0,
          metadata: {
            format: 'MP3',
            sizeBytes: 1_032_000,
            sourceDuration: 45,
            sampleRate: 44100,
            channels: 2,
            waveformPreview: makeWave(2.7, 32),
          },
        },
      ],
    },
    {
      id: 'trk_3',
      name: 'ジングル SE',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 85,
      color: 'amber',
      clips: [
        {
          id: 'clip_103',
          fileName: 'intro_sparkle_se.wav',
          startTime: 0,
          duration: 5,
          trimStart: 0,
          trimEnd: 0,
          volume: 95,
          fadeIn: 0,
          fadeOut: 0.8,
          metadata: {
            format: 'WAV',
            sizeBytes: 882_000,
            sourceDuration: 5,
            sampleRate: 44100,
            channels: 2,
            waveformPreview: makeWave(4.1, 16),
          },
        },
      ],
    },
  ];

  const p2Tracks: Track[] = [
    {
      id: 'trk_201',
      name: '縦型リール映像',
      type: 'video',
      muted: false,
      solo: false,
      volume: 100,
      color: 'cyan',
      clips: [
        {
          id: 'clip_201',
          fileName: 'sns_promo_reel.mp4',
          startTime: 0,
          duration: 15,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0.2,
          fadeOut: 0.5,
          metadata: {
            format: 'MP4',
            sizeBytes: 14_200_000,
            sourceDuration: 15,
            sampleRate: 48000,
            channels: 2,
            waveformPreview: makeWave(0.8, 24),
          },
        },
      ],
    },
    {
      id: 'trk_202',
      name: 'アップテンポ BGM',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 60,
      color: 'emerald',
      clips: [
        {
          id: 'clip_202',
          fileName: 'pop_beat_15s.mp3',
          startTime: 0,
          duration: 15,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0.5,
          fadeOut: 1.5,
          metadata: {
            format: 'MP3',
            sizeBytes: 360_000,
            sourceDuration: 15,
            sampleRate: 44100,
            channels: 2,
            waveformPreview: makeWave(3.3, 24),
          },
        },
      ],
    },
  ];

  const p3Tracks: Track[] = [
    {
      id: 'trk_301',
      name: 'リードシンセ (MIDI)',
      type: 'midi',
      muted: false,
      solo: false,
      volume: 95,
      color: 'violet',
      clips: [
        {
          id: 'clip_301',
          fileName: 'lead_melody.mid',
          startTime: 4,
          duration: 52,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0,
          fadeOut: 1.0,
          metadata: {
            format: 'MIDI',
            sizeBytes: 18_400,
            sourceDuration: 52,
            waveformPreview: makeWave(5.2, 30),
          },
        },
      ],
    },
    {
      id: 'trk_302',
      name: 'ドラムループ',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 90,
      color: 'rose',
      clips: [
        {
          id: 'clip_302',
          fileName: 'analog_drums_120bpm.wav',
          startTime: 0,
          duration: 60,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0,
          fadeOut: 2.0,
          metadata: {
            format: 'WAV',
            sizeBytes: 10_584_000,
            sourceDuration: 60,
            sampleRate: 48000,
            channels: 2,
            waveformPreview: makeWave(6.4, 32),
          },
        },
      ],
    },
    {
      id: 'trk_303',
      name: 'ベースライン',
      type: 'audio',
      muted: false,
      solo: false,
      volume: 80,
      color: 'cyan',
      clips: [
        {
          id: 'clip_303',
          fileName: 'sub_bass.wav',
          startTime: 8,
          duration: 48,
          trimStart: 0,
          trimEnd: 0,
          volume: 100,
          fadeIn: 0.5,
          fadeOut: 1.5,
          metadata: {
            format: 'WAV',
            sizeBytes: 8_467_200,
            sourceDuration: 48,
            sampleRate: 48000,
            channels: 2,
            waveformPreview: makeWave(1.9, 28),
          },
        },
      ],
    },
  ];

  return [
    {
      id: 'proj_podcast_12',
      title: 'Podcast #12 収録＋BGM',
      updatedAt: new Date(now - 10 * 60 * 1000).toISOString(),
      duration: computeProjectDuration(p1Tracks),
      exportSettings: { format: 'MP3', bitrateKbps: 192, quality: 85, sampleRate: 44100 },
      tracks: p1Tracks,
    },
    {
      id: 'proj_sns_reel',
      title: 'SNS告知リール動画',
      updatedAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      duration: computeProjectDuration(p2Tracks),
      exportSettings: { format: 'MP4', bitrateKbps: 192, quality: 90, sampleRate: 48000 },
      tracks: p2Tracks,
    },
    {
      id: 'proj_demo_mix',
      title: '楽曲デモ ミックス案',
      updatedAt: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
      duration: computeProjectDuration(p3Tracks),
      exportSettings: { format: 'WAV', bitrateKbps: 320, quality: 100, sampleRate: 48000 },
      tracks: p3Tracks,
    },
  ];
}
