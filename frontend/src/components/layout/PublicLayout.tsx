/**
 * Public-page frame (landing, login, register, forgot password):
 * blue gradient header bar with JOIN NOW / LOG IN pills over a dark body.
 * Applies `theme-public` to <html> while mounted so the body/overscroll match.
 */
import { useEffect, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { LayoutDashboard } from "lucide-react";
import { Logo } from "@/components/Logo";
import { FloatingSupport } from "@/components/support/FloatingSupport";
import { useSession } from "@/hooks/useAuth";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { cn } from "@/lib/utils";

function usePublicTheme() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("theme-public");
    return () => root.classList.remove("theme-public");
  }, []);
}

const pill =
  "inline-flex items-center justify-center gap-2 rounded-full h-10 sm:h-12 px-4 sm:px-8 " +
  "text-xs sm:text-base font-bold uppercase tracking-wide transition-all whitespace-nowrap";

export function PublicHeader() {
  const { data: session } = useSession();
  const { pathname } = useLocation();
  const dashboardHref =
    session?.role === "super_admin" || session?.role === "verifier" ? "/admin" : "/dashboard";

  return (
    <header className="sticky top-0 z-40 bg-header-gradient shadow-[0_2px_12px_rgba(0,0,0,0.35)]">
      <div className="mx-auto flex h-16 sm:h-20 max-w-7xl items-center justify-between gap-3 px-3 sm:px-8">
        <Link to="/" aria-label="Home" className="min-w-0">
          <Logo
            size="md"
            tagline="Gold & Silver"
            className="[&_p:first-child]:text-white [&_p:last-child]:text-white/80"
          />
        </Link>

        <nav className="flex items-center gap-2 sm:gap-4">
          {session ? (
            <Link to={dashboardHref} className={cn(pill, "bg-white text-gray-900 shadow hover:bg-white/90")}>
              <LayoutDashboard className="h-4 w-4" />
              Dashboard
            </Link>
          ) : (
            <>
              <Link
                to="/register"
                aria-current={pathname === "/register" ? "page" : undefined}
                className={cn(pill, "bg-white text-gray-900 shadow hover:bg-white/90")}
              >
                Join Now
              </Link>
              <Link
                to="/login"
                aria-current={pathname === "/login" ? "page" : undefined}
                className={cn(pill, "border-2 border-white/90 text-white hover:bg-white/10")}
              >
                Log In
              </Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  const { data: config } = usePublicConfig();
  return (
    <footer className="border-t border-hairline mt-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-muted">
        <p>© {new Date().getFullYear()} {config?.site_name || "Skygolds Gold & Silver Platform"}</p>
        <p className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
          {config?.support_email && (
            <a href={`mailto:${config.support_email}`} className="hover:text-white">{config.support_email}</a>
          )}
          {config?.support_phone && <span>{config.support_phone}</span>}
        </p>
      </div>
    </footer>
  );
}

/** Header + centred content + footer. `bare` skips the centring wrapper (landing page). */
export function PublicLayout({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  usePublicTheme();
  return (
    <div className="min-h-screen bg-canvas text-content flex flex-col">
      <PublicHeader />
      <main className={cn("flex-1", !bare && "flex items-start sm:items-center justify-center px-4 py-10")}>
        {children}
      </main>
      <PublicFooter />
      <FloatingSupport />
    </div>
  );
}
