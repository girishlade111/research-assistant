"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import {
  Archive,
  ArchiveRestore,
  Check,
  CopyPlus,
  Download,
  PanelLeftClose,
  PanelLeft,
  Pencil,
  SquarePen,
  Trash2,
  Search,
  X,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/components/brand-mark";
import type { ConversationSummary } from "@/lib/core/contracts";
import type { HistoryEntry } from "@/hooks/use-cache";

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  isMobile: boolean;
  onNewThread: () => void;
  conversations?: ConversationSummary[];
  archivedConversations?: ConversationSummary[];
  activeConversationId?: string | null;
  onSelectConversation?: (conv: ConversationSummary) => void;
  onRenameConversation?: (id: string, title: string) => Promise<boolean>;
  onArchiveConversation?: (id: string) => Promise<boolean>;
  onRestoreConversation?: (id: string) => Promise<boolean>;
  onDuplicateConversation?: (id: string) => Promise<void>;
  onExportConversation?: (id: string, format: "markdown" | "json") => Promise<void>;
  onDeleteConversation?: (id: string) => Promise<boolean>;
  history: HistoryEntry[];
  onSelectHistory: (entry: HistoryEntry) => void;
  onClearHistory: () => void;
  onDeleteHistoryItem: (id: string) => void;
  activeQuery?: string | null;
  workspaceSection?: React.ReactNode;
}

export function Sidebar({
  open,
  onClose,
  isMobile,
  onNewThread,
  conversations = [],
  archivedConversations = [],
  activeConversationId,
  onSelectConversation,
  onRenameConversation,
  onArchiveConversation,
  onRestoreConversation,
  onDuplicateConversation,
  onExportConversation,
  onDeleteConversation,
  history,
  onSelectHistory,
  onClearHistory,
  onDeleteHistoryItem,
  activeQuery,
  workspaceSection,
}: SidebarProps) {
  const [historySearch, setHistorySearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (open && isMobile && e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isMobile, onClose]);

  const handleSelectLegacy = useCallback(
    (entry: HistoryEntry) => {
      onSelectHistory(entry);
      if (isMobile) onClose();
    },
    [onSelectHistory, isMobile, onClose]
  );

  const handleDeleteLegacy = useCallback(
    (id: string, e: React.MouseEvent) => {
      e.stopPropagation();
      if (confirmDelete === id) {
        onDeleteHistoryItem(id);
        setConfirmDelete(null);
        if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
      } else {
        setConfirmDelete(id);
        if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = setTimeout(() => setConfirmDelete(null), 2500);
      }
    },
    [confirmDelete, onDeleteHistoryItem]
  );

  const usingServerConversations =
    (conversations.length > 0 || archivedConversations.length > 0) &&
    Boolean(onSelectConversation);

  const filteredConversations = useMemo(() => {
    const source = showArchived ? archivedConversations : conversations;
    if (!historySearch.trim()) return source;
    const q = historySearch.toLowerCase();
    return source.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastPreview && c.lastPreview.toLowerCase().includes(q))
    );
  }, [archivedConversations, conversations, historySearch, showArchived]);

  const filteredHistory = useMemo(() => {
    if (!historySearch.trim()) return history;
    const q = historySearch.toLowerCase();
    return history.filter((h) => h.query.toLowerCase().includes(q));
  }, [history, historySearch]);

  const groupedHistory = useMemo(() => {
    const groups: { label: string; items: HistoryEntry[] }[] = [];
    const now = Date.now();
    const today: HistoryEntry[] = [];
    const yesterday: HistoryEntry[] = [];
    const thisWeek: HistoryEntry[] = [];
    const older: HistoryEntry[] = [];

    for (const entry of filteredHistory) {
      const diff = now - entry.timestamp;
      const days = Math.floor(diff / (24 * 60 * 60 * 1000));
      if (days === 0) today.push(entry);
      else if (days === 1) yesterday.push(entry);
      else if (days < 7) thisWeek.push(entry);
      else older.push(entry);
    }

    if (today.length) groups.push({ label: "Today", items: today });
    if (yesterday.length) groups.push({ label: "Yesterday", items: yesterday });
    if (thisWeek.length) groups.push({ label: "Previous 7 Days", items: thisWeek });
    if (older.length) groups.push({ label: "Older", items: older });

    return groups;
  }, [filteredHistory]);

  const hasAnyListItems = usingServerConversations
    ? conversations.length > 0 || archivedConversations.length > 0
    : history.length > 0;

  const sidebarContent = (
    <div className="flex h-full flex-col px-2.5 py-3">
      <div className="mb-2 flex items-center justify-between px-1">
        <button
          type="button"
          onClick={onClose}
          title="Close sidebar"
          aria-label="Close sidebar"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <PanelLeftClose className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => {
            onNewThread();
            if (isMobile) onClose();
          }}
          title="New chat"
          aria-label="New chat"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <SquarePen className="h-5 w-5" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => {
          onNewThread();
          if (isMobile) onClose();
        }}
        className="mb-2 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
      >
        <div className="flex h-6 w-6 items-center justify-center rounded-full border border-border bg-[#212121]">
          <BrandMark className="h-3.5 w-3.5 text-foreground" />
        </div>
        <span>New chat</span>
      </button>

      {hasAnyListItems && (
        <div className="relative mb-2 px-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder="Search chats & messages"
            aria-label="Search chats"
            className="w-full rounded-lg border border-transparent bg-[#212121] py-1.5 pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:border-border focus:outline-none"
          />
          {historySearch && (
            <button
              type="button"
              onClick={() => setHistorySearch("")}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

      {usingServerConversations && (
        <div className="mb-2 flex gap-1 px-1">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            className={cn(
              "flex-1 rounded-md py-1 text-[11px] font-medium",
              !showArchived
                ? "bg-white/15 text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Active ({conversations.length})
          </button>
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className={cn(
              "flex-1 rounded-md py-1 text-[11px] font-medium",
              showArchived
                ? "bg-white/15 text-foreground"
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            Archived ({archivedConversations.length})
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto pr-0.5 space-y-4">
        {workspaceSection}
        {usingServerConversations ? (
          filteredConversations.length > 0 ? (
            <div className="space-y-0.5">
              {filteredConversations.map((conv) => {
                const isActive = activeConversationId === conv.id;
                const isConfirming = confirmDelete === conv.id;
                const isEditing = editingId === conv.id;

                return (
                  <div
                    key={conv.id}
                    className={cn(
                      "group relative flex items-center rounded-lg transition-colors",
                      isActive ? "bg-accent" : "hover:bg-accent/70"
                    )}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (onRenameConversation && editingTitle.trim()) {
                            await onRenameConversation(conv.id, editingTitle);
                          }
                          setEditingId(null);
                        }}
                        className="flex flex-1 items-center gap-1 px-2 py-1"
                      >
                        <input
                          type="text"
                          value={editingTitle}
                          onChange={(e) => setEditingTitle(e.target.value)}
                          aria-label="Conversation title"
                          className="w-full rounded bg-[#212121] px-2 py-1 text-xs text-foreground focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="submit"
                          aria-label="Save title"
                          className="p-1 text-foreground hover:opacity-80"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onSelectConversation?.(conv);
                            if (isMobile) onClose();
                          }}
                          className="flex-1 min-w-0 px-2.5 py-2 text-left text-[13px] text-foreground truncate"
                        >
                          {conv.title}
                        </button>

                        {onRenameConversation && !showArchived && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(conv.id);
                              setEditingTitle(conv.title);
                            }}
                            title="Rename"
                            aria-label="Rename chat"
                            className="rounded-md p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}

                        {onDuplicateConversation && !showArchived && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDuplicateConversation(conv.id);
                            }}
                            title="Duplicate"
                            aria-label="Duplicate chat"
                            className="rounded-md p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground"
                          >
                            <CopyPlus className="h-3 w-3" />
                          </button>
                        )}

                        {onExportConversation && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onExportConversation(conv.id, "markdown");
                            }}
                            title="Export Markdown"
                            aria-label="Export conversation"
                            className="rounded-md p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground"
                          >
                            <Download className="h-3 w-3" />
                          </button>
                        )}

                        {showArchived && onRestoreConversation ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onRestoreConversation(conv.id);
                            }}
                            title="Restore chat"
                            aria-label="Restore chat"
                            className="rounded-md p-1 text-muted-foreground hover:text-foreground"
                          >
                            <ArchiveRestore className="h-3 w-3" />
                          </button>
                        ) : (
                          onArchiveConversation && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void onArchiveConversation(conv.id);
                              }}
                              title="Archive"
                              aria-label="Archive chat"
                              className="rounded-md p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground"
                            >
                              <Archive className="h-3 w-3" />
                            </button>
                          )
                        )}

                        {onDeleteConversation && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirmDelete === conv.id) {
                                void onDeleteConversation(conv.id);
                                setConfirmDelete(null);
                              } else {
                                setConfirmDelete(conv.id);
                                if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current);
                                confirmTimerRef.current = setTimeout(
                                  () => setConfirmDelete(null),
                                  2500
                                );
                              }
                            }}
                            title={isConfirming ? "Click again to confirm delete" : "Delete chat"}
                            aria-label={isConfirming ? "Confirm delete chat" : "Delete chat"}
                            className={cn(
                              "mr-1 rounded-md p-1 transition-opacity",
                              isConfirming
                                ? "opacity-100 bg-destructive/15 text-destructive"
                                : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive"
                            )}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-3 py-8 text-center">
              <p className="text-xs text-muted-foreground">
                {showArchived ? "No archived chats" : "No matching chats"}
              </p>
            </div>
          )
        ) : groupedHistory.length > 0 ? (
          groupedHistory.map((group) => (
            <div key={group.label}>
              <p className="px-2.5 mb-1 text-[11px] font-medium text-muted-foreground/70">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((entry) => {
                  const isActive =
                    activeQuery?.toLowerCase() === entry.query.toLowerCase();
                  const isConfirming = confirmDelete === entry.id;

                  return (
                    <div
                      key={entry.id}
                      className={cn(
                        "group relative flex items-center rounded-lg transition-colors",
                        isActive ? "bg-accent" : "hover:bg-accent/70"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectLegacy(entry)}
                        className="flex-1 min-w-0 px-2.5 py-2 text-left text-[13px] text-foreground truncate"
                      >
                        {entry.query}
                      </button>

                      <button
                        type="button"
                        onClick={(e) => handleDeleteLegacy(entry.id, e)}
                        title={isConfirming ? "Click again to confirm delete" : "Delete chat"}
                        aria-label={isConfirming ? "Confirm delete chat" : "Delete chat"}
                        className={cn(
                          "mr-1.5 rounded-md p-1 transition-opacity",
                          isConfirming
                            ? "opacity-100 bg-destructive/15 text-destructive"
                            : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive"
                        )}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        ) : (
          <div className="px-3 py-8 text-center">
            <p className="text-xs text-muted-foreground">
              {historySearch ? "No matching chats" : "No chat history yet"}
            </p>
          </div>
        )}
      </div>

      <div className="mt-auto border-t border-sidebar-border pt-2.5 px-1 space-y-2">
        {!usingServerConversations && history.length > 0 && (
          <button
            type="button"
            onClick={onClearHistory}
            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Clear all history</span>
          </button>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1 text-[11px] text-muted-foreground">
          <Link href="/about-us" className="hover:text-foreground transition-colors">
            About
          </Link>
          <Link href="/privacy-policy" className="hover:text-foreground transition-colors">
            Privacy
          </Link>
          <Link href="/terms-and-conditions" className="hover:text-foreground transition-colors">
            Terms
          </Link>
        </div>
      </div>
    </div>
  );

  if (isMobile) {
    return (
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-40 bg-black/60"
              onClick={onClose}
            />
            <motion.aside
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="fixed inset-y-0 left-0 z-50 w-[260px] border-r border-sidebar-border bg-sidebar"
            >
              {sidebarContent}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    );
  }

  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.aside
          initial={{ width: 0, opacity: 0 }}
          animate={{ width: 260, opacity: 1 }}
          exit={{ width: 0, opacity: 0 }}
          transition={{ duration: 0.2, ease: "easeOut" }}
          className="hidden shrink-0 border-r border-sidebar-border bg-sidebar md:block overflow-hidden"
        >
          <div className="w-[260px] h-full">{sidebarContent}</div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

export function MobileMenuButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      title="Open sidebar"
      aria-label="Open sidebar"
    >
      <PanelLeft className="h-5 w-5" />
    </button>
  );
}
