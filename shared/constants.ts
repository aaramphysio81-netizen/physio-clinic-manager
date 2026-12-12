// Shared client/server constants.

// Session cookie name is per-app (derived from APP_SLUG) so two apps served on
// the same host cannot clobber each other's session cookie (DESIGN #13). The
// server owns the authoritative value via env; this helper keeps client/server
// in agreement.
export function sessionCookieName(slug: string): string {
  return `app_session_${slug}`;
}

export const USER_ROLES = ["owner", "admin", "staff", "viewer"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  owner: "Owner",
  admin: "Admin",
  staff: "Staff",
  viewer: "Viewer",
};

export function normalizeRole(role?: string | null): UserRole {
  if (role === "owner" || role === "admin" || role === "staff" || role === "viewer") {
    return role;
  }
  return "viewer";
}

export function canPerformActivity(role?: string | null): boolean {
  const r = normalizeRole(role);
  return r === "owner" || r === "admin" || r === "staff";
}

export function canEditPostedEntries(role?: string | null): boolean {
  const r = normalizeRole(role);
  return r === "owner" || r === "admin";
}

export function canManageUsersAndSettings(role?: string | null): boolean {
  return normalizeRole(role) === "owner";
}

export function canDeleteVouchers(role?: string | null): boolean {
  return normalizeRole(role) === "owner";
}