import { ClipboardList, Users, Settings, ArrowUpDown, GitBranch, BarChart3 } from "lucide-react";
import { Link } from "react-router-dom";
import { CardContent } from "@/components/ui/Card";
import { useSession } from "@/hooks/useAuth";

const quickLinks = [
  {
    to:    "/admin/deposits",
    icon:  ClipboardList,
    label: "Deposit Queue",
    desc:  "Review & approve deposits",
    // gradient chip style
    chip: "bg-brand-gradient",
    iconColor: "text-white",
  },
  {
    to:    "/admin/withdrawals",
    icon:  ArrowUpDown,
    label: "Withdrawal Queue",
    desc:  "Process withdrawals",
    chip: "bg-purple-500/20 border border-purple-500/30",
    iconColor: "text-purple-300",
  },
  {
    to:    "/admin/users",
    icon:  Users,
    label: "Users",
    desc:  "View & manage users",
    chip: "bg-green-500/20 border border-green-500/30",
    iconColor: "text-green-400",
  },
  {
    to:    "/admin/referral-rules",
    icon:  GitBranch,
    label: "Referral Rules",
    desc:  "Configure commission rules",
    chip: "bg-gold-gradient",
    iconColor: "text-gray-900",
  },
  {
    to:    "/admin/settings",
    icon:  Settings,
    label: "Settings",
    desc:  "Price, deposit & system config",
    chip: "bg-surface-2 border border-hairline",
    iconColor: "text-muted",
  },
  {
    to:    "/admin/reports",
    icon:  BarChart3,
    label: "Reports",
    desc:  "Analytics & CSV exports",
    chip: "bg-brand-500/20 border border-brand-500/30",
    iconColor: "text-brand-300",
  },
];

export function AdminDashboardPage() {
  const { data: session } = useSession();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold font-display text-content">Admin Dashboard</h1>
        <p className="text-sm text-muted mt-0.5">
          Signed in as <strong className="text-content">{session?.email}</strong> ·{" "}
          <span className="capitalize">{session?.role?.replace("_", " ")}</span>
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {quickLinks.map((item) => (
          <Link key={item.to} to={item.to} className="group block">
            <div className="rounded-2xl border border-hairline bg-surface shadow-card transition-all duration-200 group-hover:shadow-card-hover group-hover:border-brand-500/30 group-hover:-translate-y-0.5 cursor-pointer">
              <CardContent className="p-5 flex items-start gap-4">
                <div className={`h-10 w-10 rounded-xl flex items-center justify-center flex-shrink-0 ${item.chip}`}>
                  <item.icon className={`h-5 w-5 ${item.iconColor}`} />
                </div>
                <div>
                  <p className="text-sm font-semibold text-content">{item.label}</p>
                  <p className="text-xs text-muted mt-0.5">{item.desc}</p>
                </div>
              </CardContent>
            </div>
          </Link>
        ))}
      </div>

      {/* Platform status */}
      <div className="rounded-2xl border border-brand-500/25 p-5"
           style={{ background: "rgba(42,143,232,0.08)" }}>
        <p className="text-sm font-semibold text-brand-300">Platform ready</p>
        <p className="text-sm text-muted mt-1">
          Authentication, prices, deposits, withdrawals, referrals, reporting, and the audit log are live.
        </p>
      </div>
    </div>
  );
}
