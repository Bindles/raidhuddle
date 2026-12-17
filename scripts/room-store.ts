/**
 * In-memory raid room store: all room rules, limits and validation.
 *
 * Pure state and operations. No HTTP, sockets or Bun.serve in this module, so
 * the rules can be checked directly. Nothing is written to disk and nothing
 * about players is logged. Reports remove a message at once and keep no
 * report record or copy of the text.
 */

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const MAX_PLAYERS = 20;
export const MAX_MESSAGES = 50;
export const MAX_ROOMS = 500;
export const MAX_PARTY = 6;
export const MAX_NAME = 20;
export const MAX_TEXT = 280;
export const RATE_WINDOW_MS = 5_000;
export const RATE_MAX = 5;
export const ROOM_IDLE_MS = 30 * 60_000;
/** Creation is capped globally to stop room squatting (in-memory, no IP store). */
export const CREATE_WINDOW_MS = 60_000;
export const CREATE_MAX = 20;
export const READY_WINDOW_MS = 5_000;
export const READY_MAX = 10;
export const REPORT_WINDOW_MS = 10_000;
export const REPORT_MAX = 5;

/** Small static blocked-word list for basic room moderation. Spaced letters can bypass it. */
export const BLOCKED_WORDS = [
  "asshole",
  "assholes",
  "bastard",
  "bastards",
  "bitch",
  "bitches",
  "bitchy",
  "cunt",
  "dick",
  "dickhead",
  "faggot",
  "fuck",
  "fucked",
  "fucker",
  "fucking",
  "idiot",
  "idiots",
  "kys",
  "moron",
  "morons",
  "nigger",
  "rape",
  "raped",
  "retard",
  "retarded",
  "shit",
  "shitty",
  "slut",
  "whore",
  "whores",
] as const;
const BLOCKED_SET = new Set<string>(BLOCKED_WORDS);
const LEET: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", "$": "s" };

/** Case-insensitive exact-token match with punctuation splitting and common leet digits. */
export function blockedWordIn(text: string): string | null {
  const normalized = text.toLowerCase().replace(/[013457@$]/g, (ch) => LEET[ch] ?? ch);
  for (const token of normalized.split(/[^a-z]+/)) {
    if (BLOCKED_SET.has(token)) return token;
  }
  return null;
}

export interface Player {
  id: string;
  name: string;
  party: number[];
  ready: boolean;
}

export interface ChatMessage {
  id: string;
  /** Sender player id. Mute, report and own-message checks use this, never the name. */
  fromId: string;
  from: string;
  text: string;
  at: number;
}

export interface Room {
  code: string;
  boss: number | null;
  size: number;
  players: Map<string, Player>;
  messages: ChatMessage[];
  emptySince: number;
}

/** Per-connection rate state, kept by the server next to each socket. */
export interface ConnectionRates {
  msgTimes: number[];
  readyTimes: number[];
  reportTimes: number[];
}

export function newConnectionRates(): ConnectionRates {
  return { msgTimes: [], readyTimes: [], reportTimes: [] };
}

export type CreateResult =
  | { ok: true; code: string; room: Room }
  | { ok: false; error: "rate_limited" | "busy" };
export type JoinResult =
  | { ok: true; room: Room; player: Player }
  | { ok: false; error: "not_found" | "full" };
export type ReadyResult =
  | { ok: true; room: Room; player: Player }
  | { ok: false; error: "not_found" | "slow_down" };
export type ChatResult =
  | { ok: true; room: Room; message: ChatMessage }
  | { ok: false; error: "not_found" | "bad_text" | "blocked_word" | "slow_down" };
export type ReportResult =
  | { ok: true; room: Room }
  | { ok: false; error: "not_found" | "own_message" | "slow_down" };

const rooms = new Map<string, Room>();
const createTimes: number[] = [];
let nextId = 0;

function newCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(4));
    let code = "";
    for (const b of bytes) code += CODE_ALPHABET[b % CODE_ALPHABET.length];
    if (!rooms.has(code)) return code;
  }
  // Deterministic fallback if the random space is somehow exhausted.
  for (const a of CODE_ALPHABET) {
    for (const b of CODE_ALPHABET) {
      for (const c of CODE_ALPHABET) {
        for (const d of CODE_ALPHABET) {
          const code = a + b + c + d;
          if (!rooms.has(code)) return code;
        }
      }
    }
  }
  throw new Error("no room code available");
}

export function cleanName(raw: string | null): string {
  if (raw === null) return "Player";
  // Strip control characters (C0 and DEL), trim, then cap length.
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_NAME);
  if (cleaned.length === 0 || blockedWordIn(cleaned)) return "Player";
  return cleaned;
}

/** Display names are unique (case-insensitive) inside a room; duplicates get " 2", " 3"… */
function uniqueName(room: Room, desired: string): string {
  const taken = new Set([...room.players.values()].map((p) => p.name.toLowerCase()));
  let name = desired;
  for (let n = 2; taken.has(name.toLowerCase()); n++) {
    const suffix = ` ${n}`;
    name = desired.slice(0, Math.max(1, MAX_NAME - suffix.length)).trimEnd() + suffix;
  }
  return name;
}

export function cleanParty(raw: string | null): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(".")) {
    if (!/^\d+$/.test(part)) continue;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 9999) continue;
    if (out.includes(n)) continue;
    out.push(n);
    if (out.length >= MAX_PARTY) break;
  }
  return out;
}

function pruneCreateTimes(now: number): void {
  while (createTimes.length > 0 && now - (createTimes[0] ?? 0) >= CREATE_WINDOW_MS) {
    createTimes.shift();
  }
}

/** Null when a room may be created now, else the refusal reason. */
export function createBlocked(now = Date.now()): "rate_limited" | "busy" | null {
  pruneCreateTimes(now);
  if (createTimes.length >= CREATE_MAX) return "rate_limited";
  if (rooms.size >= MAX_ROOMS) return "busy";
  return null;
}

export function createRoom(
  raw: { boss?: unknown; size?: unknown },
  now = Date.now(),
): CreateResult {
  const blocked = createBlocked(now);
  if (blocked) return { ok: false, error: blocked };
  let boss: number | null = null;
  if (typeof raw.boss === "number" && Number.isInteger(raw.boss) && raw.boss >= 0) {
    boss = Math.min(raw.boss, 0xffff);
  }
  let size = 6;
  if (typeof raw.size === "number" && Number.isInteger(raw.size)) {
    size = Math.max(1, Math.min(raw.size, MAX_PLAYERS));
  }
  const code = newCode();
  createTimes.push(now);
  const room: Room = { code, boss, size, players: new Map(), messages: [], emptySince: now };
  rooms.set(code, room);
  return { ok: true, code, room };
}

export function getRoom(code: string): Room | undefined {
  return rooms.get(code);
}

export function hasPlayer(code: string, playerId: string): boolean {
  return rooms.get(code)?.players.has(playerId) ?? false;
}

/** Plain room view for GET /api/rooms/:CODE. */
export function roomSummary(room: Room): {
  code: string;
  boss: number | null;
  size: number;
  players: Player[];
  messages: ChatMessage[];
} {
  return {
    code: room.code,
    boss: room.boss,
    size: room.size,
    players: [...room.players.values()],
    messages: room.messages,
  };
}

export function stateFor(room: Room, you: string): string {
  return JSON.stringify({
    type: "state",
    code: room.code,
    boss: room.boss,
    size: room.size,
    you,
    players: [...room.players.values()],
    messages: room.messages,
  });
}

export function joinRoom(code: string, name: string, party: number[]): JoinResult {
  const room = rooms.get(code);
  if (!room) return { ok: false, error: "not_found" };
  if (room.players.size >= MAX_PLAYERS) return { ok: false, error: "full" };
  const player: Player = {
    id: `p${++nextId}`,
    name: uniqueName(room, name),
    party,
    ready: false,
  };
  room.players.set(player.id, player);
  room.emptySince = 0;
  return { ok: true, room, player };
}

/** Removes a player. The room is deleted at once when the last player leaves. */
export function leaveRoom(code: string, playerId: string): { room: Room | null } {
  const room = rooms.get(code);
  if (!room) return { room: null };
  room.players.delete(playerId);
  if (room.players.size === 0) {
    rooms.delete(code);
    return { room: null };
  }
  return { room };
}

export function setReady(
  code: string,
  playerId: string,
  ready: boolean,
  rates: ConnectionRates,
  now = Date.now(),
): ReadyResult {
  const room = rooms.get(code);
  const player = room?.players.get(playerId);
  if (!room || !player) return { ok: false, error: "not_found" };
  rates.readyTimes = rates.readyTimes.filter((t) => now - t < READY_WINDOW_MS);
  if (rates.readyTimes.length >= READY_MAX) return { ok: false, error: "slow_down" };
  rates.readyTimes.push(now);
  player.ready = ready;
  return { ok: true, room, player };
}

export function sendChat(
  code: string,
  playerId: string,
  rawText: unknown,
  rates: ConnectionRates,
  now = Date.now(),
): ChatResult {
  const room = rooms.get(code);
  const player = room?.players.get(playerId);
  if (!room || !player) return { ok: false, error: "not_found" };
  if (typeof rawText !== "string") return { ok: false, error: "bad_text" };
  const cleaned = rawText.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  if (cleaned.length < 1 || cleaned.length > MAX_TEXT) return { ok: false, error: "bad_text" };
  if (blockedWordIn(cleaned)) return { ok: false, error: "blocked_word" };
  rates.msgTimes = rates.msgTimes.filter((t) => now - t < RATE_WINDOW_MS);
  if (rates.msgTimes.length >= RATE_MAX) return { ok: false, error: "slow_down" };
  rates.msgTimes.push(now);
  const message: ChatMessage = {
    id: `m${++nextId}`,
    fromId: player.id,
    from: player.name,
    text: cleaned,
    at: now,
  };
  room.messages.push(message);
  if (room.messages.length > MAX_MESSAGES) {
    room.messages.splice(0, room.messages.length - MAX_MESSAGES);
  }
  return { ok: true, room, message };
}

/**
 * Report path: removes a reported message from room memory at once.
 * No report record, reason or copy of the text is kept. Own messages cannot
 * be reported, and each connection has a small report rate limit.
 */
export function reportMessage(
  code: string,
  playerId: string,
  rawMessageId: unknown,
  rates: ConnectionRates,
  now = Date.now(),
): ReportResult {
  const room = rooms.get(code);
  if (!room || !room.players.has(playerId)) return { ok: false, error: "not_found" };
  if (typeof rawMessageId !== "string" || rawMessageId.length === 0) return { ok: false, error: "not_found" };
  const index = room.messages.findIndex((m) => m.id === rawMessageId);
  if (index < 0) return { ok: false, error: "not_found" };
  if (room.messages[index]?.fromId === playerId) return { ok: false, error: "own_message" };
  rates.reportTimes = rates.reportTimes.filter((t) => now - t < REPORT_WINDOW_MS);
  if (rates.reportTimes.length >= REPORT_MAX) return { ok: false, error: "slow_down" };
  rates.reportTimes.push(now);
  room.messages.splice(index, 1);
  return { ok: true, room };
}

/** Drops never-joined rooms after the idle window; returns how many were removed. */
export function sweepRooms(now = Date.now()): number {
  let removed = 0;
  for (const [code, room] of rooms) {
    if (room.players.size === 0 && now - room.emptySince >= ROOM_IDLE_MS) {
      rooms.delete(code);
      removed++;
    }
  }
  return removed;
}
