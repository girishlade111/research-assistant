"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowUpRight } from "lucide-react";
import type { Source } from "./source-card";

interface SourceModalProps {
  source: Source | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SourceModal({ source, open, onOpenChange }: SourceModalProps) {
  if (!source) return null;

  const isExternal = source.url.startsWith("http");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-lg rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold leading-snug text-foreground">
            {source.title}
          </DialogTitle>
          <DialogDescription className="text-xs font-mono text-muted-foreground">
            {source.domain || "Source"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <p className="text-sm leading-relaxed text-muted-foreground">
            {source.snippet || "No excerpt available."}
          </p>
          {isExternal && (
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-xs font-semibold text-[#171717] transition-opacity hover:opacity-90"
            >
              <span>Visit source</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
