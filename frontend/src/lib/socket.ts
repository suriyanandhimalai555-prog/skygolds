import { io, type Socket } from "socket.io-client";
import { getToken } from "./authToken";

// Socket.io connects to the backend. In dev Vite proxies /socket.io → :3001, so
// the default (same-origin) connection works. In prod the backend lives on a
// different origin, so we connect to VITE_API_URL explicitly. Auth is the Bearer
// token passed in the handshake (the backend verifies it in io.use).
const SOCKET_URL = import.meta.env.VITE_API_URL || undefined;

let _socket: Socket | null = null;

export function getSocket(): Socket {
  if (!_socket) {
    _socket = io(SOCKET_URL, {
      auth: { token: getToken() },
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      reconnectionDelayMax: 15_000,
      // path defaults to /socket.io — matches Vite proxy config
    });
    // Refresh the token on every reconnect attempt so a token obtained after the
    // socket was created (e.g. a fresh login) is used.
    _socket.on("reconnect_attempt", () => {
      if (_socket) _socket.auth = { token: getToken() };
    });
  }
  return _socket;
}

export function disconnectSocket(): void {
  if (_socket) {
    _socket.disconnect();
    _socket = null;
  }
}
