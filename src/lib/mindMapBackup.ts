import { db, getMap } from "../db/mindMapDb";
import type { HistorySnapshot, MindMapRecord } from "../types/mindMap";
import { createId } from "./id";

const format = "my-mindmap";

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isSnapshot(value: unknown): value is HistorySnapshot {
  if (!isObject(value) || typeof value.title !== "string") return false;
  const { nodes, edges, viewport } = value;
  if (!isObject(viewport) || !isNumber(viewport.x) || !isNumber(viewport.y) ||
      !isNumber(viewport.zoom) || viewport.zoom <= 0) return false;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return false;

  const nodeIds = new Set<string>();
  for (const node of nodes) {
    if (!isObject(node) || typeof node.id !== "string" || nodeIds.has(node.id) ||
        node.type !== "mindNode" || !isObject(node.data) ||
        typeof node.data.text !== "string" || !isObject(node.position) ||
        !isNumber(node.position.x) || !isNumber(node.position.y)) return false;
    const { width, height } = node.data;
    if ((width !== undefined && !isNumber(width)) ||
        (height !== undefined && !isNumber(height))) return false;
    nodeIds.add(node.id);
  }

  const edgeIds = new Set<string>();
  for (const edge of edges) {
    if (!isObject(edge) || typeof edge.id !== "string" || edgeIds.has(edge.id) ||
        typeof edge.source !== "string" || !nodeIds.has(edge.source) ||
        typeof edge.target !== "string" || !nodeIds.has(edge.target)) return false;
    edgeIds.add(edge.id);
  }
  return true;
}

function isMap(value: unknown): value is MindMapRecord {
  if (!isObject(value)) return false;
  const { id, createdAt, updatedAt, deletedAt, history } = value;
  return typeof id === "string" && isDate(createdAt) && isDate(updatedAt) &&
    (deletedAt == null || isDate(deletedAt)) &&
    (history === undefined || (Array.isArray(history) && history.every(isSnapshot))) &&
    isSnapshot(value);
}

export async function exportMaps(current: MindMapRecord | null, mapId?: string) {
  const records = mapId
    ? [current?.id === mapId ? current : await getMap(mapId)]
    : await db.maps.toArray();
  const maps = new Map<string, MindMapRecord>();
  for (const record of records) {
    if (record) maps.set(record.id, record);
  }
  if (!mapId && current) maps.set(current.id, current);
  if (maps.size === 0) throw new Error("No maps to export.");

  const date = new Date().toISOString().slice(0, 10);
  const title = mapId ? maps.get(mapId)?.title : "mind-maps";
  const filename = (title || "mind-map").replace(/[^\p{L}\p{N} _-]/gu, "_").slice(0, 80);
  const backup = { format, version: 1, maps: [...maps.values()] };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], {
    type: "application/json",
  }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${filename}-${date}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importMaps(file: File) {
  let backup: unknown;
  try {
    backup = JSON.parse(await file.text());
  } catch {
    throw new Error("This file is not valid JSON.");
  }

  if (!isObject(backup) || backup.format !== format || backup.version !== 1 ||
      !Array.isArray(backup.maps) || backup.maps.length === 0 || !backup.maps.every(isMap)) {
    throw new Error("This file is not a valid Mind Maps backup.");
  }

  const maps = backup.maps.map((map) => ({ ...map, id: createId("map") }));
  await db.transaction("rw", db.maps, () => db.maps.bulkAdd(maps));
  const newestActiveMap = maps
    .filter((map) => !map.deletedAt)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  return { count: maps.length, openMapId: newestActiveMap?.id };
}
