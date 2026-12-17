import { describe, it, expect } from "vitest";
import {
  clipHeadingWords,
  parseBriefQuestions,
  parseBriefParts,
  parseMarkingCriteria,
  buildBriefSummary,
  extractPrescribedReferences,
} from "../briefQuestions";
import { allocateWordsByMarks, extractWordCountFromText } from "../briefExtractor";

const BRIEF = `DEPARTMENT OF COMPUTER SCIENCE & QUANTUM INFORMATION SYSTEMS
Advanced Assessment in Quantum Computing
Module Code: QNT-4020 Word Count: 2,000 words
Referencing: Harvard
PART 1: QUANTUM HARDWARE ARCHITECTURES 25 MARKS
Q1a. Compare superconducting transmon and trapped-ion qubits in terms of coherence time. [5 Marks]
Q1b. Explain how gate fidelity limits near-term devices. [10 Marks]
Q1c. Evaluate error mitigation strategies for NISQ hardware. [10 Marks]
PART 2: QUANTUM ALGORITHMS 35 MARKS
Q2. Derive the quantum Fourier transform circuit and show its role in Shor's algorithm. [15 Marks]
Q3. Discuss Grover's search algorithm and its speed-up. [20 Marks]
Recommended reading: Preskill (2018), Arute et al. (2019), Nielsen & Chuang (2010), (Shor, 1994).`;

describe("brief parsing grounded in the file", () => {
  it("reads the real word count, not the module code", () => {
    expect(extractWordCountFromText(BRIEF)).toBe(2000);
  });

  it("parses real questions with exact marks and no fake Q1 from word counts or part titles", () => {
    const qs = parseBriefQuestions(BRIEF);
    expect(qs.map((q) => q.label)).toEqual(["Q1a", "Q1b", "Q1c", "Q2", "Q3"]);
    expect(qs.map((q) => q.marks)).toEqual([5, 10, 10, 15, 20]);
    expect(qs.some((q) => /word count|marks/i.test(q.text))).toBe(false);
    expect(qs[0].part).toMatch(/QUANTUM HARDWARE/);
  });

  it("allocates words in proportion to marks", () => {
    const qs = parseBriefQuestions(BRIEF);
    const alloc = allocateWordsByMarks(qs.map((q) => ({ id: q.id, title: q.text, marks: q.marks })), 2000);
    const q3 = alloc.questions[4];
    expect(q3.targetWords).toBe(Math.round((20 / 60) * 2000));
    expect(alloc.questions.reduce((s, q) => s + q.targetWords, 0)).toBe(2000);
  });

  it("builds criteria from the brief's own mark distribution", () => {
    const rows = parseMarkingCriteria(BRIEF);
    expect(rows.map((r) => r.marks)).toEqual([25, 35]);
    expect(rows[0].criterion).toMatch(/QUANTUM HARDWARE/);
    expect(parseBriefParts(BRIEF)).toHaveLength(2);
  });

  it("writes a short summary that never contains the pasted brief", () => {
    const summary = buildBriefSummary({ briefText: BRIEF, assignmentType: "coursework", level: "postgraduate", citationStyle: "harvard", targetWords: 2000 });
    expect(summary.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(3);
    expect(summary).toMatch(/2,000 words/);
    expect(summary).toMatch(/Harvard referencing/);
    expect(summary).not.toMatch(/DEPARTMENT OF COMPUTER SCIENCE/);
    expect(summary.length).toBeLessThan(500);
  });

  it("finds references prescribed in the brief", () => {
    const labels = extractPrescribedReferences(BRIEF).map((r) => r.label);
    expect(labels).toEqual(expect.arrayContaining(["Preskill (2018)", "Arute et al. (2019)", "Nielsen & Chuang (2010)", "Shor (1994)"]));
  });
});

import { buildSourceSearchQueries } from "../briefSourceQueries";

describe("source search queries from a brief", () => {
  it("produces clean keyword phrases, never the department banner or module code", () => {
    const qs = buildSourceSearchQueries(BRIEF);
    expect(qs.length).toBeGreaterThanOrEqual(3);
    expect(qs.length).toBeLessThanOrEqual(5);
    for (const q of qs) {
      expect(q).not.toMatch(/DEPARTMENT|QNT|4020|marks|word count/i);
      expect(q.split(" ").length).toBeLessThanOrEqual(6);
    }
    expect(qs[0].toLowerCase()).toContain("superconducting");
    expect(qs[0].toLowerCase()).toContain("trapped-ion");
  });

  it("falls back to the topic sentence when the brief has no numbered questions", () => {
    const qs = buildSourceSearchQueries("UNIVERSITY OF EXAMPLE SCHOOL OF BUSINESS\nCritically evaluate how remote work affects employee productivity in technology firms.");
    expect(qs[0].toLowerCase()).toContain("remote work");
    expect(qs[0]).not.toMatch(/UNIVERSITY/);
  });
});

describe("grading criteria percentages", () => {
  const FULL = `Total: 100 marks
PART 1: QUANTUM HARDWARE 25 MARKS
Q1a. Compare superconducting transmon and trapped-ion qubits. [15 Marks]
Q1b. Explain how gate fidelity limits devices. [10 Marks]
PART 2: ALGORITHMS 25 MARKS
Q2. Derive the quantum Fourier transform circuit. [25 Marks]
PART 3: ERROR CORRECTION 20 MARKS
Q3. Evaluate surface code thresholds. [20 Marks]
PART 4: CRYPTOGRAPHY 30 MARKS
Q4. Discuss post-quantum migration. [30 Marks]`;

  it("never double-counts Parts and their questions: 25 of 100 marks is 25%", () => {
    const rows = parseMarkingCriteria(FULL);
    expect(rows.map((r) => [r.marks, r.weightPercent])).toEqual([[25, 25], [25, 25], [20, 20], [30, 30]]);
  });

  it("uses only the Part totals as the denominator even without a stated total", () => {
    const rows = parseMarkingCriteria(FULL.replace("Total: 100 marks\n", ""));
    expect(rows[0].weightPercent).toBe(25);
  });

  it("describes how to earn marks in plain English, not with sentences copied from the brief", () => {
    const rows = parseMarkingCriteria(FULL);
    for (const r of rows) {
      expect(r.expectation.length).toBeLessThan(140);
      expect(r.expectation).not.toMatch(/superconducting|transmon|qubit/i);
    }
    expect(rows[0].expectation).toMatch(/compare them point by point/);
  });
});

import { explainSourceFit } from "../sourceFit";
import { sourceVenueLabel } from "../../desk/assignment/services/sourceDisplay";

describe("source cards", () => {
  it("says which question a discovered paper serves, on which terms", () => {
    const qs = parseBriefQuestions(BRIEF);
    const why = explainSourceFit({ title: "Surface code error correction thresholds for fault tolerance" }, parseBriefQuestions(BRIEF.replace("Q3.", "Q3.")), "surface code");
    expect(why ?? "").toMatch(/^Gives evidence for Q\d|Found for the search/);
    const fit = explainSourceFit({ title: "Coherence time of superconducting transmon qubits" }, qs);
    expect(fit).toMatch(/Q1a/);
    expect(fit).toMatch(/coherence|superconducting|transmon/);
  });

  it("shows the real venue or a clean type badge, never a generic fallback", () => {
    expect(sourceVenueLabel({ journal: "Physical Review A", type: "journal" })).toBe("Physical Review A");
    expect(sourceVenueLabel({ type: "journal", retrievalSource: "arxiv" })).toBe("arXiv Preprint");
    expect(sourceVenueLabel({ type: "conference" })).toBe("Conference Paper");
    expect(sourceVenueLabel({ type: "book" })).toBe("Book");
    expect(sourceVenueLabel({ type: "journal" })).toBe("Journal Article");
  });
});

import fs from "node:fs";
import path from "node:path";
import { parsePrescribedBibliography, groupBriefQuestions } from "../briefQuestions";

const QNT = fs.readFileSync(path.join(__dirname, "fixtures", "qnt4020-brief.txt"), "utf8");

describe("QNT-4020 brief (7 questions, rubric part, prescribed bibliography, page footers)", () => {
  it("finds all 7 questions, keeps sub-parts with their stem, and never reads 15 mK as marks", () => {
    const groups = groupBriefQuestions(parseBriefQuestions(QNT));
    expect(groups.map((g) => g.key)).toEqual(["Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]);
    expect(groups.map((g) => g.marks)).toEqual([15, 10, 12, 13, 20, 10, 10]);
    expect(groups[0].parts.map((p) => p.label)).toEqual(["Q1a", "Q1b", "Q1c"]);
    expect(groups[3].title).toBe("Quantum Speedup Mechanisms: Shor vs. Grover");
    const all = parseBriefQuestions(QNT).map((q) => q.text).join(" ");
    expect(all).not.toMatch(/Page \d of \d|Rigour|Bennett, C\.H\./);
  });

  it("parses the full prescribed bibliography entries, never 'al., A. e.'", () => {
    const bib = parsePrescribedBibliography(QNT);
    expect(bib).toHaveLength(8);
    const arute = bib.find((b) => b.label === "Arute et al. (2019)")!;
    expect(arute.title).toBe("Quantum supremacy using a programmable superconducting processor");
    expect(arute.venue).toBe("Nature");
    expect(arute.volume).toBe("574");
    expect(arute.issue).toBe("7779");
    expect(arute.doi).toBe("10.1038/s41586-019-1666-5");
    expect(arute.authors[0]).toBe("Arute, F.");
    expect(arute.etAl).toBe(true);
    const bb = bib.find((b) => b.label.startsWith("Bennett"))!;
    expect(bb.authors).toEqual(["Bennett, C.H.", "Brassard, G."]);
    const nc = bib.find((b) => b.label.startsWith("Nielsen"))!;
    expect(nc.isBook).toBe(true);
    expect(nc.title).toBe("Quantum Computation and Quantum Information");
    expect(nc.publisher).toBe("Cambridge University Press");
    expect(JSON.stringify(bib)).not.toMatch(/al\., A\. e\./);
  });

  it("reads the rubric part as the grading criteria (30/30/20/20)", () => {
    expect(parseMarkingCriteria(QNT).map((r) => r.weightPercent)).toEqual([30, 30, 20, 20]);
  });
});

import { parsePrescribedBibliography as parseBib } from "../briefQuestions";
describe("parsePrescribedBibliography: APA entries and 'Required reading' headings", () => {
  it("reads an APA journal entry on a 'Required reading:' line", () => {
    const [e] = parseBib("Brief text.\n\nRequired reading: Bernanke, B. S. (2020). The New Tools of Monetary Policy. American Economic Review, 110(4), 943-983.");
    expect(e).toMatchObject({ authors: ["Bernanke, B.S."], year: 2020, title: "The New Tools of Monetary Policy", venue: "American Economic Review", volume: "110", issue: "4", pages: "943-983", isBook: false });
  });
  it("keeps an APA book as a book", () => {
    const [e] = parseBib("Essential reading\nMishkin, F. S. (2019). The Economics of Money, Banking and Financial Markets. Pearson.");
    expect(e).toMatchObject({ title: "The Economics of Money, Banking and Financial Markets", isBook: true });
  });
});

describe("clipHeadingWords", () => {
  it("cuts a long heading at a clean word, never with a trailing ellipsis or dangling word", () => {
    expect(clipHeadingWords("1.0 Explain how a central bank sets its policy interest rate and how it reaches", 12)).toBe(
      "1.0 Explain how a central bank sets its policy interest rate"
    );
    expect(clipHeadingWords("2.0 Evaluate the effect of quantitative easing on inflation since 2008, using at…")).toBe(
      "2.0 Evaluate the effect of quantitative easing on inflation since 2008"
    );
    expect(clipHeadingWords("Short heading", 8)).toBe("Short heading");
  });
});

describe("question heading and marks layouts", () => {
  it("reads 'Question N (K marks)' on its own line with the prompt below it", () => {
    const rows = parseBriefQuestions(
      "Question 1 (20 marks)\nDiscuss the role of monetary policy.\n(a) Define it (5 marks)\n(b) Evaluate it (15 marks)\n\nQuestion 2 (30 marks)\nCritically evaluate fiscal policy."
    );
    expect(rows.map((r) => [r.label, r.marks])).toEqual([
      ["Q1", 20],
      ["Q1a", 5],
      ["Q1b", 15],
      ["Q2", 30],
    ]);
  });

  it("reads a bare trailing [25] as marks, but not a mid-sentence citation", () => {
    const rows = parseBriefQuestions("1. Explain the causes of WWI. [25]\n2. Assess the impact of the treaty, as argued in [3] and later work.");
    expect(rows[0]).toMatchObject({ label: "Q1", marks: 25, text: "Explain the causes of WWI" });
    expect(rows[1].marks).toBeUndefined();
  });
});

describe("rubric rows are never parsed as essay questions", () => {
  const INLINE = `Postgraduate Essay Brief
Word Count: 2,500 words
1. Critically evaluate the evidence base for cognitive behavioural therapy in adult depression (60 marks)
2. Discuss the ethical issues raised by its use (40 marks)
Grading Rubric: 1. Theoretical & Clinical Framing (25%), 2. Evidence & Support (30%), 3. Ethics (25%), 4. Writing & APA 7th (20%).`;

  const MULTILINE = `Postgraduate Essay Brief
1. Critically evaluate the evidence base for cognitive behavioural therapy in adult depression (60 marks)
Grading Rubric:
1. Theoretical & Clinical Framing (25%),
2. Evidence & Support (30%),
3. Ethics (25%),
4. Writing & APA 7th (20%).`;

  it("inline 'Grading Rubric: 1. ...' rows stay out of the questions but in the criteria", () => {
    const questions = parseBriefQuestions(INLINE);
    expect(questions.map((q) => q.label)).toEqual(["Q1", "Q2"]);
    const rows = parseMarkingCriteria(INLINE, questions);
    expect(rows.map((r) => r.weightPercent)).toEqual([25, 30, 25, 20]);
    expect(rows.map((r) => r.criterion)).toEqual([
      "Theoretical & Clinical Framing",
      "Evidence & Support",
      "Ethics",
      "Writing & APA 7th",
    ]);
  });

  it("multiline 'Grading Rubric:' list stays out of the questions", () => {
    const questions = parseBriefQuestions(MULTILINE);
    expect(questions.map((q) => q.label)).toEqual(["Q1"]);
    expect(parseMarkingCriteria(MULTILINE, questions)).toHaveLength(4);
  });

  it("a punctuation-only tail after (25%) never renders ',.' as the expectation", () => {
    const rows = parseMarkingCriteria(MULTILINE);
    for (const r of rows) {
      expect(r.expectation).toMatch(/\.$/);
      expect(r.expectation).not.toMatch(/[,;:]\.$/);
      expect(r.expectation).not.toBe(".");
    }
  });
});
