/**
 * The one workspace sidebar: the main screen (projects, Sources Finder, AI Access) and Presentation Studio both render
 * this component, so navigation, project rows, search and the account area cannot drift apart.
 */
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import {
  ChevronsLeft,
  Database,
  Map,
  ShieldCheck,
  FileText,
  FolderPlus,
  Lightbulb,
  MoreVertical,
  Moon,
  Pencil,
  Pin,
  Presentation,
  Search,
  Settings,
  Share2,
  Sliders,
  SquarePen,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import ScholarCoreLogo from "../ScholarCoreLogo";
import { useTheme } from "../../hooks/useTheme";

export interface ScholarSidebarProject {
  id: string;
  projectId?: string;
  title: string;
  type?: "document" | "presentation" | "research";
  isPinned?: boolean;
  /** A draft kept in this browser only, not yet saved to the server. */
  isDraft?: boolean;
}

export interface ScholarSidebarChat {
  id: string;
  title: string;
  updatedAt?: string;
  updatedAtIso?: string;
  promptCount?: number;
  mode?: string;
}

export type ScholarSidebarAction = "share" | "pin" | "rename" | "add-to-project" | "delete";

export interface ScholarSidebarProps {
  /** Wide screens: whether the sidebar takes its column. */
  isCollapsed?: boolean;
  /** Collapses the column (the « button). */
  onToggle?: () => void;
  /** Phones show the sidebar as a drawer over the page instead of a column. */
  isPhone?: boolean;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  asideRef?: Ref<HTMLElement>;
  activeItem?: string;
  /** Phones reach Sources Finder, AI and Ask from the bottom bar, so the drawer leaves them out. */
  hideNavLinks?: boolean;
  onHome?: () => void;
  onNewProject: () => void;
  onOpenSourcesFinder: () => void;
  onOpenLiteratureGapMapper?: () => void;
  onOpenCitationAudit?: () => void;
  onOpenAiAccess: () => void;
  onOpenSettings?: () => void;
  onOpenAskScholar: () => void;
  askScholarExpanded?: boolean;
  /** Enables ChatGPT-style Chats | Projects tab switcher and integrated chat history. */
  showTabs?: boolean;
  sidebarTab?: "chats" | "projects";
  onSidebarTabChange?: (tab: "chats" | "projects") => void;
  onNewChat?: () => void;
  chats?: ScholarSidebarChat[];
  activeChatId?: string;
  onSelectChat?: (chat: ScholarSidebarChat) => void;
  onDeleteChat?: (chat: ScholarSidebarChat) => void;
  /** The signed-in user's own projects. */
  projects?: ScholarSidebarProject[];
  /** The projects section (heading, search, list) is only shown to someone who can have projects. */
  showProjects?: boolean;
  /** Optional control rendered inline beside the Projects heading. */
  projectsHeaderAction?: ReactNode;
  /** True until the list has loaded, so it never reads "No projects yet" too early. */
  projectsLoading?: boolean;
  projectsNotice?: ReactNode;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onOpenCommandPalette?: () => void;
  onSelectProject: (project: ScholarSidebarProject) => void;
  /** Without this, rows have no delete or options buttons. */
  onProjectAction?: (action: ScholarSidebarAction, project: ScholarSidebarProject) => void;
  /** Bottom of the sidebar (the account menu). */
  footer?: ReactNode;
}

function getChatDateBucket(chat: ScholarSidebarChat): "Today" | "Yesterday" | "Previous 7 Days" | "Earlier" {
  const iso = chat.updatedAtIso;
  if (!iso) {
    const label = (chat.updatedAt || "").toLowerCase();
    if (!label || label.includes("just now") || label.includes("today") || /\b(am|pm)\b/i.test(label)) return "Today";
    if (label.includes("yesterday")) return "Yesterday";
    return "Previous 7 Days";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Today";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItem = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItem) / 86_400_000);
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays <= 7) return "Previous 7 Days";
  return "Earlier";
}

function groupChatsChronologically(chats: ScholarSidebarChat[]): Array<{ label: string; items: ScholarSidebarChat[] }> {
  const buckets: Record<"Today" | "Yesterday" | "Previous 7 Days" | "Earlier", ScholarSidebarChat[]> = {
    Today: [],
    Yesterday: [],
    "Previous 7 Days": [],
    Earlier: [],
  };
  for (const c of chats) {
    buckets[getChatDateBucket(c)].push(c);
  }
  return (["Today", "Yesterday", "Previous 7 Days", "Earlier"] as const)
    .filter((label) => buckets[label].length > 0)
    .map((label) => ({ label, items: buckets[label] }));
}

const navClass = (active: boolean) =>
  `flex items-center gap-3 px-3 py-2.5 md:py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer text-left w-full group ${
    active
      ? "bg-neutral-900/10 dark:bg-white/10 text-neutral-900 dark:text-neutral-100 font-semibold"
      : "hover:bg-neutral-900/5 dark:hover:bg-white/5 text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200"
  }`;

const navIcon = "h-4 w-4 text-neutral-500 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 flex-shrink-0";

const iconButton =
  "w-7 h-7 flex items-center justify-center rounded-md text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 hover:bg-neutral-900/10 dark:hover:bg-white/10 cursor-pointer flex-shrink-0";

// Row actions stay in the tab order and are shown on hover, keyboard focus and wherever there is no hover.
const rowActionReveal =
  "opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity";

const menuItem =
  "w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-900/5 dark:hover:bg-white/5 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer text-left";

export default function ScholarSidebar({
  isCollapsed = false,
  onToggle,
  isPhone = false,
  mobileOpen = false,
  onCloseMobile,
  asideRef,
  activeItem,
  hideNavLinks = false,
  onHome,
  onNewProject,
  onOpenSourcesFinder,
  onOpenLiteratureGapMapper,
  onOpenCitationAudit,
  onOpenAiAccess,
  onOpenSettings,
  onOpenAskScholar,
  askScholarExpanded,
  showTabs = false,
  sidebarTab,
  onSidebarTabChange,
  onNewChat,
  chats = [],
  activeChatId,
  onSelectChat,
  onDeleteChat,
  projects = [],
  showProjects = true,
  projectsHeaderAction,
  projectsLoading = false,
  projectsNotice,
  searchQuery,
  onSearchChange,
  onOpenCommandPalette,
  onSelectProject,
  onProjectAction,
  footer,
}: ScholarSidebarProps) {
  const { theme, toggleTheme } = useTheme();
  const [internalTab, setInternalTab] = useState<"chats" | "projects">("projects");
  const activeTab: "chats" | "projects" = showTabs ? (sidebarTab ?? internalTab) : "projects";
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const switchTab = (next: "chats" | "projects") => {
    setInternalTab(next);
    onSidebarTabChange?.(next);
  };

  useEffect(() => {
    if (!menuFor) return;
    const onPointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuFor(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuFor(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  const act = (action: ScholarSidebarAction, project: ScholarSidebarProject) => {
    setMenuFor(null);
    onProjectAction?.(action, project);
  };

  // Off-screen is not the same as unreachable: inert keeps Tab and screen readers out of a closed sidebar.
  const closed = isPhone ? !mobileOpen : isCollapsed;
  const normalizedChatQuery = chatSearchQuery.trim().toLowerCase();
  const filteredChats = normalizedChatQuery
    ? chats.filter((c) => c.title.toLowerCase().includes(normalizedChatQuery))
    : chats;
  const chatGroups = groupChatsChronologically(filteredChats);

  return (
    <aside
      ref={asideRef}
      inert={closed}
      data-testid="scholar-sidebar"
      aria-label="Workspace navigation"
      className={`fixed inset-y-0 left-0 z-50 ${isPhone ? "" : "md:relative md:z-30"} h-full flex flex-col justify-between border-r border-neutral-200 dark:border-white/10 bg-white dark:bg-ink-750 text-neutral-700 dark:text-neutral-300 flex-shrink-0 select-none transition-all duration-300 ease-in-out ${
        mobileOpen
          ? "translate-x-0 w-[260px] shadow-2xl"
          : `-translate-x-full ${isPhone ? "" : "md:translate-x-0"} ${isCollapsed ? "w-0 border-r-0 overflow-hidden" : "w-[260px]"}`
      }`}
    >
      <div className="flex flex-col flex-shrink-0 w-[260px]">
        <div className="px-4 pt-3.5 pb-2.5 flex items-center justify-between">
          <button
            type="button"
            onClick={onHome}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer transition-opacity duration-200 hover:opacity-75 text-left"
            title="Ask Scholar Workspace"
          >
            <span className="w-8 h-8 rounded-xl bg-[color:var(--accent-subtle)] border border-[color:var(--border-default)] text-[color:var(--text-primary)] flex items-center justify-center flex-shrink-0">
              <ScholarCoreLogo size="md" className="text-[color:var(--text-primary)]" />
            </span>
            <span className="flex flex-col min-w-0 justify-center">
              <span className="font-bold text-sm tracking-tight text-neutral-900 dark:text-neutral-100 leading-tight truncate">Ask Scholar</span>
              <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Workspace</span>
            </span>
          </button>

          {onToggle && !isPhone && (
            <button type="button" onClick={onToggle} className={`${iconButton} hidden md:flex`} title="Collapse sidebar" aria-label="Collapse sidebar" data-testid="collapse-sidebar-btn">
              <ChevronsLeft className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
          {onCloseMobile && (
            <button type="button" onClick={onCloseMobile} className={`${iconButton} ${isPhone ? "" : "md:hidden"}`} title="Close navigation" aria-label="Close navigation">
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {showTabs && (
          <div className="px-3 pb-2">
            <div
              role="tablist"
              aria-label="Sidebar mode"
              data-testid="sidebar-mode-tabs"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-neutral-100 dark:bg-white/5 border border-neutral-200/70 dark:border-white/10"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "chats"}
                onClick={() => switchTab("chats")}
                className={`py-1.5 px-2.5 rounded-lg text-xs transition-all cursor-pointer ${
                  activeTab === "chats"
                    ? "bg-white dark:bg-white/15 text-neutral-900 dark:text-white font-semibold shadow-2xs"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white font-medium"
                }`}
              >
                Ask
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "projects"}
                onClick={() => switchTab("projects")}
                className={`py-1.5 px-2.5 rounded-lg text-xs transition-all cursor-pointer ${
                  activeTab === "projects"
                    ? "bg-white dark:bg-white/15 text-neutral-900 dark:text-white font-semibold shadow-2xs"
                    : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white font-medium"
                }`}
              >
                Projects
              </button>
            </div>
          </div>
        )}

        <div className="px-3 pt-0.5 pb-1">
          {activeTab === "chats" ? (
            <button
              type="button"
              onClick={() => {
                if (onNewChat) onNewChat();
                else onOpenAskScholar();
              }}
              aria-label="New Ask"
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-900/5 dark:hover:bg-white/5 transition-colors cursor-pointer text-left"
            >
              <SquarePen className="w-4 h-4 text-neutral-500 flex-shrink-0" aria-hidden="true" />
              <span>New Ask</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onNewProject}
              aria-label="New Project"
              className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-900/5 dark:hover:bg-white/5 transition-colors cursor-pointer text-left"
            >
              <FolderPlus className="w-4 h-4 text-neutral-500 flex-shrink-0" aria-hidden="true" />
              <span>New Project</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-hidden px-3 flex flex-col w-[260px] min-h-0 antialiased">
        {!hideNavLinks && (
          <nav aria-label="Workspace" className="space-y-0.5">
            <button type="button" onClick={onOpenSourcesFinder} aria-label="Sources Finder" className={navClass(activeItem === "sources-finder")}>
              <Database className={navIcon} aria-hidden="true" />
              <span>Sources Finder</span>
            </button>
            {onOpenLiteratureGapMapper && (
              <button type="button" onClick={onOpenLiteratureGapMapper} aria-label="Literature and Gap Mapper" className={navClass(activeItem === "literature-gap-mapper")}>
                <Map className={navIcon} aria-hidden="true" />
                <span>Literature & Gap Mapper</span>
              </button>
            )}
            {onOpenCitationAudit && (
              <button type="button" onClick={onOpenCitationAudit} aria-label="Citation Audit and Auto-Cite" className={navClass(activeItem === "citation-audit")}>
                <ShieldCheck className={navIcon} aria-hidden="true" />
                <span>Citation Audit & Auto-Cite</span>
              </button>
            )}
            <button type="button" onClick={onOpenAiAccess} aria-label="Manage AI Access" className={navClass(activeItem === "ai-access")}>
              <Sliders className={navIcon} aria-hidden="true" />
              <span>AI Access</span>
            </button>
            {!showTabs && (
              <button type="button" onClick={onOpenAskScholar} aria-expanded={askScholarExpanded} className={navClass(Boolean(askScholarExpanded))}>
                <Lightbulb className={navIcon} aria-hidden="true" />
                <span>Ask Scholar</span>
              </button>
            )}
          </nav>
        )}

        {activeTab === "chats" ? (
          <div className="flex-1 overflow-hidden flex flex-col min-h-0 mt-3" data-testid="sidebar-chats-panel">
            <div className="relative mb-2.5 w-full h-9 flex-shrink-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-neutral-500 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                id="sidebar-chat-search"
                name="chatSearch"
                aria-label="Search Asks"
                placeholder="Search Asks..."
                value={chatSearchQuery}
                onChange={(e) => setChatSearchQuery(e.target.value)}
                className="w-full h-full bg-neutral-900/5 dark:bg-white/5 border border-neutral-200 dark:border-white/10 rounded-lg pl-9 pr-10 text-xs focus:outline-none focus:ring-2 focus:ring-neutral-400 dark:focus:ring-neutral-500 transition-all text-neutral-900 dark:text-neutral-200 placeholder-neutral-600 dark:placeholder-neutral-400"
              />
              {chatSearchQuery ? (
                <button type="button" onClick={() => setChatSearchQuery("")} aria-label="Clear Ask search" className={`${iconButton} absolute right-1.5 top-1/2 -translate-y-1/2`}>
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              ) : (
                onOpenCommandPalette &&
                !isPhone && (
                  <button
                    type="button"
                    onClick={onOpenCommandPalette}
                    data-compact="true"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 min-w-7 px-1.5 rounded bg-neutral-200/80 dark:bg-white/10 hover:bg-neutral-300 dark:hover:bg-white/20 text-xs font-mono font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                    title="Open Command Palette (⌘K)"
                  >
                    ⌘K
                  </button>
                )
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1 custom-scrollbar pb-3 min-h-0">
              {chatGroups.length === 0 ? (
                <p className="px-3 py-2 text-xs text-neutral-500 dark:text-neutral-400" data-testid="sidebar-no-chats">
                  {normalizedChatQuery ? (
                    <>
                      No matching chats.{" "}
                      <button type="button" onClick={() => setChatSearchQuery("")} className="underline font-semibold cursor-pointer">
                        Clear search
                      </button>
                    </>
                  ) : (
                    "No Asks yet. Start a conversation above."
                  )}
                </p>
              ) : (
                chatGroups.map((group) => (
                  <div key={group.label}>
                    <h2 className="text-xs font-medium text-neutral-500 dark:text-neutral-400 mb-1 px-2.5">{group.label}</h2>
                    <ul className="space-y-0.5">
                      {group.items.map((chat) => {
                        const isActive = Boolean(activeChatId && chat.id === activeChatId);
                        return (
                          <li key={chat.id} className="group/row">
                            <div
                              className={`flex items-center rounded-lg pr-1 text-[13px] transition-colors ${
                                isActive
                                  ? "bg-neutral-900/5 dark:bg-white/10 font-medium text-neutral-900 dark:text-white"
                                  : "text-neutral-600 dark:text-neutral-400 hover:bg-neutral-900/5 dark:hover:bg-white/5 hover:text-neutral-900 dark:hover:text-white"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => onSelectChat?.(chat)}
                                title={chat.title}
                                className="flex-1 min-w-0 flex items-center gap-2 pl-2.5 pr-1 py-2 text-left cursor-pointer rounded-lg"
                              >
                                <span className="truncate">{chat.title}</span>
                              </button>
                              {onDeleteChat && (
                                <button
                                  type="button"
                                  aria-label={`Delete conversation ${chat.title}`}
                                  title="Delete conversation"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteChat(chat);
                                  }}
                                  className={`${iconButton} ${rowActionReveal} hover:!text-red-600`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <>
            {projectsNotice}

            {showProjects && (
              <div className="flex-1 overflow-hidden flex flex-col min-h-0">
                <div className="px-3 flex items-center justify-between gap-2 flex-shrink-0">
                  <h2 className="text-xs font-semibold tracking-wider text-neutral-500 dark:text-neutral-400 uppercase mt-5 mb-2">Projects</h2>
                  {projectsHeaderAction && <div className="mt-5 mb-2">{projectsHeaderAction}</div>}
                </div>

                <div className="relative mb-2.5 w-full h-9 flex-shrink-0">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-neutral-500 pointer-events-none" aria-hidden="true" />
                  <input
                    type="search"
                    id="sidebar-project-search"
                    name="projectSearch"
                    aria-label="Search projects"
                    placeholder="Search projects..."
                    value={searchQuery}
                    onChange={(e) => onSearchChange(e.target.value)}
                    className="w-full h-full bg-neutral-900/5 dark:bg-white/5 border border-neutral-200 dark:border-white/10 rounded-lg pl-9 pr-10 text-xs focus:outline-none focus:ring-2 focus:ring-neutral-400 dark:focus:ring-neutral-500 transition-all text-neutral-900 dark:text-neutral-200 placeholder-neutral-600 dark:placeholder-neutral-400"
                  />
                  {searchQuery ? (
                    <button type="button" onClick={() => onSearchChange("")} aria-label="Clear project search" className={`${iconButton} absolute right-1.5 top-1/2 -translate-y-1/2`}>
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  ) : (
                    onOpenCommandPalette &&
                    !isPhone && (
                      <button
                        type="button"
                        onClick={onOpenCommandPalette}
                        data-compact="true"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 h-6 min-w-7 px-1.5 rounded bg-neutral-200/80 dark:bg-white/10 hover:bg-neutral-300 dark:hover:bg-white/20 text-xs font-mono font-semibold text-neutral-700 dark:text-neutral-200 cursor-pointer"
                        title="Open Command Palette (⌘K)"
                      >
                        ⌘K
                      </button>
                    )
                  )}
                </div>

                <ul className="flex-1 overflow-y-auto space-y-1 pr-2 custom-scrollbar pb-3 min-h-0">
              {projects.length === 0 && (
                <li className="px-3 py-2 text-xs text-neutral-600 dark:text-neutral-400" data-testid="sidebar-no-projects">
                  {projectsLoading ? (
                    "Loading projects…"
                  ) : searchQuery.trim() ? (
                    <>
                      No matching projects.{" "}
                      <button type="button" onClick={() => onSearchChange("")} className="underline font-semibold cursor-pointer">
                        Clear search
                      </button>
                    </>
                  ) : (
                    "No projects yet"
                  )}
                </li>
              )}
              {projects.map((project, index) => {
                const isMenuOpen = menuFor === project.id;
                const nearBottom = index >= Math.max(projects.length - 2, 2);
                const Icon = project.type === "presentation" ? Presentation : FileText;
                return (
                  <li key={project.id} className="relative group/row">
                    <div className="group flex items-center rounded-lg pr-1 hover:bg-neutral-900/5 dark:hover:bg-white/5 text-[13px] font-medium text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white transition-colors duration-200">
                      <button type="button" onClick={() => onSelectProject(project)} className="flex-1 min-w-0 flex items-center gap-2 pl-3 pr-1 py-2 text-left cursor-pointer rounded-lg" title={project.title}>
                        <Icon className="w-3.5 h-3.5 text-neutral-500 group-hover:text-neutral-300 transition-colors duration-200 flex-shrink-0" aria-hidden="true" />
                        {project.isPinned && <Pin className="w-3 h-3 text-amber-600 rotate-45 flex-shrink-0" aria-hidden="true" />}
                        <span className="truncate">{project.title}</span>
                        {project.isDraft && (
                          <span className="flex-shrink-0 px-1.5 py-px rounded bg-neutral-200/80 dark:bg-white/10 text-[10px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300" aria-label="Draft (kept in this browser, not yet saved)">Draft</span>
                        )}
                      </button>
                      {onProjectAction && (
                        <span className={`flex items-center gap-0.5 flex-shrink-0 ${rowActionReveal} ${isMenuOpen ? "!opacity-100" : ""}`}>
                          <button type="button" aria-label="More options" aria-expanded={isMenuOpen} onClick={() => setMenuFor(isMenuOpen ? null : project.id)} className={iconButton}>
                            <MoreVertical className="w-4 h-4" aria-hidden="true" />
                          </button>
                        </span>
                      )}
                    </div>
                    {isMenuOpen && (
                      <div
                        ref={menuRef}
                        className={`absolute ${nearBottom ? "bottom-full mb-1" : "top-full mt-1"} right-0 z-50 shadow-xl rounded-xl bg-white dark:bg-ink-750 border border-neutral-200 dark:border-white/10 p-1 min-w-[180px] animate-in fade-in duration-150`}
                      >
                        <button type="button" onClick={() => act("share", project)} className={menuItem}>
                          <Share2 className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span>Share</span>
                        </button>
                        <button type="button" onClick={() => act("pin", project)} className={menuItem}>
                          <Pin className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span>{project.isPinned ? "Unpin" : "Pin"}</span>
                        </button>
                        <button type="button" onClick={() => act("rename", project)} className={menuItem}>
                          <Pencil className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span>Rename</span>
                        </button>
                        <button type="button" onClick={() => act("add-to-project", project)} className={menuItem}>
                          <FolderPlus className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span>Add to Project</span>
                        </button>
                        <button type="button" onClick={() => act("delete", project)} className={`${menuItem} !text-red-600 hover:bg-red-500/10`}>
                          <Trash2 className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
            )}
          </>
        )}
      </div>

      <div className="flex-shrink-0 px-3 py-2.5 border-t border-neutral-200 dark:border-white/10 flex items-center justify-between gap-1.5 w-[260px] bg-white dark:bg-ink-750">
        <div className="min-w-0 flex-1">{footer}</div>
        <div className="flex items-center gap-0.5 flex-shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            className={iconButton}
            aria-label="Toggle theme"
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          >
            <span className="block w-4 h-4 transition-transform duration-200 rotate-0 dark:-rotate-90">
              {theme === "dark" ? <Sun className="w-4 h-4 text-amber-400" aria-hidden="true" /> : <Moon className="w-4 h-4" aria-hidden="true" />}
            </span>
          </button>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className={iconButton}
              aria-label="Settings"
              title="Settings"
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
