"use client";

import { useState } from "react";
import { ChevronDown, Globe } from "lucide-react";
import { SourceCard } from "./source-card";
import { SourceModal } from "./source-modal";
import { cn } from "@/lib/utils";
import type { ResearchSource } from "@/lib/engine/types";

interface SourcesSectionProps {
  sources: ResearchSource[];
}

export function SourcesSection({ sources }: SourcesSectionProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedSource, setSelectedSource] = useState<ResearchSource | null>(null);
  const [modalOpen, setModalOpen] = useState(false);

  if (sources.length === 0) return null;

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="inline-flex items-center gap-2 rounded-full border border-border bg-[#2a2a2a] px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-[#333333]"
      >
        <Globe className="h-3.5 w-3.5 text-muted-foreground" />
        <span>Sources ({sources.length})</span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
            isOpen && "rotate-180"
          )}
        />
      </button>

      {isOpen && (
        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
          {sources.map((source, i) => (
            <SourceCard
              key={`${source.id}-${i}`}
              source={source}
              index={i}
              onClick={() => {
                setSelectedSource(source);
                setModalOpen(true);
              }}
            />
          ))}
        </div>
      )}

      <SourceModal
        source={selectedSource}
        open={modalOpen}
        onOpenChange={setModalOpen}
      />
    </div>
  );
}
