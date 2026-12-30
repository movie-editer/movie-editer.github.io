import React, { useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import type { Project } from '../types/studio';
import { formatBytes } from '../utils/format';

interface JsonInspectorModalProps {
  isOpen: boolean;
  project: Project;
  onClose: () => void;
}

export const JsonInspectorModal: React.FC<JsonInspectorModalProps> = ({
  isOpen,
  project,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const jsonString = JSON.stringify(project, null, 2);
  const byteSize = new Blob([jsonString]).size;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonString);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      id="json-inspector-modal"
      className="absolute inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-3"
      onClick={onClose}
    >
      <div
        className="w-full max-h-[82%] bg-[#12121a] border border-violet-500/35 rounded-2xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold text-white flex items-center gap-1.5">
              <span className="font-mono-tabular text-violet-400">{'{ }'}</span>
              Single Source of Truth JSON
            </h3>
            <p className="text-[10px] text-cyan-400 font-mono-tabular mt-0.5">
              {formatBytes(byteSize)} • AIと手動UIが共有（音声本体は含まず）
            </p>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-[10px] text-zinc-200 flex items-center gap-1 cursor-pointer"
            >
              {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'コピー済' : 'コピー'}</span>
            </button>
            <button
              id="btn-close-json"
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center cursor-pointer"
              aria-label="閉じる"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <pre className="flex-1 overflow-auto p-3.5 text-[10px] leading-relaxed font-mono-tabular text-emerald-300/90 bg-[#08080d] select-text">
          {jsonString}
        </pre>
      </div>
    </div>
  );
};
