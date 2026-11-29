"use client";

import { useRef, useEffect, useState } from "react";
import { ArrowUp, Square, X, FileText, Image as ImageIcon, File } from "lucide-react";
import { parseFile, ParsedFile } from "@/lib/engine/file-parser";
import { SearchControls } from "./search-controls";
import { cn } from "@/lib/utils";
import type { WorkflowMode } from "@/lib/engine/types";

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (files: ParsedFile[]) => void;
  onStop?: () => void;
  isLoading: boolean;
  workflowMode: WorkflowMode;
  onWorkflowModeChange: (mode: WorkflowMode) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
}

export function SearchInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isLoading,
  workflowMode,
  onWorkflowModeChange,
  webSearchEnabled,
  onToggleWebSearch,
}: SearchInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [attachedFiles, setAttachedFiles] = useState<ParsedFile[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = "auto";
      el.style.height = Math.min(el.scrollHeight, 180) + "px";
    }
  }, [value]);

  const handleSubmit = () => {
    if (!value.trim() || isLoading || isParsing) return;
    onSubmit(attachedFiles);
    setAttachedFiles([]);
    setFileError(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const processFiles = async (fileList: FileList) => {
    setIsParsing(true);
    setFileError(null);
    const newFiles: ParsedFile[] = [];

    for (let i = 0; i < fileList.length; i++) {
      const file = fileList[i];
      try {
        const parsed = await parseFile(file);
        newFiles.push(parsed);
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Failed to read ${file.name}`;
        setFileError(msg);
      }
    }

    if (newFiles.length > 0) {
      setAttachedFiles((prev) => [...prev, ...newFiles]);
    }
    setIsParsing(false);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return;
    await processFiles(e.target.files);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files?.length) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const getFileIcon = (fileType: string) => {
    if (fileType.includes("image")) return <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />;
    if (fileType.includes("pdf") || fileType.includes("text")) {
      return <FileText className="h-3.5 w-3.5 text-muted-foreground" />;
    }
    return <File className="h-3.5 w-3.5 text-muted-foreground" />;
  };

  const canSubmit = Boolean(value.trim()) && !isLoading && !isParsing;

  const placeholder = dragActive
    ? "Drop files here..."
    : workflowMode === "planning"
      ? "Describe your research topic and goals..."
      : workflowMode === "research"
        ? "Ask anything to research step by step..."
        : "Message ResAgent";

  return (
    <div
      className={cn(
        "w-full rounded-[26px] border bg-[#2f2f2f] px-3.5 pt-2.5 pb-2.5 transition-colors",
        dragActive
          ? "border-white/40 bg-[#363636]"
          : "border-white/[0.08] focus-within:border-white/20"
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      {/* Attached Files */}
      {attachedFiles.length > 0 && (
        <div className="mb-2 space-y-1.5 px-1">
          <div className="flex flex-wrap gap-1.5">
            {attachedFiles.map((file, i) => (
              <div
                key={`${file.fileName}-${i}`}
                title={file.truncationReason || file.fileName}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-[#212121] px-2.5 py-1 text-xs text-foreground"
              >
                {getFileIcon(file.fileType)}
                <span className="max-w-[140px] truncate">{file.fileName}</span>
                {file.truncated && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                    Partial{file.processedPages && file.pageCount ? ` (${file.processedPages}/${file.pageCount}p)` : ""}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() =>
                    setAttachedFiles((prev) => prev.filter((_, idx) => idx !== i))
                  }
                  className="rounded-full p-0.5 text-muted-foreground hover:bg-white/10 hover:text-foreground"
                  aria-label={`Remove ${file.fileName}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
          {attachedFiles.some((f) => f.truncated && f.truncationReason) && (
            <p className="text-[11px] text-amber-300/90">
              {attachedFiles
                .filter((f) => f.truncated && f.truncationReason)
                .map((f) => `${f.fileName}: ${f.truncationReason}`)
                .join(" ")}
            </p>
          )}
        </div>
      )}

      {/* Inline File Parse Error */}
      {fileError && (
        <div className="mb-2 flex items-center justify-between rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          <span>{fileError}</span>
          <button
            type="button"
            onClick={() => setFileError(null)}
            className="ml-2 hover:opacity-80"
            aria-label="Dismiss error"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        rows={1}
        disabled={isLoading}
        aria-label="Message input"
        className="w-full resize-none bg-transparent px-1.5 py-1.5 text-[15px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
      />

      {/* Hidden File Input */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleFileChange}
        multiple
        className="hidden"
        accept=".pdf,.doc,.docx,.txt,.md,.csv,.json,.png,.jpg,.jpeg"
      />

      {/* Bottom Controls Row */}
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <SearchControls
          workflowMode={workflowMode}
          onWorkflowModeChange={onWorkflowModeChange}
          webSearchEnabled={webSearchEnabled}
          onToggleWebSearch={onToggleWebSearch}
          onAttachClick={() => fileInputRef.current?.click()}
          isLoading={isLoading}
          isParsing={isParsing}
        />

        {isLoading ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop generating"
            title="Stop generating"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white text-[#171717] transition-opacity hover:opacity-90"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSubmit}
            disabled={!canSubmit}
            aria-label="Send message"
            title="Send message"
            className={cn(
              "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors",
              canSubmit
                ? "bg-white text-[#171717] hover:bg-white/90"
                : "bg-white/10 text-muted-foreground/50 cursor-not-allowed"
            )}
          >
            <ArrowUp className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
