/**
 * Narrow checks for the rotation module. No test framework: run with
 * `bun pipeline/checks/rotation.ts`, exit 0 means every check passed.
 */
import bundledJson from "../../data/rotations.json";
import {
  freshness,
  loadRotation,
  parseRotation,
  raidRows,
  speciesResolver,
  type RotationData,
} from "../../web/src/rotation";

let checks = 0;
const failures: string[] = [];

function ok(cond: boolean, message: string): void {
  checks++;
  if (!cond) failures.push(message);
}

function throws(fn: () => unknown, message: string): void {
  let threw = false;
  try {
    fn();
  } catch {
    threw = true;
  }
  ok(threw, message);
}

function throwsAsync(fn: () => Promise<unknown>, message: string): Promise<void> {
  return fn().then(
    () => ok(false, message),
    () => ok(true, message),
  );
}

const at = (y: number, mo: number, d: number, h = 12): number => new Date(y, mo - 1, d, h).getTime();

const sample: RotationData = {
  source: "test",
  updated: "2026-12-15",
  entries: [
    { speciesId: "past", tier: 5, label: "Past", start: "2026-12-14T06:00:00", end: "2026-12-15T10:00:00" },
    { speciesId: "live_b", tier: 5, label: "Live B", start: "2026-12-15T06:00:00", end: "2026-12-15T22:00:00" },
    { speciesId: "live_a", tier: 5, label: "Live A", start: "2026-12-14T06:00:00", end: "2026-12-16T06:00:00" },
    { speciesId: "future", tier: 5, label: "Future", start: "2026-12-16T06:00:00", end: "2026-12-22T22:00:00" },
  ],
};

// ---- parseRotation ------------------------------------------------------
const bundled = parseRotation(bundledJson);
ok(bundled.source === "community", "bundled source is community");
ok(bundled.entries.length > 0, "bundled has entries");
for (const entry of bundled.entries) {
  ok(["Mega", "Shadow", "Raid Day"].includes(entry.tag ?? "") || entry.tag === undefined, `tag valid on ${entry.speciesId}`);
}
const cleaned = parseRotation({
  source: "s",
  updated: "2026-12-15",
  entries: [{ speciesId: "x", tier: 1, label: "X", start: "2026-12-15T06:00:00", end: "2026-12-16T06:00:00" }],
});
ok(cleaned.sourceName === undefined && cleaned.entries[0]?.tag === undefined, "optional fields stay absent");

const validEntry = { speciesId: "x", tier: 5, label: "X", start: "2026-12-15T06:00:00", end: "2026-12-16T06:00:00" };
throws(() => parseRotation(null), "rejects null root");
throws(() => parseRotation([]), "rejects array root");
throws(() => parseRotation({ updated: "2026-12-15", entries: [validEntry] }), "rejects missing source");
throws(() => parseRotation({ source: "s", updated: "15/12/2026", entries: [validEntry] }), "rejects bad updated format");
throws(() => parseRotation({ source: "s", updated: "2026-02-30", entries: [validEntry] }), "rejects impossible updated date");
throws(() => parseRotation({ source: "s", updated: "2026-12-15", entries: [] }), "rejects empty entries");
throws(() => parseRotation({ source: "s", updated: "2026-12-15" }), "rejects missing entries");
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, tier: 2 }] }),
  "rejects tier 2",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, tier: 4 }] }),
  "rejects tier 4",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, end: validEntry.start }] }),
  "rejects end equal to start",
);
throws(
  () =>
    parseRotation({
      source: "s",
      updated: "2026-12-15",
      entries: [{ ...validEntry, start: "2026-12-17T06:00:00", end: "2026-12-16T06:00:00" }],
    }),
  "rejects end before start",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, start: "nope" }] }),
  "rejects bad start date",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, speciesId: "" }] }),
  "rejects empty speciesId",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, label: "" }] }),
  "rejects empty label",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, tag: 42 }] }),
  "rejects non-string tag",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, tag: "" }] }),
  "rejects empty tag",
);
throws(
  () => parseRotation({ source: "s", updated: "2026-12-15", entries: [null] }),
  "rejects null entry",
);

// ---- freshness ----------------------------------------------------------
const f0 = freshness(bundled, at(2026, 12, 15));
ok(f0.ageDays === 0 && f0.label === "Updated today" && !f0.stale, "fresh today");
const f1 = freshness(bundled, at(2026, 12, 16));
ok(f1.ageDays === 1 && f1.label === "Updated 1 day ago" && !f1.stale, "fresh after 1 day");
const f7 = freshness(bundled, at(2026, 12, 22));
ok(f7.ageDays === 7 && f7.label === "Updated 7 days ago" && !f7.stale, "7 days is not stale");
const f8 = freshness(bundled, at(2026, 12, 23));
ok(f8.ageDays === 8 && f8.label === "Updated 8 days ago" && f8.stale, "8 days is stale");
const fBefore = freshness(bundled, at(2026, 12, 1));
ok(fBefore.ageDays === 0 && !fBefore.stale, "clock before updated clamps to 0");

// ---- raidRows + resolver ------------------------------------------------
const ids = new Map([
  ["past", 1],
  ["live_b", 2],
  ["live_a", 3],
  ["future", 4],
]);
const now = at(2026, 12, 15);
const rows = raidRows(sample, now, (id) => ids.get(id) ?? -1);
ok(rows.length === 4, "raidRows keeps every entry");
ok(
  rows.map((r) => r.entry.speciesId).join(",") === "live_a,live_b,past,future",
  `raidRows live first then start ascending (got ${rows.map((r) => r.entry.speciesId).join(",")})`,
);
ok(rows.filter((r) => r.live).length === 2, "exactly two live rows");
ok(rows[0]?.speciesIdx === 3 && rows[1]?.speciesIdx === 2, "resolved indices kept");
const unknownRows = raidRows(sample, now, () => -1);
ok(unknownRows.every((r) => r.speciesIdx === -1), "unknown species resolves to -1");
const startMs = Date.parse(sample.entries[1]?.start ?? "");
const endMs = Date.parse(sample.entries[1]?.end ?? "");
ok(raidRows(sample, startMs, () => 0).find((r) => r.entry.speciesId === "live_b")?.live === true, "live at exact start");
ok(raidRows(sample, endMs, () => 0).find((r) => r.entry.speciesId === "live_b")?.live === true, "live at exact end");
ok(raidRows(sample, endMs + 1, () => 0).find((r) => r.entry.speciesId === "live_b")?.live === false, "not live after end");

const resolver = speciesResolver([
  { i: 10, id: "ho_oh_shadow" },
  { i: 11, id: "ho_oh" },
  { i: 12, id: "gengar_mega" },
]);
ok(resolver("ho_oh") === 11, "resolver prefers exact match over prefix");
ok(resolver("gengar") === 12, "resolver falls back to prefix match");
ok(resolver("missing") === -1, "resolver returns -1 for unknown id");

// ---- loadRotation fallback chain ----------------------------------------
class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  raw(key: string): string | null {
    return this.getItem(key);
  }
}

const netData: RotationData = {
  source: "network-test",
  sourceName: "Test feed",
  updated: "2026-12-16",
  entries: [
    { speciesId: "ho_oh", tier: 5, label: "Ho-Oh", start: "2026-12-16T06:00:00", end: "2026-12-22T22:00:00" },
  ],
};
const jsonResponse = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { "content-type": "application/json" } });

/** Typed as typeof fetch only for the call shapes loadRotation uses. */
const fakeFetch = (
  impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
): typeof fetch => impl as unknown as typeof fetch;

// Network wins and is saved.
const store1 = new MemoryStorage();
let seenUrl = "";
let seenInit: RequestInit | undefined;
const netOk = await loadRotation(
  fakeFetch(async (input, init) => {
    seenUrl = String(input);
    seenInit = init;
    return jsonResponse(JSON.stringify(netData));
  }),
  store1,
);
ok(netOk.origin === "network" && netOk.data.source === "network-test", "valid network response wins");
ok(seenUrl === "/rotations.json" && seenInit?.cache === "no-store", "fetch uses /rotations.json no-store");
const savedRaw = store1.raw("raidhuddle:rotation");
ok(savedRaw !== null, "network data is saved to cache");
let savedOk = false;
try {
  const saved = JSON.parse(savedRaw ?? "{}") as { data?: unknown; fetchedAt?: unknown };
  savedOk =
    typeof saved.fetchedAt === "number" &&
    parseRotation(saved.data).source === "network-test";
} catch {
  savedOk = false;
}
ok(savedOk, "saved cache holds { data, fetchedAt }");

// Failed network uses the saved cache.
const cacheHit = await loadRotation(
  fakeFetch(async () => {
    throw new Error("offline");
  }),
  store1,
);
ok(cacheHit.origin === "cache" && cacheHit.data.source === "network-test", "offline falls back to saved cache");

// HTTP error uses the saved cache.
const httpError = await loadRotation(
  fakeFetch(async () => jsonResponse("nope", 503)),
  store1,
);
ok(httpError.origin === "cache" && httpError.data.source === "network-test", "HTTP error falls back to cache");

// Invalid JSON uses the saved cache.
const badJson = await loadRotation(
  fakeFetch(async () => new Response("<html>", { status: 200 })),
  store1,
);
ok(badJson.origin === "cache", "non-JSON response falls back to cache");

// Invalid shape uses the saved cache.
const badShape = await loadRotation(
  fakeFetch(async () => jsonResponse(JSON.stringify({ source: "x", updated: "bad", entries: [] }))),
  store1,
);
ok(badShape.origin === "cache", "invalid network shape falls back to cache");

// No cache + failed network = bundled.
const empty = new MemoryStorage();
const bundledFallback = await loadRotation(
  fakeFetch(async () => {
    throw new Error("offline");
  }),
  empty,
);
ok(
  bundledFallback.origin === "bundled" && bundledFallback.data.source === "community" && bundledFallback.data.entries.length === bundled.entries.length,
  "no cache falls back to bundled copy",
);

// Storage that throws on every call must not break loading.
const hostile = {
  getItem(): string | null {
    throw new Error("blocked");
  },
  setItem(): void {
    throw new Error("blocked");
  },
};
const hostileLoad = await loadRotation(
  fakeFetch(async () => {
    throw new Error("offline");
  }),
  hostile,
);
ok(hostileLoad.origin === "bundled", "throwing storage still returns bundled data");
const hostileSave = await loadRotation(fakeFetch(async () => jsonResponse(JSON.stringify(netData))), hostile);
ok(hostileSave.origin === "network", "throwing storage does not lose a good network response");

// Default arguments in a runtime with no localStorage and a failed fetch.
const noStore = await loadRotation(
  fakeFetch(async () => {
    throw new Error("offline");
  }),
);
ok(noStore.origin === "bundled", "default storage absent still falls back to bundled");

// A cache entry with garbage is ignored.
const garbage = new MemoryStorage();
garbage.setItem("raidhuddle:rotation", "{not json");
const garbageLoad = await loadRotation(
  fakeFetch(async () => {
    throw new Error("offline");
  }),
  garbage,
);
ok(garbageLoad.origin === "bundled", "corrupt saved cache is ignored");

// Keep the async throws helper used so typecheck does not drop it.
await throwsAsync(
  async () => {
    parseRotation({ source: "s", updated: "2026-12-15", entries: [{ ...validEntry, tier: 0 }] });
  },
  "async wrapper still sees invalid tier",
);

if (failures.length > 0) {
  console.error(`rotation checks: ${failures.length} FAILED of ${checks}`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`rotation checks: OK (${checks} checks)`);
