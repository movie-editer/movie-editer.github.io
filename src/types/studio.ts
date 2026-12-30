export type TrackType = 'audio' | 'video' | 'midi';
export type ExportFormat = 'MP3' | 'WAV' | 'MP4' | 'MIDI';
export type TrackColorKey = 'violet' | 'emerald' | 'amber' | 'cyan' | 'rose';

export interface ClipMetadata {
  format: string;
  sizeBytes: number;
  sourceDuration: number;
  sampleRate?: number;
  channels?: number;
  /** Lightweight normalized peaks (24..48 bars) kept inside JSON for instant preview */
  waveformPreview: number[];
  /** Optional local client-side AudioBuffer cache key (never uploaded to server/LLM) */
  localBufferId?: string;
}

export interface Clip {
  id: string;
  fileName: string;
  /** Start position on timeline in seconds (>= 0) */
  startTime: number;
  /** Effective audible duration in seconds (> 0) */
  duration: number;
  /** Trim start offset inside source media in seconds (>= 0) */
  trimStart: number;
  /** Trim end offset from source end in seconds (>= 0) */
  trimEnd: number;
  /** Clip volume in percentage (0..150) */
  volume: number;
  /** Fade-in duration in seconds */
  fadeIn: number;
  /** Fade-out duration in seconds */
  fadeOut: number;
  metadata: ClipMetadata;
}

export interface Track {
  id: string;
  name: string;
  type: TrackType;
  muted: boolean;
  solo: boolean;
  /** Track fader volume in percentage (0..150) */
  volume: number;
  color: TrackColorKey;
  clips: Clip[];
}

export interface ExportSettings {
  format: ExportFormat;
  bitrateKbps: 128 | 192 | 256 | 320;
  quality: number; // 50..100
  sampleRate: 44100 | 48000;
}

export interface Project {
  id: string;
  title: string;
  updatedAt: string; // ISO string
  duration: number;
  exportSettings: ExportSettings;
  tracks: Track[];
}

export type ProgressPhase =
  | 'idle'
  | 'importing'
  | 'encoding'
  | 'downloading'
  | 'completed'
  | 'error';

export interface ProgressState {
  phase: ProgressPhase;
  percentage: number; // 0..100
  statusText: string;
  transferredSize?: number; // bytes
  totalSize?: number; // bytes
}

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  toolCall?: string;
  timestamp: string;
}
