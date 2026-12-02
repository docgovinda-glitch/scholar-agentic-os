import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Check, Database, SlidersHorizontal, X } from "lucide-react";
import {
  DISCIPLINE_PROFILES,
  loadAskScholarSettings,
  saveAskScholarSettings,
  type AcademicDiscipline,
  type AnswerLengthPreference,
  type AskScholarUserSettings,
} from "../../config/askScholarConfig";
import {
  DEFAULT_SCHOLAR_FILTERS,
  type ScholarFilters,
  type SourceScope,
} from "../../domain/ask/scholarFilters";
import type { ScholarVaultGroundingOption } from "../ask/ScholarFilterBar";
import { PHONE_SHEET_CLASSES, useIsPhoneSheet } from "./usePhoneSheet";

const SOURCE_SCOPES: Array<{ id: SourceScope; label: string }> = [
  { id: "peer_reviewed", label: "Peer-reviewed only" },
  { id: "full_text_oa", label: "Full-text open access" },
];

export interface AskScholarSettingsPopoverProps {
  /** Controlled use: the parent owns and saves the settings. Omit to let the popover keep its own. */
  settings?: AskScholarUserSettings;
  onUpdateSettings?: (partial: Partial<AskScholarUserSettings>) => void;
  filters?: ScholarFilters;
  onFiltersChange?: (filters: ScholarFilters) => void;
  vaultGrounding?: ScholarVaultGroundingOption;
  direction?: "up" | "down";
}

export function AskScholarSettingsPopover({
  settings: externalSettings,
  onUpdateSettings,
  filters,
  onFiltersChange,
  vaultGrounding,
  direction = "up",
}: AskScholarSettingsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [yearsChecked, setYearsChecked] = useState(false);
  const [internalSettings, setInternalSettings] = useState<AskScholarUserSettings>(() =>
    loadAskScholarSettings()
  );
  const settings = externalSettings || internalSettings;
  const popRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneSheet();

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    if (open) {
      document.addEventListener("mousedown", handleOutside);
    }
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const updateSetting = <K extends keyof AskScholarUserSettings>(
    key: K,
    value: AskScholarUserSettings[K]
  ) => {
    if (onUpdateSettings) {
      onUpdateSettings({ [key]: value });
      return;
    }
    setInternalSettings(saveAskScholarSettings({ [key]: value }));
  };

  const hasFilters = Boolean(filters && onFiltersChange);
  const patchFilters = (patch: Partial<ScholarFilters>) => {
    if (!filters || !onFiltersChange) return;
    onFiltersChange({ ...filters, ...patch });
  };
  const toggleScope = (id: SourceScope) => {
    if (!filters || !onFiltersChange) return;
    patchFilters({
      scopes: filters.scopes.includes(id)
        ? filters.scopes.filter((s) => s !== id)
        : [...filters.scopes, id],
    });
  };
  const inverted = Boolean(
    filters &&
      filters.yearFrom !== undefined &&
      filters.yearTo !== undefined &&
      filters.yearFrom > filters.yearTo
  );
  const hasActiveFilterBadge = Boolean(
    (filters && (filters.yearPreset !== "any" || filters.scopes.length > 0)) ||
      vaultGrounding?.enabled
  );

  const yearInput = (key: "yearFrom" | "yearTo", label: string) => (
    <input
      aria-label={label}
      name={key}
      aria-invalid={yearsChecked && inverted}
      onBlur={() => setYearsChecked(true)}
      onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
      type="number"
      min={1900}
      max={2100}
      value={filters?.[key] ?? ""}
      onChange={(e) =>
        patchFilters({
          yearPreset: "custom",
          [key]: e.target.value ? Number(e.target.value) : undefined,
        })
      }
      className="w-20 rounded-md border border-neutral-200 dark:border-white/15 bg-neutral-50 dark:bg-ink-900 px-2 py-1 text-xs text-neutral-900 dark:text-neutral-100"
    />
  );

  const panel = (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="AskScholar Settings"
      data-testid="ask-scholar-settings-popover"
      className={
        phone
          ? `${PHONE_SHEET_CLASSES} p-3.5 rounded-2xl bg-white dark:bg-ink-800 border border-neutral-200 dark:border-white/15 space-y-3 text-xs scholar-scrollbar animate-in fade-in duration-150`
          : `absolute ${
              direction === "up" ? "right-0 bottom-full mb-2" : "right-0 top-full mt-2"
            } z-50 w-80 max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto p-3.5 rounded-2xl bg-white dark:bg-ink-800 border border-neutral-200 dark:border-white/15 shadow-2xl space-y-3 text-xs scholar-scrollbar animate-in fade-in ${
              direction === "up" ? "slide-in-from-bottom-2" : "slide-in-from-top-2"
            } duration-150`
      }
    >
      <div className="flex items-center justify-between pb-2 border-b border-neutral-200/70 dark:border-white/10">
        <span className="font-bold text-neutral-900 dark:text-neutral-100">Filters &amp; Preferences</span>
        <div className="flex items-center gap-2">
          {filters && onFiltersChange && (filters.yearPreset !== "any" || filters.scopes.length > 0) && (
            <button
              type="button"
              onClick={() => onFiltersChange(DEFAULT_SCHOLAR_FILTERS)}
              className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white underline cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            aria-label="Close preferences"
            onClick={() => setOpen(false)}
            className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {hasFilters && filters && (
        <>
          {/* Publication Years */}
          <div className="space-y-1.5" data-testid="scholar-year-filter">
            <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300">
              Publication Years
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ["any", "Any year"],
                  ["2020-2026", "2020–2026"],
                  ["custom", "Custom"],
                ] as const
              ).map(([preset, label]) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={filters.yearPreset === preset}
                  onClick={() => patchFilters({ yearPreset: preset })}
                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                    filters.yearPreset === preset
                      ? "bg-white text-neutral-900 border-neutral-300 shadow-xs dark:bg-white/15 dark:text-white dark:border-white/20"
                      : "bg-neutral-50 dark:bg-white/5 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-white/10"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {filters.yearPreset === "custom" && (
              <div className="pt-1 text-xs text-neutral-500">
                <div className="flex items-center gap-1.5">
                  {yearInput("yearFrom", "From year")}
                  <span>–</span>
                  {yearInput("yearTo", "To year")}
                </div>
                {yearsChecked && inverted && (
                  <p role="alert" className="mt-1 text-xs text-[color:var(--state-danger)]">
                    “From” is after “To”.{" "}
                    <button
                      type="button"
                      className="cursor-pointer underline"
                      onClick={() => patchFilters({ yearFrom: filters.yearTo, yearTo: filters.yearFrom })}
                    >
                      Swap
                    </button>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Sources */}
          <div className="space-y-1" data-testid="scholar-source-filter">
            <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300">
              Sources
            </span>
            <div className="space-y-0.5">
              {SOURCE_SCOPES.map((s) => {
                const selected = filters.scopes.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleScope(s.id)}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-white/5"
                  >
                    <Check
                      className={`h-3.5 w-3.5 shrink-0 ${selected ? "text-[color:var(--research)]" : "opacity-0"}`}
                      aria-hidden="true"
                    />
                    <span>{s.label}</span>
                  </button>
                );
              })}
              {vaultGrounding && (
                <button
                  type="button"
                  aria-pressed={vaultGrounding.enabled}
                  aria-label="Ground in my Vault"
                  data-testid="sources-vault-grounding-toggle"
                  onClick={vaultGrounding.onToggle}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-white/5"
                >
                  <span className="flex items-center gap-2">
                    <Check
                      className={`h-3.5 w-3.5 shrink-0 ${
                        vaultGrounding.enabled ? "text-[color:var(--research)]" : "opacity-0"
                      }`}
                      aria-hidden="true"
                    />
                    <Database className="h-3.5 w-3.5 shrink-0 text-neutral-500" aria-hidden="true" />
                    <span>Ground in my Vault</span>
                  </span>
                  {vaultGrounding.signedIn && vaultGrounding.itemCount > 0 && (
                    <span className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                      {vaultGrounding.itemCount}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                aria-pressed={filters.scopes.includes("vault_only")}
                onClick={() => toggleScope("vault_only")}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-neutral-800 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-white/5"
              >
                <Check
                  className={`h-3.5 w-3.5 shrink-0 ${
                    filters.scopes.includes("vault_only") ? "text-[color:var(--research)]" : "opacity-0"
                  }`}
                  aria-hidden="true"
                />
                <span>My Vault only</span>
              </button>
            </div>
          </div>

          <div className="border-t border-neutral-200/70 dark:border-white/10" />
        </>
      )}

      {/* Preferred Academic Discipline */}
      <div className="space-y-1">
        <label htmlFor="pref-discipline" className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300">
          Preferred Discipline
        </label>
        <select
          id="pref-discipline"
          value={settings.preferredDiscipline}
          onChange={(e) => updateSetting("preferredDiscipline", e.target.value as AcademicDiscipline)}
          className="w-full px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-ink-900 border border-neutral-200 dark:border-white/15 text-neutral-900 dark:text-neutral-100 text-xs"
        >
          {Object.values(DISCIPLINE_PROFILES).map((prof) => (
            <option key={prof.id} value={prof.id}>
              {prof.label}
            </option>
          ))}
        </select>
      </div>

      {/* Answer Length Preference */}
      <div className="space-y-1">
        <span className="block text-xs font-semibold text-neutral-600 dark:text-neutral-300">Answer Length Preference</span>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
          {(["concise", "standard", "detailed"] as AnswerLengthPreference[]).map((len) => (
            <button
              key={len}
              type="button"
              data-testid={`pref-length-${len}`}
              onClick={() => updateSetting("answerLengthPreference", len)}
              className={`py-1.5 rounded-lg text-xs font-semibold capitalize border transition-colors cursor-pointer ${
                settings.answerLengthPreference === len
                  ? "bg-white text-neutral-900 border-neutral-300 shadow-xs dark:bg-white/15 dark:text-white dark:border-white/20"
                  : "bg-neutral-50 dark:bg-white/5 text-neutral-700 dark:text-neutral-300 border-neutral-200 dark:border-white/10"
              }`}
            >
              {len}
            </button>
          ))}
        </div>
      </div>

    </div>
  );

  return (
    <div ref={popRef} className="relative inline-flex items-center">
      <button
        type="button"
        data-testid="ask-scholar-settings-btn"
        aria-label="AskScholar filters and preferences"
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--focus-ring)] sm:min-h-8 min-w-10 sm:min-w-8 ${
          hasActiveFilterBadge
            ? "bg-neutral-900/5 text-neutral-900 ring-1 ring-neutral-300 dark:bg-white/15 dark:text-white dark:ring-white/20"
            : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white"
        }`}
        title="Filters & preferences: years, sources, discipline, and answer length"
      >
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
        {hasActiveFilterBadge && (
          <span
            className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[color:var(--research)]"
            aria-hidden="true"
          />
        )}
      </button>

      {open && (phone ? createPortal(panel, document.body) : panel)}
    </div>
  );
}
