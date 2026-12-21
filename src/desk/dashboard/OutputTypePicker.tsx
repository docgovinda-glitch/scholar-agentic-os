import { useCallback, useEffect, useRef, useState } from "react";
import type { OutputTypeSummary } from "../types";
import { FORMAT_TILES, getFormatTileTheme, isWorkspaceTile, workspaceTileRoute } from "./constants";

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
    case "SOURCES-FINDER":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.25-5.25M17 10.5a6.5 6.5 0 11-13 0 6.5 6.5 0 0113 0z" />
        </svg>
      );
    case "LITERATURE-GAP-MAPPER":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 10h16M4 14h10M4 18h7M17 14l4 4m0-4l-4 4" />
        </svg>
      );
    case "CITATION-AUDIT":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m-2 9a9 9 0 11-9-9 9 9 0 019 9z" transform="translate(1.5 0)" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 3h9l3 3v4M6 3v18h6" />
        </svg>
      );
    case "PARAPHRASER":
      return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M15 4V2m0 14v-2M8 9h2m10 0h2m-4.2-4.2l1.4-1.4M10.8 11.8L3 19.6a1.4 1.4 0 002 2l7.8-7.8m-2-2l2 2m0 0l2.8-2.8a1.4 1.4 0 00-2-2L10.8 11.8z" />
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
  onOpenWorkspace,
}: {
  types: OutputTypeSummary[] | null;
  creating: boolean;
  onPick: (id: string) => void;
  onCancel: () => void;
  onOpenWorkspace: (route: string) => void;
}) {
  const [selected, setSelected] = useState("");
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [pageSize, setPageSize] = useState(1);

  const CARD_GAP_PX = 20;

  const scrollToIndex = useCallback((index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const clamped = Math.max(0, Math.min(index, FORMAT_TILES.length - 1));
    const card = track.children[clamped] as HTMLElement | undefined;
    if (!card) return;
    track.scrollTo({ left: card.offsetLeft, behavior: "smooth" });
  }, []);

  /** Measures how many cards fit one viewport, so the dots can mark pages, not cards. */
  const handleTrackScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track || track.clientWidth === 0) return;
    const first = track.children[0] as HTMLElement | undefined;
    if (!first) return;
    const step = first.offsetWidth + CARD_GAP_PX;
    setPageSize(Math.max(1, Math.floor((track.clientWidth + CARD_GAP_PX) / step)));
    const maxScroll = track.scrollWidth - track.clientWidth;
    const reachedEnd = maxScroll > 0 && track.scrollLeft >= maxScroll - 2;
    const nearest = Math.round(track.scrollLeft / step);
    setActiveIndex(
      reachedEnd ? FORMAT_TILES.length - 1 : Math.max(0, Math.min(nearest, FORMAT_TILES.length - 1)),
    );
  }, []);

  useEffect(() => {
    handleTrackScroll();
  }, [handleTrackScroll]);

  const pageCount = Math.max(1, Math.ceil(FORMAT_TILES.length / Math.max(1, pageSize)));
  const activePage = Math.min(pageCount - 1, Math.floor(activeIndex / Math.max(1, pageSize)));
  const scrollToPage = useCallback(
    (page: number) => scrollToIndex(Math.min(FORMAT_TILES.length - 1, page * pageSize)),
    [scrollToIndex, pageSize],
  );

  return (
    <div className="max-w-6xl mx-auto py-6 animate-fade-in font-sans">
      <button
        onClick={onCancel}
        className="mb-8 inline-flex items-center gap-2 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-all px-4 py-2 rounded-full bg-[color:var(--surface-raised)] border-0 shadow-[var(--shadow-sm)] cursor-pointer font-sans"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M10 19l-7-7m0 0l7-7m-7 7h18" />
        </svg>
        <span>Back to projects</span>
      </button>

      <div className="sr-only">
        <h2>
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
            onChange={(e) => {
              const v = e.target.value;
              setSelected(v);
              if (v && !creating) onPick(v);
            }}
            className="sr-only"
          >
            <option value="" disabled>Choose a format...</option>
            {FORMAT_TILES.filter((tile) => !isWorkspaceTile(tile.id)).map((tile) => (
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

          {/* Interactive Format Tiles Carousel */}
          <div className="relative w-full max-w-5xl mx-auto">
            <button
              type="button"
              aria-label="Previous formats"
              disabled={creating || activeIndex === 0}
              onClick={() => scrollToIndex(Math.max(0, activeIndex - pageSize))}
              className="flex absolute -left-2 md:-left-5 top-1/2 z-10 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] shadow-[var(--shadow-md)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-0 disabled:cursor-default cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <button
              type="button"
              aria-label="Next formats"
              disabled={creating || activeIndex >= FORMAT_TILES.length - 1}
              onClick={() => scrollToIndex(Math.min(FORMAT_TILES.length - 1, activeIndex + pageSize))}
              className="flex absolute -right-2 md:-right-5 top-1/2 z-10 -translate-y-1/2 h-9 w-9 items-center justify-center rounded-full border-0 bg-[color:var(--surface-raised)] text-[color:var(--text-secondary)] shadow-[var(--shadow-md)] transition-colors hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] disabled:opacity-0 disabled:cursor-default cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
            </button>
            <div
              ref={trackRef}
              onScroll={handleTrackScroll}
              className="flex w-full gap-5 overflow-x-auto snap-x snap-mandatory pb-2 scholar-scrollbar"
            >
            {FORMAT_TILES.map((tile) => {
              const isSelected = selected === tile.id;
              const tileTheme = getFormatTileTheme(tile.id);
              const workspaceRoute = workspaceTileRoute(tile.id);

              return (
                <button
                  key={tile.id}
                  type="button"
                  disabled={creating}
                  aria-label={`${workspaceRoute ? "Open" : "Start"} ${tile.label}`}
                  onClick={() => {
                    if (creating) return;
                    if (workspaceRoute) onOpenWorkspace(workspaceRoute);
                    else onPick(tile.id);
                  }}
                  className={`group shrink-0 w-[85%] sm:w-[46%] md:w-[31%] snap-center bg-[color:var(--surface-raised)] hover:bg-[color:var(--surface-hover)] border-0 rounded-2xl p-6 transition-all duration-200 hover:-translate-y-1 shadow-[var(--shadow-sm)] hover:shadow-[var(--shadow-md)] cursor-pointer flex flex-col justify-between min-h-[14.5rem] text-left relative ${isSelected
                    ? "ring-2 ring-[color:var(--focus-ring)]"
                    : ""
                    }`}
                >
                  <div>
                    <div className="flex items-center justify-between w-full mb-3">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 transition-transform duration-200 group-hover:scale-105 shadow-2xs ${tileTheme.badgeBg}`}>
                        <FormatIcon id={tile.id} className="w-4 h-4" />
                      </div>
                      <svg className="w-4 h-4 text-neutral-400 dark:text-neutral-500 opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 transition-all duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 12h14m-7-7 7 7-7 7" />
                      </svg>
                    </div>
                    <h3 className="text-[15px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 leading-snug">
                      {tile.label}
                    </h3>
                    <p className="text-[12px] leading-relaxed font-normal text-neutral-500 dark:text-neutral-400 mt-1.5">
                      {tile.guidance || tile.usp}
                    </p>
                  </div>
                  <ul className="pt-3 mt-4 flex flex-col gap-1 text-[12px] text-[color:var(--text-muted)] font-sans leading-tight">
                    {((tile.specs || tile.footer).split(" · ")).map((part, idx) => (
                      <li key={idx} className="font-medium">{part}</li>
                    ))}
                  </ul>
                </button>
              );
            })}
            </div>

            {/* Pagination dots — one per page of the carousel */}
            <div className="mt-3 flex items-center justify-center gap-2" role="group" aria-label="Format pages">
              {Array.from({ length: pageCount }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  aria-label={`Go to page ${i + 1} of ${pageCount}`}
                  aria-current={activePage === i ? "true" : undefined}
                  disabled={creating}
                  onClick={() => scrollToPage(i)}
                  className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer disabled:cursor-default ${activePage === i
                    ? "w-6 bg-neutral-800 dark:bg-white"
                    : "w-1.5 bg-neutral-300 hover:bg-neutral-400 dark:bg-white/20 dark:hover:bg-white/40"
                    }`}
                />
              ))}
            </div>
          </div>

          <div className="hidden" aria-hidden="true">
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
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Sources Finder</strong>
            <span>— authentic, cited reading lists</span>
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-gray-300 dark:text-neutral-700">·</span>
          <span className="flex items-center gap-1.5">
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Gap Mapper</strong>
            <span>— synthesis & research gaps</span>
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-gray-300 dark:text-neutral-700">·</span>
          <span className="flex items-center gap-1.5">
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Citation Audit</strong>
            <span>— verified citations for any draft</span>
          </span>
          <span aria-hidden="true" className="hidden sm:inline text-gray-300 dark:text-neutral-700">·</span>
          <span className="flex items-center gap-1.5">
            <strong className="font-semibold text-gray-900 dark:text-gray-100">Paraphraser</strong>
            <span>— varied prose, locked citations</span>
          </span>
        </div>
      </footer>
    </div>
  );
}
