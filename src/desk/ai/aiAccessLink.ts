/**
 * The address of AI Access, and the reason it was opened.
 *
 * Changing the answering model is one account-wide setting, so the picker lives in
 * AI Access only. A workspace header shows the model that is answering and links
 * here, carrying the connection to open, the workspace whose recommendation to
 * mark, and the exact page to come back to.
 *
 * Pure: the caller navigates, so the same link can be built in a header, a test, or
 * a route without a router in scope.
 */
import type { WorkspaceId } from "./modelChoices";

export const AI_ACCESS_PATH = "/ai-access";

const WORKSPACES: readonly WorkspaceId[] = ["ask-scholar", "coursework", "journal", "presentation"];

export interface AiAccessLinkOptions {
  /** Catalog connection to expand, so the model dropdown is one click away (`groq`, `openrouter#2`). */
  provider?: string;
  /** The workspace that opened the page: its recommendation is marked in the model list. */
  workspace?: WorkspaceId;
  /** Where "back" goes: the page the person left, with its stage. */
  from?: string;
}

export function aiAccessLink({ provider, workspace, from }: AiAccessLinkOptions = {}): string {
  const query = new URLSearchParams();
  if (provider) query.set("provider", provider);
  if (workspace) query.set("workspace", workspace);
  const back = parseReturnPath(from);
  if (back) query.set("from", back);
  const search = query.toString();
  return search ? `${AI_ACCESS_PATH}?${search}` : AI_ACCESS_PATH;
}

/**
 * A page this app may return to: one of its own paths, never another site, never AI
 * Access itself (that would loop), and nothing carrying control characters.
 */
export function parseReturnPath(raw: string | null | undefined): string | undefined {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return undefined;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return undefined;
  if (raw === AI_ACCESS_PATH || raw.startsWith(`${AI_ACCESS_PATH}/`) || raw.startsWith(`${AI_ACCESS_PATH}?`)) return undefined;
  return raw;
}

export function parseWorkspaceId(raw: string | null | undefined): WorkspaceId | undefined {
  return WORKSPACES.find((w) => w === raw);
}

/** Catalog connection ids: letters, digits, dot, dash, underscore, and a `#slot` suffix for backup keys. */
export function parseProviderId(raw: string | null | undefined): string | undefined {
  return raw && /^[A-Za-z0-9][A-Za-z0-9._#-]{0,63}$/.test(raw) ? raw : undefined;
}
