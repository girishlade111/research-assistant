"use client";

import { motion, AnimatePresence } from "framer-motion";
import { ChevronRight, Check, Loader2, Minus, AlertCircle } from "lucide-react";
import type { AgentStepEvent, AgentStepStatus } from "@/lib/engine/types";
import { cn } from "@/lib/utils";

interface ThinkingPanelProps {
  steps: AgentStepEvent[];
  isExpanded: boolean;
  onToggle: () => void;
  isActive: boolean;
  durationMs?: number;
}

function StepStatusIcon({ status }: { status: AgentStepStatus }) {
  if (status === "running") {
    return <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground" />;
  }
  if (status === "done") {
    return <Check className="h-3.5 w-3.5 text-foreground/80" />;
  }
  if (status === "error") {
    return <AlertCircle className="h-3.5 w-3.5 text-destructive" />;
  }
  if (status === "skipped") {
    return <Minus className="h-3.5 w-3.5 text-muted-foreground/60" />;
  }
  return <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground/40" />;
}

export function ThinkingPanel({
  steps,
  isExpanded,
  onToggle,
  isActive,
  durationMs,
}: ThinkingPanelProps) {
  if (steps.length === 0) return null;

  const runningStep = steps.find((s) => s.status === "running");
  const totalSeconds =
    durationMs && durationMs > 0
      ? (durationMs / 1000).toFixed(1)
      : (
          steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0) / 1000
        ).toFixed(1);

  const summaryLabel = isActive
    ? runningStep
      ? `${runningStep.title}...`
      : "Thinking..."
    : `Completed ${steps.filter((s) => s.status === "done").length} steps in ${totalSeconds}s`;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isExpanded}
        className="inline-flex items-center gap-2 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        {isActive && (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground/80" />
        )}
        <span>{summaryLabel}</span>
        <ChevronRight
          className={cn(
            "h-3.5 w-3.5 transition-transform duration-150",
            isExpanded && "rotate-90"
          )}
        />
      </button>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="overflow-hidden"
          >
            <div className="mt-2 rounded-xl border border-border bg-[#1a1a1a] px-3.5 py-2.5 space-y-2">
              {steps.map((step, index) => (
                <div
                  key={step.id}
                  className="flex items-start justify-between gap-3 text-xs"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                      <StepStatusIcon status={step.status} />
                    </div>
                    <div className="min-w-0">
                      <p
                        className={cn(
                          "font-medium leading-tight",
                          step.status === "skipped"
                            ? "text-muted-foreground/70"
                            : "text-foreground"
                        )}
                      >
                        {index + 1}. {step.title}
                      </p>
                      {step.detail && (
                        <p className="mt-0.5 text-[11px] text-muted-foreground break-words">
                          {step.detail}
                        </p>
                      )}
                    </div>
                  </div>
                  {step.durationMs !== undefined && step.durationMs > 0 && (
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">
                      {(step.durationMs / 1000).toFixed(1)}s
                    </span>
                  )}
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
