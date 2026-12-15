/**
 * Notebook Chat Panel — NotebookLM-style grounded chat over Vault sources
 *
 * Mirrors Google NotebookLM's core loop inside the existing Vault:
 * 1. A Sources panel where the user picks which sources the AI may read.
 * 2. A persistent chat thread that answers only from those sources,
 *    with inline citations, consensus degree and matched quotes.
 * 3. Suggested questions to start from, and answers savable as Vault notes.
 *
 * Reuses the Vault AI isolation boundary (prepareVaultContextForAI via
 * askSelectedSources) — the AI never sees unselected sources.
 */

import { useState, useEffect, useMemo, useRef } from "react";
import {
  BookOpen,
  Check,
  Copy,
  Database,
  MessageSquare,
  NotebookPen,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import type { VaultItem } from "../../services/vaultContents";
import {
  listVaultItems,
  getVaultItemContents,
  addVaultItem,
  isVaultUnlocked,
} from "../../services/vaultContents";
import {
  askSelectedSources,
  SYNTHESIS_PRESETS,
  type GroundedSynthesisResult,
} from "../../services/vault/groundedSynthesisService";
import { vaultItemToSource, type Source } from "../../services/vault/sourceTypes";
import SourceDetailModal from "./SourceDetailModal";
import { showAppToast } from "../../components/ui/FeedbackSystem";

const MAX_SELECTED = 5;

interface ChatExchange {
  id: string;
  question: string;
  result: GroundedSynthesisResult;
  savedAsNote?: boolean;
}

export interface NotebookChatPanelProps {
  userId: string;
}

export default function NotebookChatPanel({ userId }: NotebookChatPanelProps) {
  const [items, setItems] = useState<VaultItem[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sourceFilter, setSourceFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exchanges, setExchanges] = useState<ChatExchange[]>([]);
  const [question, setQuestion] = useState("");
  const [isAsking, setIsAsking] = useState(false);
  const [askError, setAskError] = useState<string | null>(null);
  const [copiedExchangeId, setCopiedExchangeId] = useState<string | null>(null);
  const [detailSource, setDetailSource] = useState<Source | null>(null);
  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const loadItems = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = await listVaultItems(userId);
      setItems(loaded);
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : "Failed to load your sources.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadItems();
  }, [userId]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [exchanges, isAsking]);

  const filteredItems = useMemo(() => {
    if (!items) return [];
    const q = sourceFilter.trim().toLowerCase();
    if (!q) return items;
    return items.filter((i) => (i.title || "").toLowerCase().includes(q));
  }, [items, sourceFilter]);

  const selectedItemMap = useMemo(() => {
    const map = new Map<string, VaultItem>();
    if (items) for (const id of selectedIds) {
      const found = items.find((i) => i.id === id);
      if (found) map.set(id, found);
    }
    return map;
  }, [items, selectedIds]);

  function toggleSource(id: string) {
    setSelectedIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_SELECTED) return prev;
      return [...prev, id];
    });
  }

  // NotebookLM-style starter questions: the shared synthesis presets plus
  // per-source questions derived from the sources actually selected.
  const suggestedQuestions = useMemo(() => {
    const starters: Array<{ label: string; prompt: string }> = SYNTHESIS_PRESETS.map((p) => ({
      label: p.label,
      prompt: p.prompt,
    }));
    for (const id of selectedIds.slice(0, 2)) {
      const item = selectedItemMap.get(id);
      if (!item) continue;
      const shortTitle = item.title.length > 60 ? `${item.title.slice(0, 57)}…` : item.title;
      starters.push({
        label: `📄 Key takeaways: ${shortTitle}`,
        prompt: `What are the key findings and takeaways of "${item.title}"?`,
      });
    }
    return starters.slice(0, 6);
  }, [selectedIds, selectedItemMap]);

  async function ask(qtext: string) {
    const queryText = qtext.trim();
    if (!queryText || isAsking) return;
    if (selectedIds.length === 0) {
      setAskError("Select at least one source on the left — answers come only from your selected sources.");
      return;
    }
    if (!items) return;
    setIsAsking(true);
    setAskError(null);
    try {
      const pool =
        items.length === selectedIds.length
          ? [...items, { id: "__unselected_library_item__", title: "", content: "", createdAt: "" } as VaultItem]
          : items;
      let hydratedPool = pool;
      try {
        const bodies = await getVaultItemContents(userId, selectedIds);
        if (Object.keys(bodies).length > 0) {
          hydratedPool = pool.map((i) => (bodies[i.id] !== undefined ? { ...i, content: bodies[i.id] } : i));
        }
      } catch {
        /* the pool keeps whatever bodies it already has */
      }
      const result = await askSelectedSources(hydratedPool, selectedIds, queryText);
      setExchanges((prev) => [...prev, { id: `ex-${Date.now()}-${prev.length}`, question: queryText, result }]);
      setQuestion("");
    } catch (err: unknown) {
      setAskError(err instanceof Error ? err.message : "Failed to synthesize an answer from your sources.");
    } finally {
      setIsAsking(false);
    }
  }

  async function saveAsNote(exchange: ChatExchange) {
    if (exchange.savedAsNote || !isVaultUnlocked()) {
      if (!isVaultUnlocked()) showAppToast("Unlock your Vault first to save notes.", "error");
      return;
    }
    const noteTitle = `Chat note: ${exchange.question.slice(0, 80)}`;
    const citedLines = exchange.result.referencedSources
      .map((s) => `- ${s.inTextCitation}: ${s.citation}`)
      .join("\n");
    const content = `${exchange.result.answer}\n\nSources:\n${citedLines}`;
    try {
      await addVaultItem(userId, {
        title: noteTitle,
        content,
        sourceType: "text",
        tags: ["chat-note"],
        metadata: {
          noteOf: exchange.question,
          consensusDegree: exchange.result.consensusDegree,
        },
      });
      setExchanges((prev) => prev.map((e) => (e.id === exchange.id ? { ...e, savedAsNote: true } : e)));
      showAppToast("Saved to your Vault as a note.", "success");
    } catch (err: unknown) {
      showAppToast(err instanceof Error ? err.message : "Could not save the note.", "error");
    }
  }

  function copyAnswer(exchange: ChatExchange) {
    const citedLines = exchange.result.referencedSources
      .map((s) => `- ${s.inTextCitation}: ${s.citation}`)
      .join("\n");
    navigator.clipboard.writeText(`${exchange.result.answer}\n\nSources:\n${citedLines}`);
    setCopiedExchangeId(exchange.id);
    setTimeout(() => setCopiedExchangeId(null), 2500);
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
      <div className="flex flex-col lg:flex-row gap-5">
        {/* Sources panel */}
        <aside className="w-full lg:w-80 shrink-0 flex flex-col gap-3">
          <div className="rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-ink-750 p-4 shadow-sm">
            <div className="flex items-center gap-2 mb-3">
              <Database className="w-4 h-4 text-gray-500 dark:text-gray-400" />
              <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                Sources
              </h2>
              <span className="ml-auto text-xs font-semibold text-gray-500 dark:text-gray-400 font-mono">
                {selectedIds.length}/{MAX_SELECTED}
              </span>
            </div>
            <div className="relative mb-3">
              <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                aria-label="Filter sources for chat"
                placeholder="Filter sources..."
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="w-full h-8 rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-ink-950 pl-8 pr-3 text-xs text-[var(--text-primary)] placeholder:text-gray-400 outline-none focus:ring-2 focus:ring-gray-300 dark:focus:ring-neutral-700"
              />
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 leading-relaxed mb-3">
              The chat answers <strong className="text-gray-700 dark:text-gray-300">only</strong> from the sources you
              check here — nothing else in your Vault is read.
            </p>
            <div className="max-h-[22rem] overflow-y-auto scholar-scrollbar flex flex-col gap-1.5" data-testid="notebook-chat-source-list">
              {loading ? (
                <div className="py-6 flex justify-center">
                  <div className="w-6 h-6 border-2 border-gray-900 dark:border-gray-100 border-t-transparent rounded-full animate-spin" />
                </div>
              ) : loadError ? (
                <div className="text-xs text-danger py-4 text-center">
                  {loadError}
                  <button onClick={loadItems} className="mt-2 underline cursor-pointer">
                    Retry
                  </button>
                </div>
              ) : !items || items.length === 0 ? (
                <p className="text-xs text-gray-500 dark:text-gray-400 py-4 text-center leading-relaxed">
                  No sources yet. Add papers, links or notes from the Sources tab first.
                </p>
              ) : (
                filteredItems.map((item) => {
                  const checked = selectedIds.includes(item.id);
                  const disabled = !checked && selectedIds.length >= MAX_SELECTED;
                  return (
                    <label
                      key={item.id}
                      className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                        checked
                          ? "border-teal-300 dark:border-teal-500/40 bg-teal-50/60 dark:bg-teal-500/10"
                          : "border-gray-200 dark:border-neutral-800 hover:bg-gray-50 dark:hover:bg-neutral-800"
                      } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={() => toggleSource(item.id)}
                        className="mt-0.5 accent-teal-600 cursor-pointer"
                        aria-label={`Include ${item.title} in chat`}
                      />
                      <span className="text-xs text-gray-700 dark:text-gray-300 leading-snug line-clamp-2">
                        {item.title}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Chat thread */}
        <section className="flex-1 min-w-0 flex flex-col rounded-2xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-ink-750 shadow-sm">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-gray-200 dark:border-neutral-800">
            <MessageSquare className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              Chat with your sources
            </h2>
            {exchanges.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setExchanges([]);
                  setAskError(null);
                }}
                className="ml-auto flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                title="Clear this conversation (your sources are untouched)"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear chat</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto scholar-scrollbar px-4 py-4 flex flex-col gap-4 min-h-[20rem] max-h-[32rem]" data-testid="notebook-chat-thread">
            {exchanges.length === 0 && !isAsking ? (
              <div className="flex flex-col items-center justify-center text-center py-10 px-4 gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gray-100 dark:bg-neutral-800 flex items-center justify-center text-gray-400">
                  <Sparkles className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold text-gray-900 dark:text-gray-100">
                  Ask anything about your sources
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 max-w-sm leading-relaxed">
                  {selectedIds.length > 0
                    ? "Answers are grounded in your checked sources with inline citations. Start with a suggested question or type your own."
                    : "Check one or more sources on the left, then ask. Answers come only from what you selected."}
                </p>
                <div className="flex flex-wrap justify-center gap-2 mt-1">
                  {suggestedQuestions.map((s) => (
                    <button
                      key={s.label}
                      type="button"
                      disabled={selectedIds.length === 0}
                      onClick={() => void ask(s.prompt)}
                      className="px-3 py-1.5 rounded-full text-xs font-medium bg-gray-50 dark:bg-neutral-800 border border-gray-200 dark:border-neutral-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed text-left"
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              exchanges.map((exchange) => (
                <div key={exchange.id} className="flex flex-col gap-3">
                  {/* User question */}
                  <div className="self-end max-w-[85%] px-4 py-2.5 rounded-2xl rounded-br-md bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 text-xs font-medium leading-relaxed">
                    {exchange.question}
                  </div>
                  {/* Grounded answer */}
                  <div className="self-start w-full max-w-[95%] rounded-2xl rounded-bl-md border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-800/60 px-4 py-3.5">
                    <div className="flex items-center gap-2 mb-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${
                          exchange.result.consensusDegree === "high"
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-400 dark:border-emerald-500/30"
                            : exchange.result.consensusDegree === "moderate"
                              ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-500/10 dark:text-amber-400 dark:border-amber-500/30"
                              : "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-400 dark:border-rose-500/30"
                        }`}
                        title="How strongly the selected sources agree on this answer"
                      >
                        {exchange.result.consensusDegree} source agreement
                      </span>
                    </div>
                    <p className="text-xs text-gray-700 dark:text-gray-300 leading-relaxed whitespace-pre-wrap">
                      {exchange.result.answer}
                    </p>
                    {exchange.result.referencedSources.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {exchange.result.referencedSources.map((s) => {
                          const item = items?.find((i) => i.id === s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => item && setDetailSource(vaultItemToSource(item))}
                              className="flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-teal-50 dark:bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-200 dark:border-teal-500/30 hover:bg-teal-100 dark:hover:bg-teal-500/20 transition-colors cursor-pointer"
                              title={s.citation}
                            >
                              <BookOpen className="w-3 h-3" />
                              {s.inTextCitation}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="mt-3 pt-2.5 border-t border-gray-200 dark:border-neutral-700/60 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => copyAnswer(exchange)}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-neutral-700 hover:text-gray-700 dark:hover:text-gray-200 transition-colors cursor-pointer"
                      >
                        {copiedExchangeId === exchange.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        {copiedExchangeId === exchange.id ? "Copied" : "Copy"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveAsNote(exchange)}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-neutral-700 hover:text-gray-700 dark:hover:text-gray-200 transition-colors cursor-pointer"
                        title="Save this answer as a note in your Vault"
                      >
                        {exchange.savedAsNote ? <Check className="w-3 h-3" /> : <NotebookPen className="w-3 h-3" />}
                        {exchange.savedAsNote ? "Saved" : "Save as note"}
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
            {isAsking && (
              <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                <div className="w-3.5 h-3.5 border-2 border-gray-400 border-t-transparent rounded-full animate-spin" />
                Reading your selected sources…
              </div>
            )}
            <div ref={threadEndRef} />
          </div>

          {/* Composer */}
          <div className="px-4 py-3 border-t border-gray-200 dark:border-neutral-800">
            {askError && (
              <div className="mb-2 flex items-start justify-between gap-2 px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-xs text-rose-600 dark:text-rose-400">
                <span className="leading-relaxed">{askError}</span>
                <button type="button" onClick={() => setAskError(null)} aria-label="Dismiss error" className="p-0.5 cursor-pointer hover:text-rose-800 dark:hover:text-rose-200">
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void ask(question);
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  selectedIds.length > 0
                    ? "Ask a question about your selected sources..."
                    : "Select sources on the left to start asking..."
                }
                aria-label="Ask your sources"
                className="flex-1 h-10 rounded-xl border border-gray-200 dark:border-neutral-800 bg-white dark:bg-ink-950 px-3.5 text-xs text-[var(--text-primary)] placeholder:text-gray-400 outline-none focus:ring-2 focus:ring-gray-300 dark:focus:ring-neutral-700"
              />
              <button
                type="submit"
                disabled={isAsking || !question.trim() || selectedIds.length === 0}
                className="h-10 px-4 rounded-xl bg-gray-900 dark:bg-gray-100 text-white dark:text-gray-900 text-xs font-semibold flex items-center gap-1.5 hover:opacity-90 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Ask</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      {/* Source detail opened from a citation chip */}
      {detailSource && <SourceDetailModal source={detailSource} onClose={() => setDetailSource(null)} />}
    </div>
  );
}
