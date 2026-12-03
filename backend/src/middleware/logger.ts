import pino from "pino";
import { config } from "../config/env";

export const logger = pino({
  level: config.NODE_ENV === "test" ? "silent" : "info",
  transport:
    config.NODE_ENV === "development"
      ? { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard" } }
      : undefined,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.password",
      "*.password_hash",
      "*.secret",
      "*.token",
      "*.payment_details",
    ],
    censor: "[REDACTED]",
  },
});
