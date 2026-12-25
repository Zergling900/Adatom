import type { Entry } from "./project.ts";

export type GridPosition = {
  x: number;
  y: number;
  mode: boolean;
  page: number;
  selection?: [number, number];
  top: number;
  left: number;
};
export type PreviewPosition = {
  grids: Map<string, GridPosition>;
  raw?: boolean;
  sheet?: number;
  pdf?: { page: number; zoom: number; top: number; left: number };
};

// Session-only. Key by metadata to invalidate after sync. No original bytes,
// file paths or positions are serialized into preferences or the library.
export const previewKey = (e: Entry) =>
  [e.path, e.kind, e.size, e.stamp].join("\n");
export class PreviewCache {
  private pending = new Map<string, Promise<ArrayBuffer>>();
  private buffers = new Map<string, ArrayBuffer>();
  private positions = new Map<string, PreviewPosition>();
  private total = 0;
  private readonly limit: number;
  constructor(limit = 64 * 1024 * 1024) {
    this.limit = limit;
  }
  position(e: Entry) {
    const key = previewKey(e);
    const record: PreviewPosition = this.positions.get(key) ?? {
      grids: new Map(),
    };
    this.positions.delete(key);
    this.positions.set(key, record);
    while (this.positions.size > 64)
      this.positions.delete(this.positions.keys().next().value!);
    return record;
  }
  load(e: Entry, fetch: () => Promise<ArrayBuffer>): Promise<ArrayBuffer> {
    const key = previewKey(e);
    const cached = this.buffers.get(key);
    if (cached) {
      this.buffers.delete(key);
      this.buffers.set(key, cached);
      return Promise.resolve(cached);
    }
    const pending = this.pending.get(key);
    if (pending) return pending;
    const task = fetch()
      .then((bytes) => {
        if (bytes.byteLength <= this.limit && this.pending.get(key) === task) {
          this.buffers.set(key, bytes);
          this.total += bytes.byteLength;
          while (this.buffers.size > 8 || this.total > this.limit) {
            const first = this.buffers.keys().next().value!;
            this.total -= this.buffers.get(first)!.byteLength;
            this.buffers.delete(first);
          }
        }
        return bytes;
      })
      .finally(() => {
        if (this.pending.get(key) === task) this.pending.delete(key);
      });
    this.pending.set(key, task);
    return task;
  }
  // Called after a metadata refresh, and on project changes.
  retain(entries: Entry[]) {
    const current = new Set(entries.map(previewKey));
    for (const [key, data] of this.buffers)
      if (!current.has(key)) {
        this.buffers.delete(key);
        this.total -= data.byteLength;
      }
    for (const map of [this.pending, this.positions])
      for (const key of map.keys()) if (!current.has(key)) map.delete(key);
  }
}
