/**
 * Narrow check for the M3 room server and the party share-link helpers.
 *
 *   bun pipeline/checks/room.ts
 *
 * Starts the real server on an OS-picked port with ROOM_STATS=1, drives HTTP
 * and two WebSocket clients, then starts a second server without stats.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePartyParam, encodePartyParam, partyLinkUrl } from "../../web/src/party-link";
import {
  BLOCKED_WORDS,
  blockedWordIn,
  cleanName,
  cleanParty,
  createRoom,
  getRoom,
  joinRoom,
  leaveRoom,
  newConnectionRates,
  RATE_WINDOW_MS,
  REPORT_MAX,
  reportMessage,
  ROOM_IDLE_MS,
  sendChat,
  setReady,
  sweepRooms,
} from "../../scripts/room-store";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

let checks = 0;
const failures: string[] = [];
function check(cond: unknown, label: string): void {
  checks++;
  if (!cond) {
    failures.push(label);
    console.error(`FAIL: ${label}`);
  }
}
function eq(actual: unknown, expected: unknown, label: string): void {
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label} (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`,
  );
}

// ---- pure share-link helpers ------------------------------------------
eq(encodePartyParam([3, 10, 42]), "3.10.42", "encode basic");
eq(encodePartyParam([]), "", "encode empty");
eq(encodePartyParam([1, 1, 2, -3, 4.5, 7, 8, 9, 10, 11]), "1.2.7.8.9.10", "encode filters + caps at 6");
eq(encodePartyParam([1, 2, 3, 4, 5, 6, 7]), "1.2.3.4.5.6", "encode max 6");
eq(decodePartyParam("3.10.42", 1753), [3, 10, 42], "decode round-trip");
eq(decodePartyParam("abc..-1.5.5.9999.2.3.4.5.6.7", 100), [5, 2, 3, 4, 6, 7], "decode filters invalid + max 6");
eq(decodePartyParam(null, 100), [], "decode null");
eq(decodePartyParam("", 100), [], "decode empty");
eq(decodePartyParam("0.99.100", 100), [0, 99], "decode bounds");
eq(partyLinkUrl([3, 10, 42], "http://127.0.0.1/app"), "http://127.0.0.1/app#p=3.10.42", "partyLinkUrl base");
eq(partyLinkUrl([], "http://x/y#t=1"), "http://x/y#p=", "partyLinkUrl strips old hash");

// ---- room store directly (no server) ----------------------------------
eq(cleanName("  Ash\u0000  "), "Ash", "store cleanName trims + strips controls");
eq(cleanName(null), "Player", "store cleanName default");
eq(cleanName("x".repeat(30)).length, 20, "store cleanName caps at 20");
eq(cleanName("  Idiot  "), "Player", "store cleanName replaces blocked name");
eq(cleanParty("1.2.99999.2.3.4.5.6.7"), [1, 2, 3, 4, 5, 6], "store cleanParty dedupes + caps");
check(blockedWordIn("hello raid room") === null, "store blocked filter allows clean text");
eq(blockedWordIn(`You ${BLOCKED_WORDS[0].toUpperCase()}!`), BLOCKED_WORDS[0], "store blocked filter ignores case and punctuation");
eq(blockedWordIn("sh1t happens"), "shit", "store blocked filter folds leet digits");
eq(blockedWordIn("fucking raid"), "fucking", "store blocked filter catches listed form");
check(blockedWordIn("dickens rapeseed shitake") === null, "store blocked filter allows clean substrings");
const storeNow = 1_000_000;
const r1 = createRoom({ boss: 42, size: 99 }, storeNow);
check(r1.ok, "store createRoom ok");
if (r1.ok) {
  eq(r1.room.size, 20, "store createRoom clamps size");
  const j1 = joinRoom(r1.code, "Ash", [1]);
  const j2 = joinRoom(r1.code, "ash", [2]);
  check(j1.ok && j2.ok, "store joinRoom ok");
  if (j1.ok && j2.ok) {
    eq(j1.player.id === j2.player.id, false, "store player ids differ");
    eq(j2.player.name.toLowerCase(), "ash 2", "store duplicate name suffix");
    const rates = newConnectionRates();
    const ready = setReady(r1.code, j1.player.id, true, rates, storeNow);
    check(ready.ok && ready.player.ready === true, "store setReady updates player");
    const chat = sendChat(r1.code, j1.player.id, "  hello  ", rates, storeNow);
    check(
      chat.ok && chat.message.fromId === j1.player.id && chat.message.text === "hello",
      "store chat stores fromId + clean text",
    );
    const blocked = sendChat(r1.code, j1.player.id, `you ${BLOCKED_WORDS[0]}`, rates, storeNow);
    check(!blocked.ok && blocked.error === "blocked_word", "store chat rejects blocked word");
    check(r1.room.messages.length === 1, "store blocked chat is not stored");
    if (chat.ok) {
      const j2ReportRates = newConnectionRates();
      const own = reportMessage(r1.code, j1.player.id, chat.message.id, j2ReportRates, storeNow);
      check(!own.ok && own.error === "own_message", "store self-report rejected");
      check(r1.room.messages.length === 1, "store self-report keeps message");
      const reported = reportMessage(r1.code, j2.player.id, chat.message.id, j2ReportRates, storeNow);
      check(reported.ok && reported.room.messages.length === 0, "store report removes message");
      eq(getRoom(r1.code)?.messages ?? [], [], "store report keeps no message copy");
      const again = reportMessage(r1.code, j2.player.id, chat.message.id, j2ReportRates, storeNow);
      check(!again.ok && again.error === "not_found", "store report of removed message rejected");
      const badReport = reportMessage(r1.code, j2.player.id, 123, j2ReportRates, storeNow);
      check(!badReport.ok && badReport.error === "not_found", "store report rejects non-string id");
    }
    const bad = sendChat(r1.code, j1.player.id, "x".repeat(281), rates, storeNow);
    check(!bad.ok && bad.error === "bad_text", "store chat rejects 281 chars");
    const j2Rates = newConnectionRates();
    const targetIds: string[] = [];
    for (let i = 0; i <= REPORT_MAX; i++) {
      const sent = sendChat(
        r1.code,
        j2.player.id,
        `target ${i}`,
        j2Rates,
        storeNow + (i === REPORT_MAX ? RATE_WINDOW_MS : 0),
      );
      if (sent.ok) targetIds.push(sent.message.id);
    }
    eq(targetIds.length, REPORT_MAX + 1, "store report setup sends enough targets");
    const reportRates = newConnectionRates();
    let acceptedReports = 0;
    for (let i = 0; i < targetIds.length; i++) {
      const res = reportMessage(r1.code, j1.player.id, targetIds[i], reportRates, storeNow + RATE_WINDOW_MS);
      if (i < REPORT_MAX) {
        if (res.ok) acceptedReports++;
      } else {
        check(!res.ok && res.error === "slow_down", "store report rate limit");
      }
    }
    eq(acceptedReports, REPORT_MAX, "store report accepts up to rate limit");
    eq(
      getRoom(r1.code)?.messages.map((m) => m.text) ?? [],
      [`target ${REPORT_MAX}`],
      "store excess report leaves message intact",
    );
    const left1 = leaveRoom(r1.code, j1.player.id);
    check(left1.room !== null, "store room survives first leave");
    const left2 = leaveRoom(r1.code, j2.player.id);
    check(left2.room === null && getRoom(r1.code) === undefined, "store deletes room on last leave");
  }
  const empty = createRoom({}, storeNow + 1);
  check(empty.ok, "store createRoom second");
  if (empty.ok) {
    check(
      sweepRooms(storeNow + ROOM_IDLE_MS + 2) >= 1 && getRoom(empty.code) === undefined,
      "store idle sweep drops never-joined room",
    );
  }
}

// ---- server helpers ----------------------------------------------------
interface ServerProc {
  proc: ReturnType<typeof Bun.spawn>;
  url: string;
}

async function startServer(env: Record<string, string>): Promise<ServerProc> {
  const proc = Bun.spawn([process.execPath, join(ROOT, "scripts", "room-server.ts")], {
    cwd: ROOT,
    env: { ...process.env, PORT: "0", ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const stdout = proc.stdout as ReadableStream<Uint8Array>;
  const reader = stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout waiting for room server URL")), 10_000);
  });
  try {
    const url = await Promise.race([
      (async () => {
        for (;;) {
          const { done, value } = await reader.read();
          if (value) buffer += decoder.decode(value, { stream: true });
          const match = buffer.match(/room server on (http:\/\/127\.0\.0\.1:\d+)/);
          if (match?.[1]) return match[1];
          if (done) throw new Error(`server exited before printing URL: ${buffer}`);
        }
      })(),
      timeout,
    ]);
    void reader.cancel().catch(() => undefined);
    return { proc, url };
  } catch (err) {
    proc.kill();
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

interface Client {
  ws: WebSocket;
  closed: Promise<{ code: number; reason: string }>;
  waitFor<T = Record<string, unknown>>(
    match: (m: Record<string, unknown>) => boolean,
    label: string,
    timeoutMs?: number,
  ): Promise<T>;
  close(): void;
}

function connect(url: string, code: string, name: string, party: string): Client {
  const wsUrl =
    `${url.replace(/^http/, "ws")}/ws?code=${encodeURIComponent(code)}` +
    `&name=${encodeURIComponent(name)}&party=${encodeURIComponent(party)}`;
  const ws = new WebSocket(wsUrl);
  const backlog: Record<string, unknown>[] = [];
  interface Waiter {
    match: (m: Record<string, unknown>) => boolean;
    resolve: (m: unknown) => void;
    timer: ReturnType<typeof setTimeout>;
    label: string;
  }
  const waiters: Waiter[] = [];
  let closedResolve!: (v: { code: number; reason: string }) => void;
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    closedResolve = resolve;
  });

  ws.addEventListener("message", (event) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(event.data));
    } catch {
      return;
    }
    if (typeof parsed !== "object" || parsed === null) return;
    const msg = parsed as Record<string, unknown>;
    for (let i = 0; i < waiters.length; i++) {
      const w = waiters[i];
      if (w && w.match(msg)) {
        clearTimeout(w.timer);
        waiters.splice(i, 1);
        w.resolve(msg);
        return;
      }
    }
    backlog.push(msg);
  });
  ws.addEventListener("close", (event) => {
    closedResolve({ code: event.code, reason: event.reason });
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve({ __closed: true, code: event.code });
    }
    waiters.length = 0;
  });

  const waitFor = <T = Record<string, unknown>>(
    match: (m: Record<string, unknown>) => boolean,
    label: string,
    timeoutMs = 3000,
  ): Promise<T> => {
    const idx = backlog.findIndex(match);
    if (idx >= 0) {
      const [found] = backlog.splice(idx, 1);
      return Promise.resolve(found as T);
    }
    return new Promise<T>((resolve, reject) => {
      const entry: Waiter = {
        match,
        resolve: resolve as (m: unknown) => void,
        timer: setTimeout(() => {
          const i = waiters.indexOf(entry);
          if (i >= 0) waiters.splice(i, 1);
          reject(new Error(`timeout waiting for ${label}`));
        }, timeoutMs),
        label,
      };
      waiters.push(entry);
    });
  };

  return {
    ws,
    closed,
    waitFor,
    close() {
      try {
        ws.close();
      } catch {
        /* already closed */
      }
    },
  };
}

interface Stats {
  requests: number;
  bytesOut: number;
  bytesIn: number;
}

const servers: ServerProc[] = [];
const clients: Client[] = [];

async function main(): Promise<void> {
  // ---- server with stats ----------------------------------------------
  const main = await startServer({ ROOM_STATS: "1" });
  servers.push(main);
  const base = main.url;
  check(/^http:\/\/127\.0\.0\.1:\d+$/.test(base), `server printed loopback URL (${base})`);

  // Static files and traversal.
  const appRes = await fetch(`${base}/app.js`);
  check(appRes.status === 200, `static /app.js status ${appRes.status}`);
  check((appRes.headers.get("content-type") ?? "").includes("javascript"), "static /app.js mime");
  const appText = await appRes.text();
  check(appText.length > 100, "static /app.js has body");
  const indexRes = await fetch(`${base}/`);
  check(indexRes.status === 200 && (indexRes.headers.get("content-type") ?? "").includes("html"), "static / html");
  await indexRes.text();
  const traversal = await fetch(`${base}/..%2f..%2fpackage.json`);
  const traversalText = await traversal.text();
  check(traversal.status === 404, `encoded traversal status ${traversal.status}`);
  check(!traversalText.includes("devDependencies"), "encoded traversal leaks no files");

  // Stats endpoint is not self-counting.
  const statsA = (await (await fetch(`${base}/api/stats`)).json()) as Stats;
  const statsB = (await (await fetch(`${base}/api/stats`)).json()) as Stats;
  eq(statsB, statsA, "stats call is not counted");
  check(typeof statsA.requests === "number" && statsA.requests >= 3, "stats requests counted");

  // Create + read a room.
  const createRes = await fetch(`${base}/api/rooms`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ boss: 42, size: 6 }),
  });
  check(createRes.status === 201, `POST /api/rooms status ${createRes.status}`);
  const created = (await createRes.json()) as { code?: string };
  const code = created.code ?? "";
  check(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/.test(code), `room code shape (${code})`);
  const roomRes = await fetch(`${base}/api/rooms/${code}`);
  check(roomRes.status === 200, "GET room status");
  const room = (await roomRes.json()) as Record<string, unknown>;
  eq(room.code, code, "GET room code");
  eq(room.boss, 42, "GET room boss");
  eq(room.size, 6, "GET room size");
  eq(room.players, [], "GET room players empty");
  eq(room.messages, [], "GET room messages empty");
  const missing = await fetch(`${base}/api/rooms/QQQQ`);
  check(missing.status === 404, "GET unknown room 404");

  // Two WebSocket clients.
  const c1 = connect(base, code, "  Ash\u0000  ", "1.2.99999.2.3.4.5.6.7");
  clients.push(c1);
  const s1 = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "state" && Array.isArray(m.players) && m.players.length === 1,
    "first player state",
  );
  const p1 = (s1.players as Array<Record<string, unknown>>)[0] ?? {};
  eq(p1.name, "Ash", "name sanitized");
  eq(p1.party, [1, 2, 3, 4, 5, 6], "party cleaned + capped");
  eq(p1.ready, false, "player starts not ready");
  check(typeof p1.id === "string" && p1.id.length > 0, "player id present");
  eq(s1.you, p1.id, "state.you matches own player id");
  eq(s1.code, code, "state code");

  const c2 = connect(base, code, "Misty", "4.5");
  clients.push(c2);
  const s2 = await c2.waitFor<Record<string, unknown>>(
    (m) => m.type === "state" && Array.isArray(m.players) && m.players.length === 2,
    "second player state",
  );
  const s1b = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "state" && Array.isArray(m.players) && m.players.length === 2,
    "broadcast second player to first",
  );
  eq((s1b.players as unknown[]).length, 2, "first client sees two players");
  check((s2.players as Array<Record<string, unknown>>).some((p) => p.name === "Misty"), "Misty present");

  // Duplicate display names get a numeric suffix; names are not identity.
  const c3 = connect(base, code, "ash", "");
  clients.push(c3);
  const s3 = await c3.waitFor<Record<string, unknown>>(
    (m) => m.type === "state" && Array.isArray(m.players) && m.players.length === 3,
    "third player state",
  );
  const names3 = (s3.players as Array<Record<string, unknown>>).map((p) => String(p.name).toLowerCase());
  check(
    names3.includes("ash") && names3.includes("ash 2") && names3.includes("misty"),
    `duplicate name gets a suffix (${names3.join(", ")})`,
  );
  c3.close();
  await new Promise((r) => setTimeout(r, 80));

  // Ready toggle broadcasts.
  c2.ws.send(JSON.stringify({ type: "ready", ready: true }));
  const readyState = await c1.waitFor<Record<string, unknown>>(
    (m) =>
      m.type === "state" &&
      Array.isArray(m.players) &&
      (m.players as Array<Record<string, unknown>>).some((p) => p.name === "Misty" && p.ready === true),
    "ready broadcast",
  );
  check(Boolean(readyState), "ready state received");

  // Chat broadcast + storage + GET room.
  c1.ws.send(JSON.stringify({ type: "chat", text: "  hello room  " }));
  const chat1 = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === "hello room",
    "chat echo to sender",
  );
  const chat2 = await c2.waitFor<Record<string, unknown>>(
    (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === "hello room",
    "chat broadcast to other",
  );
  check(
    (chat1.message as Record<string, unknown>).from === "Ash" &&
      (chat2.message as Record<string, unknown>).from === "Ash",
    "chat from name",
  );
  check(
    (chat1.message as Record<string, unknown>).fromId === p1.id &&
      (chat2.message as Record<string, unknown>).fromId === p1.id,
    "chat fromId matches sender player id",
  );
  check(typeof (chat1.message as Record<string, unknown>).at === "number", "chat timestamp");
  const roomAfterChat = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as {
    messages?: Array<Record<string, unknown>>;
  };
  check(
    Array.isArray(roomAfterChat.messages) &&
      roomAfterChat.messages.some((m) => m.text === "hello room"),
    "chat stored in room",
  );

  // Blocked word: error and not stored.
  c1.ws.send(JSON.stringify({ type: "chat", text: `you ${BLOCKED_WORDS[0]}` }));
  const blockedErr = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "error" && /blocked/i.test(String(m.message)),
    "blocked word rejection",
  );
  check(/blocked/i.test(String(blockedErr.message)), "blocked word error message");
  const roomAfterBlocked = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as {
    messages?: Array<Record<string, unknown>>;
  };
  eq(
    (roomAfterBlocked.messages ?? []).map((m) => m.text),
    ["hello room"],
    "blocked chat is not stored",
  );
  let blockedLeak = false;
  try {
    await c2.waitFor(
      (m) => m.type === "chat" && String((m.message as Record<string, unknown>)?.text).includes(BLOCKED_WORDS[0] ?? "idiot"),
      "blocked chat broadcast",
      150,
    );
    blockedLeak = true;
  } catch {
    /* no blocked chat reached the other player */
  }
  check(!blockedLeak, "blocked chat is not broadcast");

  // 281 chars rejected, does not count toward rate limit.
  c1.ws.send(JSON.stringify({ type: "chat", text: "x".repeat(281) }));
  const tooLong = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "error",
    "281-char rejection",
  );
  check(String(tooLong.message).includes("280"), "281-char error message");

  // Rate limit: hello was accepted #1; send 4 more accepted, then #6 errors.
  for (let i = 1; i <= 4; i++) {
    c1.ws.send(JSON.stringify({ type: "chat", text: `rate-${i}` }));
    await c1.waitFor<Record<string, unknown>>(
      (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === `rate-${i}`,
      `rate chat ${i}`,
    );
  }
  c1.ws.send(JSON.stringify({ type: "chat", text: "rate-6" }));
  const limited = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "error" && m.message === "slow_down",
    "rate limit error",
  );
  check(limited.message === "slow_down", "sixth quick message hits rate limit");
  const roomAfterRate = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as {
    messages?: Array<Record<string, unknown>>;
  };
  eq(
    (roomAfterRate.messages ?? []).map((m) => m.text),
    ["hello room", "rate-1", "rate-2", "rate-3", "rate-4"],
    "rejected messages are not stored",
  );

  // Report path: removes the message for everyone and keeps no report copy.
  c2.ws.send(JSON.stringify({ type: "chat", text: "report target" }));
  const reportTarget = await c2.waitFor<Record<string, unknown>>(
    (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === "report target",
    "report target chat",
  );
  const reportTargetId = String((reportTarget.message as Record<string, unknown>).id);
  c1.ws.send(JSON.stringify({ type: "report", messageId: reportTargetId }));
  const reportedState = (m: Record<string, unknown>): boolean => {
    if (m.type !== "state" || !Array.isArray(m.messages)) return false;
    const texts = (m.messages as Array<Record<string, unknown>>).map((x) => x.text);
    return texts.includes("rate-4") && !texts.includes("report target");
  };
  await c1.waitFor(reportedState, "report state to reporter");
  await c2.waitFor(reportedState, "report state to other player");
  const roomAfterReport = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as Record<string, unknown> & {
    messages?: Array<Record<string, unknown>>;
  };
  eq(
    (roomAfterReport.messages ?? []).map((m) => m.text),
    ["hello room", "rate-1", "rate-2", "rate-3", "rate-4"],
    "reported message is removed from the room",
  );
  eq(
    Object.keys(roomAfterReport).sort(),
    ["boss", "code", "messages", "players", "size"],
    "report path retains no report record",
  );
  c2.ws.send(JSON.stringify({ type: "report", messageId: reportTargetId }));
  const reportGone = await c2.waitFor<Record<string, unknown>>(
    (m) => m.type === "error" && String(m.message).includes("Message not found"),
    "report missing message error",
  );
  check(reportGone.message === "Message not found", "second report of removed message errors");

  // Report rate limit: the sixth quick report does not delete or broadcast.
  const c4 = connect(base, code, "Reporter", "");
  clients.push(c4);
  const hasReporter = (m: Record<string, unknown>): boolean =>
    m.type === "state" &&
    Array.isArray(m.players) &&
    (m.players as Array<Record<string, unknown>>).length === 3 &&
    (m.players as Array<Record<string, unknown>>).some((p) => p.name === "Reporter") &&
    Array.isArray(m.messages) &&
    (m.messages as Array<Record<string, unknown>>).some((x) => x.text === "rate-4");
  await c4.waitFor(hasReporter, "fourth player state");
  await c1.waitFor(hasReporter, "third player seen by first");
  await c2.waitFor(hasReporter, "third player seen by second");
  const reportTargets: string[] = [];
  for (let i = 0; i < 5; i++) {
    c4.ws.send(JSON.stringify({ type: "chat", text: `report target ${i}` }));
    const msg = await c4.waitFor<Record<string, unknown>>(
      (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === `report target ${i}`,
      `report target chat ${i}`,
    );
    reportTargets.push(String((msg.message as Record<string, unknown>).id));
  }
  c2.ws.send(JSON.stringify({ type: "chat", text: "spare target" }));
  const spareChat = await c2.waitFor<Record<string, unknown>>(
    (m) => m.type === "chat" && (m.message as Record<string, unknown>)?.text === "spare target",
    "spare target chat",
  );
  const spareId = String((spareChat.message as Record<string, unknown>).id);
  for (const id of reportTargets) c1.ws.send(JSON.stringify({ type: "report", messageId: id }));
  await c2.waitFor<Record<string, unknown>>(
    (m) => {
      if (m.type !== "state" || !Array.isArray(m.messages)) return false;
      const texts = (m.messages as Array<Record<string, unknown>>).map((x) => x.text);
      return texts.includes("spare target") && !texts.includes("report target 0");
    },
    "five reports remove their targets",
  );
  c1.ws.send(JSON.stringify({ type: "report", messageId: spareId }));
  const reportLimited = await c1.waitFor<Record<string, unknown>>(
    (m) => m.type === "error" && m.message === "slow_down",
    "report rate limit",
  );
  check(reportLimited.message === "slow_down", "sixth quick report hits rate limit");
  const roomAfterReportLimit = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as {
    messages?: Array<Record<string, unknown>>;
  };
  check(
    (roomAfterReportLimit.messages ?? []).some((m) => m.text === "spare target"),
    "excess report leaves message intact",
  );
  let extraState = false;
  try {
    await c2.waitFor(
      (m) => {
        if (m.type !== "state" || !Array.isArray(m.messages)) return false;
        const texts = (m.messages as Array<Record<string, unknown>>).map((x) => x.text);
        return texts.includes("rate-4") && !texts.includes("spare target");
      },
      "excess report state",
      150,
    );
    extraState = true;
  } catch {
    /* excess report did not broadcast a state */
  }
  check(!extraState, "excess report does not broadcast state");

  // Bad code: error then close 4004.
  const badCode = code === "ZZZZ" ? "YYYY" : "ZZZZ";
  const cBad = connect(base, badCode, "Bad", "");
  clients.push(cBad);
  const badErr = await cBad.waitFor<Record<string, unknown>>(() => true, "bad room error");
  eq(badErr.type, "error", "bad room sends error first");
  const badClose = await cBad.closed;
  eq(badClose.code, 4004, "bad room closes with 4004");

  // Stats numbers and non-self-counting after traffic.
  const statsC = (await (await fetch(`${base}/api/stats`)).json()) as Stats;
  check(statsC.requests > statsA.requests, "requests increased");
  check(statsC.bytesOut > 0, "bytesOut positive");
  check(statsC.bytesIn > 0, "bytesIn positive");
  check(
    Number.isFinite(statsC.requests) && Number.isFinite(statsC.bytesOut) && Number.isFinite(statsC.bytesIn),
    "stats finite",
  );
  const statsD = (await (await fetch(`${base}/api/stats`)).json()) as Stats;
  eq(statsD, statsC, "stats unchanged by stats call");

  // Closing everyone deletes the room at once: chat never outlives the room.
  c1.close();
  c2.close();
  c4.close();
  await new Promise((r) => setTimeout(r, 150));
  const afterLeaveRes = await fetch(`${base}/api/rooms/${code}`);
  check(afterLeaveRes.status === 404, `empty room is deleted (status ${afterLeaveRes.status})`);
  const afterLeaveText = await afterLeaveRes.text();
  check(
    !afterLeaveText.includes("hello room") && !afterLeaveText.includes("report target"),
    "deleted room keeps no chat text",
  );

  // ---- server without ROOM_STATS --------------------------------------
  const noStats = await startServer({ ROOM_STATS: "0" });
  servers.push(noStats);
  const statsRes = await fetch(`${noStats.url}/api/stats`);
  check(statsRes.status === 404, `stats route 404 without ROOM_STATS (got ${statsRes.status})`);
  await statsRes.text();
  const homeRes = await fetch(`${noStats.url}/`);
  check(homeRes.status === 200, "second server serves static");
  await homeRes.text();
}

try {
  await main();
} catch (err) {
  failures.push(String(err));
  console.error("FAIL:", err);
} finally {
  for (const c of clients) c.close();
  for (const s of servers) {
    try {
      s.proc.kill();
    } catch {
      /* already gone */
    }
    await Promise.race([s.proc.exited, new Promise((r) => setTimeout(r, 1500))]);
  }
}

if (failures.length > 0) {
  console.error(`room check failed: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log(`room check OK: ${checks} checks`);
process.exit(0);
