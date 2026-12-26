import type { ProjectSnapshot, TimelineTrack } from '../types/editor';

export const WAVEFORM_SAMPLES_PER_SEC = 20;

/**
 * Starts with a completely clean, empty audio-only workspace (no dummy clips or video/text placeholders).
 */
export function createSampleProject(): ProjectSnapshot {
  const tracks: TimelineTrack[] = [
    { id: 'trk_audio_1', type: 'audio', name: '音声 1', muted: false, volume: 1.0 },
    { id: 'trk_audio_2', type: 'audio', name: '音声 2', muted: false, volume: 1.0 },
  ];

  return {
    tracks,
    clips: [],
    markers: [],
  };
}
