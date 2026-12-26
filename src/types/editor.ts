export type TrackType = 'video' | 'audio' | 'text';

export interface TimelineTrack {
  id: string;
  type: TrackType;
  name: string;
  muted: boolean;
  volume: number;
}

export interface TimelineClip {
  id: string;
  trackId: string;
  type: TrackType;
  name: string;
  /** Timeline start in seconds (>= 0) */
  startTime: number;
  /** Visible duration in seconds (> 0) */
  duration: number;
  /** Source trim start offset in seconds (>= 0) */
  sourceOffset: number;
  /** Original full source duration in seconds */
  sourceDuration: number;
  /** Visual gradient palette for video/text/audio clip identity */
  palette: [string, string];
  /** Reference ID to a real decoded Web Audio AudioBuffer (for user-imported audio/MP4) */
  assetId?: string;
  /** Precomputed peak waveform samples (20 peaks/sec) for audio clips */
  waveform?: Float32Array;
  /** Detected silence boundary timestamps (seconds relative to source start) */
  silenceBoundaries?: number[];
  /** Overlay subtitle text for text clips */
  textContent?: string;
}

export interface TimelineMarker {
  id: string;
  time: number;
  label: string;
  color: string;
}

export interface ProjectSnapshot {
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers: TimelineMarker[];
}

export interface HistoryState {
  past: ProjectSnapshot[];
  present: ProjectSnapshot;
  future: ProjectSnapshot[];
}

export type SnapKind = 'clip-edge' | 'playhead' | 'marker' | 'silence';

export interface SnapTarget {
  time: number;
  kind: SnapKind;
  label: string;
}

export interface SnapResult {
  snapped: boolean;
  time: number;
  target: SnapTarget | null;
}

export type ToolTabId = 'edit' | 'audio' | 'text' | 'overlay' | 'effects' | 'filters' | 'ratio';
