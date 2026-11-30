"use client";

import { AlertTriangle, Blocks, Plug, Server, X } from "lucide-react";
import type { SelectedExternalResource } from "@/hooks/use-integrations";

interface IntegrationContextBarProps {
  connectedCount: number;
  mcpConnectedCount: number;
  installedPluginCount: number;
  pendingApprovalCount: number;
  selectedResources: SelectedExternalResource[];
  selectedMcpToolIds: string[];
  privacyAcknowledged: boolean;
  onTogglePrivacyAck: () => void;
  onRemoveResource: (resource: SelectedExternalResource) => void;
  onRemoveMcpTool: (toolId: string) => void;
  onOpenIntegrations: () => void;
}

export function IntegrationContextBar({
  connectedCount,
  mcpConnectedCount,
  installedPluginCount,
  pendingApprovalCount,
  selectedResources,
  selectedMcpToolIds,
  privacyAcknowledged,
  onTogglePrivacyAck,
  onRemoveResource,
  onRemoveMcpTool,
  onOpenIntegrations,
}: IntegrationContextBarProps) {
  const hasSelection = selectedResources.length > 0 || selectedMcpToolIds.length > 0;

  return (
    <div className="mb-2 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          onClick={onOpenIntegrations}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border/70 bg-card/70 px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <Blocks className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Integrations</span>
          <span className="text-[11px] text-muted-foreground">
            {connectedCount} conn · {mcpConnectedCount} MCP · {installedPluginCount} plugins
          </span>
        </button>

        {pendingApprovalCount > 0 && (
          <button
            type="button"
            onClick={onOpenIntegrations}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-300"
          >
            <AlertTriangle className="h-3 w-3" />
            <span>{pendingApprovalCount} external approval required</span>
          </button>
        )}

        {selectedResources.map((res) => (
          <span
            key={`${res.connectorInstanceId}:${res.externalResourceId}`}
            className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/60 px-2 py-0.5 text-[11px] text-foreground"
          >
            <Plug className="h-3 w-3 text-muted-foreground" />
            <span className="max-w-44 truncate">{res.title}</span>
            <button
              type="button"
              aria-label={`Remove external resource ${res.title}`}
              onClick={() => onRemoveResource(res)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}

        {selectedMcpToolIds.map((toolId) => (
          <span
            key={toolId}
            className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-muted/60 px-2 py-0.5 text-[11px] text-foreground"
          >
            <Server className="h-3 w-3 text-muted-foreground" />
            <span className="max-w-44 truncate">{toolId}</span>
            <button
              type="button"
              aria-label={`Remove MCP tool ${toolId}`}
              onClick={() => onRemoveMcpTool(toolId)}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
      </div>

      {hasSelection && selectedResources.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <span>
            Private external content from {selectedResources.length} resource(s) will be included in prompt context.
          </span>
          <button
            type="button"
            onClick={onTogglePrivacyAck}
            aria-pressed={privacyAcknowledged}
            className={`rounded-md border px-2 py-0.5 font-medium transition-colors ${
              privacyAcknowledged
                ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                : "border-border bg-background text-foreground hover:bg-accent"
            }`}
          >
            {privacyAcknowledged ? "Transmission Confirmed" : "Confirm External Send"}
          </button>
        </div>
      )}
    </div>
  );
}
