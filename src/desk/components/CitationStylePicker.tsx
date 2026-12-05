import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BookOpen, Check, ChevronDown } from "lucide-react";
import { ASK_SCHOLAR_CITATION_STYLES, getCitationStyleInfo, type AskCitationStyleId } from "../scholarCitationEngine";
import { PHONE_SHEET_CLASSES, useIsPhoneSheet } from "./usePhoneSheet";

/**
 * Referencing style for Ask Scholar's answers. Each option shows how an
 * in-text citation looks, so the choice is clear without knowing the names.
 * Author–date styles and numbered styles are grouped. On phones the list
 * opens as a bottom sheet so it is never cut off by the header or the edge.
 */
export default function CitationStylePicker({
  value,
  onChange,
  direction = "up",
}: {
  value: AskCitationStyleId;
  onChange: (id: AskCitationStyleId) => void;
  direction?: "up" | "down";
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const phone = useIsPhoneSheet();
  const current = getCitationStyleInfo(value);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (rootRef.current?.contains(t) || panelRef.current?.contains(t)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const groups: Array<[string, typeof ASK_SCHOLAR_CITATION_STYLES]> = [
    ["Author–date", ASK_SCHOLAR_CITATION_STYLES.filter((s) => !s.isNumbered)],
    ["Numbered", ASK_SCHOLAR_CITATION_STYLES.filter((s) => s.isNumbered)],
  ];

  const panel = (
    <div
      ref={panelRef}
      role="listbox"
      aria-label="Referencing style"
      className={
        phone
          ? `${PHONE_SHEET_CLASSES} rounded-2xl bg-white dark:bg-ink-700 border border-neutral-200 dark:border-white/15 p-2 animate-in fade-in duration-150`
          : `absolute ${
              direction === "up" ? "right-0 bottom-full mb-2" : "right-0 top-full mt-1.5"
            } w-72 max-w-[calc(100vw-2rem)] rounded-xl bg-white dark:bg-ink-700 border border-neutral-200 dark:border-white/15 shadow-2xl z-50 p-1.5 animate-in fade-in ${
              direction === "up" ? "slide-in-from-bottom-2" : "slide-in-from-top-2"
            } duration-150`
      }
    >
      {groups.map(([label, styles]) => (
        <div key={label} role="group" aria-label={label}>
          <div className="px-2 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-wider text-neutral-400">{label}</div>
          {styles.map((s) => {
            const selected = s.id === value;
            return (
              <button
                key={s.id}
                type="button"
                data-testid={`citation-style-option-${s.id}`}
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(s.id as AskCitationStyleId);
                  setOpen(false);
                }}
                className={`flex-1 flex items-start gap-2 text-left px-2 py-1.5 rounded-lg cursor-pointer ${
                  selected ? "bg-neutral-100 dark:bg-white/10" : "hover:bg-neutral-100 dark:hover:bg-white/5"
                }`}
              >
                <Check className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${selected ? "text-[color:var(--research)]" : "opacity-0"}`} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-neutral-900 dark:text-neutral-100">{s.name}</span>
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                    In text: <span className="font-mono">{s.exampleInText}</span>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="citation-style-trigger"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Referencing style: ${current.name}`}
        title="Referencing style for answers and source lists"
        className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-full font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[color:var(--research)] dark:text-neutral-300 dark:hover:bg-white/10 dark:hover:text-white ${
          phone ? "h-9 px-2 text-[11px]" : "min-h-[44px] gap-1.5 px-2.5 text-xs"
        }`}
      >
        {/* On a phone the short label IS the icon: "APA" fits a toolbar row and says more than a
            book glyph would, since the glyph cannot tell you which style is in use. */}
        {!phone && <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
        <span>{current.shortLabel}</span>
        <ChevronDown className="w-3 h-3 opacity-70" aria-hidden="true" />
      </button>
      {open && (phone ? createPortal(panel, document.body) : panel)}
    </div>
  );
}
