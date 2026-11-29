"use client";

import { useMemo, useState } from "react";
import {
  ChevronDown,
  Check,
  Eye,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Wrench,
} from "lucide-react";
import type { CatalogModelRecord, RoutingStrategy } from "@/lib/core/contracts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ALL_MODELS } from "@/lib/engine/config";
import { cn } from "@/lib/utils";

interface ModelSelectorProps {
  selected: string;
  onSelect: (modelId: string) => void;
  routingStrategy?: RoutingStrategy;
  onSelectRoutingStrategy?: (strategy: RoutingStrategy) => void;
  models?: CatalogModelRecord[];
  favoriteModels?: string[];
  recentModels?: string[];
  onToggleFavorite?: (modelId: string) => void;
  onRefreshCatalog?: () => void;
  refreshing?: boolean;
  resolvedModelNotice?: string | null;
}

const ROUTING_OPTIONS: Array<{ id: RoutingStrategy; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "fast", label: "Fast" },
  { id: "balanced", label: "Balanced" },
  { id: "reasoning", label: "Reasoning" },
  { id: "free_only", label: "Free Only" },
];

export function ModelSelector({
  selected,
  onSelect,
  routingStrategy = "auto",
  onSelectRoutingStrategy,
  models,
  favoriteModels = [],
  recentModels = [],
  onToggleFavorite,
  onRefreshCatalog,
  refreshing = false,
  resolvedModelNotice,
}: ModelSelectorProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [visionOnly, setVisionOnly] = useState(false);
  const [freeOnly, setFreeOnly] = useState(false);

  const catalogList: CatalogModelRecord[] = useMemo(() => {
    if (models && models.length > 0) return models;
    return ALL_MODELS.map((m) => ({
      id: m.id,
      provider: m.provider,
      displayName: m.displayName,
      category: m.type,
      contextWindow: m.context_length ?? null,
      maxOutputTokens: m.max_output_tokens ?? null,
      inputModalities: ["text"],
      outputModalities: ["text"],
      streaming: "SUPPORTED",
      reasoning: m.type === "reasoning" ? "SUPPORTED" : "UNKNOWN",
      toolCalling: "UNKNOWN",
      structuredOutput: m.supports_json_mode ? "SUPPORTED" : "UNSUPPORTED",
      vision: m.id.includes("-vl") ? "SUPPORTED" : "UNKNOWN",
      audio: "UNSUPPORTED",
      video: "UNSUPPORTED",
      embeddings: "UNSUPPORTED",
      pricing: {
        inputPer1MUsd: m.cost_per_1m_input ?? null,
        outputPer1MUsd: m.cost_per_1m_output ?? null,
        tier: m.tier === "free" && m.cost_per_1m_input === 0 ? "free" : "unknown",
        currency: m.cost_per_1m_input !== null ? "USD" : "UNKNOWN",
      },
      isFreeVerified: m.tier === "free" && m.cost_per_1m_input === 0,
      availability: "available",
      metadataSource: "seed_catalog",
      lastUpdatedAt: "",
    }));
  }, [models]);

  const selectedModel = catalogList.find((m) => m.id === selected);
  const label =
    selected === "auto"
      ? `ResAgent Auto (${routingStrategy})`
      : selectedModel?.displayName ?? selected.split("/").pop() ?? "ResAgent Auto";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalogList.filter((m) => {
      if (visionOnly && m.vision !== "SUPPORTED") return false;
      if (freeOnly && !m.isFreeVerified) return false;
      if (!q) return true;
      return (
        m.id.toLowerCase().includes(q) ||
        m.displayName.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q)
      );
    });
  }, [catalogList, freeOnly, search, visionOnly]);

  const favoriteItems = useMemo(
    () => filtered.filter((m) => favoriteModels.includes(m.id)),
    [favoriteModels, filtered]
  );
  const recentItems = useMemo(
    () =>
      recentModels
        .map((id) => filtered.find((m) => m.id === id))
        .filter((m): m is CatalogModelRecord => Boolean(m))
        .slice(0, 4),
    [filtered, recentModels]
  );

  const groupedByProvider = useMemo(() => {
    const map = new Map<string, CatalogModelRecord[]>();
    for (const m of filtered) {
      const list = map.get(m.provider) ?? [];
      list.push(m);
      map.set(m.provider, list);
    }
    return Array.from(map.entries()).sort(([, a], [, b]) => {
      const aAvail = a.some((m) => m.availability === "available") ? 0 : 1;
      const bAvail = b.some((m) => m.availability === "available") ? 0 : 1;
      return aAvail - bAvail;
    });
  }, [filtered]);

  const renderModelRow = (model: CatalogModelRecord) => {
    const isFav = favoriteModels.includes(model.id);
    const unavailable = model.availability !== "available";
    return (
      <div
        key={`${model.provider}:${model.id}`}
        className={cn(
          "group flex items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors",
          selected === model.id ? "bg-accent" : "hover:bg-accent/70",
          unavailable && "opacity-55"
        )}
      >
        <button
          type="button"
          onClick={() => {
            onSelect(model.id);
            setOpen(false);
          }}
          className="min-w-0 flex-1 text-left"
        >
          <div className="flex items-center gap-1.5">
            <span className="truncate text-xs font-medium text-foreground">
              {model.displayName}
            </span>
            {model.isFreeVerified && (
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                Free
              </span>
            )}
            {model.pricing.tier === "paid" && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                Paid
              </span>
            )}
            {unavailable && (
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                Unconfigured
              </span>
            )}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
            <span>{model.provider}</span>
            {model.contextWindow && (
              <span>{Math.round(model.contextWindow / 1000)}k ctx</span>
            )}
            {model.vision === "SUPPORTED" && (
              <span className="inline-flex items-center gap-0.5 text-sky-300">
                <Eye className="h-2.5 w-2.5" /> Vision
              </span>
            )}
            {model.toolCalling === "SUPPORTED" && (
              <span className="inline-flex items-center gap-0.5">
                <Wrench className="h-2.5 w-2.5" /> Tools
              </span>
            )}
          </div>
        </button>

        {onToggleFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(model.id);
            }}
            aria-label={isFav ? `Remove ${model.displayName} from favorites` : `Favorite ${model.displayName}`}
            className={cn(
              "rounded p-1 text-muted-foreground hover:text-amber-300",
              isFav && "text-amber-300"
            )}
          >
            <Star className={cn("h-3.5 w-3.5", isFav && "fill-current")} />
          </button>
        )}
        {selected === model.id && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
      </div>
    );
  };

  return (
    <div className="flex items-center gap-2 min-w-0">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger
          className={cn(
            "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold text-foreground transition-colors outline-none",
            "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          )}
        >
          <span className="truncate max-w-[180px] sm:max-w-[260px]">{label}</span>
          <ChevronDown className="h-4 w-4 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-[340px] sm:w-[390px] border border-border bg-popover p-2.5 shadow-xl rounded-2xl max-h-[75vh] overflow-y-auto"
        >
          <div className="mb-2 flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search models or providers..."
                aria-label="Search models"
                className="w-full rounded-lg border border-border bg-[#1d1d1d] py-1.5 pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
            </div>
            {onRefreshCatalog && (
              <button
                type="button"
                onClick={onRefreshCatalog}
                disabled={refreshing}
                title="Refresh provider model catalog"
                aria-label="Refresh provider model catalog"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-[#1d1d1d] text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
              </button>
            )}
          </div>

          <div className="mb-2 flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setVisionOnly((v) => !v)}
              aria-pressed={visionOnly}
              className={cn(
                "rounded-md border px-2 py-0.5 text-[11px]",
                visionOnly
                  ? "border-sky-400/50 bg-sky-500/15 text-sky-200"
                  : "border-border text-muted-foreground hover:text-foreground"
              )}
            >
              Vision
            </button>
            <button
              type="button"
              onClick={() => setFreeOnly((v) => !v)}
              aria-pressed={freeOnly}
              className={cn(
                "rounded-md border px-2 py-0.5 text-[11px]",
                freeOnly
                  ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-200"
                  : "border-border text-muted-foreground hover:text-foreground"
              )}
            >
              Free Verified
            </button>
            {onSelectRoutingStrategy &&
              ROUTING_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onSelectRoutingStrategy(opt.id);
                    onSelect("auto");
                  }}
                  aria-pressed={selected === "auto" && routingStrategy === opt.id}
                  className={cn(
                    "rounded-md border px-2 py-0.5 text-[11px]",
                    selected === "auto" && routingStrategy === opt.id
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
          </div>

          <button
            type="button"
            onClick={() => {
              onSelect("auto");
              setOpen(false);
            }}
            className={cn(
              "mb-2 flex w-full items-center justify-between rounded-xl border border-border/60 px-2.5 py-2 text-left transition-colors hover:bg-accent",
              selected === "auto" && "bg-accent"
            )}
          >
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Sparkles className="h-3.5 w-3.5" />
                ResAgent Auto ({routingStrategy})
              </p>
              <p className="text-[11px] text-muted-foreground">
                Routes per task, vision need, and free/cost policy
              </p>
            </div>
            {selected === "auto" && <Check className="h-3.5 w-3.5 shrink-0" />}
          </button>

          {favoriteItems.length > 0 && (
            <div className="mb-2">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Favorites
              </p>
              <div className="space-y-0.5">{favoriteItems.map(renderModelRow)}</div>
            </div>
          )}

          {recentItems.length > 0 && (
            <div className="mb-2">
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                Recent
              </p>
              <div className="space-y-0.5">{recentItems.map(renderModelRow)}</div>
            </div>
          )}

          <div className="space-y-2">
            {groupedByProvider.map(([providerId, list]) => (
              <div key={providerId}>
                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  {providerId} ({list.length})
                </p>
                <div className="space-y-0.5">{list.map(renderModelRow)}</div>
              </div>
            ))}
            {filtered.length === 0 && (
              <p className="px-2 py-4 text-center text-xs text-muted-foreground">
                No matching models.
              </p>
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>

      {resolvedModelNotice && (
        <span
          title={resolvedModelNotice}
          className="hidden md:inline-block max-w-[240px] truncate rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] text-amber-200"
        >
          {resolvedModelNotice}
        </span>
      )}
    </div>
  );
}
