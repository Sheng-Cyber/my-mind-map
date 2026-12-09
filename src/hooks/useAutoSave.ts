import { useEffect } from "react";
import { useMindMapStore } from "../store/mindMapStore";

const AUTOSAVE_DELAY_MS = 650;

export function useAutoSave() {
  const activeMapId = useMindMapStore((state) => state.activeMapId);
  const isHydrated = useMindMapStore((state) => state.isHydrated);
  const dirtyRevision = useMindMapStore((state) => state.dirtyRevision);
  const savedRevision = useMindMapStore((state) => state.savedRevision);
  const saveActiveMap = useMindMapStore((state) => state.saveActiveMap);

  useEffect(() => {
    if (!isHydrated || !activeMapId) return;
    if (dirtyRevision === savedRevision) return;

    const timeoutId = window.setTimeout(() => {
      void saveActiveMap(activeMapId);
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    activeMapId,
    dirtyRevision,
    isHydrated,
    saveActiveMap,
    savedRevision,
  ]);
}
