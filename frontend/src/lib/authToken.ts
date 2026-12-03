// Bearer auth token storage. The token is sent in the Authorization header on
// every API request and in the socket.io handshake. Stored in localStorage so it
// survives page reloads (the app re-authenticates via the header, no cookie).
const TOKEN_KEY = "gs_token";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* storage unavailable (private mode / disabled) — ignore */
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}
