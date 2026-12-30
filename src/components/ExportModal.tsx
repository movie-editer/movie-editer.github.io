import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Loader2, Play, X, XCircle } from 'lucide-react';
import { runClientEncode, runTrackedDownload } from '../engine/clientMediaEngine';
import type { ExportFormat, ExportSettings, ProgressState, Project } from '../types/studio';
import { estimateExportBytes, formatBytes, formatTimecode } from '../utils/format';

interface ExportModalProps {
  isOpen: boolean;
  project: Project;
  onUpdateSettings: (patch: Partial<ExportSettings>) => void;
  onClose: () => void;
}

const FORMATS: ExportFormat[] = ['MP3', 'WAV', 'MP4', 'MIDI'];
const BITRATES: Array<128 | 192 | 256 | 320> = [128, 192, 256, 320];

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  project,
  onUpdateSettings,
  onClose,
}) => {
  const [encodeProgress, setEncodeProgress] = useState<ProgressState>({
    phase: 'idle',
    percentage: 0,
    statusText: '',
  });
  const [downloadProgress, setDownloadProgress] = useState<ProgressState>({
    phase: 'idle',
    percentage: 0,
    statusText: '',
  });
  const [encodedResult, setEncodedResult] = useState<{
    blob: Blob;
    fileName: string;
    estimatedBytes: number;
  } | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEncodeProgress({ phase: 'idle', percentage: 0, statusText: '' });
      setDownloadProgress({ phase: 'idle', percentage: 0, statusText: '' });
      setEncodedResult(null);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const { exportSettings } = project;
  const estBytes = estimateExportBytes(project.duration || 10, exportSettings);
  const isEncoding = encodeProgress.phase === 'encoding';
  const isDownloading = downloadProgress.phase === 'downloading';
  const isBusy = isEncoding || isDownloading;

  const handleCancelOperation = () => {
    abortRef.current?.abort();
    if (isEncoding) {
      setEncodeProgress({ phase: 'idle', percentage: 0, statusText: '変換を中断しました' });
    }
    if (isDownloading) {
      setDownloadProgress({ phase: 'idle', percentage: 0, statusText: 'ダウンロードを中断しました' });
    }
  };

  const handleRunEncode = async () => {
    setEncodedResult(null);
    setDownloadProgress({ phase: 'idle', percentage: 0, statusText: '' });
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await runClientEncode(project, setEncodeProgress, controller.signal);
      setEncodedResult(result);
    } catch (err) {
      if (controller.signal.aborted) return;
      setEncodeProgress({
        phase: 'error',
        percentage: 0,
        statusText: err instanceof Error ? err.message : 'エンコードに失敗しました',
      });
    }
  };

  const handleStartDownload = async () => {
    if (!encodedResult) return;
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await runTrackedDownload(
        encodedResult.blob,
        encodedResult.fileName,
        encodedResult.estimatedBytes,
        setDownloadProgress,
        controller.signal
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setDownloadProgress({
        phase: 'error',
        percentage: 0,
        statusText: err instanceof Error ? err.message : 'ダウンロードに失敗しました',
      });
    }
  };

  return (
    <div
      id="export-modal"
      className="absolute inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
      onClick={() => !isBusy && onClose()}
    >
      <div
        className="w-full max-h-[90%] bg-[#12121a] border border-white/15 rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/10 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">書き出し（クライアント完結）</h3>
            <p className="text-[10px] text-zinc-400 mt-0.5">
              最終エンコードはこのタイミングで1回だけ実行されます
            </p>
          </div>
          <button
            id="btn-close-export"
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="w-9 h-9 rounded-xl text-zinc-400 hover:text-white disabled:opacity-30 flex items-center justify-center cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Format Selection */}
          <div>
            <span className="block text-[11px] font-medium text-zinc-400 mb-1.5">出力フォーマット</span>
            <div className="grid grid-cols-4 gap-2">
              {FORMATS.map((fmt) => {
                const active = exportSettings.format === fmt;
                return (
                  <button
                    key={fmt}
                    id={`export-fmt-${fmt}`}
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateSettings({ format: fmt })}
                    className={`min-h-[42px] rounded-xl text-xs font-mono-tabular font-bold border transition cursor-pointer disabled:opacity-40 ${
                      active
                        ? 'bg-violet-600/25 border-violet-400 text-white shadow shadow-violet-500/20'
                        : 'bg-[#1b1b26] border-white/10 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {fmt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bitrate & Sample Rate */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="block text-[11px] font-medium text-zinc-400 mb-1.5">ビットレート</span>
              <div className="grid grid-cols-2 gap-1.5">
                {BITRATES.map((br) => (
                  <button
                    key={br}
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateSettings({ bitrateKbps: br })}
                    className={`min-h-[36px] rounded-lg text-[11px] font-mono-tabular border transition cursor-pointer ${
                      exportSettings.bitrateKbps === br
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                        : 'bg-[#1b1b26] border-white/10 text-zinc-400'
                    }`}
                  >
                    {br}k
                  </button>
                ))}
              </div>
            </div>

            <div>
              <span className="block text-[11px] font-medium text-zinc-400 mb-1.5">サンプルレート</span>
              <div className="space-y-1.5">
                {([44100, 48000] as const).map((sr) => (
                  <button
                    key={sr}
                    type="button"
                    disabled={isBusy}
                    onClick={() => onUpdateSettings({ sampleRate: sr })}
                    className={`w-full min-h-[36px] rounded-lg text-[11px] font-mono-tabular border transition cursor-pointer ${
                      exportSettings.sampleRate === sr
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200 font-semibold'
                        : 'bg-[#1b1b26] border-white/10 text-zinc-400'
                    }`}
                  >
                    {(sr / 1000).toFixed(1)} kHz
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quality & Estimate */}
          <div className="bg-[#0b0b12] border border-white/10 rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400">品質</span>
              <span className="font-mono-tabular font-bold text-violet-300">
                {exportSettings.quality}%
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={100}
              step={5}
              disabled={isBusy}
              value={exportSettings.quality}
              onChange={(e) => onUpdateSettings({ quality: Number(e.target.value) })}
              className="studio-slider w-full"
            />
            <div className="flex items-center justify-between text-[11px] pt-1 border-t border-white/5 text-zinc-400">
              <span>長さ: {formatTimecode(project.duration, false)}</span>
              <span className="font-mono-tabular text-cyan-300">
                推定サイズ: {formatBytes(estBytes)}
              </span>
            </div>
          </div>

          {/* Encode Progress UI */}
          {encodeProgress.phase !== 'idle' && (
            <div
              id="encode-progress-box"
              className="bg-[#181826] border border-violet-500/35 rounded-xl p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-zinc-100 flex items-center gap-1.5">
                  {encodeProgress.phase === 'encoding' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-violet-400 shrink-0" />
                  ) : encodeProgress.phase === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span id="encode-status-text">{encodeProgress.statusText}</span>
                </span>
                <span
                  id="encode-percentage-value"
                  className="font-mono-tabular text-lg font-bold text-white"
                >
                  {encodeProgress.percentage}%
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-black/60 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-100"
                  style={{ width: `${encodeProgress.percentage}%` }}
                />
              </div>
            </div>
          )}

          {/* Download Progress UI */}
          {downloadProgress.phase !== 'idle' && (
            <div
              id="download-progress-box"
              className="bg-[#111e24] border border-cyan-500/35 rounded-xl p-3.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-cyan-100 flex items-center gap-1.5 min-w-0">
                  {downloadProgress.phase === 'downloading' ? (
                    <Loader2 className="w-4 h-4 animate-spin text-cyan-400 shrink-0" />
                  ) : downloadProgress.phase === 'completed' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  )}
                  <span id="download-status-text" className="truncate">
                    {downloadProgress.statusText}
                  </span>
                </span>
                <span
                  id="download-percentage-value"
                  className="font-mono-tabular text-lg font-bold text-cyan-300 shrink-0"
                >
                  {downloadProgress.percentage}%
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-black/60 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 transition-all duration-100"
                  style={{ width: `${downloadProgress.percentage}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer Buttons */}
        <div className="px-4 py-3 border-t border-white/10 bg-[#0d0d14] flex items-center gap-2">
          {isBusy ? (
            <button
              id="btn-cancel-export-op"
              type="button"
              onClick={handleCancelOperation}
              className="w-full min-h-[44px] rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold transition cursor-pointer"
            >
              処理を中断（キャンセル）
            </button>
          ) : encodedResult ? (
            <>
              <button
                type="button"
                onClick={() => void handleRunEncode()}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#1b1b26] hover:bg-[#262636] text-zinc-200 text-xs font-semibold transition cursor-pointer"
              >
                再変換
              </button>
              <button
                id="btn-download-exported"
                type="button"
                onClick={() => void handleStartDownload()}
                className="flex-1 min-h-[44px] rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 hover:brightness-110 text-slate-950 text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/25 transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>ダウンロード ({encodedResult.fileName})</span>
              </button>
            </>
          ) : (
            <button
              id="btn-run-encode"
              type="button"
              onClick={() => void handleRunEncode()}
              className="w-full min-h-[44px] rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:brightness-110 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg shadow-violet-600/30 transition cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>変換を実行 ({exportSettings.format})</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
