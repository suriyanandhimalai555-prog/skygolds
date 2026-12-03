import { useParams, useNavigate, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, User as UserIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { formatINRDisplay, formatGramsDisplay } from "@/lib/money";
import { metalLabel, metalColor, quantityUnit, ALL_METALS } from "@/lib/metals";
import { getAdminUser } from "@/api/adminUsers";
import type { Role } from "@/types";

// ── Small display helpers ─────────────────────────────────────────────────────

function LabeledValue({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted uppercase tracking-wide">{label}</p>
      <div className="mt-0.5 text-sm text-content">{value}</div>
    </div>
  );
}

function RoleBadge({ role }: { role: Role }) {
  const map: Record<Role, string> = {
    user:        "bg-surface-2 text-muted border border-hairline",
    verifier:    "bg-blue-500/15 text-blue-300 border border-blue-500/25",
    super_admin: "bg-brand-500/15 text-brand-300 border border-brand-500/25",
  };
  const label: Record<Role, string> = {
    user:        "User",
    verifier:    "Verifier",
    super_admin: "Super Admin",
  };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${map[role]}`}>
      {label[role]}
    </span>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-xs font-semibold text-muted uppercase tracking-wide">{children}</p>
  );
}

function ts(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

// ── Page ──────────────────────────────────────────────────────────────────────
export function UserDetailPage() {
  const { id }   = useParams<{ id: string }>();
  const navigate = useNavigate();

  const { data: user, isLoading, error } = useQuery({
    queryKey: ["admin-user", id],
    queryFn:  () => getAdminUser(id!),
    enabled:  !!id,
  });

  if (isLoading) {
    return (
      <div className="space-y-5 max-w-3xl">
        <div className="flex items-start gap-3">
          <div className="skeleton h-8 w-8 rounded-lg" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-6 w-48 rounded" />
            <div className="skeleton h-3 w-64 rounded" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="skeleton h-48 rounded-2xl" />
          <div className="skeleton h-48 rounded-2xl" />
        </div>
        <div className="skeleton h-36 rounded-2xl" />
        <div className="skeleton h-28 rounded-2xl" />
      </div>
    );
  }
  if (error || !user) {
    return (
      <div className="py-12 text-center space-y-3">
        <p className="text-sm text-muted">User not found</p>
        <Button variant="outline" size="sm" onClick={() => navigate(-1)}>Go back</Button>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      {/* Back + header */}
      <div className="flex items-start gap-3">
        <Link to="/admin/users">
          <Button variant="ghost" size="icon-sm">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <UserIcon className="h-5 w-5 text-muted" />
            <h1 className="text-xl font-bold font-display text-content">{user.full_name}</h1>
            <RoleBadge role={user.role} />
            {!user.is_active && (
              <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-red-500/15 text-red-400 border border-red-500/25">
                Inactive
              </span>
            )}
          </div>
          <p className="text-xs text-muted font-mono mt-0.5">{user.id}</p>
        </div>
      </div>

      {/* Profile + Referral */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-5 space-y-4">
            <SectionTitle>Profile</SectionTitle>
            <LabeledValue label="Username"       value={user.username ?? "—"} />
            <LabeledValue label="Email"          value={user.email} />
            <LabeledValue label="Phone"          value={user.phone ?? "—"} />
            <LabeledValue label="Role"           value={<RoleBadge role={user.role} />} />
            <LabeledValue
              label="KYC"
              value={
                user.kyc_verified_at ? (
                  <span className="text-green-400 font-medium">
                    Verified {ts(user.kyc_verified_at)}
                  </span>
                ) : (
                  <span className="text-muted">Not verified</span>
                )
              }
            />
            <LabeledValue
              label="Email verified"
              value={user.email_verified_at ? ts(user.email_verified_at) : "—"}
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5 space-y-4">
            <SectionTitle>Referral</SectionTitle>
            <LabeledValue
              label="Referral code"
              value={<span className="font-mono text-sm">{user.referral_code}</span>}
            />
            <LabeledValue
              label="Sponsor"
              value={
                user.sponsor ? (
                  <span>
                    {user.sponsor.full_name}{" "}
                    <span className="font-mono text-xs text-muted">
                      ({user.sponsor.referral_code})
                    </span>
                  </span>
                ) : (
                  <span className="text-muted">None (root user)</span>
                )
              }
            />
          </CardContent>
        </Card>
      </div>

      {/* Holdings */}
      <Card>
        <CardContent className="p-5">
          <SectionTitle>Holdings</SectionTitle>
          <div className="mt-4 grid grid-cols-2 xl:grid-cols-4 gap-4">
            {ALL_METALS.map((m) => {
              const h    = user.holdings.find((x) => x.metal === m);
              const unit = quantityUnit(m);
              const qty  = h ? formatGramsDisplay(h.grams, unit) : `0.000000 ${unit}`;
              return (
                <div key={m} className="rounded-xl border border-hairline p-4 bg-surface-2/40">
                  <p className={`text-xs font-semibold uppercase tracking-wide mb-2 ${metalColor(m)}`}>
                    {metalLabel(m)}
                  </p>
                  <p className="text-xl font-bold text-content tabular">{qty}</p>
                  <p className="text-xs text-muted mt-1">
                    Invested {h ? formatINRDisplay(h.invested_inr) : "₹0.00"}
                  </p>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Wallet balance */}
      <Card>
        <CardContent className="p-5 flex items-center justify-between">
          <div>
            <SectionTitle>Wallet Balance (INR)</SectionTitle>
            <p className="mt-1 text-2xl font-bold text-content tabular">
              {user.wallet_balance != null
                ? formatINRDisplay(user.wallet_balance)
                : "₹0.00"}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Timestamps */}
      <Card>
        <CardContent className="p-5 grid grid-cols-2 gap-4">
          <SectionTitle>Activity</SectionTitle>
          <div />
          <LabeledValue label="Joined"      value={ts(user.created_at)} />
          <LabeledValue label="Last login"  value={ts(user.last_login_at)} />
        </CardContent>
      </Card>
    </div>
  );
}
