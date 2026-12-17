/**
 * M3 room server: static web/dist + small in-memory raid rooms.
 * PORT=8788 bun scripts/room-server.ts (PORT=0 picks a free port).
 * Room rules live in scripts/room-store.ts; this file is HTTP/WebSocket/static
 * transport and stats only. ROOM_STATS=1 enables GET /api/stats locally.
 */
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ServerWebSocket } from "bun";
import { staticFileFor, staticHeaders } from "./static";
import {
  cleanName, cleanParty, createBlocked, createRoom, getRoom, hasPlayer, joinRoom, leaveRoom,
  newConnectionRates, reportMessage, roomSummary, sendChat, setReady, stateFor, sweepRooms,
  type ConnectionRates, type Room,
} from "./room-store";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
// ROOM_DIST points the room server at a copied build (service-worker update check).
const DIST = process.env.ROOM_DIST ? resolve(process.env.ROOM_DIST) : join(ROOT, "web", "dist");
const HOST = "127.0.0.1";
const rawPort = process.env.PORT;
const envPort = Number(rawPort);
const PORT = rawPort !== undefined && rawPort !== "" && Number.isInteger(envPort) && envPort >= 0 ? envPort : 8788;
const STATS_ENABLED = process.env.ROOM_STATS === "1";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const byteLen = (text: string): number => encoder.encode(text).length;

interface WsData {
  /** Set only when the room existed at upgrade time; open() closes bad codes. */
  code?: string;
  name: string;
  party: number[];
  playerId?: string;
  rates: ConnectionRates;
}

const stats = { requests: 0, apiRequests: 0, bytesOut: 0, bytesIn: 0 };
/** Live sockets by player id; the store never sees socket objects. */
const sockets = new Map<string, ServerWebSocket<WsData>>();

function sendRaw(ws: ServerWebSocket<WsData>, text: string): void {
  stats.bytesOut += byteLen(text);
  try {
    ws.send(text);
  } catch {
    /* socket already closing */
  }
}

function sendJson(ws: ServerWebSocket<WsData>, payload: unknown): void {
  sendRaw(ws, JSON.stringify(payload));
}

function broadcastState(room: Room): void {
  for (const playerId of room.players.keys()) {
    const ws = sockets.get(playerId);
    if (ws) sendRaw(ws, stateFor(room, playerId));
  }
}

function broadcastChat(room: Room, message: unknown): void {
  const text = JSON.stringify({ type: "chat", message });
  for (const playerId of room.players.keys()) {
    const ws = sockets.get(playerId);
    if (ws) sendRaw(ws, text);
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  const body = JSON.stringify(data);
  stats.bytesOut += byteLen(body);
  const headers = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  return new Response(body, { status, headers });
}

function serveStatic(url: URL): Response {
  // Resolve inside DIST only; escapes, bad escapes and NUL bytes become a 404.
  const file = staticFileFor(DIST, url.pathname);
  if (!file) return new Response("not found", { status: 404 });
  if (STATS_ENABLED) {
    try {
      stats.bytesOut += statSync(file).size;
    } catch {
      /* ignore size accounting errors */
    }
  }
  return new Response(Bun.file(file), { headers: staticHeaders(file) });
}

const server = Bun.serve<WsData>({
  hostname: HOST,
  port: PORT,
  async fetch(request, srv) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/api/stats") {
      if (STATS_ENABLED && request.method === "GET") {
        // The stats request itself is never counted.
        return new Response(JSON.stringify(stats), {
          headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
        });
      }
      return jsonResponse({ error: "not_found" }, 404);
    }

    stats.requests++;
    // Room API + WebSocket traffic only, so a browser's service-worker update
    // check does not get counted as queue traffic.
    if (path === "/ws" || path.startsWith("/api/rooms")) stats.apiRequests++;

    if (path === "/api/rooms" && request.method === "POST") {
      const now = Date.now();
      const blocked = createBlocked(now);
      if (blocked) return jsonResponse({ error: blocked }, blocked === "rate_limited" ? 429 : 503);
      let body: unknown = {};
      try {
        const text = await request.text();
        stats.bytesIn += byteLen(text);
        if (text.trim() !== "") body = JSON.parse(text);
      } catch {
        return jsonResponse({ error: "bad_json" }, 400);
      }
      if (typeof body !== "object" || body === null || Array.isArray(body)) {
        return jsonResponse({ error: "bad_body" }, 400);
      }
      const created = createRoom(body as { boss?: unknown; size?: unknown }, now);
      if (!created.ok) return jsonResponse({ error: created.error }, created.error === "rate_limited" ? 429 : 503);
      return jsonResponse({ code: created.code }, 201);
    }

    if (path.startsWith("/api/rooms/") && request.method === "GET") {
      let code: string;
      try {
        code = decodeURIComponent(path.slice("/api/rooms/".length)).toUpperCase();
      } catch {
        return jsonResponse({ error: "not_found" }, 404);
      }
      const room = getRoom(code);
      if (!room) return jsonResponse({ error: "not_found" }, 404);
      return jsonResponse(roomSummary(room));
    }

    if (path === "/ws" && request.method === "GET") {
      if ((request.headers.get("upgrade") ?? "").toLowerCase() !== "websocket") {
        return jsonResponse({ error: "upgrade_required" }, 426);
      }
      const code = (url.searchParams.get("code") ?? "").trim().toUpperCase();
      const ok = srv.upgrade(request, {
        data: {
          code: getRoom(code) ? code : undefined,
          name: cleanName(url.searchParams.get("name")),
          party: cleanParty(url.searchParams.get("party")),
          rates: newConnectionRates(),
        },
      });
      if (!ok) return jsonResponse({ error: "upgrade_failed" }, 400);
      return undefined;
    }

    if (path.startsWith("/api/")) return jsonResponse({ error: "not_found" }, 404);
    return serveStatic(url);
  },
  websocket: {
    maxPayloadLength: 4096,
    open(ws) {
      const data = ws.data;
      const joined = data.code ? joinRoom(data.code, data.name, data.party) : null;
      if (!joined || !joined.ok) {
        const missing = !joined || joined.error === "not_found";
        sendJson(ws, { type: "error", message: missing ? "Room not found" : "Room is full" });
        ws.close(missing ? 4004 : 4005, missing ? "room not found" : "room full");
        return;
      }
      data.playerId = joined.player.id;
      sockets.set(joined.player.id, ws);
      broadcastState(joined.room);
    },
    message(ws, raw) {
      const data = ws.data;
      const text = typeof raw === "string" ? raw : decoder.decode(raw);
      stats.bytesIn += byteLen(text);
      if (!data.code || !data.playerId || !hasPlayer(data.code, data.playerId)) {
        sendJson(ws, { type: "error", message: "Not in a room" });
        return;
      }
      let msg: unknown;
      try {
        msg = JSON.parse(text);
      } catch {
        sendJson(ws, { type: "error", message: "Bad message" });
        return;
      }
      if (typeof msg !== "object" || msg === null) {
        sendJson(ws, { type: "error", message: "Bad message" });
        return;
      }
      const kind = (msg as { type?: unknown }).type;

      if (kind === "ready") {
        const res = setReady(data.code, data.playerId, Boolean((msg as { ready?: unknown }).ready), data.rates);
        if (!res.ok) {
          sendJson(ws, { type: "error", message: res.error === "slow_down" ? "slow_down" : "Not in a room" });
          return;
        }
        broadcastState(res.room);
        return;
      }

      if (kind === "chat") {
        const res = sendChat(data.code, data.playerId, (msg as { text?: unknown }).text, data.rates);
        if (!res.ok) {
          const message = res.error === "bad_text" ? "Text must be 1..280 characters"
            : res.error === "blocked_word" ? "Message contains a blocked word."
            : res.error === "slow_down" ? "slow_down" : "Not in a room";
          sendJson(ws, { type: "error", message });
          return;
        }
        broadcastChat(res.room, res.message);
        return;
      }

      if (kind === "report") {
        const res = reportMessage(data.code, data.playerId, (msg as { messageId?: unknown }).messageId, data.rates);
        if (!res.ok) {
          const message = res.error === "slow_down" ? "slow_down"
            : res.error === "own_message" ? "Cannot report your own message" : "Message not found";
          sendJson(ws, { type: "error", message });
          return;
        }
        broadcastState(res.room);
        return;
      }

      sendJson(ws, { type: "error", message: "Unknown message type" });
    },
    close(ws) {
      const data = ws.data;
      if (data.playerId) sockets.delete(data.playerId);
      if (!data.code || !data.playerId) return;
      const left = leaveRoom(data.code, data.playerId);
      if (left.room) broadcastState(left.room);
    },
  },
});

const cleanup = setInterval(() => {
  sweepRooms();
}, 60_000);
cleanup.unref?.();

function shutdown(): void {
  clearInterval(cleanup);
  try {
    server.stop(true);
  } catch {
    /* already stopped */
  }
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

console.log(`room server on http://${HOST}:${server.port}`);
