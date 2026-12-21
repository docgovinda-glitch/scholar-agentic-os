import { useCallback,useEffect,useState,lazy,Suspense } from "react";
import { LiveAiStatusDock } from "./ai/LiveAiStatusDock";
import { AiUnavailableHost } from "./ai/AiUnavailableHost";
import { Routes,Route,Navigate,Outlet,useNavigate,useLocation,useParams,useOutletContext } from "react-router-dom";
import { aiAccessLink, parseProviderId, parseReturnPath, parseWorkspaceId } from "./ai/aiAccessLink";
import { RequireAuth,PublicOnly,RequireRecovery,RequireOnboarding } from "./DeskAuthGate";
import {
ForgotRoute,
RecoverRoute,
RegisteredRoute,
ResendVerificationRoute,
VerifyEmailRoute,
OnboardingRoute
} from "./auth/AuthFlow";
import type { DeskShellView } from "./DeskShell";
import type { ResearchStage } from "./workspace/types";
import { STAGE_MAP } from "./workspace/types";
import { getProject,UnauthenticatedError,getMigratedDraftRealId,createEphemeralProject,getEphemeralProject,isEphemeralProject } from "./api";
import { useAiSetupStatus } from "./setup/useAiSetupStatus";
import { useDeskSession } from "./useDeskSession";
import { normalizeOutputTypeId } from "../app/atlas/legacyIds";
import type { SectionId } from "./aiAccess/AiAccessPage";
import { DocumentTitle, useProjectDocumentTitle } from "./documentTitle";
import { getProjectDisplayName } from "./projectNaming";
import GlobalLoader from "./components/GlobalLoader";
import SyncToast from "./components/SyncToast";
import { LoadingProvider } from "./context/LoadingContext";

// Lazy loaded heavy screens
const AccountSettingsScreen = lazy(() => import("./account/AccountSettingsScreen"));
const AiAccessPage = lazy(() => import("./aiAccess/AiAccessPage"));
const DeskShell = lazy(() => import("./DeskShell"));
const ResearchWorkspace = lazy(() => import("./workspace/ResearchWorkspace"));
const AssignmentWorkspace = lazy(() => import("./assignment/AssignmentWorkspace"));
const ThesisWorkspace = lazy(() => import("./thesis/ThesisWorkspace"));
const PresentationWorkspace = lazy(() => import("./presentation/PresentationWorkspace"));
const ProjectListScreen = lazy(() => import("./ProjectListScreen"));
const SourcesFinderWorkspace = lazy(() => import("./sourcesFinder/SourcesFinderWorkspace"));
const LiteratureGapMapperWorkspace = lazy(() => import("./literatureGap/LiteratureGapMapperWorkspace"));
const CitationAuditWorkspace = lazy(() => import("./citationAudit/CitationAuditWorkspace"));
const ParaphraserWorkspace = lazy(() => import("./paraphraser/ParaphraserWorkspace"));
const PrivacyPolicyPage = lazy(() => import("./legal/PrivacyPolicyPage"));
const TermsPage = lazy(() => import("./legal/TermsPage"));
const SeoLandingPage = lazy(() => import("./seo/SeoLandingPage"));
const NotFoundScreen = lazy(() => import("./NotFoundScreen"));

import type { AssignmentPhaseId } from "./assignment/types";
import { isAssignmentStageId,normalizeAssignmentPhase } from "./assignment/types";



function normalizeSectionId(sec?: string): SectionId {
  if (!sec) return "providers";
  if (sec === "overview" || sec === "providers" || sec === "local" || sec === "free" || sec === "byok") return "providers";
  if (sec === "subscription" || sec === "premium") return "subscription";
  if (sec === "preferences" || sec === "models" || sec === "settings") return "preferences";
  if (sec === "usage") return "usage";
  return "providers";
}

const DESK_SHELL_VIEWS: readonly DeskShellView[] = ["definition", "requirements", "document", "evidence", "manuscript", "progress", "submissions"];

function isDeskShellView(value: string | undefined): value is DeskShellView {
  return DESK_SHELL_VIEWS.includes(value as DeskShellView);
}

function isResearchStage(value: string | undefined): value is ResearchStage {
  return !!value && STAGE_MAP.has(value as ResearchStage);
}


/** Where to return to when closing Settings/AI Access — passed as router state on the way in, since these overlays aren't meant to grow their own history entries. */
interface CameFrom {
  from?: string;
  /** The page Settings was opened over: it stays mounted behind the dialog. */
  backgroundLocation?: ReturnType<typeof useLocation>;
}

function returnTo(location: ReturnType<typeof useLocation>): string {
  return (location.state as CameFrom | null)?.from ?? "/projects";
}

interface OnboardingContext {
  /** True for exactly the render right after onboarding finished — see OnboardingGate's doc comment. */
  justFinishedOnboarding: boolean;
  clearJustFinishedOnboarding: () => void;
}

/**
 * Resolves root navigation: signed-in users navigate to /projects, unauthenticated visitors to ProjectsIndexRoute.
 */
function RootOrProjectsRoute() {
  const session = useDeskSession();
  if (session.status === "signed-in") {
    return <Navigate to="/projects" replace />;
  }
  return <ProjectsIndexRoute />;
}

function OnboardingGate() {
  const session = useDeskSession();
  const userId = session.status === "signed-in" ? session.userId : null;
  const aiSetup = useAiSetupStatus(userId);
  // Tracks the transition when onboarding completes to show initial greeting on the dashboard.
  const [justFinishedOnboarding, setJustFinishedOnboarding] = useState(false);

  if (session.status !== "signed-in") {
    return <Outlet />;
  }

  if (aiSetup.status === "checking") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)]">
        <p className="text-sm text-[color:var(--text-muted)]">Loading your workspace…</p>
      </div>
    );
  }
  if (aiSetup.status === "needed") {
    return (
      <AiAccessPage
        mode="onboarding"
        onContinue={() => {
          setJustFinishedOnboarding(true);
          aiSetup.complete();
        }}
        onSkip={() => {
          setJustFinishedOnboarding(true);
          aiSetup.skip();
        }}
      />
    );
  }

  const context: OnboardingContext = {
    justFinishedOnboarding,
    clearJustFinishedOnboarding: () => setJustFinishedOnboarding(false),
  };
  return <Outlet context={context} />;
}

/**
 * Projects dashboard route: displays project list, search, filter tabs, and creation modal.
 */
function ProjectsIndexRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useDeskSession();
  const outletCtx = useOutletContext<OnboardingContext | null>();
  const justFinishedOnboarding = outletCtx?.justFinishedOnboarding ?? false;
  const clearJustFinishedOnboarding = outletCtx?.clearJustFinishedOnboarding ?? (() => {});

  const isLocalhost = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const effectiveUserId = session.status === "signed-in" ? session.userId : (isLocalhost ? "localhost-dev" : null);
  const effectiveUserEmail = session.status === "signed-in" ? session.email : (isLocalhost ? "localhost@scholar.internal" : null);

  return (
    <ProjectListScreen
      initialView="projects"
      userId={effectiveUserId}
      userEmail={effectiveUserEmail}
      sessionPending={session.status === "loading"}
      onOpen={(id) => navigate(`/projects/${id}`)}
      onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
      onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
      onChangeModel={(providerId) => navigate(aiAccessLink({ provider: providerId, workspace: "ask-scholar", from: location.pathname + location.search }))}
      showWelcome={justFinishedOnboarding}
      onWelcomeSeen={clearJustFinishedOnboarding}
    />
  );
}

function ProjectRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const { projectId: urlProjectId, view } = useParams<{ projectId: string; view?: string }>();
  const [outputTypeId, setOutputTypeId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState("");
  useProjectDocumentTitle(projectName);
  const [error, setError] = useState<string | null>(null);

  // Auto-resolve migrated draft IDs to permanent database IDs
  const effectiveProjectId = (urlProjectId && getMigratedDraftRealId(urlProjectId)) || urlProjectId || "";

  // Synchronize route when project is committed to database
  useEffect(() => {
    if (urlProjectId && effectiveProjectId && effectiveProjectId !== urlProjectId) {
      navigate(`/projects/${effectiveProjectId}/${view || ""}`, { replace: true });
    }
  }, [urlProjectId, effectiveProjectId, view, navigate]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePersisted = (e: Event) => {
      const custom = e as CustomEvent<{ draftId: string; realId: string; project: any }>;
      if (custom.detail && (custom.detail.draftId === urlProjectId || custom.detail.draftId === effectiveProjectId)) {
        navigate(`/projects/${custom.detail.realId}/${view || ""}`, { replace: true });
      }
    };
    window.addEventListener("scholar:project-persisted", handlePersisted);
    return () => window.removeEventListener("scholar:project-persisted", handlePersisted);
  }, [urlProjectId, effectiveProjectId, view, navigate]);

  useEffect(() => {
    if (urlProjectId === "new") {
      const search = new URLSearchParams(location.search);
      const format = search.get("format") || "OT-01";
      navigate(`/projects?newFormat=${format}`, { replace: true });
      return;
    }
    let active = true;
    const targetId = effectiveProjectId || urlProjectId;
    if (targetId) {
      getProject(targetId)
        .then((p) => {
          if (!active) return;
          setOutputTypeId(normalizeOutputTypeId(p.outputTypeId));
          setProjectName(getProjectDisplayName(p));
        })
        .catch((e) => {
          if (active) {
            setError(
              e instanceof UnauthenticatedError
                ? "Your session has expired. Sign in again to continue."
                : e.message
            );
          }
        });
    }
    return () => {
      active = false;
    };
    // Only a change of project reloads it: `navigate` and the query string change on every tab switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveProjectId, urlProjectId]);

  const onDeskShellViewChange = useCallback(
    (next: DeskShellView, options?: { replace?: boolean }) => {
      const targetId = getMigratedDraftRealId(effectiveProjectId) || effectiveProjectId;
      navigate(`/projects/${targetId}/${next}`, options);
    },
    [navigate, effectiveProjectId]
  );

  const onResearchStageChange = useCallback(
    (next: ResearchStage, options?: { replace?: boolean }) => {
      const targetId = getMigratedDraftRealId(effectiveProjectId) || effectiveProjectId;
      navigate(`/projects/${targetId}/${next}`, options);
    },
    [navigate, effectiveProjectId]
  );

  const onAssignmentStageChange = useCallback(
    (next: AssignmentPhaseId, options?: { replace?: boolean }) => {
      const targetId = getMigratedDraftRealId(effectiveProjectId) || effectiveProjectId;
      navigate(`/projects/${targetId}/${next}`, options);
    },
    [navigate, effectiveProjectId]
  );

  // Guaranteed by the route pattern (":projectId" only matches with a value)
  if (!urlProjectId && !effectiveProjectId) return <Navigate to="/projects" replace />;

  if (error) {
    const isEphemeralMissing = error.includes("ephemeral memory") || error.includes("Draft project");

    return (
      <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)] p-6">
        <div className="flex flex-col items-center gap-5 max-w-md text-center p-8 bg-white dark:bg-ink-700 border border-neutral-200 dark:border-white/10 rounded-2xl shadow-sm">
          <div className="w-12 h-12 rounded-full bg-amber-500/10 text-amber-500 flex items-center justify-center">
            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
          </div>
          <div>
            <h3 className="text-base font-semibold text-neutral-900 dark:text-white">
              {isEphemeralMissing ? "Draft Session Expired" : "Unable to Open Project"}
            </h3>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1.5 leading-relaxed">
              {isEphemeralMissing
                ? "This draft session could not be located in temporary memory. You can start a fresh research assignment or review your saved projects."
                : error}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full pt-1">
            {isEphemeralMissing && (
              <button
                type="button"
                onClick={() => {
                  const newDraft = createEphemeralProject("OT-01", "New Academic Assignment");
                  navigate(`/projects/${newDraft.projectId}/understand`, { replace: true });
                }}
                className="w-full sm:flex-1 rounded-xl bg-neutral-900 text-white dark:bg-white dark:text-neutral-900 px-4 py-2.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                Start New Assignment
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate("/projects")}
              className="w-full sm:flex-1 rounded-xl border border-neutral-200 dark:border-white/10 px-4 py-2.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              Back to your work
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!outputTypeId) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)]">
        <div className="flex items-center gap-3">
          <div className="spinner" />
          <span className="text-sm text-[color:var(--text-muted)] font-medium">Loading project...</span>
        </div>
      </div>
    );
  }

  const targetProjectId = effectiveProjectId || urlProjectId || "";

  if (outputTypeId === "OT-01" || outputTypeId === "OT-02") {
    // Every phase (Extract included) keeps its URL on reload; an old 8-stage id
    // (/plan, /research, /draft ...) is moved to the phase that replaced it.
    if (isAssignmentStageId(view) && normalizeAssignmentPhase(view) !== view) {
      return <Navigate to={`/projects/${targetProjectId}/${normalizeAssignmentPhase(view)}`} replace />;
    }
    return (
      <AssignmentWorkspace
        projectId={targetProjectId}
        initialStage={isAssignmentStageId(view) ? normalizeAssignmentPhase(view) : null}
        onStageChange={onAssignmentStageChange}
        onClose={() => navigate("/projects")}
        onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
        onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
        onChangeModel={(providerId) => navigate(aiAccessLink({ provider: providerId, workspace: "coursework", from: location.pathname + location.search }))}
      />
    );
  }

  if (outputTypeId === "OT-07") {
    return (
      <ThesisWorkspace
        projectId={targetProjectId}
        onClose={() => navigate("/projects")}
        onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
        onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
        onChangeModel={(providerId) => navigate(aiAccessLink({ provider: providerId, workspace: "journal", from: location.pathname + location.search }))}
      />
    );
  }

  if (outputTypeId === "OT-22") {
    return (
      <PresentationWorkspace
        projectId={targetProjectId}
        onClose={() => navigate("/projects")}
        onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
        onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
        onChangeModel={(providerId) => navigate(aiAccessLink({ provider: providerId, workspace: "presentation", from: location.pathname + location.search }))}
      />
    );
  }

  if (outputTypeId === "OT-10") {
    return (
      <ResearchWorkspace
        projectId={targetProjectId}
        initialStage={isResearchStage(view) ? view : null}
        onStageChange={onResearchStageChange}
        onClose={() => navigate("/projects")}
        onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
        onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
        onChangeModel={(providerId) => navigate(aiAccessLink({ provider: providerId, workspace: "journal", from: location.pathname + location.search }))}
      />
    );
  }

  return (
    <DeskShell
      projectId={targetProjectId}
      view={isDeskShellView(view) ? view : null}
      onViewChange={onDeskShellViewChange}
      onClose={() => navigate("/projects")}
      onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
      onOpenAiAccess={(providerId) => navigate(aiAccessLink({ provider: providerId, from: location.pathname + location.search }))}
    />
  );
}

/** Profile/account fields — never AI configuration, see AccountSettingsScreen's own header comment. Not URL-addressed like a project — there is nothing here worth bookmarking or reaching with Back on its own, so closing it returns to wherever it was opened from, not to a fixed destination. */
function SettingsRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const background = (location.state as CameFrom | null)?.backgroundLocation;
  return (
    <AccountSettingsScreen
      // Over a page, closing goes back to it exactly as it was; opened by URL, to the projects.
      onClose={() => (background ? navigate(-1) : navigate(returnTo(location)))}
    />
  );
}

/** Sources Finder route: the dedicated reading-list workspace reached from the project selector. */
function SourcesFinderRoute() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-ink-850">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading Sources Finder…</p>
        </div>
      }
    >
      <SourcesFinderWorkspace />
    </Suspense>
  );
}

/** Literature & Gap Mapper route: literature synthesis and research gaps, reached from the project selector. */
function LiteratureGapMapperRoute() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-ink-850">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading Literature & Gap Mapper…</p>
        </div>
      }
    >
      <LiteratureGapMapperWorkspace />
    </Suspense>
  );
}

/** Citation Audit & Auto-Cite route: citation verification and auto-citing, reached from the project selector. */
function CitationAuditRoute() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-neutral-50 dark:bg-ink-850">
          <p className="text-sm text-neutral-500 dark:text-neutral-400">Loading Citation Audit & Auto-Cite…</p>
        </div>
      }
    >
      <CitationAuditWorkspace />
    </Suspense>
  );
}

/** Paraphraser route: diagnostic-guided scholarly prose paraphraser workspace. */
function ParaphraserRoute() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)]">
          <p className="text-sm text-[color:var(--text-muted)]">Loading Paraphraser…</p>
        </div>
      }
    >
      <ParaphraserWorkspace />
    </Suspense>
  );
}

/**
 * AI Access route: provider configuration, BYOK credentials, and local runner discovery.
 *
 * This is the one place a model is chosen, so a workspace header links here with the
 * connection to open, the workspace whose recommendation to mark, and the page to come
 * back to ("from"). The address carries all three, so a reload or a bookmark keeps them.
 */
function AiAccessRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const session = useDeskSession();
  const { section } = useParams<{ section?: string }>();
  const activeSection = normalizeSectionId(section);
  const params = new URLSearchParams(location.search);
  const returnPath = parseReturnPath(params.get("from"));
  const openedProvider = parseProviderId(params.get("provider"));
  const workspace = parseWorkspaceId(params.get("workspace"));
  const isLocalhost = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const userId = session.status === "signed-in" ? session.userId : (isLocalhost ? "localhost-dev" : null);
  const userEmail = session.status === "signed-in" ? session.email : (isLocalhost ? "localhost@scholar.internal" : null);
  return (
    <ProjectListScreen
      initialView="ai-access"
      userId={userId}
      userEmail={userEmail}
      aiAccessSection={activeSection}
      // Switching tabs keeps the reason this page was opened.
      onAiAccessSectionChange={(next) => navigate(`${next === "providers" ? "/ai-access" : `/ai-access/${next}`}${location.search}`)}
      aiAccessProvider={openedProvider}
      aiAccessWorkspace={workspace}
      onBackToWorkspace={returnPath ? () => navigate(returnPath) : undefined}
      onOpen={(id) => navigate(`/projects/${id}`)}
      onOpenAccountSettings={() => navigate("/settings", { state: { backgroundLocation: location } })}
      onOpenAiAccess={() => {}}
    />
  );
}

const NEW_DECK_KEY = "scholar_new_presentation_draft";

/**
 * /presentation: a new deck. Signed in, it is a local draft that becomes a project the first time it is saved or
 * uses AI. Signed out, it stays in the tab and nothing is asked of the server.
 */
function NewPresentationRoute() {
  const session = useDeskSession();
  const signedIn = session.status === "signed-in";
  const [draftId, setDraftId] = useState<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    const kept = sessionStorage.getItem(NEW_DECK_KEY);
    const id = kept && isEphemeralProject(kept) && getEphemeralProject(kept) ? kept : createEphemeralProject("OT-22", "Untitled presentation").projectId;
    sessionStorage.setItem(NEW_DECK_KEY, id);
    setDraftId(id);
  }, [signedIn]);

  if (session.status === "loading" || (signedIn && !draftId)) return <GlobalLoader />;
  return (
    <PresentationWorkspace
      projectId={signedIn ? draftId ?? undefined : undefined}
      initialStep="understand"
      onClose={() => window.location.assign("/projects")}
    />
  );
}

/**
 * Root route tree for Desk application components.
 */
export default function DeskApp() {
  const location = useLocation();
  const background = location.pathname === "/settings" ? (location.state as CameFrom | null)?.backgroundLocation : undefined;
  return (
    <div className="min-h-screen w-full bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)]">
      <LoadingProvider>
        <Suspense fallback={<GlobalLoader />}>
          <Routes location={background ?? location}>
            <Route path="/" element={<RootOrProjectsRoute />} />
            <Route path="/signin" element={<RootOrProjectsRoute />} />
            <Route path="/signup" element={<RootOrProjectsRoute />} />
            <Route path="/signup/check-email" element={<PublicOnly><RegisteredRoute /></PublicOnly>} />
            <Route path="/signup/resend" element={<PublicOnly><ResendVerificationRoute /></PublicOnly>} />
            <Route path="/reset-password" element={<PublicOnly><ForgotRoute /></PublicOnly>} />
            <Route
              path="/reset-password/confirm"
              element={
                <RequireRecovery>
                  <RecoverRoute />
                </RequireRecovery>
              }
            />
            <Route path="/verify-email" element={<VerifyEmailRoute />} />
            <Route path="/presentation" element={<NewPresentationRoute />} />
            <Route path="/sources-finder" element={<SourcesFinderRoute />} />
            <Route path="/citation-audit" element={<CitationAuditRoute />} />
            <Route path="/paraphraser" element={<ParaphraserRoute />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/terms" element={<TermsPage />} />
            <Route path="/tools/:slug" element={<SeoLandingPage />} />
            <Route path="/guides/:slug" element={<SeoLandingPage />} />
            <Route path="/*" element={<RequireAuth />}>
              <Route path="onboarding" element={<OnboardingRoute />} />
              <Route element={<RequireOnboarding />}>
                <Route element={<OnboardingGate />}>
                  <Route path="projects" element={<ProjectsIndexRoute />} />
                  <Route path="projects/:projectId" element={<ProjectRoute />} />
                  <Route path="projects/:projectId/:view" element={<ProjectRoute />} />
                  {/* Opened by URL there is no page behind the dialog: show the projects under it. */}
                  <Route path="settings" element={<><ProjectsIndexRoute /><SettingsRoute /></>} />
                  <Route path="ai-access" element={<AiAccessRoute />} />
                  <Route path="ai-access/:section" element={<AiAccessRoute />} />
                  <Route path="literature-gap-mapper" element={<LiteratureGapMapperRoute />} />
                  <Route path="agents" element={<Navigate to="/projects" replace />} />
                  <Route path="*" element={<NotFoundScreen />} />
                </Route>
              </Route>
            </Route>
          </Routes>
          {background && <SettingsRoute />}
          <DocumentTitle />
          <SyncToast />
          <LiveAiStatusDock />
          <AiUnavailableHost />
        </Suspense>
      </LoadingProvider>
    </div>
  );
}
