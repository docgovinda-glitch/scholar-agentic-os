/**
 * @vitest-environment jsdom
 *
 * Tests for the research-tools project store: a Sources Finder or Literature &
 * Gap Mapper session becomes a draft project listed beside the other projects,
 * carries its whole workspace state in `answers`, and reopens its own
 * workspace route from the sidebar.
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  LITERATURE_GAP_MAPPER_OUTPUT_TYPE,
  SOURCES_FINDER_OUTPUT_TYPE,
  createResearchProject,
  loadResearchProjectState,
  researchProjectUrl,
  researchWorkspaceRoute,
  saveResearchProjectState,
} from "../researchProjectStore.ts";
import { listEphemeralProjects } from "../../ephemeralProjectStore.ts";

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("researchWorkspaceRoute", () => {
  it("maps each research-tools project to its own workspace, and nothing else", () => {
    expect(researchWorkspaceRoute("SOURCES-FINDER")).toBe("/sources-finder");
    expect(researchWorkspaceRoute("LITERATURE-GAP-MAPPER")).toBe("/literature-gap-mapper");
    expect(researchWorkspaceRoute("OT-10")).toBeNull();
    expect(researchWorkspaceRoute(undefined)).toBeNull();
  });

  it("builds the reopen URL with the project id", () => {
    expect(researchProjectUrl(SOURCES_FINDER_OUTPUT_TYPE, "draft-sources-finder-1")).toBe(
      "/sources-finder?project=draft-sources-finder-1",
    );
  });
});

describe("createResearchProject / save / load", () => {
  it("creates a draft project that the project list shows, and round-trips its state", () => {
    const projectId = createResearchProject("sources-finder", "Spaced repetition");
    const listed = listEphemeralProjects();
    expect(listed.some((p) => p.projectId === projectId)).toBe(true);

    saveResearchProjectState(projectId, "Spaced repetition", {
      title: "Spaced repetition",
      sources: [
        {
          id: "src-1",
          title: "Paper",
          authors: ["Author One"],
          year: "2021",
          venue: "Journal",
          doi: "10.1/x",
          abstract: "",
          isPeerReviewed: true,
          isOpenAccess: false,
          isRetracted: false,
          isPreprint: false,
          citationCount: 3,
          providerSource: "openalex",
          relevance: 80,
          authorityScore: 70,
        },
      ],
      selectedIds: ["src-1"],
    });

    const saved = loadResearchProjectState(projectId);
    expect(saved?.title).toBe("Spaced repetition");
    const state = (saved?.state ?? {}) as Record<string, unknown>;
    expect(state.title).toBe("Spaced repetition");
    expect(Array.isArray(state.sources)).toBe(true);
    expect(state.selectedIds).toEqual(["src-1"]);

    const project = listEphemeralProjects().find((p) => p.projectId === projectId);
    expect(project?.outputTypeId).toBe(SOURCES_FINDER_OUTPUT_TYPE);
    expect(researchProjectUrl(project?.outputTypeId ?? "", projectId)).toContain("/sources-finder?project=");
  });

  it("returns null state for a project that does not exist", () => {
    expect(loadResearchProjectState("draft-none")).toBeNull();
  });

  it("labels the gap mapper project with its own output type", () => {
    const projectId = createResearchProject("literature-gap-mapper", "Corpus topic");
    const project = listEphemeralProjects().find((p) => p.projectId === projectId);
    expect(project?.outputTypeId).toBe(LITERATURE_GAP_MAPPER_OUTPUT_TYPE);
  });
});
