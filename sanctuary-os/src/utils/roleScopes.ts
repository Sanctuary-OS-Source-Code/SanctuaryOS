export const OVERSIGHT_ROLE_SCOPES = [
  "support",
  "malware",
  "compliance",
  "identities",
  "comms",
  "audit",
] as const;

export const ARCHITECT_ROLE_SCOPES = [
  "catalog",
  "support",
  "taxonomy",
] as const;

export type OversightRoleScope = (typeof OVERSIGHT_ROLE_SCOPES)[number];
export type ArchitectRoleScope = (typeof ARCHITECT_ROLE_SCOPES)[number];

export interface RoleScopeMeta {
  id: string;
  key: string;
  fallbackLabel: string;
  icon: string;
}

export const OVERSIGHT_SCOPE_META: RoleScopeMeta[] = [
  { id: "support", key: "role_scope_support", fallbackLabel: "Support Suite", icon: "local_activity" },
  { id: "malware", key: "role_scope_malware", fallbackLabel: "Malware Suite", icon: "coronavirus" },
  { id: "compliance", key: "role_scope_compliance", fallbackLabel: "DMCA & Compliance", icon: "policy" },
  { id: "identities", key: "role_scope_identities", fallbackLabel: "Identity Matrix", icon: "group" },
  { id: "comms", key: "role_scope_comms", fallbackLabel: "Dispatches & Broadcasts", icon: "satellite_alt" },
  { id: "audit", key: "role_scope_audit", fallbackLabel: "Audit Logs", icon: "history" },
];

export const ARCHITECT_SCOPE_META: RoleScopeMeta[] = [
  { id: "catalog", key: "role_scope_catalog", fallbackLabel: "Catalog & Queues", icon: "inventory_2" },
  { id: "taxonomy", key: "role_scope_taxonomy", fallbackLabel: "Taxonomy & Schema", icon: "category" },
  { id: "support", key: "role_scope_support", fallbackLabel: "Support Suite", icon: "local_activity" },
];

export function sanitizeRoleScopesForRole(
  role: string | null | undefined,
  rawScopes: string[] | null | undefined
): string[] | null {
  const cleanRole = String(role || "").trim().toLowerCase();
  const allowed: readonly string[] =
    cleanRole === "oversight"
      ? OVERSIGHT_ROLE_SCOPES
      : cleanRole === "architect" || cleanRole === "senior_architect"
        ? ARCHITECT_ROLE_SCOPES
        : [];
  if (allowed.length === 0 || !Array.isArray(rawScopes)) return null;
  const normalized = Array.from(
    new Set(
      rawScopes
        .map((s) => String(s || "").trim().toLowerCase())
        .filter((s) => allowed.includes(s))
    )
  );
  return normalized.length > 0 ? normalized : null;
}

/**
 * Checks whether a staff member holds a specific domain scope.
 * `null` or empty `roleScopes` means full unrestricted access for that tier.
 */
export function hasStaffScope(
  role: string | null | undefined,
  roleScopes: string[] | null | undefined,
  requiredScope: string
): boolean {
  const cleanRole = String(role || "").trim().toLowerCase();
  if (["wayfinder", "admin", "keeper"].includes(cleanRole)) {
    return true;
  }
  if (!["oversight", "architect", "senior_architect"].includes(cleanRole)) {
    return false;
  }
  if (!Array.isArray(roleScopes) || roleScopes.length === 0) {
    return true;
  }
  const cleanScopes = roleScopes.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
  if (cleanScopes.length === 0) return true;
  return cleanScopes.includes(String(requiredScope || "").trim().toLowerCase());
}

export function canAccessOversightTab(
  role: string | null | undefined,
  roleScopes: string[] | null | undefined,
  tabId: string
): boolean {
  const cleanRole = String(role || "").trim().toLowerCase();
  if (["wayfinder", "admin", "keeper"].includes(cleanRole)) return true;
  if (cleanRole !== "oversight") return false;
  const cleanTab = String(tabId || "").trim().toLowerCase();
  if (cleanTab === "command_center") return true;
  if (cleanTab === "oversight_comms") return hasStaffScope(cleanRole, roleScopes, "comms");
  if (cleanTab === "identities" || cleanTab === "linker") return hasStaffScope(cleanRole, roleScopes, "identities");
  if (cleanTab === "compliance") return hasStaffScope(cleanRole, roleScopes, "compliance");
  if (cleanTab === "malware_oversight" || cleanTab === "oversight_reports") return hasStaffScope(cleanRole, roleScopes, "malware");
  if (cleanTab === "reports" || cleanTab === "sanctuary_tickets" || cleanTab === "support_settings") {
    return hasStaffScope(cleanRole, roleScopes, "support");
  }
  if (cleanTab === "mass_update" || cleanTab === "game_versions") {
    return (
      hasStaffScope(cleanRole, roleScopes, "comms") ||
      hasStaffScope(cleanRole, roleScopes, "compliance")
    );
  }
  if (cleanTab === "audit_logs") return hasStaffScope(cleanRole, roleScopes, "audit");
  return true;
}

export function canAccessArchitectTab(
  role: string | null | undefined,
  roleScopes: string[] | null | undefined,
  tabId: string
): boolean {
  const cleanRole = String(role || "").trim().toLowerCase();
  if (["wayfinder", "oversight", "admin", "keeper"].includes(cleanRole)) return true;
  if (cleanRole !== "architect" && cleanRole !== "senior_architect") return false;
  const cleanTab = String(tabId || "").trim().toLowerCase();
  if (cleanTab === "command_center") return true;
  if (cleanTab === "registry") {
    return (
      hasStaffScope(cleanRole, roleScopes, "catalog") ||
      hasStaffScope(cleanRole, roleScopes, "taxonomy")
    );
  }
  if (["collections", "queue", "mason_queue", "lab", "template_oversight"].includes(cleanTab)) {
    return hasStaffScope(cleanRole, roleScopes, "catalog");
  }
  if (cleanTab === "nexus_reports" || cleanTab === "support_tickets") {
    return hasStaffScope(cleanRole, roleScopes, "support");
  }
  return true;
}

export function getScopeMetaForRole(role: string | null | undefined): RoleScopeMeta[] {
  const clean = String(role || "").trim().toLowerCase();
  if (clean === "oversight") return OVERSIGHT_SCOPE_META;
  if (clean === "architect" || clean === "senior_architect") return ARCHITECT_SCOPE_META;
  return [];
}

export type LaunchStage = "keepers_only" | "staff_testing" | "live" | "hidden";

export function resolveEffectiveLaunchStage(game: any): LaunchStage {
  if (!game) return "hidden";
  if (game.is_keepers_only === true) return "keepers_only";
  const stage = String(game.launch_stage || "").trim().toLowerCase();
  if (
    stage === "keepers_only" ||
    stage === "staff_testing" ||
    stage === "live" ||
    stage === "hidden"
  ) {
    return stage;
  }
  return game.is_active === false ? "hidden" : "live";
}

export function isGameVisibleToClient(game: any, isKeeper: boolean): boolean {
  if (!game || game.is_active === false) return false;
  const stage = resolveEffectiveLaunchStage(game);
  if (stage === "hidden") return false;
  if (stage === "keepers_only") return Boolean(isKeeper);
  // Hub RLS already restricts 'staff_testing' rows in sanctuary_games to Keepers and active onboarding staff.
  return stage === "live" || stage === "staff_testing";
}
