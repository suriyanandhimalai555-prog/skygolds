import type http from "http";
import { Server } from "socket.io";
import { logger } from "./middleware/logger";
import { verifyAuthToken, AuthTokenPayload } from "./lib/jwt";

export function createSocketServer(
  httpServer: http.Server,
  allowedOrigins: Set<string>
): Server {
  const io = new Server(httpServer, {
    cors: {
      // Same allowlist as the HTTP API so the socket isn't rejected cross-domain.
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.has(origin)) return cb(null, true);
        cb(new Error(`CORS: origin ${origin} not allowed`));
      },
      methods: ["GET", "POST"],
    },
    transports: ["websocket", "polling"],
    // path defaults to /socket.io (Vite proxy already forwards /socket.io → :3001)
  });

  // Authenticate every connection with the Bearer token passed in the handshake
  // (socket.handshake.auth.token on the client). Mirrors the HTTP auth model.
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error("UNAUTHORIZED"));
    try {
      const payload = verifyAuthToken(token);
      (socket.data as { user: AuthTokenPayload }).user = payload;
      next();
    } catch {
      next(new Error("UNAUTHORIZED"));
    }
  });

  io.on("connection", (socket) => {
    const user = (socket.data as { user: AuthTokenPayload }).user;
    logger.debug({ socketId: socket.id, userId: user.userId }, "socket connected");

    socket.on("disconnect", (reason) => {
      logger.debug({ socketId: socket.id, reason }, "socket disconnected");
    });
  });

  return io;
}
