import { AiModelSwitcher } from "../../desk/ai/AiModelSwitcher";
import type { WorkspaceId } from "../../desk/ai/modelChoices";
import React, { useState, useEffect } from "react";
import {
  ChevronLeft,
  Compass,
  Database,
  FileEdit,
  ShieldCheck,
  Send,
  Maximize2,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Cpu,
  Pencil,
  Check,
} from "lucide-react";
import WorkspaceAutosaveBadge, { type AutosaveState } from "./WorkspaceAutosaveBadge";

export type AppleStudioPhaseId = "blueprint" | "evidence" | "studio" | "review" | "delivery";

export interface AppleStudioStageItem {
  id: AppleStudioPhaseId;
  number: number;
  label: string;
  subtitle: string;
}

export const APPLE_STUDIO_STAGES: readonly AppleStudioStageItem[] = [
  { id: "blueprint", number: 1, label: "Blueprint", subtitle: "Scope & Architecture" },
  { id: "evidence", number: 2, label: "Evidence", subtitle: "Literature & Primary Data" },
  { id: "studio", number: 3, label: "Studio", subtitle: "Drafting & Synthesis Canvas" },
  { id: "review", number: 4, label: "Review", subtitle: "Adversarial Referee & Viva" },
  { id: "delivery", number: 5, label: "Delivery", subtitle: "Gate G7 & Camera-Ready Export" },
];

export interface AppleStudioHeaderProps {
  /** Project title */
  projectTitle: string;
  /** Optional handler when user edits title inline */
  onProjectTitleChange?: (nextTitle: string) => void;
  /** Active unified 5-stage phase ID */
  activePhase: AppleStudioPhaseId;
  /** Handler when user selects one of the 5 unified cognitive stages */
  onPhaseSelect: (phase: AppleStudioPhaseId) => void;
  /** Optional custom subtitles or stage overrides */
  stageSubtitles?: Partial<Record<AppleStudioPhaseId, string>>;
  /** Optional disabled/locked map for stages */
  lockedPhases?: Partial<Record<AppleStudioPhaseId, boolean>>;
  /** Handler to return to Desk dashboard */
  onBack?: () => void;
  /** Live metric text (e.g., "2,450 / 8,000 words" or "12 slides") */
  metricLabel?: string;
  /** Active AI model label */
  aiModelLabel?: string;
  /** Opens AI Access; receives the connection to expand when a model badge sent the person. */
  onOpenAiAccess?: (providerId?: string) => void;
  /** The model pill: opens AI Access at the answering connection, for this workspace. */
  onChangeModel?: (providerId?: string) => void;
  /** Shows the shared AI model switcher, tuned for this workspace. */
  aiWorkspace?: WorkspaceId;
  /** Autosave state */
  autosaveStatus?: AutosaveState | string;
  /** Project version for autosave badge */
  projectVersion?: number | string;
  /** Last saved timestamp string */
  lastSavedTime?: string | null;
  /** Zen Focus mode active state */
  zenMode?: boolean;
  /** Toggle Zen Focus mode (collapses sidebars in 1 click) */
  onToggleZenMode?: () => void;
  /** Inspector drawer open state */
  inspectorOpen?: boolean;
  /** Toggle Inspector drawer */
  onToggleInspector?: () => void;
  /** Optional additional action slot on the right */
  rightActions?: React.ReactNode;
  /** Hide the five stage tabs, for workspaces with their own stage bar. */
  hidePhaseTabs?: boolean;
}

const PHASE_ICONS: Record<AppleStudioPhaseId, React.ComponentType<{ className?: string }>> = {
  blueprint: Compass,
  evidence: Database,
  studio: FileEdit,
  review: ShieldCheck,
  delivery: Send,
};

/**
 * Shared Apple-Grade Top Workspace Bar (`h-14 px-4`) used consistently across all 5 workspaces:
 * - Left Zone: Back chevron, Deliverable Type badge, and inline Project Title with hover-to-edit affordance
 * - Center Zone: macOS/iPadOS-style 5-Stage Segmented Control (`role="tablist"`)
 * - Right Zone: Progressive Disclosure Capsule with Live Word/Slide Count, Active AI Model Pill,
 *   `<WorkspaceAutosaveBadge />`, Zen Focus Mode Toggle, and Inspector Toggle.
 */
export function AppleStudioHeader({
  projectTitle,
  onProjectTitleChange,
  activePhase,
  onPhaseSelect,
  stageSubtitles,
  lockedPhases,
  onBack,
  metricLabel,
  aiModelLabel,
  onOpenAiAccess,
  onChangeModel,
  aiWorkspace,
  autosaveStatus = "saved",
  projectVersion,
  lastSavedTime,
  zenMode = false,
  onToggleZenMode,
  inspectorOpen = false,
  onToggleInspector,
  rightActions,
  hidePhaseTabs = false,
}: AppleStudioHeaderProps): React.ReactElement {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(projectTitle);

  useEffect(() => {
    setDraftTitle(projectTitle);
  }, [projectTitle]);

  const commitTitleEdit = () => {
    setIsEditingTitle(false);
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== projectTitle && onProjectTitleChange) {
      onProjectTitleChange(trimmed);
    } else {
      setDraftTitle(projectTitle);
    }
  };

  return (
    <section aria-label="Studio header" className="shrink-0 z-30">
    <div
      role="toolbar"
      aria-label="Studio Workspace Chrome"
      data-testid="apple-studio-header"
      // Below 1280px the bar is two rows: Back, title and controls on top, the five
      // mode tabs on their own full-width row, so nothing is pushed off-screen
      // (one row overflowed at tablet width).
      className="apple-glass-header px-3 sm:px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 xl:py-0 xl:h-14 flex flex-wrap xl:flex-nowrap items-center justify-between gap-x-3 gap-y-2 shrink-0 z-30 select-none"
    >
      {/* Left Zone: Back to Desk + Deliverable Type Badge + Inline Editable Project Title */}
      <div className="flex items-center gap-2.5 min-w-[2rem] flex-1 xl:max-w-[32%] overflow-hidden">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            data-testid="studio-back-to-desk-btn"
            aria-label="Back to projects"
            title="Back to projects"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-secondary hover:text-primary hover:bg-surface-hover border border-transparent hover:border-border/70 transition-all duration-200 ease-out shrink-0 cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
        )}


        {isEditingTitle && onProjectTitleChange ? (
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={commitTitleEdit}
              onKeyDown={(e) => {
                if (e.key === "Enter") commitTitleEdit();
                if (e.key === "Escape") {
                  setDraftTitle(projectTitle);
                  setIsEditingTitle(false);
                }
              }}
              aria-label="Edit project title"
              data-testid="studio-project-title-input"
              autoFocus
              className="w-full min-w-[140px] px-2 py-1 text-xs font-semibold text-primary bg-surface border border-accent rounded-md focus:outline-none"
            />
            <button
              type="button"
              onClick={commitTitleEdit}
              aria-label="Save project title"
              className="p-1 rounded text-emerald-700 dark:text-emerald-300 hover:bg-surface-hover"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          // Read-only when the host workspace does not support renaming: a span, not a button.
          <span
            data-testid="studio-project-title"
            title={projectTitle}
            className={`group flex items-center gap-1.5 min-w-0 text-left px-1.5 py-1 rounded-md ${
              onProjectTitleChange ? "hover:bg-surface-hover cursor-pointer" : "cursor-default"
            }`}
            {...(onProjectTitleChange
              ? { onClick: () => setIsEditingTitle(true), role: "button" as const, tabIndex: 0 }
              : {})}
            onKeyDown={
              onProjectTitleChange
                ? (e) => {
                    if (e.key === "Enter" || e.key === " ") setIsEditingTitle(true);
                  }
                : undefined
            }
          >
            <span className="text-xs sm:text-sm font-semibold tracking-tight text-primary truncate">
              {projectTitle || "Untitled Research Project"}
            </span>
            {onProjectTitleChange && (
              <Pencil className="w-3 h-3 text-tertiary opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
            )}
          </span>
        )}
      </div>

      {/* Center Zone: Unified 5-Phase Segmented Control */}
      {hidePhaseTabs ? <div className="hidden sm:block sm:flex-1" /> : (
      <div
        role="tablist"
        aria-label="Workspace stages"
        data-testid="apple-studio-stage-pills"
        className="apple-segmented-pill order-last basis-full xl:order-none xl:basis-auto min-w-0 shrink xl:shrink-0 overflow-x-auto max-w-full"
      >
        {APPLE_STUDIO_STAGES.map((stage) => {
          const Icon = PHASE_ICONS[stage.id];
          const isActive = activePhase === stage.id;
          const isLocked = Boolean(lockedPhases?.[stage.id]);
          const subtitle = stageSubtitles?.[stage.id] || stage.subtitle;

          return (
            <button
              key={stage.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-disabled={isLocked}
              aria-label={stage.label}
              data-testid={`apple-stage-pill-${stage.id}`}
              onClick={() => {
                if (!isLocked) onPhaseSelect(stage.id);
              }}
              title={`${stage.number}. ${stage.label} — ${subtitle}${isLocked ? " (Complete prior stage first)" : ""}`}
              className={`relative flex flex-1 xl:flex-none justify-center items-center gap-1.5 px-2.5 sm:px-3 py-2 sm:py-1 rounded-lg text-xs font-semibold tracking-tight transition-all duration-200 ease-out cursor-pointer ${
                isActive
                  ? "bg-surface text-primary shadow-[var(--shadow-sm)] border-0"
                  : isLocked
                  ? "text-tertiary opacity-50 cursor-not-allowed"
                  : "text-secondary hover:text-primary hover:bg-surface/50"
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? "text-accent" : "text-tertiary"}`} />
              {/* On phones only the current stage shows its name, so the row fits. */}
              <span className={isActive ? "inline" : "hidden sm:inline"}>{stage.label}</span>
            </button>
          );
        })}
      </div>
      )}

      {/* Right Zone: Progressive Disclosure Status & Focus Capsule */}
      <div
        data-testid="studio-status-capsule"
        // Keeps its natural width so its controls never spill over the mode tabs; the title truncates instead.
        className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0"
      >
        {metricLabel && (
          <span
            data-testid="studio-live-metric-pill"
            className="hidden 2xl:inline-flex items-center px-2.5 py-1 rounded-full text-xs font-mono font-medium bg-surface-hover text-secondary border border-border/60 shrink-0 whitespace-nowrap"
          >
            {metricLabel}
          </span>
        )}

        {aiModelLabel && (
          <button
            type="button"
            onClick={() => onOpenAiAccess?.()}
            data-testid="studio-ai-model-pill"
            title="Active AI Model & Routing Settings"
            className="hidden 2xl:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-surface-hover hover:bg-surface text-secondary hover:text-primary border border-border/60 transition-all duration-200 ease-out shrink-0 cursor-pointer whitespace-nowrap"
          >
            <Cpu className="w-3 h-3 text-accent shrink-0" />
            <span className="truncate max-w-[120px]">{aiModelLabel}</span>
          </button>
        )}

        <WorkspaceAutosaveBadge
          compactOnSmall
          status={autosaveStatus}
          version={projectVersion}
          lastSavedTime={lastSavedTime ?? undefined}
        />

        {onToggleZenMode && (
          <button
            type="button"
            onClick={onToggleZenMode}
            data-testid="zen-mode-toggle"
            aria-pressed={zenMode}
            aria-label={zenMode ? "Exit Zen Focus Mode" : "Enter Zen Focus Mode"}
            title={zenMode ? "Exit Zen Focus Mode (Restore Sidebars)" : "Zen Focus Mode (Collapse All Sidebars)"}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border transition-all duration-200 ease-out shrink-0 cursor-pointer ${
              zenMode
                ? "bg-primary text-surface border-primary shadow-xs"
                : "bg-surface text-secondary hover:text-primary border-border/70 hover:bg-surface-hover"
            }`}
          >
            {zenMode ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span className="hidden md:inline text-xs font-semibold">Zen</span>
          </button>
        )}

        {aiWorkspace && <AiModelSwitcher testId="model-pill" onChangeModel={onChangeModel ?? onOpenAiAccess} />}
        {rightActions}

        {/* Collapse control for the right sidebar — always the far-right element, same icon in every workspace. */}
        {onToggleInspector && (
          <button
            type="button"
            onClick={onToggleInspector}
            data-testid="inspector-toggle"
            aria-pressed={inspectorOpen}
            aria-label={inspectorOpen ? "Close sidebar" : "Open sidebar"}
            title={inspectorOpen ? "Close sidebar" : "Open sidebar"}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors shrink-0 cursor-pointer ${
              inspectorOpen
                ? "bg-accent/15 text-primary border-accent/50"
                : "bg-surface text-secondary hover:text-primary border-border/70 hover:bg-surface-hover"
            }`}
          >
            {inspectorOpen ? <PanelRightClose className="w-4 h-4" aria-hidden="true" /> : <PanelRightOpen className="w-4 h-4" aria-hidden="true" />}
          </button>
        )}
      </div>
    </div>
    </section>
  );
}

export default AppleStudioHeader;

