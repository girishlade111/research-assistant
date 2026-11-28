"use client";

import { Download } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface ExportButtonsProps {
  onExport: (format: "md" | "pdf" | "txt") => void;
}

export function ExportButtons({ onExport }: ExportButtonsProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="Export response"
        title="Export"
        className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground outline-none"
      >
        <Download className="h-3.5 w-3.5" />
        <span>Export</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-36 rounded-xl border border-border bg-popover p-1 shadow-xl"
      >
        <DropdownMenuItem
          onClick={() => onExport("md")}
          className="rounded-lg px-2.5 py-1.5 text-xs cursor-pointer"
        >
          Markdown (.md)
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onExport("pdf")}
          className="rounded-lg px-2.5 py-1.5 text-xs cursor-pointer"
        >
          PDF (.pdf)
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => onExport("txt")}
          className="rounded-lg px-2.5 py-1.5 text-xs cursor-pointer"
        >
          Plain text (.txt)
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
