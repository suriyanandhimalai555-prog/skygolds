import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Eye,
  RefreshCw,
  Search,
  UserCheck,
  UserX,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TableBodySkeleton } from "@/components/ui/Skeleton";
import { listUsers } from "@/api/adminUsers";
import type { Role, User } from "@/types";

const PAGE_SIZE = 20;

// ── Role badge ────────────────────────────────────────────────────────────────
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

// ── Active pill ───────────────────────────────────────────────────────────────
function ActivePill({ active }: { active: boolean }) {
  return active ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-green-400">
      <UserCheck className="h-3.5 w-3.5" />
      Active
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-red-400">
      <UserX className="h-3.5 w-3.5" />
      Inactive
    </span>
  );
}

// ── Filter select helper ──────────────────────────────────────────────────────
function FilterSelect({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  children: ReactNode;
}) {
  return (
    <div>
      <label className="block text-xs font-medium text-muted mb-1">{label}</label>
      <select
        className="border border-hairline rounded-lg bg-surface-2 text-content px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {children}
      </select>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export function UsersPage() {
  const [search,       setSearch]       = useState("");
  const [roleFilter,   setRoleFilter]   = useState<Role | "">("");
  const [activeFilter, setActiveFilter] = useState<"" | "true" | "false">("");
  const [page,         setPage]         = useState(0);

  const offset = page * PAGE_SIZE;

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-users", search, roleFilter, activeFilter, offset],
    queryFn: () =>
      listUsers({
        search:  search || undefined,
        role:    roleFilter || undefined,
        active:  activeFilter === "" ? undefined : activeFilter === "true",
        limit:   PAGE_SIZE,
        offset,
      }),
  });

  const rows       = data?.data ?? [];
  const total      = data?.page.total ?? 0;
  const totalPages = Math.ceil(total / PAGE_SIZE);

  function handleSearch(value: string) {
    setSearch(value);
    setPage(0);
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold font-display text-content">User Management</h1>
          <p className="text-sm text-muted mt-0.5">{total} users</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Search + Filters */}
      <Card>
        <CardContent className="p-4 flex flex-wrap gap-3 items-end">
          {/* Search */}
          <div>
            <label className="block text-xs font-medium text-muted mb-1">Search</label>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted pointer-events-none" />
              <input
                type="text"
                value={search}
                placeholder="Name, username, mobile, email, or referral code…"
                onChange={(e) => handleSearch(e.target.value)}
                className="border border-hairline rounded-lg bg-surface-2 text-content placeholder:text-muted pl-8 pr-3 py-1.5 text-sm w-64 focus:outline-none focus:ring-2 focus:ring-brand-500 transition-colors"
              />
            </div>
          </div>

          <FilterSelect
            label="Role"
            value={roleFilter}
            onChange={(v) => { setRoleFilter(v as Role | ""); setPage(0); }}
          >
            <option value="">All roles</option>
            <option value="user">User</option>
            <option value="verifier">Verifier</option>
            <option value="super_admin">Super Admin</option>
          </FilterSelect>

          <FilterSelect
            label="Status"
            value={activeFilter}
            onChange={(v) => { setActiveFilter(v as "" | "true" | "false"); setPage(0); }}
          >
            <option value="">All statuses</option>
            <option value="true">Active</option>
            <option value="false">Inactive</option>
          </FilterSelect>
        </CardContent>
      </Card>

      {/* Table */}
      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-hairline bg-surface-2/50">
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">User</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Role</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Referral Code</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Status</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">KYC</th>
                <th className="text-left text-xs font-semibold text-muted px-4 py-3">Joined</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {isLoading ? (
                <TableBodySkeleton rows={8} cols={7} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-sm text-muted">No users found</td>
                </tr>
              ) : (
                rows.map((user: User) => (
                  <tr key={user.id} className="hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-medium text-content">{user.full_name}</p>
                      <p className="text-xs text-muted">{user.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <RoleBadge role={user.role} />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">
                      {user.referral_code}
                    </td>
                    <td className="px-4 py-3">
                      <ActivePill active={user.is_active} />
                    </td>
                    <td className="px-4 py-3 text-xs">
                      {user.kyc_verified_at ? (
                        <span className="text-green-400 font-medium">Verified</span>
                      ) : (
                        <span className="text-muted">Pending</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted whitespace-nowrap">
                      {new Date(user.created_at).toLocaleDateString("en-IN", {
                        dateStyle: "medium",
                      })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        <Link to={`/admin/users/${user.id}`}>
                          <Button variant="ghost" size="icon-sm" title="View details">
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-muted">
            Page {page + 1} of {totalPages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page === 0}
              onClick={() => setPage((p) => p - 1)}
            >
              Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages - 1}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
