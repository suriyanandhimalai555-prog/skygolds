/**
 * /admin/audit — read-only viewer over the append-only audit_logs table.
 * Filter by action / entity type / date range; expand a row to see the
 * old → new value diff. No mutations happen here.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { formatDateTime } from "@/lib/time";
import { listAuditLogs, getAuditMeta } from "@/api/adminAuditLogs";
import type { AuditLogRow } from "@/types";

const PAGE_SIZE = 20;

function ActionBadge({ action }: { action: string }) {
  const a = action.toLowerCase();
  const tone = a.includes("reject") || a.includes("cancel") || a.includes("reverse")
    ? "bg-red-500/15 text-red-300 border-red-500/25"
    : a.includes("approve") || a.includes("resolve") || a.includes("paid")
    ? "bg-green-500/15 text-green-300 border-green-500/25"
    : a.includes("create") || a.includes("update")
    ? "bg-blue-500/15 text-blue-300 border-blue-500/25"
    : "bg-surface-2 text-muted border-hairline";
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${tone}`}>
      {action}
    </span>
  );
}

function DetailModal({ row, onClose }: { row: AuditLogRow; onClose: () => void }) {
  const show = (v: unknown) =>
    v == null ? <span className="text-muted">—</span> : (
      <pre className="text-xs text-content whitespace-pre-wrap break-all bg-surface-2 rounded-lg p-3 overflow-auto max-h-64">
        {JSON.stringify(v, null, 2)}
      </pre>
    );
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-lg mx-4 card-glass p-6 space-y-4 animate-slide-up" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-base font-semibold text-content"><ActionBadge action={row.action} /></h2>
            <p className="text-xs text-muted mt-1">
              {row.entity_type}{row.entity_id ? ` · ${row.entity_id}` : ""}
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div><p className="text-xs text-muted mb-0.5">Actor</p><p className="text-content">{row.actor_name ?? row.actor_email ?? "System"}</p></div>
          <div><p className="text-xs text-muted mb-0.5">When</p><p className="text-content">{formatDateTime(row.created_at)}</p></div>
          <div><p className="text-xs text-muted mb-0.5">IP</p><p className="text-content font-mono">{row.ip ?? "—"}</p></div>
        </div>
        <div><p className="text-xs font-semibold text-muted mb-1">Old value</p>{show(row.old_value)}</div>
        <div><p className="text-xs font-semibold text-muted mb-1">New value</p>{show(row.new_value)}</div>
      </div>
    </div>
  );
}

function FilterSelect({ label, value, onChange, options }: {
  label: string; value: string; onChange: (v: string) => void; options: string[];
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      <select
        className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
        value={value} onChange={(e) => onChange(e.target.value)}
      >
        <option value="">All</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

export function AuditLogPage() {
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  const [detail, setDetail] = useState<AuditLogRow | null>(null);

  const { data: meta } = useQuery({ queryKey: ["audit-meta"], queryFn: getAuditMeta });

  const offset = page * PAGE_SIZE;
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["audit-logs", action, entityType, from, to, offset],
    queryFn: () => listAuditLogs({
      action: action || undefined,
      entity_type: entityType || undefined,
      // date inputs are yyyy-mm-dd; widen `to` to end-of-day so it's inclusive.
      from: from || undefined,
      to: to ? `${to}T23:59:59.999Z` : undefined,
      limit: PAGE_SIZE,
      offset,
    }),
  });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  return (
    <div className="space-y-5">
      {detail && <DetailModal row={detail} onClose={() => setDetail(null)} />}

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Audit Log</h1>
          <p className="text-sm text-muted mt-0.5">{total} events</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />Refresh
        </Button>
      </div>

      <Card>
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          <FilterSelect label="Action" value={action} onChange={(v) => { setAction(v); setPage(0); }} options={meta?.actions ?? []} />
          <FilterSelect label="Entity" value={entityType} onChange={(v) => { setEntityType(v); setPage(0); }} options={meta?.entity_types ?? []} />
          <div>
            <label className="block text-xs font-medium text-muted mb-1">From</label>
            <input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }}
              className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted mb-1">To</label>
            <input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }}
              className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          {(action || entityType || from || to) && (
            <Button variant="ghost" size="sm" onClick={() => { setAction(""); setEntityType(""); setFrom(""); setTo(""); setPage(0); }}>
              Clear
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">When</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Actor</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Action</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Entity</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={8} cols={5} />
              ) : rows.length === 0 ? (
                <tr><td colSpan={5} className="p-8 text-center text-sm text-muted">No audit events found</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-3">
                      <p className="text-content">{r.actor_name ?? "System"}</p>
                      {r.actor_email && <p className="text-xs text-muted">{r.actor_email}</p>}
                    </td>
                    <td className="px-4 py-3"><ActionBadge action={r.action} /></td>
                    <td className="px-4 py-3 text-xs">
                      <span className="text-content">{r.entity_type}</span>
                      {r.entity_id && <span className="block text-muted font-mono">{r.entity_id.slice(0, 8)}…</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => setDetail(r)}>Details</Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">Page {page + 1} of {totalPages}</span>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
              <ChevronLeft className="h-4 w-4" />Prev
            </Button>
            <Button variant="outline" size="sm" disabled={page >= totalPages - 1} onClick={() => setPage((p) => p + 1)}>
              Next<ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
