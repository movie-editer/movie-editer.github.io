import { useCallback, useReducer } from 'react';
import { createSampleProject } from '../data/sampleProject';
import type { HistoryState, ProjectSnapshot, TimelineClip, TrackType } from '../types/editor';

const MAX_HISTORY = 40;
let idCounter = 100;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}_${idCounter}`;
}

const initialState: HistoryState = {
  past: [],
  present: createSampleProject(),
  future: [],
};

function pushHistory(state: HistoryState, nextPresent: ProjectSnapshot): HistoryState {
  const nextPast = [...state.past, state.present];
  if (nextPast.length > MAX_HISTORY) nextPast.shift();
  return {
    past: nextPast,
    present: nextPresent,
    future: [],
  };
}

type Action =
  | { type: 'TOGGLE_MUTE'; trackId: string }
  | { type: 'MOVE_CLIP'; clipId: string; startTime: number }
  | { type: 'TRIM_CLIP'; clipId: string; startTime: number; sourceOffset: number; duration: number }
  | { type: 'SPLIT_AT_TIME'; time: number; selectedClipId: string | null }
  | { type: 'DELETE_CLIP'; clipId: string }
  | { type: 'ADD_CLIP_AT_END'; trackType: TrackType }
  | { type: 'ADD_IMPORTED_AUDIO_CLIPS'; clips: TimelineClip[]; replaceSamples?: boolean }
  | { type: 'ADD_MARKER'; time: number }
  | { type: 'UNDO' }
  | { type: 'REDO' };

function editorReducer(state: HistoryState, action: Action): HistoryState {
  const { present } = state;

  switch (action.type) {
    case 'TOGGLE_MUTE': {
      return pushHistory(state, {
        ...present,
        tracks: present.tracks.map((t) =>
          t.id === action.trackId ? { ...t, muted: !t.muted } : t
        ),
      });
    }

    case 'MOVE_CLIP': {
      const target = present.clips.find((c) => c.id === action.clipId);
      if (!target) return state;
      const safeStart = Math.max(0, Number(action.startTime.toFixed(4)));
      if (Math.abs(target.startTime - safeStart) < 0.0005) return state;
      return pushHistory(state, {
        ...present,
        clips: present.clips.map((c) =>
          c.id === action.clipId ? { ...c, startTime: safeStart } : c
        ),
      });
    }

    case 'TRIM_CLIP': {
      const target = present.clips.find((c) => c.id === action.clipId);
      if (!target) return state;
      const safeStart = Math.max(0, Number(action.startTime.toFixed(4)));
      const safeOffset = Math.max(0, Number(action.sourceOffset.toFixed(4)));
      const safeDur = Math.max(0.1, Number(action.duration.toFixed(4)));
      return pushHistory(state, {
        ...present,
        clips: present.clips.map((c) =>
          c.id === action.clipId
            ? { ...c, startTime: safeStart, sourceOffset: safeOffset, duration: safeDur }
            : c
        ),
      });
    }

    case 'SPLIT_AT_TIME': {
      const { time, selectedClipId } = action;
      const MIN_PART = 0.1;
      let didSplit = false;
      const nextClips: TimelineClip[] = [];

      for (const clip of present.clips) {
        const shouldSplit = selectedClipId ? clip.id === selectedClipId : clip.type === 'video';
        const rel = time - clip.startTime;
        if (shouldSplit && rel > MIN_PART && rel < clip.duration - MIN_PART) {
          didSplit = true;
          const leftDur = Number(rel.toFixed(4));
          const rightDur = Number((clip.duration - leftDur).toFixed(4));
          nextClips.push(
            {
              ...clip,
              duration: leftDur,
            },
            {
              ...clip,
              id: nextId('clip'),
              name: `${clip.name} (2)`,
              startTime: Number((clip.startTime + leftDur).toFixed(4)),
              sourceOffset: Number((clip.sourceOffset + leftDur).toFixed(4)),
              duration: rightDur,
            }
          );
        } else {
          nextClips.push(clip);
        }
      }

      if (!didSplit) return state;
      return pushHistory(state, { ...present, clips: nextClips });
    }

    case 'DELETE_CLIP': {
      return pushHistory(state, {
        ...present,
        clips: present.clips.filter((c) => c.id !== action.clipId),
      });
    }

    case 'ADD_CLIP_AT_END': {
      const track = present.tracks.find((t) => t.type === action.trackType) ?? present.tracks[0];
      if (!track) return state;
      const trackClips = present.clips.filter((c) => c.trackId === track.id);
      const endTime = trackClips.reduce((m, c) => Math.max(m, c.startTime + c.duration), 0);

      const newClip: TimelineClip =
        track.type === 'video'
          ? {
              id: nextId('clip'),
              trackId: track.id,
              type: 'video',
              name: `新規クリップ ${trackClips.length + 1}`,
              startTime: Number(endTime.toFixed(3)),
              duration: 12,
              sourceOffset: 0,
              sourceDuration: 20,
              palette: ['#2563eb', '#06b6d4'],
            }
          : track.type === 'audio'
            ? {
                id: nextId('clip'),
                trackId: track.id,
                type: 'audio',
                name: `追加BGM_${trackClips.length + 1}.mp3`,
                startTime: Number(endTime.toFixed(3)),
                duration: 15,
                sourceOffset: 0,
                sourceDuration: 20,
                palette: ['#0284c7', '#38bdf8'],
                waveform: Float32Array.from({ length: 400 }, (_, i) =>
                  0.3 + 0.55 * Math.abs(Math.sin(i * 0.35))
                ),
              }
            : {
                id: nextId('clip'),
                trackId: track.id,
                type: 'text',
                name: `テロップ ${trackClips.length + 1}`,
                startTime: Number(endTime.toFixed(3)),
                duration: 8,
                sourceOffset: 0,
                sourceDuration: 20,
                palette: ['#d97706', '#f59e0b'],
                textContent: `追加テロップ ${trackClips.length + 1}`,
              };

      return pushHistory(state, {
        ...present,
        clips: [...present.clips, newClip],
      });
    }

    case 'ADD_IMPORTED_AUDIO_CLIPS': {
      if (action.clips.length === 0) return state;

      const AUDIO_PALETTES: Array<[string, string]> = [
        ['#0284c7', '#38bdf8'], // sky
        ['#0d9488', '#2dd4bf'], // teal
        ['#059669', '#34d399'], // emerald
        ['#d97706', '#fbbf24'], // amber
        ['#e11d48', '#fb7185'], // rose
      ];

      const nextTracks = [...present.tracks];
      const nextClips = [...present.clips];
      let audioTrackCount = nextTracks.filter((t) => t.type === 'audio').length;

      for (const incoming of action.clips) {
        // Reuse an empty audio track first; otherwise stack a new audio track ABOVE existing ones
        const emptyAudioTrack = nextTracks.find(
          (t) => t.type === 'audio' && !nextClips.some((c) => c.trackId === t.id)
        );

        let targetTrackId: string;
        let paletteIdx: number;

        if (emptyAudioTrack) {
          targetTrackId = emptyAudioTrack.id;
          paletteIdx = Math.max(
            0,
            nextTracks.filter((t) => t.type === 'audio').findIndex((t) => t.id === emptyAudioTrack.id)
          );
        } else {
          audioTrackCount += 1;
          targetTrackId = nextId('trk_audio');
          paletteIdx = audioTrackCount - 1;
          nextTracks.unshift({
            id: targetTrackId,
            type: 'audio',
            name: `音声 ${audioTrackCount}`,
            muted: false,
            volume: 1.0,
          });
        }

        nextClips.push({
          ...incoming,
          trackId: targetTrackId,
          palette: AUDIO_PALETTES[paletteIdx % AUDIO_PALETTES.length],
        });
      }

      return pushHistory(state, {
        ...present,
        tracks: nextTracks,
        clips: nextClips,
      });
    }

    case 'ADD_MARKER': {
      const t = Math.max(0, Number(action.time.toFixed(3)));
      return pushHistory(state, {
        ...present,
        markers: [
          ...present.markers,
          {
            id: nextId('mk'),
            time: t,
            label: `M${present.markers.length + 1}`,
            color: '#60a5fa',
          },
        ],
      });
    }

    case 'UNDO': {
      if (state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
      };
    }

    case 'REDO': {
      if (state.future.length === 0) return state;
      const next = state.future[0];
      return {
        past: [...state.past, state.present],
        present: next,
        future: state.future.slice(1),
      };
    }

    default:
      return state;
  }
}

export function useEditorStore() {
  const [history, dispatch] = useReducer(editorReducer, initialState);

  const toggleMute = useCallback((trackId: string) => dispatch({ type: 'TOGGLE_MUTE', trackId }), []);
  const moveClip = useCallback(
    (clipId: string, startTime: number) => dispatch({ type: 'MOVE_CLIP', clipId, startTime }),
    []
  );
  const trimClip = useCallback(
    (clipId: string, startTime: number, sourceOffset: number, duration: number) =>
      dispatch({ type: 'TRIM_CLIP', clipId, startTime, sourceOffset, duration }),
    []
  );
  const splitAtTime = useCallback(
    (time: number, selectedClipId: string | null) =>
      dispatch({ type: 'SPLIT_AT_TIME', time, selectedClipId }),
    []
  );
  const deleteClip = useCallback((clipId: string) => dispatch({ type: 'DELETE_CLIP', clipId }), []);
  const addClipAtEnd = useCallback(
    (trackType: TrackType) => dispatch({ type: 'ADD_CLIP_AT_END', trackType }),
    []
  );
  const addImportedAudioClips = useCallback(
    (clips: TimelineClip[], replaceSamples = false) =>
      dispatch({ type: 'ADD_IMPORTED_AUDIO_CLIPS', clips, replaceSamples }),
    []
  );
  const addMarker = useCallback((time: number) => dispatch({ type: 'ADD_MARKER', time }), []);
  const undo = useCallback(() => dispatch({ type: 'UNDO' }), []);
  const redo = useCallback(() => dispatch({ type: 'REDO' }), []);

  return {
    tracks: history.present.tracks,
    clips: history.present.clips,
    markers: history.present.markers,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    toggleMute,
    moveClip,
    trimClip,
    splitAtTime,
    deleteClip,
    addClipAtEnd,
    addImportedAudioClips,
    addMarker,
    undo,
    redo,
  };
}
