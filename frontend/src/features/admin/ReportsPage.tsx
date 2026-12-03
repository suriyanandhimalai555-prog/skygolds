/**
 * /admin/reports — platform-wide summary metrics with a date-range filter and
 * CSV exports. Read-only; all money/grams come from the API as strings and are
 * formatted via lib/money.ts.
 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, RefreshCw, TrendingUp, ArrowUpRight, Users, Coins } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { formatINRDisplay, formatGramsDisplay } from "@/lib/money";
import { metalLabel } from "@/lib/metals";
import { getReportSummary, downloadReportCsv, type ExportType } from "@/api/adminReports";
import type { Metal, ReportStatusBucket } from "@/types";

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function MetricCard({ icon: Icon, label, value, sub, chip, iconColor }: {
  icon: typeof TrendingUp; label: string; value: string; sub?: string; chip: string; iconColor: string;
}) {
  return (
    <Card>
      <CardContent className="p-5 flex items-start gap-4">
        <div className={`h-10 w-10 rounded-xl flex items-center justify-center flex-shrink-0 ${chip}`}>
          <Icon className={`h-5 w-5 ${iconColor}`} />
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted">{label}</p>
          <p className="text-lg font-bold tabular text-content truncate">{value}</p>
          {sub && <p className="text-xs text-muted mt-0.5">{sub}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function StatusTable({ title, buckets }: { title: string; buckets: ReportStatusBucket[] }) {
  return (
    <Card>
      <CardContent className="p-0">
        <div className="px-4 py-3 border-b border-hairline"><p className="text-sm font-semibold text-content">{title}</p></div>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-hairline bg-surface-2/50">
              <th className="text-left text-xs font-semibold text-muted px-4 py-2">Status</th>
              <th className="text-right text-xs font-semibold text-muted px-4 py-2">Count</th>
              <th className="text-right text-xs font-semibold text-muted px-4 py-2">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {buckets.length === 0 ? (
              <tr><td colSpan={3} className="px-4 py-4 text-center text-xs text-muted">No data in range</td></tr>
            ) : buckets.map((b) => (
              <tr key={b.status}>
                <td className="px-4 py-2 capitalize text-content">{b.status}</td>
                <td className="px-4 py-2 text-right tabular text-muted">{b.count}</td>
                <td className="px-4 py-2 text-right tabular text-content">{formatINRDisplay(b.amount_inr)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function ReportsPage() {
  const { toast } = useToast();
  const [from, setFrom] = useState(daysAgo(30));
  const [to, setTo] = useState(today());
  const [downloading, setDownloading] = useState<ExportType | null>(null);

  // `to` is a calendar day; widen to end-of-day so the final day is inclusive.
  const range = { from: from || undefined, to: to ? `${to}T23:59:59.999Z` : undefined };

  const { data, isFetching, refetch } = useQuery({
    queryKey: ["admin-reports", from, to],
    queryFn: () => getReportSummary(range),
  });

  const handleExport = async (type: ExportType) => {
    setDownloading(type);
    try {
      const { truncated } = await downloadReportCsv(type, range);
      toast({
        title: `${type} CSV downloaded`,
        description: truncated ? "Capped at 10,000 rows — narrow the date range for the rest." : undefined,
        variant: truncated ? "default" : "success",
      });
    } catch (e) {
      toast({ title: "Export failed", description: (e as Error).message, variant: "error" });
    } finally {
      setDownloading(null);
    }
  };

  const gold = data?.holdings.by_metal.find((m) => m.metal === "gold")?.grams ?? "0";
  const silver = data?.holdings.by_metal.find((m) => m.metal === "silver")?.grams ?? "0";
  const approvedGram = (metal: Metal) =>
    data?.deposits.approved_grams.find((m) => m.metal === metal)?.grams ?? "0";

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">Reports</h1>
          <p className="text-sm text-muted mt-0.5">Platform analytics & CSV exports</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />Refresh
        </Button>
      </div>

      {/* Date range */}
      <Card>
        <CardContent className="p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-xs font-medium text-muted mb-1">From</label>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)}
              className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div>
            <label className="block text-xs font-medium text-muted mb-1">To</label>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)}
              className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500" />
          </div>
          <div className="flex gap-2 ml-auto">
            {(["deposits", "withdrawals", "commissions"] as ExportType[]).map((t) => (
              <Button key={t} variant="outline" size="sm" loading={downloading === t} onClick={() => handleExport(t)}>
                <Download className="h-4 w-4" />{t}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Metric cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <MetricCard icon={TrendingUp} label="Deposits (range)" chip="bg-brand-gradient" iconColor="text-white"
          value={!data ? "…" : formatINRDisplay(data.deposits.total_amount_inr)}
          sub={!data ? "" : `${data.deposits.total_count} total · ${approvedGram("gold")}g Au / ${approvedGram("silver")}g Ag credited`} />
        <MetricCard icon={ArrowUpRight} label="Withdrawals (range)" chip="bg-purple-500/20 border border-purple-500/30" iconColor="text-purple-300"
          value={!data ? "…" : formatINRDisplay(data.withdrawals.total_amount_inr)}
          sub={!data ? "" : `${data.withdrawals.total_count} total`} />
        <MetricCard icon={Coins} label="Commissions (range)" chip="bg-gold-gradient" iconColor="text-gray-900"
          value={!data ? "…" : formatINRDisplay(data.commissions.total_amount_inr)}
          sub={!data ? "" : `${data.commissions.count} payouts · excludes reversed`} />
        <MetricCard icon={Users} label="Users" chip="bg-green-500/20 border border-green-500/30" iconColor="text-green-400"
          value={!data ? "…" : String(data.users.total)}
          sub={!data ? "" : `${data.users.active} active · ${data.users.new_signups} new in range`} />
        <MetricCard icon={Coins} label="Gold held (all users)" chip="bg-gold-gradient" iconColor="text-gray-900"
          value={!data ? "…" : formatGramsDisplay(gold)} sub={metalLabel("gold")} />
        <MetricCard icon={Coins} label="Silver held (all users)" chip="bg-surface-2 border border-hairline" iconColor="text-muted"
          value={!data ? "…" : formatGramsDisplay(silver)} sub={metalLabel("silver")} />
      </div>

      {/* Breakdown tables */}
      {data && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <StatusTable title="Deposits by status" buckets={data.deposits.by_status} />
          <StatusTable title="Withdrawals by status" buckets={data.withdrawals.by_status} />
        </div>
      )}
    </div>
  );
}
