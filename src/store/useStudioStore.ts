import { useCallback, useEffect, useState } from 'react';
import { computeProjectDuration, createInitialProjects } from '../data/initialProjects';
import { pruneUnusedMediaResources } from '../engine/clientMediaEngine';
import type { Clip, ExportSettings, Project, Track, TrackColorKey } from '../types/studio';

const STORAGE_KEY = 'mpe_ai_studio_projects_v1';
const TRACK_COLORS: TrackColorKey[] = ['violet', 'emerald', 'amber', 'cyan', 'rose'];

function loadProjects(): Project[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Project[];
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return createInitialProjects();
}

export function useStudioStore() {
  const [projects, setProjects] = useState<Project[]>(loadProjects);

  // Sync Single Source of Truth JSON to localStorage & revoke any orphaned ObjectURLs
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
    } catch {
      // Ignore quota errors
    }
    pruneUnusedMediaResources(projects);
  }, [projects]);

  const updateProject = useCallback((projectId: string, updater: (p: Project) => Project) => {
    setProjects((prev) =>
      prev.map((p) => {
        if (p.id !== projectId) return p;
        const next = updater(p);
        return {
          ...next,
          duration: computeProjectDuration(next.tracks),
          updatedAt: new Date().toISOString(),
        };
      })
    );
  }, []);

  const createProject = useCallback((mode: 'empty' | 'sample', customTitle?: string): Project => {
    const id = `proj_${Date.now().toString(36)}`;
    const baseTracks: Track[] =
      mode === 'sample'
        ? JSON.parse(JSON.stringify(createInitialProjects()[0].tracks))
        : [
            {
              id: `trk_${Date.now().toString(36)}_1`,
              name: 'Track 1: メイン音声',
              type: 'audio',
              muted: false,
              solo: false,
              volume: 100,
              color: 'violet',
              clips: [],
            },
            {
              id: `trk_${Date.now().toString(36)}_2`,
              name: 'Track 2: BGM',
              type: 'audio',
              muted: false,
              solo: false,
              volume: 50,
              color: 'emerald',
              clips: [],
            },
          ];

    const newProject: Project = {
      id,
      title: customTitle?.trim() || (mode === 'sample' ? '新規サンプルプロジェクト' : '無題のプロジェクト'),
      updatedAt: new Date().toISOString(),
      duration: computeProjectDuration(baseTracks),
      exportSettings: { format: 'MP3', bitrateKbps: 192, quality: 85, sampleRate: 44100 },
      tracks: baseTracks,
    };

    setProjects((prev) => [newProject, ...prev]);
    return newProject;
  }, []);

  const duplicateProject = useCallback((projectId: string) => {
    setProjects((prev) => {
      const target = prev.find((p) => p.id === projectId);
      if (!target) return prev;
      const copy: Project = {
        ...(JSON.parse(JSON.stringify(target)) as Project),
        id: `proj_${Date.now().toString(36)}`,
        title: `${target.title} (コピー)`,
        updatedAt: new Date().toISOString(),
      };
      return [copy, ...prev];
    });
  }, []);

  const deleteProject = useCallback((projectId: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
  }, []);

  const renameProject = useCallback(
    (projectId: string, title: string) => {
      if (!title.trim()) return;
      updateProject(projectId, (p) => ({ ...p, title: title.trim() }));
    },
    [updateProject]
  );

  const toggleTrackMute = useCallback(
    (projectId: string, trackId: string) => {
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t)),
      }));
    },
    [updateProject]
  );

  const toggleTrackSolo = useCallback(
    (projectId: string, trackId: string) => {
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, solo: !t.solo } : t)),
      }));
    },
    [updateProject]
  );

  const setTrackVolume = useCallback(
    (projectId: string, trackId: string, volume: number) => {
      const v = Math.max(0, Math.min(150, Math.round(volume)));
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.map((t) => (t.id === trackId ? { ...t, volume: v } : t)),
      }));
    },
    [updateProject]
  );

  const addTrackWithClip = useCallback(
    (projectId: string, name: string, type: Track['type'], clip: Clip): { trackId: string; clipId: string } => {
      const trackId = `trk_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000)}`;
      updateProject(projectId, (p) => {
        const color = TRACK_COLORS[p.tracks.length % TRACK_COLORS.length];
        const newTrack: Track = {
          id: trackId,
          name,
          type,
          muted: false,
          solo: false,
          volume: 100,
          color,
          clips: [clip],
        };
        return {
          ...p,
          tracks: [...p.tracks, newTrack],
        };
      });
      return { trackId, clipId: clip.id };
    },
    [updateProject]
  );

  const deleteTrack = useCallback(
    (projectId: string, trackId: string) => {
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.filter((t) => t.id !== trackId),
      }));
    },
    [updateProject]
  );

  const updateClip = useCallback(
    (projectId: string, trackId: string, clipId: string, patch: Partial<Clip>) => {
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.map((t) => {
          if (t.id !== trackId) return t;
          return {
            ...t,
            clips: t.clips.map((c) => {
              if (c.id !== clipId) return c;
              const next = { ...c, ...patch };
              const maxDur = Math.max(0.1, next.duration);
              const clampedFadeOut = Math.max(0, Math.min(next.fadeOut, maxDur));
              const clampedFadeIn = Math.max(0, Math.min(next.fadeIn, maxDur));
              return {
                ...next,
                fadeIn: Number(clampedFadeIn.toFixed(2)),
                fadeOut: Number(clampedFadeOut.toFixed(2)),
              };
            }),
          };
        }),
      }));
    },
    [updateProject]
  );

  const deleteClip = useCallback(
    (projectId: string, trackId: string, clipId: string) => {
      updateProject(projectId, (p) => ({
        ...p,
        tracks: p.tracks.map((t) =>
          t.id === trackId ? { ...t, clips: t.clips.filter((c) => c.id !== clipId) } : t
        ),
      }));
    },
    [updateProject]
  );

  const updateExportSettings = useCallback(
    (projectId: string, patch: Partial<ExportSettings>) => {
      updateProject(projectId, (p) => ({
        ...p,
        exportSettings: { ...p.exportSettings, ...patch },
      }));
    },
    [updateProject]
  );

  const replaceProjectSnapshot = useCallback((nextProject: Project) => {
    setProjects((prev) => prev.map((p) => (p.id === nextProject.id ? nextProject : p)));
  }, []);

  const resetToInitialProjects = useCallback(() => {
    setProjects(createInitialProjects());
  }, []);

  return {
    projects,
    createProject,
    duplicateProject,
    deleteProject,
    renameProject,
    toggleTrackMute,
    toggleTrackSolo,
    setTrackVolume,
    addTrackWithClip,
    deleteTrack,
    updateClip,
    deleteClip,
    updateExportSettings,
    replaceProjectSnapshot,
    resetToInitialProjects,
  };
}
