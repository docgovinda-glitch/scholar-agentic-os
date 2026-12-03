// @vitest-environment jsdom
import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { DeepResearchWorkflowCard } from "../DeepResearchWorkflowCard";

afterEach(cleanup);

describe("DeepResearchWorkflowCard plan origin", () => {
  it("says when the plan was drafted by AI and never shows the hardcoded 22-source cap", () => {
    render(<DeepResearchWorkflowCard phase="plan_proposed" subQuestions={["How did X change?"]} planSource="ai" onApprovePlan={vi.fn()} />);
    expect(screen.getByTestId("deep-research-plan-source")).toHaveTextContent(/Drafted by AI/);
    expect(screen.queryByText(/Up to 22 sources/i)).toBeNull();
  });

  it("shows a loading skeleton while AI generates research questions", () => {
    render(<DeepResearchWorkflowCard phase="plan_proposed" subQuestions={[]} planSource="loading" onApprovePlan={vi.fn()} />);
    expect(screen.getByTestId("deep-research-plan-source")).toHaveTextContent(/Generating tailored research questions with AI/);
    expect(screen.getByTestId("deep-research-plan-loading")).toBeInTheDocument();
  });

  it("displays an unavailable notice with no template sub-questions and lets users retry or add manually", () => {
    const onRetry = vi.fn();
    render(
      <DeepResearchWorkflowCard
        phase="plan_proposed"
        subQuestions={[]}
        planSource="unavailable"
        onRefineWithAi={onRetry}
        onApprovePlan={vi.fn()}
      />
    );
    expect(screen.getByTestId("deep-research-plan-unavailable")).toHaveTextContent(
      /AI is currently unavailable to generate research questions—please add or edit your questions manually\./
    );
    expect(screen.queryByText(/Up to 22 sources/i)).toBeNull();
    expect(screen.getByTestId("approve-deep-research-plan-btn")).toBeDisabled();
    screen.getByRole("button", { name: "Retry with AI" }).click();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps editableSubQuestions synced when subQuestions or plan.subQuestions updates", () => {
    const { rerender } = render(
      <DeepResearchWorkflowCard phase="plan_proposed" subQuestions={[]} planSource="loading" onApprovePlan={vi.fn()} />
    );
    rerender(
      <DeepResearchWorkflowCard
        phase="plan_proposed"
        subQuestions={["Updated question 1", "Updated question 2"]}
        planSource="ai"
        onApprovePlan={vi.fn()}
      />
    );
    expect(screen.getByLabelText("Sub-question 1")).toHaveValue("Updated question 1");
    expect(screen.getByLabelText("Sub-question 2")).toHaveValue("Updated question 2");
  });
});
