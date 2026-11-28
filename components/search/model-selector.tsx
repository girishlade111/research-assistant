"use client";

import { ChevronDown, Check } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ALL_MODELS, MODEL_REGISTRY } from "@/lib/engine/config";
import { cn } from "@/lib/utils";

interface ModelSelectorProps {
  selected: string;
  onSelect: (modelId: string) => void;
}

export function ModelSelector({ selected, onSelect }: ModelSelectorProps) {
  const selectedModel = ALL_MODELS.find((m) => m.id === selected);
  const label = selected === "auto" ? "ResAgent Auto" : selectedModel?.displayName ?? "ResAgent Auto";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-semibold text-foreground transition-colors outline-none",
          "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        )}
      >
        <span className="truncate max-w-[180px] sm:max-w-none">{label}</span>
        <ChevronDown className="h-4 w-4 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-72 border border-border bg-popover p-1.5 shadow-xl rounded-2xl"
      >
        <DropdownMenuItem
          onClick={() => onSelect("auto")}
          className={cn(
            "flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer",
            selected === "auto" && "bg-accent"
          )}
        >
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">ResAgent Auto</p>
            <p className="text-[11px] text-muted-foreground">
              Picks best model per task with fallback
            </p>
          </div>
          {selected === "auto" && <Check className="h-4 w-4 text-foreground shrink-0" />}
        </DropdownMenuItem>

        <DropdownMenuSeparator className="my-1.5" />

        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-3 py-1 text-[11px] font-medium text-muted-foreground">
            NVIDIA NIM
          </DropdownMenuLabel>
          {MODEL_REGISTRY.nvidia.map((model) => (
            <DropdownMenuItem
              key={model.id}
              onClick={() => onSelect(model.id)}
              className={cn(
                "flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer",
                selected === model.id && "bg-accent"
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate">
                  {model.displayName}
                </p>
                <p className="text-[11px] text-muted-foreground capitalize">
                  {model.type}
                </p>
              </div>
              {selected === model.id && (
                <Check className="h-4 w-4 text-foreground ml-2 shrink-0" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>

        <DropdownMenuSeparator className="my-1.5" />

        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-3 py-1 text-[11px] font-medium text-muted-foreground">
            OpenRouter
          </DropdownMenuLabel>
          {MODEL_REGISTRY.openrouter.map((model) => (
            <DropdownMenuItem
              key={model.id}
              onClick={() => onSelect(model.id)}
              className={cn(
                "flex items-center justify-between rounded-xl px-3 py-2 cursor-pointer",
                selected === model.id && "bg-accent"
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-foreground truncate">
                  {model.displayName}
                </p>
                <p className="text-[11px] text-muted-foreground capitalize">
                  {model.type}
                </p>
              </div>
              {selected === model.id && (
                <Check className="h-4 w-4 text-foreground ml-2 shrink-0" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
