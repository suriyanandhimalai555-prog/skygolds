/**
 * Member-area shell — light theme.
 *
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ logo            🔔  (avatar)  [DEPOSIT] [WITHDRAW]   ☰  │  white top bar
 *   ├──────────────────────────────────────────────────────────┤
 *   │ 💼 Total Balance : ₹x               👤 name             │  blue balance strip
 *   │            ⟳ Holdings : 1.2 g Gold · 3 g Silver          │
 *   ├──────────────────────────────────────────────────────────┤
 *   │ (desktop: light sidebar) │ page content on grey canvas   │
 *   └──────────────────────────────────────────────────────────┘
 *
 * The `theme-light` class goes on <html> (not this subtree) so the body,
 * overscroll area and toasts — which render outside the shell — turn light too.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpDown,
  Bell,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  PlusCircle,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  User,
  UserCircle2,
  Users2,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useLogout, useSession } from "@/hooks/useAuth";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useDashboard } from "@/hooks/useDashboard";
import { useToast } from "@/components/ui/Toast";
import { Logo } from "@/components/Logo";
import { FloatingSupport } from "@/components/support/FloatingSupport";
import { getUnreadNotificationCount } from "@/api/notifications";
import { formatINRDisplay, formatGramsShort, parseDecimal } from "@/lib/money";
import { metalLabel, quantityUnit } from "@/lib/metals";
import type { Metal } from "@/types";

const navItems = [
  { to: "/dashboard",     icon: LayoutDashboard, label: "Dashboard" },
  { to: "/buy",           icon: ShoppingCart,    label: "Buy" },
  { to: "/invest",        icon: TrendingUp,      label: "Investment" },
  { to: "/wallet/add",    icon: PlusCircle,      label: "Add Money" },
  { to: "/deposits",      icon: FileText,        label: "My Deposits" },
  { to: "/wallet",        icon: Wallet,          label: "Wallet" },
  { to: "/withdrawals",   icon: ArrowUpDown,     label: "Withdrawals" },
  { to: "/referrals",     icon: Users2,          label: "Referrals" },
  { to: "/notifications", icon: Bell,            label: "Notifications" },
  { to: "/profile",       icon: User,            label: "Profile" },
];

/** Applies the light theme to <html> while the member area is mounted. */
function useLightTheme() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("theme-light");
    return () => root.classList.remove("theme-light");
  }, []);
}

export function UserShell() {
  useLightTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: session } = useSession();
  const { data: config } = usePublicConfig();
  const { data: dash } = useDashboard();
  const logout = useLogout();
  const navigate = useNavigate();
  const location = useLocation();
  const { toast } = useToast();

  // Close the drawer whenever the route changes.
  useEffect(() => setMenuOpen(false), [location.pathname]);

  // Bell badge: cheap unread-count poll. Silent on failure (e.g. 503 during
  // maintenance) — the badge just doesn't render.
  const { data: unreadCount = 0 } = useQuery({
    queryKey: ["notifications-unread-count"],
    queryFn: getUnreadNotificationCount,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 15_000,
    retry: false,
  });

  const handleLogout = async () => {
    await logout.mutateAsync();
    toast({ title: "Logged out", variant: "default" });
    navigate("/login");
  };

  const displayName = session?.email?.split("@")[0] ?? "Member";
  const heldMetals = (dash?.holdings ?? []).filter((h) => parseDecimal(h.grams).gt(0));

  const NavList = ({ onNavigate }: { onNavigate?: () => void }) => (
    <nav className="space-y-0.5">
      {navItems.map(({ to, icon: Icon, label }) => (
        <NavLink
          key={to}
          to={to}
          // "/wallet" must not also light up on "/wallet/add"
          end={to === "/wallet"}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
              isActive
                ? "bg-brand-50 text-brand-700"
                : "text-muted hover:bg-black/[0.04] hover:text-content"
            )
          }
        >
          <Icon className="h-[18px] w-[18px] flex-shrink-0" />
          <span className="flex-1">{label}</span>
          {to === "/notifications" && unreadCount > 0 && (
            <span className="rounded-full bg-red-500 px-1.5 text-[10px] font-semibold leading-4 text-white">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </NavLink>
      ))}
    </nav>
  );

  const AccountFooter = () => (
    <div className="border-t border-hairline pt-3 mt-3 space-y-3">
      <div className="flex items-center gap-3 px-2">
        <UserCircle2 className="h-9 w-9 text-muted flex-shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-content truncate">{session?.email}</p>
          <p className="text-xs text-muted capitalize">{session?.role?.replace("_", " ")}</p>
        </div>
        <button
          onClick={handleLogout}
          className="p-2 rounded-md text-muted hover:text-red-600 hover:bg-red-50 transition-colors"
          title="Log out"
          aria-label="Log out"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
      {(config?.support_email || config?.support_phone) && (
        <div className="px-2 text-xs text-muted leading-relaxed">
          <span className="font-medium text-content">Need help? </span>
          {config?.support_email && (
            <a href={`mailto:${config.support_email}`} className="hover:text-brand-600">
              {config.support_email}
            </a>
          )}
          {config?.support_phone && <span className="block">{config.support_phone}</span>}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-full bg-canvas">
      {/* ── Top bar ─────────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 bg-white border-b border-hairline">
        <div className="flex items-center gap-2 px-3 sm:px-5 h-16">
          <Link to="/dashboard" className="flex-shrink-0">
            <Logo size="sm" className="hidden sm:flex" />
            <Logo size="sm" showWordmark={false} className="sm:hidden" />
          </Link>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2.5">
            <NavLink
              to="/notifications"
              aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
              className="relative p-2 rounded-full text-content hover:bg-black/[0.05] transition-colors"
            >
              <Bell className="h-5 w-5" fill="currentColor" />
              {unreadCount > 0 && (
                <span className="absolute top-0.5 right-0.5 min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-red-500 text-[10px] font-semibold leading-[1.1rem] text-white text-center tabular">
                  {unreadCount > 99 ? "99+" : unreadCount}
                </span>
              )}
            </NavLink>

            <Link
              to="/profile"
              aria-label="Profile"
              className="hidden sm:flex h-9 w-9 rounded-full bg-slate-500 text-white items-center justify-center ring-2 ring-white shadow"
            >
              <span className="text-sm font-semibold">{displayName[0]?.toUpperCase()}</span>
            </Link>

            <Link
              to="/wallet/add"
              className="inline-flex items-center gap-1.5 rounded-lg bg-deposit-gradient px-3 sm:px-4 h-10 text-xs sm:text-sm font-bold uppercase tracking-wide text-white shadow-sm hover:brightness-105"
            >
              <ArrowUpFromLine className="h-4 w-4" />
              Deposit
            </Link>
            <Link
              to="/withdrawals"
              className="inline-flex items-center gap-1.5 rounded-lg bg-withdraw-gradient px-3 sm:px-4 h-10 text-xs sm:text-sm font-bold uppercase tracking-wide text-white shadow-sm hover:brightness-105"
            >
              <ArrowDownToLine className="h-4 w-4" />
              Withdraw
            </Link>

            <button
              className="lg:hidden p-2 rounded-md text-content hover:bg-black/[0.05]"
              onClick={() => setMenuOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-6 w-6" />
            </button>
          </div>
        </div>

        {/* ── Balance strip ───────────────────────────────────────────────── */}
        <div className="bg-brand-gradient text-white">
          <div className="px-4 sm:px-6 py-3 space-y-1.5">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="flex items-center gap-2 min-w-0">
                <Wallet className="h-5 w-5 text-green-300 flex-shrink-0" />
                <span className="truncate">
                  Total Balance : <span className="font-semibold tabular">{formatINRDisplay(dash?.wallet_balance_inr ?? "0")}</span>
                </span>
              </span>
              <span className="flex items-center gap-2 min-w-0">
                <User className="h-4 w-4 text-green-300 flex-shrink-0" fill="currentColor" />
                <span className="truncate">{displayName}</span>
              </span>
            </div>
            <div className="flex items-center justify-center gap-2 text-xs sm:text-sm text-white/95">
              <RefreshCw className="h-4 w-4 text-green-300 flex-shrink-0" />
              <span className="truncate">
                Holdings :{" "}
                {heldMetals.length === 0 ? (
                  <span className="font-semibold">—</span>
                ) : (
                  heldMetals.map((h, i) => (
                    <span key={h.metal} className="font-semibold tabular">
                      {i > 0 && " · "}
                      {formatGramsShort(h.grams)} {quantityUnit(h.metal as Metal)} {metalLabel(h.metal as Metal)}
                    </span>
                  ))
                )}
              </span>
            </div>
          </div>
        </div>
      </header>

      <div className="flex">
        {/* ── Desktop sidebar (light) ─────────────────────────────────────── */}
        <aside className="hidden lg:block w-60 flex-shrink-0">
          <div className="sticky top-[8.75rem] p-4">
            <div className="card p-3">
              <NavList />
              <AccountFooter />
            </div>
          </div>
        </aside>

        {/* ── Page content ────────────────────────────────────────────────── */}
        <main className="flex-1 min-w-0 px-4 lg:px-6 py-5 pb-28 max-w-6xl w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {/* ── Mobile drawer (hamburger) ─────────────────────────────────────── */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMenuOpen(false)} />
          <aside className="absolute right-0 inset-y-0 w-72 max-w-[85vw] bg-white shadow-xl flex flex-col">
            <div className="flex items-center justify-between px-4 h-16 border-b border-hairline">
              <Logo size="sm" />
              <button
                onClick={() => setMenuOpen(false)}
                className="p-2 rounded-md text-muted hover:bg-black/[0.05]"
                aria-label="Close menu"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3">
              <NavList onNavigate={() => setMenuOpen(false)} />
              <AccountFooter />
            </div>
          </aside>
        </div>
      )}

      <FloatingSupport />
    </div>
  );
}
