// Parameterized SQL only — member notifications.
import { query, queryOne } from "../db/query";
import type { TxClient } from "../db/tx";
import type { NotificationRow, NotificationType, NotificationRefType } from "../types";

export interface InsertNotificationInput {
  userId: string;
  type: NotificationType;
  title: string;
  body: string | null;
  refType: NotificationRefType | null;
  refId: string | null;
}

/** Always called with the caller's tx client so the notification commits/rolls back with the event. */
export async function insertNotification(
  client: TxClient,
  n: InsertNotificationInput
): Promise<void> {
  await client.query(
    `INSERT INTO notifications (user_id, type, title, body, ref_type, ref_id)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [n.userId, n.type, n.title, n.body, n.refType, n.refId]
  );
}

export async function listNotifications(
  userId: string,
  limit: number,
  offset: number,
  unreadOnly: boolean
): Promise<NotificationRow[]> {
  const res = await query<NotificationRow>(
    `SELECT * FROM notifications
     WHERE user_id = $1 ${unreadOnly ? "AND read_at IS NULL" : ""}
     ORDER BY created_at DESC, id DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset]
  );
  return res.rows;
}

export async function countNotifications(userId: string, unreadOnly: boolean): Promise<number> {
  const row = await queryOne<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM notifications
     WHERE user_id = $1 ${unreadOnly ? "AND read_at IS NULL" : ""}`,
    [userId]
  );
  return row?.total ?? 0;
}

/** Marks one notification read. Returns null when it doesn't exist or isn't the user's. */
export async function markNotificationRead(
  userId: string,
  id: string
): Promise<NotificationRow | null> {
  return queryOne<NotificationRow>(
    `UPDATE notifications
     SET read_at = COALESCE(read_at, now())
     WHERE id = $1 AND user_id = $2
     RETURNING *`,
    [id, userId]
  );
}

export async function markAllNotificationsRead(userId: string): Promise<number> {
  const res = await query(
    `UPDATE notifications SET read_at = now()
     WHERE user_id = $1 AND read_at IS NULL`,
    [userId]
  );
  return res.rowCount ?? 0;
}
