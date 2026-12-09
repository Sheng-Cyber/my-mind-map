import { useEffect, useState, type DragEvent } from "react";
import { MindMapCanvas } from "./components/canvas/MindMapCanvas";
import { LeftSidebar } from "./components/layout/LeftSidebar";
import { TopToolbar } from "./components/layout/TopToolbar";
import { useAutoSave } from "./hooks/useAutoSave";
import { importMaps } from "./lib/mindMapBackup";
import { useMindMapStore } from "./store/mindMapStore";

function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;

  return (
    target.isContentEditable ||
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT"
  );
}

export default function App() {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const selectMap = useMindMapStore((state) => state.selectMap);
  const refreshMapLists = useMindMapStore((state) => state.refreshMapLists);
  const loadMaps = useMindMapStore((state) => state.loadMaps);
  const isLoading = useMindMapStore((state) => state.isLoading);
  const focusInitialNode = useMindMapStore((state) => state.focusInitialNode);
  const refocusSelectedNode = useMindMapStore((state) => state.refocusSelectedNode);
  const pendingNodePosition = useMindMapStore((state) => state.pendingNodePosition);
  const addNode = useMindMapStore((state) => state.addNode);
  const selectNodeByDirection = useMindMapStore(
    (state) => state.selectNodeByDirection,
  );
  const undo = useMindMapStore((state) => state.undo);

  useAutoSave();

  useEffect(() => {
    void loadMaps();
  }, [loadMaps]);

  useEffect(() => {
    if (isLoading) return;

    const timeoutId = window.setTimeout(focusInitialNode, 120);
    return () => window.clearTimeout(timeoutId);
  }, [focusInitialNode, isLoading]);

  function allowFileDrop(event: DragEvent<HTMLElement>) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  async function importDroppedFiles(event: DragEvent<HTMLElement>) {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();

    setImportStatus("Importing…");
    let imported = 0;
    let openMapId: string | undefined;
    const failures: string[] = [];
    for (const file of files) {
      try {
        const result = await importMaps(file);
        imported += result.count;
        openMapId ??= result.openMapId;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Import failed.";
        failures.push(`${file.name} — ${reason}`);
      }
    }

    if (imported > 0) {
      try {
        await refreshMapLists();
        if (openMapId) {
          await selectMap(openMapId);
          if (useMindMapStore.getState().activeMapId !== openMapId) {
            failures.push("Could not open the imported map. Your current map is still open.");
          } else if (isSidebarOpen) {
            closeSidebar();
          }
        }
      } catch {
        failures.push("Could not refresh the map list. Reopen the workspace to see the imported maps.");
      }
    }
    const summary = imported === 1 ? "1 map imported." : `${imported} maps imported.`;
    setImportStatus([summary, ...failures].join(" "));
  }

  function closeSidebar() {
    setIsSidebarOpen(false);
    window.setTimeout(refocusSelectedNode, 80);
  }

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      }
      if (
        (event.key === "Enter" || event.key === "Tab") &&
        pendingNodePosition &&
        !isEditableTarget(event.target)
      ) {
        event.preventDefault();
        addNode();
      }
      if (
        event.key === "ArrowUp" ||
        event.key === "ArrowDown" ||
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight"
      ) {
        event.preventDefault();
        const direction = event.key.replace("Arrow", "").toLowerCase() as
          | "up"
          | "down"
          | "left"
          | "right";
        selectNodeByDirection(direction);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [addNode, pendingNodePosition, selectNodeByDirection, undo]);

  if (isLoading) {
    return (
      <main className="flex h-screen items-center justify-center bg-slate-50 text-sm font-medium text-slate-600">
        Loading mind maps...
      </main>
    );
  }

  return (
    <main
      className="relative h-screen overflow-hidden bg-slate-50 text-slate-900"
      onDragOverCapture={allowFileDrop}
      onDropCapture={(event) => void importDroppedFiles(event)}
    >
      <MindMapCanvas />
      {importStatus && (
        <div className="absolute bottom-4 left-1/2 z-20 flex max-w-[75%] -translate-x-1/2 items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm shadow-panel">
          <p role="status" className="max-h-32 overflow-auto break-words">{importStatus}</p>
          <button
            aria-label="Dismiss import message"
            className="shrink-0 rounded px-2 text-slate-500 hover:bg-slate-100"
            onClick={() => setImportStatus("")}
            type="button"
          >
            ×
          </button>
        </div>
      )}
      <TopToolbar onToggleSidebar={() => setIsSidebarOpen(true)} />
      <LeftSidebar
        isOpen={isSidebarOpen}
        onClose={closeSidebar}
      />
    </main>
  );
}
