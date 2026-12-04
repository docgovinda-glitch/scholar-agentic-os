import { useState, useEffect } from "react";
import { authedJsonFetch } from "../api";

interface ActivityEvent {
  id: string;
  event_type: string;
  description: string;
  created_at: string;
}

export default function Tray({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    authedJsonFetch(`/api/projects/${projectId}/activity`, "GET", null)
      .then((res) => res.json())
      .then((json) => {
        setEvents(json.data || []);
      })
      .catch((err) => console.error("Failed to load activity", err))
      .finally(() => setLoading(false));
  }, [projectId]);

  return (
    <div className="h-64 bg-[color:var(--surface-raised)] border-t border-[color:var(--border-subtle)] flex flex-col shrink-0">
      <div className="flex items-center justify-between px-4 py-2 border-b border-[color:var(--border-subtle)] bg-[color:var(--surface-base)]">
        <span className="text-sm font-semibold text-[color:var(--text-primary)]">Activity Log</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close activity tray"
          className="text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] cursor-pointer"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4">
          {loading ? (
            <p className="text-sm text-[color:var(--text-muted)]">Loading activity...</p>
          ) : events.length === 0 ? (
            <p className="text-sm text-[color:var(--text-muted)]">No recent activity.</p>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="flex gap-3 text-sm">
                <span className="text-[color:var(--text-muted)] shrink-0 w-20">
                  {new Date(ev.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
                <div className="flex flex-col">
                  <span className="font-semibold text-[color:var(--text-primary)]">{ev.event_type}</span>
                  <span className="text-[color:var(--text-secondary)]">{ev.description}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
