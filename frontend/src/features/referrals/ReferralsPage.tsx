/**
 * /referrals — the member's referral hub.
 *
 *   - Referral code + shareable register link (copy to clipboard)
 *   - Stat cards: direct referrals, total downline, INR earnings, grams earnings
 *   - Downline tree: loads direct children, expands each node on demand
 *     (never fetches the whole tree in one query — per CLAUDE.md)
 *   - Commission history (this member as earner)
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Users2,
  Network,
  Wallet,
  Coins,
  Copy,
  Check,
  ChevronRight,
  ChevronDown,
  UserCheck,
  UserX,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { useToast } from "@/components/ui/Toast";
import { Sk } from "@/components/ui/Skeleton";
import { getReferralSummary, getDownline, listCommissions } from "@/api/referrals";
import { formatINRDisplay, formatGramsShort } from "@/lib/money";
import { formatDateTime } from "@/lib/time";
import type { ReferralSummary, DownlineNode, CommissionRow } from "@/types";

export function ReferralsPage() {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  const { data: summary } = useQuery<ReferralSummary>({
    queryKey: ["referrals", "summary"],
    queryFn: getReferralSummary,
  });

  const { data: commissions, isLoading: commLoading } = useQuery({
    queryKey: ["referrals", "commissions"],
    queryFn: () => listCommissions(50, 0),
  });

  const refLink = summary
    ? `${window.location.origin}/register?ref=${summary.referral_code}`
    : "";

  async function copyLink() {
    if (!refLink) return;
    try {
      await navigator.clipboard.writeText(refLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: "Could not copy", description: "Copy the link manually.", variant: "error" });
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold font-display text-content">Referrals</h1>
        <p className="text-sm text-muted mt-0.5">
          Share your code, grow your network, and track your commission earnings.
        </p>
      </div>

      {/* Referral code + link */}
      <Card>
        <CardHeader>
          <CardTitle>Your referral code</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3 space-y-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-lg font-semibold tracking-wider text-brand-300">
              {summary?.referral_code ?? "…"}
            </span>
          </div>
          <div className="flex items-stretch gap-2">
            <input
              readOnly
              value={refLink}
              className="flex-1 rounded-lg border border-hairline bg-surface-2 px-3 py-2 text-sm text-muted font-mono truncate focus:outline-none"
            />
            <button
              onClick={copyLink}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 transition-colors"
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </CardContent>
      </Card>

      {/* Stat cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Users2} label="Direct referrals" value={String(summary?.direct_count ?? "—")} />
        <StatCard icon={Network} label="Total downline" value={String(summary?.downline_count ?? "—")} />
        <StatCard
          icon={Wallet}
          label="INR earnings"
          value={summary ? formatINRDisplay(summary.earnings_inr) : "—"}
        />
        <StatCard
          icon={Coins}
          label="Grams earnings"
          value={
            summary
              ? summary.earnings_grams.length
                ? summary.earnings_grams
                    .map((g) => `${formatGramsShort(g.grams)} ${g.metal}`)
                    .join(" · ")
                : "0"
              : "—"
          }
        />
      </div>

      {/* Downline tree */}
      <Card>
        <CardHeader>
          <CardTitle>Your downline</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3">
          <DownlineTree parentId={undefined} depth={0} />
        </CardContent>
      </Card>

      {/* Commissions */}
      <Card>
        <CardHeader>
          <CardTitle>Commission history</CardTitle>
        </CardHeader>
        <CardContent className="p-5 pt-3">
          {commLoading ? (
            <div className="space-y-1">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="flex items-center justify-between gap-4 py-2.5 border-b border-hairline last:border-0">
                  <div className="space-y-1.5 flex-1">
                    <Sk className="h-4 w-44 rounded" />
                    <Sk className="h-3 w-28 rounded" />
                  </div>
                  <Sk className="h-4 w-20 rounded" />
                </div>
              ))}
            </div>
          ) : (commissions?.data.length ?? 0) === 0 ? (
            <p className="text-sm text-muted">No commissions earned yet.</p>
          ) : (
            <ul className="divide-y divide-hairline">
              {commissions!.data.map((c: CommissionRow) => (
                <li key={c.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm text-content">
                      From <span className="font-medium">{c.source_name}</span>
                      <span className="text-muted"> · L{c.level}</span>
                    </p>
                    <p className="text-xs text-muted">{formatDateTime(c.earned_at)}</p>
                  </div>
                  <span className="text-sm font-medium text-green-400 whitespace-nowrap">
                    {c.payout_form === "inr_wallet"
                      ? `+${formatINRDisplay(c.amount_inr ?? "0")}`
                      : `+${formatGramsShort(c.grams ?? "0")} ${c.metal}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
}) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="flex items-center gap-2 text-muted">
          <Icon className="h-4 w-4" />
          <span className="text-xs font-medium uppercase tracking-wide">{label}</span>
        </div>
        <p className="mt-2 text-lg font-semibold text-content truncate">{value}</p>
      </CardContent>
    </Card>
  );
}

/** One level of the downline; children load lazily when a node is expanded. */
function DownlineTree({ parentId, depth }: { parentId: string | undefined; depth: number }) {
  const { data, isLoading } = useQuery({
    queryKey: ["referrals", "downline", parentId ?? "self"],
    queryFn: () => getDownline(parentId, 100, 0),
  });

  if (isLoading) {
    return (
      <div className="space-y-1">
        {[...Array(depth === 0 ? 3 : 2)].map((_, i) => (
          <div key={i} className="flex items-center gap-2 py-1.5">
            <Sk className="h-5 w-5 rounded" />
            <Sk className="h-5 w-5 rounded" />
            <Sk className="h-4 w-32 rounded" />
            <Sk className="h-3 w-16 rounded" />
          </div>
        ))}
      </div>
    );
  }
  const nodes = data?.data ?? [];
  if (nodes.length === 0) {
    return depth === 0 ? (
      <p className="text-sm text-muted">You have no referrals yet. Share your link to get started.</p>
    ) : null;
  }

  return (
    <ul className={depth > 0 ? "ml-4 border-l border-hairline pl-3 space-y-1" : "space-y-1"}>
      {nodes.map((node) => (
        <DownlineNodeRow key={node.id} node={node} depth={depth} />
      ))}
    </ul>
  );
}

function DownlineNodeRow({ node, depth }: { node: DownlineNode; depth: number }) {
  const [expanded, setExpanded] = useState(false);
  const hasChildren = node.child_count > 0;

  return (
    <li>
      <div className="flex items-center gap-2 py-1.5">
        <button
          onClick={() => hasChildren && setExpanded((e) => !e)}
          className={`flex h-5 w-5 items-center justify-center rounded ${
            hasChildren ? "text-muted hover:text-content hover:bg-surface-2" : "invisible"
          }`}
          aria-label={expanded ? "Collapse" : "Expand"}
        >
          {expanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </button>
        {node.is_active ? (
          <UserCheck className="h-4 w-4 text-green-400 flex-shrink-0" />
        ) : (
          <UserX className="h-4 w-4 text-red-400 flex-shrink-0" />
        )}
        <span className="text-sm text-content">{node.full_name}</span>
        <span className="font-mono text-xs text-muted">{node.referral_code}</span>
        {hasChildren && (
          <span className="text-xs text-muted">· {node.child_count} ref{node.child_count > 1 ? "s" : ""}</span>
        )}
      </div>
      {expanded && hasChildren && <DownlineTree parentId={node.id} depth={depth + 1} />}
    </li>
  );
}
