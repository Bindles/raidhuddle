/**
 * Room socket transport for the Party tab. No DOM access: builds the
 * same-origin WebSocket URL, parses server frames and emits typed events.
 */

export interface PartyPlayer {
  id: string;
  name: string;
  party: number[];
  ready: boolean;
}

export interface ChatMessage {
  id: string;
  /** Sender player id. Own-message, mute and report checks use this, never the name. */
  fromId: string;
  from: string;
  text: string;
  at: number;
}

export interface RoomState {
  type: "state";
  code: string;
  boss: number | null;
  size: number;
  you?: string;
  players: PartyPlayer[];
  messages: ChatMessage[];
}

export type RoomEvent =
  | { type: "open" }
  | { type: "state"; state: RoomState }
  | { type: "chat"; message: ChatMessage }
  | { type: "error"; message: string }
  | { type: "close"; code: number; wasClean: boolean };

export interface RoomClient {
  /** Same-origin ws/wss URL /ws?code=…&name=…&party=…; false if the client is closed or the socket cannot be created. */
  connect(input: { code: string; name: string; party: string }): boolean;
  /** Sends a chat, ready or report frame; false when the socket is not open. */
  send(
    payload: { type: "chat"; text: string } | { type: "ready"; ready: boolean } | { type: "report"; messageId: string },
  ): boolean;
  /** Closes the socket; no events are emitted after this call. */
  close(): void;
  isOpen(): boolean;
}

type ServerMessage =
  | RoomState
  | { type: "chat"; message: ChatMessage }
  | { type: "error"; message: string };

/** Transport-level failure text, same wording the UI showed before the split. */
const UNREACHABLE = "Room server not reachable. Party link still works offline.";

/**
 * `wsBase` defaults to the page origin (`ws:`/`wss:` + location.host). Pass it
 * explicitly to drive the client from a non-browser check.
 */
export function createRoomClient(
  onEvent: (event: RoomEvent) => void,
  wsBase?: string,
): RoomClient {
  let socket: WebSocket | null = null;
  let disposed = false;

  /** Detach handlers and close the current socket without emitting events. */
  function dropSocket(): void {
    if (!socket) return;
    const ws = socket;
    socket = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      /* already closed */
    }
  }

  function isOpen(): boolean {
    return !disposed && socket !== null && socket.readyState === WebSocket.OPEN;
  }

  return {
    connect(input) {
      if (disposed) return false;
      dropSocket();
      const base =
        wsBase ??
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}`;
      const url =
        `${base.replace(/\/+$/, "")}/ws?code=${encodeURIComponent(input.code)}` +
        `&name=${encodeURIComponent(input.name)}&party=${encodeURIComponent(input.party)}`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch {
        return false;
      }
      socket = ws;
      ws.onopen = () => {
        if (disposed || socket !== ws) return;
        onEvent({ type: "open" });
      };
      ws.onmessage = (event) => {
        if (disposed || socket !== ws) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (typeof parsed !== "object" || parsed === null) return;
        const msg = parsed as ServerMessage;
        if (msg.type === "state") {
          onEvent({ type: "state", state: msg });
        } else if (msg.type === "chat") {
          onEvent({ type: "chat", message: msg.message });
        } else if (msg.type === "error") {
          onEvent({ type: "error", message: msg.message });
        }
      };
      ws.onerror = () => {
        if (disposed || socket !== ws) return;
        onEvent({ type: "error", message: UNREACHABLE });
      };
      ws.onclose = (event) => {
        if (disposed || socket !== ws) return;
        socket = null;
        onEvent({ type: "close", code: event.code, wasClean: event.wasClean });
      };
      return true;
    },

    send(payload) {
      if (!isOpen() || !socket) return false;
      try {
        socket.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    },

    close() {
      disposed = true;
      dropSocket();
    },

    isOpen,
  };
}
