/**
 * Party UI and raid room.
 *
 * The share link needs no server. The room UI talks to scripts/room-server.ts
 * over same-origin HTTP + WebSocket. Server text is only ever placed with
 * textContent, never innerHTML.
 */
import { el } from "./dom";
import { encodePartyParam } from "./party-link";
import { buildShareCard, type ShareHost } from "./party-share";
import {
  createRoomClient,
  type ChatMessage,
  type PartyPlayer,
  type RoomEvent,
  type RoomState,
} from "./room-client";

export type { ChatMessage, PartyPlayer } from "./room-client";

export interface PartyHost extends ShareHost {}

function input(
  placeholder: string,
  maxLength: number,
  extra: Partial<HTMLInputElement> = {},
): HTMLInputElement {
  const node = el("input");
  node.type = "text";
  node.placeholder = placeholder;
  node.maxLength = maxLength;
  node.autocomplete = "off";
  node.spellcheck = false;
  Object.assign(node, extra);
  return node;
}

export function mountParty(root: HTMLElement, host: PartyHost): () => void {
  root.textContent = "";
  let roomCode: string | null = null;
  let selfId: string | null = null;
  let players: PartyPlayer[] = [];
  /** Dedupe by message id; the full list lets Mute re-render the log. */
  const seen = new Set<string>();
  let messages: ChatMessage[] = [];
  /** Player ids muted by this client for the current room session only. */
  const muted = new Set<string>();

  const shareCard = buildShareCard(host);

  // ---- room card --------------------------------------------------------
  const roomCard = el("div", "card");
  const roomHead = el("div", "card-head");
  roomHead.append(el("span", "title", "Raid room"));
  const status = el("span", "status", "Create a room or join with a 4-letter code.");
  roomHead.append(status);
  roomCard.append(roomHead);

  const prejoin = el("div");
  prejoin.style.marginTop = "10px";
  const nameInput = input("Name (optional)", 20);
  nameInput.setAttribute("aria-label", "Display name");
  const codeInput = input("Room code", 4);
  codeInput.autocapitalize = "characters";
  codeInput.setAttribute("aria-label", "Room code");
  codeInput.style.fontFamily = "var(--mono)";
  codeInput.style.textTransform = "uppercase";

  const joinForm = el("form");
  joinForm.style.display = "flex";
  joinForm.style.flexDirection = "column";
  joinForm.style.gap = "9px";
  const nameField = el("label", "field");
  nameField.append(el("span", undefined, "Name"), nameInput);
  const codeField = el("label", "field");
  codeField.append(el("span", undefined, "Room code"), codeInput);
  const buttonRow = el("div", "row");
  const joinBtn = el("button", "ghost", "Join room");
  joinBtn.type = "submit";
  const createBtn = el("button", "primary", "Create room");
  createBtn.type = "button";
  createBtn.style.flex = "1";
  buttonRow.append(joinBtn, createBtn);
  joinForm.append(nameField, codeField, buttonRow);
  const roomHint = el(
    "p",
    "muted",
    "Rooms need the room server. Without it, the party link still works offline.",
  );
  roomHint.style.marginTop = "8px";
  prejoin.append(joinForm, roomHint);

  const roomView = el("div");
  roomView.hidden = true;
  roomView.style.marginTop = "10px";
  const codeRow = el("div", "card-head");
  const codeLabel = el("span", "party-code", "");
  codeLabel.setAttribute("aria-label", "Room code");
  const readyBtn = el("button", "ghost", "I'm ready");
  readyBtn.type = "button";
  codeRow.append(codeLabel, readyBtn);
  roomView.append(codeRow);

  const playerList = el("ul", "players");
  playerList.style.marginTop = "10px";
  roomView.append(playerList);

  const chatLog = el("div", "chat-log");
  chatLog.style.marginTop = "11px";
  chatLog.setAttribute("aria-live", "polite");
  roomView.append(chatLog);

  const msgForm = el("form", "msg-form");
  msgForm.style.marginTop = "9px";
  const msgInput = input("Message", 280);
  msgInput.setAttribute("aria-label", "Message");
  const sendBtn = el("button", "ghost", "Send");
  sendBtn.type = "submit";
  msgForm.append(msgInput, sendBtn);
  roomView.append(msgForm);

  roomCard.append(prejoin, roomView);
  root.append(shareCard, roomCard);

  function setStatus(text: string): void {
    status.textContent = text;
  }

  function toggleMute(playerId: string): void {
    if (muted.has(playerId)) muted.delete(playerId);
    else muted.add(playerId);
    renderPlayers();
    renderChat();
  }

  function renderPlayers(): void {
    playerList.textContent = "";
    for (const p of players) {
      const li = el("li", "player");
      const dot = el("span", p.ready ? "dot on" : "dot");
      const who = el("span", "who");
      who.textContent = p.id === selfId ? `${p.name} (you)` : p.name;
      li.append(dot, who);
      if (p.id === selfId) {
        li.append(el("span", "muted", p.ready ? "ready" : "not ready"));
      } else {
        const isMuted = muted.has(p.id);
        const muteBtn = el("button", "ghost mute", isMuted ? "Unmute" : "Mute");
        muteBtn.type = "button";
        muteBtn.dataset.mute = p.id;
        muteBtn.setAttribute("aria-pressed", String(isMuted));
        muteBtn.setAttribute("aria-label", `${isMuted ? "Unmute" : "Mute"} ${p.name}`);
        muteBtn.addEventListener("click", () => toggleMute(p.id));
        li.append(muteBtn);
      }
      playerList.append(li);
    }
    const mine = players.find((p) => p.id === selfId);
    readyBtn.classList.toggle("on", Boolean(mine?.ready));
    readyBtn.textContent = mine?.ready ? "Not ready" : "I'm ready";
  }

  /** Chat log renders from the stored list; messages from muted others are hidden. */
  function renderChat(): void {
    chatLog.textContent = "";
    let shown = 0;
    for (const m of messages) {
      if (m.fromId !== selfId && muted.has(m.fromId)) continue;
      const row = el("div", "chat-msg");
      const from = el("span", "from");
      from.textContent = m.from;
      row.append(from, document.createTextNode(m.text));
      if (m.fromId !== selfId) {
        const reportBtn = el("button", "ghost report", "Report");
        reportBtn.type = "button";
        reportBtn.dataset.report = m.id;
        reportBtn.setAttribute("aria-label", `Report message from ${m.from}`);
        reportBtn.addEventListener("click", () => {
          if (!client.send({ type: "report", messageId: m.id })) setStatus("Not connected.");
        });
        row.append(reportBtn);
      }
      chatLog.append(row);
      shown++;
    }
    if (shown === 0) {
      chatLog.append(
        el("p", "muted", messages.length === 0 ? "No messages yet." : "All messages are muted."),
      );
    }
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  function addMessage(m: ChatMessage): void {
    if (seen.has(m.id)) return;
    seen.add(m.id);
    messages.push(m);
    renderChat();
  }

  function applyState(state: RoomState): void {
    roomCode = state.code;
    selfId = state.you ?? selfId;
    players = state.players;
    prejoin.hidden = true;
    roomView.hidden = false;
    codeLabel.textContent = state.code;
    renderPlayers();
    seen.clear();
    messages = [];
    for (const m of state.messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      messages.push(m);
    }
    renderChat();
  }

  function resetRoomState(): void {
    muted.clear();
    messages = [];
    seen.clear();
    players = [];
    selfId = null;
    chatLog.textContent = "";
    playerList.textContent = "";
  }

  function handleEvent(event: RoomEvent): void {
    if (event.type === "open") {
      setStatus("Connected.");
    } else if (event.type === "state") {
      applyState(event.state);
      setStatus("In room.");
    } else if (event.type === "chat") {
      addMessage(event.message);
    } else if (event.type === "error") {
      setStatus(event.message === "slow_down" ? "Slow down: too many actions." : event.message);
    } else if (event.type === "close") {
      const was = roomCode;
      roomCode = null;
      resetRoomState();
      prejoin.hidden = false;
      roomView.hidden = true;
      if (event.code === 4004) {
        setStatus("Room not found. Check the code.");
      } else if (event.code === 4005) {
        setStatus("That room is full.");
      } else if (event.wasClean) {
        setStatus(was ? "Left the room." : "Disconnected.");
      } else {
        setStatus("Room server not reachable. Party link still works offline.");
      }
    }
  }

  const client = createRoomClient(handleEvent);

  function connect(code: string): void {
    resetRoomState();
    roomCode = code;
    setStatus("Connecting…");
    const party = encodePartyParam(host.getTeam());
    const name = nameInput.value.trim();
    if (!client.connect({ code, name, party })) {
      setStatus("Room server not reachable. Party link still works offline.");
    }
  }

  joinForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const code = codeInput.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}$/.test(code)) {
      setStatus("Enter the 4-letter room code.");
      return;
    }
    connect(code);
  });

  createBtn.addEventListener("click", () => {
    createBtn.disabled = true;
    setStatus("Creating room…");
    void (async () => {
      try {
        const res = await fetch("/api/rooms", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ boss: null, size: 6 }),
        });
        if (!res.ok) {
          setStatus("Could not create a room right now.");
          return;
        }
        const data = (await res.json()) as { code?: unknown };
        if (typeof data.code !== "string") {
          setStatus("Could not create a room right now.");
          return;
        }
        connect(data.code.toUpperCase());
      } catch {
        setStatus("Room server not reachable. Party link still works offline.");
      } finally {
        createBtn.disabled = false;
      }
    })();
  });

  readyBtn.addEventListener("click", () => {
    if (!client.isOpen()) return;
    const mine = players.find((p) => p.id === selfId);
    client.send({ type: "ready", ready: !(mine?.ready ?? false) });
  });

  msgForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = msgInput.value.trim();
    if (!text) return;
    if (!client.send({ type: "chat", text })) {
      setStatus("Not connected.");
      return;
    }
    msgInput.value = "";
  });

  return () => {
    client.close();
    root.textContent = "";
  };
}
