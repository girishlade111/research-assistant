"use client";

import { useState } from "react";
import { SlidersHorizontal, CheckCircle2, ChevronDown, ChevronUp } from "lucide-react";
import {
  CITATION_FORMAT_STYLES,
  RESEARCH_PRESETS,
  RESEARCH_PRESET_IDS,
  RESEARCH_REPORT_FORMATS,
  type CitationFormatStyle,
  type ResearchPresetId,
  type ResearchReportFormat,
  type ResearchRunConfig,
  type SourceMode,
} from "@/lib/core/research";

interface ResearchPresetBarProps {
  selectedPreset: ResearchPresetId;
  onSelectPreset: (preset: ResearchPresetId) => void;
  config: ResearchRunConfig;
  onChangeOverrides: (patch: Partial<ResearchRunConfig>) => void;
  planReviewFirst: boolean;
  onTogglePlanReviewFirst: () => void;
}

export function ResearchPresetBar({
  selectedPreset,
  onSelectPreset,
  config,
  onChangeOverrides,
  planReviewFirst,
  onTogglePlanReviewFirst,
}: ResearchPresetBarProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);

  return (
    <div className="mb-3 rounded-2xl border border-border bg-[#212121] p-3 text-xs text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Research mode presets">
          {RESEARCH_PRESET_IDS.map((id) => {
            const preset = RESEARCH_PRESETS[id];
            const active = selectedPreset === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSelectPreset(id)}
                aria-pressed={active}
                title={preset.description}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-white/40 bg-white text-[#171717]"
                    : "border-border bg-[#1b1b1b] text-muted-foreground hover:text-foreground"
                }`}
              >
                {preset.label.replace(" Research", "")}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onTogglePlanReviewFirst}
            aria-pressed={planReviewFirst}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
              planReviewFirst
                ? "border-white/30 bg-white/10 text-foreground"
                : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>{planReviewFirst ? "Review Plan First" : "Run Directly"}</span>
          </button>

          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            aria-expanded={advancedOpen}
            className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Options</span>
            {advancedOpen ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      <p className="mt-2 text-[11px] text-muted-foreground">
        {RESEARCH_PRESETS[selectedPreset].description} Bounded: max {config.maxRounds} rounds,{" "}
        {config.maxSelectedSources} sources, {config.citationStyle.toUpperCase()} citations.
      </p>

      {advancedOpen && (
        <div className="mt-3 grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-foreground">Report Format</span>
            <div className="flex flex-wrap gap-1">
              {RESEARCH_REPORT_FORMATS.slice(0, 6).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => onChangeOverrides({ reportFormat: fmt as ResearchReportFormat })}
                  aria-pressed={config.reportFormat === fmt}
                  className={`rounded-md border px-2 py-0.5 text-[10px] capitalize ${
                    config.reportFormat === fmt
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border bg-[#171717] text-muted-foreground"
                  }`}
                >
                  {fmt.replace(/_/g, " ")}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-foreground">Citation Style</span>
            <div className="flex flex-wrap gap-1">
              {CITATION_FORMAT_STYLES.map((style) => (
                <button
                  key={style}
                  type="button"
                  onClick={() => onChangeOverrides({ citationStyle: style as CitationFormatStyle })}
                  aria-pressed={config.citationStyle === style}
                  className={`rounded-md border px-2 py-0.5 text-[10px] uppercase ${
                    config.citationStyle === style
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border bg-[#171717] text-muted-foreground"
                  }`}
                >
                  {style}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-foreground">Source Scope</span>
            <div className="flex flex-wrap gap-1">
              {(["hybrid", "web", "documents"] as SourceMode[]).map((sm) => (
                <button
                  key={sm}
                  type="button"
                  onClick={() => onChangeOverrides({ sourceMode: sm })}
                  aria-pressed={config.sourceMode === sm}
                  className={`rounded-md border px-2 py-0.5 text-[10px] capitalize ${
                    config.sourceMode === sm
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border bg-[#171717] text-muted-foreground"
                  }`}
                >
                  {sm}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="preferred-domains-input" className="block text-[11px] font-medium">
              Preferred Domains (comma-separated)
            </label>
            <input
              id="preferred-domains-input"
              type="text"
              defaultValue={config.preferredDomains.join(", ")}
              onBlur={(e) =>
                onChangeOverrides({
                  preferredDomains: e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="arxiv.org, docs.python.org"
              className="w-full rounded-lg border border-border bg-[#171717] px-2.5 py-1 text-[11px] text-foreground"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="excluded-domains-input" className="block text-[11px] font-medium">
              Excluded Domains (comma-separated)
            </label>
            <input
              id="excluded-domains-input"
              type="text"
              defaultValue={config.excludedDomains.join(", ")}
              onBlur={(e) =>
                onChangeOverrides({
                  excludedDomains: e.target.value
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                })
              }
              placeholder="example-blog.com"
              className="w-full rounded-lg border border-border bg-[#171717] px-2.5 py-1 text-[11px] text-foreground"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="date-from-input" className="block text-[11px] font-medium mb-1">
                From Date
              </label>
              <input
                id="date-from-input"
                type="date"
                value={config.dateFrom ?? ""}
                onChange={(e) => onChangeOverrides({ dateFrom: e.target.value || undefined })}
                className="w-full rounded-lg border border-border bg-[#171717] px-2 py-1 text-[11px] text-foreground"
              />
            </div>
            <div>
              <label htmlFor="geo-focus-input" className="block text-[11px] font-medium mb-1">
                Region Focus
              </label>
              <input
                id="geo-focus-input"
                type="text"
                value={config.geographicFocus ?? ""}
                onChange={(e) =>
                  onChangeOverrides({ geographicFocus: e.target.value || undefined })
                }
                placeholder="Global, US, EU"
                className="w-full rounded-lg border border-border bg-[#171717] px-2 py-1 text-[11px] text-foreground"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
