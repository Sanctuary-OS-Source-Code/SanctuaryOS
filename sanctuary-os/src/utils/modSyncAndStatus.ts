export type ModSyncSourceId = "nexus" | "edge" | "local";
export type ModHealthStatusId =
  | "quarantined"
  | "corrupted"
  | "unstable"
  | "outdated"
  | "stable"
  | "unrated";

const NON_TIER0_PUBLIC_STATUSES = new Set([
  "pending",
  "unverified",
  "under_review",
  "under review",
  "rejected",
  "blacklisted",
  "quarantined",
]);

function normalizeRawStatus(raw: unknown): string {
  return String(raw || "")
    .toLowerCase()
    .replace(/[[\]"]/g, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isValidEnrolledEdgeManifestUrl(raw: unknown): boolean {
  const clean = String(raw || "").trim();
  if (!clean || !/^https?:\/\//i.test(clean)) return false;
  const lower = clean.toLowerCase();
  if (lower.includes("example.com") || lower.includes("your-domain.com")) {
    return false;
  }
  return true;
}

/**
 * Strict Tier-0 Public Catalog Gate:
 * Only verified Tier-0 catalog records (`compliance_tier === 0` and not sitting in Scout / Pending / Under Review / Rejected queues)
 * may transmit or display as `{Nexus}`-synced on Citizen rigs.
 */
export function isStrictTier0VerifiedNexusMod(dbM: any): boolean {
  if (!dbM || typeof dbM !== "object") return false;
  const tier = Number(dbM.compliance_tier ?? 0);
  if (!Number.isFinite(tier) || tier !== 0) return false;
  const normStatus = normalizeRawStatus(dbM.status);
  if (!normStatus) return true;
  if (NON_TIER0_PUBLIC_STATUSES.has(normStatus)) return false;
  return true;
}

function resolveSingleModSyncSource(mod: any): ModSyncSourceId {
  if (!mod || typeof mod !== "object") return "local";

  if (
    mod.syncSource === "edge" ||
    mod._isStaticEdgeRecord === true ||
    isValidEnrolledEdgeManifestUrl(mod.manifest_url) ||
    isValidEnrolledEdgeManifestUrl(mod.static_manifest_url)
  ) {
    return "edge";
  }

  if (mod._isLocalSandbox && !mod._isSyncedSandbox) {
    return "local";
  }

  const tier = Number(mod.compliance_tier ?? 0);
  const normStatus = normalizeRawStatus(mod.status);
  const isQueueOrRestricted =
    tier !== 0 || NON_TIER0_PUBLIC_STATUSES.has(normStatus);

  if (mod._isSyncedSandbox && !isQueueOrRestricted) {
    return "nexus";
  }

  const rawDbId = String(mod.dbId || mod.id || "").trim();
  const hasCloudDbId =
    Boolean(rawDbId) &&
    !rawDbId.startsWith("local_") &&
    !rawDbId.startsWith("f_") &&
    !rawDbId.startsWith("edge_") &&
    !rawDbId.startsWith("dev_vault_") &&
    (Boolean(mod.dbId) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawDbId));

  if (hasCloudDbId && !isQueueOrRestricted) {
    return "nexus";
  }

  return "local";
}

export function resolveModSyncSource(mod: any): ModSyncSourceId {
  if (!mod || typeof mod !== "object") return "local";

  if (mod.isVirtual && Array.isArray(mod.flavors) && mod.flavors.length > 0) {
    let hasEdge = false;
    let hasNexus = false;
    for (const child of mod.flavors) {
      const s = resolveSingleModSyncSource(child);
      if (s === "edge") hasEdge = true;
      else if (s === "nexus") hasNexus = true;
    }
    if (hasEdge) return "edge";
    if (hasNexus) return "nexus";
    if (
      mod.isCollection &&
      !String(mod.name || "").startsWith("LOCAL_SET_") &&
      Number(mod.compliance_tier ?? 0) === 0
    ) {
      return "nexus";
    }
    return "local";
  }

  if (
    String(mod.name || "").startsWith("LOCAL_SET_") ||
    String(mod.hash || "").startsWith("local_set_") ||
    String(mod.dbId || "").startsWith("f_")
  ) {
    return "local";
  }

  return resolveSingleModSyncSource(mod);
}

export function resolveModHealthStatus(
  mod: any,
  options?: {
    isSelfBroken?: boolean;
    isVersionMismatch?: boolean;
  }
): ModHealthStatusId {
  if (!mod || typeof mod !== "object") return "unrated";

  const tier = Number(mod.compliance_tier ?? 0);
  const normStatus = normalizeRawStatus(mod.status);

  if (
    tier >= 8 ||
    normStatus.includes("quarantined") ||
    normStatus.includes("evasion")
  ) {
    return "quarantined";
  }

  if (options?.isSelfBroken === true) {
    return "corrupted";
  }

  if (
    (normStatus === "corrupted" ||
      normStatus === "broken" ||
      normStatus === "obsolete") &&
    options?.isSelfBroken !== false
  ) {
    return "corrupted";
  }

  if (normStatus === "unstable") {
    return "unstable";
  }

  if (
    Boolean(mod.hasUpdate) ||
    options?.isVersionMismatch === true ||
    mod.ghostReason === "VERSION_MISMATCH"
  ) {
    return "outdated";
  }

  const syncSource = resolveModSyncSource(mod);

  if (
    normStatus === "stable" ||
    normStatus === "verified" ||
    normStatus === "synced" ||
    normStatus === "active" ||
    normStatus === "published" ||
    (normStatus === "broken" && options?.isSelfBroken === false)
  ) {
    return "stable";
  }

  if (mod.isVirtual && Array.isArray(mod.flavors) && mod.flavors.length > 0) {
    let anyCorrupted = false;
    let anyUnstable = false;
    let anyOutdated = false;
    let anyStable = false;
    for (const child of mod.flavors) {
      const cs = resolveModHealthStatus(child);
      if (cs === "quarantined") return "quarantined";
      if (cs === "corrupted") anyCorrupted = true;
      else if (cs === "unstable") anyUnstable = true;
      else if (cs === "outdated") anyOutdated = true;
      else if (cs === "stable") anyStable = true;
    }
    if (anyCorrupted) return "corrupted";
    if (anyUnstable) return "unstable";
    if (anyOutdated) return "outdated";
    if (anyStable || syncSource !== "local") return "stable";
    return "unrated";
  }

  if (syncSource !== "local") {
    return "stable";
  }

  return "unrated";
}

export interface ModBadgeDescriptor {
  id: string;
  label: string;
  icon: string;
  iconColorClass: string;
  tooltipVariant: "default" | "warning" | "danger" | "accent";
}

export function getModBadgePresentation(
  mod: any,
  t: (key: string, fallback: string) => string,
  options?: {
    isSelfBroken?: boolean;
    isVersionMismatch?: boolean;
  }
): {
  syncSource: ModSyncSourceId;
  healthStatus: ModHealthStatusId;
  sourceBadge: ModBadgeDescriptor;
  statusBadge: ModBadgeDescriptor | null;
} {
  const syncSource = resolveModSyncSource(mod);
  const healthStatus = resolveModHealthStatus(mod, options);

  const sourceBadge: ModBadgeDescriptor =
    syncSource === "edge"
      ? {
          id: "edge",
          label: t("badge_source_edge", "Edge"),
          icon: t("icon_rss_feed", "rss_feed"),
          iconColorClass: "text-[var(--success)]",
          tooltipVariant: "default",
        }
      : syncSource === "nexus"
        ? {
            id: "nexus",
            label: t("badge_source_nexus", "{Nexus}"),
            icon: t("icon_hub", "hub"),
            iconColorClass: "text-[var(--accent)]",
            tooltipVariant: "accent",
          }
        : {
            id: "local",
            label: t("badge_source_local", "Local"),
            icon: t("icon_hard_drive", "hard_drive"),
            iconColorClass: "text-[var(--subtext)]",
            tooltipVariant: "default",
          };

  let statusBadge: ModBadgeDescriptor | null = null;
  if (healthStatus === "quarantined") {
    statusBadge = {
      id: "quarantined",
      label: t("status_quarantined", "Quarantined"),
      icon: t("icon_gpp_bad", "gpp_bad"),
      iconColorClass: "text-[var(--danger)]",
      tooltipVariant: "danger",
    };
  } else if (healthStatus === "corrupted") {
    statusBadge = {
      id: "corrupted",
      label: t("status_corrupted", "Broken"),
      icon: t("icon_error", "error"),
      iconColorClass: "text-[var(--danger)]",
      tooltipVariant: "danger",
    };
  } else if (healthStatus === "unstable") {
    statusBadge = {
      id: "unstable",
      label: t("label_unstable", "Unstable"),
      icon: t("icon_warning", "warning"),
      iconColorClass: "text-[var(--warning)]",
      tooltipVariant: "warning",
    };
  } else if (healthStatus === "outdated") {
    statusBadge = {
      id: "outdated",
      label: mod?.hasUpdate
        ? t("badge_update_ready", "Update")
        : t("badge_outdated", "Outdated"),
      icon: t("icon_update", "update"),
      iconColorClass: "text-[var(--warning)]",
      tooltipVariant: "warning",
    };
  } else if (healthStatus === "stable") {
    statusBadge = {
      id: "stable",
      label: t("status_stable", "Stable"),
      icon: t("icon_verified", "verified"),
      iconColorClass: "text-[var(--success)]",
      tooltipVariant: "default",
    };
  }

  return {
    syncSource,
    healthStatus,
    sourceBadge,
    statusBadge,
  };
}
