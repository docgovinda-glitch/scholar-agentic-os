import type { ReactNode } from "react";
import { useLoadingStore, useLoading, loadingApi } from "./loadingStore";

/**
 * Backwards-compatible wrapper around the zustand loading store
 * (loadingStore.ts). The store is module-global, so the provider no longer
 * needs to hold state — it is kept so existing <LoadingProvider> mounts in
 * DeskApp keep working while consumers migrate to useLoading()/loadingApi.
 * See docs/STATE-MANAGEMENT.md.
 */

export interface LoadingContextValue {
  isLoading: boolean;
  startLoading: (id?: string) => string;
  stopLoading: (id?: string) => void;
  setLoading: (loading: boolean) => void;
  withLoading: <T>(
    operation: Promise<T> | (() => Promise<T>),
    id?: string
  ) => Promise<T>;
}

export function LoadingProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export { useLoading, loadingApi };
export const useLoadingContext = (): LoadingContextValue => ({
  isLoading: useLoadingStore((s) => s.isLoading),
  startLoading: loadingApi.startLoading,
  stopLoading: loadingApi.stopLoading,
  setLoading: loadingApi.setLoading,
  withLoading: loadingApi.withLoading,
});
