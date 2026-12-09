import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  useReactFlow,
  type NodeTypes,
  type OnSelectionChangeParams,
  type Viewport,
} from "@xyflow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMindMapStore } from "../../store/mindMapStore";
import { MindNode } from "./MindNode";
import type { MindNode as MindNodeType } from "../../types/mindMap";

const nodeTypes: NodeTypes = {
  mindNode: MindNode,
};

const MIN_CANVAS_ZOOM = 0.5;
const MAX_CANVAS_ZOOM = 2;
const PINCH_SENSITIVITY = 0.025;
const MIN_PINCH_EXPANSION_START = Math.log(1.025);
const PINCH_IDLE_MS = 160;
const DEFAULT_NODE_WIDTH = 112;
const DEFAULT_NODE_HEIGHT = 42;
const REVEAL_MARGIN = {
  bottom: 56,
  left: 48,
  right: 56,
  top: 88,
};

function hasMapContent(nodes: MindNodeType[]) {
  return nodes.length > 1 || nodes.some((node) => node.data.text.trim() !== "");
}

function getRevealOffset(
  node: MindNodeType,
  viewport: Viewport,
  canvas: DOMRect,
) {
  const width =
    node.measured?.width ?? node.width ?? node.data.width ?? DEFAULT_NODE_WIDTH;
  const height =
    node.measured?.height ??
    node.height ??
    node.data.height ??
    DEFAULT_NODE_HEIGHT;
  const nodeBounds = {
    bottom: (node.position.y + height) * viewport.zoom + viewport.y,
    left: node.position.x * viewport.zoom + viewport.x,
    right: (node.position.x + width) * viewport.zoom + viewport.x,
    top: node.position.y * viewport.zoom + viewport.y,
  };
  const visible = {
    bottom: canvas.height - REVEAL_MARGIN.bottom,
    left: REVEAL_MARGIN.left,
    right: canvas.width - REVEAL_MARGIN.right,
    top: REVEAL_MARGIN.top,
  };

  return {
    x:
      nodeBounds.left < visible.left
        ? visible.left - nodeBounds.left
        : Math.min(0, visible.right - nodeBounds.right),
    y:
      nodeBounds.top < visible.top
        ? visible.top - nodeBounds.top
        : Math.min(0, visible.bottom - nodeBounds.bottom),
  };
}

export function MindMapCanvas() {
  const canvasRef = useRef<HTMLElement | null>(null);
  const [gestureEvents, setGestureEvents] = useState({ outward: 0, inward: 0, last: 0 });
  useEffect(() => {
    function recordGesture(event: WheelEvent) {
      if (!event.ctrlKey || event.deltaY === 0) return;
      setGestureEvents((events) => ({
        outward: events.outward + (event.deltaY < 0 ? 1 : 0),
        inward: events.inward + (event.deltaY > 0 ? 1 : 0),
        last: event.deltaY,
      }));
    }
    window.addEventListener("wheel", recordGesture, { capture: true, passive: true });
    return () => window.removeEventListener("wheel", recordGesture, true);
  }, []);
  const dragFocusTimeout = useRef<number | undefined>(undefined);
  const pinchInProgress = useRef(false);
  const nodes = useMindMapStore((state) => state.nodes);
  const edges = useMindMapStore((state) => state.edges);
  const onNodesChange = useMindMapStore((state) => state.onNodesChange);
  const onEdgesChange = useMindMapStore((state) => state.onEdgesChange);
  const onConnect = useMindMapStore((state) => state.onConnect);
  const saveViewport = useMindMapStore((state) => state.setViewport);
  const setSelection = useMindMapStore((state) => state.setSelection);
  const setCanvasInsertionPoint = useMindMapStore(
    (state) => state.setCanvasInsertionPoint,
  );
  const focusMovedNode = useMindMapStore((state) => state.focusMovedNode);
  const revealNodeId = useMindMapStore((state) => state.revealNodeId);
  const clearRevealNode = useMindMapStore((state) => state.clearRevealNode);
  const activeMapId = useMindMapStore((state) => state.activeMapId);
  const {
    fitView,
    getViewport,
    screenToFlowPosition,
    setViewport: setFlowViewport,
  } = useReactFlow();
  const fitViewRef = useRef(fitView);
  const nodesRef = useRef(nodes);

  useEffect(() => () => window.clearTimeout(dragFocusTimeout.current), [activeMapId]);

  useEffect(() => {
    fitViewRef.current = fitView;
  }, [fitView]);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let nextViewport: Viewport | undefined;
    let frameId: number | undefined;
    let endTimer: number | undefined;

    function applyViewport() {
      frameId = undefined;
      if (nextViewport) void setFlowViewport(nextViewport);
    }

    function onPinch(event: WheelEvent) {
      // Chromium sends trackpad pinch as a Control-modified wheel event.
      if (!event.ctrlKey || event.deltaY === 0 || !canvas) return;

      event.preventDefault();
      event.stopPropagation();

      const bounds = canvas.getBoundingClientRect();
      const current = nextViewport ?? getViewport();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
      const change = -event.deltaY * unit * PINCH_SENSITIVITY;
      // Make the first reported outward motion visible without accelerating inward motion.
      const exponent = !nextViewport && change > 0
        ? Math.max(change, MIN_PINCH_EXPANSION_START)
        : change;
      const zoom = Math.max(
        MIN_CANVAS_ZOOM,
        Math.min(MAX_CANVAS_ZOOM, current.zoom * Math.exp(exponent)),
      );
      const ratio = zoom / current.zoom;
      const x = event.clientX - bounds.left;
      const y = event.clientY - bounds.top;

      pinchInProgress.current = true;
      nextViewport = {
        x: x - (x - current.x) * ratio,
        y: y - (y - current.y) * ratio,
        zoom,
      };

      if (frameId === undefined) frameId = window.requestAnimationFrame(applyViewport);
      window.clearTimeout(endTimer);
      endTimer = window.setTimeout(() => {
        if (frameId !== undefined) {
          window.cancelAnimationFrame(frameId);
          applyViewport();
        }
        if (nextViewport) saveViewport(nextViewport);
        nextViewport = undefined;
        pinchInProgress.current = false;
      }, PINCH_IDLE_MS);
    }

    canvas.addEventListener("wheel", onPinch, { capture: true, passive: false });
    return () => {
      canvas.removeEventListener("wheel", onPinch, true);
      if (frameId !== undefined) window.cancelAnimationFrame(frameId);
      window.clearTimeout(endTimer);
      pinchInProgress.current = false;
    };
  }, [activeMapId, getViewport, saveViewport, setFlowViewport]);

  const selectionHandler = useMemo(
    () =>
      ({ nodes: selectedNodes, edges: selectedEdges }: OnSelectionChangeParams) => {
        setSelection(
          selectedNodes.map((node) => node.id),
          selectedEdges.map((edge) => edge.id),
        );
      },
    [setSelection],
  );

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      const hasContent = hasMapContent(nodesRef.current);

      void fitViewRef.current({
        duration: 260,
        maxZoom: hasContent ? 1.18 : 0.9,
        minZoom: 0.2,
        padding: hasContent ? 0.03 : 0.22,
      });
    }, 80);

    return () => window.clearTimeout(timeoutId);
  }, [activeMapId]);

  useEffect(() => {
    if (!revealNodeId) return;

    const timeoutId = window.setTimeout(() => {
      const node = useMindMapStore.getState().nodes.find((item) => item.id === revealNodeId);
      const canvas = canvasRef.current;
      if (!node || !canvas) {
        clearRevealNode();
        return;
      }

      const viewport = getViewport();
      const bounds = canvas.getBoundingClientRect();
      const offset = getRevealOffset(node, viewport, bounds);

      if (offset.x !== 0 || offset.y !== 0) {
        void setFlowViewport(
          {
            x: viewport.x + offset.x,
            y: viewport.y + offset.y,
            zoom: viewport.zoom,
          },
          { duration: 180 },
        );
      }

      clearRevealNode();
    }, 80);

    return () => window.clearTimeout(timeoutId);
  }, [
    clearRevealNode,
    getViewport,
    revealNodeId,
    setFlowViewport,
  ]);

  return (
    <section className="h-full min-h-0 min-w-0 bg-slate-50" ref={canvasRef}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={(_, node) => {
          window.clearTimeout(dragFocusTimeout.current);
          // React Flow can focus the node wrapper as it completes the drag.
          dragFocusTimeout.current = window.setTimeout(() => {
            if (useMindMapStore.getState().activeMapId === activeMapId) {
              focusMovedNode(node.id);
            }
          }, 120);
        }}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onMoveEnd={(_, nextViewport) => {
          if (!pinchInProgress.current) saveViewport(nextViewport);
        }}
        onPaneClick={(event) =>
          setCanvasInsertionPoint(
            screenToFlowPosition({ x: event.clientX, y: event.clientY }),
          )
        }
        onSelectionChange={selectionHandler}
        autoPanOnNodeFocus={false}
        deleteKeyCode={["Backspace", "Delete"]}
        defaultEdgeOptions={{ type: "smoothstep", interactionWidth: 18 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          color="#d9e1ef"
          gap={24}
          size={1}
          variant={BackgroundVariant.Dots}
        />
        <Controls className="!border !border-slate-200 !shadow-panel" />
      </ReactFlow>
      <output className="pointer-events-none absolute bottom-4 right-4 z-20 rounded-md bg-slate-900 px-3 py-2 text-sm text-white">
        Outward {gestureEvents.outward} · Inward {gestureEvents.inward} · Last {gestureEvents.last.toFixed(3)}
      </output>
    </section>
  );
}
