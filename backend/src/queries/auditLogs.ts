import { query, queryOne } from "../db/query";
import type { AuditLogRow } from "../types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ListAuditLogsParams {
  limit: number;
  offset: number;
  action?: string;
  entityType?: string;
  actorId?: string;
  from?: string;
  to?: string;
}

// ── List (paginated, filterable, newest first) ─────────────────────────────────

export async function listAuditLogs(
  params: ListAuditLogsParams
): Promise<{ rows: AuditLogRow[]; total: number }> {
  const conditions: string[] = [];
  const values: unknown[] = [];
  let i = 1;

  if (params.action) {
    conditions.push(`a.action = $${i++}`);
    values.push(params.action);
  }
  if (params.entityType) {
    conditions.push(`a.entity_type = $${i++}`);
    values.push(params.entityType);
  }
  if (params.actorId) {
    // A malformed uuid would make Postgres throw on the comparison; guard it so
    // we simply return no rows instead (consistent with findUserById et al.).
    if (!UUID_RE.test(params.actorId)) return { rows: [], total: 0 };
    conditions.push(`a.actor_id = $${i++}`);
    values.push(params.actorId);
  }
  if (params.from) {
    conditions.push(`a.created_at >= $${i++}`);
    values.push(params.from);
  }
  if (params.to) {
    conditions.push(`a.created_at <= $${i++}`);
    values.push(params.to);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  const [rows, countRow] = await Promise.all([
    query<AuditLogRow>(
      `SELECT a.id, a.action, a.entity_type, a.entity_id,
              a.old_value, a.new_value, host(a.ip) AS ip, a.created_at,
              a.actor_id, u.full_name AS actor_name, COALESCE(u.email::text, u.username::text, u.phone) AS actor_email
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.actor_id
       ${where}
       ORDER BY a.created_at DESC
       LIMIT $${i} OFFSET $${i + 1}`,
      [...values, params.limit, params.offset]
    ),
    queryOne<{ total: string }>(
      `SELECT COUNT(*) AS total FROM audit_logs a ${where}`,
      values
    ),
  ]);

  return { rows: rows.rows, total: parseInt(countRow?.total ?? "0", 10) };
}

// ── Distinct filter values for the viewer's dropdowns ──────────────────────────

export async function getAuditMeta(): Promise<{
  actions: string[];
  entity_types: string[];
}> {
  const [actions, entityTypes] = await Promise.all([
    query<{ action: string }>(
      `SELECT DISTINCT action FROM audit_logs ORDER BY action`
    ),
    query<{ entity_type: string }>(
      `SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type`
    ),
  ]);
  return {
    actions: actions.rows.map((r) => r.action),
    entity_types: entityTypes.rows.map((r) => r.entity_type),
  };
}
