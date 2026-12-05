import { api, ApiError } from "./client";
import { User, SessionUser } from "../types";

export interface LoginInput {
  /** Username or mobile number. */
  identifier: string;
  password: string;
}

export interface RegisterInput {
  /** Optional contact address. */
  email?: string;
  username: string;
  password: string;
  full_name: string;
  phone: string;
  referral_code: string;
}

interface AuthResponse {
  token: string;
  user: Pick<User, "id" | "email" | "username" | "role" | "full_name" | "referral_code">;
}

export async function login(input: LoginInput): Promise<AuthResponse> {
  return api.post<AuthResponse>("/auth/login", input);
}

export async function register(input: RegisterInput): Promise<AuthResponse> {
  return api.post<AuthResponse>("/auth/register", input);
}

export async function logout(): Promise<void> {
  await api.post("/auth/logout");
}

export async function getSession(): Promise<SessionUser | null> {
  try {
    return await api.get<SessionUser>("/auth/me", { skipAuthRedirect: true });
  } catch (err) {
    // Only treat a real 401 as "no session". Network errors or 5xx must throw
    // so TanStack Query keeps the previous cached session instead of wiping it.
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export async function getMe(): Promise<{ user: User }> {
  return api.get<{ user: User }>("/me");
}

export async function forgotPassword(
  identifier: string,
  note?: string
): Promise<{ ok: boolean }> {
  return api.post<{ ok: boolean }>("/auth/forgot-password", { identifier, note });
}

export async function updateProfile(data: {
  address?: string | null;
  phone?: string | null;
}): Promise<{ user: User }> {
  return api.patch<{ user: User }>("/me/profile", data);
}
