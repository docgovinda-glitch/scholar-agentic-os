import { createContext, useContext, type ReactNode } from "react";
import type { WorkspaceId } from "../ai/modelChoices";

/**
 * The workspace that opened AI Access, when a workspace header did.
 *
 * The model dropdown sits several levels below the page, and this is ambient page
 * context rather than data a component passes on: it decides which model the list
 * marks as this workspace's own pick. Undefined when AI Access was opened from
 * the sidebar, a URL or onboarding, where there is no workspace to advise.
 */
const OpenedWorkspace = createContext<WorkspaceId | undefined>(undefined);

export function OpenedWorkspaceProvider({ workspace, children }: { workspace?: WorkspaceId; children: ReactNode }) {
  return <OpenedWorkspace.Provider value={workspace}>{children}</OpenedWorkspace.Provider>;
}

export const useOpenedWorkspace = (): WorkspaceId | undefined => useContext(OpenedWorkspace);
