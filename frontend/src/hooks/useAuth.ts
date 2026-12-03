import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { login, logout, getSession, forgotPassword, LoginInput } from "../api/auth";
import { setToken, clearToken } from "../lib/authToken";
import { SessionUser } from "../types";

export const AUTH_KEY = ["auth", "session"];

export function useSession() {
  return useQuery<SessionUser | null>({
    queryKey: AUTH_KEY,
    queryFn: getSession,
    staleTime: Infinity,        // session only changes on explicit login/logout
    gcTime: Infinity,           // never evict from cache
    refetchOnWindowFocus: false, // window focus must not wipe a valid session
    refetchOnReconnect: false,
    retry: false,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: LoginInput) => login(input),
    onSuccess: (data) => {
      setToken(data.token);
      queryClient.setQueryData(AUTH_KEY, {
        userId: data.user.id,
        role: data.user.role,
        email: data.user.email,
      } satisfies SessionUser);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: logout,
    onSuccess: () => {
      clearToken();
      queryClient.setQueryData(AUTH_KEY, null);
      queryClient.clear();
    },
  });
}

export function useForgotPassword() {
  return useMutation({
    mutationFn: ({ identifier, note }: { identifier: string; note?: string }) =>
      forgotPassword(identifier, note),
  });
}
