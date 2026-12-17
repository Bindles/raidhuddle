/**
 * Focused checks for web/src/room-client.ts against a real room server.
 * No DOM: the client gets an explicit WebSocket base URL.
 *
 *   bun pipeline/checks/room-client.ts
 */
import { startRoomServer } from "../../scripts/room-proc";
import { createRoomClient, type RoomEvent } from "../../web/src/room-client";

let checks = 0;
const failures: string[] = [];

function ok(cond: boolean, message: string): void {
  checks++;
  if (!cond) failures.push(message);
}

function eq(actual: unknown, expected: unknown, message: string): void {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  ok(pass, `${message} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(
  events: RoomEvent[],
  find: (e: RoomEvent) => T | undefined,
  label: string,
  timeout = 6000,
  fromIndex = 0,
): Promise<T> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    for (let i = fromIndex; i < events.length; i++) {
      const value = find(events[i]!);
      if (value !== undefined) return value;
    }
    await sleep(20);
  }
  throw new Error(`timeout waiting for ${label} (events: ${events.map((e) => e.type).join(", ")})`);
}

const room = await startRoomServer();
try {
  const res = await fetch(`${room.url}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ boss: 25, size: 6 }),
  });
  const { code } = (await res.json()) as { code: string };
  const wsBase = room.url.replace(/^http/, "ws");

  // ---- connect, state, chat, ready -----------------------------------------
  const events: RoomEvent[] = [];
  const client = createRoomClient((e) => events.push(e), wsBase);
  ok(!client.isOpen(), "client starts closed");
  ok(!client.send({ type: "chat", text: "too early" }), "send before connect returns false");
  ok(client.connect({ code, name: "Ash", party: "0.1.2" }), "connect returns true");
  await waitFor(events, (e) => (e.type === "open" ? e : undefined), "open");
  const state = await waitFor(
    events,
    (e) => (e.type === "state" && e.state.players.length === 1 ? e.state : undefined),
    "first state",
  );
  eq(state.players[0]?.name, "Ash", "state carries player name");
  eq(state.players[0]?.party, [0, 1, 2], "state carries party");
  ok(typeof state.you === "string" && state.you.length > 0, "state has own player id");
  ok(client.isOpen(), "client reports open after connect");
  ok(client.send({ type: "chat", text: "hi there" }), "send chat returns true");
  const chat = await waitFor(
    events,
    (e) => (e.type === "chat" && e.message.text === "hi there" ? e.message : undefined),
    "chat echo",
  );
  ok(chat.fromId === state.you && chat.from === "Ash", "chat carries sender id and name");
  ok(client.send({ type: "ready", ready: true }), "send ready returns true");
  const ready = await waitFor(
    events,
    (e) => (e.type === "state" && e.state.players.some((p) => p.ready) ? e.state : undefined),
    "ready state",
  );
  ok(ready.players.some((p) => p.name === "Ash" && p.ready), "ready flag broadcast");

  // ---- reconnect replaces the old socket without a close event -------------
  // Keep a second player in the room: an empty room is deleted at once when
  // its last player leaves, so a lone player cannot rejoin the same code.
  const observerEvents: RoomEvent[] = [];
  const observer = createRoomClient((e) => observerEvents.push(e), wsBase);
  ok(observer.connect({ code, name: "Observer", party: "" }), "observer connect returns true");
  await waitFor(
    observerEvents,
    (e) => (e.type === "state" && e.state.players.length === 2 ? e.state : undefined),
    "observer state",
  );
  const beforeReconnect = events.length;
  ok(client.connect({ code, name: "Misty", party: "" }), "second connect returns true");
  await waitFor(
    events,
    (e) => (e.type === "state" && e.state.players.some((p) => p.name === "Misty") ? e.state : undefined),
    "state after reconnect",
    6000,
    beforeReconnect,
  );
  ok(
    !events.slice(beforeReconnect).some((e) => e.type === "close"),
    "replaced socket emits no close event",
  );
  observer.close();

  // ---- close stops events and blocks further sends/connects ----------------
  client.close();
  const afterClose = events.length;
  await sleep(150);
  eq(events.length, afterClose, "no events after close()");
  ok(!client.isOpen(), "closed client is not open");
  ok(!client.send({ type: "chat", text: "after close" }), "send after close returns false");
  ok(!client.connect({ code, name: "Late", party: "" }), "connect after close returns false");

  // ---- bad room code: error frame, then close 4004 -------------------------
  const badEvents: RoomEvent[] = [];
  const badClient = createRoomClient((e) => badEvents.push(e), wsBase);
  const badCode = code === "ZZZZ" ? "YYYY" : "ZZZZ";
  ok(badClient.connect({ code: badCode, name: "Bad", party: "" }), "bad code still connects at transport level");
  const badError = await waitFor(
    badEvents,
    (e) => (e.type === "error" ? e.message : undefined),
    "bad room error",
  );
  eq(badError, "Room not found", "bad room error message");
  const badClose = await waitFor(
    badEvents,
    (e) => (e.type === "close" ? e.code : undefined),
    "bad room close",
  );
  eq(badClose, 4004, "bad room close code");
  ok(!badClient.isOpen(), "bad client is closed after 4004");
  badClient.close();

  // ---- socket creation failure returns false --------------------------------
  const invalid = createRoomClient(() => undefined, "not a websocket base");
  ok(!invalid.connect({ code, name: "Bad", party: "" }), "unusable base returns false");
  invalid.close();
} finally {
  await room.stop().catch(() => undefined);
}

if (failures.length > 0) {
  console.error("room-client check FAILED:");
  for (const f of failures) console.error(`  - ${f}`);
  console.error(`\n${checks - failures.length} passed, ${failures.length} failed.`);
  process.exit(1);
}
console.log(`room-client check OK: ${checks} checks`);
