import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Search,
  FileText,
  Database,
  Map as MapIcon,
  ShieldCheck,
  Wand2,
  Sliders,
  MessageSquare,
  Moon,
  Sun,
  Plus,
  ArrowRight,
  X,
} from "lucide-react";
import type { ProjectView } from "../types";
import { getProjectDisplayName, matchesProjectSearch, getFormatLabel, deduplicateProjectList } from "../projectNaming";

export interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  projects: ProjectView[];
  onOpenProject: (projectId: string) => void;
  onCreateProject: (outputTypeId: string) => void;
  onOpenSourcesFinder: () => void;
  onOpenLiteratureGapMapper?: () => void;
  onOpenCitationAudit?: () => void;
  onOpenParaphraser?: () => void;
  onOpenAiAccess: () => void;
  onOpenAskScholar: () => void;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export function CommandPalette({
  isOpen,
  onClose,
  projects,
  onOpenProject,
  onCreateProject,
  onOpenSourcesFinder,
  onOpenLiteratureGapMapper,
  onOpenCitationAudit,
  onOpenParaphraser,
  onOpenAiAccess,
  onOpenAskScholar,
  theme,
  onToggleTheme,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Focus input on open
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Keyboard shortcut when open (Escape or Cmd+K to dismiss)
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Escape") {
        // Topmost layer wins: close only the palette, not the modal beneath it.
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isOpen, onClose]);

  // Command items builder
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: Array<{
      id: string;
      category: "Projects" | "Workspaces" | "Actions";
      title: string;
      subtitle?: string;
      icon: React.ReactNode;
      badge?: string;
      action: () => void;
    }> = [];

    // 2. Filter Matching Projects
    const formatLabels: Record<string, string> = {
      "OT-01": "Coursework & Essays",
      "OT-10": "Journal Article",
      "OT-22": "Presentation",
      "OT-06": "Thesis / Dissertation",
    };

    const matchingProjects = projects.filter((p) => {
      return !q || matchesProjectSearch(p, q, projects);
    });

    const uniqueMatchingProjects = deduplicateProjectList(matchingProjects, projects);

    for (const p of uniqueMatchingProjects.slice(0, 8)) {
      const title = getProjectDisplayName(p, projects);
      list.push({
        id: `proj-${p.projectId}`,
        category: "Projects",
        title,
        subtitle: formatLabels[p.outputTypeId] || getFormatLabel(p.outputTypeId) || "Academic Workspace",
        icon: <FileText className="w-4 h-4 text-neutral-400" />,
        badge: "Open",
        action: () => {
          onClose();
          onOpenProject(p.projectId);
        },
      });
    }

    // 3. Workspaces Creation
    const workspaces = [
      { id: "OT-01", label: "Coursework & Essays", desc: "Thesis formulation, rubric alignment, & argument synthesis" },
      { id: "OT-10", label: "Journal Article", desc: "Formal IMRaD manuscripts & peer-review readiness" },
    ];

    for (const ws of workspaces) {
      if (!q || ws.label.toLowerCase().includes(q) || ws.desc.toLowerCase().includes(q)) {
        list.push({
          id: `ws-${ws.id}`,
          category: "Workspaces",
          title: `New ${ws.label}`,
          subtitle: ws.desc,
          icon: <Plus className="w-4 h-4 text-emerald-500" />,
          badge: "New project",
          action: () => {
            onClose();
            onCreateProject(ws.id);
          },
        });
      }
    }

    // 4. Platform Actions
    const actions = [
      {
        id: "act-sources-finder",
        title: "Sources Finder",
        subtitle: "Find authentic sources and build a cited reading list",
        icon: <Database className="w-4 h-4 text-amber-500" />,
        action: () => {
          onClose();
          onOpenSourcesFinder();
        },
      },
      ...(onOpenLiteratureGapMapper
        ? [
            {
              id: "act-literature-gap-mapper",
              title: "Literature & Gap Mapper",
              subtitle: "Synthesize the literature and map evidence-locked research gaps",
              icon: <MapIcon className="w-4 h-4 text-indigo-500" />,
              action: () => {
                onClose();
                onOpenLiteratureGapMapper();
              },
            },
          ]
        : []),
      ...(onOpenCitationAudit
        ? [
            {
              id: "act-citation-audit",
              title: "Citation Audit & Auto-Cite",
              subtitle: "Audit a draft's citations and insert verified ones",
              icon: <ShieldCheck className="w-4 h-4 text-emerald-500" />,
              action: () => {
                onClose();
                onOpenCitationAudit();
              },
            },
          ]
        : []),
      ...(onOpenParaphraser
        ? [
            {
              id: "act-paraphraser",
              title: "Paraphraser",
              subtitle: "Paraphrase prose with varied cadence while locking citations",
              icon: <Wand2 className="w-4 h-4 text-emerald-500" />,
              action: () => {
                onClose();
                onOpenParaphraser();
              },
            },
          ]
        : []),
      {
        id: "act-ai",
        title: "AI Access Settings",
        subtitle: "Configure cloud API keys and local runners like Ollama or LM Studio",
        icon: <Sliders className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />,
        action: () => {
          onClose();
          onOpenAiAccess();
        },
      },
      {
        id: "act-copilot",
        title: "Open Ask Scholar",
        subtitle: "Open the Ask Scholar research assistant",
        icon: <MessageSquare className="w-4 h-4 text-neutral-600 dark:text-neutral-300" />,
        action: () => {
          onClose();
          onOpenAskScholar();
        },
      },
      {
        id: "act-theme",
        title: `Switch to ${theme === "light" ? "dark" : "light"} mode`,
        subtitle: `Currently using ${theme} theme`,
        icon: theme === "light" ? <Moon className="w-4 h-4 text-purple-500" /> : <Sun className="w-4 h-4 text-amber-400" />,
        action: () => {
          onClose();
          onToggleTheme();
        },
      },
    ];

    for (const a of actions) {
      if (!q || a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q)) {
        list.push({
          id: a.id,
          category: "Actions",
          title: a.title,
          subtitle: a.subtitle,
          icon: a.icon,
          action: a.action,
        });
      }
    }

    return list;
  }, [query, projects, theme, onClose, onOpenProject, onCreateProject, onOpenSourcesFinder, onOpenLiteratureGapMapper, onOpenCitationAudit, onOpenParaphraser, onOpenAiAccess, onOpenAskScholar, onToggleTheme]);

  // Keep selected index in bounds
  useEffect(() => {
    if (selectedIndex >= items.length) {
      setSelectedIndex(Math.max(0, items.length - 1));
    }
  }, [items.length, selectedIndex]);

  // Keyboard navigation
  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[selectedIndex]) {
        items[selectedIndex].action();
      }
    }
  }

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-24 p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-2xl bg-[color:var(--surface-raised)] border-0 shadow-2xl overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[80vh]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input Bar */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-0 bg-[color:var(--surface-inset)]">
          <Search className="w-5 h-5 text-neutral-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            aria-label="Search commands and projects"
            name="commandSearch"
            placeholder="Type a command or search projects..."
            className="prompt-bare-input w-full bg-transparent text-sm text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-500"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="w-7 h-7 flex items-center justify-center rounded-full hover:bg-neutral-200 dark:hover:bg-white/10 text-neutral-400 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="hidden sm:inline-block px-2 py-0.5 text-xs font-mono text-[color:var(--text-muted)] bg-[color:var(--surface-raised)] rounded border-0">
            ESC
          </kbd>
        </div>

        {/* Results List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 pb-6 scroll-pb-6 space-y-1 scholar-scrollbar">
          {items.length === 0 ? (
            <div className="py-10 text-center text-sm text-neutral-500">
              No matching commands or projects found for "{query}".
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={item.action}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition-all cursor-pointer ${
                    isSelected
                      ? "bg-neutral-100 dark:bg-white/10 text-neutral-900 dark:text-white shadow-2xs"
                      : "text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-white/5"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-neutral-200/50 dark:bg-white/5 flex items-center justify-center shrink-0">
                      {item.icon}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium truncate leading-tight">
                        {item.title}
                      </div>
                      {item.subtitle && (
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate mt-0.5">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.badge && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-neutral-200/60 dark:bg-white/10 font-medium text-neutral-600 dark:text-neutral-400">
                        {item.badge}
                      </span>
                    )}
                    {isSelected && (
                      <ArrowRight className="w-3.5 h-3.5 text-neutral-400 animate-in fade-in" />
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer Shortcut Hints */}
        <div className="px-4 py-2.5 border-t border-neutral-200 dark:border-white/10 bg-neutral-50/80 dark:bg-white/[0.02] flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 font-mono text-xs bg-neutral-200/60 dark:bg-white/10 rounded">↑</kbd>
              <kbd className="px-1.5 py-0.5 font-mono text-xs bg-neutral-200/60 dark:bg-white/10 rounded">↓</kbd>
              <span>to navigate</span>
            </span>
            <span className="flex items-center gap-1">
              <kbd className="px-1.5 py-0.5 font-mono text-xs bg-neutral-200/60 dark:bg-white/10 rounded">↵</kbd>
              <span>to select</span>
            </span>
          </div>
          <span>Ask Scholar Command</span>
        </div>
      </div>
    </div>
  );
}
