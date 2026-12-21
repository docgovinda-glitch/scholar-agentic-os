import { browserCompleter } from "./ai/completer";
import { applyScholarGuardrails } from "../shared/scholarGuardrails";
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  createProject,
  listOutputTypes,
  listProjects,
  deleteProject,
  saveIntakeAnswers,
  executeAgenticQuery,
  fetchAskSearchPlan,
  fetchDeepResearchPlan,
  getAiOperationalStatus,
  isImageFile,
  parseFileForAgent,
  type AiOperationalStatus,
  type AgenticQueryResponse,
  type ResearchStageTelemetry,
} from "./api";
import { addManualSource, addClaim, bindEvidence } from "./api/claimEvidenceApi";
import { buildWorkspaceHandoff } from "../domain/handoff/workspaceHandoff";
import {
  loadLocalAskScholarThreads,
  saveLocalAskScholarThreads,
  mergeAskScholarThreads,
  fetchAskScholarThreadSyncFromServer,
  fetchAskScholarThreadFromServer,
  syncAskScholarThreadsToServer,
  deleteAskScholarThreadOnServer,
  mergeThreadFiles,
  type AskScholarAttachedFile,
  type AskScholarConversationThread,
} from "../services/askScholarThreadSync";
import {
  isDuplicateProjectTitle,
  getNextUntitledProjectTitle,
  findReusableEmptyProject,
  isBlankProject,
  getProjectDisplayName,
  matchesProjectSearch,
} from "./projectNaming";
import { markProjectDeleted, normalizeProjectList, readDeletedProjectIds, unmarkProjectDeleted, withoutDeletedProjects } from "./sidebarProjects";
import { researchProjectUrl } from "./researchTools/researchProjectStore.ts";
import {
  deleteEphemeralProject,
  isEphemeralProject,
  listEphemeralProjects,
  updateEphemeralProject,
  type EphemeralProject,
} from "./ephemeralProjectStore";
import { syncKeysWithAccount } from "./aiAccess/accountKeys";
import { syncActiveSessionToRegistry } from "../services/auth/multiAccountService";
import type { OutputTypeSummary, ProjectView } from "./types";
import ScholarCoreLogo from "../components/ScholarCoreLogo";
import ScholarSidebar, { type ScholarSidebarAction, type ScholarSidebarChat, type ScholarSidebarProject } from "../components/navigation/ScholarSidebar";
import { applyTheme, useTheme } from "../hooks/useTheme";
import { showAppToast, requestAppPrompt } from "../components/ui/FeedbackSystem";
import UserAccountMenu from "./components/UserAccountMenu";
import EmbeddedAuthModal from "./auth/EmbeddedAuthModal";
// Heavy screens that are not part of the first paint of the landing page.
const AiAccessPage = lazy(() => import("./aiAccess/AiAccessPage"));
import type { SectionId } from "./aiAccess/AiAccessPage";
import { CommandPalette } from "./components/CommandPalette";
import {
  Plus,
  ArrowRight,
  ArrowDown,
  ChevronLeft,
  X,
  Lightbulb,
  Pencil,
  FileText,
  Loader2,
  Copy,
  PanelLeftOpen,
  Search,
  Laptop,
} from "lucide-react";
import LiteratureDiscoveryWorkspace from "./discovery/LiteratureDiscoveryWorkspace";
import LiveResearchTrajectoryVisualizer from "./components/LiveResearchTrajectoryVisualizer";
import { ResearchActivityFeed, type ResearchActivityItem } from "./ask/ResearchActivityFeed";
import { ResearchReportHeader } from "./ask/ResearchReportHeader";
import { type CitationGraphNode } from "../services/discovery/snowballSamplingService";
import { AnswerReviewPanel } from "./AnswerReviewPanel";
import { SourcesPanel } from "./ask/SourcesPanel";
import { IncompleteAnswerBanner } from "./IncompleteAnswerBanner";
import { buildAnswerTelemetry } from "../domain/ask/answerTelemetry";
import { aiRequestParts, requestNextModelOnce } from "./ai/keyring";
import { DEFAULT_SCHOLAR_FILTERS, type ScholarFilters } from "../domain/ask/scholarFilters";
import { selectionFrom, setChoice as setSourceChoice, type PreviewSource } from "../domain/ask/sourceSelection";
import { assessDeepResearchModel } from "../domain/ask/modelFitness";
import { cleanVenue, normalizeAuthorList } from "../shared/authorNames";
import { getCloudProvider } from "../config/providerCatalog";
import { useVisualViewport, visualViewportShellStyle } from "../hooks/useVisualViewport";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import { useBackToClose } from "../hooks/useBackToClose";
import { useDeviceClass } from "../hooks/useDeviceClass";
import {
  askFailureMessage,
  countCitedSources,
  liveSourcesAsCitations,
} from "./dashboard/askScholarAnswer";
import { loadUserAiSettings } from "../services/userAiSettings";
import { type PromptMode } from "./PromptBarActionMenu";
import { AskPromptBox } from "./ask/AskPromptBox";
import { ASK_BASE_IDENTITY, buildAskGeneralPrompt, platformFactsFor } from "../shared/askPrompts";
import { askNeedsSearchPlan, decideAskMode, isGreeting, isTimeSensitiveQuery } from "../shared/askRouting";
import { MAX_TURNS, withConversation } from "../shared/askConversation";
import { withTimeout } from "../shared/abortSignal";
import {
  ASK_SCHOLAR_CITATION_STYLES,
  stripRawReferencesSection,
  type AskCitationStyleId,
} from "./scholarCitationEngine";
import {
  buildRetrievalQuery,
  executeLiveSearch,
  onLiveSearchProgress,
  injectLiveGroundingToSystemPrompt,
  type LiveSearchResult,
} from "../services/liveSearchService";
import CitationStylePicker from "./components/CitationStylePicker";
import LiveSourcesDrawer from "./components/LiveSourcesDrawer";
import {
  classifyResearchPrompt,
  loadAskScholarSettings,
  saveAskScholarSettings,
  type AskScholarUserSettings,
} from "../config/askScholarConfig";
import {
  verifySourceToCSLItem,
  type ExcludedSourceRecord,
  type CSLItem,
} from "../citation_compliance/cslEngine";
import { SourceTransparencyPanel } from "./components/SourceTransparencyPanel";
import { PostResponseActionBar } from "./components/PostResponseActionBar";
import {
  DeepResearchWorkflowCard,
} from "./components/DeepResearchWorkflowCard";
import { AiModelSwitcher } from "./ai/AiModelSwitcher";
import { creditsAllowanceFor, formatCredits, liveCredits, useScholarCredits } from "./ai/liveCredits";
import { WORKSPACE_LABEL, type WorkspaceId } from "./ai/modelChoices";

import {
  type Attachment,
  type AgentAttachmentItem,
  type AssistantAction,
  type WebsiteAssistantMessage,
  type WebsiteCitationItem,
  type DashboardView,
  FORMAT_TILES,
  isCreatableFormat,
  workspaceTileRoute,
  STAGE_BREAKDOWNS,
  WEBSITE_ASSISTANT_FAQS,
  getFormatTileTheme,
  CodeBlockWithCopy,
  InlineCitationBadge,
  renderFormattedGuideText,
  FormatIcon,
  ChooseOutputType,
  extractSeedClaimsFromSynthesis,
} from "./dashboard";

export {
  type Attachment,
  type AgentAttachmentItem,
  type AssistantAction,
  type WebsiteAssistantMessage,
  type WebsiteCitationItem,
  type DashboardView,
  FORMAT_TILES,
  STAGE_BREAKDOWNS,
  WEBSITE_ASSISTANT_FAQS,
  getFormatTileTheme,
  CodeBlockWithCopy,
  InlineCitationBadge,
  renderFormattedGuideText,
  FormatIcon,
  ChooseOutputType,
};

/**
 * Desk's entry surface: the signed-in user's own projects — transformed into
 * the ASK SCHOLAR Research Command Center.
 */
/** Shown while a lazily loaded full-page screen (AI Access) downloads. */
function LazyScreenFallback() {
  return (
    <div role="status" aria-live="polite" className="flex-1 flex items-center justify-center py-16 text-sm text-neutral-600 dark:text-neutral-400">
      <span className="w-4 h-4 mr-2 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
      Loading…
    </div>
  );
}


/** How long the plan step may wait before the researcher's own question stands in for it. */
export const DEEP_RESEARCH_PLAN_TIMEOUT_MS = 20_000;

/** The message that proposes a Deep Research plan (the report is a separate message). */
function isResearchPlanMessage(msg: { id: string }): boolean {
  return msg.id.startsWith("assistant-plan-");
}

/** A Deep Research plan, waiting, running or done: not an answer, so it gets no answer actions. */
function isPendingResearchPlan(msg: { id: string; deepResearchState?: { phase?: string } }): boolean {
  return isResearchPlanMessage(msg) || Boolean(msg.deepResearchState && msg.deepResearchState.phase !== "report_ready");
}

export default function ProjectListScreen({
  onOpen,
  userEmail = null,
  userId = null,
  onOpenAccountSettings,
  onOpenAiAccess,
  showWelcome,
  onWelcomeSeen,
  sessionPending = false,
  initialView = "projects",
  aiAccessSection,
  onAiAccessSectionChange,
  aiAccessProvider,
  aiAccessWorkspace,
  onBackToWorkspace,
  onChangeModel,
}: {
  onOpen: (projectId: string) => void;
  userEmail: string | null;
  userId?: string | null;
  onOpenAccountSettings?: () => void;
  /** Opens AI Access; the connection to expand travels with it when a header pill sent the person. */
  onOpenAiAccess?: (providerId?: string) => void;
  showWelcome?: boolean;
  onWelcomeSeen?: () => void;
  /** Who is signed in is still being resolved: say "loading", never "sign in". */
  sessionPending?: boolean;
  initialView?: DashboardView;
  aiAccessSection?: SectionId;
  onAiAccessSectionChange?: (next: SectionId) => void;
  /** Connection to expand on arrival in AI Access. */
  aiAccessProvider?: string;
  /** The workspace that linked to AI Access: its model recommendation is marked there. */
  aiAccessWorkspace?: WorkspaceId;
  /** Returns to the page AI Access was opened from, when its address said where that was. */
  onBackToWorkspace?: () => void;
  /** The model pill: opens AI Access at the answering connection, for THIS workspace. */
  onChangeModel?: (providerId?: string) => void;
}) {
  const [activeView, setActiveView] = useState<DashboardView>(() => initialView ?? "projects");
  const homeCarouselRef = useRef<HTMLDivElement | null>(null);
  const [homeCarouselIndex, setHomeCarouselIndex] = useState(0);
  const [homeCarouselPageSize, setHomeCarouselPageSize] = useState(3);
  const HOME_CARD_GAP_PX = 20;

  const scrollHomeCarouselTo = useCallback((index: number) => {
    const track = homeCarouselRef.current;
    if (!track) return;
    const clamped = Math.max(0, Math.min(index, FORMAT_TILES.length - 1));
    const card = track.children[clamped] as HTMLElement | undefined;
    if (!card) return;
    track.scrollTo({ left: card.offsetLeft, behavior: "smooth" });
  }, []);

  const handleHomeCarouselScroll = useCallback(() => {
    const track = homeCarouselRef.current;
    if (!track || track.clientWidth === 0) return;
    const first = track.children[0] as HTMLElement | undefined;
    if (!first) return;
    const step = first.offsetWidth + HOME_CARD_GAP_PX;
    if (step <= 0) return;
    setHomeCarouselPageSize(Math.max(1, Math.floor((track.clientWidth + HOME_CARD_GAP_PX) / step)));
    const maxScroll = track.scrollWidth - track.clientWidth;
    const reachedEnd = maxScroll > 0 && track.scrollLeft >= maxScroll - 2;
    const nearest = Math.round(track.scrollLeft / step);
    setHomeCarouselIndex(
      reachedEnd ? FORMAT_TILES.length - 1 : Math.max(0, Math.min(nearest, FORMAT_TILES.length - 1)),
    );
  }, []);

  useEffect(() => {
    handleHomeCarouselScroll();
    window.addEventListener("resize", handleHomeCarouselScroll);
    return () => window.removeEventListener("resize", handleHomeCarouselScroll);
  }, [handleHomeCarouselScroll]);

  const homePageCount = Math.max(1, Math.ceil(FORMAT_TILES.length / Math.max(1, homeCarouselPageSize)));
  const homeActivePage = Math.min(homePageCount - 1, Math.floor(homeCarouselIndex / Math.max(1, homeCarouselPageSize)));
  const scrollHomeCarouselToPage = useCallback(
    (page: number) => scrollHomeCarouselTo(Math.min(FORMAT_TILES.length - 1, page * homeCarouselPageSize)),
    [scrollHomeCarouselTo, homeCarouselPageSize],
  );
  /** The model pill's destination: AI Access at this connection, unless a host wires its own. */
  const openModelSettings = (providerId?: string) => {
    if (onChangeModel) onChangeModel(providerId);
    else if (onOpenAiAccess) onOpenAiAccess(providerId);
    else setActiveView("ai-access");
  };
  const [isMounted, setIsMounted] = useState<boolean>(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    if (initialView) {
      setActiveView(initialView);
    }
  }, [initialView]);

  // Core Workspace State (Initialized at the top of component)
  const [creating, setCreating] = useState(false);
  const [creatingFormatId, setCreatingFormatId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // In-Page Auth Modal State & Handlers
  const location = useLocation();
  const navigate = useNavigate();
  // Phones: /projects is the project list; /projects?tab=ask is the Ask Scholar home. The address carries the tab,
  // so it survives a visit to AI Access and the Back button.
  const phoneProjectsOpen =
    location.pathname === "/projects" && new URLSearchParams(location.search).get("tab") !== "ask" && !showWelcome;
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<"signin" | "signup">("signin");
  const [authModalMessage, setAuthModalMessage] = useState<string | undefined>(undefined);
  const [pendingFormatId, setPendingFormatId] = useState<string | undefined>(undefined);

  const openAuth = useCallback((mode: "signin" | "signup" = "signin", message?: string, formatId?: string) => {
    setAuthModalMode(mode);
    setAuthModalMessage(message);
    setPendingFormatId(formatId);
    setAuthModalOpen(true);
  }, []);

  const closeAuth = useCallback(() => {
    setAuthModalOpen(false);
    setAuthModalMessage(undefined);
    setPendingFormatId(undefined);
    if (location.pathname === "/signin" || location.pathname === "/signup" || location.search.includes("auth=")) {
      navigate("/projects", { replace: true });
    }
  }, [location.pathname, location.search, navigate]);

  const handleCloseCentralView = useCallback(() => {
    if (location.pathname !== "/projects") {
      navigate("/projects");
    }
    setActiveView("projects");
  }, [location.pathname, navigate]);

  const [projects, setProjects] = useState<ProjectView[] | null>(null);
  // Drafts kept in this browser (ephemeral store), listed beside the server projects so
  // an interrupted start is visible instead of quietly evaporating.
  const [draftProjects, setDraftProjects] = useState<EphemeralProject[]>([]);
  // A failed list load is shown as an error, never as "no projects" (B7).
  const [projectsLoadError, setProjectsLoadError] = useState<string | null>(null);
  const [projectsLoadNeedsSignIn, setProjectsLoadNeedsSignIn] = useState(false);
  // Ids deleted in this tab (shared with every other project list through sidebarProjects),
  // so a fast reload or navigation cannot resurrect a deleted project.
  const deletedProjectIdsRef = useRef<Set<string>>(readDeletedProjectIds());

  const markProjectAsDeleted = useCallback((id: string) => {
    markProjectDeleted(id);
    deletedProjectIdsRef.current = readDeletedProjectIds();
  }, []);

  const unmarkProjectAsDeleted = useCallback((id: string) => {
    unmarkProjectDeleted(id);
    deletedProjectIdsRef.current = readDeletedProjectIds();
  }, []);

  const isCreatingRef = useRef(false);

  const handleCreate = useCallback(async (outputTypeId: string) => {
    if (!userEmail) {
      const tile = FORMAT_TILES.find((t) => t.id === outputTypeId);
      openAuth("signup", `Sign in or create an account to initialize your ${tile?.label || "research"} workspace.`, outputTypeId);
      return;
    }
    const workspaceRoute = workspaceTileRoute(outputTypeId);
    if (workspaceRoute) {
      navigate(workspaceRoute);
      return;
    }
    if (creating || isCreatingRef.current) return;

    // Check if an existing zero-content draft of this format exists to reuse and prevent project bloat
    const reusable = findReusableEmptyProject(projects || [], outputTypeId);
    if (reusable && reusable.projectId) {
      onOpen(reusable.projectId);
      return;
    }

    // Also check session storage for any untouched empty project stub generated in this session
    try {
      const sessionEmptyId = sessionStorage.getItem("scholar_session_empty_project_id");
      if (sessionEmptyId) {
        const found = projects?.find((p) => p.projectId === sessionEmptyId && (!outputTypeId || p.outputTypeId === outputTypeId));
        if (found && isBlankProject(found)) {
          onOpen(found.projectId);
          return;
        }
      }
    } catch {
      // ignore
    }

    isCreatingRef.current = true;
    setCreating(true);
    setCreatingFormatId(outputTypeId);
    setError(null);
    try {
      const project = await createProject(outputTypeId);
      // Auto-assign unique default project title (Untitled Project, Untitled Project 1, ...)
      const defaultTitle = getNextUntitledProjectTitle(projects || []);
      await Promise.resolve(saveIntakeAnswers(project.projectId, { title: defaultTitle })).catch(() => { });

      if (project.answers) {
        project.answers.title = defaultTitle;
      } else {
        project.answers = { title: defaultTitle };
      }

      try {
        sessionStorage.setItem("scholar_session_empty_project_id", project.projectId);
      } catch {
        // ignore
      }

      onOpen(project.projectId);
    } catch (e) {
      setError((e as Error).message);
      setCreating(false);
      setCreatingFormatId(null);
    } finally {
      isCreatingRef.current = false;
    }
  }, [userEmail, creating, openAuth, onOpen, projects, navigate]);

  const [types, setTypes] = useState<OutputTypeSummary[] | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [welcomeVisible, setWelcomeVisible] = useState(() => showWelcome ?? false);
  const [searchQuery, setSearchQuery] = useState("");
  // Below 1024px the permanent 260px sidebar leaves too little room for the page (tablet portrait), so start collapsed.
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => typeof window === "undefined" || window.innerWidth >= 1024);
  const [isAiSidebarOpen, setIsAiSidebarOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Phones get an Ask-first home: Ask Scholar at the top, compact workspace
  // tiles below, and a bottom bar for the main places.
  const { isMobile: isPhone } = useDeviceClass();
  // Keyboard-aware sizing on phones (iOS keeps 100dvh when the keyboard opens).
  // `height` is the visible area; `offsetTop` is how far the phone panned the page
  // up to reveal the composer, so the shell is moved down by it instead of only
  // being shortened — otherwise the composer floats with an empty strip below.
  const { height: visualViewportHeight, offsetTop: visualViewportOffset, keyboardOpen } = useVisualViewport(isPhone);
  // The home-indicator strip is under the keyboard while it is open, so its padding
  // must not be kept: it would hold the composer off the keyboard with a visible gap.
  const composerBottomPad = keyboardOpen ? "pb-2" : "pb-[max(0.75rem,env(safe-area-inset-bottom))]";
  const drawerRef = useRef<HTMLElement | null>(null);

  // Phone: Back closes the chat / drawer instead of leaving the app.
  useBackToClose(isAiSidebarOpen && isPhone, () => setIsAiSidebarOpen(false), isPhone);
  useBackToClose(mobileMenuOpen && isPhone, () => setMobileMenuOpen(false), isPhone);

  // Phone drawer: Escape closes it, focus moves in on open and returns on close.
  useEffect(() => {
    if (!isPhone || !mobileMenuOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const t = window.setTimeout(() => {
      drawerRef.current?.querySelector<HTMLElement>('a[href], button:not([disabled])')?.focus();
    }, 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("keydown", onKey);
      if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
  }, [isPhone, mobileMenuOpen]);

  // Command Palette & Resizable Assistant Split-Pane States
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [aiSidebarWidth, setAiSidebarWidth] = useState<number>(760);
  const [isResizingAiSidebar, setIsResizingAiSidebar] = useState<boolean>(false);

  // Citation graph (Literature Discovery), opened over the chat for a set of sources.
  const [isDiscoveryOpen, setIsDiscoveryOpen] = useState(false);
  const [discoverySeeds, setDiscoverySeeds] = useState<Array<Partial<CitationGraphNode> & { title: string }>>([]);

  const handleOpenLiteratureDiscovery = useCallback((seeds: Array<Partial<CitationGraphNode> & { title: string }>) => {
    setDiscoverySeeds(seeds);
    setIsDiscoveryOpen(true);
  }, []);

  const handleCloseDiscovery = useCallback(() => {
    setIsDiscoveryOpen(false);
  }, []);

  const handleFocusCitationInGraph = useCallback((cite: WebsiteCitationItem) => {
    const seed = {
      title: cite.title || "External Source",
      authors: cite.authors || (cite.author ? [cite.author] : []),
      year: typeof cite.year === "number" ? cite.year : parseInt(String(cite.year || ""), 10) || undefined,
      journal: cite.journal || cite.venue,
      doi: cite.doi,
      url: cite.url,
      abstract: cite.evidenceSnippet || cite.snippet || cite.mainFinding,
    };
    handleOpenLiteratureDiscovery([seed]);
    showAppToast(`Focusing "${seed.title}" in Literature Discovery Graph.`, "info", 2000);
  }, [handleOpenLiteratureDiscovery, showAppToast]);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const auth = params.get("auth");
    if (location.pathname === "/signin" || auth === "signin" || location.search.includes("login")) {
      openAuth("signin");
    } else if (location.pathname === "/signup" || auth === "signup") {
      openAuth("signup");
    }
  }, [location.pathname, location.search, openAuth]);

  const { theme, toggleTheme } = useTheme();
  useEffect(() => applyTheme(theme), [theme]);

  useEffect(() => {
    if (showWelcome) onWelcomeSeen?.();
  }, []);

  // Global keyboard shortcut (⌘K / Ctrl+K) to toggle Command Palette
  useEffect(() => {
    function handleGlobalKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, []);

  // Close mobile navigation drawer on Escape key
  useEffect(() => {
    if (!mobileMenuOpen) return;
    function handleMobileEscape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMobileMenuOpen(false);
      }
    }
    window.addEventListener("keydown", handleMobileEscape);
    return () => window.removeEventListener("keydown", handleMobileEscape);
  }, [mobileMenuOpen]);

  // Split-panel mouse drag resizing for AI assistant drawer
  useEffect(() => {
    if (!isResizingAiSidebar) return;
    const handleMouseMove = (e: MouseEvent) => {
      const newWidth = window.innerWidth - e.clientX;
      if (newWidth >= 380 && newWidth <= 960) {
        setAiSidebarWidth(newWidth);
      }
    };
    const handleMouseUp = () => {
      setIsResizingAiSidebar(false);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isResizingAiSidebar]);

  const [pinnedRecentIds, setPinnedRecentIds] = useState<string[]>([]);

  const recentProjectsList = useMemo(() => {
    if (!userEmail || !projects) {
      return [];
    }

    // Browser-local drafts first (they are the freshest starts), then the server list.
    const drafts = withoutDeletedProjects(draftProjects, deletedProjectIdsRef.current);
    const combined = [...drafts, ...projects];
    let filtered = combined;
    if (searchQuery.trim()) {
      filtered = combined.filter((p) => matchesProjectSearch(p, searchQuery, combined));
    }

    return normalizeProjectList(filtered, {
      deletedIds: deletedProjectIdsRef.current,
      pinnedIds: pinnedRecentIds,
      contextProjects: combined,
    }).map(({ id, projectId, title, project }) => ({
      id,
      projectId,
      title,
      outputTypeId: project.outputTypeId,
      isDraft: projectId.startsWith("draft-"),
    }));
  }, [userEmail, projects, draftProjects, searchQuery, pinnedRecentIds]);

  const [activeProviderLabel, setActiveProviderLabel] = useState<string>("Ready");

  useEffect(() => {
    if (!userEmail) {
      setActiveProviderLabel("Guest");
      return;
    }
    void loadUserAiSettings()
      .then((settings) => {
        const spec = getCloudProvider(settings.provider);
        setActiveProviderLabel(spec?.name || settings.provider || "BYOK");
      })
      .catch(() => {
        setActiveProviderLabel("BYOK");
      });
  }, [userEmail]);

  const load = useCallback(() => {
    setError(null);
    setDraftProjects(withoutDeletedProjects(listEphemeralProjects(), deletedProjectIdsRef.current));
    setProjectsLoadError(null);
    setProjectsLoadNeedsSignIn(false);
    // The local-development stand-in user has no server session, so there is
    // nothing to load and no "session has ended" to report.
    if (!userEmail || userId === "localhost-dev") {
      setProjects([]);
      return;
    }
    listProjects()
      .then((r) => {
        setProjects(withoutDeletedProjects(r.items || [], deletedProjectIdsRef.current));
      })
      .catch((e: unknown) => {
        // Keep whatever is already listed; say why the refresh failed. (Matched by name: the
        // class is not importable from every mocked api module.)
        const sessionEnded = (e as { name?: string } | null)?.name === "UnauthenticatedError";
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        setProjectsLoadNeedsSignIn(sessionEnded);
        setProjectsLoadError(
          sessionEnded
            ? "Your session has ended. Sign in again to see your projects."
            : offline
              ? "You're offline. Reconnect to load your projects."
              : "Couldn't load your projects. Check your connection and try again."
        );
      });
  }, [userEmail, userId]);


  useEffect(() => {
    load();
    syncActiveSessionToRegistry();
  }, [load]);

  /**
   * Opens a project where it lives: a research-tools project (Sources Finder,
   * Literature & Gap Mapper) reopens its own workspace with its saved state;
   * every other project opens the writing workspace.
   */
  const openProjectOrWorkspace = useCallback(
    (projectId: string) => {
      const project = [...(draftProjects || []), ...(projects || [])].find((p) => p.projectId === projectId);
      const route = project ? researchProjectUrl(project.outputTypeId ?? "", projectId) : null;
      if (route) navigate(route);
      else onOpen(projectId);
    },
    [draftProjects, projects, navigate, onOpen],
  );

  // Coming back from a workspace may have migrated or deleted a draft; re-read the browser's drafts.
  useEffect(() => {
    const refreshDrafts = () => setDraftProjects(withoutDeletedProjects(listEphemeralProjects(), deletedProjectIdsRef.current));
    window.addEventListener("focus", refreshDrafts);
    return () => window.removeEventListener("focus", refreshDrafts);
  }, []);

  // Load output types lazily when user clicks New Project
  useEffect(() => {
    if (!choosing || types !== null) return;
    let active = true;
    listOutputTypes()
      .then((r) => {
        if (active) setTypes(r.items);
      })
      .catch(() => {
        if (active) {
          setTypes(
            FORMAT_TILES.map((t) => ({
              id: t.id,
              label: t.label,
              aliases: [],
              family: "publication",
              academicLevels: [],
              typicalDisciplines: [],
              available: true,
            }))
          );
        }
      });
    return () => {
      active = false;
    };
  }, [choosing, types]);


  // Main Dashboard Prompt Bar State
  const [mainPromptInput, setMainPromptInput] = useState("");
  const [mainAttachments, setMainAttachments] = useState<AgentAttachmentItem[]>([]);
  const [isMainUploadingAttachment, setIsMainUploadingAttachment] = useState<boolean>(false);
  const [mainAiMode, setMainAiMode] = useState<PromptMode>("auto");
  const guideTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Sidebar Chat / Website Assistant State
  const [guideInput, setGuideInput] = useState("");
  const [sidebarAttachments, setSidebarAttachments] = useState<AgentAttachmentItem[]>([]);
  const [isSidebarUploadingAttachment, setIsSidebarUploadingAttachment] = useState<boolean>(false);
  const [sidebarAiMode, setSidebarAiMode] = useState<PromptMode>("auto");
  const [askFilters, setAskFilters] = useState<ScholarFilters>(DEFAULT_SCHOLAR_FILTERS);
  const [askUserSettings, setAskUserSettings] = useState<AskScholarUserSettings>(() =>
    loadAskScholarSettings()
  );
  const [askCitationStyle, setAskCitationStyle] = useState<AskCitationStyleId>(() => {
    const saved = loadAskScholarSettings().preferredCitationStyle;
    return ASK_SCHOLAR_CITATION_STYLES.some((st) => st.id === saved) ? (saved as AskCitationStyleId) : "apa";
  });
  const [guideMessages, setGuideMessages] = useState<WebsiteAssistantMessage[]>([]);
  const [isGuideThinking, setIsGuideThinking] = useState(false);
  const [streamingGuideText, setStreamingGuideText] = useState("");
  const askAbortRef = useRef<boolean>(false);
  const askAbortControllerRef = useRef<AbortController | null>(null);
  const planAbortControllerRef = useRef<AbortController | null>(null);
  const [activeResearchStage, setActiveResearchStage] = useState<ResearchStageTelemetry | null>(null);
  /** Deep Research's live feed for the answer being produced (searches, sources read, checks). */
  const [researchActivity, setResearchActivity] = useState<ResearchActivityItem[]>([]);
  const [activeRunMode, setActiveRunMode] = useState<"normal" | "search" | "deep-research" | null>(null);
  /** The answer being produced is a Deep Research run (its card, steps and feed are shown on every screen). */
  const isDeepResearchRun = activeRunMode === "deep-research" || sidebarAiMode === "deep_research" || researchActivity.length > 0;
  const chatCanvasRef = useRef<HTMLDivElement | null>(null);
  // What Ask Scholar is doing for the current question: searching (with live stage detail), then writing.
  const [askPhase, setAskPhase] = useState<{ step: "searching" | "writing"; found?: number; detail?: string } | null>(null);

  const handleUpdateCitationStyle = useCallback((newStyle: AskCitationStyleId) => {
    setAskCitationStyle(newStyle);
    setAskUserSettings(saveAskScholarSettings({ preferredCitationStyle: newStyle }));
    setGuideMessages((prev) =>
      prev.map((m) => (m.sender === "assistant" ? { ...m, citationStyle: newStyle } : m))
    );
  }, []);
  const isLandingPage = activeView === "projects" && !choosing;
  const hasStartedChatting = guideMessages.some((m) => m.sender === "user") || isGuideThinking;
  const [expandedPlanIds] = useState<Record<string, boolean>>({});
  const [editingUserMsgId, setEditingUserMsgId] = useState<string | null>(null);
  const [editingUserMsgText, setEditingUserMsgText] = useState("");
  const [activeAskThreadId, setActiveAskThreadId] = useState<string>(() => `thread-${Date.now()}`);
  const [sidebarTab, setSidebarTab] = useState<"chats" | "projects">(() =>
    isPhone && !phoneProjectsOpen ? "chats" : "projects"
  );
  useEffect(() => {
    if (!isPhone) return;
    setSidebarTab(phoneProjectsOpen && !isAiSidebarOpen ? "projects" : "chats");
  }, [isPhone, phoneProjectsOpen, isAiSidebarOpen]);
  // Documents attached anywhere in this conversation: kept for every follow-up and handed to workspaces.
  const [askThreadFiles, setAskThreadFiles] = useState<AskScholarAttachedFile[]>([]);
  const [askThreads, setAskThreads] = useState<AskScholarConversationThread[]>(() => loadLocalAskScholarThreads(userEmail));
  // The signed-in email usually arrives after the first render. That account's saved conversations are read then
  // (replacing any guest list), so a reload never hides them or lets the next save overwrite them.
  useEffect(() => {
    if (userEmail) setAskThreads(loadLocalAskScholarThreads(userEmail));
  }, [userEmail]);

  // Fetch remote Ask Scholar threads from server on sign-in
  useEffect(() => {
    let active = true;
    (async () => {
      if (!userEmail) return;
      const remote = await fetchAskScholarThreadSyncFromServer(userEmail);
      if (active && (remote.threads.length > 0 || remote.deletedThreadIds.length > 0)) {
        setAskThreads((prev) => {
          const merged = mergeAskScholarThreads(prev, remote.threads, remote.deletedThreadIds);
          saveLocalAskScholarThreads(merged, userEmail);
          return merged;
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [userEmail]);

  const guideInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Follow the answer only while the reader is at the bottom. If they scroll up to
  // read, leave them there and offer a "Jump to latest" button instead.
  const stickToBottomRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const [showProgressDetails, setShowProgressDetails] = useState(false);
  const handleChatScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    stickToBottomRef.current = nearBottom;
    setShowJumpToLatest((prev) => (prev === !nearBottom ? prev : !nearBottom));
  }, []);
  const jumpToLatest = useCallback(() => {
    const el = chatCanvasRef.current;
    if (!el) return;
    stickToBottomRef.current = true;
    setShowJumpToLatest(false);
    if (typeof el.scrollTo === "function") el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    else el.scrollTop = el.scrollHeight;
  }, []);

  // Reading position. A new question goes to the top of the view, an answer is read from its
  // beginning (never thrown to its end), and while one is being written the view follows it only
  // until its first line would leave the screen.
  const lastScrolledCountRef = useRef(0);
  const scrollMessageToTop = useCallback((selector: string, smooth: boolean) => {
    const canvas = chatCanvasRef.current;
    const target = canvas?.querySelector<HTMLElement>(selector);
    if (!canvas || !target) return false;
    const top = canvas.scrollTop + (target.getBoundingClientRect().top - canvas.getBoundingClientRect().top) - 12;
    if (typeof canvas.scrollTo === "function") canvas.scrollTo({ top: Math.max(0, top), behavior: smooth ? "smooth" : "auto" });
    else canvas.scrollTop = Math.max(0, top);
    return true;
  }, []);
  useEffect(() => {
    const canvas = chatCanvasRef.current;
    if (!canvas) return;
    const last = guideMessages[guideMessages.length - 1];
    const countChanged = guideMessages.length !== lastScrolledCountRef.current;
    lastScrolledCountRef.current = guideMessages.length;

    if (countChanged && last) {
      stickToBottomRef.current = last.sender === "user";
      if (!scrollMessageToTop(`[data-message-id="${last.id}"]`, true)) {
        canvas.scrollTop = canvas.scrollHeight;
      }
      return;
    }
    if (!stickToBottomRef.current) return;
    const bottom = canvas.scrollHeight - canvas.clientHeight;
    const answer = canvas.querySelector<HTMLElement>("[data-streaming-answer]");
    const answerTop = answer
      ? canvas.scrollTop + (answer.getBoundingClientRect().top - canvas.getBoundingClientRect().top) - 12
      : bottom;
    const next = Math.max(0, Math.min(bottom, answerTop));
    if (typeof canvas.scrollTo === "function") canvas.scrollTo({ top: next, behavior: "auto" });
    else canvas.scrollTop = next;
  }, [streamingGuideText, isGuideThinking, askPhase?.step, askPhase?.detail, guideMessages.length, scrollMessageToTop]);

  // Sync active Ask Scholar thread to multi-thread history in localStorage immediately and debounce server sync
  const threadSyncTimerRef = useRef<number | null>(null);
  useEffect(() => {
    const userMsgs = guideMessages.filter((m) => m.sender === "user");
    // Saved from the first question on, not only after a good answer: a failed reply
    // (offline, no AI) must not make the conversation vanish on reload.
    if (userMsgs.length === 0) return;
    const rawTitle = userMsgs[0].text.trim().replace(/\s+/g, " ");
    const title = rawTitle.length > 52 ? `${rawTitle.slice(0, 50)}…` : rawTitle;
    const updatedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const updatedAtIso = new Date().toISOString();
    setAskThreads((prev) => {
      // Opening a saved conversation changes nothing: no new timestamp, no reorder, no upload.
      const existing = prev.find((t) => t.id === activeAskThreadId);
      if (
        existing &&
        existing.citationStyle === askCitationStyle &&
        JSON.stringify([existing.messages, existing.files ?? []]) === JSON.stringify([guideMessages, askThreadFiles])
      ) {
        return prev;
      }
      const filtered = prev.filter((t) => t.id !== activeAskThreadId);
      const updatedThread: AskScholarConversationThread = {
        id: activeAskThreadId,
        title,
        updatedAt,
        updatedAtIso,
        citationStyle: askCitationStyle,
        messages: guideMessages,
        files: askThreadFiles,
      };
      const next: AskScholarConversationThread[] = [updatedThread, ...filtered].slice(0, 30);
      saveLocalAskScholarThreads(next, userEmail);
      if (userEmail) {
        if (threadSyncTimerRef.current !== null) {
          window.clearTimeout(threadSyncTimerRef.current);
          threadSyncTimerRef.current = null;
        }
        const lastMsg = guideMessages[guideMessages.length - 1];
        const isEditingOpenPlan =
          Boolean(lastMsg && isResearchPlanMessage(lastMsg) && lastMsg.deepResearchState?.phase === "plan_proposed" && lastMsg.deepResearchState?.planSource === "edited");
        if (isEditingOpenPlan) {
          threadSyncTimerRef.current = window.setTimeout(() => {
            threadSyncTimerRef.current = null;
            void syncAskScholarThreadsToServer([updatedThread], userEmail);
          }, 700);
        } else {
          void syncAskScholarThreadsToServer([updatedThread], userEmail);
        }
      }
      return next;
    });
  }, [guideMessages, activeAskThreadId, userEmail, askThreadFiles, askCitationStyle]);

  useEffect(() => {
    return () => {
      if (threadSyncTimerRef.current !== null) window.clearTimeout(threadSyncTimerRef.current);
    };
  }, []);

  const [aiStatus, setAiStatus] = useState<AiOperationalStatus | null>(null);
  const scholarCredits = useScholarCredits(Boolean(userEmail));
  useEffect(() => {
    if (!userEmail) liveCredits.clear();
  }, [userEmail]);
  const isOnline = useOnlineStatus();

  // Sync AI operational status. Signed-out visitors are skipped: the checks would only
  // return 401s, so the landing page stays quiet instead of polling doomed requests.
  useEffect(() => {
    if (!userEmail) return;
    let active = true;
    async function refreshStatus() {
      // Keys saved to the account from another device land here first, so the pill stops
      // denying what the AI Access page says ("connected on account") once they sync.
      await syncKeysWithAccount().catch(() => undefined);
      try {
        const s = await getAiOperationalStatus();
        if (active) setAiStatus(s);
      } catch {
        if (active) {
          setAiStatus({
            connected: false,
            statusText: "AI Disconnected",
            capabilities: { text: false, vision: false, document: false, webSearch: false, deepResearch: false },
            providers: [],
          });
        }
      }
    }
    refreshStatus();
    const interval = setInterval(refreshStatus, 20000);
    // Keys arriving from the account (another device) or changed in AI Access.
    window.addEventListener("scholar:ai-config-changed", refreshStatus);
    return () => {
      active = false;
      clearInterval(interval);
      window.removeEventListener("scholar:ai-config-changed", refreshStatus);
    };
  }, [userEmail]);

  // The status check can be slow on a cold start. After a few seconds stop saying
  // "Checking…" and offer the next step instead of leaving the user waiting.
  const [aiCheckTimedOut, setAiCheckTimedOut] = useState(false);
  useEffect(() => {
    if (aiStatus) {
      setAiCheckTimedOut(false);
      return;
    }
    const t = window.setTimeout(() => setAiCheckTimedOut(true), 6000);
    return () => window.clearTimeout(t);
  }, [aiStatus]);
  const aiStatusResolved = aiStatus !== null || aiCheckTimedOut;
  const hasPersonalByok = Boolean(aiStatus?.connected && aiStatus.tier !== "platform");
  const scholarPoolActive = Boolean(
    !hasPersonalByok &&
      scholarCredits &&
      scholarCredits.poolAvailable !== false &&
      scholarCredits.status === "active" &&
      scholarCredits.creditsBalance > 0
  );
  const effectiveAiConnected = Boolean(aiStatus?.connected || scholarPoolActive);
  const aiPillLabel = !isOnline
    ? "You're offline"
    : hasPersonalByok && aiStatus
      ? (() => {
          const rawProvider = aiStatus.providers?.[0]?.name || aiStatus.provider || activeProviderLabel;
          const providerName = rawProvider && rawProvider.toLowerCase() !== "custom" ? rawProvider : "";
          const rawModel = (aiStatus as { model?: string; providers?: Array<{ model?: string }> }).model || aiStatus.providers?.[0]?.model || "";
          const modelName = rawModel ? rawModel.replace(/:free\b/gi, "") : "";
          if (providerName && modelName) return `${providerName} · ${modelName}`;
          if (modelName) return modelName;
          if (providerName) return providerName;
          return "AI Connected";
        })()
      : scholarPoolActive && scholarCredits
        ? `Scholar AI · ${formatCredits(scholarCredits.creditsBalance)} credits left`
        : aiStatus?.connected && aiStatus.tier === "platform"
          ? "Scholar AI"
          : scholarCredits && scholarCredits.poolAvailable !== false && scholarCredits.status === "queued"
            ? `Scholar AI · Queued #${scholarCredits.queuePosition ?? 1}`
            : scholarCredits && scholarCredits.poolAvailable !== false && (scholarCredits.status === "exhausted" || scholarCredits.creditsBalance <= 0)
              ? "Scholar AI · 0 credits left"
              : aiStatus?.accountConnected
                ? "AI on account \u00b7 add key here"
                : aiStatusResolved
                  ? "Connect an AI"
                  : "Checking AI…";

  async function parseFilesToAttachments(
    files: FileList | File[] | null,
    setUploading: (val: boolean) => void,
    setItems: React.Dispatch<React.SetStateAction<AgentAttachmentItem[]>>
  ) {
    if (!files || files.length === 0) return;
    setUploading(true);
    try {
      const newItems: AgentAttachmentItem[] = [];
      // Images are not accepted: the answer would depend on the model being able to see them.
      const refused = [...files].filter((f) => isImageFile(f));
      if (refused.length > 0) {
        showAppToast(
          refused.length === 1
            ? `Images can't be attached. Attach a PDF, DOCX or TXT instead — ${refused[0].name} was not added.`
            : `${refused.length} images can't be attached. Attach PDF, DOCX or TXT files instead.`,
          "info",
          6000
        );
      }
      for (const file of files) {
        if (isImageFile(file)) continue;
        try {
          const parsed = await parseFileForAgent(file);
          newItems.push({
            id: `att-${crypto.randomUUID()}`,
            name: file.name,
            size: file.size,
            fileData: parsed.fileData,
          });
        } catch (parseErr) {
          console.error("Failed to parse file for agent:", file.name, parseErr);
          newItems.push({
            id: `att-${crypto.randomUUID()}`,
            name: file.name,
            size: file.size,
            fileData: {
              name: file.name,
              text: `[Error reading ${file.name}: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}]`,
              type: file.type || "application/octet-stream",
            },
          });
        }
      }
      if (newItems.length > 0) setItems((prev) => [...prev, ...newItems]);
    } finally {
      setUploading(false);
    }
  }

  const handleMainFileSelect = (files: FileList | File[] | null) => {
    return parseFilesToAttachments(files, setIsMainUploadingAttachment, setMainAttachments);
  };

  const removeMainAttachment = (id: string) => {
    setMainAttachments((prev) => prev.filter((a) => a.id !== id));
  };

  const handleSidebarFileSelect = (files: FileList | File[] | null) => {
    return parseFilesToAttachments(files, setIsSidebarUploadingAttachment, setSidebarAttachments);
  };

  const removeSidebarAttachment = (id: string) => {
    setSidebarAttachments((prev) => prev.filter((a) => a.id !== id));
  };


  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  function handleCopyMessage(id: string, text: string) {
    try {
      if (navigator?.clipboard?.writeText) {
        navigator.clipboard.writeText(text);
        setCopiedMessageId(id);
        setTimeout(() => setCopiedMessageId(null), 2000);
      }
    } catch {
      // Ignore clipboard write issues
    }
  }

  function scrollToProjects() {
    const el = document.getElementById("projects-section");
    if (el) el.scrollIntoView({ behavior: "smooth" });
    else window.scrollTo({ top: 400, behavior: "smooth" });
  }

  function handleAssistantAction(action: AssistantAction) {
    if (action.type === "ai" || action.type === "ai-access") {
      onOpenAiAccess?.();
    } else if (action.type === "workspaces") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else if (action.type === "projects") {
      scrollToProjects();
    } else if (action.type === "auth") {
      openAuth("signin", "Sign in or register to explore AI-powered research inquiries.");
    } else if (action.type === "retry" && action.query) {
      void handleSendGuideMessage(action.query, [], action.mode);
    }
  }

  const handleSendMainPrompt = () => {
    if (!mainPromptInput.trim() && mainAttachments.length === 0) return;
    const text = mainPromptInput;
    const atts = [...mainAttachments];
    const targetMode: "normal" | "search" | "deep-research" =
      mainAiMode === "deep_research"
        ? "deep-research"
        : "normal";
    setSidebarAiMode(mainAiMode);
    setIsAiSidebarOpen(true);
    setMainPromptInput("");
    setMainAttachments([]);
    if (guideTextareaRef.current) guideTextareaRef.current.style.height = "auto";
    handleSendGuideMessage(text, atts, targetMode);
    setTimeout(() => guideInputRef.current?.focus(), 250);
  };

  const handleStopGuideGeneration = useCallback(() => {
    askAbortRef.current = true;
    askAbortControllerRef.current?.abort();
    askAbortControllerRef.current = null;
    setStreamingGuideText((partial) => {
      if (partial.trim()) {
        const stoppedMsg: WebsiteAssistantMessage = {
          id: `assistant-${Date.now()}`,
          sender: "assistant",
          text: `${partial.trim()}\n\n*(Generation stopped)*`,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          mode: activeRunMode === "deep-research" || sidebarAiMode === "deep_research" ? "deep-research" : "chat",
        };
        setGuideMessages((prev) => [...prev, stoppedMsg]);
      }
      return "";
    });
    setResearchActivity([]);
    setActiveResearchStage(null);
    setActiveRunMode(null);
    setIsGuideThinking(false);
    setAskPhase(null);
  }, [activeRunMode, sidebarAiMode]);

  // Opening Ask Scholar on a narrow screen folds the sidebar away; closing it puts the sidebar back.
  const sidebarWasOpenRef = useRef(false);
  const openAskScholar = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1280 && isSidebarOpen) {
      sidebarWasOpenRef.current = true;
      setIsSidebarOpen(false);
    }
    setSidebarTab("chats");
    setIsAiSidebarOpen(true);
    window.setTimeout(() => guideInputRef.current?.focus(), 150);
  }, [isSidebarOpen]);
  useEffect(() => {
    if (isAiSidebarOpen || !sidebarWasOpenRef.current) return;
    sidebarWasOpenRef.current = false;
    setIsSidebarOpen(true);
  }, [isAiSidebarOpen]);
  const toggleAskScholar = useCallback(() => {
    if (isAiSidebarOpen) {
      setIsAiSidebarOpen(false);
      setSidebarTab("projects");
    } else {
      openAskScholar();
    }
  }, [isAiSidebarOpen, openAskScholar]);

  const handleStartNewAskThread = useCallback(() => {
    askAbortRef.current = true;
    askAbortControllerRef.current?.abort();
    askAbortControllerRef.current = null;
    planAbortControllerRef.current?.abort();
    planAbortControllerRef.current = null;
    setStreamingGuideText("");
    setResearchActivity([]);
    setActiveRunMode(null);
    setIsGuideThinking(false);
    setAskPhase(null);
    setActiveResearchStage(null);
    setEditingUserMsgId(null);
    setActiveAskThreadId(`thread-${Date.now()}`);
    setAskThreadFiles([]);
    setGuideMessages([]);
    setChoosing(false);
    // On a phone an empty full-screen chat is a second, different landing page. Go back to the real Ask Scholar home
    // (updating /projects -> /projects?tab=ask so the project list never covers the Ask Scholar prompt box).
    if (isPhone) {
      setSidebarTab("chats");
      setIsAiSidebarOpen(false);
      if (location.pathname === "/projects" && new URLSearchParams(location.search).get("tab") !== "ask") {
        navigate("/projects?tab=ask");
      }
      window.setTimeout(() => guideTextareaRef.current?.focus(), 150);
    } else {
      setSidebarTab("chats");
      setIsAiSidebarOpen(true);
      window.setTimeout(() => guideInputRef.current?.focus(), 100);
    }
  }, [isPhone, location.pathname, location.search, navigate]);


  interface NormalizedCitationSource {
    title?: string;
    url?: string;
    authors?: string[];
    year?: string | number;
    venue?: string;
    publisher?: string;
    domain?: string;
    snippet?: string;
    doi?: string;
    authorityBadge?: string;
    sourceType?: "official" | "scholarly" | "media" | "web";
    stance?: "supporting" | "contradicting" | "mentioning";
  }

  const getNormalizedMsgSources = useCallback((msg: WebsiteAssistantMessage): NormalizedCitationSource[] => {
    if (msg.citations && msg.citations.length > 0) {
      return msg.citations.map((c) => ({
        title: c.title,
        url: c.url,
        authors: normalizeAuthorList(Array.isArray(c.authors) ? c.authors : c.author ? [c.author] : []),
        year: c.year,
        venue: c.venue || c.publisher,
        publisher: c.publisher || c.venue,
        domain: c.domain,
        snippet: c.snippet,
        doi: c.doi,
        authorityBadge: c.authorityBadge,
        sourceType: (c.sourceType as NormalizedCitationSource["sourceType"]) || "scholarly",
        stance: c.stance,
      }));
    }
    if (msg.liveSources && msg.liveSources.length > 0) {
      return msg.liveSources.map((s) => ({
        title: s.title,
        url: s.url,
        authors: normalizeAuthorList(s.authors),
        year: s.publicationDate,
        venue: s.venue || s.journal || s.publisher,
        publisher: s.publisher || s.venue || s.journal,
        domain: (() => {
          try {
            return s.url ? new URL(s.url).hostname.replace(/^www\./, "") : undefined;
          } catch {
            return undefined;
          }
        })(),
        snippet: s.snippet,
        authorityBadge: s.source === "openalex" ? "Scholarly Index" : "Web Source",
        sourceType: s.source === "openalex" ? ("scholarly" as const) : ("web" as const),
        stance: s.stance,
      }));
    }
    return [];
  }, []);

  const toCitationGraphSeeds = useCallback(
    (sources: NormalizedCitationSource[]): Array<Partial<CitationGraphNode> & { title: string }> => {
      return sources.map((s, idx) => ({
        id: s.url || s.doi || `source-${idx}`,
        title: s.title || `Source ${idx + 1}`,
        authors: s.authors || [],
        year: typeof s.year === "number" ? s.year : typeof s.year === "string" ? parseInt(s.year, 10) || undefined : undefined,
        journal: cleanVenue(s.venue || s.publisher),
        venue: s.venue,
        url: s.url,
        snippet: s.snippet,
        doi: s.doi,
        stance: s.stance,
      }));
    },
    []
  );


  const handleProposeDeepResearchPlan = useCallback((rawQuery: string, prePinnedSources?: WebsiteCitationItem[]) => {
    const query = rawQuery.trim();
    if (!query) return;
    const userMsg: WebsiteAssistantMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };
    const pinnedPreview: PreviewSource[] = (prePinnedSources || []).map((c) => ({
      title: c.title || "Untitled source",
      url: c.url || (c.doi ? `https://doi.org/${c.doi}` : ""),
      doi: c.doi,
      snippet: c.snippet || "",
      authors: Array.isArray(c.authors) ? c.authors : c.author ? [c.author] : undefined,
      year: c.year,
      publicationDate: c.publicationDate,
      venue: c.venue || c.journal,
      journal: c.journal,
      openAccessUrl: c.openAccessUrl,
      sourceType: c.sourceType,
      choice: "pinned",
    }));
    const planMsg: WebsiteAssistantMessage = {
      id: `assistant-plan-${Date.now()}`,
      sender: "assistant",
      text: "Review the research plan below, edit any angle, or start.",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      mode: "deep-research",
      originatingQuestion: query,
      deepResearchState: {
        phase: "plan_proposed",
        subQuestions: [],
        planSource: "loading",
        previewStatus: "loading",
        previewSources: pinnedPreview,
      },
    };
    setGuideMessages((prev) => [...prev, userMsg, planMsg]);
    setGuideInput("");
    const patchPlan = (patch: Partial<NonNullable<WebsiteAssistantMessage["deepResearchState"]>>) =>
      setGuideMessages((prev) =>
        prev.map((m) => (m.id === planMsg.id && m.deepResearchState ? { ...m, deepResearchState: { ...m.deepResearchState, ...patch } } : m))
      );

    planAbortControllerRef.current?.abort();
    const planAbort = new AbortController();
    planAbortControllerRef.current = planAbort;
    // Generate concise topic-anchored sub-questions via low-token AI call; never inject unrelated static templates on failure.
    // When no model writes a plan, the researcher's own question is the plan: it
    // starts the run instead of leaving an empty list and a dead Start button.
    const planWithoutAi = (m: WebsiteAssistantMessage): WebsiteAssistantMessage =>
      m.id === planMsg.id && m.deepResearchState && m.deepResearchState.planSource !== "edited"
        ? {
          ...m,
          deepResearchState: {
            ...m.deepResearchState,
            planSource: "unavailable",
            subQuestions: m.deepResearchState.subQuestions.length > 0 ? m.deepResearchState.subQuestions : [query],
          },
        }
        : m;
    void fetchDeepResearchPlan(query, {
      discipline: askUserSettings.preferredDiscipline,
      signal: withTimeout(planAbort.signal, DEEP_RESEARCH_PLAN_TIMEOUT_MS),
    })
      .then((aiPlan) =>
        setGuideMessages((prev) =>
          prev.map((m) => {
            if (m.id !== planMsg.id || !m.deepResearchState || m.deepResearchState.phase !== "plan_proposed") return m;
            if (m.deepResearchState.planSource === "edited") return m;
            return aiPlan.fromModel && aiPlan.subQuestions.length > 0
              ? { ...m, deepResearchState: { ...m.deepResearchState, subQuestions: aiPlan.subQuestions, planSource: "ai" } }
              : planWithoutAi(m);
          })
        )
      )
      .catch(() => setGuideMessages((prev) => prev.map(planWithoutAi)));

    // A preview of likely sources, so the researcher can pin or exclude before the run.
    void executeLiveSearch(query, { discipline: askUserSettings.preferredDiscipline, filters: askFilters, limit: 12 })
      .then((found) => {
        const seenUrls = new Set(pinnedPreview.map((p) => (p.doi || p.url || p.title).toLowerCase()));
        const discovered: PreviewSource[] = found
          .filter((f) => !seenUrls.has((f.doi || f.url || f.title || "").toLowerCase()))
          .map((f) => ({
            title: f.title,
            url: f.url,
            doi: f.doi,
            snippet: f.snippet,
            authors: f.authors,
            year: f.year,
            publicationDate: f.publicationDate,
            venue: f.venue,
            journal: f.journal,
            openAccessUrl: f.openAccessUrl,
            source: f.source,
            sourceType: f.sourceType,
          }));
        patchPlan({
          previewStatus: "ready",
          previewSources: [...pinnedPreview, ...discovered],
        });
      })
      .catch(() => patchPlan({ previewStatus: pinnedPreview.length > 0 ? "ready" : "failed" }));
  }, [askFilters, askUserSettings.preferredDiscipline]);

  const handleRefineDeepResearchPlan = useCallback((planMsgId: string, query: string) => {
    setGuideMessages((prev) =>
      prev.map((m) =>
        m.id === planMsgId && m.deepResearchState && m.deepResearchState.phase === "plan_proposed"
          ? { ...m, deepResearchState: { ...m.deepResearchState, planSource: "loading" } }
          : m
      )
    );
    // A retry keeps whatever questions are already on the card; with none, the
    // researcher's own question stands in, so the button is never a dead end.
    const withoutPlan = (m: WebsiteAssistantMessage): WebsiteAssistantMessage =>
      m.id === planMsgId && m.deepResearchState
        ? {
          ...m,
          deepResearchState: {
            ...m.deepResearchState,
            planSource: "unavailable",
            subQuestions: m.deepResearchState.subQuestions.length > 0 ? m.deepResearchState.subQuestions : [query],
          },
        }
        : m;
    void fetchDeepResearchPlan(query, {
      discipline: askUserSettings.preferredDiscipline,
      signal: withTimeout(undefined, DEEP_RESEARCH_PLAN_TIMEOUT_MS),
    })
      .then((aiPlan) =>
        setGuideMessages((prev) =>
          prev.map((m) => {
            if (m.id !== planMsgId || !m.deepResearchState || m.deepResearchState.phase !== "plan_proposed") return m;
            return aiPlan.fromModel && aiPlan.subQuestions.length > 0
              ? { ...m, deepResearchState: { ...m.deepResearchState, subQuestions: aiPlan.subQuestions, planSource: "ai" } }
              : withoutPlan(m);
          })
        )
      )
      .catch(() => setGuideMessages((prev) => prev.map(withoutPlan)));
  }, [askUserSettings.preferredDiscipline]);

  const handleApproveDeepResearchPlan = useCallback(
    async (planMsgId: string, approvedSubQuestions: string[]) => {
      const targetMsg = guideMessages.find((m) => m.id === planMsgId);
      const baseQuery = targetMsg?.originatingQuestion || "Deep Research Inquiry";
      const updatePhase = (
        phase: "plan_proposed" | "plan_approved" | "searching" | "reading" | "synthesizing" | "report_ready"
      ) => {
        setGuideMessages((prev) =>
          prev.map((m) =>
            m.id === planMsgId
              ? {
                ...m,
                deepResearchState: {
                  ...(m.deepResearchState || { subQuestions: approvedSubQuestions }),
                  phase,
                  subQuestions: approvedSubQuestions,
                },
              }
              : m
          )
        );
      };
      const selection = selectionFrom(targetMsg?.deepResearchState?.previewSources ?? []);
      // Mark the plan as running immediately so the prompt text hides and the user cannot start it twice.
      const withPlanRunning = guideMessages.map((m) =>
        m.id === planMsgId
          ? { ...m, deepResearchState: { ...(m.deepResearchState || { subQuestions: approvedSubQuestions }), phase: "searching" as const, subQuestions: approvedSubQuestions } }
          : m
      );
      setGuideMessages(withPlanRunning);
      const succeeded = await handleSendGuideMessage(baseQuery, undefined, "deep-research", withPlanRunning, approvedSubQuestions, selection);
      // A run that failed for any reason returns to the plan, so Start research is
      // offered again instead of leaving the card on "Searching…" for good.
      updatePhase(succeeded ? "report_ready" : "plan_proposed");
    },
    [guideMessages]
  );

  async function handleSendGuideMessage(
    textToSend?: string,
    attachmentsToSend?: AgentAttachmentItem[],
    modeToSend?: "normal" | "search" | "deep-research",
    baseMessagesOverride?: WebsiteAssistantMessage[],
    approvedSubQuestionsOverride?: string[],
    sourceSelection?: { pinned: PreviewSource[]; excluded: PreviewSource[] }
  ): Promise<boolean> {
    const isSidebarDirect = textToSend === undefined;
    const rawQuery = (textToSend !== undefined ? textToSend : guideInput).trim();
    const currentAttachments = attachmentsToSend !== undefined ? [...attachmentsToSend] : [...sidebarAttachments];
    const targetMode: "normal" | "search" | "deep-research" =
      modeToSend !== undefined
        ? modeToSend
        : sidebarAiMode === "deep_research"
          ? "deep-research"
          : "normal";

    if (!rawQuery && currentAttachments.length === 0) return false;

    if (targetMode === "deep-research") {
      // Warn (never block) when the model that will lead is small or code-tuned.
      void aiRequestParts()
        .then(({ ring }) => {
          const verdict = assessDeepResearchModel(ring.map((e) => ({ model: e.model, provider: e.provider, via: e.via })));
          if (verdict.warn && verdict.message) showAppToast(verdict.message, "warning", 9000);
        })
        .catch(() => undefined);
    }

    const query = rawQuery || "Summarize this document.";

    // Deep Research shows its editable Stage 1 plan first; the researcher presses Run to execute Stages 2-6.
    if (targetMode === "deep-research" && !approvedSubQuestionsOverride && currentAttachments.length === 0 && rawQuery) {
      handleProposeDeepResearchPlan(rawQuery);
      if (textToSend === undefined) setGuideInput("");
      return false;
    }

    // Documents stay with the conversation: new uploads join the ones already attached.
    const threadFiles = mergeThreadFiles(
      askThreadFiles,
      currentAttachments.filter((a) => a.fileData).map((a) => a.fileData!)
    );
    if (threadFiles !== askThreadFiles) setAskThreadFiles(threadFiles);

    const userAttachmentsDisplay = currentAttachments.map((a) => ({ name: a.name }));

    const userMsg: WebsiteAssistantMessage = {
      id: `user-${Date.now()}`,
      sender: "user",
      text: query,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      attachments: userAttachmentsDisplay.length > 0 ? userAttachmentsDisplay : undefined,
    };

    const priorThreadMessages = baseMessagesOverride !== undefined ? baseMessagesOverride : guideMessages;
    // When starting an approved Deep Research plan, the user's question bubble is already in priorThreadMessages.
    setGuideMessages(approvedSubQuestionsOverride ? priorThreadMessages : [...priorThreadMessages, userMsg]);
    if (isSidebarDirect) {
      setGuideInput("");
      setSidebarAttachments([]);
    }
    askAbortRef.current = false;
    askAbortControllerRef.current?.abort();
    const requestAbortController = new AbortController();
    askAbortControllerRef.current = requestAbortController;
    setActiveRunMode(targetMode);
    setStreamingGuideText("");
    setResearchActivity([]);
    setIsGuideThinking(true);
    setActiveResearchStage(null);
    // Sources found for this question, kept so a failed answer still shows them.
    let sourcesFound: LiveSearchResult[] = [];
    let succeeded = false;

    try {
      if (!userEmail && !aiStatus?.connected) {
        // Guest mode with no AI operational
        const assistantMsg: WebsiteAssistantMessage = {
          id: `assistant-${Date.now()}`,
          sender: "assistant",
          text: "Open-ended scholarly inquiries require signing in to Ask Scholar. Please log in and configure your AI provider in AI Access to use Ask Scholar.",
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          action: { type: "auth", label: "Sign In / Register to Use AI ↗" },
          followUps: ["How do I set up AI?", "How do I create a research project?"],
          kind: "help",
        };
        setGuideMessages((prev) => [...prev, assistantMsg]);
      } else {
        // Assemble conversation history for continuous context
        const history = priorThreadMessages
          .filter((m) => m.id !== "init" && m.id !== "reset-assistant" && !m.error)
          .slice(-MAX_TURNS)
          .map((m) => ({
            role: m.sender === "user" ? ("user" as const) : ("assistant" as const),
            content: m.text,
          }));

        let agentResponse: (AgenticQueryResponse & { ok?: boolean }) | undefined;
        let answeredInBrowser = false;
        const systemPrompt = buildAskGeneralPrompt({
          base: ASK_BASE_IDENTITY,
          style: askCitationStyle,
        });

        // Smart auto-grounding:
        // - Chat is the default entry point and automatically decides when to retrieve sources.
        // One policy (shared with the server) decides whether the question needs a search.
        const autoMode = decideAskMode({
          query,
          hasFiles: currentAttachments.length > 0,
        });

        let liveRetrievedSources: LiveSearchResult[] = [];
        // When the rules cannot tell, the model decides whether to search and writes a standalone query.
        // No answer from it (no AI, hand-off, slow) leaves the rules in charge.
        const previousQuestions = priorThreadMessages.filter((m) => m.sender === "user").map((m) => m.text);
        const searchPlan =
          modeToSend === undefined &&
          sidebarAiMode === "auto" &&
          askNeedsSearchPlan({ query, hasFiles: currentAttachments.length > 0 })
            ? await fetchAskSearchPlan(query, previousQuestions)
            : null;
        // A greeting is conversation: nothing is searched or cited, whichever composer sent it.
        const isSmallTalk = targetMode !== "deep-research" && currentAttachments.length === 0 && isGreeting(query);
        const isExplicitChatOnly =
          isSmallTalk ||
          (modeToSend === undefined &&
            (searchPlan
              ? !searchPlan.search
              : sidebarAiMode === "chat"
              ? !isTimeSensitiveQuery(query)
              : sidebarAiMode === "auto" && autoMode === "chat"));

        const shouldRunClientPreSearch = !isExplicitChatOnly && targetMode === "normal";

        if (shouldRunClientPreSearch) {
          setAskPhase({ step: "searching", detail: "Searching OpenAlex, Crossref, PubMed, Europe PMC, and open web…" });
          const unsubscribeProgress = onLiveSearchProgress((evt) => {
            if (!askAbortRef.current) {
              setAskPhase({
                step: "searching",
                found: evt.verifiedCount ?? evt.candidatesFound,
                detail: evt.detail,
              });
            }
          });
          try {
            liveRetrievedSources = await executeLiveSearch(
              searchPlan?.search ? searchPlan.query : buildRetrievalQuery(query, previousQuestions),
              {
                discipline: askUserSettings.preferredDiscipline,
                filters: askFilters,
                signal: requestAbortController.signal,
              }
            );
            sourcesFound = liveRetrievedSources;
          } catch {
            // The answer still comes, marked as not based on a search.
          } finally {
            unsubscribeProgress();
          }
          setAskPhase({ step: "writing", found: liveRetrievedSources.length });
        } else if (targetMode === "search" || targetMode === "deep-research") {
          setAskPhase({
            step: "searching",
            detail:
              targetMode === "deep-research"
                ? "Breaking the question into sub-questions…"
                : "Searching scholarly and open-web providers…",
          });
        } else {
          setAskPhase({ step: "writing", found: 0 });
        }

        if (askAbortRef.current) return false;

        let effectiveSystemPrompt = liveRetrievedSources.length > 0
          ? injectLiveGroundingToSystemPrompt(systemPrompt, liveRetrievedSources)
          : systemPrompt;

        // Every answer goes through the server (one prompt, memory, citation checks); the browser
        // runs the model itself only when the server hands the prompt back (426) or cannot answer.
        {
          try {
            agentResponse = await executeAgenticQuery({
              prompt: query,
              mode: targetMode,
              citationStyle: askCitationStyle,
              discipline: askUserSettings.preferredDiscipline,
              filters: askFilters,
              signal: requestAbortController.signal,
              approvedSubQuestions: approvedSubQuestionsOverride,
              excludedSources: sourceSelection?.excluded.map((e) => ({ title: e.title, doi: e.doi, url: e.url })),
              preRetrievedSources: sourceSelection?.pinned.length
                ? [
                    ...(sourceSelection.pinned.map((p) => ({ ...p, isPinned: true })) as unknown as typeof liveRetrievedSources),
                    ...liveRetrievedSources,
                  ]
                : liveRetrievedSources,
              files: threadFiles,
              history,
              onStageUpdate: (update) => {
                if (!askAbortRef.current) {
                  const stageNum = update?.stage?.stageNumber ?? 0;
                  const isWrite = stageNum >= 6 || /writing|synthesiz/i.test(update?.status || "");
                  if (update?.status) {
                    setAskPhase({ step: isWrite ? "writing" : "searching", detail: update.status });
                  }
                  if (update?.stage) {
                    setActiveResearchStage(update.stage);
                  }
                }
              },
              onChunk: (chunk) => {
                if (!askAbortRef.current) {
                  setAskPhase((prev) => (prev?.step === "writing" ? prev : { ...(prev || {}), step: "writing" }));
                  setStreamingGuideText((prev) => prev + chunk);
                }
              },
              onReset: () => setStreamingGuideText(""),
              onActivity: (item) => {
                if (!askAbortRef.current) setResearchActivity((prev) => [...prev.slice(-40), item]);
              },
            });
          } catch (serverErr) {
            if (askAbortRef.current) return false;
            // The server reached the AI and the AI refused (rate limit, credit): the same key from this
            // browser would be refused too, so the failure is shown instead of a second, slower attempt.
            if (serverErr instanceof Error && serverErr.name === "AskAiUnavailableError") throw serverErr;
            if (!shouldRunClientPreSearch && !isExplicitChatOnly && liveRetrievedSources.length === 0) {
              try {
                const previousQuestions = priorThreadMessages.filter((m) => m.sender === "user").map((m) => m.text);
                liveRetrievedSources = await executeLiveSearch(buildRetrievalQuery(query, previousQuestions), { discipline: askUserSettings.preferredDiscipline, filters: askFilters, signal: requestAbortController.signal });
                sourcesFound = liveRetrievedSources;
                if (liveRetrievedSources.length > 0) {
                  effectiveSystemPrompt = injectLiveGroundingToSystemPrompt(systemPrompt, liveRetrievedSources);
                }
              } catch {
                // ignore
              }
            }
            // The server could not answer: try the user's own key directly from
            // this browser, and say so (an answer from a different path is never silent).
            try {
              const answer = await browserCompleter({
                taskClass: "reasoning",
                systemPrompt: effectiveSystemPrompt,
                userPrompt: [platformFactsFor(query), withConversation(query, history)].filter(Boolean).join("\n\n"),
                signal: requestAbortController.signal,
                onToken: (chunk) => {
                  if (!askAbortRef.current) setStreamingGuideText((prev) => prev + chunk);
                },
                onReset: () => setStreamingGuideText(""),
              });
              const clientTxt = applyScholarGuardrails(answer.text).text;
              answeredInBrowser = true;
              agentResponse = {
                ok: true,
                text: clientTxt,
                mode: targetMode === "deep-research" ? "deep-research" : "chat",
                citationStyle: askCitationStyle,
              };
            } catch {
              throw serverErr;
            }
          }
        }

        if (askAbortRef.current) return false;

        if (agentResponse && agentResponse.ok && agentResponse.text) {
          const resolvedLiveSources: LiveSearchResult[] | undefined = isExplicitChatOnly
            ? undefined
            : agentResponse.citations &&
              agentResponse.citations.length > 0 &&
              (targetMode === "search" || targetMode === "deep-research" || liveRetrievedSources.length === 0)
              ? agentResponse.citations.map((c, idx) => ({
                id: `cite-${idx + 1}`,
                title: c.title || `Source ${idx + 1}`,
                url: c.url || (c.doi ? `https://doi.org/${c.doi}` : ""),
                snippet: c.snippet || c.title || "",
                source: c.sourceType === "scholarly" ? ("openalex" as const) : ("web" as const),
                publishedDate: c.year ? String(c.year) : undefined,
                authors: Array.isArray(c.authors) ? c.authors : c.venue ? [c.venue] : [],
              }))
              : liveRetrievedSources;

          const classification = classifyResearchPrompt(
            query,
            targetMode === "deep-research" || agentResponse.mode === "deep-research"
          );
          const candidateCitations: WebsiteCitationItem[] = isSmallTalk
            ? []
            : agentResponse.citations && agentResponse.citations.length > 0
              ? agentResponse.citations
              : liveSourcesAsCitations(resolvedLiveSources) || [];

          const verifiedCslItems: CSLItem[] = [];
          const excludedRecords: ExcludedSourceRecord[] = [];
          candidateCitations.forEach((c, idx) => {
            const v = verifySourceToCSLItem(
              {
                id: c.id || c.sourceId || `cite-${idx + 1}`,
                title: c.title,
                authors: c.authors,
                author: c.author,
                year: c.year,
                venue: c.venue,
                journal: c.journal,
                publisher: c.publisher,
                doi: c.doi,
                url: c.url,
                sourceType: c.sourceType,
              },
              idx
            );
            if (v.ok) {
              verifiedCslItems.push(v.item);
            } else {
              excludedRecords.push(v.excluded);
            }
          });

          // "Cited" means the answer's own text refers to it, not merely that it was retrieved.
          const citedCount = countCitedSources(agentResponse.text, candidateCitations);
          const readCount = candidateCitations.length;
          // Only what actually happened: sources read plus those excluded. No budget-sized figure.
          const searchedCount = readCount + excludedRecords.length;
          const isDeepMode =
            targetMode === "deep-research" || agentResponse.mode === "deep-research";

          const assistantMsg: WebsiteAssistantMessage = {
            id: `assistant-${Date.now()}`,
            sender: "assistant",
            text: agentResponse.text.trim(),
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            mode: isDeepMode ? "deep-research" : "chat",
            provider: agentResponse.provider,
            model: agentResponse.model,
            answeredInBrowser: answeredInBrowser || undefined,
            plan: agentResponse.plan,
            stages: agentResponse.stages,
            citationStyle: agentResponse.citationStyle || askCitationStyle,
            citations: isSmallTalk ? undefined : agentResponse.citations,
            liveSources: resolvedLiveSources,
            searchedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            wordCount: agentResponse.wordCount,
            verifiedSourcesCount: isSmallTalk ? undefined : agentResponse.verifiedSourcesCount ?? (verifiedCslItems.length > 0 ? verifiedCslItems.length : undefined),
            searchedCount,
            readCount,
            citedCount,
            excludedSources: excludedRecords,
            cslItems: verifiedCslItems,
            discipline:
              askUserSettings.preferredDiscipline !== "auto"
                ? askUserSettings.preferredDiscipline
                : classification.discipline,
            originatingQuestion: query,
            deepResearchState: isDeepMode
              ? {
                phase: "report_ready",
                // The questions the run researched (the ones approved), not the server's stage summaries.
                subQuestions: approvedSubQuestionsOverride ?? [],
                searchedCount,
                readCount,
                citedCount,
              }
              : undefined,
            peerReviewAudit: agentResponse.peerReviewAudit,
            burstinessMetrics: agentResponse.burstinessMetrics,
            recommendedWorkspaceHandoff: agentResponse.recommendedWorkspaceHandoff,
            // Follow-up questions only when the answer came with real ones.
            followUps: agentResponse.followUps,
          };
          setStreamingGuideText("");
          setGuideMessages((prev) => [...prev, assistantMsg]);
          succeeded = true;
        } else {
          throw new Error(agentResponse?.error || "AI generation completed with an empty response.");
        }
      }
    } catch (e: unknown) {
      if (askAbortRef.current) return false;
      console.error("Website Assistant error:", e);
      // Plain words, the sources already found, and one next step: connect
      // an AI, or try again. No word count or generic follow-ups on a failure.
      const retrievedBeforeFailure = (e as { retrieved?: { citations?: Array<Record<string, unknown>> } } | null)?.retrieved?.citations;
      if (Array.isArray(retrievedBeforeFailure) && sourcesFound.length === 0) {
        sourcesFound = retrievedBeforeFailure.map((c, idx) => ({
          id: `cite-${idx + 1}`,
          title: String(c.title || `Source ${idx + 1}`),
          url: String(c.url || ""),
          snippet: String(c.snippet || ""),
          authors: Array.isArray(c.authors) ? (c.authors as string[]) : [],
          venue: typeof c.venue === "string" ? c.venue : undefined,
          year: typeof c.year === "number" || typeof c.year === "string" ? c.year : undefined,
          doi: typeof c.doi === "string" ? c.doi : undefined,
          source: c.sourceType === "scholarly" ? ("openalex" as const) : ("web" as const),
        }));
      }
      const failure = askFailureMessage(e, sourcesFound.length);
      const assistantMsg: WebsiteAssistantMessage = {
        id: `assistant-${Date.now()}`,
        sender: "assistant",
        text: failure.text,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        action:
          failure.kind === "no-ai"
            ? { type: "ai-access", label: "Connect an AI" }
            : failure.kind === "signed-out"
              ? { type: "auth", label: "Sign in" }
              : { type: "retry", label: "Try again", query, mode: targetMode },
        liveSources: sourcesFound.length ? sourcesFound : undefined,
        searchedAt: sourcesFound.length ? new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : undefined,
        error: true,
        notice: failure.kind === "no-ai" || failure.kind === "signed-out",
      };
      setGuideMessages((prev) => [...prev, assistantMsg]);
    } finally {
      if (askAbortControllerRef.current === requestAbortController) {
        askAbortControllerRef.current = null;
      }
      setStreamingGuideText("");
      setResearchActivity([]);
      setActiveRunMode(null);
      setIsGuideThinking(false);
      setAskPhase(null);
    }
    return succeeded;
  }

  // Boot project workspace directly from assistant research findings
  const handleBootProjectFromResearch = useCallback(
    async (
      researchMessage: WebsiteAssistantMessage,
      formatOverride?: "OT-01" | "OT-10" | "OT-07" | "OT-22"
    ) => {
      const handoff = researchMessage.recommendedWorkspaceHandoff;
      const targetFormatId = formatOverride || handoff?.targetFormatId || "OT-10";

      if (!userEmail) {
        openAuth("signup", `Sign in or create an account to initialize ${handoff?.formatLabel || "an academic workspace"} from these findings.`, targetFormatId);
        return;
      }
      if (creating) return;

      setCreating(true);
      setCreatingFormatId(targetFormatId);
      setError(null);

      try {
        const currentIdx = guideMessages.findIndex((m) => m.id === researchMessage.id);
        const conversation = (currentIdx >= 0 ? guideMessages.slice(0, currentIdx + 1) : guideMessages).filter(
          (m) => m.id !== "init" && m.id !== "reset-assistant" && !m.error
        );
        const priorUserMsg = conversation.filter((m) => m.sender === "user").slice(-1)[0];

        const handoffPackage = buildWorkspaceHandoff({
          targetFormatId,
          messages: conversation.map((m) => ({ sender: m.sender, text: m.text })),
          answerText: researchMessage.text,
          question: handoff?.topic || researchMessage.originatingQuestion || priorUserMsg?.text,
          files: askThreadFiles,
          sources: handoff?.retrievedSources || researchMessage.citations || liveSourcesAsCitations(researchMessage.liveSources) || [],
          citationStyle: askCitationStyle,
          suggestedTitle: handoff?.suggestedTitle,
          wordCountTarget: handoff?.wordCountTarget,
        });
        const structuredSources = handoffPackage.sources;
        const intake = handoffPackage.intake;

        const project = await createProject(targetFormatId);

        await Promise.resolve(saveIntakeAnswers(project.projectId, intake)).catch(() => { });

        // Seed relational evidenceLedger / Gate G2 for every verified source
        if (typeof addManualSource === "function" && structuredSources.length > 0) {
          await Promise.allSettled(
            structuredSources.slice(0, 15).map((src) =>
              Promise.resolve(
                addManualSource(project.projectId, {
                  title: src.title,
                  authors: src.authors,
                  year: typeof src.year === "number" ? src.year : Number(src.year) || undefined,
                  venue: src.venue || undefined,
                  doi: src.doi || undefined,
                  url: src.url || undefined,
                  sourceType: src.doi ? "scholarly" : "web",
                  authorityTier: src.doi ? "A" : "B",
                })
              ).catch(() => {})
            )
          );
        }

        // Pre-seed verified claims and evidence bindings into Claim-Evidence Graph for Gate G2/G3
        try {
          const seedClaims = extractSeedClaimsFromSynthesis(
            researchMessage.text,
            structuredSources
          );
          if (typeof addClaim === "function" && seedClaims.length > 0) {
            for (const sc of seedClaims) {
              await Promise.resolve(addClaim(project.projectId, sc.claim as any)).catch(() => {});
              if (sc.binding && typeof bindEvidence === "function") {
                await Promise.resolve(bindEvidence(project.projectId, sc.binding as any)).catch(() => {});
              }
            }
          }
        } catch {
          // non-blocking
        }

        onOpen(project.projectId);
      } catch (err: any) {
        setError(err?.message || "Failed to initialize project from research findings.");
        setCreating(false);
        setCreatingFormatId(null);
      }
    },
    [userEmail, creating, openAuth, guideMessages, onOpen, askThreadFiles, askCitationStyle]
  );

  const handledNewFormatRef = useRef<string | null>(null);

  const [formatNotice, setFormatNotice] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const newFormat = params.get("newFormat");
    if (newFormat && !isCreatableFormat(newFormat)) {
      // A retired or unknown format (e.g. the old Research Proposal, OT-15): never start
      // a project in it; land on /projects and say why.
      setFormatNotice("That project type is no longer available. Start a new project in one of the formats below.");
      navigate("/projects", { replace: true });
      return;
    }
    if (newFormat && userEmail && !creating && handledNewFormatRef.current !== newFormat) {
      handledNewFormatRef.current = newFormat;
      handleCreate(newFormat);
      navigate("/projects", { replace: true });
    }
  }, [location.search, userEmail, creating, navigate, handleCreate]);

  const [projectToDelete, setProjectToDelete] = useState<ProjectView | null>(null);


  async function handleRecentAction(action: ScholarSidebarAction, item: ScholarSidebarProject) {
    if (action === "share") {
      if (item.projectId && isEphemeralProject(item.projectId)) {
        // A draft lives only in this browser; a shared link would dead-end elsewhere.
        showAppToast("This draft is kept in this browser until it is saved. Share it after saving.", "info", 6000);
        return;
      }
      const shareUrl = `${window.location.origin}${item.projectId ? `/projects/${encodeURIComponent(item.projectId)}` : "/"}`;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(shareUrl)
          .then(() => showAppToast("Project link copied to clipboard.", "success"))
          .catch(() => showAppToast(`Could not copy the link. Copy it yourself: ${shareUrl}`, "warning", 8000));
      }
    } else if (action === "pin") {
      setPinnedRecentIds((prev) =>
        prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id]
      );
    } else if (action === "rename") {
      const currentProj = projects?.find((p) => p.projectId === item.projectId);
      const currentDisplayTitle = getProjectDisplayName(currentProj, projects || []);
      const newTitle = await requestAppPrompt({
        title: "Rename project",
        label: "Project name",
        defaultValue: currentDisplayTitle || item.title,
        confirmLabel: "Rename",
      });
      if (newTitle && newTitle.trim() && newTitle.trim() !== currentDisplayTitle && item.projectId) {
        const trimmed = newTitle.trim();
        // Check for duplicate title against other existing projects (case-insensitive)
        if (isDuplicateProjectTitle(trimmed, item.projectId, [...(projects || []), ...draftProjects])) {
          showAppToast(`A project with the name "${trimmed}" already exists. Please choose a unique name.`, "error");
          return;
        }
        // A draft is renamed in this browser's store; there is no server row to update yet.
        if (isEphemeralProject(item.projectId)) {
          updateEphemeralProject(item.projectId, {
            title: trimmed,
            working_title: trimmed,
            assignment_title: trimmed,
          });
          setDraftProjects(listEphemeralProjects());
          return;
        }
        // Optimistic UI for Recents: update local React state instantly for a snappy UX
        const previousProjects = projects;
        setProjects((curr) =>
          curr
            ? curr.map((p) =>
              p.projectId === item.projectId
                ? {
                  ...p,
                  title: trimmed,
                  answers: {
                    ...p.answers,
                    title: trimmed,
                    working_title: trimmed,
                    assignment_title: trimmed,
                  },
                }
                : p
            )
            : []
        );

        // Handle backend database operations asynchronously in the background
        saveIntakeAnswers(item.projectId, {
          title: trimmed,
          working_title: trimmed,
          assignment_title: trimmed,
        }).catch((err) => {
          console.error("Failed to rename project:", err);
          // Rollback on failure
          setProjects(previousProjects);
          setError((err as Error).message || "Failed to rename project. Please try again.");
        });
      }
    } else if (action === "add-to-project") {
      if (item.projectId) {
        openProjectOrWorkspace(item.projectId);
      } else {
        scrollToProjects();
      }
    } else if (action === "delete") {
      if (item.projectId) {
        const found = projects?.find((p) => p.projectId === item.projectId);
        if (found) {
          setProjectToDelete(found);
        } else {
          setProjectToDelete({
            projectId: item.projectId,
            outputTypeId: "OT-01",
            answers: { title: item.title },
            intakeCompleteness: 0,
            hasDocument: false,
          } as unknown as ProjectView);
        }
      }
    }
  }

  async function handleConfirmDelete() {
    if (!projectToDelete) return;
    const targetId = projectToDelete.projectId;
    const previousProjects = projects;

    // 1. Instantly close the modal dialog without delay
    setProjectToDelete(null);

    // 2. Mark project as deleted immediately to prevent race conditions & ghost resurrection
    markProjectAsDeleted(targetId);

    // 3. Instantly filter the project out of the local state
    setProjects((curr) => (curr ? curr.filter((p) => p.projectId !== targetId) : []));

    // A draft never reached the server: remove it from this browser's store and stop there.
    if (isEphemeralProject(targetId)) {
      deleteEphemeralProject(targetId);
      setDraftProjects(listEphemeralProjects());
      return;
    }

    // Blank rows that share this project's title are hidden clones; delete them too
    // so the next list load does not show one of them in its place.
    const target = (previousProjects || []).find((p) => p.projectId === targetId);
    const hiddenClones =
      target && isBlankProject(target)
        ? (previousProjects || []).filter(
            (p) =>
              p.projectId !== targetId &&
              isBlankProject(p) &&
              p.outputTypeId === target.outputTypeId &&
              getProjectDisplayName(p, previousProjects || []) ===
                getProjectDisplayName(target, previousProjects || [])
          )
        : [];
    for (const c of hiddenClones) markProjectAsDeleted(c.projectId);

    // 4. Perform backend deletion
    try {
      if (!targetId.startsWith("demo-")) {
        await deleteProject(targetId);
        for (const c of hiddenClones) await deleteProject(c.projectId).catch(() => undefined);
      }
      // Re-sync project list with server in background, filtering out any deleted IDs
      const res = await listProjects();
      // listProjects already returns one row per id.
      setProjects(withoutDeletedProjects(res.items, deletedProjectIdsRef.current));
    } catch (e) {
      console.error("Failed to delete project:", e);
      // Rollback on failure
      unmarkProjectAsDeleted(targetId);
      setProjects(previousProjects);
      setError((e as Error).message || "Failed to delete project. Please try again.");
    }
  }


  // Close delete modal on Escape key
  useEffect(() => {
    if (!projectToDelete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setProjectToDelete(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [projectToDelete]);




  // The full-screen chat header shows what the thread is about, under the Ask Scholar title.
  const lastUserQuestion = guideMessages.filter((m) => m.sender === "user").slice(-1)[0]?.text ?? "";

  const mainPromptForm = (
    <AskPromptBox
      className="pointer-events-auto"
      value={mainPromptInput}
      onValueChange={setMainPromptInput}
      onSend={handleSendMainPrompt}
      attachments={mainAttachments}
      onRemoveAttachment={removeMainAttachment}
      onAttachFiles={handleMainFileSelect}
      isUploading={isMainUploadingAttachment}
      mode={mainAiMode}
      onModeChange={setMainAiMode}
      filters={askFilters}
      onFiltersChange={setAskFilters}
      isThinking={isGuideThinking}
      onStop={handleStopGuideGeneration}
      placeholder={isPhone ? "Ask a research question…" : "Ask a question, paste your brief, or drop files…"}
      ariaLabel="Research instructions or assignment guidelines"
      sendLabel="Send message"
      inputId="main-research-instruction-input"
      inputName="researchInstructions"
      minRows={2}
      maxHeightPx={120}
      inputRef={guideTextareaRef}
    >
      {!isAiSidebarOpen && (
        // The model in use belongs to the workspace, not to this box: it lives in the
        // header (see the Ask Scholar panel) so it is found the same way everywhere.
        <CitationStylePicker value={askCitationStyle} onChange={handleUpdateCitationStyle} direction="up" />
      )}
    </AskPromptBox>
  );

  return (
    <div
      // Anchoring the shell on the visible area also re-anchors every `fixed` child in
      // it (the phone composer bar is one), so there is exactly one bottom edge.
      style={visualViewportShellStyle({ height: visualViewportHeight, offsetTop: visualViewportOffset, keyboardOpen })}
      className="h-dvh w-full flex overflow-hidden bg-paper-cool dark:bg-ink-850 text-neutral-900 dark:text-white font-sans selection:bg-neutral-100 selection:text-ink-850"
    >
      {/* Mobile Backdrop Overlay */}
      {mobileMenuOpen && (
        <div
          className={`fixed inset-0 z-40 bg-black/40 backdrop-blur-xs ${isPhone ? "" : "md:hidden"} animate-in fade-in duration-150`}
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left sidebar: the one shared with Presentation Studio */}
      <ScholarSidebar
        asideRef={drawerRef}
        isPhone={isPhone}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        isCollapsed={!isSidebarOpen}
        onToggle={() => setIsSidebarOpen(false)}
        activeItem={activeView}
        onHome={() => {
          setMobileMenuOpen(false);
          setChoosing(false);
          setSidebarTab("projects");
          setIsAiSidebarOpen(false);
          setActiveView("projects");
          navigate("/");
          scrollToProjects();
        }}
        showTabs={true}
        sidebarTab={sidebarTab}
        onSidebarTabChange={(nextTab) => {
          setSidebarTab(nextTab);
          if (nextTab === "chats") {
            setChoosing(false);
            setActiveView("projects");
            if (isPhone) {
              if (!hasStartedChatting) {
                setIsAiSidebarOpen(false);
                if (location.pathname === "/projects" && new URLSearchParams(location.search).get("tab") !== "ask") {
                  navigate("/projects?tab=ask");
                }
                window.setTimeout(() => guideTextareaRef.current?.focus(), 100);
              } else {
                setIsAiSidebarOpen(true);
                window.setTimeout(() => guideInputRef.current?.focus(), 100);
              }
            } else {
              setIsAiSidebarOpen(true);
              window.setTimeout(() => guideInputRef.current?.focus(), 100);
            }
          } else {
            setIsAiSidebarOpen(false);
            if (isPhone && location.pathname === "/projects" && new URLSearchParams(location.search).get("tab") === "ask") {
              navigate("/projects");
            }
          }
        }}
        onNewChat={() => {
          setMobileMenuOpen(false);
          setChoosing(false);
          setActiveView("projects");
          handleStartNewAskThread();
        }}
        chats={askThreads.map((t): ScholarSidebarChat => ({
          id: t.id,
          title: t.title,
          updatedAt: t.updatedAt,
          updatedAtIso: t.updatedAtIso,
          promptCount: t.messages.filter((m) => m.sender === "user").length,
        }))}
        activeChatId={hasStartedChatting ? activeAskThreadId : undefined}
        onSelectChat={(chat) => {
          const thread = askThreads.find((t) => t.id === chat.id);
          if (!thread) return;
          setMobileMenuOpen(false);
          setChoosing(false);
          setActiveView("projects");
          setSidebarTab("chats");
          setActiveAskThreadId(thread.id);
          setAskThreadFiles(thread.files ?? []);
          // The sync listing ships metadata only; the messages load when the
          // conversation is actually opened, then land in the local list too.
          if (thread.messages.length === 0 && !thread.contentComplete && (thread.messageCount ?? 0) > 0) {
            void fetchAskScholarThreadFromServer(thread.id, userEmail).then((full) => {
              if (!full) return;
              setGuideMessages(full.messages);
              setAskThreadFiles(full.files ?? []);
              setAskThreads((prev) => {
                const next = prev.map((t) => (t.id === full.id ? full : t));
                saveLocalAskScholarThreads(next, userEmail);
                return next;
              });
            });
          }
          setGuideMessages(thread.messages);
          if (thread.citationStyle && ASK_SCHOLAR_CITATION_STYLES.some((st) => st.id === thread.citationStyle)) {
            setAskCitationStyle(thread.citationStyle as AskCitationStyleId);
          }
          setIsAiSidebarOpen(true);
        }}
        onDeleteChat={(chat) => {
          setAskThreads((prev) => {
            const next = prev.filter((item) => item.id !== chat.id);
            saveLocalAskScholarThreads(next, userEmail);
            return next;
          });
          if (chat.id === activeAskThreadId) {
            setGuideMessages([]);
            setAskThreadFiles([]);
            setActiveAskThreadId(`thread-${Date.now()}`);
          }
          void deleteAskScholarThreadOnServer(chat.id, userEmail);
        }}
        onNewProject={() => {
          setMobileMenuOpen(false);
          setSidebarTab("projects");
          setIsAiSidebarOpen(false);
          setActiveView("projects");
          if (isPhone && location.pathname === "/projects" && new URLSearchParams(location.search).get("tab") === "ask") {
            navigate("/projects");
          }
          if (!userEmail) {
            openAuth("signin", "Sign in or create an account to start a new research project.");
            return;
          }
          setChoosing(true);
        }}
        onOpenSourcesFinder={() => {
          setMobileMenuOpen(false);
          navigate("/sources-finder");
        }}
        onOpenLiteratureGapMapper={() => {
          setMobileMenuOpen(false);
          navigate("/literature-gap-mapper");
        }}
        onOpenCitationAudit={() => {
          setMobileMenuOpen(false);
          navigate("/citation-audit");
        }}
        onOpenAiAccess={() => {
          setMobileMenuOpen(false);
          if (!userEmail) {
            openAuth("signin", "Sign in to configure AI provider keys and models.");
            return;
          }
          setActiveView("ai-access");
          onOpenAiAccess?.();
        }}
        onOpenAskScholar={() => {
          setMobileMenuOpen(false);
          toggleAskScholar();
        }}
        askScholarExpanded={isAiSidebarOpen}
        onOpenSettings={
          onOpenAccountSettings
            ? () => {
                setMobileMenuOpen(false);
                onOpenAccountSettings();
              }
            : undefined
        }
        projectsNotice={
          <>
            {userEmail && projectsLoadError && (
              <div role="alert" className="mt-6 mx-1 rounded-xl border-0 bg-[color:var(--state-warning-subtle)] px-3 py-2.5 text-xs text-[color:var(--text-primary)] flex flex-col gap-2">
                <span>{projectsLoadError}</span>
                <button
                  type="button"
                  onClick={projectsLoadNeedsSignIn ? () => openAuth("signin", "Sign in again to see your projects.") : load}
                  className="self-start px-3 py-1 rounded-lg border-0 bg-[color:var(--surface-raised)] font-semibold hover:bg-[color:var(--surface-hover)] cursor-pointer"
                >
                  {/* "Sign in again", not "Sign in": this banner can sit beside the real sign-in form,
                      and two buttons with the same name are ambiguous (and broke the E2E sign-in step). */}
                  {projectsLoadNeedsSignIn ? "Sign in again" : "Try again"}
                </button>
              </div>
            )}
            {userEmail && projects === null && !projectsLoadError && (
              <p role="status" className="mt-6 px-3 text-xs text-[color:var(--text-secondary)]">Loading your projects…</p>
            )}
          </>
        }
        showProjects={Boolean(userEmail && projects && recentProjectsList.length > 0)}
        projects={isMounted ? recentProjectsList.map((p) => ({ ...p, type: p.outputTypeId === "OT-22" ? "presentation" as const : "document" as const, isPinned: pinnedRecentIds.includes(p.id), isDraft: p.isDraft })) : []}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onSelectProject={(item) => {
          setMobileMenuOpen(false);
          setActiveView("projects");
          if (item.projectId) openProjectOrWorkspace(item.projectId);
          else scrollToProjects();
        }}
        onProjectAction={handleRecentAction}
        footer={
          <UserAccountMenu
            userEmail={userEmail}
            onOpenAccountSettings={onOpenAccountSettings}
            onOpenAuth={openAuth}
            dropUp={true}
            variant="sidebar"
          />
        }
      />

      {/* Main Content Area (Center Pane) */}
      <main inert={isPhone && mobileMenuOpen} className={`${isLandingPage && isAiSidebarOpen
        ? "hidden"
        : "flex-1 flex flex-col h-dvh w-full bg-paper-cool dark:bg-ink-850 overflow-hidden text-neutral-900 dark:text-white scholar-scrollbar relative transition-all duration-300 ease-in-out"
        }`}>
        {/* Sticky Top Bar for Sidebar Toggle on Desktop & Mobile */}
        <div className="apple-glass-header sticky top-0 z-20 px-4 sm:px-6 py-3 flex items-center justify-between bg-paper-cool/85 dark:bg-ink-850/85 backdrop-blur-md border-b border-neutral-200 dark:border-white/10 shrink-0">
          <div className="flex items-center gap-3">
            {/* Mobile Drawer Trigger Button */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className={`${isPhone ? "" : "md:hidden"} p-2 rounded-xl border border-neutral-200 dark:border-white/10 bg-neutral-900/5 dark:bg-white/5 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-900/10 dark:hover:bg-white/10 cursor-pointer`}
              aria-label="Open navigation"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
              </svg>
            </button>



            {/* Reopens a collapsed sidebar. While it is open, its own « button is the one control. */}
            {!isPhone && !isSidebarOpen && (
              <button
                type="button"
                onClick={() => setIsSidebarOpen(true)}
                className="hidden md:flex items-center gap-2 px-3 py-1.5 rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] text-xs font-medium cursor-pointer transition-all animate-in fade-in"
                title="Expand sidebar"
                aria-label="Expand sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
                <span aria-hidden="true">Expand sidebar</span>
              </button>
            )}
          </div>

          {/* Top Bar Right: AI Assistant Toggle & Guest Mode (hidden inside AI Access which has its own header) */}
          {activeView !== "ai-access" && (
          <div className="flex items-center gap-2.5">
            {userEmail ? (
              activeView !== "projects" && (
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenAiAccess) onOpenAiAccess();
                    else setActiveView("ai-access");
                  }}
                  className={`${isAiSidebarOpen ? "hidden 2xl:inline-flex" : "hidden sm:inline-flex"
                    } items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-colors border-0 cursor-pointer shadow-[var(--shadow-sm)] ${effectiveAiConnected
                      ? "bg-[color:var(--state-success-subtle)] text-[color:var(--state-success)] hover:opacity-90"
                      : "bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]"
                    }`}
                  title="AI Access • Click to manage credits or providers"
                  aria-label={`${aiPillLabel}, AI status`}
                  data-testid="active-ai-pill"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${effectiveAiConnected ? "bg-[color:var(--state-success)] animate-pulse" : "bg-[color:var(--text-muted)]"}`} />
                  <span>{aiPillLabel}</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => openAuth("signin", "Sign in to start with 100,000 Free Scholar AI Credits.")}
                className="inline-flex items-center gap-1.5 min-h-9 sm:min-h-0 px-3.5 sm:px-3 py-1.5 rounded-full text-xs font-medium transition-colors border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer shadow-[var(--shadow-sm)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)]"
                title="Sign in to claim 100,000 Free Scholar AI Credits"
              >
                <span className="hidden sm:inline-block w-1.5 h-1.5 rounded-full bg-[color:var(--state-success)]" />
                <span className="sm:hidden font-semibold">Sign in</span>
                <span className="hidden sm:inline">Sign in · 100k Free Credits</span>
              </button>
            )}

            {/* Theme switch lives only in the sidebar (desktop and phone drawer) — not duplicated in the top bar. */}

            {userEmail && activeView === "projects" && !isAiSidebarOpen && (
              <AiModelSwitcher
                testId="active-ai-pill"
                fallbackLabel={aiPillLabel}
                connectedOverride={effectiveAiConnected}
                onChangeModel={openModelSettings}
              />
            )}

            {/* AI Assistant Toggle Button. On a phone it only appears once a chat exists: before that the whole screen is Ask Scholar, so the button had nothing to open. */}
            {/* The open sidebar already has an Ask Scholar entry; this button stands in for it only when the sidebar is collapsed. */}
            {!isAiSidebarOpen && !isPhone && !isSidebarOpen && (
              <button
                type="button"
                onClick={openAskScholar}
                title="Ask Scholar"
                className="h-9 w-9 md:w-auto md:px-3.5 md:gap-2 rounded-full transition-all duration-200 flex items-center justify-center cursor-pointer shadow-[var(--shadow-sm)] border-0 bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] animate-in fade-in zoom-in-95 duration-150"
                aria-label="Ask Scholar panel"
              >
                <Lightbulb className="w-4 h-4 stroke-[1.9]" />
                <span aria-hidden="true" className="hidden md:inline text-xs font-semibold">Ask Scholar</span>
              </button>
            )}

            {/* Persistent search at the far right: opens the command palette (same as ⌘K / Ctrl+K). */}
            <button
              type="button"
              onClick={() => setIsCommandPaletteOpen(true)}
              className="flex items-center gap-2 min-h-9 px-3 rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] shadow-[var(--shadow-sm)] text-xs font-medium cursor-pointer transition-colors"
              aria-label="Search (Command K)"
              data-testid="topbar-search"
            >
              <Search className="w-4 h-4" aria-hidden="true" />
              <span className="hidden md:inline">Search</span>
              <kbd className="hidden md:inline px-1.5 py-0.5 rounded bg-[color:var(--surface-inset)] text-[10px] font-semibold text-[color:var(--text-muted)]">⌘K</kbd>
            </button>
          </div>
          )}
        </div>

        {/* Dynamic Central Content (AI Access, or Projects reading column) */}
        {activeView === "ai-access" ? (
          <div className="flex-1 overflow-y-auto w-full relative">
            <Suspense fallback={<LazyScreenFallback />}>
              <AiAccessPage
                onClose={onBackToWorkspace ?? handleCloseCentralView}
                section={aiAccessSection}
                onSectionChange={onAiAccessSectionChange}
                openedProvider={aiAccessProvider}
                workspace={aiAccessWorkspace}
                backLabel={aiAccessWorkspace ? WORKSPACE_LABEL[aiAccessWorkspace] : undefined}
              />
            </Suspense>
          </div>
        ) : choosing ? (
          <div className="flex-1 flex flex-col items-center justify-center px-4 overflow-y-auto scholar-scrollbar">
            <div className="w-full max-w-4xl my-auto py-6">
              <ChooseOutputType
                types={types}
                creating={creating}
                onPick={handleCreate}
                onCancel={() => setChoosing(false)}
                onOpenWorkspace={(route) => {
                  setChoosing(false);
                  navigate(route);
                }}
              />
            </div>
          </div>
        ) : (
          <>
            {/* Scrollable / Flexible Center Area */}
            <div className="flex-1 flex flex-col items-center justify-start md:justify-center px-4 sm:px-6 overflow-y-auto scholar-scrollbar">
              <div className={`w-full max-w-5xl flex flex-col items-center gap-6 pb-4 ${isPhone ? "pt-3" : "my-auto"}`}>
                {/* Onboarding welcome banner */}
                {welcomeVisible && (
                  <div
                    role="status"
                    className="w-full rounded-2xl border-0 bg-[color:var(--surface-raised)] p-5 flex items-start justify-between gap-4 shadow-[var(--shadow-sm)]"
                  >
                    <div className="flex items-start gap-4">
                      <div className="w-10 h-10 rounded-xl bg-[color:var(--accent-solid)] text-[color:var(--text-inverse)] flex items-center justify-center flex-shrink-0 shadow-[var(--shadow-sm)]">
                        <ScholarCoreLogo size="sm" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-neutral-900 dark:text-gray-100 font-sans">Welcome to your Scholar Workspace</p>
                        <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-1 font-normal leading-relaxed font-sans">
                          Select an academic workspace to begin, or find authentic sources for a paper title.
                        </p>
                      </div>
                      <div className="flex items-center justify-center gap-1.5 mt-2" aria-hidden="true">
                        <span className="w-1.5 h-1.5 rounded-full bg-neutral-800 dark:bg-white" />
                        <span className="w-1.5 h-1.5 rounded-full bg-neutral-300 dark:bg-white/25" />
                        <span className="w-1.5 h-1.5 rounded-full bg-neutral-300 dark:bg-white/25" />
                      </div>
                    </div>
                    <button
                      aria-label="Dismiss"
                      onClick={() => setWelcomeVisible(false)}
                      className="p-1.5 rounded-full text-neutral-400 hover:text-neutral-700 dark:hover:text-gray-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                )}

                {formatNotice && (
                  <div role="status" data-testid="format-retired-notice" className="w-full rounded-xl border-0 bg-[color:var(--surface-raised)] shadow-[var(--shadow-sm)] px-4 py-3 text-xs text-[color:var(--text-primary)] flex items-center justify-between gap-3">
                    <span>{formatNotice}</span>
                    <button type="button" onClick={() => setFormatNotice(null)} className="shrink-0 font-semibold underline cursor-pointer">
                      Dismiss
                    </button>
                  </div>
                )}

                {/* Error Alert */}
                {error && (
                  <div className="w-full rounded-xl border-0 bg-[color:var(--state-danger-subtle)] px-5 py-3.5 text-[color:var(--state-danger)] text-xs font-medium flex items-center gap-3">
                    <svg className="w-4 h-4 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <span className="font-semibold font-sans">{error}</span>
                  </div>
                )}

                {/* Mobile New Chat View: Centered Ask Scholar greeting + compact borderless quick-launch pills above the composer */}
                {isPhone && !isAiSidebarOpen ? (
                  <div className="w-full flex flex-col items-center justify-center text-center gap-5 pt-10 pb-28">
                    <div className="w-11 h-11 rounded-2xl bg-[color:var(--accent-solid)] shadow-[var(--shadow-sm)] flex items-center justify-center text-[color:var(--text-inverse)]">
                      <ScholarCoreLogo size="sm" />
                    </div>
                    <div className="space-y-1.5 max-w-xs">
                      <h1 className="text-lg font-semibold tracking-tight text-[color:var(--text-primary)]">
                        Ask Scholar
                      </h1>
                      <p className="text-xs text-[color:var(--text-secondary)] leading-relaxed">
                        Verify scholarly claims or launch an academic workspace below.
                      </p>
                    </div>
                    <div className="w-full flex gap-2.5 overflow-x-auto no-scrollbar py-1 px-1">
                      {FORMAT_TILES.map((tile) => {
                        const tileTheme = getFormatTileTheme(tile.id);
                        return (
                          <button
                            key={tile.id}
                            type="button"
                            aria-label={`${tile.label} — ${tile.guidance}`}
                            onClick={() => {
                              if (creating) return;
                              if (!userEmail) {
                                openAuth("signin", `Sign in to boot your ${tile.label} workspace.`, tile.id);
                                return;
                              }
                              const workspaceRoute = workspaceTileRoute(tile.id);
                              if (workspaceRoute) {
                                navigate(workspaceRoute);
                                return;
                              }
                              handleCreate(tile.id);
                            }}
                            className="shrink-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl border-0 bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] shadow-[var(--shadow-sm)] text-left transition-all cursor-pointer"
                          >
                            <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${tileTheme.badgeBg}`}>
                              <FormatIcon id={tile.id} className="w-3.5 h-3.5" />
                            </span>
                            <span className="text-xs font-semibold text-[color:var(--text-primary)] whitespace-nowrap">{tile.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : !isAiSidebarOpen ? (
                  <>
                    <div className="sr-only">
                      <h1>
                        Where will your research begin?
                      </h1>
                    </div>

                    <div className="relative w-full max-w-5xl mx-auto">
                      <button
                        type="button"
                        aria-label="Previous workspaces"
                        disabled={creating || homeCarouselIndex === 0}
                        onClick={() => scrollHomeCarouselTo(Math.max(0, homeCarouselIndex - homeCarouselPageSize))}
                        className="flex absolute -left-2 md:-left-5 top-1/2 z-10 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] shadow-[var(--shadow-md)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-0 disabled:cursor-default cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label="Next workspaces"
                        disabled={creating || homeCarouselIndex >= FORMAT_TILES.length - 1}
                        onClick={() => scrollHomeCarouselTo(Math.min(FORMAT_TILES.length - 1, homeCarouselIndex + homeCarouselPageSize))}
                        className="flex absolute -right-2 md:-right-5 top-1/2 z-10 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] shadow-[var(--shadow-md)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-0 disabled:cursor-default cursor-pointer"
                      >
                        <ArrowRight className="w-4 h-4" aria-hidden="true" />
                      </button>
                      <div
                        ref={homeCarouselRef}
                        onScroll={handleHomeCarouselScroll}
                        className="flex w-full gap-5 overflow-x-auto snap-x snap-mandatory pb-2 no-scrollbar transition-all duration-300"
                      >
                        {FORMAT_TILES.map((tile) => {
                          const isBootingThis = creatingFormatId === tile.id;
                          const isOtherBooting = creating && !isBootingThis;
                          const tileTheme = getFormatTileTheme(tile.id);
                          return (
                            <button
                              key={tile.id}
                              type="button"
                              aria-label={`${tile.label} — ${tile.guidance}`}
                              onClick={() => {
                                if (creating) return;
                                if (!userEmail) {
                                  openAuth("signin", `Sign in to boot your ${tile.label} workspace.`, tile.id);
                                  return;
                                }
                                const workspaceRoute = workspaceTileRoute(tile.id);
                                if (workspaceRoute) {
                                  navigate(workspaceRoute);
                                  return;
                                }
                                handleCreate(tile.id);
                              }}
                              disabled={isOtherBooting}
                              className={`apple-card group shrink-0 w-[85%] sm:w-[46%] lg:w-[31.5%] snap-start bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] border-0 rounded-2xl p-6 transition-all duration-200 hover:-translate-y-1 shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow-md)] cursor-pointer flex flex-col justify-between min-h-[14.5rem] text-left relative ${isOtherBooting
                                ? "opacity-50 cursor-not-allowed"
                                : isBootingThis
                                  ? "ring-2 ring-[color:var(--focus-ring)] cursor-wait"
                                  : ""
                                }`}
                            >
                              <div>
                                <div className="flex items-center justify-between w-full">
                                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform duration-200 group-hover:scale-105 ${tileTheme.badgeBg}`}>
                                    {isBootingThis ? (
                                      <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                                    ) : (
                                      <FormatIcon id={tile.id} className="w-4 h-4" />
                                    )}
                                  </div>
                                  <ArrowRight className="w-4 h-4 text-[color:var(--text-muted)] opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200" aria-hidden="true" />
                                </div>
                                <h2 className="text-[15px] font-semibold tracking-tight text-[color:var(--text-primary)] leading-snug mt-4">
                                  {tile.label}
                                </h2>
                                <p className="text-[12.5px] leading-relaxed font-normal text-[color:var(--text-secondary)] mt-2">
                                  {tile.guidance}
                                </p>
                              </div>

                              <ul className="pt-3 mt-4 flex flex-col gap-1 text-xs sm:text-[11.5px] text-[color:var(--text-muted)] font-sans leading-tight">
                                {((tile.specs || tile.footer).split(" · ")).map((part, idx) => (
                                  <li key={idx} className="font-medium">{part}</li>
                                ))}
                              </ul>
                            </button>
                          );
                        })}
                      </div>
                      {homePageCount > 1 && (
                        <div className="mt-3 flex items-center justify-center gap-2" role="group" aria-label="Workspace pages">
                          {Array.from({ length: homePageCount }, (_, page) => (
                            <button
                              key={page}
                              type="button"
                              aria-label={`Workspace page ${page + 1}`}
                              aria-current={homeActivePage === page ? "true" : undefined}
                              disabled={creating}
                              onClick={() => scrollHomeCarouselToPage(page)}
                              className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer disabled:cursor-default ${homeActivePage === page
                                ? "w-6 bg-[color:var(--text-primary)]"
                                : "w-1.5 bg-[color:var(--border-default)] hover:bg-[color:var(--text-muted)]"
                                }`}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="text-center py-8 flex flex-col items-center gap-3 animate-in fade-in duration-200">
                    <div className="w-10 h-10 rounded-2xl bg-neutral-100 dark:bg-white/10 text-neutral-700 dark:text-neutral-200 flex items-center justify-center">
                      <Lightbulb className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-semibold text-neutral-900 dark:text-white">Ask Scholar is open</h2>
                      <p className="text-xs text-neutral-600 dark:text-neutral-400 mt-0.5">
                        Your research inquiry is active in full screen.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 mt-1">
                      <button
                        type="button"
                        onClick={() => setIsAiSidebarOpen(true)}
                        className="px-3.5 py-1.5 rounded-xl bg-neutral-900 dark:bg-white text-white dark:text-neutral-900 text-xs font-medium hover:bg-neutral-800 dark:hover:bg-neutral-100 transition-colors shadow-xs cursor-pointer"
                      >
                        Open full-screen Ask
                      </button>
                      <button
                        type="button"
                        onClick={() => setGuideMessages([])}
                        className="px-3.5 py-1.5 rounded-xl bg-neutral-100 dark:bg-white/10 text-neutral-700 dark:text-neutral-300 text-xs font-medium hover:bg-neutral-200 dark:hover:bg-white/15 transition-colors cursor-pointer"
                      >
                        Show Deliverables
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Main AI Prompt Bar — fixed at bottom on mobile, sticky on desktop/tablet.
                Hidden when Ask Scholar drawer is open so two prompt bars never compete visually */}
              {isPhone ? (
                !isAiSidebarOpen && (
                  <section
                    aria-label="Ask Scholar"
                    data-testid="main-prompt-bar-wrapper"
                    className={`fixed inset-x-0 bottom-0 z-20 w-full pointer-events-none bg-gradient-to-t from-paper-cool dark:from-ink-850 via-paper-cool/95 dark:via-ink-850/95 to-transparent px-4 pt-3 ${composerBottomPad}`}
                  >
                    <div className="w-full max-w-5xl mx-auto pointer-events-auto">
                      {mainPromptForm}
                    </div>
                  </section>
                )
              ) : (
                <div
                  data-testid="main-prompt-bar-wrapper"
                  className={
                    isAiSidebarOpen
                      ? "hidden"
                      : "sticky bottom-0 z-20 w-full relative pointer-events-none flex flex-col justify-start bg-gradient-to-t from-paper-cool dark:from-ink-850 via-paper-cool/95 dark:via-ink-850/95 to-transparent px-4 sm:px-6 pb-3.5"
                  }
                >
                  <div className="w-full max-w-5xl mx-auto relative pointer-events-auto flex flex-col items-center">
                    {mainPromptForm}
                  </div>
                </div>
              )}
          </>
        )}

      </main>

      {/* Secondary View (Right Panel / Full-Screen Landing Chat): Module 3.2 AI Assistant */}
      <div
        // Full screen it is the page's main content (the column beside it is hidden); docked, a side panel.
        role={isAiSidebarOpen && isLandingPage ? "main" : "complementary"}
        aria-label="Ask Scholar assistant"
        style={
          isAiSidebarOpen && !isLandingPage
            ? { width: `min(${aiSidebarWidth}px, 100vw)` }
            : undefined
        }
        className={`h-full max-h-[100dvh] bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)] flex flex-col relative transition-all duration-300 ease-in-out ${isAiSidebarOpen
          ? isLandingPage
            ? "flex-1 w-full min-w-0 border-none shadow-none z-20 translate-x-0"
            : "shrink-0 shadow-2xl border-0 z-30 w-full max-w-[calc(100vw-1rem)] translate-x-0"
          : "hidden w-0 max-w-0 translate-x-full overflow-hidden border-none pointer-events-none"
          } ${isResizingAiSidebar ? "transition-none select-none" : ""
          }`}
        aria-hidden={!isAiSidebarOpen}
      >
        {/* Resizable Split-Pane Drag Divider on Left Edge (hidden on full-screen landing page or split canvas) */}
        {isAiSidebarOpen && (
          <div
            onMouseDown={(e) => {
              e.preventDefault();
              setIsResizingAiSidebar(true);
            }}
            className={`${isLandingPage ? "hidden" : "hidden sm:flex"} absolute left-0 top-0 bottom-0 w-2.5 -ml-1 cursor-col-resize hover:bg-neutral-400/25 active:bg-neutral-400/40 transition-colors z-40 items-center justify-center select-none group`}
            title="Drag to resize panel (360px - 750px)"
          >
            <div className="w-0.5 h-8 bg-neutral-300 dark:bg-white/20 rounded-full group-hover:bg-neutral-500 transition-colors" />
          </div>
        )}

        {isAiSidebarOpen && (
          <>
            <section aria-label="Ask Scholar conversation" className="h-full flex flex-col w-full">
              {/* Minimal floating header: no History popover clutter, clean ChatGPT alignment */}
              <header className="px-4 sm:px-6 py-3 border-0 flex items-center justify-between shrink-0 bg-[color:var(--surface-canvas)]/90 backdrop-blur-md sticky top-0 z-20">
                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                  {isPhone && (
                    <button
                      type="button"
                      onClick={() => setIsAiSidebarOpen(false)}
                      aria-label="Back"
                      className="-ml-2 w-11 h-11 shrink-0 rounded-full flex items-center justify-center text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 active:scale-95 transition cursor-pointer focus-visible:outline-2 focus-visible:outline-[color:var(--focus-ring)]"
                    >
                      <ChevronLeft className="w-5 h-5" aria-hidden="true" />
                    </button>
                  )}
                  {isLandingPage && (
                    <button
                      type="button"
                      onClick={() => setMobileMenuOpen(true)}
                      className={`${isPhone ? "" : "md:hidden"} p-2 rounded-lg border border-neutral-200 dark:border-white/10 bg-neutral-900/5 dark:bg-white/5 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-900/10 dark:hover:bg-white/10 cursor-pointer`}
                      aria-label="Open navigation"
                    >
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                      </svg>
                    </button>
                  )}
                  {isLandingPage && !isPhone && !isSidebarOpen && (
                        <button
                          type="button"
                          onClick={() => setIsSidebarOpen(true)}
                          className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-white/10 bg-neutral-900/5 dark:bg-white/5 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-900/10 dark:hover:bg-white/10 text-xs font-medium cursor-pointer transition-all"
                          title="Expand sidebar"
                          aria-label="Expand sidebar"
                        >
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                            <rect x="3" y="3" width="18" height="18" rx="2" strokeWidth="1.5" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 3v18" />
                            <path strokeLinecap="round" strokeLinejoin="round" d="M13 15l3-3-3-3" />
                          </svg>
                          <span>Open Sidebar</span>
                        </button>
                  )}
                  <div className="min-w-0 flex flex-col items-start gap-0.5">
                    {/* No separate "AI connected" dot: the model pill in this header states it
                        (its own icon is tinted), so the header shows one AI object, not two. */}
                    <div className="flex items-center gap-2">
                      <h2 className="text-base sm:text-sm font-semibold text-neutral-900 dark:text-neutral-100 tracking-tight whitespace-nowrap truncate">
                        Ask Scholar
                      </h2>
                    </div>
                    {isPhone && hasStartedChatting && lastUserQuestion && (
                      <p className="max-w-full truncate text-[11px] text-neutral-500 dark:text-neutral-400">
                        {lastUserQuestion}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
                  {/* The model answering this workspace: in the header, the same place the
                      presentation and studio workspaces keep theirs — not in the composer. */}
                  {userEmail && (
                    <AiModelSwitcher
                      compact={isPhone}
                      testId="active-ai-pill"
                      fallbackLabel={aiPillLabel}
                      connectedOverride={effectiveAiConnected}
                      onChangeModel={openModelSettings}
                    />
                  )}
                  {isPhone && hasStartedChatting && (
                    <button
                      type="button"
                      onClick={handleStartNewAskThread}
                      className="inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--focus-ring)] dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white"
                      title="Start a new Ask"
                      aria-label="New Ask"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span className="sr-only">New Ask</span>
                    </button>
                  )}

                  {!isPhone && (
                    <button
                      type="button"
                      onClick={() => setIsAiSidebarOpen(false)}
                      className="p-1.5 text-neutral-400 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100 rounded-lg hover:bg-neutral-100 dark:hover:bg-white/10 transition cursor-pointer"
                      title="Close Assistant"
                      aria-label="Close Assistant"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </header>

              {/* Chat Canvas (flex-1 overflow-y-auto) */}
              <div ref={chatCanvasRef} onScroll={handleChatScroll} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 text-sm scholar-scrollbar">
                {/* Chat Canvas: workspace cards belong on Home/Projects, never in Chat */}
                <div className={isLandingPage ? "w-full max-w-3xl mx-auto space-y-5 py-2" : "space-y-4"}>
                    {guideMessages.length === 0 && !isGuideThinking && (
                      <div className="flex flex-col items-center justify-center text-center py-16 px-4 gap-3">
                        <div className="w-11 h-11 rounded-2xl bg-[color:var(--accent-solid)] shadow-[var(--shadow-sm)] flex items-center justify-center text-[color:var(--text-inverse)]">
                          <ScholarCoreLogo size="sm" />
                        </div>
                        <h3 className="text-base font-semibold text-[color:var(--text-primary)]">
                          What are you researching?
                        </h3>
                        <p className="text-xs text-[color:var(--text-secondary)] max-w-sm leading-relaxed">
                          Ask a scholarly question, attach a brief or paper, or enable Deep Research below.
                        </p>
                      </div>
                    )}
                    {guideMessages.map((msg) => {
                      if (isResearchPlanMessage(msg) && msg.deepResearchState?.phase !== "plan_proposed") {
                        return null;
                      }
                      return (
                      <div
                        key={msg.id}
                        data-message-id={msg.id}
                        data-message-sender={msg.sender}
                        className={`group flex flex-col ${msg.sender === "user" ? "items-end" : "items-start"}`}
                      >
                        {msg.sender === "user" && !isGuideThinking && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingUserMsgId(msg.id);
                              setEditingUserMsgText(msg.text);
                            }}
                            className="mb-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-neutral-400 opacity-0 transition-opacity hover:text-neutral-700 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100 dark:hover:text-neutral-200"
                            title="Edit and resubmit message"
                            aria-label="Edit message"
                          >
                            <Pencil className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Edit</span>
                          </button>
                        )}

                        <div
                          className={`leading-relaxed ${isPhone ? "text-[16px]" : "text-[15px]"} ${msg.sender === "user"
                            ? "max-w-[88%] rounded-3xl rounded-br-lg bg-neutral-100 px-4 py-2.5 text-neutral-900 dark:bg-white/10 dark:text-neutral-100"
                            : msg.notice
                              ? "w-full rounded-2xl border border-[color:var(--border-default)] bg-[color:var(--surface-inset)] px-4 py-3 text-[color:var(--text-primary)]"
                            : msg.error
                              ? "w-full rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-neutral-900 dark:border-red-900/40 dark:bg-red-950/20 dark:text-neutral-200"
                              : "w-full px-0.5 text-neutral-900 dark:text-neutral-100"
                            }`}
                        >
                          {/* User Attachments Display */}
                          {msg.attachments && msg.attachments.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mb-2">
                              {msg.attachments.map((att, aIdx) => (
                                <div
                                  key={aIdx}
                                  className="flex items-center gap-1.5 rounded-lg bg-black/5 px-2 py-1 text-xs text-neutral-700 dark:bg-white/10 dark:text-neutral-200"
                                >
                                  <FileText className="w-3.5 h-3.5" />
                                  <span className="truncate max-w-[150px] font-medium text-xs">{att.name}</span>
                                </div>
                              ))}
                            </div>
                          )}

                          {msg.sender === "assistant" ? (
                            <div className="space-y-3">
                              <div>
                                {msg.mode === "deep-research" && !msg.error && !isPendingResearchPlan(msg) && (
                                  <ResearchReportHeader
                                    found={msg.searchedCount}
                                    readInFull={(msg.citations || []).filter((c) => c.fullTextRead).length}
                                    cited={msg.citedCount ?? msg.citations?.length}
                                  />
                                )}
                                {renderFormattedGuideText(
                                  msg.citations && msg.citations.length > 0 ? stripRawReferencesSection(msg.text) : msg.text,
                                  msg.citations && msg.citations.length > 0 ? msg.citations : liveSourcesAsCitations(msg.liveSources),
                                  askCitationStyle,
                                  handleFocusCitationInGraph,
                                  msg.id
                                )}
                              </div>
                            </div>
                          ) : editingUserMsgId === msg.id ? (
                            <div className="flex flex-col gap-2 min-w-[240px] sm:min-w-[320px]">
                              <textarea
                                rows={2}
                                value={editingUserMsgText}
                                onChange={(e) => setEditingUserMsgText(e.target.value)}
                                className="w-full rounded-lg p-2 text-xs bg-white dark:bg-ink-750 text-neutral-900 dark:text-neutral-100 border border-neutral-300 dark:border-white/15 focus:outline-none resize-none"
                              />
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingUserMsgId(null);
                                    setEditingUserMsgText("");
                                  }}
                                  className="px-2.5 py-1 rounded-md text-xs text-neutral-700 dark:text-neutral-300 bg-neutral-200/70 dark:bg-white/10 hover:bg-neutral-200 dark:hover:bg-white/20 transition-colors cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextText = editingUserMsgText.trim();
                                    if (!nextText) return;
                                    const msgIndex = guideMessages.findIndex((m) => m.id === msg.id);
                                    const baseHistory = msgIndex >= 0 ? guideMessages.slice(0, msgIndex) : guideMessages;
                                    setEditingUserMsgId(null);
                                    setEditingUserMsgText("");
                                    handleSendGuideMessage(nextText, undefined, undefined, baseHistory);
                                  }}
                                  className="px-2.5 py-1 rounded-md text-xs font-semibold bg-neutral-800 text-white dark:bg-white dark:text-neutral-900 hover:opacity-90 transition-opacity cursor-pointer"
                                >
                                  Save & Submit
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="whitespace-pre-wrap text-[13px] leading-relaxed">{msg.text}</div>
                          )}

                          {/* Deep Research Explicit State Machine (Section 12) */}
                          {/* Once research starts, LiveResearchTrajectoryVisualizer takes over cleanly without stacking two cards. */}
                          {msg.deepResearchState && !(isResearchPlanMessage(msg) && msg.deepResearchState.phase !== "plan_proposed") && (
                            <DeepResearchWorkflowCard
                              key={msg.id}
                              planSource={msg.deepResearchState.planSource}
                              phase={msg.deepResearchState.phase}
                              subQuestions={msg.deepResearchState.subQuestions}
                              previewSources={msg.deepResearchState.previewSources}
                              previewStatus={msg.deepResearchState.previewStatus}
                              onRefineWithAi={
                                msg.originatingQuestion
                                  ? () => handleRefineDeepResearchPlan(msg.id, msg.originatingQuestion!)
                                  : undefined
                              }
                              onSetSourceChoice={(idx, choice) =>
                                setGuideMessages((prev) =>
                                  prev.map((m) =>
                                    m.id === msg.id && m.deepResearchState?.previewSources
                                      ? { ...m, deepResearchState: { ...m.deepResearchState, previewSources: setSourceChoice(m.deepResearchState.previewSources, idx, choice) } }
                                      : m
                                  )
                                )
                              }
                              searchedCount={msg.deepResearchState.searchedCount}
                              readCount={msg.deepResearchState.readCount}
                              citedCount={msg.deepResearchState.citedCount}
                              onUpdateSubQuestions={(nextQuestions) => {
                                setGuideMessages((prev) =>
                                  prev.map((m) =>
                                    m.id === msg.id && m.deepResearchState
                                      ? {
                                        ...m,
                                        deepResearchState: {
                                          ...m.deepResearchState,
                                          planSource: "edited",
                                          subQuestions: nextQuestions,
                                        },
                                      }
                                      : m
                                  )
                                );
                              }}
                              onApprovePlan={(approvedQuestions) => {
                                void handleApproveDeepResearchPlan(msg.id, approvedQuestions);
                              }}
                            />
                          )}

                          {/* Deep Research Plan & Multi-Step Visualizer */}
                          {((msg.plan && msg.plan.length > 0) || (msg.stages && msg.stages.length > 0)) && !msg.deepResearchState && (
                            <LiveResearchTrajectoryVisualizer
                              plan={msg.plan}
                              stages={msg.stages}
                              mode={msg.mode}
                              defaultExpanded={expandedPlanIds[msg.id] !== false}
                            />
                          )}

                          {msg.liveSources && msg.liveSources.length === 0 && (
                            <p className="mt-2 text-xs text-amber-700 dark:text-amber-400" data-testid="no-live-sources">
                              No recent sources were found for this question, so this answer is from the AI's general knowledge. Check it before you rely on it.
                            </p>
                          )}

                          {/* One Sources panel: references, sources found but not cited, excluded sources, answer checks, citation graph */}
                          {msg.sender === "assistant" &&
                            (msg.error
                              ? Boolean(msg.liveSources && msg.liveSources.length > 0)
                              : (msg.citations && msg.citations.length > 0) ||
                                (msg.liveSources && msg.liveSources.length > 0) ||
                                (msg.excludedSources && msg.excludedSources.length > 0)) &&
                            (() => {
                              const hasCitations = Boolean(msg.citations && msg.citations.length > 0);
                              const panelCitations = hasCitations ? msg.citations! : liveSourcesAsCitations(msg.liveSources) || [];
                              const normalized = getNormalizedMsgSources(msg);
                              const msgIdx = guideMessages.findIndex((m) => m.id === msg.id);
                              const askedText =
                                guideMessages.slice(0, msgIdx < 0 ? guideMessages.length : msgIdx).filter((m) => m.sender === "user").slice(-1)[0]?.text || "";
                              const toTelemetry = (list: NormalizedCitationSource[]) =>
                                list.map((c) => ({ title: c.title, snippet: c.snippet, venue: c.venue }));
                              const retrieved = (msg.liveSources || []).map((l) => ({
                                title: l.title,
                                snippet: l.snippet,
                                venue: l.venue || l.journal,
                                fullText: Boolean(l.openAccessUrl),
                              }));
                              return (
                                <SourcesPanel
                                  citedCount={msg.citedCount ?? (hasCitations ? msg.citations!.length : 0)}
                                  foundCount={msg.searchedCount ?? Math.max(msg.liveSources?.length ?? 0, panelCitations.length)}
                                  onOpenGraph={normalized.length > 0 ? () => handleOpenLiteratureDiscovery(toCitationGraphSeeds(normalized)) : undefined}
                                  defaultOpen={Boolean(msg.error)}
                                >
                                  {!msg.error && (
                                  <SourceTransparencyPanel
                                    messageId={msg.id}
                                    citations={panelCitations}
                                    excludedSources={msg.excludedSources}
                                    citationStyle={askCitationStyle}
                                    searchedCount={msg.searchedCount}
                                    readCount={msg.readCount}
                                    citedCount={msg.citedCount}
                                    answerText={msg.text}
                                  />
                                  )}
                                  {!hasCitations && msg.liveSources && msg.liveSources.length > 0 && (
                                    <LiveSourcesDrawer
                                      embedded
                                      sources={msg.liveSources}
                                      searchedAt={msg.searchedAt}
                                      initialExpanded={Boolean(msg.error) || msg.liveSources.length <= 3}
                                    />
                                  )}
                                  {!msg.error && (
                                  <AnswerReviewPanel
                                    prompt={askedText}
                                    answerText={msg.text || ""}
                                    retrieved={retrieved.length > 0 ? retrieved : toTelemetry(normalized)}
                                    cited={toTelemetry(normalized)}
                                    audit={msg.peerReviewAudit}
                                  />
                                  )}
                                </SourcesPanel>
                              );
                            })()}

                          {/* Recommended Workspace Handoff Callout when explicitly recommended by server */}
                          {msg.sender === "assistant" && !msg.error && msg.recommendedWorkspaceHandoff && (
                            <button
                              type="button"
                              onClick={() => void handleBootProjectFromResearch(msg, msg.recommendedWorkspaceHandoff!.targetFormatId)}
                              className="mt-3 inline-flex cursor-pointer items-center gap-1 text-[13px] font-medium text-neutral-900 underline-offset-4 hover:underline dark:text-neutral-100"
                            >
                              <span>Continue in {msg.recommendedWorkspaceHandoff.formatLabel}</span>
                              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}

                          {/* Exact 6 Post-Response Actions in Single Non-Wrapping Row (Sections 8, 11, 13) */}
                          {msg.sender === "assistant" && !msg.error && msg.kind === "help" && (
                            // Help answers are not research: Export to Word / BibTeX make no sense on them.
                            <div className="mt-2">
                              <button
                                type="button"
                                onClick={() => handleCopyMessage(msg.id, msg.text)}
                                className="inline-flex items-center gap-1.5 min-h-9 px-3 rounded-lg text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/10 cursor-pointer focus-visible:outline-2 focus-visible:outline-[color:var(--focus-ring)]"
                              >
                                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                                {copiedMessageId === msg.id ? "Copied" : "Copy"}
                              </button>
                            </div>
                          )}
                          {msg.sender === "assistant" && !msg.error && msg.kind !== "help" && msg.id !== "init" && msg.id !== "reset-assistant" &&
                            msg.id === guideMessages[guideMessages.length - 1]?.id && !isGuideThinking &&
                            buildAnswerTelemetry({ prompt: "", answerText: msg.text || "", retrieved: [], cited: [] }).looksTruncated && (
                            <IncompleteAnswerBanner
                              onContinue={() => {
                                const tail = (msg.text || "").slice(-400);
                                void handleSendGuideMessage(
                                  `Continue your previous answer exactly where it stopped, without repeating earlier text. It ended with: "...${tail}"`,
                                  undefined,
                                  "normal"
                                );
                              }}
                              onRetryAnotherModel={() => {
                                const mi = guideMessages.findIndex((m) => m.id === msg.id);
                                const asked = guideMessages.slice(0, mi < 0 ? guideMessages.length : mi).filter((m) => m.sender === "user").slice(-1)[0];
                                if (!asked) return;
                                requestNextModelOnce();
                                void handleSendGuideMessage(asked.text, undefined, msg.mode === "deep-research" ? "deep-research" : "normal");
                              }}
                            />
                          )}

                          {msg.sender === "assistant" && !msg.error && msg.kind !== "help" && msg.id !== "init" && msg.id !== "reset-assistant" && !isPendingResearchPlan(msg) && (
                            <PostResponseActionBar
                              message={{
                                ...msg,
                                text:
                                  msg.citations && msg.citations.length > 0
                                    ? stripRawReferencesSection(msg.text)
                                    : msg.text,
                                citations:
                                  msg.citations && msg.citations.length > 0
                                    ? msg.citations
                                    : liveSourcesAsCitations(msg.liveSources) || [],
                              }}
                              citationStyle={askCitationStyle}
                              onRegenerate={() => {
                                const msgIdx = guideMessages.findIndex((m) => m.id === msg.id);
                                const precedingUser =
                                  msgIdx > 0
                                    ? guideMessages.slice(0, msgIdx).filter((m) => m.sender === "user").slice(-1)[0]
                                    : guideMessages.filter((m) => m.sender === "user").slice(-1)[0];
                                if (precedingUser) {
                                  void handleSendGuideMessage(
                                    precedingUser.text,
                                    undefined,
                                    msg.mode === "deep-research" ? "deep-research" : "normal"
                                  );
                                }
                              }}
                              onContinueToWorkspace={(formatId) => {
                                void handleBootProjectFromResearch(msg, formatId);
                              }}
                              onToast={(text, type) => showAppToast(text, type || "info", 2800)}
                            />
                          )}

                          {msg.sender === "assistant" && !msg.error && msg.kind !== "help" && msg.id !== "init" && msg.id !== "reset-assistant" && !isPendingResearchPlan(msg) && (() => {
                            const mi = guideMessages.findIndex((m) => m.id === msg.id);
                            const precedingUser =
                              mi > 0
                                ? guideMessages.slice(0, mi).filter((m) => m.sender === "user").slice(-1)[0]
                                : guideMessages.filter((m) => m.sender === "user").slice(-1)[0];
                            const cleanProvider = msg.provider
                              ? msg.provider.replace(/:free\b/gi, "").replace(/\s+key$/i, "")
                              : null;
                            const wordLabel = `${msg.wordCount || msg.text.trim().split(/\s+/).filter(Boolean).length} words`;
                            return (
                              <div className="mt-1.5 hidden flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-neutral-400 sm:flex">
                                <span title={msg.provider || undefined}>
                                  {[msg.mode === "deep-research" ? "Deep research" : null, wordLabel, cleanProvider]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </span>
                                {msg.answeredInBrowser && (
                                  <span
                                    data-testid="answered-in-browser"
                                    title="Written in your browser from your own AI connection, so the server's citation checks did not run."
                                    className="inline-flex items-center gap-1 rounded-full border border-[color:var(--border-subtle)] px-1.5 py-0.5 text-[11px] text-[color:var(--text-muted)]"
                                  >
                                    <Laptop className="h-3 w-3" aria-hidden="true" />
                                    In your browser
                                  </span>
                                )}
                                {msg.mode !== "deep-research" && precedingUser && !isGuideThinking && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSidebarAiMode("deep_research");
                                      handleProposeDeepResearchPlan(
                                        precedingUser.text,
                                        msg.citations && msg.citations.length > 0
                                          ? msg.citations
                                          : liveSourcesAsCitations(msg.liveSources) || []
                                      );
                                    }}
                                    className="cursor-pointer font-medium text-[color:var(--research)] hover:underline"
                                  >
                                    Go deeper →
                                  </button>
                                )}
                              </div>
                            );
                          })()}

                          {/* Quick Action Deep-Links */}
                          {msg.action && (
                            <div className="mt-3 pt-2.5 border-t border-neutral-200 dark:border-white/10">
                              <button
                                type="button"
                                onClick={() => handleAssistantAction(msg.action!)}
                                className="inline-flex items-center gap-1 text-xs bg-[color:var(--accent-subtle)] text-[color:var(--text-primary)] border border-[color:var(--border-default)] px-2.5 py-1 rounded-md hover:brightness-95 transition font-medium cursor-pointer"
                              >
                                <span>{msg.action.label}</span>
                              </button>
                            </div>
                          )}

                          {/* Related questions: plain tappable lines, no boxes */}
                          {msg.sender === "assistant" && !msg.error && msg.followUps && msg.followUps.length > 0 && (
                            <div className="mt-4">
                              <p className="mb-1 px-1 text-xs font-medium text-neutral-600 dark:text-neutral-400">Follow-ups</p>
                              <ul className="divide-y divide-neutral-200/70 dark:divide-white/10">
                                {msg.followUps.slice(0, 3).map((fu, fuIdx) => (
                                  <li key={fuIdx}>
                                    <button
                                      type="button"
                                      onClick={() =>
                                      handleSendGuideMessage(
                                        fu,
                                        undefined,
                                        msg.mode === "deep-research" ? "deep-research" : msg.mode === "search" ? "search" : "normal"
                                      )
                                    }
                                      className="group flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 px-1 py-2 text-left text-[14px] text-neutral-800 transition-colors hover:text-neutral-950 dark:text-neutral-200 dark:hover:text-white sm:min-h-9 sm:text-[13px]"
                                    >
                                      <span>{fu}</span>
                                      <ArrowRight className="h-3.5 w-3.5 shrink-0 text-neutral-400 opacity-60 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      </div>
                      );
                    })}

                    {isGuideThinking && (
                      <div className="flex flex-col gap-2.5 animate-in fade-in">
                        {/* A quick answer on a phone gets one status line (the card on request); Deep Research always shows its card and feed. */}
                        {isPhone && !isDeepResearchRun && (
                          <div
                            data-testid="mobile-ask-progress"
                            className="flex items-center gap-2 px-1 min-h-10 text-[13px] font-medium text-neutral-700 dark:text-neutral-200"
                          >
                            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-neutral-400" aria-hidden="true" />
                            <span role="status" aria-live="polite" className="min-w-0 flex-1 truncate">
                              {researchActivity.length > 0 && !streamingGuideText
                                ? "Researching…"
                                : streamingGuideText || askPhase?.step === "writing"
                                ? "Writing your answer…"
                                : typeof askPhase?.found === "number" && askPhase.found > 0
                                  ? `Searching scholarly sources… ${askPhase.found} found`
                                  : "Searching scholarly sources…"}
                            </span>
                            <button
                              type="button"
                              onClick={() => setShowProgressDetails((v) => !v)}
                              aria-expanded={showProgressDetails}
                              className="shrink-0 min-h-9 cursor-pointer rounded-full px-2.5 text-xs text-neutral-500 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-[color:var(--focus-ring)] dark:hover:text-white"
                            >
                              {showProgressDetails ? "Hide details" : "Details"}
                            </button>
                          </div>
                        )}
                        {/* Phones show the full stage-by-stage card only on request; it filled most of a small screen. */}
                        {(isDeepResearchRun || !isPhone || showProgressDetails) && (
                          <LiveResearchTrajectoryVisualizer
                            isLive={true}
                            currentStep={askPhase?.step}
                            foundCount={askPhase?.found}
                            liveDetail={askPhase?.detail}
                            activeStage={activeResearchStage}
                            onStop={handleStopGuideGeneration}
                            mode={isDeepResearchRun ? "deep-research" : sidebarAiMode}
                          >
                            {researchActivity.length > 0 && (
                              <ResearchActivityFeed items={researchActivity} writing={Boolean(streamingGuideText)} max={isPhone ? 4 : 6} />
                            )}
                          </LiveResearchTrajectoryVisualizer>
                        )}
                        {/* Live Token Streaming Bubble when tokens are arriving */}
                        {streamingGuideText && (
                          <div data-streaming-answer aria-busy="true" className="w-full px-0.5 leading-relaxed text-neutral-900 dark:text-neutral-100">
                            {renderFormattedGuideText(streamingGuideText, undefined, askCitationStyle)}
                          </div>
                        )}
                      </div>
                    )}
                </div>
                {showJumpToLatest && hasStartedChatting && (
                  <div className="sticky bottom-2 h-0 flex justify-center pointer-events-none">
                    <button
                      type="button"
                      onClick={jumpToLatest}
                      aria-label="Jump to latest"
                      title="Jump to latest"
                      className="pointer-events-auto -translate-y-11 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-neutral-200 bg-white/95 text-neutral-700 shadow-md backdrop-blur transition-transform active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--focus-ring)] dark:border-white/15 dark:bg-ink-800/95 dark:text-neutral-100"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>

              {/* Pinned Floating Input Component (Module 3.4) */}
              <div className={`px-3 pt-2 sm:px-6 sm:py-3.5 ${composerBottomPad} bg-white dark:bg-ink-800 shrink-0`}>
                <div className="w-full">
                  {/* Live AI status / Scholar Credits line above the composer */}
                  {!isOnline ? (
                    <p role="status" className="mb-2 flex items-center gap-1.5 px-1 text-xs font-medium text-[color:var(--state-warning)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />
                      You're offline. Questions will send when you reconnect.
                    </p>
                  ) : hasPersonalByok ? null : scholarPoolActive && scholarCredits ? (
                    <p role="status" className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-[color:var(--text-secondary)]">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          scholarCredits.creditsBalance / creditsAllowanceFor(scholarCredits) < 0.1
                            ? "bg-[color:var(--state-warning)]"
                            : "bg-[color:var(--state-success)]"
                        }`}
                        aria-hidden="true"
                      />
                      <span>
                        Scholar AI is connected ·{" "}
                        <strong className="font-medium text-[color:var(--text-primary)] tabular-nums">
                          {formatCredits(scholarCredits.creditsBalance)} / {formatCredits(creditsAllowanceFor(scholarCredits))} credits left
                        </strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenAiAccess?.()}
                        className="cursor-pointer font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80"
                      >
                        Manage / Upgrade
                      </button>
                    </p>
                  ) : scholarCredits && scholarCredits.poolAvailable !== false && scholarCredits.status === "queued" ? (
                    <p role="status" className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-[color:var(--text-secondary)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />
                      <span>
                        Free demo credits for this month are full (Queue #{scholarCredits.queuePosition ?? 1}).
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenAiAccess?.()}
                        className="cursor-pointer font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80"
                      >
                        Upgrade or add your own key
                      </button>
                    </p>
                  ) : scholarCredits && scholarCredits.poolAvailable !== false && (scholarCredits.status === "exhausted" || scholarCredits.creditsBalance <= 0) ? (
                    <p role="status" className="mb-2 flex flex-wrap items-center gap-1.5 px-1 text-xs text-[color:var(--text-secondary)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--state-warning)]" aria-hidden="true" />
                      <span>0 Scholar AI credits left.</span>
                      <button
                        type="button"
                        onClick={() => onOpenAiAccess?.()}
                        className="cursor-pointer font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80"
                      >
                        Upgrade to Premium ($1/week) or add your own key
                      </button>
                    </p>
                  ) : aiStatus && !aiStatus.connected ? (
                    <p className="mb-2 flex items-center gap-1.5 px-1 text-xs text-[color:var(--text-secondary)]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[color:var(--text-muted)]" aria-hidden="true" />
                      <span>
                        {aiStatus.accountConnected
                          ? `Your AI providers are connected to your account, but this device has no key yet.`
                          : `No AI is connected.`}
                      </span>
                      <button type="button" onClick={() => onOpenAiAccess?.()} className="cursor-pointer font-medium text-[color:var(--text-primary)] underline underline-offset-2 hover:opacity-80">
                        {aiStatus.accountConnected ? "Set up this device" : "Set up AI Access"}
                      </button>
                    </p>
                  ) : null}

                  <AskPromptBox
                    value={guideInput}
                    onValueChange={setGuideInput}
                    onSend={() => handleSendGuideMessage()}
                    attachments={sidebarAttachments}
                    onRemoveAttachment={removeSidebarAttachment}
                    onAttachFiles={handleSidebarFileSelect}
                    isUploading={isSidebarUploadingAttachment}
                    mode={sidebarAiMode}
                    onModeChange={setSidebarAiMode}
                    filters={askFilters}
                    onFiltersChange={setAskFilters}
                    isThinking={isGuideThinking}
                    onStop={handleStopGuideGeneration}
                    placeholder="Ask a research question…"
                    ariaLabel="Ask Scholar question input"
                    sendLabel="Send question"
                    inputRef={guideInputRef}
                  >
                    {/* The answering model sits in the panel header, outside the composer. */}
                    <CitationStylePicker
                      value={askCitationStyle}
                      onChange={handleUpdateCitationStyle}
                      direction="up"
                    />
                  </AskPromptBox>
                </div>
              </div>
            </section>
          </>
        )}
      </div>

      {/* Delete Confirmation Modal Pop-up */}
      {projectToDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={() => setProjectToDelete(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white dark:bg-ink-750 border border-neutral-200 dark:border-white/10 p-7 shadow-2xl relative text-left animate-in zoom-in-95 duration-150"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Title */}
            <h3 id="delete-modal-title" className="text-xl font-extrabold text-neutral-900 dark:text-neutral-100 tracking-tight mb-2.5 font-sans">
              Delete Project
            </h3>

            {/* Sub-label */}
            <p className="text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed mb-7 font-normal font-sans">
              Are you sure you want to delete <span className="font-semibold text-neutral-900 dark:text-neutral-100">"{getProjectDisplayName(projectToDelete, projects || [])}"</span>? All associated notes, drafts, and evidence will be permanently removed. This action cannot be undone.
            </p>

            {/* Action Buttons */}
            <div className="flex items-center justify-end gap-3 pt-1 font-sans">
              <button
                type="button"
                onClick={() => setProjectToDelete(null)}
                className="px-5 py-2.5 rounded-full text-sm font-medium text-neutral-700 dark:text-neutral-300 bg-neutral-100 dark:bg-white/5 hover:bg-neutral-200 dark:hover:bg-white/10 border border-neutral-200 dark:border-white/10 transition-all cursor-pointer disabled:opacity-50 font-sans"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-5 py-2.5 rounded-full text-sm font-bold text-danger hover:text-danger-strong bg-danger/15 hover:bg-danger/25 transition-all cursor-pointer disabled:opacity-50 font-sans flex items-center justify-center"
              >
                <span>Delete</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Global Universal Command Palette (⌘K / Ctrl+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        projects={projects || []}
        onOpenProject={(id) => {
          setIsCommandPaletteOpen(false);
          onOpen(id);
        }}
        onCreateProject={(formatId) => {
          setIsCommandPaletteOpen(false);
          handleCreate(formatId);
        }}
        onOpenSourcesFinder={() => {
          setIsCommandPaletteOpen(false);
          navigate("/sources-finder");
        }}
        onOpenLiteratureGapMapper={() => {
          setIsCommandPaletteOpen(false);
          navigate("/literature-gap-mapper");
        }}
        onOpenCitationAudit={() => {
          setIsCommandPaletteOpen(false);
          navigate("/citation-audit");
        }}
        onOpenParaphraser={() => {
          setIsCommandPaletteOpen(false);
          navigate("/paraphraser");
        }}
        onOpenAiAccess={() => {
          setIsCommandPaletteOpen(false);
          if (onOpenAiAccess) onOpenAiAccess();
          else setActiveView("ai-access");
        }}
        onOpenAskScholar={() => {
          setIsCommandPaletteOpen(false);
          setIsAiSidebarOpen(true);
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
      />

      {/* In-Page Authentication Modal */}
      <EmbeddedAuthModal
        isOpen={authModalOpen}
        onClose={closeAuth}
        initialMode={authModalMode}
        initialMessage={authModalMessage}
        selectedFormatId={pendingFormatId}
      />

      {/* Citation graph over the chat */}
      {isDiscoveryOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Citation graph"
          data-testid="citation-graph-overlay"
          className="fixed inset-0 z-50 flex flex-col bg-neutral-950/80 p-2 backdrop-blur-xs md:p-6"
        >
          <div className="min-h-0 flex-1 overflow-hidden rounded-2xl border border-neutral-200 bg-white shadow-2xl dark:border-white/10 dark:bg-ink-800">
            <LiteratureDiscoveryWorkspace
              seedPapers={discoverySeeds}
              onClose={handleCloseDiscovery}
            />
          </div>
        </div>
      )}
    </div>
  );
}


