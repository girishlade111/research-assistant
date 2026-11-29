"use client";

import { useState, useMemo } from "react";
import {
  Briefcase,
  ChevronDown,
  Folder,
  FolderPlus,
  LayoutDashboard,
  Pin,
  Search,
  Settings2,
  Star,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ProjectRecord, WorkspaceRecord } from "@/lib/core/projects";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface WorkspaceProjectSidebarProps {
  workspaces: WorkspaceRecord[];
  activeWorkspace: WorkspaceRecord | null;
  projects: ProjectRecord[];
  archivedProjects: ProjectRecord[];
  activeProjectId: string | null;
  onSelectWorkspace: (workspaceId: string) => void;
  onSelectProject: (projectId: string | null) => void;
  onOpenProjectDashboard: (projectId: string) => void;
  onOpenCreateProject: () => void;
  onOpenWorkspaceManager: () => void;
  onOpenImportProject: () => void;
}

export function WorkspaceProjectSidebar({
  workspaces,
  activeWorkspace,
  projects,
  archivedProjects,
  activeProjectId,
  onSelectWorkspace,
  onSelectProject,
  onOpenProjectDashboard,
  onOpenCreateProject,
  onOpenWorkspaceManager,
  onOpenImportProject,
}: WorkspaceProjectSidebarProps) {
  const [projectSearch, setProjectSearch] = useState("");
  const [showArchivedProjects, setShowArchivedProjects] = useState(false);

  const visibleProjects = useMemo(() => {
    const source = showArchivedProjects ? archivedProjects : projects;
    if (!projectSearch.trim()) return source;
    const q = projectSearch.toLowerCase();
    return source.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [archivedProjects, projectSearch, projects, showArchivedProjects]);

  return (
    <div className="mb-3 space-y-2 border-b border-border/60 pb-3">
      {/* Workspace Switcher */}
      <div className="flex items-center gap-1 px-1">
        <DropdownMenu>
          <DropdownMenuTrigger className="flex flex-1 min-w-0 items-center justify-between gap-2 rounded-lg border border-border/70 bg-[#202020] px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-[#272727]">
            <span className="flex items-center gap-1.5 truncate">
              <Briefcase className="h-3.5 w-3.5 shrink-0" style={{ color: activeWorkspace?.color ?? "#3b82f6" }} />
              <span className="truncate">{activeWorkspace?.name ?? "Personal Workspace"}</span>
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56 border-border bg-popover text-popover-foreground">
            {workspaces.map((ws) => (
              <DropdownMenuItem
                key={ws.id}
                onClick={() => onSelectWorkspace(ws.id)}
                className="flex items-center justify-between text-xs"
              >
                <span className="truncate">{ws.name}</span>
                {ws.id === activeWorkspace?.id && (
                  <span className="text-[10px] text-emerald-400">Active</span>
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        <button
          type="button"
          onClick={onOpenWorkspaceManager}
          title="Manage Workspaces"
          aria-label="Manage Workspaces"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-[#202020] text-muted-foreground hover:bg-[#272727] hover:text-foreground"
        >
          <Settings2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Projects Section Header */}
      <div className="flex items-center justify-between px-2 pt-1">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Projects ({projects.length})
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onOpenImportProject}
            title="Import Project JSON"
            aria-label="Import Project JSON"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Upload className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onOpenCreateProject}
            title="New Project"
            aria-label="New Project"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter / Standalone Toggle */}
      <div className="space-y-1 px-1">
        <button
          type="button"
          onClick={() => onSelectProject(null)}
          className={cn(
            "flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs transition-colors",
            activeProjectId === null
              ? "bg-white/12 font-medium text-foreground"
              : "text-muted-foreground hover:bg-accent hover:text-foreground"
          )}
        >
          <span>Standalone Chats</span>
          <span className="text-[10px]">Global</span>
        </button>

        {projects.length > 3 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
              placeholder="Filter projects..."
              aria-label="Filter projects"
              className="w-full rounded-lg bg-[#1d1d1d] py-1 pl-7 pr-2 text-[11px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
        )}
      </div>

      {/* Project List */}
      <div className="max-h-44 overflow-y-auto space-y-0.5 px-1">
        {visibleProjects.length === 0 ? (
          <button
            type="button"
            onClick={onOpenCreateProject}
            className="w-full rounded-lg border border-dashed border-border/70 px-2.5 py-2 text-center text-[11px] text-muted-foreground hover:border-border hover:text-foreground"
          >
            Create your first project
          </button>
        ) : (
          visibleProjects.map((project) => {
            const isSelected = project.id === activeProjectId;
            return (
              <div
                key={project.id}
                className={cn(
                  "group flex items-center justify-between rounded-lg px-2 py-1.5 text-xs transition-colors",
                  isSelected
                    ? "bg-white/14 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                <button
                  type="button"
                  onClick={() => onSelectProject(project.id)}
                  className="flex flex-1 min-w-0 items-center gap-2 text-left"
                >
                  <Folder
                    className="h-3.5 w-3.5 shrink-0"
                    style={{ color: project.color || "#3b82f6" }}
                  />
                  <span className="truncate">{project.name}</span>
                  {project.pinned && <Pin className="h-3 w-3 shrink-0 opacity-70" />}
                  {project.favorite && <Star className="h-3 w-3 shrink-0 text-amber-400" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectProject(project.id);
                    onOpenProjectDashboard(project.id);
                  }}
                  title="Open Project Dashboard"
                  aria-label={`Open dashboard for ${project.name}`}
                  className="ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded opacity-70 hover:bg-white/10 hover:opacity-100"
                >
                  <LayoutDashboard className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>

      {archivedProjects.length > 0 && (
        <button
          type="button"
          onClick={() => setShowArchivedProjects((v) => !v)}
          className="px-2 text-[10px] text-muted-foreground hover:text-foreground"
        >
          {showArchivedProjects
            ? `Show active projects (${projects.length})`
            : `View archived projects (${archivedProjects.length})`}
        </button>
      )}
    </div>
  );
}
