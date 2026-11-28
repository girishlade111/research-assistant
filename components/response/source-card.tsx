"use client";

import { ArrowUpRight } from "lucide-react";

export interface Source {
  id: string;
  title: string;
  snippet: string;
  url: string;
  domain: string;
}

interface SourceCardProps {
  source: Source;
  index: number;
  onClick: () => void;
}

export function SourceCard({ source, index, onClick }: SourceCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-start gap-2.5 rounded-xl border border-border bg-[#1a1a1a] p-3 text-left transition-colors hover:bg-[#2a2a2a]"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/[0.08] text-[11px] font-medium text-foreground">
        {index + 1}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">
          {source.title}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
          {source.domain || source.url}
        </p>
      </div>
      <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
    </button>
  );
}
