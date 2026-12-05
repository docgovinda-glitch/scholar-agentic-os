# Proposal: LLM-based Style Engine + Consolidated Agent Rules

**Status:** Draft — awaiting approval. Nothing has been deleted or changed yet.
**Date:** 2026-12-05
**Scope:** Replace the offline TF-IDF archetype classifier (`ml-style-engine/`) with an LLM-based classifier behind `scholarBrain`, consolidate the agent rule files into one source of truth, and delete the superseded folders only after the replacement is verified.

---

## 1. Current state (what exists today)

| Component | Location | Role |
|---|---|---|
| Training corpus | `ml-style-engine/corpus/` (110 JSON docs, ~752k words, 11 MB) | Supervised training data, 10 docs × 11 archetypes |
| Training scripts | `ml-style-engine/scripts/` | Python/sklearn pipeline (`03_train_model.py`) |
| Exported weights | `src/features/coursework/data/archetype_model_weights.json` (~2 MB) | Loaded by the app via guarded `require` |
| Runtime scorer | `src/features/coursework/services/styleEngineService.ts` | TF-IDF dot products + style metrics, re-implemented in TypeScript |
| Consumer | `src/desk/manuscript/ManuscriptGenerationPanel.tsx:250` | Only call site: `auditStyleCompliance(text, "journal_article")` |
| LLM gateway | `server/src/services/scholarBrain.ts` (`brainRun`, `.complete()`) | The Single-Brain gateway every AI call must go through |

Known defects motivating this proposal:

1. **Training/prod split-brain.** The model is trained in Python but scored in hand-ported TypeScript; nothing verifies the exported weights still match what training would produce.
2. **Stale, quadruplicated rules.** The Single-Brain rules live in `CLAUDE.md`, `README.md`, `.claude/agents/single-brain-guardian.md` and `.claude/skills/single-brain-guardian/SKILL.md`. The guardian files still reference the deleted `server/utils/llm.ts` (`SKILL.md:11-15`, `single-brain-guardian.md:13,19`), so the checklist now matches nothing and always passes — a false green light (flagged in `docs/records/AI_AUDIT_2026-11-26.md:89`).
3. **Image bloat.** `.dockerignore` excludes `docs` and `.claude` but **not** `ml-style-engine/` or `.agents/`, so 11 MB of training corpus is `COPY . .`-ed into every production image while the runtime only needs the exported weights.
4. **Contradicted rule file.** `.agents/rules/academic-outlines.md` mandates "auto-approve all sources", contradicting the app's own student-approves-every-source design (its scope note papers over this, but any AI skimming the repo can take it at face value).

## 2. Research findings (external evidence)

Benchmarks comparing traditional classifiers, small language models and LLMs on text classification:

- **Effectiveness vs cost:** LLMs are the most effective classifiers but are ~590× slower and orders of magnitude more expensive than TF-IDF + SVM; small fine-tuned encoders (RoBERTa-class) are the near-optimal accuracy/efficiency trade-off (Cunha et al., *A thorough benchmark of automatic text classification*, [arXiv:2504.01930](https://arxiv.org/abs/2504.01930)).
- **Zero-shot gap:** as the number of categories grows, zero-shot LLMs trail classifiers trained on labeled data; few-shot prompting with per-category definitions closes a meaningful part of the gap (Vajjala, *Text Classification in the LLM Era*, [arXiv:2502.11830](https://arxiv.org/abs/2502.11830); Edwards & Camacho-Collados, [arXiv:2406.08660](https://arxiv.org/abs/2406.08660)).
- **Production pattern:** the strongest production shape for LLM classification is a cascade — deterministic/heuristic first, LLM only where it earns its cost — with strict structured (JSON) output, a defined fallback, and per-category error monitoring ([dev.to: LLM vs Classifier for Routing](https://dev.to/devtoaaron/llm-vs-classifier-for-routing-rules-ml-or-a-prompt-54ma); [institutepm: When to Use Rules, ML, or LLMs](https://www.institutepm.com/knowledge-hub/ai-classification-systems-guide)).

**Honest reading for our case:** the research does *not* say zero-shot LLMs beat trained classifiers on raw accuracy. Our task, however, has properties that favor the LLM direction:

- Fixed, small taxonomy (11 archetypes) with rich human-readable definitions we can put in the prompt (few-shot style).
- Low volume: classification runs per manuscript audit, not per keystroke — latency and token cost are acceptable.
- The app already mandates that every AI capability run through `scholarBrain`, which supplies fallbacks, browser hand-off and logging for free.
- Deleting the corpus removes 11 MB from the repo, an entire Python toolchain from the maintenance surface, and the train/prod drift risk — which is the *actual* defect we care about.

## 3. Proposed design

### 3.1 New classification path (LLM-based)

1. **New method on `scholarBrain`** (Single-Brain rule preserved): `scholarBrain.classifyArchetype({ req, text, hint? })`.
   - System prompt: the 11 archetype definitions with distinguishing features (tone, structure, citation density expectations), few-shot exemplars drawn from the existing corpus titles/abstracts, and: *"Output strict JSON only: `{"predictedArchetype":"...","confidence":0-1,"classProbabilities":{...},"rationale":"one sentence"}`"*.
   - User prompt: the manuscript text, truncated (first ~4,000 chars + structure signals: headings extracted by regex).
   - Uses `scholarBrain.complete({ responseFormat: "json", taskClass: "verification" })` and the existing `parseAndRepairLLMJson` repair path — same pattern as `presentationOutline` (`scholarBrain.ts:703`).
2. **Keep `styleEngineService.ts` as the deterministic layer.** The heuristic scorer (sentence metrics, tone specs, compliance ranges) stays exactly where it is. Only the *archetype prediction* input changes:
   - LLM available → archetype + probabilities come from `classifyArchetype`.
   - No AI connected, call fails, or LLM times out → fall back to the current heuristic prediction. The `ArchetypeClassification` interface does not change, so `auditStyleCompliance` and its only consumer keep working unchanged.
3. **Mapping:** `predictedArchetype` is constrained to the existing `CorpusArchetype | AssignmentType` union; unknown LLM output falls back to the heuristic label.
4. **Caching:** one classification per manuscript version (keyed by text hash) so re-audits don't re-bill tokens.

### 3.2 Consolidated rules (one source of truth)

- `CLAUDE.md` remains the canonical rulebook; its Single-Brain section is rewritten to the current architecture (`brainRun`, `scholarBrain` methods, prompts in `server/src/services/prompts/`).
- `.claude/agents/single-brain-guardian.md` and `.claude/skills/.../SKILL.md` become thin pointers: "follow `CLAUDE.md` §Single-Brain" plus the concrete grep/test commands — no rule text of their own, so they cannot drift.
- The dead `utils/llm` grep is replaced by the live checks: no route/server module bypasses `brainRun`; no prompt text outside `server/src/services/prompts/`.
- New drift guard: a test (or CI grep) fails if the guardian files mention modules that don't exist.
- `.agents/rules/academic-outlines.md` is rewritten to match the app's actual source-approval rule (student approves every source), or deleted if no one uses the Antigravity IDE — **decision requested** (§6, Q3).

### 3.3 Interim fixes (apply immediately, independent of the migration)

- Add `ml-style-engine` and `.agents` to `.dockerignore` (stops shipping 11 MB of training data in every image, today, with zero risk).
- Export the corpus license provenance into `ml-style-engine/CORPUS_LICENSES.md` before any deletion, so the data source stays auditable after the folder is gone.

## 4. Migration & deletion plan (phased)

| Phase | Work | Deliverable | Old folders |
|---|---|---|---|
| 0 (this PR) | Proposal + discussion | This document | untouched |
| 1 | `.dockerignore` fix, corpus license notes, guardian docs updated to current architecture | Small PR | untouched |
| 2 | `scholarBrain.classifyArchetype` + heuristic fallback + unit tests; wire `ManuscriptGenerationPanel` audit through it | Feature PR | untouched |
| 3 | Evaluation: run both classifiers over the 110-doc corpus; report accuracy, latency, token cost per classification side by side | Eval report in PR description | untouched |
| 4 | Only if LLM ≥ heuristic accuracy on the corpus: delete `ml-style-engine/`, update `README.md:49`, `SYSTEM_MAP.md`, `CLAUDE.md` references | Cleanup PR | **deleted** |

Rollback at every phase: the heuristic engine and (until Phase 4) the weights JSON remain in place, so reverting the feature PR restores today's behavior exactly.

## 5. Risks

| Risk | Mitigation |
|---|---|
| LLM misclassifies vs trained model (research says possible) | Phase 3 measures this on the 110 labeled docs before any deletion; fallback to heuristic on low confidence |
| Cost per audit | One call, truncated input, cached per text hash; estimated < $0.01/audit on typical routed models |
| Latency | Classification is not on the typing path — it runs inside manuscript audit, which already makes LLM calls |
| No AI connected | Heuristic fallback keeps the feature fully functional (this is the app's existing pattern, e.g. copilots answer `400 ai_provider_required`) |
| Rule drift recurrence | Guardian files become pointers; drift-guard test added |
| Token/JSON malformed output | `responseFormat: "json"` + existing `parseAndRepairLLMJson` repair path |

## 6. Decisions requested

1. **Approve the LLM-based direction** described in §3.1 (vs. keeping/improving the offline model, which research suggests would retain a small accuracy edge at the cost of keeping the corpus and toolchain).
2. **Approve the deletion gate:** folders removed only after Phase 3 evaluation shows the LLM matches or beats the heuristic+trained baseline.
3. **`.agents/` fate:** rewrite to match the app's source-approval rule, or delete outright (it only serves the Antigravity IDE)?
4. **Corpus retention:** after Phase 4, keep the 110 corpus documents anywhere (e.g. a release artifact or separate branch) for future evaluation, or let them go with the folder?
