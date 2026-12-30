import { useState } from 'react';
import { EditorScreen } from './components/EditorScreen';
import { ProjectListScreen } from './components/ProjectListScreen';
import { useStudioStore } from './store/useStudioStore';

export default function App() {
  const {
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
  } = useStudioStore();

  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [screen, setScreen] = useState<'projects' | 'editor'>('projects');

  const activeProject =
    projects.find((p) => p.id === activeProjectId) ?? projects[0] ?? null;

  const handleOpenProject = (projectId: string) => {
    setActiveProjectId(projectId);
    setScreen('editor');
  };

  const handleCreateProject = (mode: 'empty' | 'sample', title?: string) => {
    const created = createProject(mode, title);
    setActiveProjectId(created.id);
    setScreen('editor');
  };

  const handleDeleteProject = (projectId: string) => {
    deleteProject(projectId);
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      setScreen('projects');
    }
  };

  return (
    <div className="min-h-screen w-screen bg-black text-zinc-100 flex items-center justify-center sm:p-4 relative overflow-hidden">
      {/* Desktop Ambient Studio Glow */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden hidden sm:block">
        <div className="absolute top-[-10%] left-[20%] w-96 h-96 bg-violet-600/20 rounded-full blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[20%] w-96 h-96 bg-cyan-500/15 rounded-full blur-[120px]" />
      </div>

      {/* Mobile Mockup Frame (9:16) on Desktop / Full-Bleed on Mobile */}
      <div
        id="app-shell"
        className="relative w-full sm:max-w-[430px] h-[100dvh] sm:h-[860px] sm:max-h-[94vh] bg-[#0a0a0f] sm:rounded-[38px] sm:border-[6px] sm:border-zinc-800 sm:shadow-[0_25px_70px_-15px_rgba(0,0,0,0.95)] overflow-hidden"
      >
        {/* Smooth 2-Screen Horizontal Slider */}
        <div
          id="screens-track"
          className={`screen-container flex w-[200%] h-full ${
            screen === 'editor' ? '-translate-x-1/2' : 'translate-x-0'
          }`}
        >
          {/* Screen 1: Project Management */}
          <ProjectListScreen
            projects={projects}
            onOpenProject={handleOpenProject}
            onCreateProject={handleCreateProject}
            onDuplicateProject={duplicateProject}
            onDeleteProject={handleDeleteProject}
          />

          {/* Screen 2: Multi-Track AI Editor */}
          {activeProject ? (
            <EditorScreen
              project={activeProject}
              isActive={screen === 'editor'}
              onBack={() => setScreen('projects')}
              onRenameProject={(title) => renameProject(activeProject.id, title)}
              onToggleMute={(trackId) => toggleTrackMute(activeProject.id, trackId)}
              onToggleSolo={(trackId) => toggleTrackSolo(activeProject.id, trackId)}
              onSetTrackVolume={(trackId, vol) => setTrackVolume(activeProject.id, trackId, vol)}
              onAddTrackWithClip={(name, type, clip) =>
                addTrackWithClip(activeProject.id, name, type, clip)
              }
              onDeleteTrack={(trackId) => deleteTrack(activeProject.id, trackId)}
              onUpdateClip={(trackId, clipId, patch) =>
                updateClip(activeProject.id, trackId, clipId, patch)
              }
              onDeleteClip={(trackId, clipId) => deleteClip(activeProject.id, trackId, clipId)}
              onUpdateExportSettings={(patch) => updateExportSettings(activeProject.id, patch)}
              onReplaceProject={replaceProjectSnapshot}
            />
          ) : (
            <div className="w-1/2 h-full bg-[#0a0a0f]" />
          )}
        </div>
      </div>
    </div>
  );
}
