import { api } from "./client";
import type { NotificationRow, NotificationsResponse } from "../types";

export async function listNotifications(
  limit = 20,
  offset = 0,
  unreadOnly = false
): Promise<NotificationsResponse> {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
  if (unreadOnly) qs.set("unread", "1");
  return api.get<NotificationsResponse>(`/notifications?${qs.toString()}`);
}

export async function getUnreadNotificationCount(): Promise<number> {
  const res = await api.get<{ unread_count: number }>("/notifications/unread-count");
  return res.unread_count;
}

export async function markNotificationRead(id: string): Promise<NotificationRow> {
  return api.post<NotificationRow>(`/notifications/${id}/read`);
}

export async function markAllNotificationsRead(): Promise<{ updated: number }> {
  return api.post<{ updated: number }>("/notifications/read-all");
}
