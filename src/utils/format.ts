import type { ExportSettings } from '../types/studio';

export function formatTimecode(sec: number, showTenths = true): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const base =
    hours > 0
      ? `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
      : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!showTenths) return base;
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${base}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.floor(diffMs / 60000));
  if (mins < 1) return 'たった今';
  if (mins < 60) return `${mins}分前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}時間前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '昨日';
  return `${days}日前`;
}

export function estimateExportBytes(durationSec: number, settings: ExportSettings): number {
  const safeDur = Math.max(1, durationSec);
  switch (settings.format) {
    case 'MP3':
      return Math.round((settings.bitrateKbps * 1000 * safeDur) / 8);
    case 'WAV':
      return Math.round(settings.sampleRate * 2 * 2 * safeDur);
    case 'MP4':
      return Math.round(((1800 + settings.bitrateKbps) * 1000 * safeDur) / 8 * (settings.quality / 85));
    case 'MIDI':
      return Math.round(4096 + safeDur * 320);
  }
}
