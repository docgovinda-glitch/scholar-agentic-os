import React, { Component, Suspense, useState } from "react";
import { JOURNAL_STUDIO_MODES, type ResearchStage } from "./types";
import ContextPanel from "./ContextPanel";
import { ResearchProvider, useResearchWorkspace } from "./ResearchContext";
import JournalHeaderActions from "./JournalHeaderActions";
import { useUnsavedChangesGuard } from "../../hooks/useUnsavedChangesGuard";
import AppleStudioHeader, { type AppleStudioPhaseId } from "../../components/ui/AppleStudioShell";
import { studioEvidence } from "../../domain/journal/studioEvidence";
import { countManuscriptWords, journalTargetWords, readManuscriptMarkdown } from "../../domain/journal/manuscriptText";
import WorkspaceAutosaveBadge from "../../components/ui/WorkspaceAutosaveBadge";
import { getProjectDisplayName } from "../projectNaming";
import { Minimize2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { saveResearchHandoff } from "../researchTools/handoff";

const ProtocolBlueprintMode = React.lazy(() => import("./ProtocolBlueprintMode"));
const EvidenceMatrixMode = React.lazy(() => import("./EvidenceMatrixMode"));
const ManuscriptStudioMode = React.lazy(() => import("./ManuscriptStudioMode"));
const RefereeRebuttalMode = React.lazy(() => import("./RefereeRebuttalMode"));
const AuditExportMode = React.lazy(() => import("./AuditExportMode"));

const CHUNK_RELOAD_KEY = "scholar_chunk_reload";

function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk/i.test(msg);
}

class ChunkErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; isChunkError: boolean; message: string }
> {
  state = { hasError: false, isChunkError: false, message: "" };

  static getDerivedStateFromError(err: unknown) {
    const chunk = isChunkLoadError(err);
    return {
      hasError: true,
      isChunkError: chunk,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  componentDidCatch(err: unknown) {
    if (isChunkLoadError(err) && typeof window !== "undefined") {
      try {
        if (!window.sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, "1");
          window.location.reload();
        }
      } catch {
        /* ignore sessionStorage access errors */
      }
    }
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm font-semibold text-[color:var(--text-primary)]">
          {this.state.isChunkError ? "New version available" : "This view could not load"}
        </p>
        <p className="max-w-md text-xs text-[color:var(--text-secondary)]">
          {this.state.isChunkError
            ? "A newer build was deployed. Reload to load the latest workspace view."
            : this.state.message}
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-lg bg-[color:var(--accent-solid)] px-4 py-2 text-xs font-semibold text-[color:var(--text-inverse)] hover:bg-[color:var(--accent-hover)] cursor-pointer"
        >
          Reload
        </button>
      </div>
    );
  }
}

function WorkspaceModeSkeleton({ mode }: { mode: string }) {
  if (mode === "studio") {
    return (
      <div className="flex-1 flex min-h-0 animate-pulse" aria-busy="true" aria-label="Loading Studio">
        <div className="hidden md:block w-64 border-r border-[color:var(--border-subtle)] p-4 space-y-3">
          <div className="h-4 w-28 rounded bg-[color:var(--surface-sunken)]" />
          <div className="h-3 w-40 rounded bg-[color:var(--surface-sunken)]" />
          <div className="h-3 w-36 rounded bg-[color:var(--surface-sunken)]" />
        </div>
        <div className="flex-1 p-6 max-w-3xl mx-auto space-y-4">
          <div className="h-6 w-56 rounded bg-[color:var(--surface-sunken)]" />
          <div className="h-48 w-full rounded-xl bg-[color:var(--surface-sunken)]" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex-1 p-6 max-w-4xl mx-auto w-full space-y-4 animate-pulse" aria-busy="true" aria-label="Loading view">
      <div className="h-6 w-48 rounded bg-[color:var(--surface-sunken)]" />
      <div className="h-28 w-full rounded-xl bg-[color:var(--surface-sunken)]" />
      <div className="h-28 w-full rounded-xl bg-[color:var(--surface-sunken)]" />
    </div>
  );
}

function ResearchWorkspaceInner({
  projectId,
  onClose,
  onOpenSourcesFinder,
  onOpenAiAccess,
  onChangeModel,
}: {
  projectId: string;
  onClose?: () => void;
  onOpenAccountSettings?: () => void;
  onOpenSourcesFinder?: () => void;
  onOpenAiAccess?: (providerId?: string) => void;
  /** The model pill: opens AI Access at the answering connection, for this workspace. */
  onChangeModel?: (providerId?: string) => void;
}) {
  const {
    project,
    currentStage,
    currentMode,
    setMode,
    setProject,
    saveStatus,
    setSaveStatus,
    saveProjectAnswers,
    error,
    isLoading,
  } = useResearchWorkspace();


  // Opens on wide screens only (>= 1680 px); below that the page needs the width
  // more than the assistant, which is one click away under Inspector.
  const [contextPanelOpen, setContextPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1680 : false
  );
  const [isZenMode, setIsZenMode] = useState(false);

  useUnsavedChangesGuard(Boolean(isLoading));

  // Focus mode hides the assistant panel so the page belongs to the work.
  React.useEffect(() => {
    if (isZenMode) setContextPanelOpen(false);
  }, [isZenMode]);

  // Escape key exits Zen Focus Mode
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isZenMode) {
        setIsZenMode(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isZenMode]);


  // Header figures: the same target and the same word count the Writing Studio shows.
  const targetWords = React.useMemo(() => journalTargetWords(project?.answers), [project?.answers]);
  const actualWords = React.useMemo(() => countManuscriptWords(readManuscriptMarkdown(project?.answers)), [project?.answers]);

  // The sources the Writing Studio can cite: the same list, counted once.
  const totalVerifiedSourcesAndData = React.useMemo(() => studioEvidence(project?.answers ?? {}).length, [project?.answers]);

  // The browser tab shows the article's own title, not the generic app title.
  const displayTitle = project ? String(project.answers?.["working_title"] || getProjectDisplayName(project)) : "";
  React.useEffect(() => {
    if (displayTitle) document.title = `${displayTitle} | Ask Scholar`;
  }, [displayTitle]);

  // Renaming in the header persists the working title (and the project's own title field).
  const handleProjectTitleChange = React.useCallback(
    (nextTitle: string) => {
      const id = project?.projectId || projectId;
      if (!id || !nextTitle.trim()) return;
      saveProjectAnswers(id, { working_title: nextTitle.trim(), title: nextTitle.trim() })
        .then((updated) => setProject(updated))
        .catch((err) => console.warn("The project title could not be renamed:", err));
    },
    [project?.projectId, projectId, saveProjectAnswers, setProject]
  );

  // Navigation works inside the app's Router; when rendered outside one
  // (tests), the hand-off falls back to a full page load.
  let navigate: (path: string) => void;
  try {
    navigate = useNavigate();
  } catch {
    navigate = (path: string) => window.location.assign(path);
  }
  const auditCitations = React.useCallback(() => {
    const draft = readManuscriptMarkdown(project?.answers);
    if (!draft.trim()) return;
    saveResearchHandoff({
      kind: "draft-to-audit",
      sources: [],
      draft: {
        text: draft,
        citationStyle: String(project?.answers?.["citation_style"] ?? "APA"),
        originWorkspace: "journal",
        originProjectId: projectId,
      },
    });
    navigate("/citation-audit");
  }, [project?.answers, projectId, navigate]);

  const autosaveVersion = project?.version || 1;
  // The assistant follows the view on screen, not the last saved stage.
  const panelStage: ResearchStage =
    JOURNAL_STUDIO_MODES.find((m) => m.id === currentMode)?.primaryStage ?? currentStage;

  if (error) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[color:var(--surface-canvas)] p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-[color:var(--state-danger-subtle)] flex items-center justify-center mb-2">
          <svg className="w-8 h-8 text-[color:var(--state-danger)]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
          </svg>
        </div>
        <p role="alert" className="max-w-md text-sm text-[color:var(--state-danger)] font-medium">{error}</p>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-[color:var(--border-control)] px-5 py-2.5 text-sm font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] transition-colors cursor-pointer"
          >
            Back to your projects
          </button>
        )}
      </div>
    );
  }

  if (isLoading || !project) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[color:var(--surface-canvas)]">
        <div className="flex items-center gap-3">
          <div className="spinner" />
          <span className="text-sm text-[color:var(--text-muted)] font-medium">Loading research workspace…</span>
        </div>
      </div>
    );
  }


  return (
    <div className="h-screen flex flex-col bg-[color:var(--surface-canvas)] text-[color:var(--text-primary)]">
      {isZenMode ? (
        <header className="h-10 shrink-0 px-4 border-b border-[color:var(--border-subtle)] bg-[color:var(--surface-canvas)] flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-xs font-semibold text-[color:var(--text-secondary)]">
            {displayTitle}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <WorkspaceAutosaveBadge
              compactOnSmall
              status={saveStatus}
              version={autosaveVersion}
            />
            <button
              type="button"
              onClick={() => setIsZenMode(false)}
              data-testid="zen-mode-toggle"
              aria-pressed={true}
              aria-label="Exit Zen Focus Mode"
              title="Exit Zen Focus Mode (Esc)"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border border-[color:var(--border-control)] bg-[color:var(--surface-raised)] text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] cursor-pointer"
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Exit Zen</span>
            </button>
          </div>
        </header>
      ) : (
        /* One header: back, title, the five views, save state, and the journal's own controls */
        <AppleStudioHeader
          projectTitle={displayTitle}
          onProjectTitleChange={handleProjectTitleChange}
          activePhase={
            currentMode === "protocol"
              ? "blueprint"
              : currentMode === "evidence"
              ? "evidence"
              : currentMode === "studio"
              ? "studio"
              : currentMode === "referee"
              ? "review"
              : currentMode === "audit" || currentMode === "audit_export"
              ? "delivery"
              : "blueprint"
          }
          onPhaseSelect={(phase: AppleStudioPhaseId) => {
            const modeMap: Record<AppleStudioPhaseId, "protocol" | "evidence" | "studio" | "referee" | "audit_export"> = {
              blueprint: "protocol",
              evidence: "evidence",
              studio: "studio",
              review: "referee",
              delivery: "audit_export",
            };
            setMode(modeMap[phase]);
          }}
          onBack={() => {
            if (onClose) onClose();
            else if (typeof window !== "undefined") window.location.href = "/projects";
          }}
          // Words, sources and the model are shown by the journal's own header controls below.
          stageSubtitles={{
            studio: targetWords > 0 ? `${actualWords}/${targetWords} words` : "Drafting",
          }}
          onOpenAiAccess={onOpenAiAccess}
        onChangeModel={onChangeModel}
          aiWorkspace="journal"
          autosaveStatus={saveStatus}
          projectVersion={autosaveVersion}
          inspectorOpen={contextPanelOpen}
          onToggleInspector={() => setContextPanelOpen((o) => !o)}
          rightActions={
            <JournalHeaderActions
              actualWords={actualWords}
              targetWords={targetWords}
              sourcesCount={totalVerifiedSourcesAndData}
              onAuditCitations={auditCitations}
            />
          }
        />
      )}

      <div className="flex-1 flex overflow-hidden relative">
        {/* The current view of the manuscript */}
        <main className="flex-1 flex flex-col min-w-0 bg-[color:var(--surface-canvas)] h-full overflow-hidden">
          <ChunkErrorBoundary>
            <Suspense fallback={<WorkspaceModeSkeleton mode={currentMode} />}>
              {currentMode === "evidence" ? (
                <EvidenceMatrixMode />
              ) : currentMode === "studio" ? (
                <ManuscriptStudioMode
                  focus={isZenMode}
                  onToggleFocus={() => setIsZenMode((z) => !z)}
                  onSaveStatusChange={setSaveStatus}
                />
              ) : currentMode === "referee" ? (
                <RefereeRebuttalMode />
              ) : currentMode === "audit" || currentMode === "audit_export" ? (
                <AuditExportMode />
              ) : (
                // Re-read the plan after a journal profile changes it.
                <ProtocolBlueprintMode key={project.answers?.["journal_profile_saved_at"] || "blueprint"} />
              )}
            </Suspense>
          </ChunkErrorBoundary>
        </main>

        {/* Assistant panel: docked on wide screens, an overlay on phones */}
        {!isZenMode && contextPanelOpen && (
          <div
            className="md:hidden fixed inset-0 z-30 bg-black/50 transition-opacity"
            onClick={() => setContextPanelOpen(false)}
          />
        )}
        {!isZenMode && contextPanelOpen && (
          <div className="absolute md:relative inset-y-0 right-0 z-40 border-l border-[color:var(--border-subtle)] flex flex-col w-80 shrink-0 bg-[color:var(--surface-canvas)] h-full">
            <ContextPanel
              currentStage={panelStage}
              isOpen={contextPanelOpen}
              onToggle={() => setContextPanelOpen(!contextPanelOpen)}
            />
          </div>
        )}
      </div>



    </div>
  );
}

export default function ResearchWorkspace({
  projectId,
  initialStage,
  onStageChange,
  onClose,
  onOpenAccountSettings,
  onOpenSourcesFinder,
  onOpenAiAccess,
  onChangeModel,
}: {
  projectId: string;
  initialStage: ResearchStage | null;
  onStageChange: (stage: ResearchStage, options?: { replace?: boolean }) => void;
  onClose?: () => void;
  onOpenAccountSettings?: () => void;
  onOpenSourcesFinder?: () => void;
  onOpenAiAccess?: (providerId?: string) => void;
  /** The model pill: opens AI Access at the answering connection, for this workspace. */
  onChangeModel?: (providerId?: string) => void;
}) {
  return (
    <ResearchProvider 
      projectId={projectId} 
      initialStage={initialStage} 
      onStageChangeCallback={onStageChange}
    >
      <ResearchWorkspaceInner 
        projectId={projectId}
        onClose={onClose}
        onOpenAccountSettings={onOpenAccountSettings}
        onOpenSourcesFinder={onOpenSourcesFinder}
        onOpenAiAccess={onOpenAiAccess}
        onChangeModel={onChangeModel}
      />
    </ResearchProvider>
  );
}
