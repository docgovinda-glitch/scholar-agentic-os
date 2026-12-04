/**
 * The one resume handler for the hard-stop recovery panel: re-dispatching the
 * exact failed step with the same parameters. The API client registers a
 * re-send of the failed request when it announces a no-AI hard stop; a workspace
 * with its own retry UI (streaming drafts, Ask Scholar's Try again) registers its
 * own, and the latest registration wins — the panel resumes the most recent
 * failure. Checkpointing itself lives in the workspaces (stage state, section
 * partials); this is only the trigger.
 */
export interface RecoveryResume {
  /** What is being resumed, for the panel's button label, e.g. the request path. */
  label: string;
  run: () => void | Promise<void>;
}

let current: RecoveryResume | null = null;

export function registerRecoveryResume(next: RecoveryResume): void {
  current = next;
}

export function getRecoveryResume(): RecoveryResume | null {
  return current;
}

/** Runs the registered resume; false when no failed step is registered. */
export async function runRecoveryResume(): Promise<boolean> {
  const r = current;
  if (!r) return false;
  await r.run();
  return true;
}

/** Test hook. */
export function resetRecoveryResume(): void {
  current = null;
}
