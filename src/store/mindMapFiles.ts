import type { StoreApi } from "zustand";
import {
  deleteExpiredMaps,
  getMap,
  listDeletedMapSummaries,
  listMapSummaries,
  putMap,
} from "../db/mindMapDb";
import { nowIso } from "../lib/date";
import { createEmptyMap } from "../lib/mindMapDefaults";
import type { MindMapRecord, MindMapSummary } from "../types/mindMap";
import type { MindMapState } from "./mindMapStore";

const TRASH_RETENTION_DAYS = 30;

export type MapFileActions = {
  loadMaps: () => Promise<void>;
  refreshMapLists: () => Promise<void>;
  createMap: () => Promise<void>;
  selectMap: (mapId: string) => Promise<void>;
  removeActiveMap: () => Promise<void>;
  restoreMap: (mapId: string) => Promise<void>;
  saveActiveMap: (mapId: string) => Promise<void>;
  toRecord: () => MindMapRecord | null;
};

function summarize(map: MindMapRecord): MindMapSummary {
  return {
    id: map.id,
    title: map.title,
    createdAt: map.createdAt,
    updatedAt: map.updatedAt,
    deletedAt: map.deletedAt,
  };
}

export function createMapFileActions(
  set: StoreApi<MindMapState>["setState"],
  get: StoreApi<MindMapState>["getState"],
  readRecordState: (map: MindMapRecord) => Partial<MindMapState>,
): MapFileActions {
  let mapOperations = Promise.resolve();

  function runMapOperation(operation: () => Promise<void>) {
    mapOperations = mapOperations.then(operation).catch((error: unknown) => {
      set({ saveState: "error" });
      console.error("Mind map operation failed", error);
    });
    return mapOperations;
  }

  async function flushActiveMap() {
    for (;;) {
      const state = get();
      if (state.dirtyRevision === state.savedRevision) return;

      const record = state.toRecord();
      if (!record) return;

      set({ saveState: "saving" });
      await putMap(record);
      set((current) => ({
        savedRevision: state.dirtyRevision,
        saveState: current.dirtyRevision === state.dirtyRevision ? "saved" : "idle",
      }));
    }
  }

  return {
    loadMaps: async () => {
      set({ isLoading: true });
      const cutoff = new Date(
        Date.now() - TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString();
      await deleteExpiredMaps(cutoff);
      const summaries = await listMapSummaries();
      const trashMaps = await listDeletedMapSummaries();

      if (summaries.length === 0) {
        const map = createEmptyMap("First mind map");
        await putMap(map);
        set({
          maps: [summarize(map)],
          trashMaps,
          ...readRecordState(map),
          isLoading: false,
          isHydrated: true,
          saveState: "saved",
          dirtyRevision: 0,
          savedRevision: 0,
          history: [],
        });
        return;
      }

      const firstMap = await getMap(summaries[0].id);
      if (!firstMap) {
        set({ maps: summaries, trashMaps, isLoading: false, isHydrated: true });
        return;
      }

      set({
        maps: summaries,
        trashMaps,
        ...readRecordState(firstMap),
        isLoading: false,
        isHydrated: true,
        saveState: "saved",
        dirtyRevision: 0,
        savedRevision: 0,
        history: [],
      });
    },

    refreshMapLists: async () => {
      const [maps, trashMaps] = await Promise.all([
        listMapSummaries(),
        listDeletedMapSummaries(),
      ]);
      set({ maps, trashMaps });
    },

    createMap: () => runMapOperation(async () => {
      await flushActiveMap();
      const map = createEmptyMap(`Mind map ${get().maps.length + 1}`);
      await putMap(map);
      set((state) => ({ maps: [summarize(map), ...state.maps] }));
      await flushActiveMap();
      set({
        ...readRecordState(map),
        saveState: "saved",
        dirtyRevision: 0,
        savedRevision: 0,
        history: [],
      });
    }),

    selectMap: (mapId) => runMapOperation(async () => {
      if (mapId === get().activeMapId) return;
      const map = await getMap(mapId);
      if (!map || map.deletedAt) return;
      await flushActiveMap();

      set({
        ...readRecordState(map),
        saveState: "saved",
        dirtyRevision: 0,
        savedRevision: 0,
        history: [],
      });
    }),

    removeActiveMap: () => {
      const requestedMapId = get().activeMapId;
      return runMapOperation(async () => {
        const state = get();
        const { activeMapId, maps } = state;
        if (!activeMapId || activeMapId !== requestedMapId) return;

        const record = state.toRecord();
        if (!record) return;

        const deletedRecord = {
          ...record,
          deletedAt: nowIso(),
          history: state.history,
        };
        await putMap(deletedRecord);
        const remaining = maps.filter((map) => map.id !== activeMapId);
        const trashMaps = await listDeletedMapSummaries();

        if (remaining.length === 0) {
          const replacement = createEmptyMap("First mind map");
          await putMap(replacement);
          set({
            maps: [summarize(replacement)],
            trashMaps,
            ...readRecordState(replacement),
            saveState: "saved",
            dirtyRevision: 0,
            savedRevision: 0,
            history: [],
          });
          return;
        }

        const nextMap = await getMap(remaining[0].id);
        set({
          maps: remaining,
          trashMaps,
          ...(nextMap ? readRecordState(nextMap) : {}),
          saveState: "saved",
          dirtyRevision: 0,
          savedRevision: 0,
          history: [],
        });
      });
    },

    restoreMap: (mapId) => runMapOperation(async () => {
      const map = await getMap(mapId);
      if (!map || !map.deletedAt) return;
      await flushActiveMap();

      const restoredMap = {
        ...map,
        deletedAt: null,
        updatedAt: nowIso(),
      };
      await putMap(restoredMap);

      const maps = await listMapSummaries();
      const trashMaps = await listDeletedMapSummaries();

      set({
        maps,
        trashMaps,
      });
      await flushActiveMap();
      set({
        ...readRecordState(restoredMap),
        saveState: "saved",
        dirtyRevision: 0,
        savedRevision: 0,
        history: restoredMap.history ?? [],
      });
    }),

    saveActiveMap: (mapId) => runMapOperation(async () => {
      if (mapId === get().activeMapId) await flushActiveMap();
    }),

    toRecord: () => {
      const state = get();
      if (!state.activeMapId) return null;

      const existing = state.maps.find((map) => map.id === state.activeMapId);
      const timestamp = nowIso();

      return {
        id: state.activeMapId,
        title: state.title.trim() || "Untitled map",
        nodes: state.nodes,
        edges: state.edges,
        viewport: state.viewport,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        history: state.history,
      };
    },
  };
}
