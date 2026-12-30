import { computeProjectDuration } from '../data/initialProjects';
import type { ExportFormat, Project } from '../types/studio';

export interface AiCommandResult {
  project: Project;
  affectedTrackIds: string[];
  affectedClipIds: string[];
  summary: string;
  toolCall: string;
}

function findTargetTrackIndex(project: Project, text: string, selectedTrackId: string | null): number {
  const numMatch = text.match(/(?:track|トラック|t)\s*([1-9])/i);
  if (numMatch) {
    const idx = Number(numMatch[1]) - 1;
    if (idx >= 0 && idx < project.tracks.length) return idx;
  }
  if (/bgm|音楽|ミュージック/i.test(text)) {
    const idx = project.tracks.findIndex((t) => /bgm|音楽|lo-fi|beat/i.test(t.name));
    if (idx !== -1) return idx;
    if (project.tracks.length > 1) return 1;
  }
  if (/メイン|声|トーク|ボーカル|voice/i.test(text)) {
    const idx = project.tracks.findIndex((t) => /メイン|声|トーク|voice/i.test(t.name));
    if (idx !== -1) return idx;
    return 0;
  }
  if (/se|効果音|ジングル/i.test(text)) {
    const idx = project.tracks.findIndex((t) => /se|効果音|ジングル/i.test(t.name));
    if (idx !== -1) return idx;
  }
  if (selectedTrackId) {
    const idx = project.tracks.findIndex((t) => t.id === selectedTrackId);
    if (idx !== -1) return idx;
  }
  return 0;
}

/**
 * Simulates an AI agent operating strictly via Structured Outputs / Function Calling
 * on the lightweight Project JSON (never sending or touching binary audio/video files).
 */
export function executeAiJsonCommand(
  project: Project,
  rawPrompt: string,
  selectedTrackId: string | null
): AiCommandResult {
  const text = rawPrompt.trim();
  const cloned: Project = JSON.parse(JSON.stringify(project)) as Project;
  const affectedTrackIds: string[] = [];
  const affectedClipIds: string[] = [];

  // 1. SNS optimization preset
  if (/sns|ショート|リール|最適化/i.test(text)) {
    cloned.exportSettings = {
      ...cloned.exportSettings,
      format: 'MP4',
      bitrateKbps: 192,
      quality: 90,
      sampleRate: 48000,
    };
    cloned.tracks.forEach((tr) => {
      affectedTrackIds.push(tr.id);
      if (/bgm|音楽|lo-fi/i.test(tr.name)) {
        tr.volume = 30;
      }
      tr.clips.forEach((c) => {
        if (c.startTime + c.duration > 30) {
          c.duration = Math.max(2, Number((30 - c.startTime).toFixed(1)));
          c.trimEnd = Math.max(0, Number((c.metadata.sourceDuration - c.trimStart - c.duration).toFixed(1)));
        }
        c.fadeOut = Math.max(c.fadeOut, 1.5);
        affectedClipIds.push(c.id);
      });
    });
    cloned.duration = computeProjectDuration(cloned.tracks);
    cloned.updatedAt = new Date().toISOString();
    return {
      project: cloned,
      affectedTrackIds,
      affectedClipIds,
      toolCall: 'optimize_project_for_sns({ maxDuration: 30, format: "MP4", bgmVolume: 30, fadeOut: 1.5 })',
      summary: 'SNS向けに最適化しました（出力: MP4 / 48kHz、BGM音量30%、30秒以内・フェードアウト1.5秒適用）。',
    };
  }

  // 2. Output format change (MP3 / WAV / MP4 / MIDI)
  const fmtMatch = text.match(/\b(mp3|wav|mp4|midi)\b/i);
  if (fmtMatch && /変換|形式|書き出し|にして|出力|フォーマット/i.test(text)) {
    const fmt = fmtMatch[1].toUpperCase() as ExportFormat;
    cloned.exportSettings.format = fmt;
    cloned.updatedAt = new Date().toISOString();
    return {
      project: cloned,
      affectedTrackIds: cloned.tracks.map((t) => t.id),
      affectedClipIds: [],
      toolCall: `update_export_settings({ format: "${fmt}" })`,
      summary: `出力フォーマットを ${fmt} に変更しました（書き出し時に一括変換されます）。`,
    };
  }

  // 3. Cut first N seconds ("最初5秒をカット")
  const cutMatch = text.match(/(?:最初|先頭|冒頭)\s*([0-9]+(?:\.[0-9]+)?)\s*(?:秒|s).*?(?:カット|削除|トリム)/i);
  if (cutMatch) {
    const cutSec = Math.max(0.5, Number(cutMatch[1]));
    const idx = findTargetTrackIndex(cloned, text, selectedTrackId);
    const track = cloned.tracks[idx];
    if (track && track.clips.length > 0) {
      const clip = track.clips[0];
      const actualCut = Math.min(cutSec, Math.max(0, clip.duration - 1));
      clip.trimStart = Number((clip.trimStart + actualCut).toFixed(1));
      clip.duration = Number(Math.max(1, clip.duration - actualCut).toFixed(1));
      affectedTrackIds.push(track.id);
      affectedClipIds.push(clip.id);
      cloned.duration = computeProjectDuration(cloned.tracks);
      cloned.updatedAt = new Date().toISOString();
      return {
        project: cloned,
        affectedTrackIds,
        affectedClipIds,
        toolCall: `trim_clip({ trackId: "${track.id}", clipId: "${clip.id}", trimStart: ${clip.trimStart}, duration: ${clip.duration} })`,
        summary: `「${track.name}」の先頭 ${actualCut} 秒をトリムカットしました（非破壊JSON更新）。`,
      };
    }
  }

  // 4. Mute / Unmute ("Track 2をミュート" / "ミュート解除")
  if (/ミュート|mute/i.test(text)) {
    const idx = findTargetTrackIndex(cloned, text, selectedTrackId);
    const track = cloned.tracks[idx];
    if (track) {
      const shouldMute = !/解除|オフ|off|戻/i.test(text);
      track.muted = shouldMute;
      affectedTrackIds.push(track.id);
      cloned.updatedAt = new Date().toISOString();
      return {
        project: cloned,
        affectedTrackIds,
        affectedClipIds: track.clips.map((c) => c.id),
        toolCall: `set_track_mute({ trackId: "${track.id}", muted: ${shouldMute} })`,
        summary: `「${track.name}」を${shouldMute ? 'ミュートに' : 'ミュート解除'}しました。`,
      };
    }
  }

  // 5. Volume adjustment ("BGMを25%に下げる", "音量を80%に")
  const volMatch = text.match(/([0-9]{1,3})\s*%/);
  if (volMatch || /音量|ボリューム|下げ|上げ/i.test(text)) {
    const idx = findTargetTrackIndex(cloned, text, selectedTrackId);
    const track = cloned.tracks[idx];
    if (track) {
      const nextVol = volMatch
        ? Math.max(0, Math.min(150, Number(volMatch[1])))
        : /下げ/i.test(text)
          ? Math.max(10, track.volume - 25)
          : Math.min(150, track.volume + 20);
      track.volume = nextVol;
      affectedTrackIds.push(track.id);
      affectedClipIds.push(...track.clips.map((c) => c.id));
      cloned.updatedAt = new Date().toISOString();
      return {
        project: cloned,
        affectedTrackIds,
        affectedClipIds,
        toolCall: `set_track_volume({ trackId: "${track.id}", volume: ${nextVol} })`,
        summary: `「${track.name}」の音量を ${nextVol}% に変更しました。`,
      };
    }
  }

  // 6. Start time shift ("Track 2を3秒後から開始", "5秒ずらして")
  const timeMatch = text.match(/([0-9]+(?:\.[0-9]+)?)\s*(?:秒|s)/i);
  if (timeMatch && /開始|から|ずら|移動|遅ら/i.test(text)) {
    const sec = Math.max(0, Number(timeMatch[1]));
    const idx = findTargetTrackIndex(cloned, text, selectedTrackId);
    const track = cloned.tracks[idx];
    if (track && track.clips.length > 0) {
      const clip = track.clips[0];
      const isRelative = /ずら|遅ら/i.test(text) && !/後から|秒から/i.test(text);
      clip.startTime = Number((isRelative ? clip.startTime + sec : sec).toFixed(1));
      affectedTrackIds.push(track.id);
      affectedClipIds.push(clip.id);
      cloned.duration = computeProjectDuration(cloned.tracks);
      cloned.updatedAt = new Date().toISOString();
      return {
        project: cloned,
        affectedTrackIds,
        affectedClipIds,
        toolCall: `move_clip({ trackId: "${track.id}", clipId: "${clip.id}", startTime: ${clip.startTime} })`,
        summary: `「${track.name}」の開始位置を ${clip.startTime}s に変更しました。`,
      };
    }
  }

  // 7. Fade In / Fade Out
  if (/フェード|fade/i.test(text)) {
    const sec = timeMatch ? Math.max(0, Number(timeMatch[1])) : 2.5;
    const idx = findTargetTrackIndex(cloned, text, selectedTrackId);
    const track = cloned.tracks[idx];
    if (track && track.clips.length > 0) {
      const clip = track.clips[0];
      if (/イン|in/i.test(text) && !/アウト|out/i.test(text)) {
        clip.fadeIn = Math.min(clip.duration / 2, sec);
      } else if (/アウト|out/i.test(text) && !/イン|in/i.test(text)) {
        clip.fadeOut = Math.min(clip.duration / 2, sec);
      } else {
        clip.fadeIn = Math.min(clip.duration / 3, sec);
        clip.fadeOut = Math.min(clip.duration / 3, sec);
      }
      affectedTrackIds.push(track.id);
      affectedClipIds.push(clip.id);
      cloned.updatedAt = new Date().toISOString();
      return {
        project: cloned,
        affectedTrackIds,
        affectedClipIds,
        toolCall: `set_clip_fade({ clipId: "${clip.id}", fadeIn: ${clip.fadeIn}, fadeOut: ${clip.fadeOut} })`,
        summary: `「${track.name}」にフェード（In ${clip.fadeIn}s / Out ${clip.fadeOut}s）を適用しました。`,
      };
    }
  }

  // Default helpful response when prompt is free-form
  return {
    project: cloned,
    affectedTrackIds: [],
    affectedClipIds: [],
    toolCall: 'noop({ reason: "clarification_needed" })',
    summary:
      '指示を解釈しました。例：「BGMを25%に下げる」「Track 2を3秒後から開始」「最初5秒をカット」「MP3に変換」「SNS用に最適化」のように指定すると設定JSONを即時更新します。',
  };
}
