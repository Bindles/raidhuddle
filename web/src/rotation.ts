/**
 * Raid rotation data: validation, freshness, and a network-first load with two
 * offline fallbacks (saved copy, then the copy bundled in the build).
 *
 * Times in the file have no timezone suffix on purpose. `Date.parse` reads them
 * as device-local wall-clock time, which matches how raid rotations change
 * (06:00 local time) far better than a fixed UTC instant.
 */
import bundledJson from "../../data/rotations.json";

export interface RotationEntry {
  speciesId: string;
  tier: number;
  label: string;
  start: string;
  end: string;
  tag?: string;
}

export interface RotationData {
  source: string;
  sourceName?: string;
  sourceUrl?: string;
  note?: string;
  updated: string;
  entries: RotationEntry[];
}

export interface RaidRow {
  entry: RotationEntry;
  start: number;
  end: number;
  live: boolean;
  speciesIdx: number;
}

export interface RotationState {
  data: RotationData;
  origin: "bundled" | "network" | "cache";
}

const CACHE_KEY = "raidhuddle:rotation";
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIERS = new Set([1, 3, 5]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validYmd(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const probe = new Date(y, mo - 1, d);
  return probe.getFullYear() === y && probe.getMonth() === mo - 1 && probe.getDate() === d;
}

function requireString(v: unknown, where: string): string {
  if (typeof v !== "string" || v.trim() === "") {
    throw new Error(`rotation: ${where} must be a non-empty string`);
  }
  return v;
}

function optionalString(v: unknown, where: string): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "string" || v.trim() === "") {
    throw new Error(`rotation: ${where} must be a non-empty string when present`);
  }
  return v;
}

function parseEntry(value: unknown, index: number): RotationEntry {
  const where = `entries[${index}]`;
  if (!isRecord(value)) throw new Error(`rotation: ${where} must be an object`);
  const speciesId = requireString(value.speciesId, `${where}.speciesId`);
  const label = requireString(value.label, `${where}.label`);
  if (typeof value.tier !== "number" || !Number.isInteger(value.tier) || !TIERS.has(value.tier)) {
    throw new Error(`rotation: ${where}.tier must be 1, 3 or 5`);
  }
  const start = requireString(value.start, `${where}.start`);
  const end = requireString(value.end, `${where}.end`);
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs)) throw new Error(`rotation: ${where}.start is not a valid date`);
  if (!Number.isFinite(endMs)) throw new Error(`rotation: ${where}.end is not a valid date`);
  if (endMs <= startMs) throw new Error(`rotation: ${where} ends before it starts`);
  const tag = optionalString(value.tag, `${where}.tag`);
  const entry: RotationEntry = { speciesId, tier: value.tier, label, start, end };
  if (tag !== undefined) entry.tag = tag;
  return entry;
}

/** Validates an unknown JSON value and returns a clean copy. Throws on bad shape. */
export function parseRotation(value: unknown): RotationData {
  if (!isRecord(value)) throw new Error("rotation: root must be an object");
  const source = requireString(value.source, "source");
  const updated = requireString(value.updated, "updated");
  if (!validYmd(updated)) throw new Error("rotation: updated must be YYYY-MM-DD");
  const sourceName = optionalString(value.sourceName, "sourceName");
  const sourceUrl = optionalString(value.sourceUrl, "sourceUrl");
  const note = optionalString(value.note, "note");
  if (!Array.isArray(value.entries) || value.entries.length === 0) {
    throw new Error("rotation: entries must be a non-empty array");
  }
  const entries = value.entries.map((entry, i) => parseEntry(entry, i));
  const data: RotationData = { source, updated, entries };
  if (sourceName !== undefined) data.sourceName = sourceName;
  if (sourceUrl !== undefined) data.sourceUrl = sourceUrl;
  if (note !== undefined) data.note = note;
  return data;
}

const BUNDLED: RotationData = parseRotation(bundledJson);

type RotationCache = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): RotationCache | undefined {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* storage blocked (private mode or sandbox) */
  }
  return undefined;
}

function readSaved(store: RotationCache | undefined): RotationData | null {
  if (!store) return null;
  try {
    const raw = store.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    return parseRotation(parsed.data);
  } catch {
    return null;
  }
}

function save(store: RotationCache | undefined, data: RotationData): void {
  if (!store) return;
  try {
    store.setItem(CACHE_KEY, JSON.stringify({ data, fetchedAt: Date.now() }));
  } catch {
    /* quota or private mode: the cached copy is optional */
  }
}

/**
 * Bundled copy first. Then network, which wins and is saved; then the saved
 * copy; then the bundled copy. Never throws, never blocks the app on a bad
 * response: raid data must not be able to break boot.
 */
export async function loadRotation(
  fetchImpl?: typeof fetch,
  storage?: RotationCache,
): Promise<RotationState> {
  const store = storage ?? defaultStorage();
  const doFetch = fetchImpl ?? (typeof fetch !== "undefined" ? fetch : undefined);

  if (doFetch) {
    try {
      const res = await doFetch("/rotations.json", { cache: "no-store" });
      if (res && res.ok) {
        const json: unknown = await res.json();
        const data = parseRotation(json);
        save(store, data);
        return { data, origin: "network" };
      }
    } catch {
      /* offline, bad JSON or invalid shape: use the fallbacks below */
    }
  }

  const saved = readSaved(store);
  if (saved) return { data: saved, origin: "cache" };
  return { data: BUNDLED, origin: "bundled" };
}

/** Age of the snapshot in whole days, measured from local midnight of `updated`. */
export function freshness(
  data: RotationData,
  now: number,
): { ageDays: number; label: string; stale: boolean } {
  const parts = data.updated.split("-").map(Number);
  const start = new Date(parts[0] ?? 0, (parts[1] ?? 1) - 1, parts[2] ?? 1).getTime();
  if (!Number.isFinite(start)) {
    return { ageDays: Number.POSITIVE_INFINITY, label: "Updated date unknown", stale: true };
  }
  const ageDays = Math.max(0, Math.floor((now - start) / 86_400_000));
  const label =
    ageDays === 0 ? "Updated today" : ageDays === 1 ? "Updated 1 day ago" : `Updated ${ageDays} days ago`;
  return { ageDays, label, stale: ageDays > 7 };
}

/** Exact species id match first, then the first id that starts with it. */
export function speciesResolver(
  entries: ReadonlyArray<{ i: number; id: string }>,
): (speciesId: string) => number {
  return (speciesId) => {
    const exact = entries.find((e) => e.id === speciesId);
    if (exact) return exact.i;
    const prefix = entries.find((e) => e.id.startsWith(speciesId));
    return prefix ? prefix.i : -1;
  };
}

/** Rows for the Raids view: live events first, then by start time ascending. */
export function raidRows(
  data: RotationData,
  now: number,
  resolve: (speciesId: string) => number,
): RaidRow[] {
  return data.entries
    .map((entry) => {
      const start = Date.parse(entry.start);
      const end = Date.parse(entry.end);
      return {
        entry,
        start,
        end,
        live: now >= start && now <= end,
        speciesIdx: resolve(entry.speciesId),
      };
    })
    .sort((a, b) => Number(b.live) - Number(a.live) || a.start - b.start);
}
