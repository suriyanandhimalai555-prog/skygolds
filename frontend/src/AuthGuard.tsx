import { Navigate, useLocation } from "react-router-dom";
import { useSession } from "./hooks/useAuth";
import { Role } from "./types";

interface AuthGuardProps {
  children: React.ReactNode;
  requiredRole?: Role[];
}

/** Redirects unauthenticated users to /login. Enforces role requirements. */
export function AuthGuard({ children, requiredRole }: AuthGuardProps) {
  const { data: session, isLoading, isFetching } = useSession();
  const location = useLocation();

  // Show spinner only on the very first load (no cached session yet).
  // While a background refetch is in-flight we keep showing the app so the
  // user is never flashed to /login mid-session due to a slow network request.
  if (isLoading && !session) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-brand-600 border-t-transparent animate-spin" />
      </div>
    );
  }

  // If no session and not mid-refetch, redirect to login.
  if (!session) {
    if (isFetching) {
      // A refetch is in-flight — hold the spinner rather than redirecting.
      return (
        <div className="min-h-screen flex items-center justify-center">
          <div className="h-8 w-8 rounded-full border-2 border-brand-600 border-t-transparent animate-spin" />
        </div>
      );
    }
    return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  }

  if (requiredRole && !requiredRole.includes(session.role)) {
    // User logged in but wrong role — send to their default home
    const defaultHome =
      session.role === "super_admin" || session.role === "verifier" ? "/admin" : "/dashboard";
    return <Navigate to={defaultHome} replace />;
  }

  return <>{children}</>;
}
