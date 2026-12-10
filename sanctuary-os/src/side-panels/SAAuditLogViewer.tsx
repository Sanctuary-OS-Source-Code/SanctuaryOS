import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { supabaseAuth, getActiveGameClient, findWorkspaceByIdentifier } from "../supabase";
import { useLexicon, normalizeAllCapsForThemeCase } from "../LexiconContext";
import { useStore } from "../store";
import { SharedIdentityEditor } from "../hub-components/IdentityMatrix";
import {
  SidePanel,
  CustomDropdown,
  EmptyState,
  DashboardStatTile,
  SidePanelFilterBar,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionButton,
  ActionPill,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
} from "../components/layouts/ElevatedHubLayout";
import {
  parseAuditLogEntry,
  computeAuditBodyDiff,
  formatAuditValueDisplay,
  AuditViewerScope,
  ParsedAuditEdit,
  InlineDiffSpan,
  PUBLIC_ALLOWED_AUDIT_TABLES,
  isAuditRowVisibleForScope,
  formatAuditTableLabel,
  formatAuditTargetLabel,
} from "../lib/audit";

const PAGE_SIZE = 24;

export function AuditLogViewer({
  isOpen,
  onClose,
  isSidePanel = false,
  hideEditIdentity = false,
  isKeepers = false,
  forceHubLogs = false,
  embedded = false,
  viewerScope,
  externalSearch,
  externalFilterAction,
  externalScopeFilter,
  externalTimeRange,
  openRetentionRef,
  onCountChange,
  onLogsLoaded,
}: {
  isOpen?: boolean;
  onClose?: () => void;
  isSidePanel?: boolean;
  hideEditIdentity?: boolean;
  isKeepers?: boolean;
  forceHubLogs?: boolean;
  embedded?: boolean;
  viewerScope?: AuditViewerScope;
  externalSearch?: string;
  externalFilterAction?: string;
  externalScopeFilter?: string;
  externalTimeRange?: string;
  openRetentionRef?: React.MutableRefObject<(() => void) | null>;
  onCountChange?: (count: number) => void;
  onLogsLoaded?: (logs: any[]) => void;
}) {
  const { t } = useLexicon();
  const userRole = useStore((state) => state.userRole);
  const osRole = useStore((state) => (state as any).osRole);
  const activeWorkspaceId = useStore((state) => state.activeWorkspaceId);
  const workspaces = useStore((state) => state.workspaces);
  const pushStatus = useStore((state) => state.pushStatus);

  // Strict enforcement: Only Keepers in Keepers Core can view Keepers Core Audit Logs
  const effectiveIsKeepers = Boolean(
    (isKeepers || forceHubLogs) &&
      (userRole === "keeper" ||
        userRole === "admin" ||
        osRole === "keeper" ||
        osRole === "core_dev" ||
        osRole === "admin")
  );
  const roleLower = String(userRole || "").toLowerCase();
  const isSpokeWayfinderRole = ["wayfinder", "admin"].includes(roleLower);
  const isSpokeStaffRole = [
    "wayfinder",
    "oversight",
    "architect",
    "senior_architect",
    "admin",
  ].includes(roleLower);

  const effectiveViewerScope: AuditViewerScope = effectiveIsKeepers
    ? "keepers"
    : viewerScope
      ? viewerScope === "wayfinder" && !isSpokeWayfinderRole
        ? isSpokeStaffRole
          ? "oversight"
          : "public"
        : viewerScope === "oversight" && !isSpokeStaffRole
          ? "public"
          : viewerScope
      : hideEditIdentity
        ? "public"
        : isSpokeWayfinderRole
          ? "wayfinder"
          : isSpokeStaffRole
            ? "oversight"
            : "public";

  // Oversight are strictly Audit Log reviewers/exporters; destructive retention pruning belongs to Wayfinders (Spoke) or Keepers (Core Hub)
  const canManageRetention = Boolean(
    effectiveIsKeepers ||
      (effectiveViewerScope === "wayfinder" && isSpokeWayfinderRole)
  );

  const [logs, setLogs] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [page, setPage] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterAction, setFilterAction] = useState("overview");
  const [scopeFilter, setScopeFilter] = useState<string>("ALL");
  const [timeRange, setTimeRange] = useState<string>("ALL");
  const [selectedLog, setSelectedLog] = useState<any | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<any | null>(null);
  const [fullDiffFieldKey, setFullDiffFieldKey] = useState<string | null>(null);
  const [fullDiffMode, setFullDiffMode] = useState<"split" | "unified">("split");
  const [liveHydratedFields, setLiveHydratedFields] = useState<Record<string, string>>({});
  const profileCacheRef = useRef<Record<string, any>>({});

  // Retention & Archive Manager State
  const [isRetentionOpen, setIsRetentionOpen] = useState(false);
  const [retentionDays, setRetentionDays] = useState<number>(90);
  const [agedLogsCount, setAgedLogsCount] = useState<number>(0);
  const [isPruning, setIsPruning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);

  const isInline = (isOpen === undefined || embedded) && !isSidePanel;

  const effectiveSearch =
    embedded && externalSearch !== undefined ? externalSearch : search;
  const effectiveFilter =
    embedded && externalFilterAction !== undefined
      ? externalFilterAction
      : filterAction;
  const effectiveScope =
    embedded && externalScopeFilter !== undefined
      ? externalScopeFilter
      : scopeFilter;
  const effectiveTimeRange =
    embedded && externalTimeRange !== undefined
      ? externalTimeRange
      : timeRange;

  useEffect(() => {
    if (openRetentionRef) {
      openRetentionRef.current = () => setIsRetentionOpen(true);
    }
  }, [openRetentionRef]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(effectiveSearch.trim());
      setPage(0);
    }, 220);
    return () => clearTimeout(timer);
  }, [effectiveSearch]);

  useEffect(() => {
    setPage(0);
  }, [effectiveFilter, effectiveScope, effectiveTimeRange, activeWorkspaceId, effectiveIsKeepers]);

  const resolveTargetClient = useCallback(() => {
    if (effectiveIsKeepers) {
      return supabaseAuth;
    }
    // Non-Keeper views strictly query the active Spoke database
    return getActiveGameClient();
  }, [effectiveIsKeepers, activeWorkspaceId]);

  const getTimeCutoffIso = (rangeKey: string): string | null => {
    const now = Date.now();
    const norm = String(rangeKey || "").toLowerCase();
    if (norm === "24h") return new Date(now - 24 * 60 * 60 * 1000).toISOString();
    if (norm === "7d") return new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    if (norm === "30d") return new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    if (norm === "90d") return new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
    return null;
  };

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    const client = resolveTargetClient();

    if (!client) {
      setLogs([]);
      setTotalCount(0);
      if (onCountChange) onCountChange(0);
      if (onLogsLoaded) onLogsLoaded([]);
      setLoading(false);
      return;
    }

    try {
      let query = client
        .from("audit_logs")
        .select("*", { count: "exact" })
        .order("created_at", { ascending: false });

      // Scope filtering in Keepers Core
      if (effectiveIsKeepers) {
        if (effectiveScope === "CORE_OS" || effectiveScope === "CORE") {
          query = query.or("game_name.eq.Core OS,game_name.is.null");
        } else if (effectiveScope === "SPOKES_ONLY") {
          query = query.not("game_name", "is", null).neq("game_name", "Core OS");
        } else if (effectiveScope !== "ALL") {
          query = query.eq("game_name", effectiveScope);
        }
      } else if (effectiveViewerScope === "public") {
        query = query
          .in("target_table", [...PUBLIC_ALLOWED_AUDIT_TABLES])
          .not("action", "ilike", "%Gateway Token%")
          .not("action", "ilike", "%Support Ticket%")
          .not("action", "ilike", "%Support Category%")
          .not("action", "ilike", "%Log Source%");
      } else if (effectiveViewerScope === "oversight") {
        query = query
          .or(
            "target_table.is.null,target_table.not.in.(spoke_gateway_tokens,spoke_credentials,api_keys)"
          )
          .not("action", "ilike", "%Gateway Token%");
      }

      // Time window filter
      const cutoffIso = getTimeCutoffIso(effectiveTimeRange);
      if (cutoffIso) {
        query = query.gte("created_at", cutoffIso);
      }

      // Server-side search
      if (debouncedSearch) {
        const safeQ = debouncedSearch.replace(/[,%()]/g, " ").trim();
        if (safeQ) {
          query = query.or(
            `action.ilike.%${safeQ}%,target_name.ilike.%${safeQ}%,target_table.ilike.%${safeQ}%,reason.ilike.%${safeQ}%`
          );
        }
      }

      // Server-side action category or exact action filter
      if (
        effectiveFilter &&
        effectiveFilter !== "ALL" &&
        effectiveFilter !== "overview" &&
        effectiveFilter !== "all"
      ) {
        if (effectiveFilter === "CAT_CREATE") {
          query = query.or("action.ilike.%Create%,action.ilike.%Add%,action.ilike.%Register%,action.ilike.%Upload%");
        } else if (effectiveFilter === "CAT_UPDATE") {
          query = query.or("action.ilike.%Update%,action.ilike.%Edit%,action.ilike.%Sync%,action.ilike.%Change%");
        } else if (effectiveFilter === "CAT_DELETE") {
          query = query.or("action.ilike.%Delete%,action.ilike.%Remove%,action.ilike.%Purge%,action.ilike.%Deprecate%");
        } else if (effectiveFilter === "CAT_SECURITY") {
          query = query.or("action.ilike.%Ban%,action.ilike.%Flag%,action.ilike.%Malware%,action.ilike.%DEFCON%,action.ilike.%Sever%");
        } else {
          query = query.eq("action", effectiveFilter);
        }
      }

      const fromIdx = page * PAGE_SIZE;
      const toIdx = fromIdx + PAGE_SIZE - 1;
      const { data: rawLogs, count, error } = await query.range(fromIdx, toIdx);

      if (error || !rawLogs) {
        setLogs([]);
        setTotalCount(0);
        setLoading(false);
        return;
      }

      // Client-side strict isolation guard:
      // Strip Core OS / private key / internal rows depending on effectiveViewerScope
      const activeWs = findWorkspaceByIdentifier(workspaces, activeWorkspaceId);
      const isolatedLogs = effectiveIsKeepers
        ? rawLogs
        : rawLogs.filter((row: any) => {
            if (!isAuditRowVisibleForScope(row, effectiveViewerScope)) return false;
            if (
              row.game_name &&
              activeWs?.name &&
              row.game_name !== activeWs.name &&
              row.game_name !== activeWs.schema_id
            ) {
              return false;
            }
            return true;
          });

      const uuidRegex =
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
      const candidateIds = new Set<string>();
      isolatedLogs.forEach((l: any) => {
        if (l.actor_id && typeof l.actor_id === "string") {
          candidateIds.add(l.actor_id.trim());
        }
        if (l.target_id && typeof l.target_id === "string") {
          const m = l.target_id.match(uuidRegex);
          if (m) m.forEach((id: string) => candidateIds.add(id));
        }
        if (l.target_name && typeof l.target_name === "string") {
          const m = l.target_name.match(uuidRegex);
          if (m) m.forEach((id: string) => candidateIds.add(id));
        }
        if (l.reason && typeof l.reason === "string") {
          const m = l.reason.match(uuidRegex);
          if (m) m.forEach((id: string) => candidateIds.add(id));
        }
      });

      const uncachedActorIds = Array.from(candidateIds).filter(
        (id) => !profileCacheRef.current[id]
      );

      if (uncachedActorIds.length > 0) {
        const [{ data: spokeProfs }, { data: authProfs }, { data: spokeMasons }] =
          await Promise.all([
            effectiveIsKeepers
              ? Promise.resolve({ data: [] as any[] })
              : client
                  .from("profiles")
                  .select(
                    "id, username, role, is_banned, is_comm_banned, blacklist_reason, comm_blacklist_reason"
                  )
                  .in("id", uncachedActorIds),
            supabaseAuth
              .from("profiles")
              .select("id, username, role, is_banned, blacklist_reason")
              .in("id", uncachedActorIds),
            effectiveIsKeepers
              ? Promise.resolve({ data: [] as any[] })
              : client
                  .from("masons")
                  .select("id, name, profile_id")
                  .in("id", uncachedActorIds),
          ]);

        if (spokeMasons) {
          spokeMasons.forEach((m: any) => {
            if (m?.id && m?.name && !profileCacheRef.current[m.id]) {
              profileCacheRef.current[m.id] = {
                id: m.id,
                username: m.name,
                role: "mason",
              };
            }
          });
        }

        if (authProfs) {
          authProfs.forEach((p: any) => {
            profileCacheRef.current[p.id] = p;
          });
        }
        if (spokeProfs) {
          spokeProfs.forEach((p: any) => {
            const existing = profileCacheRef.current[p.id];
            if (
              !existing ||
              !existing.username ||
              existing.username.startsWith("Citizen_")
            ) {
              profileCacheRef.current[p.id] = p;
            } else {
              profileCacheRef.current[p.id] = {
                ...existing,
                role: p.role && p.role !== "citizen" ? p.role : existing.role,
                is_banned: Boolean(existing.is_banned || p.is_banned),
                is_comm_banned: Boolean(
                  existing.is_comm_banned || p.is_comm_banned
                ),
                blacklist_reason:
                  existing.blacklist_reason || p.blacklist_reason,
                comm_blacklist_reason:
                  existing.comm_blacklist_reason || p.comm_blacklist_reason,
              };
            }
          });
        }
      }

      const replaceUuidsWithUsernames = (rawStr: string | null | undefined) => {
        if (!rawStr || typeof rawStr !== "string") return rawStr || "";
        return rawStr.replace(uuidRegex, (matchedUuid) => {
          const found =
            profileCacheRef.current[matchedUuid] ||
            profileCacheRef.current[matchedUuid.toLowerCase()];
          if (found?.username) {
            return `@${found.username}`;
          }
          return matchedUuid;
        });
      };

      const enriched = isolatedLogs.map((l: any) => {
        const parsed = parseAuditLogEntry(l);
        const prof = profileCacheRef.current[l.actor_id] || null;
        const resolvedTargetName = replaceUuidsWithUsernames(
          l.target_name || l.target_id || ""
        );
        const resolvedReason = replaceUuidsWithUsernames(parsed.cleanReason);
        const resolvedChanges = parsed.changes.map((c) => ({
          ...c,
          from: c.from !== undefined ? replaceUuidsWithUsernames(c.from) : undefined,
          to: c.to !== undefined ? replaceUuidsWithUsernames(c.to) : undefined,
        }));
        return {
          ...l,
          target_name: resolvedTargetName || l.target_name,
          profiles: prof,
          actor: prof,
          _cleanReason: resolvedReason,
          _changes: resolvedChanges,
          _hasChanges: resolvedChanges.length > 0,
        };
      });

      const resolvedTotal = effectiveIsKeepers
        ? typeof count === "number"
          ? count
          : enriched.length
        : typeof count === "number" && isolatedLogs.length === rawLogs.length
          ? count
          : enriched.length;

      setLogs(enriched);
      setTotalCount(resolvedTotal);
      if (onCountChange) onCountChange(resolvedTotal);
      if (onLogsLoaded) onLogsLoaded(enriched);
    } catch (err) {
      console.error("Failed to fetch audit logs:", err);
    } finally {
      setLoading(false);
    }
  }, [
    resolveTargetClient,
    effectiveIsKeepers,
    effectiveViewerScope,
    effectiveScope,
    effectiveTimeRange,
    debouncedSearch,
    effectiveFilter,
    page,
    activeWorkspaceId,
  ]);

  const fetchLogsRef = useRef(fetchLogs);
  useEffect(() => {
    fetchLogsRef.current = fetchLogs;
  }, [fetchLogs]);

  // Fetch aged logs count when Retention Drawer is open
  useEffect(() => {
    if (!isRetentionOpen) return;
    const client = resolveTargetClient();
    if (!client) {
      setAgedLogsCount(0);
      return;
    }
    const cutoff = new Date(
      Date.now() - retentionDays * 24 * 60 * 60 * 1000
    ).toISOString();
    client
      .from("audit_logs")
      .select("id", { count: "exact", head: true })
      .lt("created_at", cutoff)
      .then(({ count }) => {
        setAgedLogsCount(typeof count === "number" ? count : 0);
      });
  }, [isRetentionOpen, retentionDays, resolveTargetClient]);

  // Fetch logs when filters/page/search change
  useEffect(() => {
    if (!isInline && !isOpen) return;
    fetchLogs();
  }, [isOpen, isInline, fetchLogs]);

  // Subscribe to realtime inserts only when workspace/open state changes (not on every search/filter/page)
  useEffect(() => {
    if (!isInline && !isOpen) return;

    const client = resolveTargetClient();
    if (!client) return;

    const channelName = effectiveIsKeepers
      ? "core_audit_logs_realtime"
      : `spoke_audit_logs_${activeWorkspaceId || "active"}`;

    const channel = client
      .channel(channelName)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "audit_logs" },
        () => {
          fetchLogsRef.current();
        }
      )
      .subscribe();

    return () => {
      try {
        client.removeChannel(channel);
      } catch {}
    };
  }, [isOpen, isInline, resolveTargetClient, effectiveIsKeepers, activeWorkspaceId]);

  const handleExportArchive = async (format: "json" | "csv") => {
    if (effectiveViewerScope === "public") return;
    const client = resolveTargetClient();
    if (!client) return;
    setIsExporting(true);
    try {
      const { data } = await client
        .from("audit_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(5000);

      const rows = (data || [])
        .filter((r: any) => isAuditRowVisibleForScope(r, effectiveViewerScope))
        .map((r: any) => {
          const parsed = parseAuditLogEntry(r);
          return {
            id: r.id,
            created_at: r.created_at,
            game_name: r.game_name || (effectiveIsKeepers ? "Core OS" : "Spoke"),
            action: r.action,
            target_table: r.target_table,
            target_name: r.target_name,
            actor_id: r.actor_id,
            reason: parsed.cleanReason,
            changes: parsed.changes,
          };
        });

      const stamp = new Date().toISOString().slice(0, 10);
      const scopeTag = effectiveIsKeepers ? "keepers-core" : activeWorkspaceId || "spoke";

      if (format === "json") {
        const blob = new Blob([JSON.stringify(rows, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `sanctuary-audit-archive-${scopeTag}-${stamp}.json`;
        a.click();
        URL.revokeObjectURL(url);
      } else {
        const headers = [
          "id",
          "created_at",
          "game_name",
          "action",
          "target_table",
          "target_name",
          "actor_id",
          "reason",
          "changes",
        ];
        const csvLines = [
          headers.join(","),
          ...rows.map((r: any) =>
            headers
              .map((h) => {
                const raw = h === "changes" ? JSON.stringify(r.changes || []) : r[h] ?? "";
                return `"${String(raw).replace(/"/g, '""')}"`;
              })
              .join(",")
          ),
        ];
        const blob = new Blob([csvLines.join("\n")], { type: "text/csv" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `sanctuary-audit-archive-${scopeTag}-${stamp}.csv`;
        a.click();
        URL.revokeObjectURL(url);
      }
      pushStatus(
        t("audit_export_json", "Audit Archive Exported"),
        "success"
      );
    } catch (err: any) {
      pushStatus(err?.message || "Export failed", "error");
    } finally {
      setIsExporting(false);
    }
  };

  const handlePruneOldLogs = async () => {
    const client = resolveTargetClient();
    if (!client) return;
    setIsPruning(true);
    try {
      const { error } = await client.rpc("prune_old_audit_logs", {
        p_retention_days: retentionDays,
      });
      if (error) throw error;
      pushStatus(
        t("audit_prune_success", "Aged audit logs pruned successfully."),
        "success"
      );
      await fetchLogs();
      setIsRetentionOpen(false);
    } catch (err: any) {
      pushStatus(
        err?.message || "Retention prune requires prune_old_audit_logs SQL function.",
        "error"
      );
    } finally {
      setIsPruning(false);
    }
  };

  const scopeOptions = useMemo(() => {
    const wsNames = Array.from(
      new Set(
        (workspaces || [])
          .filter((w: any) => w && w.id !== "default_workspace" && w.name)
          .map((w: any) => w.name)
      )
    );
    return [
      { id: "ALL", label: t("audit_scope_all", "All (Core + Spokes)") },
      { id: "CORE_OS", label: t("audit_scope_core_only", "Core OS Only") },
      { id: "SPOKES_ONLY", label: t("audit_scope_spoke_only", "Spoke Only") },
      ...wsNames.map((name) => ({ id: String(name), label: String(name) })),
    ];
  }, [workspaces, t]);

  if (!isInline && !isOpen) return null;

  const uniqueActions = Array.from(
    new Set(logs.map((l) => l.action).filter(Boolean))
  );
  const filterOptions = [
    { id: "ALL", label: t("all_actions", "All Actions") },
    { id: "CAT_CREATE", label: `${t("create", "Create")} / ${t("add", "Add")}` },
    { id: "CAT_UPDATE", label: `${t("edit", "Update")} / ${t("modify", "Edit")}` },
    { id: "CAT_DELETE", label: `${t("delete", "Delete")} / ${t("remove", "Remove")}` },
    { id: "CAT_SECURITY", label: t("security_alert", "Security & Compliance") },
    ...uniqueActions.map((a) => ({ id: a as string, label: a as string })),
  ];

  const timeRangeOptions = [
    { id: "ALL", label: t("audit_time_all", "All Time") },
    { id: "24h", label: t("audit_time_24h", "Last 24 Hours") },
    { id: "7d", label: t("audit_time_7d", "Last 7 Days") },
    { id: "30d", label: t("audit_time_30d", "Last 30 Days") },
    { id: "90d", label: t("audit_time_90d", "Last 90 Days") },
  ];

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  const renderPaginationBar = () => {
    if (totalCount <= PAGE_SIZE && page === 0) return null;
    const startItem = totalCount === 0 ? 0 : page * PAGE_SIZE + 1;
    const endItem = Math.min(totalCount, (page + 1) * PAGE_SIZE);
    return (
      <div className="glass-panel rounded-2xl px-5 py-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-wrap items-center justify-between gap-4 w-full">
        <div className="flex items-center gap-2 text-[11px] font-black uppercase tracking-widest text-[var(--subtext)]">
          <span className="material-symbols-outlined !text-[16px] text-[var(--accent)]">
            {t("icon_database", "database")}
          </span>
          <span>
            {startItem}–{endItem} / {totalCount.toLocaleString()}{" "}
            {t("audit_logs", "Audit Logs")}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <ActionButton
            variant="glass"
            icon={t("icon_chevron_left", "chevron_left")}
            label={t("back", "Previous")}
            disabled={page <= 0 || loading}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          />
          <span className="px-3 py-1.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[10px] font-mono font-black text-[var(--text)]">
            {t("audit_page_of", "Page")} {page + 1} / {totalPages}
          </span>
          <ActionButton
            variant="glass"
            icon={t("icon_chevron_right", "chevron_right")}
            label={t("next", "Next")}
            disabled={page + 1 >= totalPages || loading}
            onClick={() => setPage((p) => p + 1)}
          />
        </div>
      </div>
    );
  };

  const renderRetentionDrawer = () => (
    <SidePanel
      isOpen={isRetentionOpen}
      onClose={() => setIsRetentionOpen(false)}
      title={t("audit_retention_title", "Audit Log Storage & Retention")}
      subtitle={t(
        "audit_retention_subtitle",
        "Manage log volume, cold-storage exports, and rolling retention"
      )}
      icon={t("icon_auto_delete", "auto_delete")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] max-w-[540px]"
      backdropZ="z-[55000]"
      panelZ="z-[55001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_auto_delete", "auto_delete")}
            variant="danger"
            tooltip={
              isPruning
                ? t("audit_pruning", "Pruning Aged Logs...")
                : `${t("audit_prune_btn", "Prune Logs Older Than Window")} (${retentionDays}d)`
            }
            disabled={isPruning || agedLogsCount === 0}
            onClick={handlePruneOldLogs}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5">
        <SidePanelHeroCard
          icon={t("icon_database", "database")}
          overline={
            effectiveIsKeepers
              ? t("keepers_core", "KEEPERS CORE")
              : t("audit_scope_spoke_only", "Spoke Only")
          }
          title={t("audit_retention_title", "Audit Log Storage & Retention")}
          description={t(
            "audit_retention_desc",
            "Export cold-storage archives (JSON or CSV) and prune aged entries beyond your retention window while preserving recent compliance history."
          )}
          badge={`${totalCount.toLocaleString()} ${t("audit_logs", "Logs")}`}
          variant="accent"
        >
          <div className="grid grid-cols-2 gap-3 w-full">
            <StatBox
              label={t("audit_total_records", "Total Records")}
              value={totalCount.toLocaleString()}
              icon={t("icon_history", "history")}
            />
            <StatBox
              label={`${t("audit_aged_records", "Aged Records")} (>${retentionDays}d)`}
              value={agedLogsCount.toLocaleString()}
              icon={t("icon_auto_delete", "auto_delete")}
              iconColorClass={
                agedLogsCount > 0 ? "text-[var(--warning)]" : "text-[var(--success)]"
              }
            />
          </div>
        </SidePanelHeroCard>

        <UniversalGroup
          title={t("audit_export_json", "Export Archive")}
          icon={t("icon_download", "download")}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
            <ActionButton
              variant="glass"
              icon={t("icon_data_object", "data_object")}
              label={t("audit_export_json", "Export JSON Archive")}
              disabled={isExporting || totalCount === 0}
              onClick={() => handleExportArchive("json")}
            />
            <ActionButton
              variant="glass"
              icon={t("icon_table_view", "table_view")}
              label={t("audit_export_csv", "Export CSV Archive")}
              disabled={isExporting || totalCount === 0}
              onClick={() => handleExportArchive("csv")}
            />
          </div>
        </UniversalGroup>

        <UniversalGroup
          title={t("audit_retention_window", "Retention Window")}
          icon={t("icon_schedule", "schedule")}
        >
          <SidePanelFilterBar className="grid-cols-2 gap-3">
            {[30, 60, 90, 180].map((days) => (
              <DashboardStatTile
                key={days}
                variant="filter"
                icon={t("icon_event_repeat", "event_repeat")}
                label={t("audit_retention_window", "Retention Window")}
                value={`${days} ${t("supporter_celebration_days_unit", "Days")}`}
                active={retentionDays === days}
                onClick={() => setRetentionDays(days)}
                accentColor="accent"
              />
            ))}
          </SidePanelFilterBar>
        </UniversalGroup>
      </div>
    </SidePanel>
  );

  useEffect(() => {
    setFullDiffFieldKey(null);
    setLiveHydratedFields({});
  }, [selectedLog?.id]);

  useEffect(() => {
    if (!fullDiffFieldKey || !selectedLog) return;
    const entryChanges: ParsedAuditEdit[] =
      selectedLog?._changes ?? parseAuditLogEntry(selectedLog).changes;
    const targetChange = entryChanges.find((c) => c.field === fullDiffFieldKey);
    if (!targetChange?.isLegacyTruncatedTo || liveHydratedFields[fullDiffFieldKey]) return;

    const tbl = String(selectedLog.target_table || "").trim().toLowerCase();
    const targetName = String(selectedLog.target_name || "").trim();
    const lookupMeta: Record<
      string,
      { matchCols: string[]; useCore: boolean }
    > = {
      keeper_system_broadcasts: { matchCols: ["title"], useCore: true },
      system_directives: { matchCols: ["title", "slug"], useCore: true },
      sanctuary_schemas: { matchCols: ["id", "display_name"], useCore: true },
      system_broadcasts: { matchCols: ["title"], useCore: false },
      mods: { matchCols: ["name"], useCore: false },
      collections: { matchCols: ["name"], useCore: false },
    };
    const meta = lookupMeta[tbl];
    if (!meta || !targetName) return;

    const client = meta.useCore ? supabaseAuth : resolveTargetClient();
    if (!client) return;

    let cancelled = false;
    (async () => {
      for (const col of meta.matchCols) {
        try {
          const { data } = await client
            .from(tbl)
            .select("*")
            .eq(col, targetName)
            .limit(1)
            .maybeSingle();
          if (cancelled || !data) continue;
          const liveVal = (data as any)[fullDiffFieldKey];
          if (liveVal !== undefined && liveVal !== null) {
            const fullStr = formatAuditValueDisplay(liveVal);
            const recordedPrefix = String(targetChange.to || "")
              .replace(/\.\.\.$/, "")
              .trim();
            if (
              fullStr &&
              fullStr.length > recordedPrefix.length &&
              (!recordedPrefix || fullStr.startsWith(recordedPrefix.slice(0, 80)))
            ) {
              setLiveHydratedFields((prev) => ({
                ...prev,
                [fullDiffFieldKey]: fullStr,
              }));
            }
            break;
          }
        } catch {
          // Non-fatal best-effort live hydration for legacy 220-char audit entries
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fullDiffFieldKey, liveHydratedFields, resolveTargetClient, selectedLog]);

  const renderInlineDiffSpans = (
    text: string,
    spans: InlineDiffSpan[] | undefined,
    tone: "remove" | "add" | "same"
  ) => {
    if (!spans || spans.length === 0 || tone === "same") {
      return text || "\u00A0";
    }
    const highlightClass =
      tone === "remove"
        ? "bg-[color-mix(in_srgb,var(--danger)_26%,transparent)] text-[var(--text)] rounded px-0.5"
        : "bg-[color-mix(in_srgb,var(--success)_26%,transparent)] text-[var(--text)] rounded px-0.5";
    return spans.map((sp, i) =>
      sp.changed ? (
        <span key={i} className={highlightClass}>
          {sp.text}
        </span>
      ) : (
        <React.Fragment key={i}>{sp.text}</React.Fragment>
      )
    );
  };

  const renderLogDetailsDrawer = () => {
    const cleanReason =
      selectedLog?._cleanReason ??
      (selectedLog ? parseAuditLogEntry(selectedLog).cleanReason : "");
    const changes: ParsedAuditEdit[] =
      selectedLog?._changes ??
      (selectedLog ? parseAuditLogEntry(selectedLog).changes : []);
    const longChanges = changes.filter((c) => Boolean(c.isLong));
    const activeDiffEdit =
      (fullDiffFieldKey && changes.find((c) => c.field === fullDiffFieldKey)) ||
      null;
    const resolvedFullFrom = activeDiffEdit?.from;
    const resolvedFullTo =
      (activeDiffEdit && liveHydratedFields[activeDiffEdit.field]) ||
      activeDiffEdit?.to;
    const computedDiff = activeDiffEdit
      ? computeAuditBodyDiff(resolvedFullFrom, resolvedFullTo)
      : null;

    return (
      <>
        <SidePanel
          isOpen={!!selectedLog}
          onClose={() => {
            setFullDiffFieldKey(null);
            setSelectedLog(null);
          }}
          title={t("audit_details_title", "Audit Log Details")}
          subtitle={
            selectedLog
              ? new Date(selectedLog.created_at).toLocaleString()
              : undefined
          }
          icon={t("icon_history", "history")}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-[94vw] md:w-[780px] lg:w-[860px]"
          backdropZ="z-[55000]"
          panelZ="z-[55001]"
          headerActions={
            longChanges.length > 0 || (selectedLog?.profiles && !hideEditIdentity) ? (
              <PanelHeaderGroup>
                {longChanges.length > 0 && (
                  <PanelHeaderButton
                    icon={t("icon_open_in_full", "open_in_full")}
                    tooltip={t("audit_show_full_edit", "Show Full Edit")}
                    variant="accent"
                    onClick={() => setFullDiffFieldKey(longChanges[0].field)}
                  />
                )}
                {selectedLog?.profiles && !hideEditIdentity && (
                  <PanelHeaderButton
                    icon={t("icon_person", "person")}
                    tooltip={t("edit_identity", "Edit Identity")}
                    onClick={() => setSelectedProfile(selectedLog.profiles)}
                  />
                )}
              </PanelHeaderGroup>
            ) : undefined
          }
        >
        {selectedLog && (
          <div className="flex flex-col gap-5 pb-6">
            <SidePanelHeroCard
              icon={t("icon_receipt_long", "receipt_long")}
              overline={t("audit_logs", "Audit Logs")}
              title={selectedLog.action || t("action", "Action")}
              description={
                cleanReason ||
                t("audit_logs_desc", "System and user activity logs")
              }
              badge={formatAuditTableLabel(selectedLog.target_table, t)}
              badgeIcon={t("icon_database", "database")}
              variant="accent"
            >
              <div
                className={`grid grid-cols-2 ${
                  effectiveIsKeepers ? "lg:grid-cols-4" : "sm:grid-cols-3"
                } gap-3 w-full`}
              >
                <StatBox
                  label={t("actor", "Actor")}
                  value={
                    selectedLog.profiles?.username
                      ? `@${selectedLog.profiles.username}`
                      : t("system", "System")
                  }
                  icon={t("icon_person", "person")}
                />
                <StatBox
                  label={t("role", "Role")}
                  value={normalizeAllCapsForThemeCase(
                    (selectedLog.profiles?.role || t("system", "System")).toUpperCase()
                  )}
                  icon={t("icon_badge", "badge")}
                />
                {effectiveIsKeepers && (
                  <StatBox
                    label={t("workspace", "Workspace")}
                    value={selectedLog.game_name || "Core OS"}
                    icon={t("icon_dns", "dns")}
                  />
                )}
                <StatBox
                  label={t("target", "Target")}
                  value={normalizeAllCapsForThemeCase(
                    formatAuditTargetLabel(selectedLog.target_name) ||
                      formatAuditTableLabel(selectedLog.target_table, t)
                  )}
                  icon={t("icon_target", "my_location")}
                />
              </div>
            </SidePanelHeroCard>

            {/* Recorded Edits / Field Diff Breakdown */}
            <UniversalGroup
              title={t(
                "audit_recorded_edits",
                "Recorded Edits & Field Changes"
              )}
              icon={t("icon_difference", "difference")}
              count={changes.length}
            >
              {changes.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                  {changes.map((chg: ParsedAuditEdit, idx: number) => {
                    const isLongField = Boolean(chg.isLong);
                    const hasBoth = chg.from !== undefined && chg.to !== undefined;
                    return (
                      <div
                        key={`${chg.field}_${idx}`}
                        className={`flex flex-col gap-2.5 p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] ${
                          isLongField || changes.length === 1 ? "md:col-span-2" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_edit_note", "edit_note")}
                            </span>
                            <span>{chg.label}</span>
                          </span>

                          <div className="flex items-center gap-2 ml-auto shrink-0">
                            {isLongField && (
                              <ActionButton
                                variant="glass"
                                icon={t("icon_open_in_full", "open_in_full")}
                                onClick={() => setFullDiffFieldKey(chg.field)}
                                className="!px-2.5 !py-1 !text-[10px] shrink-0 whitespace-nowrap"
                              >
                                {t("audit_show_full_edit", "Show Full Edit")}
                              </ActionButton>
                            )}
                            <span
                              className={`${VAULT_CHIP_CLASS} ${
                                chg.from === undefined && chg.to !== undefined
                                  ? "!text-[var(--success)]"
                                  : chg.from !== undefined && chg.to === undefined
                                    ? "!text-[var(--danger)]"
                                    : "!text-[var(--accent)]"
                              }`}
                            >
                              <span>
                                {chg.from === undefined && chg.to !== undefined
                                  ? t("add", "Added")
                                  : chg.from !== undefined && chg.to === undefined
                                    ? t("remove", "Removed")
                                    : t("audit_new_value", "Updated")}
                              </span>
                            </span>
                          </div>
                        </div>

                        <div
                          className={`grid grid-cols-1 ${
                            hasBoth ? "sm:grid-cols-2" : ""
                          } gap-2.5 pt-0.5 ${isLongField ? "cursor-pointer" : ""}`}
                          onClick={
                            isLongField
                              ? () => setFullDiffFieldKey(chg.field)
                              : undefined
                          }
                        >
                          {chg.from !== undefined && (
                            <div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[color-mix(in_srgb,var(--danger)_6%,transparent)] border border-[color-mix(in_srgb,var(--danger)_25%,transparent)] min-w-0">
                              <span className="text-[8px] font-black uppercase tracking-widest text-[var(--danger)] opacity-80">
                                {t("audit_prev_value", "Previous")}
                              </span>
                              <span className="text-xs font-mono font-bold text-[var(--text)] break-words whitespace-pre-wrap line-clamp-5 no-text-case">
                                {chg.from}
                              </span>
                            </div>
                          )}
                          {chg.to !== undefined && (
                            <div className="flex flex-col gap-1 p-2.5 rounded-lg bg-[color-mix(in_srgb,var(--success)_6%,transparent)] border border-[color-mix(in_srgb,var(--success)_25%,transparent)] min-w-0">
                              <span className="text-[8px] font-black uppercase tracking-widest text-[var(--success)] opacity-80">
                                {t("audit_new_value", "Updated")}
                              </span>
                              <span className="text-xs font-mono font-bold text-[var(--text)] break-words whitespace-pre-wrap line-clamp-5 no-text-case">
                                {chg.to}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="flex items-center gap-3 p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-xs font-bold text-[var(--subtext)]">
                  <div className="w-8 h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined !text-[16px]">
                      {t("icon_info", "info")}
                    </span>
                  </div>
                  <span>
                    {t(
                      "audit_no_field_diff",
                      "No granular field diff recorded for this entry."
                    )}
                  </span>
                </div>
              )}
            </UniversalGroup>

            <div
              className={`grid grid-cols-1 ${
                cleanReason ? "lg:grid-cols-2" : ""
              } gap-4 items-stretch`}
            >
              {cleanReason && (
                <UniversalGroup
                  title={t("reason", "Reason / Notes")}
                  icon={t("icon_description", "description")}
                >
                  <p className="text-xs font-bold text-[var(--text)] leading-relaxed whitespace-pre-wrap m-0 px-1 no-text-case">
                    {cleanReason}
                  </p>
                </UniversalGroup>
              )}

              <UniversalGroup
                title={t("audit_actor", "Actor Identity")}
                icon={t("icon_person", "person")}
              >
                <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-xs font-bold text-[var(--text)] flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined !text-[20px]">
                        {t("icon_person", "person")}
                      </span>
                    </div>
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="text-sm font-black text-[var(--text)] truncate">
                        {selectedLog.profiles?.username
                          ? `@${selectedLog.profiles.username}`
                          : t("system", "System")}
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_badge", "badge")}
                          </span>
                          <span>
                            {normalizeAllCapsForThemeCase(
                              (selectedLog.profiles?.role || t("system", "System")).toUpperCase()
                            )}
                          </span>
                        </span>
                        {selectedLog.profiles?.is_banned && (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                              {t("icon_gpp_bad", "gpp_bad")}
                            </span>
                            <span>{t("status_banned", "Banned")}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {selectedLog.profiles && !hideEditIdentity && (
                    <ActionButton
                      variant="glass"
                      icon={t("icon_person", "person")}
                      onClick={() => setSelectedProfile(selectedLog.profiles)}
                      className="!px-3.5 !py-2 shrink-0 whitespace-nowrap"
                    >
                      {t("edit_identity", "Edit Identity")}
                    </ActionButton>
                  )}
                </div>
              </UniversalGroup>
            </div>
          </div>
        )}
        </SidePanel>

        {/* Stacked Full-Body Edit Diff SidePanel */}
        <SidePanel
          isOpen={Boolean(selectedLog && activeDiffEdit)}
          onClose={() => setFullDiffFieldKey(null)}
          title={
            activeDiffEdit
              ? `${t("audit_full_diff_title", "Full Edit Diff")} • ${activeDiffEdit.label}`
              : t("audit_full_diff_title", "Full Edit Diff")
          }
          subtitle={
            selectedLog
              ? `${selectedLog.action || ""} • ${
                  formatAuditTargetLabel(selectedLog.target_name) ||
                  formatAuditTableLabel(selectedLog.target_table, t)
                }`
              : undefined
          }
          icon={t("icon_difference", "difference")}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-[95vw] md:w-[980px] lg:w-[1140px]"
          backdropZ="z-[56000]"
          panelZ="z-[56001]"
          headerActions={
            activeDiffEdit ? (
              <PanelHeaderGroup>
                {resolvedFullTo !== undefined && (
                  <PanelHeaderButton
                    icon={t("icon_content_copy", "content_copy")}
                    tooltip={t("audit_copy_updated_body", "Copy Updated Body")}
                    onClick={() => {
                      navigator.clipboard?.writeText(String(resolvedFullTo || ""));
                      pushStatus(
                        t("copied_to_clipboard", "Copied to clipboard"),
                        "success"
                      );
                    }}
                  />
                )}
              </PanelHeaderGroup>
            ) : undefined
          }
        >
          {selectedLog && activeDiffEdit && computedDiff && (
            <div className="flex flex-col gap-4 pb-8">
              <SidePanelHeroCard
                icon={t("icon_difference", "difference")}
                overline={
                  formatAuditTargetLabel(selectedLog.target_name) ||
                  formatAuditTableLabel(selectedLog.target_table, t)
                }
                title={`${activeDiffEdit.label} — ${selectedLog.action || t("action", "Action")}`}
                badge={formatAuditTableLabel(selectedLog.target_table, t)}
                badgeIcon={t("icon_database", "database")}
                variant="accent"
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                  <StatBox
                    label={t("audit_diff_lines_added", "Lines Added")}
                    value={`+${computedDiff.addedLines}`}
                    icon={t("icon_add", "add")}
                    iconColorClass="text-[var(--success)]"
                  />
                  <StatBox
                    label={t("audit_diff_lines_removed", "Lines Removed")}
                    value={`-${computedDiff.removedLines}`}
                    icon={t("icon_remove", "remove")}
                    iconColorClass="text-[var(--danger)]"
                  />
                  <StatBox
                    label={t("audit_diff_char_delta", "Character Delta")}
                    value={
                      computedDiff.charDelta > 0
                        ? `+${computedDiff.charDelta.toLocaleString()}`
                        : computedDiff.charDelta.toLocaleString()
                    }
                    icon={t("icon_text_fields", "text_fields")}
                    iconColorClass="text-[var(--accent)]"
                  />
                </div>
              </SidePanelHeroCard>

              {changes.length > 1 && (
                <div className="flex items-center gap-2 flex-wrap">
                  {changes.map((c) => {
                    const active = c.field === activeDiffEdit.field;
                    return (
                      <button
                        key={c.field}
                        type="button"
                        onClick={() => setFullDiffFieldKey(c.field)}
                        className={`${VAULT_CHIP_CLASS} cursor-pointer transition-all ${
                          active
                            ? "!border-[color-mix(in_srgb,var(--accent)_55%,transparent)] !text-[var(--accent)]"
                            : "opacity-75 hover:opacity-100"
                        }`}
                      >
                        <span className="material-symbols-outlined !text-[12px]">
                          {c.isLong
                            ? t("icon_subject", "subject")
                            : t("icon_edit_note", "edit_note")}
                        </span>
                        <span>{c.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {(activeDiffEdit.isLegacyTruncatedFrom ||
                (activeDiffEdit.isLegacyTruncatedTo &&
                  !liveHydratedFields[activeDiffEdit.field])) && (
                <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex items-center gap-2.5 text-xs text-[var(--subtext)]">
                  <span className="material-symbols-outlined !text-[16px] text-[var(--warning)] shrink-0">
                    {t("icon_info", "info")}
                  </span>
                  <span className="no-text-case">
                    {liveHydratedFields[activeDiffEdit.field]
                      ? t(
                          "audit_legacy_trunc_hydrated_note",
                          "Prior State on this historical log entry was capped at 220 characters; Updated State was hydrated from the live record."
                        )
                      : t(
                          "audit_legacy_trunc_note",
                          "This historical log entry was recorded with a 220-character summary cap. All new edits store full bodies automatically."
                        )}
                  </span>
                </div>
              )}

              <SidePanelFilterBar className="grid-cols-2 gap-3">
                <DashboardStatTile
                  variant="filter"
                  className="!w-full"
                  icon={t("icon_view_column", "view_column")}
                  label={t("audit_diff_mode_split", "Side-by-Side")}
                  value={`${computedDiff.sideBySide.length} ${t("audit_diff_rows_unit", "Rows")}`}
                  active={fullDiffMode === "split"}
                  onClick={() => setFullDiffMode("split")}
                  colorClass="text-[var(--accent)]"
                />
                <DashboardStatTile
                  variant="filter"
                  className="!w-full"
                  icon={t("icon_difference", "difference")}
                  label={t("audit_diff_mode_unified", "Unified Diff")}
                  value={`${computedDiff.unified.length} ${t("audit_diff_lines_unit", "Lines")}`}
                  active={fullDiffMode === "unified"}
                  onClick={() => setFullDiffMode("unified")}
                  colorClass="text-[var(--accent)]"
                />
              </SidePanelFilterBar>

              {fullDiffMode === "split" ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 w-full">
                  {/* Left: Prior State */}
                  <div className="glass-surface rounded-2xl border border-[color-mix(in_srgb,var(--danger)_24%,transparent)] overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,transparent)] flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--danger)]">
                        {t("audit_prev_value", "Previous")}
                      </span>
                      {resolvedFullFrom !== undefined && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(String(resolvedFullFrom || ""));
                            pushStatus(
                              t("copied_to_clipboard", "Copied to clipboard"),
                              "success"
                            );
                          }}
                          className="text-[10px] font-bold text-[var(--subtext)] hover:text-[var(--text)] flex items-center gap-1 cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_content_copy", "content_copy")}
                          </span>
                          <span>{t("copy", "Copy")}</span>
                        </button>
                      )}
                    </div>
                    <div className="max-h-[62vh] overflow-y-auto custom-scrollbar divide-y divide-[color-mix(in_srgb,var(--text)_5%,transparent)] font-mono text-xs no-text-case">
                      {resolvedFullFrom === undefined ? (
                        <div className="p-4 text-[var(--subtext)] italic">
                          {t("none", "None")}
                        </div>
                      ) : (
                        computedDiff.sideBySide.map((row, rIdx) => {
                          const cell = row.left;
                          const rowBg = !cell
                            ? "bg-black/15 opacity-45"
                            : cell.kind === "remove" || cell.kind === "modify"
                              ? "bg-[color-mix(in_srgb,var(--danger)_9%,transparent)]"
                              : "";
                          return (
                            <div
                              key={`l_${rIdx}`}
                              className={`flex items-start gap-2.5 px-3 py-1.5 min-h-[26px] ${rowBg}`}
                            >
                              <span className="w-8 shrink-0 text-right text-[10px] text-[var(--subtext)] opacity-55 select-none pt-0.5">
                                {cell?.lineNo ?? ""}
                              </span>
                              <span className="w-3 shrink-0 text-[10px] font-black text-[var(--danger)] select-none pt-0.5">
                                {cell && cell.kind !== "same" ? "-" : ""}
                              </span>
                              <div className="flex-1 min-w-0 whitespace-pre-wrap break-words leading-relaxed text-[var(--text)]">
                                {cell
                                  ? renderInlineDiffSpans(
                                      cell.text,
                                      cell.spans,
                                      cell.kind === "same" ? "same" : "remove"
                                    )
                                  : "\u00A0"}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  {/* Right: Updated State */}
                  <div className="glass-surface rounded-2xl border border-[color-mix(in_srgb,var(--success)_24%,transparent)] overflow-hidden flex flex-col">
                    <div className="px-3.5 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--success)_6%,transparent)] flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--success)]">
                        {t("audit_new_value", "Updated")}
                      </span>
                      {resolvedFullTo !== undefined && (
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(String(resolvedFullTo || ""));
                            pushStatus(
                              t("copied_to_clipboard", "Copied to clipboard"),
                              "success"
                            );
                          }}
                          className="text-[10px] font-bold text-[var(--subtext)] hover:text-[var(--text)] flex items-center gap-1 cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[12px]">
                            {t("icon_content_copy", "content_copy")}
                          </span>
                          <span>{t("copy", "Copy")}</span>
                        </button>
                      )}
                    </div>
                    <div className="max-h-[62vh] overflow-y-auto custom-scrollbar divide-y divide-[color-mix(in_srgb,var(--text)_5%,transparent)] font-mono text-xs no-text-case">
                      {resolvedFullTo === undefined ? (
                        <div className="p-4 text-[var(--subtext)] italic">
                          {t("none", "None")}
                        </div>
                      ) : (
                        computedDiff.sideBySide.map((row, rIdx) => {
                          const cell = row.right;
                          const rowBg = !cell
                            ? "bg-black/15 opacity-45"
                            : cell.kind === "add" || cell.kind === "modify"
                              ? "bg-[color-mix(in_srgb,var(--success)_9%,transparent)]"
                              : "";
                          return (
                            <div
                              key={`r_${rIdx}`}
                              className={`flex items-start gap-2.5 px-3 py-1.5 min-h-[26px] ${rowBg}`}
                            >
                              <span className="w-8 shrink-0 text-right text-[10px] text-[var(--subtext)] opacity-55 select-none pt-0.5">
                                {cell?.lineNo ?? ""}
                              </span>
                              <span className="w-3 shrink-0 text-[10px] font-black text-[var(--success)] select-none pt-0.5">
                                {cell && cell.kind !== "same" ? "+" : ""}
                              </span>
                              <div className="flex-1 min-w-0 whitespace-pre-wrap break-words leading-relaxed text-[var(--text)]">
                                {cell
                                  ? renderInlineDiffSpans(
                                      cell.text,
                                      cell.spans,
                                      cell.kind === "same" ? "same" : "add"
                                    )
                                  : "\u00A0"}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="glass-surface rounded-2xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] overflow-hidden flex flex-col">
                  <div className="max-h-[65vh] overflow-y-auto custom-scrollbar divide-y divide-[color-mix(in_srgb,var(--text)_5%,transparent)] font-mono text-xs no-text-case">
                    {computedDiff.unified.map((ln, lIdx) => {
                      const rowBg =
                        ln.kind === "remove"
                          ? "bg-[color-mix(in_srgb,var(--danger)_10%,transparent)]"
                          : ln.kind === "add"
                            ? "bg-[color-mix(in_srgb,var(--success)_10%,transparent)]"
                            : "";
                      const markerColor =
                        ln.kind === "remove"
                          ? "text-[var(--danger)]"
                          : ln.kind === "add"
                            ? "text-[var(--success)]"
                            : "text-[var(--subtext)] opacity-40";
                      const marker =
                        ln.kind === "remove" ? "-" : ln.kind === "add" ? "+" : " ";
                      return (
                        <div
                          key={`u_${lIdx}`}
                          className={`flex items-start gap-2.5 px-3.5 py-1.5 min-h-[26px] ${rowBg}`}
                        >
                          <span className="w-8 shrink-0 text-right text-[10px] text-[var(--subtext)] opacity-50 select-none pt-0.5">
                            {ln.oldLineNo ?? ""}
                          </span>
                          <span className="w-8 shrink-0 text-right text-[10px] text-[var(--subtext)] opacity-50 select-none pt-0.5">
                            {ln.newLineNo ?? ""}
                          </span>
                          <span className={`w-3 shrink-0 text-[10px] font-black select-none pt-0.5 ${markerColor}`}>
                            {marker}
                          </span>
                          <div className="flex-1 min-w-0 whitespace-pre-wrap break-words leading-relaxed text-[var(--text)]">
                            {renderInlineDiffSpans(ln.text, ln.spans, ln.kind)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </SidePanel>

        <SharedIdentityEditor
          profile={selectedProfile}
          onClose={() => setSelectedProfile(null)}
          onUpdated={() => {
            profileCacheRef.current = {};
            fetchLogs();
          }}
          isSkinny={true}
          isKeepers={effectiveIsKeepers}
          backdropZ="z-[60000]"
          panelZ="z-[60001]"
        />
      </>
    );
  };

  const renderAuditCard = (log: any) => {
    const actionLower = (log.action || "").toLowerCase();
    const isDanger =
      actionLower.includes("delete") ||
      actionLower.includes("remove") ||
      actionLower.includes("purge") ||
      actionLower.includes("ban") ||
      actionLower.includes("malware") ||
      actionLower.includes("reject") ||
      actionLower.includes("sever");
    const isSuccess =
      actionLower.includes("create") ||
      actionLower.includes("add") ||
      actionLower.includes("approve") ||
      actionLower.includes("verify") ||
      actionLower.includes("register");

    const statusIcon = isDanger
      ? t("icon_gpp_maybe", "gpp_maybe")
      : isSuccess
        ? t("icon_check_circle", "check_circle")
        : t("icon_history", "history");
    const statusTextClass = isDanger
      ? "text-[var(--danger)]"
      : isSuccess
        ? "text-[var(--success)]"
        : "text-[var(--accent)]";
    const statusBorderClass = isDanger
      ? "border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
      : isSuccess
        ? "border-[color-mix(in_srgb,var(--success)_25%,transparent)]"
        : undefined;

    const actorName = log.profiles?.username
      ? `@${log.profiles.username}`
      : t("system", "System");
    const actorRole = normalizeAllCapsForThemeCase(
      (log.profiles?.role || t("system", "System")).toUpperCase()
    );

    const cleanReason = log._cleanReason ?? parseAuditLogEntry(log).cleanReason;
    const changes = log._changes ?? parseAuditLogEntry(log).changes;

    return (
      <UniversalCard
        key={log.id}
        layout="vertical"
        title={log.action || t("action", "Action")}
        subtitle={normalizeAllCapsForThemeCase(
          formatAuditTargetLabel(log.target_name) ||
            formatAuditTableLabel(log.target_table, t)
        )}
        icon={statusIcon}
        statusColor={statusBorderClass}
        onClick={() => setSelectedLog(log)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("details", "Details"),
              icon: t("icon_history", "history"),
              onClick: () => setSelectedLog(log),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(String(cleanReason || log.action || "")),
            },
          ];
          openSanctuaryContextMenu(e, menuItems);
        }}
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${statusTextClass}`}
              >
                {statusIcon}
              </span>
              <span>{actorRole}</span>
            </div>
          </div>
        }
        badges={
          <>
            {effectiveIsKeepers && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_dns", "dns")}
                </span>
                <span className="truncate max-w-[130px]">
                  {log.game_name || "Core OS"}
                </span>
              </div>
            )}
            {log.target_table && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_database", "database")}
                </span>
                <span>{formatAuditTableLabel(log.target_table, t)}</span>
              </div>
            )}
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_person", "person")}
              </span>
              <span className="truncate max-w-[140px]">{actorName}</span>
            </div>
            {changes.length > 0 && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_difference", "difference")}
                </span>
                <span>
                  {changes.length} {t("audit_fields_edited", "Fields Edited")}
                </span>
              </div>
            )}
          </>
        }
        footer={
          <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
            <span className="font-mono opacity-75">
              {new Date(log.created_at).toLocaleString()}
            </span>
            <span className="text-[var(--text)] group-hover:text-[var(--accent)] transition-all flex items-center gap-1 shrink-0">
              {t("details", "Details")}{" "}
              <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        <div className="flex flex-col gap-2">
          {cleanReason && (
            <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed line-clamp-2">
              {cleanReason}
            </p>
          )}
          {changes.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {changes.slice(0, 2).map((chg: any, idx: number) => (
                <div
                  key={`${chg.field}_${idx}`}
                  className="px-2 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[10px] font-mono flex items-center gap-1.5 max-w-full truncate"
                >
                  <span className="font-black text-[var(--subtext)]">
                    {chg.label}:
                  </span>
                  {chg.from !== undefined && chg.to !== undefined ? (
                    <span className="truncate text-[var(--text)]">
                      <span className="text-[var(--danger)] line-through opacity-75">
                        {chg.previewFrom ?? chg.from}
                      </span>{" "}
                      &rarr;{" "}
                      <span className="text-[var(--success)] font-bold">
                        {chg.previewTo ?? chg.to}
                      </span>
                    </span>
                  ) : (
                    <span className="truncate text-[var(--accent)] font-bold">
                      {(chg.previewTo ?? chg.to) ?? (chg.previewFrom ?? chg.from)}
                    </span>
                  )}
                </div>
              ))}
              {changes.length > 2 && (
                <span className="px-2 py-1 rounded-lg glass-surface text-[9px] font-black text-[var(--subtext)]">
                  +{changes.length - 2}
                </span>
              )}
            </div>
          )}
        </div>
      </UniversalCard>
    );
  };

  const renderSidePanelAuditRow = (log: any) => {
    const actionLower = (log.action || "").toLowerCase();
    const isDanger =
      actionLower.includes("delete") ||
      actionLower.includes("remove") ||
      actionLower.includes("purge") ||
      actionLower.includes("ban") ||
      actionLower.includes("malware") ||
      actionLower.includes("reject") ||
      actionLower.includes("sever");
    const isSuccess =
      actionLower.includes("create") ||
      actionLower.includes("add") ||
      actionLower.includes("approve") ||
      actionLower.includes("verify") ||
      actionLower.includes("register");

    const statusIcon = isDanger
      ? t("icon_gpp_maybe", "gpp_maybe")
      : isSuccess
        ? t("icon_check_circle", "check_circle")
        : t("icon_history", "history");
    const statusTextClass = isDanger
      ? "text-[var(--danger)]"
      : isSuccess
        ? "text-[var(--success)]"
        : "text-[var(--accent)]";
    const statusBorderClass = isDanger
      ? "border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
      : isSuccess
        ? "border-[color-mix(in_srgb,var(--success)_25%,transparent)]"
        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]";

    const actorName = log.profiles?.username
      ? `@${log.profiles.username}`
      : t("system", "System");
    const actorRole = normalizeAllCapsForThemeCase(
      (log.profiles?.role || t("system", "System")).toUpperCase()
    );

    const cleanReason = log._cleanReason ?? parseAuditLogEntry(log).cleanReason;
    const changes = log._changes ?? parseAuditLogEntry(log).changes;

    return (
      <div
        key={log.id}
        onClick={() => setSelectedLog(log)}
        className={`glass-surface rounded-2xl p-4 border ${statusBorderClass} hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] transition-all cursor-pointer group flex flex-col justify-between gap-3 w-full`}
      >
        <div className="flex flex-col gap-2.5 w-full">
          {/* Top Row: Boxed Icon on Left, Badges on Right */}
          <div className="flex items-center justify-between gap-2 w-full">
            <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0">
              <span className={`material-symbols-outlined !text-[18px] ${statusTextClass}`}>
                {statusIcon}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
              {effectiveIsKeepers && (
                <div className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                    {t("icon_dns", "dns")}
                  </span>
                  <span className="truncate max-w-[110px]">
                    {log.game_name || "Core OS"}
                  </span>
                </div>
              )}
              <div className={VAULT_CHIP_CLASS}>
                <span className={`material-symbols-outlined !text-[12px] ${statusTextClass}`}>
                  {statusIcon}
                </span>
                <span>{actorRole}</span>
              </div>
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_person", "person")}
                </span>
                <span className="truncate max-w-[110px]">{actorName}</span>
              </div>
              {changes.length > 0 && (
                <div className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                    {t("icon_difference", "difference")}
                  </span>
                  <span>{changes.length}</span>
                </div>
              )}
            </div>
          </div>

          {/* Middle Block: Overline + Full Title + Reason / Diffs */}
          <div className="flex flex-col gap-1 w-full">
            <span className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-85 truncate">
              {log.target_name && log.target_table
                ? `${normalizeAllCapsForThemeCase(formatAuditTargetLabel(log.target_name))} • ${formatAuditTableLabel(log.target_table, t)}`
                : normalizeAllCapsForThemeCase(formatAuditTargetLabel(log.target_name)) ||
                  formatAuditTableLabel(log.target_table, t)}
            </span>
            <h4 className="text-sm font-black text-[var(--text)] tracking-tight leading-snug m-0">
              {log.action || t("action", "Action")}
            </h4>
            {cleanReason && (
              <p className="text-xs text-[var(--subtext)] opacity-80 leading-relaxed line-clamp-2 m-0 pt-0.5">
                {cleanReason}
              </p>
            )}
            {changes.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {changes.slice(0, 2).map((chg: any, idx: number) => (
                  <div
                    key={`${chg.field}_${idx}`}
                    className="px-2 py-0.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[10px] font-mono flex items-center gap-1 max-w-full truncate"
                  >
                    <span className="font-black text-[var(--subtext)]">
                      {chg.label}:
                    </span>
                    {chg.from !== undefined && chg.to !== undefined ? (
                      <span className="truncate text-[var(--text)]">
                        <span className="text-[var(--danger)] line-through opacity-75">
                          {chg.from}
                        </span>{" "}
                        &rarr;{" "}
                        <span className="text-[var(--success)] font-bold">
                          {chg.to}
                        </span>
                      </span>
                    ) : (
                      <span className="truncate text-[var(--accent)] font-bold">
                        {chg.to ?? chg.from}
                      </span>
                    )}
                  </div>
                ))}
                {changes.length > 2 && (
                  <span className="px-2 py-0.5 rounded-lg glass-surface text-[9px] font-black text-[var(--subtext)]">
                    +{changes.length - 2}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer Row: Timestamp on Left, Details on Right */}
        <div className="flex items-center justify-between w-full pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
          <span className="font-mono opacity-75">
            {new Date(log.created_at).toLocaleString()}
          </span>
          <span className="text-[var(--text)] group-hover:text-[var(--accent)] transition-all flex items-center gap-1 shrink-0">
            {t("details", "Details")}{" "}
            <span className="text-base leading-none">&rarr;</span>
          </span>
        </div>
      </div>
    );
  };

  if (!isInline) {
    const securityCount = logs.filter((log) => {
      const a = (log.action || "").toLowerCase();
      return (
        a.includes("delete") ||
        a.includes("remove") ||
        a.includes("purge") ||
        a.includes("ban") ||
        a.includes("malware") ||
        a.includes("sever") ||
        a.includes("defcon")
      );
    }).length;
    const editedCount = logs.filter((log) => {
      const ch = log._changes ?? parseAuditLogEntry(log).changes;
      return ch.length > 0;
    }).length;

    return (
      <>
        <SidePanel
          isOpen={!!isOpen}
          onClose={onClose || (() => {})}
          title={t("audit_logs", "Audit Logs")}
          subtitle={t("audit_logs_desc", "System and user activity logs")}
          icon={t("icon_history", "history")}
          iconColorClass="theme-text-accent"
          widthClass="w-[90vw] md:w-[860px]"
          headerActions={
            effectiveViewerScope !== "public" || canManageRetention ? (
              <PanelHeaderGroup>
                {effectiveViewerScope !== "public" && (
                  <PanelHeaderButton
                    icon={t("icon_download", "download")}
                    tooltip={t("audit_export_json", "Export Archive (JSON)")}
                    disabled={isExporting}
                    onClick={() => handleExportArchive("json")}
                  />
                )}
                {canManageRetention && (
                  <PanelHeaderButton
                    icon={t("icon_auto_delete", "auto_delete")}
                    tooltip={t("audit_retention_btn", "Storage & Retention")}
                    onClick={() => setIsRetentionOpen(true)}
                  />
                )}
              </PanelHeaderGroup>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_history", "history")}
              overline={t("audit_logs", "Audit Logs")}
              title={t("audit_logs_title", "System Activity Ledger")}
              description={t(
                "audit_logs_desc",
                "System and user activity logs"
              )}
              badge={`${totalCount.toLocaleString()} ${t("events", "Events")}`}
              variant="accent"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
                <StatBox
                  label={t("audit_total_records", "Total Records")}
                  value={totalCount.toLocaleString()}
                  icon={t("icon_history", "history")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("security_alert", "Security & Alerts")}
                  value={securityCount}
                  icon={t("icon_gpp_maybe", "gpp_maybe")}
                  iconColorClass={
                    securityCount > 0
                      ? "text-[var(--warning)]"
                      : "text-[var(--subtext)]"
                  }
                />
                <StatBox
                  label={t("audit_fields_edited", "Field Edits")}
                  value={editedCount}
                  icon={t("icon_difference", "difference")}
                  iconColorClass="text-[var(--success)]"
                />
              </div>
            </SidePanelHeroCard>

            <ActionPill
              searchQuery={search}
              setSearchQuery={setSearch}
              searchPlaceholder={t("search_logs", "Search logs...") as string}
              primaryPopover={{
                icon: t("icon_tune", "tune"),
                label: t("filters", "Filters"),
                content: (
                  <div className="flex flex-col w-[280px] p-4 max-w-[calc(100vw-40px)] gap-3">
                    {effectiveIsKeepers && (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          {t("audit_scope_filter", "Log Scope")}
                        </span>
                        <CustomDropdown
                          flat={true}
                          disableTint={true}
                          variant="pill"
                          value={scopeFilter}
                          onChange={(v: string[]) => setScopeFilter(v[0] || "ALL")}
                          options={scopeOptions}
                        />
                      </div>
                    )}
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("auto_filter_logs", "Action Type")}
                      </span>
                      <CustomDropdown
                        flat={true}
                        disableTint={true}
                        variant="pill"
                        value={filterAction === "overview" ? "ALL" : filterAction}
                        onChange={(v: string[]) => setFilterAction(v[0] || "ALL")}
                        options={filterOptions}
                        searchable={true}
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("audit_time_range", "Time Window")}
                      </span>
                      <CustomDropdown
                        flat={true}
                        disableTint={true}
                        variant="pill"
                        value={timeRange}
                        onChange={(v: string[]) => setTimeRange(v[0] || "ALL")}
                        options={timeRangeOptions}
                      />
                    </div>
                  </div>
                ),
              }}
            />

            <UniversalGroup
              title={`${t("audit_logs", "Audit Logs")} (${totalCount.toLocaleString()})`}
              icon={t("icon_receipt_long", "receipt_long")}
            >
              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full">
                  {[...Array(6)].map((_, i) => (
                    <div
                      key={i}
                      className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] min-h-[140px] animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 w-full">
                  {logs.map(renderSidePanelAuditRow)}
                  {logs.length === 0 && (
                    <EmptyState
                      icon={t("icon_history", "history")}
                      title={t("audit_no_logs", "No Audit Logs")}
                      className="col-span-full py-12"
                    />
                  )}
                </div>
              )}
            </UniversalGroup>

            {renderPaginationBar()}
          </div>
        </SidePanel>
        {renderLogDetailsDrawer()}
        {renderRetentionDrawer()}
      </>
    );
  }

  if (embedded) {
    return (
      <div className="flex-1 flex flex-col gap-6 w-full animate-in fade-in pb-16">
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6 w-full">
            {[...Array(8)].map((_, i) => (
              <div
                key={i}
                className="flex flex-col justify-start p-6 rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_5%,transparent)] relative min-h-[220px] animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-6 w-full">
            {logs.map(renderAuditCard)}
            {logs.length === 0 && (
              <EmptyState
                icon={t("icon_history", "history")}
                title={t("audit_no_logs", "No Audit Logs")}
                className="col-span-full py-16"
              />
            )}
          </div>
        )}
        {renderPaginationBar()}
        {renderLogDetailsDrawer()}
        {renderRetentionDrawer()}
      </div>
    );
  }

  const anomalyLogs = logs.filter((log) => {
    const actionLower = (log.action || "").toLowerCase();
    return (
      actionLower.includes("malware") ||
      actionLower.includes("ban") ||
      actionLower.includes("delete") ||
      actionLower.includes("purge") ||
      actionLower.includes("flag") ||
      actionLower.includes("sever")
    );
  });

  return (
    <ElevatedHubLayout
      hideHeader={false}
      headerTitle={t("audit_logs", "Audit Logs")}
      headerSubtitle={t("audit_logs_desc", "System and user activity logs")}
      headerIcon={t("icon_history", "history")}
      headerIconColorClass="theme-text-accent"
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t("search_logs", "Search logs...") as string}
      hideSearch={filterAction === "overview"}
      activeTab={filterAction === "overview" ? "overview" : "all"}
      onTabChange={(tabId: string) =>
        setFilterAction(tabId === "overview" ? "overview" : "ALL")
      }
      tabs={[
        {
          id: "overview",
          label: t("overview", "Overview"),
          icon: t("icon_dashboard", "dashboard"),
          number: totalCount.toString(),
        },
        {
          id: "all",
          label: t("all_logs", "All Logs"),
          icon: t("icon_list", "list"),
          number: totalCount.toString(),
        },
      ]}
      actions={
        effectiveViewerScope !== "public" || canManageRetention
          ? [
              ...(effectiveViewerScope !== "public"
                ? [
                    {
                      id: "audit_export",
                      icon: t("icon_download", "download"),
                      label: t("audit_export_json", "Export JSON"),
                      onClick: () => handleExportArchive("json"),
                    },
                  ]
                : []),
              ...(canManageRetention
                ? [
                    {
                      id: "audit_retention",
                      icon: t("icon_auto_delete", "auto_delete"),
                      label: t("audit_retention_btn", "Storage & Retention"),
                      onClick: () => setIsRetentionOpen(true),
                    },
                  ]
                : []),
            ]
          : undefined
      }
      primaryPopover={
        filterAction !== "overview"
          ? {
              icon: t("icon_tune", "tune"),
              label: t("filters", "Filters"),
              content: (
                <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
                  {effectiveIsKeepers && (
                    <div className="flex flex-col gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("audit_scope_filter", "Log Scope")}
                      </span>
                      <CustomDropdown
                        flat={true}
                        disableTint={true}
                        variant="pill"
                        value={scopeFilter}
                        onChange={(v: string[]) => setScopeFilter(v[0] || "ALL")}
                        options={scopeOptions}
                      />
                    </div>
                  )}
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("audit_time_range", "Time Window")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      disableTint={true}
                      variant="pill"
                      value={timeRange}
                      onChange={(v: string[]) => setTimeRange(v[0] || "ALL")}
                      options={timeRangeOptions}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("auto_filter_logs", "Action Type")}
                    </span>
                    <CustomDropdown
                      flat={true}
                      disableTint={true}
                      variant="pill"
                      value={filterAction === "overview" ? "ALL" : filterAction}
                      onChange={(v: string[]) => setFilterAction(v[0] || "ALL")}
                      options={filterOptions}
                      placeholder={t("auto_filter_logs", "Action Type") as string}
                      searchable={true}
                    />
                  </div>
                </div>
              ),
            }
          : undefined
      }
    >
      {filterAction === "overview" ? (
        <HubOverviewLanding>
          <HubOverviewSection
            icon={t("icon_schedule", "schedule")}
            iconColorClass="text-[var(--accent)]"
            title={t("chameleons_overview_recent", "Recent")}
            isEmpty={logs.length === 0 && !loading}
            emptyIcon={t("icon_history", "history")}
            emptyTitle={t("audit_no_logs", "No Audit Logs")}
            gridClassName="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            {logs.slice(0, 4).map(renderAuditCard)}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_warning", "warning")}
            iconColorClass="text-[var(--warning)]"
            title={t("chameleons_overview_anomalies", "Anomalies")}
            isEmpty={anomalyLogs.length === 0 && !loading}
            emptyIcon={t("icon_check_circle", "check_circle")}
            emptyTitle={t("no_issues", "No issues detected")}
            gridClassName="grid grid-cols-1 md:grid-cols-2 gap-6"
          >
            {anomalyLogs.slice(0, 4).map(renderAuditCard)}
          </HubOverviewSection>
        </HubOverviewLanding>
      ) : (
        <div className="flex-1 flex flex-col gap-6 w-full animate-in fade-in pb-16">
          {loading ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6 w-full">
              {[...Array(12)].map((_, i) => (
                <div
                  key={i}
                  className="flex flex-col justify-start p-6 rounded-2xl glass-panel border border-[color-mix(in_srgb,var(--text)_5%,transparent)] relative min-h-[220px] animate-pulse"
                />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6 w-full">
              {logs.map(renderAuditCard)}
              {logs.length === 0 && (
                <EmptyState
                  icon={t("icon_history", "history")}
                  title={t("audit_no_logs", "No Audit Logs")}
                  className="col-span-full py-16"
                />
              )}
            </div>
          )}
          {renderPaginationBar()}
        </div>
      )}

      {renderLogDetailsDrawer()}
      {renderRetentionDrawer()}
    </ElevatedHubLayout>
  );
}
export default AuditLogViewer;
