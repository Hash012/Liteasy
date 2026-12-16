import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

type History<T> = { past: T[]; present: T; future: T[] };
type ScopedHistory<T> = History<T> & { storageKey?: string };

type StoredOverlay<T> = { version: 1; value: T };

let currentScope: string | undefined;
const listeners = new Set<() => void>();

export function configureVisualizationOverlayScope(scope: string | undefined) {
  currentScope = scope;
  listeners.forEach((listener) => listener());
  return () => {
    if (currentScope !== scope) return;
    currentScope = undefined;
    listeners.forEach((listener) => listener());
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function readHistory<T>(storageKey: string | undefined, original: T, isValid: (value: unknown) => value is T): ScopedHistory<T> {
  let present = original;
  if (storageKey) {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw && raw.length <= 2_000_000) {
        const saved = JSON.parse(raw) as StoredOverlay<unknown>;
        if (saved.version === 1 && isValid(saved.value)) present = saved.value;
      }
    } catch {
      // The original remains usable when local storage is unavailable.
    }
  }
  return { past: [], present, future: [], storageKey };
}

export function useVisualizationOverlay<T>(
  artifactId: string | undefined,
  original: T,
  isValid: (value: unknown) => value is T
) {
  const scope = useSyncExternalStore(subscribe, () => currentScope, () => undefined);
  const storageKey = artifactId ? `liteasy.visualization.overlay.v1:${JSON.stringify([scope ?? "device", artifactId])}` : undefined;
  const [history, setHistory] = useState<ScopedHistory<T>>(() => readHistory(storageKey, original, isValid));
  const active = history.storageKey === storageKey ? history : readHistory(storageKey, original, isValid);
  if (history.storageKey !== storageKey) setHistory(active);
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (!storageKey || history.storageKey !== storageKey) return;
    try {
      localStorage.setItem(storageKey, JSON.stringify({ version: 1, value: history.present } satisfies StoredOverlay<T>));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [history.present, history.storageKey, storageKey]);

  const update = useCallback((next: T) => {
    setHistory((current) => ({ ...current, past: [...current.past.slice(-49), current.present], present: next, future: [] }));
  }, []);
  const undo = useCallback(() => setHistory((current) => {
    if (!current.past.length) return current;
    return { ...current, past: current.past.slice(0, -1), present: current.past[current.past.length - 1], future: [current.present, ...current.future] };
  }), []);
  const redo = useCallback(() => setHistory((current) => {
    if (!current.future.length) return current;
    return { ...current, past: [...current.past, current.present], present: current.future[0], future: current.future.slice(1) };
  }), []);
  return { value: active.present, update, undo, redo, canUndo: active.past.length > 0, canRedo: active.future.length > 0, saveFailed };
}
