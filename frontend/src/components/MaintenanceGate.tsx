import { useEffect } from "react";
import { Outlet, useLocation, Link } from "react-router-dom";
import { Wrench } from "lucide-react";
import { usePublicConfig } from "@/hooks/usePublicConfig";
import { useSession } from "@/hooks/useAuth";
import type { PublicConfig } from "@/api/config";

/**
 * Top-level layout route. When maintenance mode is on, everyone except admin
 * staff (super_admin + verifier) and the /login, /register auth routes sees
 * the maintenance screen instead of the app. Lives inside the router so
 * `useLocation` makes the check reactive to navigation.
 */
export function MaintenanceGate() {
  const { data: config } = usePublicConfig();
  const { data: session } = useSession();
  const location = useLocation();

  useEffect(() => {
    if (config?.site_name) document.title = config.site_name;
  }, [config?.site_name]);

  const onAuthRoute =
    location.pathname.startsWith("/login") || location.pathname.startsWith("/register");
  const bypass =
    session?.role === "super_admin" || session?.role === "verifier" || onAuthRoute;

  if (config?.maintenance_mode && !bypass) {
    return <MaintenancePage config={config} />;
  }
  return <Outlet />;
}

function MaintenancePage({ config }: { config: PublicConfig }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-canvas px-6 py-16">
      <div className="max-w-md w-full text-center">
        <div className="mx-auto h-14 w-14 rounded-2xl bg-amber-500/15 flex items-center justify-center ring-1 ring-amber-500/30 mb-5">
          <Wrench className="h-7 w-7 text-amber-400" />
        </div>
        <h1 className="text-xl font-bold font-display text-content">{config.site_name}</h1>
        <p className="mt-2 text-sm text-muted leading-relaxed">
          We&rsquo;re briefly down for maintenance. Please check back shortly &mdash; your holdings
          and balances are safe.
        </p>
        {(config.support_email || config.support_phone) && (
          <div className="mt-6 text-xs text-muted space-y-1">
            <p className="font-medium text-content">Need help?</p>
            {config.support_email && (
              <p>
                <a href={`mailto:${config.support_email}`} className="hover:text-content">
                  {config.support_email}
                </a>
              </p>
            )}
            {config.support_phone && <p>{config.support_phone}</p>}
          </div>
        )}
        <Link to="/login" className="mt-8 inline-block text-xs text-brand-400 hover:underline">
          Administrator sign in
        </Link>
      </div>
    </div>
  );
}
