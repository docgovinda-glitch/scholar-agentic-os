import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { authedJsonFetch } from "../api";
import { currentUserId } from "../../services/userVault";
import { searchVaultItemsSmart, isVaultUnlocked } from "../../services/vaultContents";

interface SearchResult {
  id: string;
  title: string;
  type: "project" | "vault" | "claim";
  projectId?: string;
}

export default function GlobalSearchModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ projects: SearchResult[], vaultSources: SearchResult[], claims: SearchResult[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const openResult = (path: string) => {
    onClose();
    navigate(path);
  };

  useEffect(() => {
    inputRef.current?.focus();
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults(null);
      return;
    }

    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const response = await authedJsonFetch(`/api/search?q=${encodeURIComponent(query)}`, "GET", null);
        let data: { projects: SearchResult[], vaultSources: SearchResult[], claims: SearchResult[] } = { projects: [], vaultSources: [], claims: [] };
        if (response.ok) {
          data = await response.json();
        }
        
        // Search Vault if unlocked. The smart search runs inside Postgres (full-text
        // over every item's content) and never needs the corpus downloaded here.
        if (isVaultUnlocked()) {
          const userId = await currentUserId();
          if (userId) {
            const matches = await searchVaultItemsSmart(userId, [], query);
            data.vaultSources = matches.map(m => ({
              id: m.id,
              title: m.title.length > 50 ? m.title.substring(0, 50) + "..." : m.title,
              type: "vault"
            }));
          }
        }
        
        setResults(data);
      } catch (err) {
        console.error("Search failed:", err);
      } finally {
        setLoading(false);
      }
    }, 300);

    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center pt-[10vh] bg-black/50 backdrop-blur-sm" onClick={onClose}>
      <div 
        className="w-full max-w-2xl bg-[color:var(--surface-raised)] border border-[color:var(--border-subtle)] rounded-lg shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-[color:var(--border-subtle)] px-4 py-3">
          <svg className="w-5 h-5 text-[color:var(--text-muted)] mr-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent text-[color:var(--text-primary)] focus:outline-none text-lg"
            placeholder="Search projects, vault, or claims..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
          >
            <kbd className="px-2 py-1 bg-[color:var(--surface-sunken)] rounded text-xs">ESC</kbd>
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto p-2">
          {loading && <div className="p-4 text-center text-[color:var(--text-muted)]">Searching...</div>}
          
          {!loading && results && (
            <>
              {results.projects.length === 0 && results.vaultSources.length === 0 && results.claims.length === 0 && (
                <div className="p-4 text-center text-[color:var(--text-muted)]">No results found for "{query}"</div>
              )}
              
              {results.projects.length > 0 && (
                <div className="mb-4">
                  <h3 className="px-3 py-1 text-xs font-semibold text-[color:var(--text-muted)] uppercase tracking-wider">Projects</h3>
                  <div className="mt-1">
                    {results.projects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => openResult(`/projects/${encodeURIComponent(p.id)}`)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded hover:bg-[color:var(--surface-hover)] focus:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] cursor-pointer"
                      >
                        <span>{p.title}</span>
                        <span aria-hidden="true" className="text-[color:var(--text-muted)]">→</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.vaultSources.length > 0 && (
                <div className="mb-4">
                  <h3 className="px-3 py-1 text-xs font-semibold text-[color:var(--text-muted)] uppercase tracking-wider">Vault Sources</h3>
                  <div className="mt-1">
                    {results.vaultSources.map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => openResult(`/vault?source=${encodeURIComponent(v.id)}`)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded hover:bg-[color:var(--surface-hover)] focus:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] cursor-pointer"
                      >
                        <span>{v.title}</span>
                        <span aria-hidden="true" className="text-[color:var(--text-muted)]">→</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {results.claims.length > 0 && (
                <div className="mb-4">
                  <h3 className="px-3 py-1 text-xs font-semibold text-[color:var(--text-muted)] uppercase tracking-wider">Claims</h3>
                  <div className="mt-1">
                    {results.claims.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => c.projectId && openResult(`/projects/${encodeURIComponent(c.projectId)}`)}
                        disabled={!c.projectId}
                        className="w-full flex items-center justify-between px-3 py-2 rounded hover:bg-[color:var(--surface-hover)] focus:bg-[color:var(--surface-hover)] text-[color:var(--text-primary)] cursor-pointer disabled:cursor-default"
                      >
                        <span>{c.title}</span>
                        {c.projectId && <span aria-hidden="true" className="text-[color:var(--text-muted)]">→</span>}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {!query && (
            <div className="p-8 text-center text-[color:var(--text-muted)] text-sm">
              Type to start searching your Ask Scholar corpus.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
