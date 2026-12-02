/**
 * A plain, subject-neutral academic outline the student can insert when the AI
 * outline did not arrive. It is the student's own starting point (saved as
 * `source: "starter"`, never presented as AI output) and carries no subject
 * content, theories or sources: only the usual shape of an essay.
 */
import { allocateCleanWords } from "../../../domain/assignment/outlineBudget";
import { groupBriefQuestions, parseBriefQuestions, shortQuestionLabel } from "../../../utils/briefQuestions";
import type { AssignmentMainHeading, AssignmentStructure } from "../types";

const SECTIONS: Array<{ title: string; weight: number; guidance: string }> = [
  { title: "Introduction", weight: 10, guidance: "Introduce the question, state your position and outline how the essay proceeds." },
  { title: "Literature and Context", weight: 20, guidance: "Set out the background and the key sources that frame the question." },
  { title: "Theoretical and Critical Analysis", weight: 30, guidance: "Analyse the question with the concepts or theory that fit it, using evidence." },
  { title: "Evaluation and Discussion", weight: 25, guidance: "Weigh the arguments and evidence, consider counter-arguments and limits." },
  { title: "Conclusion", weight: 15, guidance: "Answer the question directly and draw the argument together." },
];

export function buildDefaultAcademicOutline(targetWordCount: number, briefText?: string): AssignmentStructure {
  const total = Math.max(300, Number(targetWordCount) || 2000);
  const rows = briefText ? parseBriefQuestions(briefText) : [];
  const groups = groupBriefQuestions(rows);

  // When the brief states its own questions or thematic parts, build the outline from them
  // instead of forcing every coursework into a rigid five-section essay template.
  if (groups.length >= 2) {
    const partOrder: string[] = [];
    for (const g of groups) {
      if (g.part && !partOrder.includes(g.part)) partOrder.push(g.part);
    }

    if (partOrder.length >= 2 && groups.every((g) => g.part)) {
      const leafWeights = groups.map((g) => g.marks ?? 1);
      const leafWords = allocateCleanWords(leafWeights, total);
      let leafIdx = 0;
      const headings: AssignmentMainHeading[] = partOrder.map((partName, pIdx) => {
        const n = pIdx + 1;
        const headingId = `heading-brief-${n}`;
        const inPart = groups.filter((g) => g.part === partName);
        const subheadings = inPart.map((g, sIdx) => {
          const w = leafWords[leafIdx++] ?? 100;
          const label = shortQuestionLabel(g.title, 9) || g.key;
          const fullPrompt = [g.stem?.text, ...g.parts.map((p) => `(${p.label.slice(-1)}) ${p.text}`)].filter(Boolean).join(" ");
          return {
            id: `sub-${n}-${sIdx + 1}`,
            headingId,
            numberStr: `${n}.${sIdx + 1}`,
            title: label,
            targetWordCount: w,
            currentWordCount: 0,
            notes: "",
            guidance: fullPrompt || g.title,
            keyPoints: [],
            researchStatus: "not_researched" as const,
            sourcesCount: 0,
            boundSourceIds: [],
            draftContent: "",
            draftStatus: "not_started" as const,
          };
        });
        return {
          id: headingId,
          number: n,
          title: partName,
          notes: "",
          targetWordCount: subheadings.reduce((s, sub) => s + sub.targetWordCount, 0),
          subheadings,
        };
      });
      return {
        version: 1,
        isConfirmed: false,
        targetWordCount: total,
        totalAllocated: headings.reduce((a, h) => a + h.targetWordCount, 0),
        headings,
        source: "starter",
        rationale: "Structured directly from your brief's sections and questions (not written by AI). Edit, reorder or re-budget as needed.",
      };
    }

    const weights = groups.map((g) => g.marks ?? 1);
    const sectionWords = allocateCleanWords(weights, total);
    const headings: AssignmentMainHeading[] = groups.map((g, i) => {
      const n = i + 1;
      const headingId = `heading-brief-${n}`;
      const title = shortQuestionLabel(g.title, 10) || g.key;
      const subs =
        g.parts.length > 0
          ? (() => {
              const partWords = allocateCleanWords(g.parts.map((p) => p.marks ?? 1), sectionWords[i]);
              return g.parts.map((p, k) => ({
                id: `sub-${n}-${k + 1}`,
                headingId,
                numberStr: `${n}.${k + 1}`,
                title: shortQuestionLabel(p.text, 9) || p.label,
                targetWordCount: partWords[k],
                currentWordCount: 0,
                notes: "",
                guidance: p.text,
                keyPoints: [],
                researchStatus: "not_researched" as const,
                sourcesCount: 0,
                boundSourceIds: [],
                draftContent: "",
                draftStatus: "not_started" as const,
              }));
            })()
          : [
              {
                id: `sub-${n}-1`,
                headingId,
                numberStr: `${n}.1`,
                title,
                targetWordCount: sectionWords[i],
                currentWordCount: 0,
                notes: "",
                guidance: g.stem?.text || g.title,
                keyPoints: [],
                researchStatus: "not_researched" as const,
                sourcesCount: 0,
                boundSourceIds: [],
                draftContent: "",
                draftStatus: "not_started" as const,
              },
            ];
      return {
        id: headingId,
        number: n,
        title,
        notes: g.stem?.text ?? "",
        targetWordCount: subs.reduce((s, sub) => s + sub.targetWordCount, 0),
        subheadings: subs,
      };
    });
    return {
      version: 1,
      isConfirmed: false,
      targetWordCount: total,
      totalAllocated: headings.reduce((a, h) => a + h.targetWordCount, 0),
      headings,
      source: "starter",
      rationale: "Structured directly from your brief's questions (not written by AI). Edit, reorder or re-budget as needed.",
    };
  }

  const words = allocateCleanWords(SECTIONS.map((s) => s.weight), total);
  const headings: AssignmentMainHeading[] = SECTIONS.map((s, i) => {
    const n = i + 1;
    const headingId = `heading-default-${n}`;
    return {
      id: headingId,
      number: n,
      title: s.title,
      notes: "",
      targetWordCount: words[i],
      subheadings: [
        {
          id: `sub-${n}-1`,
          headingId,
          numberStr: `${n}.1`,
          title: s.title,
          targetWordCount: words[i],
          currentWordCount: 0,
          notes: "",
          guidance: s.guidance,
          keyPoints: [],
          researchStatus: "not_researched",
          sourcesCount: 0,
          boundSourceIds: [],
          draftContent: "",
          draftStatus: "not_started",
        },
      ],
    };
  });
  return {
    version: 1,
    isConfirmed: false,
    targetWordCount: total,
    totalAllocated: words.reduce((a, b) => a + b, 0),
    headings,
    source: "starter",
    rationale: "A standard academic outline (not written by AI). Rename, reorder and re-budget the sections to fit your brief.",
  };
}
