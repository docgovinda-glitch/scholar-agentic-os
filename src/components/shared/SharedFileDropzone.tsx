/**
 * SharedFileDropzone — the one reusable, accessible drag-and-drop intake used
 * across the platform (Sources Finder, Literature & Gap Mapper, Citation
 * Audit, and the retrofitted existing workspaces). Drag a file onto the zone
 * or click to browse; parsing runs through `useFileDrop` (server
 * `/api/parse-file`, or the shared BibTeX/RIS importers for reference files).
 * Non-intrusive: it never blocks typing or pasting elsewhere on the page.
 */
import { FileUp, Loader2 } from "lucide-react";
import { useFileDrop, type ParsedDropFile, type UseFileDropOptions } from "../../hooks/useFileDrop.ts";
import { showAppToast } from "../ui/FeedbackSystem.tsx";

export interface SharedFileDropzoneProps extends UseFileDropOptions {
  /** Instruction shown inside the zone, e.g. "Drop a proposal, outline or draft". */
  label: string;
  /** Smaller helper line naming the accepted formats. */
  hint?: string;
  /** Compact one-line variant for tight step headers. */
  compact?: boolean;
  className?: string;
}

export function SharedFileDropzone({
  label,
  hint,
  compact = false,
  className = "",
  ...dropOptions
}: SharedFileDropzoneProps) {
  const drop = useFileDrop(dropOptions);

  return (
    <div className={className}>
      <div
        {...drop.dragHandlers}
        className={`group rounded-2xl border-2 border-dashed transition-colors ${
          drop.isDragOver
            ? "border-[color:var(--research)] bg-[color:var(--research)]/5"
            : "border-neutral-300 bg-neutral-50 hover:border-neutral-400 dark:border-white/15 dark:bg-white/5 dark:hover:border-white/25"
        } ${compact ? "px-3 py-2.5" : "px-4 py-6"}`}
      >
        <button
          type="button"
          onClick={drop.openBrowse}
          disabled={drop.isParsing}
          className="flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 text-center disabled:cursor-wait"
          aria-label={`${label}. Drag and drop a file here, or click to browse.`}
        >
          {drop.isParsing ? (
            <Loader2 className="h-5 w-5 animate-spin text-neutral-500 dark:text-neutral-400" aria-hidden="true" />
          ) : (
            <FileUp className="h-5 w-5 text-neutral-400 dark:text-neutral-500" aria-hidden="true" />
          )}
          <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
            {drop.isParsing ? drop.parseStatus || "Parsing…" : label}
          </span>
          {!compact && !drop.isParsing && (
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {hint ?? "Drag & drop or click to browse"}
            </span>
          )}
        </button>
        <input
          ref={drop.inputRef}
          type="file"
          multiple={dropOptions.multiple}
          accept={drop.acceptAttribute}
          aria-label={`Choose a file: ${label}`}
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            if (e.target.files?.length) void drop.processFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {drop.error && (
        <p role="alert" className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">
          {drop.error}
        </p>
      )}
    </div>
  );
}

/** Toast helper for the workspaces: report what was parsed. */
export function reportParsedFiles(files: ParsedDropFile[]): void {
  if (files.length === 1) {
    showAppToast(`Parsed ${files[0].filename}.`, "success", 2000);
  } else if (files.length > 1) {
    showAppToast(`Parsed ${files.length} files.`, "success", 2000);
  }
}
