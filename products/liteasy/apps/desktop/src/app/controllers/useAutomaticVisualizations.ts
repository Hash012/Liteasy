import { useState } from "react";

export function useAutomaticVisualizations(scope?: string | null) {
  const [preferences, setPreferences] = useState<Record<string, boolean>>({});
  if (!scope || import.meta.env.VITE_LITEASY_AUTOMATIC_THIN_READING_VISUALIZATION !== "1") return;
  const key = `liteasy.autoVisuals.${scope}`;
  return {
    enabled: preferences[key] ?? localStorage.getItem(key) === "1",
    toggle(enabled: boolean) {
      localStorage.setItem(key, enabled ? "1" : "0");
      setPreferences(current => ({ ...current, [key]: enabled }));
    }
  };
}
