/**
 * The journal workspace's own controls, shown in the shared studio header:
 * words against the target and verified sources. (The activity-log and
 * Knowledge Vault header icons were removed — both live elsewhere.)
 */
export default function JournalHeaderActions({
  actualWords,
  targetWords,
  sourcesCount,
}: {
  actualWords: number;
  targetWords: number;
  sourcesCount: number;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span
        className="hidden 2xl:inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg text-xs font-mono tabular-nums text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)]"
        title="Actual Words / Target Words"
      >
        {actualWords.toLocaleString()} / {targetWords.toLocaleString()} words
      </span>
      <span
        className="hidden 2xl:inline-flex items-center whitespace-nowrap px-2 py-1 rounded-lg text-xs font-mono tabular-nums text-[color:var(--text-secondary)] bg-[color:var(--surface-sunken)] border border-[color:var(--border-subtle)]"
        title="Verified Sources & User Datasets"
      >
        {sourcesCount} sources
      </span>
    </div>
  );
}
