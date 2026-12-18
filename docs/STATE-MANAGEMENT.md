# State Management

## Current state on `main`

| Scope | Mechanism | Location |
| :--- | :--- | :--- |
| Global loading flag | **zustand store** (migrated from hand-rolled Context) | `src/desk/context/loadingStore.ts` |
| Coursework workspace | React Context, ~1,350 lines | `src/desk/assignment/context/AssignmentContext.tsx` |
| Journal workspace | React Context | `src/desk/workspace/ResearchContext.tsx` |
| Ambient page context (opened workspace, toasts) | React Context | `src/desk/aiAccess/openedWorkspace.tsx`, `src/components/ui/FeedbackSystem.tsx` |
| Auth, theme, offline queue | Context + service singletons | `src/services/` |
| Server state | TanStack-free: hand-rolled fetch + cache in `src/desk/api/` | `src/desk/api/client.ts` |

## Decision

**zustand v5** for client global state. Rationale: the loading store pilot showed the Context boilerplate (provider + subscribe + useState mirror) disappears; the store is callable from non-React code (API clients, services), which the AI keyring and offline queue currently work around with module singletons.

## Migration guidance for the large contexts

Do NOT rewrite `AssignmentContext`/`ResearchContext` in one pass. Migrate slice by slice:

1. Extract one slice (e.g. `answers`, `sources`) into a zustand store with the same method names.
2. Keep the Context provider as a thin re-export so consumers migrate independently.
3. Move a consumer to the store hook, run `npm run test:workspace`, then move the next.

Prefer stores over Context whenever state is read from more than ~3 components or from non-React code. Keep Context for truly ambient, render-scoped values (theme, opened workspace) where provider isolation is a feature (e.g. tests mounting one workspace).
