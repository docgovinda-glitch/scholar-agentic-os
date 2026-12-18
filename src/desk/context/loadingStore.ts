import { create } from "zustand";

/**
 * Global loading indicator state, as a zustand store.
 *
 * This replaces the hand-rolled singleton + React Context in LoadingContext.tsx
 * (pilot for the state-management evaluation, see docs/STATE-MANAGEMENT.md):
 * the store is module-global, so components subscribe with `useLoadingStore`
 * without a provider, and non-React code (API clients, services) can call
 * startLoading/stopLoading directly without a hook.
 */

interface LoadingState {
  isLoading: boolean;
  activeOperations: Set<string>;
  counter: number;
  startLoading: (id?: string) => string;
  stopLoading: (id?: string) => void;
  setLoading: (loading: boolean) => void;
  withLoading: <T>(operation: Promise<T> | (() => Promise<T>), id?: string) => Promise<T>;
}

let autoIdCounter = 0;

export const useLoadingStore = create<LoadingState>((set, get) => ({
  isLoading: false,
  activeOperations: new Set<string>(),
  counter: 0,

  startLoading: (id?: string) => {
    const opId = id || `op_${++autoIdCounter}`;
    set((s) => {
      const activeOperations = new Set(s.activeOperations);
      activeOperations.add(opId);
      return { activeOperations, isLoading: true };
    });
    return opId;
  },

  stopLoading: (id?: string) => {
    set((s) => {
      const activeOperations = new Set(s.activeOperations);
      let counter = s.counter;
      if (id) {
        activeOperations.delete(id);
      } else if (activeOperations.size > 0) {
        const last = Array.from(activeOperations).pop();
        if (last) activeOperations.delete(last);
      } else if (counter > 0) {
        counter--;
      }
      return { activeOperations, counter, isLoading: activeOperations.size > 0 || counter > 0 };
    });
  },

  setLoading: (loading: boolean) => {
    set((s) =>
      loading
        ? { counter: s.counter + 1, isLoading: true }
        : { counter: 0, activeOperations: new Set<string>(), isLoading: false }
    );
  },

  withLoading: async <T,>(operation: Promise<T> | (() => Promise<T>), id?: string) => {
    const opId = get().startLoading(id);
    try {
      return await (typeof operation === "function" ? operation() : operation);
    } finally {
      get().stopLoading(opId);
    }
  },
}));

/** Hook for components: returns the current loading flag. */
export function useLoading(): boolean {
  return useLoadingStore((s) => s.isLoading);
}

/** Imperative API for non-React callers, same shape the old context exposed. */
export const loadingApi = {
  startLoading: (id?: string) => useLoadingStore.getState().startLoading(id),
  stopLoading: (id?: string) => useLoadingStore.getState().stopLoading(id),
  setLoading: (loading: boolean) => useLoadingStore.getState().setLoading(loading),
  withLoading: <T,>(operation: Promise<T> | (() => Promise<T>), id?: string) =>
    useLoadingStore.getState().withLoading(operation, id),
};

if (typeof window !== "undefined") {
  (window as any).__globalLoading = loadingApi;
}
