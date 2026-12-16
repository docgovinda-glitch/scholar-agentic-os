/**
 * useFileDrop — the one drag-and-drop file intake hook shared by every
 * workspace (new and retrofitted). Native HTML5 drag events with keyboard
 * fallback handled by the paired `SharedFileDropzone`; validation and parsing
 * progress are built in. Files are parsed by the server's `/api/parse-file`
 * pipeline; `.bib` / `.ris` reference files are parsed in the browser by the
 * shared citation_compliance importers, so no format has a second path.
 */
import { useCallback, useRef, useState } from "react";
import { authedFetch } from "../desk/api/client.ts";
import type { CanonicalReference } from "../citation_compliance/model/reference.ts";

export type DropzoneFormat = "pdf" | "docx" | "txt" | "md" | "bib" | "ris";

export interface ParsedDropFile {
  id: string;
  file: File;
  text: string;
  title: string;
  filename: string;
  isReferenceFile: boolean;
  /** For .bib/.ris: the parsed reference entries. */
  referenceEntries?: CanonicalReference[];
}

export interface UseFileDropOptions {
  accept: DropzoneFormat[];
  multiple?: boolean;
  /** Server upload ceiling (MAX_UPLOAD_MB, at most 10). */
  maxUploadMb?: number;
  onFiles: (files: ParsedDropFile[]) => void | Promise<void>;
}

const MIME_BY_FORMAT: Record<DropzoneFormat, string[]> = {
  pdf: ["application/pdf"],
  docx: [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
  ],
  txt: ["text/plain", "text/markdown"],
  md: ["text/markdown", "text/plain"],
  bib: ["application/x-bibtex", "text/plain"],
  ris: ["application/x-research-info-systems", "text/plain"],
};

const EXT_BY_FORMAT: Record<DropzoneFormat, string[]> = {
  pdf: ["pdf"],
  docx: ["docx", "doc"],
  txt: ["txt"],
  md: ["md", "markdown"],
  bib: ["bib"],
  ris: ["ris"],
};

function extensionOf(name: string): string {
  return (name.split(".").pop() ?? "").toLowerCase();
}

function matchesFormat(file: File, accept: DropzoneFormat[]): boolean {
  const ext = extensionOf(file.name);
  return accept.some((format) => EXT_BY_FORMAT[format].includes(ext) || MIME_BY_FORMAT[format].includes(file.type));
}

/** Parses a .bib or .ris reference file in the browser through the shared importers. */
async function parseReferenceFile(file: File): Promise<CanonicalReference[]> {
  const text = await file.text();
  if (extensionOf(file.name) === "bib") {
    const { importBibTex } = await import("../citation_compliance/importers/bibtexImporter.ts");
    return importBibTex(text).references;
  }
  const { importRis } = await import("../citation_compliance/importers/risImporter.ts");
  return importRis(text).references;
}

export function useFileDrop(options: UseFileDropOptions) {
  const { accept, multiple = false, maxUploadMb = 10, onFiles } = options;
  const [isDragOver, setIsDragOver] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [parseStatus, setParseStatus] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dragDepth = useRef(0);

  const processFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      const allowed = multiple ? files : files.slice(0, 1);
      const rejected: string[] = [];
      const accepted: File[] = [];
      for (const file of allowed) {
        if (!matchesFormat(file, accept)) {
          rejected.push(`${file.name}: unsupported file type`);
        } else if (file.size > maxUploadMb * 1024 * 1024) {
          rejected.push(`${file.name}: larger than ${maxUploadMb} MB`);
        } else {
          accepted.push(file);
        }
      }
      if (rejected.length > 0) setError(rejected.join(". ") + ".");
      if (accepted.length === 0) return;

      setError(null);
      setIsParsing(true);
      try {
        const parsed: ParsedDropFile[] = [];
        for (const [i, file] of accepted.entries()) {
          setParseStatus(accepted.length > 1 ? `Parsing ${file.name} (${i + 1}/${accepted.length})…` : `Parsing ${file.name}…`);
          const ext = extensionOf(file.name);
          if (ext === "bib" || ext === "ris") {
            const entries = await parseReferenceFile(file);
            parsed.push({
              id: `${file.name}-${Date.now()}-${i}`,
              file,
              text: await file.text(),
              title: file.name.replace(/\.[^/.]+$/, ""),
              filename: file.name,
              isReferenceFile: true,
              referenceEntries: entries,
            });
          } else {
            const formData = new FormData();
            formData.append("file", file);
            const res = await authedFetch("/api/parse-file", { method: "POST", body: formData });
            if (!res.ok) {
              const errBody = (await res.json().catch(() => ({}))) as { error?: string };
              throw new Error(errBody.error || `Could not parse ${file.name}`);
            }
            const body = (await res.json()) as { text?: string; title?: string };
            parsed.push({
              id: `${file.name}-${Date.now()}-${i}`,
              file,
              text: body.text ?? "",
              title: body.title ?? file.name.replace(/\.[^/.]+$/, ""),
              filename: file.name,
              isReferenceFile: false,
            });
          }
        }
        await onFiles(parsed);
      } catch (err) {
        setError(err instanceof Error ? err.message : "The file could not be parsed.");
      } finally {
        setIsParsing(false);
        setParseStatus("");
      }
    },
    [accept, multiple, maxUploadMb, onFiles],
  );

  const openBrowse = useCallback(() => inputRef.current?.click(), []);

  const dragHandlers = {
    onDragEnter: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current += 1;
      setIsDragOver(true);
    },
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDragLeave: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setIsDragOver(false);
    },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setIsDragOver(false);
      if (e.dataTransfer?.files?.length) void processFiles(e.dataTransfer.files);
    },
  };

  return {
    isDragOver,
    isParsing,
    parseStatus,
    error,
    setError,
    inputRef,
    dragHandlers,
    processFiles,
    openBrowse,
    acceptAttribute: accept.flatMap((f) => EXT_BY_FORMAT[f]).map((ext) => `.${ext}`).join(","),
  };
}
