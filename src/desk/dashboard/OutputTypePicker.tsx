import { useState } from "react";
import { X, Info } from "lucide-react";
import type { OutputTypeSummary } from "../types";
import { FORMAT_TILES, getFormatTileTheme } from "./constants";
import { useIsPhoneSheet } from "../components/usePhoneSheet";

/** Modern wireframe icon for academic formats */
export function FormatIcon({ id, className = "w-4 h-4" }: { id: string; className?: string }) {
  switch (id) {
    case "OT-01":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
      );
    case "OT-10":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
        </svg>
      );
    case "OT-07":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.422a12.083 12.083 0 01.665 6.479A11.952 11.952 0 0012 20.055a11.952 11.952 0 00-6.824-2.998 12.078 12.078 0 01.665-6.479L12 14zm-4 6v-7.5" />
        </svg>
      );
    case "OT-22":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M7 12l3-3 3 3 4-4M8 21l4-4 4 4M3 4h18M4 4h16v12a1 1 0 01-1 1H5a1 1 0 01-1-1V4z" />
        </svg>
      );
    default:
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h10M4 18h14M16 10l4 4m0-4l-4 4" />
        </svg>
      );
  }
}

export function ChooseOutputType({
  types,
  creating,
  onPick,
  onCancel,
}: {
  types: OutputTypeSummary[] | null;
  creating: boolean;
  onPick: (id: string) => void;
  onCancel: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [detailsTileId, setDetailsTileId] = useState("");
  const phone = useIsPhoneSheet();

  const commit = (id: string) => {
    if (id) onPick(id);
  };

  /*
   * Phone layout: compact selectable rows so every format fits one screen,
   * tap = select with the pinned bar committing, full details on demand via
   * a bottom sheet instead of printed on each card.
   */
  if (phone) {
    const detailsTile = FORMAT_TILES.find((t) => t.id === detailsTileId);
    return (
      <div className="w-full animate-fade-in font-sans" data-testid="phone-format-picker">
        <div className="flex items-center gap-3 pt-4 pb-1">
          <button
            type="button"
            onClick={onCancel}
            aria-label="Back to projects"
            className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border border-neutral-200 text-neutral-600 transition-colors hover:bg-neutral-100 active:scale-95 dark:border-white/10 dark:text-neutral-300 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight text-neutral-900 dark:text-neutral-100">New project</h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">What will you create?</p>
          </div>
        </div>

        {!types ? (
          <div className="flex items-center justify-center py-20">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-neutral-400 border-t-transparent dark:border-white/40" />
          </div>
        ) : (
          <>
            <select
              id="output-type"
              aria-label="Target Publication Type"
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="sr-only"
            >
              <option value="" disabled>Choose a format...</option>
              {FORMAT_TILES.map((tile) => (
                <option key={tile.id} value={tile.id}>
                  {tile.label}
                </option>
              ))}
              {types
                .filter((t) => t.id !== "OT-07" && !FORMAT_TILES.some((f) => f.id === t.id))
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
            </select>

            <div role="radiogroup" aria-label="Target Publication Type" className="mt-4 pb-4">
              {FORMAT_TILES.map((tile) => {
                const isSelected = selected === tile.id;
                const tileTheme = getFormatTileTheme(tile.id);
                return (
                  <button
                    key={tile.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelected(tile.id)}
                    className={`flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-all active:scale-[0.99] cursor-pointer ${
                      isSelected
                        ? "border-neutral-900 bg-white ring-1 ring-neutral-900 dark:border-white/70 dark:bg-ink-750 dark:ring-white/50"
                        : "border-neutral-200 bg-white dark:border-white/10 dark:bg-ink-750"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border ${
                        isSelected ? "border-neutral-900 dark:border-white" : "border-neutral-300 dark:border-white/30"
                      }`}
                    >
                      {isSelected && <span className="h-2.5 w-2.5 rounded-full bg-neutral-900 dark:bg-white" />}
                    </span>
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tileTheme.badgeBg}`}>
                      <FormatIcon id={tile.id} className="h-4 w-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold text-neutral-900 dark:text-neutral-100">{tile.label}</span>
                      <span className="block truncate text-xs text-neutral-500 dark:text-neutral-400">
                        {(tile.specs || tile.footer).split(" · ").slice(0, 2).join(" · ")}
                      </span>
                    </span>
                    <span
                      role="button"
                      tabIndex={0}
                      aria-label={`About ${tile.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailsTileId(tile.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          e.stopPropagation();
                          setDetailsTileId(tile.id);
                        }
                      }}
                      className="flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-white/10 dark:hover:text-neutral-200"
                    >
                      <Info className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="sticky bottom-0 z-10 -mx-4 border-t border-neutral-200 bg-paper-cool/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md dark:border-white/10 dark:bg-ink-850/95">
              <button
                type="button"
                onClick={() => commit(selected)}
                disabled={!selected || creating}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-neutral-900 px-6 py-3 text-sm font-semibold text-white shadow-sm transition-transform active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-white dark:text-neutral-900"
              >
                {creating ? (
                  <>
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                    <span>Initializing Workspace...</span>
                  </>
                ) : (
                  <>
                    <span>{selected ? `Create ${FORMAT_TILES.find((t) => t.id === selected)?.label || "project"}` : "Choose a format"}</span>
                    {selected && <span aria-hidden="true" className="text-base font-bold">→</span>}
                  </>
                )}
              </button>
            </div>
          </>
        )}

        {detailsTile && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`About ${detailsTile.label}`}
            className="fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-xs animate-in fade-in duration-150"
            onClick={() => setDetailsTileId("")}
          >
            <div
              className="w-full rounded-t-3xl border border-neutral-200 bg-white p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl animate-in slide-in-from-bottom duration-200 dark:border-white/15 dark:bg-ink-750"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-neutral-200 dark:bg-white/20" aria-hidden="true" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${getFormatTileTheme(detailsTile.id).badgeBg}`}>
                    <FormatIcon id={detailsTile.id} className="h-5 w-5" />
                  </span>
                  <h3 className="text-base font-bold text-neutral-900 dark:text-neutral-100">{detailsTile.label}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailsTileId("")}
                  aria-label="Close details"
                  className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-neutral-400 hover:bg-neutral-100 dark:hover:bg-white/10"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300">{detailsTile.guidance || detailsTile.usp}</p>
              <ul className="mt-4 space-y-1.5 border-t border-neutral-100 pt-3 text-xs font-medium text-neutral-600 dark:border-white/5 dark:text-neutral-400">
                {(detailsTile.specs || detailsTile.footer).split(" · ").map((part, idx) => (
                  <li key={idx}>{part}</li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => {
                  setSelected(detailsTile.id);
                  setDetailsTileId("");
                }}
                className="mt-5 w-full cursor-pointer rounded-full bg-neutral-900 px-6 py-2.5 text-sm font-semibold text-white transition-transform active:scale-95 dark:bg-white dark:text-neutral-900"
              >
                Select {detailsTile.label}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto py-6 animate-fade-in font-sans">
      <button
        onClick={onCancel}
        className="mb-8 inline-flex items-center gap-2 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 transition-all px-4 py-2 rounded-full bg-neutral-100 dark:bg-ink-750 border border-neutral-200 dark:border-white/10 shadow-sm cursor-pointer font-sans"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        <span>Back to projects</span>
      </button>

      <div className="mb-8">
        <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-900 dark:text-neutral-100 font-sans mb-1.5">
          Select Output Format
        </h2>
      </div>

      {!types ? (
        <div className="flex items-center justify-center py-20 border border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-ink-750 rounded-2xl shadow-sm">
          <div className="w-8 h-8 border-2 border-neutral-400 dark:border-white/40 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="space-y-6">
          {/* Accessible hidden select to ensure test & screen reader compatibility */}
          <select
            id="output-type"
            aria-label="Target Publication Type"
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            className="sr-only"
          >
            <option value="" disabled>Choose a format...</option>
            {FORMAT_TILES.map((tile) => (
              <option key={tile.id} value={tile.id}>
                {tile.label}
              </option>
            ))}
            {/* Preserve any extra test types */}
            {types
              .filter((t) => t.id !== "OT-07" && !FORMAT_TILES.some((f) => f.id === t.id))
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
          </select>

          {/* Interactive Format Tiles Grid */}
          <div className="grid w-full grid-cols-1 md:grid-cols-3 gap-5 max-w-5xl mx-auto">
            {FORMAT_TILES.map((tile) => {
              const isSelected = selected === tile.id;
              const tileTheme = getFormatTileTheme(tile.id);

              return (
                <div
                  key={tile.id}
                  onClick={() => setSelected(tile.id)}
                  onDoubleClick={() => onPick(tile.id)}
                  className={`group bg-neutral-50/80 dark:bg-white/5 border border-neutral-200 dark:border-white/10 hover:border-neutral-300 dark:hover:border-white/20 ${tileTheme.hoverBorder} rounded-2xl p-5 transition-all duration-150 hover:-translate-y-0.5 shadow-xs hover:shadow cursor-pointer flex flex-col justify-between min-h-[15.5rem] text-left relative ${
                    isSelected
                      ? "ring-2 ring-neutral-400 dark:ring-white/30 border-neutral-400 dark:border-white/30"
                      : ""
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between w-full mb-3">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform duration-200 group-hover:scale-105 shadow-2xs ${tileTheme.badgeBg}`}>
                        <FormatIcon id={tile.id} className="w-4 h-4" />
                      </div>
                      <button
                        type="button"
                        disabled={creating}
                        aria-label={`Start ${tile.label}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onPick(tile.id);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-neutral-900/5 dark:bg-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-900 hover:text-white dark:hover:bg-white dark:hover:text-neutral-900 transition-colors cursor-pointer disabled:opacity-40"
                      >
                        <span>Start</span>
                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M7 17L17 7M17 7H7M17 7V17" />
                        </svg>
                      </button>
                    </div>
                    <h3 className="text-[15px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 leading-snug">
                      {tile.label}
                    </h3>
                    <p className="text-[12px] leading-relaxed font-normal text-neutral-500 dark:text-neutral-400 mt-1.5">
                      {tile.guidance || tile.usp}
                    </p>
                  </div>
                  <ul className="pt-3 mt-3 border-t border-neutral-100 dark:border-white/5 flex flex-col gap-0.5 text-[12px] text-neutral-600 dark:text-neutral-400 font-sans leading-tight">
                    {((tile.specs || tile.footer).split(" · ")).map((part, idx) => (
                      <li key={idx} className="font-medium">{part}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* Sticky Action Bar (stays visible on phones without scrolling past all 3 cards) */}
          <div className="sticky bottom-0 z-10 -mx-4 px-4 py-3 sm:static sm:mx-0 sm:px-0 sm:py-0 sm:pt-4 bg-paper-cool/90 dark:bg-ink-850/90 sm:bg-transparent dark:sm:bg-transparent backdrop-blur-md sm:backdrop-blur-none border-t border-neutral-200 dark:border-white/10 flex items-center justify-end font-sans">
            <button
              onClick={() => onPick(selected)}
              disabled={!selected || creating}
              className="w-full sm:w-auto rounded-full bg-neutral-900 dark:bg-white px-6 py-2.5 text-xs font-semibold text-white dark:text-neutral-900 hover:bg-neutral-800 dark:hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-transform active:scale-95 font-sans"
            >
              {creating ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-current border-t-transparent rounded-full animate-spin" />
                  <span>Initializing Workspace...</span>
                </>
              ) : (
                <>
                  <span>{selected ? `Create ${FORMAT_TILES.find((t) => t.id === selected)?.label || "project"}` : "Choose a format"}</span>
                  <span aria-hidden="true" className="text-sm font-bold">→</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Footer info banner */}
      <footer className="mt-12 py-4 px-4 text-center text-xs text-neutral-500 dark:text-neutral-400 border-t border-neutral-200 dark:border-white/10 font-sans">
        <div className="flex flex-col sm:flex-row items-center justify-center gap-2 sm:gap-6 font-normal">
          <span className="flex items-center gap-1.5">
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Projects</strong>
            <span>— synced to account</span>
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-gray-300 dark:text-neutral-700">·</span>
          <span className="flex items-center gap-1.5">
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Private Vault</strong>
            <span>— client-side encrypted</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
