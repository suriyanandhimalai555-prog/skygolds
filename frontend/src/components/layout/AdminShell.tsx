import { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  ClipboardList,
  ArrowUpDown,
  Settings,
  Users,
  GitBranch,
  BarChart3,
  ScrollText,
  Menu,
  X,
  LogOut,
  Shield,
  BadgeCheck,
  KeyRound,
} from "lucide-react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";
import { useLogout, useSession } from "@/hooks/useAuth";
import { useToast } from "@/components/ui/Toast";

interface NavSection {
  title: string;
  items: { to: string; icon: React.ElementType; label: string }[];
}

const navSections: NavSection[] = [
  {
    title: "Queues",
    items: [
      { to: "/admin/deposits",        icon: ClipboardList, label: "Deposit Queue" },
      { to: "/admin/withdrawals",    icon: ArrowUpDown,   label: "Withdrawal Queue" },
      { to: "/admin/kyc",            icon: BadgeCheck,    label: "KYC Review" },
      { to: "/admin/password-resets", icon: KeyRound,     label: "Password Resets" },
    ],
  },
  {
    title: "Manage",
    items: [
      { to: "/admin/users",          icon: Users,     label: "Users" },
      { to: "/admin/referral-rules", icon: GitBranch, label: "Referral Rules" },
      { to: "/admin/settings",       icon: Settings,  label: "Settings" },
    ],
  },
  {
    title: "Insights",
    items: [
      { to: "/admin/reports", icon: BarChart3,  label: "Reports" },
      { to: "/admin/audit",   icon: ScrollText, label: "Audit Log" },
    ],
  },
];

export function AdminShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { data: session } = useSession();
  const logout = useLogout();
  const navigate = useNavigate();
  const { toast } = useToast();

  const handleLogout = async () => {
    await logout.mutateAsync();
    toast({ title: "Logged out", variant: "default" });
    navigate("/login");
  };

  const SidebarContent = () => (
    <div className="flex h-full flex-col">
      {/* Logo */}
      <div className="px-4 py-4 border-b border-hairline">
        <Logo size="sm" wordmark="Admin Panel" tagline="Skygolds Platform" />
      </div>

      {/* Dashboard shortcut */}
      <div className="px-3 pt-3 pb-1">
        <NavLink
          to="/admin"
          end
          onClick={() => setSidebarOpen(false)}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors relative",
              isActive
                ? "bg-brand-500/15 text-brand-300"
                : "text-muted hover:bg-white/5 hover:text-content"
            )
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-brand-400 rounded-r-full" />
              )}
              <LayoutDashboard className="h-4.5 w-4.5 flex-shrink-0" />
              Dashboard
            </>
          )}
        </NavLink>
      </div>

      {/* Sections */}
      <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-4">
        {navSections.map((section) => (
          <div key={section.title}>
            <p className="px-3 mb-1 text-xs font-semibold text-muted/60 uppercase tracking-wider">
              {section.title}
            </p>
            <div className="space-y-0.5">
              {section.items.map(({ to, icon: Icon, label }) => (
                <NavLink
                  key={to}
                  to={to}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors relative",
                      isActive
                        ? "bg-brand-500/15 text-brand-300"
                        : "text-muted hover:bg-white/5 hover:text-content"
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      {isActive && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 w-0.5 h-5 bg-brand-400 rounded-r-full" />
                      )}
                      <Icon className="h-4.5 w-4.5 flex-shrink-0" />
                      {label}
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* User + logout */}
      <div className="border-t border-hairline p-3">
        <div className="flex items-center gap-3 px-2 py-2 rounded-lg">
          <div className="h-8 w-8 rounded-full bg-brand-500/20 flex items-center justify-center flex-shrink-0 ring-1 ring-brand-500/30">
            <Shield className="h-3.5 w-3.5 text-brand-300" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-medium text-content truncate">{session?.email}</p>
            <p className="text-xs text-muted capitalize">{session?.role?.replace("_", " ")}</p>
          </div>
          <button
            onClick={handleLogout}
            className="p-1.5 rounded-md text-muted hover:text-content hover:bg-white/5 transition-colors"
            title="Log out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-full bg-canvas">
      {/* Desktop sidebar — glassy */}
      <aside className="hidden lg:flex lg:w-60 lg:flex-col lg:fixed lg:inset-y-0 border-r border-hairline"
        style={{ background: "rgba(8,13,26,0.90)", backdropFilter: "blur(20px)" }}>
        <SidebarContent />
      </aside>

      {/* Mobile sidebar */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="fixed inset-y-0 left-0 z-50 w-64 border-r border-hairline shadow-dropdown" style={{ background: "rgba(8,13,26,0.97)" }}>
            <button
              className="absolute top-4 right-4 p-1.5 rounded-md text-muted hover:text-content"
              onClick={() => setSidebarOpen(false)}
            >
              <X className="h-5 w-5" />
            </button>
            <SidebarContent />
          </aside>
        </div>
      )}

      {/* Main */}
      <div className="flex flex-col flex-1 lg:ml-60 min-h-full">
        <header className="sticky top-0 z-30 border-b border-hairline"
          style={{ background: "rgba(11,17,32,0.80)", backdropFilter: "blur(16px)" }}>
          <div className="flex items-center justify-between px-4 lg:px-6 h-14">
            <button
              className="lg:hidden p-2 rounded-lg text-muted hover:bg-white/5 hover:text-content transition-colors"
              onClick={() => setSidebarOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden lg:flex items-center gap-2">
              <div className="flex items-center gap-1.5 bg-brand-500/15 rounded-md px-2.5 py-1">
                <Shield className="h-3.5 w-3.5 text-brand-400" />
                <span className="text-xs font-medium text-brand-300">Admin</span>
              </div>
            </div>
            <div />
          </div>
        </header>

        <main className="flex-1 px-4 lg:px-6 py-6 max-w-7xl w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
