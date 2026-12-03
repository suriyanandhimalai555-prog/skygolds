/**
 * /notifications — the member's notifications (deposit/withdrawal/KYC outcomes
 * and referral commissions). Written server-side inside each business
 * transaction; this page only reads them and manages read state.
 */
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleX,
  Coins,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  Banknote,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "@/api/notifications";
import { formatDateTime, fromNow } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { NotificationRow, NotificationType } from "@/types";

const PAGE_SIZE = 20;

const ICONS: Record<NotificationType, { icon: typeof Bell; className: string }> = {
  deposit_approved:    { icon: CircleCheck, className: "text-green-400 bg-green-500/10" },
  deposit_rejected:    { icon: CircleX,     className: "text-red-400 bg-red-500/10" },
  commission_earned:   { icon: Coins,       className: "text-gold-400 bg-amber-500/10" },
  withdrawal_approved: { icon: Banknote,    className: "text-brand-400 bg-brand-500/10" },
  withdrawal_paid:     { icon: CircleCheck, className: "text-green-400 bg-green-500/10" },
  withdrawal_rejected: { icon: CircleX,     className: "text-red-400 bg-red-500/10" },
  kyc_approved:        { icon: ShieldCheck, className: "text-green-400 bg-green-500/10" },
  kyc_rejected:        { icon: ShieldX,     className: "text-red-400 bg-red-500/10" },
};

/** Where clicking a notification takes the member. */
export function notificationLink(n: Pick<NotificationRow, "type" | "ref_type" | "ref_id">): string | null {
  if (n.type === "commission_earned") return "/referrals";
  switch (n.ref_type) {
    case "deposit":      return n.ref_id ? `/deposits/${n.ref_id}` : "/deposits";
    case "withdrawal":   return "/withdrawals";
    case "kyc_document": return "/profile";
    default:             return null;
  }
}

export function NotificationsPage() {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(0);
  const offset = page * PAGE_SIZE;
  const navigate = useNavigate();
  const qc = useQueryClient();

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["notifications", unreadOnly, offset],
    queryFn: () => listNotifications(PAGE_SIZE, offset, unreadOnly),
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["notifications"] });
    qc.invalidateQueries({ queryKey: ["notifications-unread-count"] });
  };

  const markOne = useMutation({ mutationFn: markNotificationRead, onSuccess: invalidate });
  const markAll = useMutation({ mutationFn: markAllNotificationsRead, onSuccess: invalidate });

  const rows = data?.data ?? [];
  const total = data?.page.total ?? 0;
  const unreadCount = data?.unread_count ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  const open = (n: NotificationRow) => {
    if (!n.read_at) markOne.mutate(n.id);
    const to = notificationLink(n);
    if (to) navigate(to);
  };

  const switchFilter = (next: boolean) => {
    setUnreadOnly(next);
    setPage(0);
  };

  return (
    <div className="space-y-5 pb-24 lg:pb-0">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Notifications</h1>
          <p className="text-sm text-muted mt-0.5">
            {unreadCount > 0 ? `${unreadCount} unread` : "You're all caught up"}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            <RefreshCw className={cn("h-4 w-4", isFetching && "animate-spin")} />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => markAll.mutate()}
            disabled={unreadCount === 0 || markAll.isPending}
          >
            <CheckCheck className="h-4 w-4" />
            Mark all read
          </Button>
        </div>
      </div>

      {/* Filter tabs */}
      <div className="inline-flex rounded-lg border border-hairline bg-surface-2 p-0.5" role="tablist">
        {([false, true] as const).map((u) => (
          <button
            key={String(u)}
            role="tab"
            aria-selected={unreadOnly === u}
            onClick={() => switchFilter(u)}
            className={cn(
              "px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
              unreadOnly === u ? "bg-white/10 text-content" : "text-muted hover:text-content"
            )}
          >
            {u ? "Unread" : "All"}
          </button>
        ))}
      </div>

      {/* List */}
      <Card>
        <CardContent className="p-0 divide-y divide-hairline">
          {isLoading ? (
            [...Array(5)].map((_, i) => (
              <div key={i} className="flex gap-3 px-4 py-4">
                <div className="skeleton h-9 w-9 rounded-full" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-4 w-40 rounded" />
                  <div className="skeleton h-3 w-3/4 rounded" />
                </div>
              </div>
            ))
          ) : rows.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <Bell className="h-8 w-8 mx-auto text-muted" />
              <p className="text-sm text-muted">
                {unreadOnly ? "No unread notifications." : "No notifications yet. Updates on your deposits, withdrawals and KYC will appear here."}
              </p>
            </div>
          ) : (
            rows.map((n) => {
              const { icon: Icon, className } = ICONS[n.type] ?? { icon: Bell, className: "text-muted bg-white/5" };
              const unread = !n.read_at;
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => open(n)}
                  className={cn(
                    "w-full text-left flex gap-3 px-4 py-4 transition-colors hover:bg-white/3",
                    unread && "bg-brand-500/5"
                  )}
                >
                  <span className={cn("flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full", className)}>
                    <Icon className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-3">
                      <span className={cn("text-sm", unread ? "font-semibold text-content" : "font-medium text-content/80")}>
                        {n.title}
                      </span>
                      <span className="flex items-center gap-2 flex-shrink-0">
                        <span className="text-xs text-muted" title={formatDateTime(n.created_at)}>
                          {fromNow(n.created_at)}
                        </span>
                        {unread && <span className="h-2 w-2 rounded-full bg-brand-400" aria-label="Unread" />}
                      </span>
                    </span>
                    {n.body && <span className="block text-sm text-muted mt-0.5">{n.body}</span>}
                  </span>
                </button>
              );
            })
          )}
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted">
            Page {page + 1} of {totalPages}
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p - 1)} disabled={page === 0}>
              <ChevronLeft className="h-4 w-4" />
              Previous
            </Button>
            <Button variant="outline" size="sm" onClick={() => setPage((p) => p + 1)} disabled={page + 1 >= totalPages}>
              Next
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
