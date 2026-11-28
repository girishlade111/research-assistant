"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ArrowUpRight } from "lucide-react";
import type { ResearchSource } from "@/lib/engine/types";

interface SourceModalProps {
  source: ResearchSource | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SourceModal({ source, open, onOpenChange }: SourceModalProps) {
  if (!source) return null;

  const isExternal = source.url.startsWith("http://") || source.url.startsWith("https://");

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
          {(source.credibilityLabel || source.publishedAt || source.fetchedAt || source.evidenceCount !== undefined) && (
            <div className="rounded-xl border border-border bg-[#1a1a1a] px-3 py-2 text-xs text-muted-foreground space-y-1">
              {source.credibilityLabel && (
                <p>
                  <span className="text-foreground font-medium">Assessment:</span>{" "}
                  {source.credibilityLabel.replace(/_/g, " ")}
                  {source.credibilityReason ? ` (${source.credibilityReason})` : ""}
                </p>
              )}
              {source.publishedAt && (
                <p>
                  <span className="text-foreground font-medium">Published:</span>{" "}
                  {source.publishedAt}
                </p>
              )}
              {source.fetchedAt && (
                <p>
                  <span className="text-foreground font-medium">Retrieved:</span>{" "}
                  {source.fetchedAt.slice(0, 10)}
                </p>
              )}
              {typeof source.evidenceCount === "number" && (
                <p>
                  <span className="text-foreground font-medium">Verified quotes:</span>{" "}
                  {source.evidenceCount}
                </p>
              )}
            </div>
          )}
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
