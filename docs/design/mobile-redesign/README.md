# Mobile Interface Assessment & Proposal

**Status: implemented on phones** (except the items noted at the end). See **Implementation** below.

**Scope:** landing/home page, new chat (Ask Scholar conversation), and new-project (format picker) at a phone viewport (< 768px, per `classifyViewport` in `src/hooks/useDeviceClass.ts`).

**Visual mockups:** open [`index.html`](./index.html) — current vs. proposed frames for each screen, with annotated reasoning. Open it in a browser at any width; the phone frames are fixed 390pt-class mockups.

---

## Screen 1 — Landing / Home (signed-in, `/projects`, chats tab)

**Current implementation:** `src/desk/ProjectListScreen.tsx` (mobile branch starting ~line 2724), composer via `AskPromptBox` (line 2223).

### Findings

| # | Issue | Evidence |
|---|-------|----------|
| 1 | "Ask Scholar" appears three times on one screen (app-bar title, 21px H1 with lightbulb icon, composer context) | app bar at line 3127, H1 at ~2728 |
| 2 | AI connection status shown twice (header status dot + `mobile-ai-status` pill) plus a third model pill inside the composer | lines ~2762, ~2790, ~2239 |
| 3 | Marketing FAQ chips (`WEBSITE_ASSISTANT_FAQS`) occupy the prime content band for signed-in users | ~2769 |
| 4 | Three competing entry paths to the same format picker: "Workspaces ▾" dropdown, hamburger drawer, Projects tab "New Project" | ~2737, `PhoneProjectsList` |
| 5 | Composer pinned at the very bottom below two stacked lists (recents + starters); when the keyboard opens, everything above scrolls away | ~3067 sticky wrapper |

### Proposal

- **Single identity:** app bar = menu · "Scholar Core" · status dot · avatar. The H1 becomes a greeting + prompt ("What are you researching today?"), reusing the existing starters heading.
- **Hero composer:** move the prompt box into the reading zone near the top (ChatGPT-mobile pattern). Recents demote below it.
- **One creation path:** a "＋" FAB replaces the Workspaces dropdown; its tiles live in the format picker only.
- **Action starters replace FAQ chips** for signed-in users; onboarding copy stays in the signed-out state.
- **Optional bottom tab bar** (Home / Projects / Vault / Settings) to flatten phone navigation that is currently drawer-only.

## Screen 2 — New Chat (Ask Scholar full-screen conversation)

**Current implementation:** full-screen branch of the AI sidebar (~line 3119 header, ~3648 composer).

### Findings

| # | Issue | Evidence |
|---|-------|----------|
| 1 | Icon-only "＋" for new chat; no thread switching without leaving the conversation | ~3119 |
| 2 | `ResearchActivityFeed` renders as a tall live stack during streaming, pushing the forming answer below the fold (`max={isPhone ? 4 : 6}`) | ~3601 |
| 3 | `SourcesPanel` chips appear as a separate interrupting block rather than attached to the answer's citations | SourcesPanel |
| 4 | Composer is three rows (input + 4 tool pills) and grows to four with status notices — ~35% of viewport under the keyboard | ~3648 |
| 5 | "No AI connected" notice persists while reading; duplicates the home-screen status | ~3628 |

### Proposal

- **Thread identity in the app bar:** conversation title + message count, a thread-list button, and a "⋯" menu holding "New chat".
- **Activity collapsed to one expandable pill** ("Reading 6 sources… · 3 steps ▴"); answer stays visible.
- **Numbered source chips attached to each answer**, matching the inline citation badges; drop the standalone interrupting block.
- **Two-row composer:** row 1 = attach / input / send; row 2 = model · citation · filters. Shorter under the keyboard.
- **Transient status:** connection notices appear once at thread start or on send failure, then auto-dismiss.

## Screen 3 — New Project (format picker)

**Current implementation:** `src/desk/dashboard/OutputTypePicker.tsx` (ChooseOutputType), entered from `PhoneProjectsList` or the home Workspaces dropdown.

### Findings

| # | Issue | Evidence |
|---|-------|----------|
| 1 | Desktop-sized cards (min-h 15.5rem) with guidance paragraphs and spec lists — three choices need multiple screens of scrolling | `min-h-[15.5rem]` |
| 2 | Two-step commitment: tap to select, then tap the initially-disabled sticky "Choose a format" bar; double-click-to-create is undiscoverable | `onDoubleClick`, sticky bar |
| 3 | Weak header — small ghost "Back to projects" chip, no title/step context | top of picker |
| 4 | Three affordances per card (selection ring, per-card "Start ↗", bottom CTA) can disagree about the next action | card + bar |
| 5 | Spec lists repeat on every tile | `tile.specs` split loop |

### Proposal

- **Compact select rows (56–64px):** icon · name · one-line pipeline summary; all formats fit above the fold.
- **Tap = select, bottom bar = confirm**, with the CTA naming the format ("Create Essay →") and enabling on selection — no disabled limbo.
- **Proper modal header:** ✕ close · "New project" · "1 of 2" step indicator; Android back already cancels safely.
- **Details on demand:** "ⓘ" opens a bottom sheet with full guidance and deliverable specs instead of printing them per card.
- **Selection summary card** with one line of "what happens next" before the commit.
- Keep the sr-only `<select>` for accessibility, synced to the visible selection.

---

## Implementation status

| Proposal item | State |
|---|---|
| Home: greeting H1 replaces the third "Ask Scholar" brand repetition | ✅ `What will you research today?` (`ProjectListScreen.tsx`, phone branch) |
| Home: hero composer in the reading zone | ✅ `main-prompt-bar-wrapper` moved inside the Ask section; the pinned bottom bar is now desktop-only |
| Home: one creation path (New Project pill opens the compact picker) | ✅ Workspaces dropdown removed (state, outside-click effect, `handleMobileTilePick`) |
| Home: action starters instead of FAQ chips for signed-in users | ✅ signed-out visitors keep the FAQ chips |
| Picker: compact rows, tap-select + enabled `Create <format> →` bar, ✕/title header, ⓘ bottom sheet | ✅ `OutputTypePicker.tsx` phone branch (`useIsPhoneSheet`); desktop keeps the card grid |
| Picker: details on demand, spec lists off the cards | ✅ bottom sheet with guidance + specs; rows show a one-line summary |
| Chat: thread identity in the header | ✅ latest user question shown under the Ask Scholar title on phones |
| Chat: collapsed one-line activity, two-row composer, sources attached to the answer | ✅ already shipped upstream (`mobile-ask-progress` + Details, `AskPromptBox` phone options tray, `SourcesPanel` per message) |
| Bottom tab bar (Home/Projects/Vault/Settings) | ⏸ deliberately not added — the drawer is the product's chosen phone navigation (tests assert "no bottom bar") |

**Verification:** `npm run typecheck`, `npm run lint`, and the full `vitest run` suite (4,291 tests) pass. New coverage: `OutputTypePickerPhone.test.tsx`; `MobileHome.test.tsx` updated for the greeting + New Project path.

---

1. **One primary action per screen** — a single neutral-900 filled element (send / create / FAB).
2. **One AI/connection indicator per screen**; transient notices auto-dismiss.
3. **Touch targets ≥ 44×44px**; secondary/destructive actions behind "⋯", never on the surface.
4. **Bottom sheets over dropdowns** for pickers on phones.
5. **Existing tokens preserved:** paper-cool canvas, white cards, neutral-200 borders, 16–18px radii, `active:scale-95` press feedback — this proposal is a layout/hierarchy change, not a rebrand.
