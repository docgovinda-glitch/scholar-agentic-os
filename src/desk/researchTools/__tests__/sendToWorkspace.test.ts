import { beforeEach, describe, expect, it, vi } from "vitest";

const createProjectMock = vi.fn();
const saveIntakeAnswersMock = vi.fn();
const addManualSourceMock = vi.fn();

vi.mock("../../api/projectsApi", () => ({
  createProject: (...args: unknown[]) => createProjectMock(...args),
  saveIntakeAnswers: (...args: unknown[]) => saveIntakeAnswersMock(...args),
  getProject: vi.fn(),
  listProjects: vi.fn(),
}));

vi.mock("../../api/claimEvidenceApi", () => ({
  addManualSource: (...args: unknown[]) => addManualSourceMock(...args),
}));

import { sendToWritingWorkspace } from "../sendToWorkspace.ts";
import type { VerifiedSource } from "../../../../domain/research/verifiedSource.ts";

function source(id: string): VerifiedSource {
  return {
    id,
    title: `Paper ${id}`,
    authors: ["Kumar, Anita"],
    year: "2021",
    venue: "Journal of Testing",
    doi: `10.1/${id}`,
    url: `https://doi.org/10.1/${id}`,
    abstract: "An abstract.",
    isPeerReviewed: true,
    isOpenAccess: false,
    isRetracted: false,
    isPreprint: false,
    citationCount: 5,
    providerSource: "openalex",
    relevance: 60,
    authorityScore: 70,
  };
}

const navigate = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  createProjectMock.mockResolvedValue({ projectId: "p1" });
  saveIntakeAnswersMock.mockResolvedValue(undefined);
  addManualSourceMock.mockResolvedValue(undefined);
});

describe("sendToWritingWorkspace", () => {
  it("creates the project, seeds the intake and attaches every source", async () => {
    await sendToWritingWorkspace({
      target: "draft",
      title: "A study",
      sources: [source("a"), source("b")],
      citationStyle: "APA",
      navigate,
    });
    expect(saveIntakeAnswersMock).toHaveBeenCalledTimes(1);
    expect(addManualSourceMock).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("throws a clear error when the intake cannot be saved", async () => {
    saveIntakeAnswersMock.mockRejectedValue(new Error("500"));
    await expect(
      sendToWritingWorkspace({ target: "draft", title: "A study", sources: [source("a")], citationStyle: "APA", navigate }),
    ).rejects.toThrow(/research setup could not be saved/i);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("throws when every source write fails instead of navigating to an empty ledger", async () => {
    addManualSourceMock.mockRejectedValue(new Error("500"));
    await expect(
      sendToWritingWorkspace({ target: "draft", title: "A study", sources: [source("a"), source("b")], citationStyle: "APA", navigate }),
    ).rejects.toThrow(/none of its 2 sources/i);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("still navigates (with a warning) when only some sources fail", async () => {
    addManualSourceMock.mockImplementation(async (_projectId: string, payload: { title: string }) =>
      payload.title === "Paper b" ? Promise.reject(new Error("500")) : Promise.resolve(undefined),
    );
    await sendToWritingWorkspace({ target: "draft", title: "A study", sources: [source("a"), source("b")], citationStyle: "APA", navigate });
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("caps the attached sources at 15 and says so", async () => {
    const many = Array.from({ length: 18 }, (_, i) => source(String(i)));
    await sendToWritingWorkspace({ target: "draft", title: "A study", sources: many, citationStyle: "APA", navigate });
    expect(addManualSourceMock).toHaveBeenCalledTimes(15);
    expect(navigate).toHaveBeenCalledWith("/projects/p1");
  });

  it("lands on the smart stage when one is given", async () => {
    await sendToWritingWorkspace({
      target: "draft",
      title: "A study",
      sources: [source("a")],
      citationStyle: "APA",
      navigate,
      initialStage: "literature",
    });
    expect(navigate).toHaveBeenCalledWith("/projects/p1/literature");
  });
});
