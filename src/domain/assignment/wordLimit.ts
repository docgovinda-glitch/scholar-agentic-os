/**
 * The one definition of a Coursework word target: its range, its default and
 * how a typed or stored value is brought into range. Pure; no I/O.
 */
 export const WORD_LIMIT_MIN = 100;
export const WORD_LIMIT_MAX = 50_000;
export const WORD_LIMIT_DEFAULT = 2_000;
export const WORD_LIMIT_STEP = 250;

/** Above this a stored value is a corrupt or concatenated number (2000 + 150 -> 2000150), not a real target. */
const WORD_LIMIT_CORRUPT = WORD_LIMIT_MAX * 10;

/** A value in range: a missing, invalid or corrupt value becomes the default, others are clamped (never reset). */
export function clampWordLimit(value: unknown): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n <= 0 || n > WORD_LIMIT_CORRUPT) return WORD_LIMIT_DEFAULT;
  return Math.min(WORD_LIMIT_MAX, Math.max(WORD_LIMIT_MIN, n));
}

/**
 * A starting word target for a brief that states none, sized to what it asks (about 200 words per
 * question, in steps of 250). Fewer than 2 questions gives no suggestion: the default applies and is
 * shown as an assumption, not a finding.
 */
export function suggestWordCount(questionCount: number): number | undefined {
  if (!Number.isFinite(questionCount) || questionCount < 2) return undefined;
  const raw = Math.round((questionCount * 200) / WORD_LIMIT_STEP) * WORD_LIMIT_STEP;
  return Math.min(10_000, Math.max(1_000, raw));
}
