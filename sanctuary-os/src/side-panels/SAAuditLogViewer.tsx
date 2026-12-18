import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  supabaseAuth,
  getActiveGameClient,
  spokeOversightFrom,
  findWorkspaceByIdentifier,
} from "../supabase";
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
  formatOverviewTabMeta,
  type HubOverviewQuickAction,
} from "../components/layouts/ElevatedHubLayout";
import MarkdownRenderer from "../shared-components/MarkdownRenderer";
import {
  parseAuditLogEntry,
  computeAuditProseDiff,
  cleanAuditBodyForReader,
  formatAuditValueDisplay,
  getAuditEventVisualMeta,
  AuditViewerScope,
  ParsedAuditEdit,
  PUBLIC_ALLOWED_AUDIT_TABLES,
  isAuditRowVisibleForScope,
  formatAuditTableLabel,
  formatAuditTargetLabel,
} from "../lib/audit";

const PAGE_SIZE = 36;

function canCollapseIntoAuditBurst(prev: any, curr: any): boolean {
  if (!prev || !curr) return false;
  const prevChanges: ParsedAuditEdit[] = prev._changes || [];
  const currChanges: ParsedAuditEdit[] = curr._changes || [];
  // Never collapse entries containing long prose/document revisions
  if (
    prevChanges.some((c) => Boolean(c.isLong)) ||
    currChanges.some((c) => Boolean(c.isLong))
  ) {
    return false;
  }

  const prevActor = String(prev.actor_id || "system").trim();
  const currActor = String(curr.actor_id || "system").trim();
  if (prevActor !== currActor) return false;

  const prevTable = String(prev.target_table || "").trim().toLowerCase();
  const currTable = String(curr.target_table || "").trim().toLowerCase();
  if (prevTable !== currTable) return false;

  const prevAction = String(prev.action || "").trim();
  const currAction = String(curr.action || "").trim();

  const isDefconTogglePair =
    (prevTable === "network_status" || /defcon/i.test(prevAction)) &&
    (currTable === "network_status" || /defcon/i.test(currAction)) &&
    /defcon/i.test(prevAction) &&
    /defcon/i.test(currAction);

  const isGatewayTokenMint =
    /gateway token/i.test(prevAction) && prevAction === currAction;

  if (isDefconTogglePair || isGatewayTokenMint) {
    return true;
  }

  const prevTarget = String(prev.target_name || prev.target_id || "")
    .trim()
    .toLowerCase();
  const currTarget = String(curr.target_name || curr.target_id || "")
    .trim()
    .toLowerCase();

  return prevAction === currAction && prevTarget === currTarget;
}

function groupConsecutiveAuditBursts(items: any[]): any[] {
  const out: any[] = [];
  for (const item of items) {
    const last = out[out.length - 1];
    if (last && canCollapseIntoAuditBurst(last, item)) {
      last._burstItems.push(item);
    } else {
      out.push({
        ...item,
        _burstItems: [item],
      });
    }
  }
  return out;
}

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
  const [hasMore, setHasMore] = useState<boolean>(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [filterAction, setFilterAction] = useState("overview");
  const [scopeFilter, setScopeFilter] = useState<string>("ALL");
  const [timeRange, setTimeRange] = useState<string>("ALL");
  const [selectedBurst, setSelectedBurst] = useState<any[]>([]);
  const [selectedBurstIdx, setSelectedBurstIdx] = useState<number>(0);
  const [burstVisibleCount, setBurstVisibleCount] = useState<number>(6);
  const selectedLog = selectedBurst[selectedBurstIdx] || null;
  const [selectedProfile, setSelectedProfile] = useState<any | null>(null);
  const [fullDiffFieldKey, setFullDiffFieldKey] = useState<string | null>(null);
  const [readerMode, setReaderMode] = useState<"rendered" | "highlighted">("rendered");
  const [liveHydratedFields, setLiveHydratedFields] = useState<Record<string, string>>({});
  const profileCacheRef = useRef<Record<string, any>>({});
  const loadMoreSentinelRef = useRef<HTMLDivElement | null>(null);
  const topAnchorRef = useRef<HTMLDivElement | null>(null);

  const openLogDossier = useCallback((entry: any) => {
    const burst =
      Array.isArray(entry?._burstItems) && entry._burstItems.length > 0
        ? entry._burstItems
        : entry
          ? [entry]
          : [];
    setSelectedBurst(burst);
    setSelectedBurstIdx(0);
    setBurstVisibleCount(6);
  }, []);

  const closeLogDossier = useCallback(() => {
    setFullDiffFieldKey(null);
    setSelectedBurst([]);
    setSelectedBurstIdx(0);
  }, []);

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

  const resolveTargetClient = useCallback((): typeof supabaseAuth | null => {
    if (effectiveIsKeepers) {
      return supabaseAuth;
    }
    const rawSpokeClient = getActiveGameClient();
    if (!rawSpokeClient) return null;
    if (
      effectiveViewerScope === "oversight" ||
      effectiveViewerScope === "wayfinder"
    ) {
      return {
        from: (tbl: string) => spokeOversightFrom(tbl),
        channel: rawSpokeClient.channel.bind(rawSpokeClient),
        removeChannel: rawSpokeClient.removeChannel.bind(rawSpokeClient),
        rpc: rawSpokeClient.rpc.bind(rawSpokeClient),
      } as unknown as typeof supabaseAuth;
    }
    // Public Citizen view queries the Spoke database directly via public RLS
    return rawSpokeClient;
  }, [effectiveIsKeepers, effectiveViewerScope, activeWorkspaceId]);

  const getTimeCutoffIso = (rangeKey: string): string | null => {
    const now = Date.now();
    const norm = String(rangeKey || "").toLowerCase();
    if (norm === "24h") return new Date(now - 24 * 60 * 60 * 1000).toISOString();
    if (norm === "7d") return new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    if (norm === "30d") return new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();
    if (norm === "90d") return new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
    return null;
  };

  const fetchLogs = useCallback(async (targetPage = page) => {
    if (targetPage === 0) {
      setLoading(true);
    } else {
      setLoadingMore(true);
    }
    const client = resolveTargetClient();

    if (!client) {
      setLogs([]);
      setTotalCount(0);
      setHasMore(false);
      if (onCountChange) onCountChange(0);
      if (onLogsLoaded) onLogsLoaded([]);
      setLoading(false);
      setLoadingMore(false);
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

      // Server-side action category, target table domain, or exact action filter
      if (
        effectiveFilter &&
        effectiveFilter !== "ALL" &&
        effectiveFilter !== "overview" &&
        effectiveFilter !== "all"
      ) {
        const knownDomainTables = [
          "mods",
          "profiles",
          "sanctuary_tickets",
          "nexus_assets",
          "system_broadcasts",
          "keeper_system_broadcasts",
          "sanctuary_schemas",
          "collections",
          "dmca_compliance_notices",
          "spoke_compliance_infractions",
          "compliance_appeals",
          "report_act_preservations",
          "content_flags",
          "nexus_reports",
          "blueprint_reports",
          "spoke_node_status",
        ];
        if (effectiveFilter === "CAT_CREATE") {
          query = query.or("action.ilike.%Create%,action.ilike.%Add%,action.ilike.%Register%,action.ilike.%Upload%");
        } else if (effectiveFilter === "CAT_UPDATE") {
          query = query.or("action.ilike.%Update%,action.ilike.%Edit%,action.ilike.%Sync%,action.ilike.%Change%");
        } else if (effectiveFilter === "CAT_DELETE") {
          query = query.or("action.ilike.%Delete%,action.ilike.%Remove%,action.ilike.%Purge%,action.ilike.%Deprecate%");
        } else if (effectiveFilter === "CAT_SECURITY" || effectiveFilter === "MALWARE") {
          query = query.or(
            "action.ilike.%Ban%,action.ilike.%Flag%,action.ilike.%Malware%,action.ilike.%DEFCON%,action.ilike.%Sever%,action.ilike.%DMCA%,action.ilike.%Legal%,action.ilike.%Compliance%,action.ilike.%Infraction%,action.ilike.%Appeal%,action.ilike.%TAKE IT DOWN%,action.ilike.%REPORT Act%"
          );
        } else if (effectiveFilter === "system_broadcasts") {
          query = query.in("target_table", ["system_broadcasts", "keeper_system_broadcasts"]);
        } else if (knownDomainTables.includes(effectiveFilter)) {
          query = query.eq("target_table", effectiveFilter);
        } else {
          query = query.eq("action", effectiveFilter);
        }
      }

      const fromIdx = targetPage * PAGE_SIZE;
      const toIdx = fromIdx + PAGE_SIZE - 1;
      const { data: rawLogs, count, error } = await query.range(fromIdx, toIdx);

      if (error || !rawLogs) {
        if (targetPage === 0) {
          setLogs([]);
          setTotalCount(0);
        }
        setHasMore(false);
        setLoading(false);
        setLoadingMore(false);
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
        const spokeProfileCols =
          effectiveViewerScope === "public"
            ? "id, username, role"
            : "id, username, role, is_banned, is_comm_banned, blacklist_reason, comm_blacklist_reason";
        const [{ data: spokeProfs }, { data: authProfs }, { data: spokeMasons }] =
          await Promise.all([
            effectiveIsKeepers
              ? Promise.resolve({ data: [] as any[] })
              : client
                  .from("profiles")
                  .select(spokeProfileCols)
                  .in("id", uncachedActorIds),
            effectiveIsKeepers
              ? supabaseAuth
                  .from("profiles")
                  .select("id, username, role, is_banned, blacklist_reason")
                  .in("id", uncachedActorIds)
              : Promise.resolve({ data: [] as any[] }),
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

      const nextHasMore =
        rawLogs.length === PAGE_SIZE &&
        (typeof count !== "number" || (targetPage + 1) * PAGE_SIZE < count);
      setHasMore(nextHasMore);

      setLogs((prev) => {
        if (targetPage === 0) return enriched;
        const seen = new Set(prev.map((item) => item.id));
        const merged = [...prev];
        for (const item of enriched) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            merged.push(item);
          }
        }
        return merged;
      });
      setTotalCount(resolvedTotal);
      if (onCountChange) onCountChange(resolvedTotal);
      if (targetPage === 0 && onLogsLoaded) onLogsLoaded(enriched);
    } catch (err) {
      console.error("Failed to fetch audit logs:", err);
    } finally {
      setLoading(false);
      setLoadingMore(false);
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

  // Progressive Infinite Scroll IntersectionObserver
  useEffect(() => {
    const el = loadMoreSentinelRef.current;
    if (!el || !hasMore || loading || loadingMore) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loading && !loadingMore && hasMore) {
          setPage((prev) => prev + 1);
        }
      },
      { rootMargin: "420px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, logs.length]);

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
          setPage(0);
          fetchLogsRef.current(0);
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
      setPage(0);
      await fetchLogs(0);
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
    ...(effectiveViewerScope !== "public"
      ? [
          {
            id: "dmca_compliance_notices",
            label: t("dmca_tab_label", "DMCA & Legal"),
          },
          {
            id: "compliance_appeals",
            label: t("audit_table_compliance_appeals", "Compliance Appeals"),
          },
          {
            id: "spoke_compliance_infractions",
            label: t("audit_table_infractions", "Compliance Infractions"),
          },
          ...(effectiveIsKeepers
            ? [
                {
                  id: "report_act_preservations",
                  label: t("audit_table_report_act", "REPORT Act Vault"),
                },
              ]
            : []),
          {
            id: "profiles",
            label: t("audit_qa_identity_changes", "Identity Changes"),
          },
        ]
      : []),
    ...uniqueActions.map((a) => ({ id: a as string, label: a as string })),
  ];

  const timeRangeOptions = [
    { id: "ALL", label: t("audit_time_all", "All Time") },
    { id: "24h", label: t("audit_time_24h", "Last 24 Hours") },
    { id: "7d", label: t("audit_time_7d", "Last 7 Days") },
    { id: "30d", label: t("audit_time_30d", "Last 30 Days") },
    { id: "90d", label: t("audit_time_90d", "Last 90 Days") },
  ];

  const groupedLogs = useMemo(() => groupConsecutiveAuditBursts(logs), [logs]);

  const renderInfiniteScrollSentinel = () => {
    if (loading || logs.length === 0) return null;
    const showBackToTop = logs.length > PAGE_SIZE;
    if (!hasMore && !showBackToTop) return null;
    return (
      <div
        ref={loadMoreSentinelRef}
        className="flex flex-wrap items-center justify-center gap-3 py-4 w-full"
      >
        {hasMore ? (
          <button
            type="button"
            disabled={loadingMore}
            onClick={() => setPage((p) => p + 1)}
            className="h-9 px-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[11px] font-black tracking-wide text-[var(--subtext)] hover:text-[var(--text)] flex items-center gap-2 transition-all cursor-pointer"
          >
            <span
              className={`material-symbols-outlined !text-[15px] text-[var(--accent)] ${
                loadingMore ? "animate-spin" : ""
              }`}
            >
              {loadingMore
                ? t("icon_progress_activity", "progress_activity")
                : t("icon_expand_more", "expand_more")}
            </span>
            <span>
              {loadingMore
                ? t("loading", "Loading...")
                : `${logs.length.toLocaleString()} / ${totalCount.toLocaleString()} • ${t(
                    "load_more",
                    "Load More"
                  )}`}
            </span>
          </button>
        ) : (
          <span className="text-[11px] font-bold text-[var(--subtext)] opacity-70">
            {logs.length.toLocaleString()} / {totalCount.toLocaleString()}{" "}
            {t("audit_logs", "Audit Logs")}
          </span>
        )}
        {showBackToTop && (
          <button
            type="button"
            onClick={() =>
              topAnchorRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            }
            className="h-9 px-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[11px] font-black tracking-wide text-[var(--subtext)] hover:text-[var(--accent)] flex items-center gap-1.5 transition-all cursor-pointer"
          >
            <span className="material-symbols-outlined !text-[15px]">
              {t("icon_arrow_upward", "arrow_upward")}
            </span>
            <span>{t("audit_back_to_top", "Top")}</span>
          </button>
        )}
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
    const entryChanges: ParsedAuditEdit[] = selectedLog
      ? selectedLog._changes ?? parseAuditLogEntry(selectedLog).changes
      : [];
    const firstLong = entryChanges.find((c) => Boolean(c.isLong));
    setFullDiffFieldKey(firstLong ? firstLong.field : null);
    setReaderMode("rendered");
    setLiveHydratedFields({});
  }, [selectedLog?.id]);

  useEffect(() => {
    if (!selectedLog) return;
    const entryChanges: ParsedAuditEdit[] =
      selectedLog?._changes ?? parseAuditLogEntry(selectedLog).changes;
    const activeFieldKey =
      fullDiffFieldKey || entryChanges.find((c) => Boolean(c.isLong))?.field;
    if (!activeFieldKey) return;
    const targetChange = entryChanges.find((c) => c.field === activeFieldKey);
    if (!targetChange?.isLegacyTruncatedTo || liveHydratedFields[activeFieldKey]) return;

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
          const liveVal = (data as any)[activeFieldKey];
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
                [activeFieldKey]: fullStr,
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

  const isJsonLikeBody = (raw?: string) => {
    const trimmed = String(raw || "").trim();
    return (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    );
  };

  const renderFormattedAuditDocument = (raw?: string) => {
    const cleaned = cleanAuditBodyForReader(raw);
    if (!cleaned) {
      return (
        <span className="text-xs italic text-[var(--subtext)] opacity-70">
          {t("none", "None")}
        </span>
      );
    }
    if (isJsonLikeBody(cleaned)) {
      return (
        <pre className="text-xs font-mono text-[var(--text)] whitespace-pre-wrap break-words leading-relaxed m-0 no-text-case">
          {cleaned}
        </pre>
      );
    }
    return (
      <div className="text-sm text-[var(--text)] leading-relaxed no-text-case">
        <MarkdownRenderer content={cleaned} />
      </div>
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
    const scalarChanges = changes.filter((c) => !c.isLong);
    const activeDiffEdit =
      (fullDiffFieldKey && longChanges.find((c) => c.field === fullDiffFieldKey)) ||
      longChanges[0] ||
      null;
    const resolvedFullFrom = activeDiffEdit?.from;
    const resolvedFullTo =
      (activeDiffEdit && liveHydratedFields[activeDiffEdit.field]) ||
      activeDiffEdit?.to;
    const proseDiff = activeDiffEdit
      ? computeAuditProseDiff(resolvedFullFrom, resolvedFullTo)
      : null;

    const visualMeta = selectedLog
      ? getAuditEventVisualMeta(selectedLog, t)
      : {
          icon: t("icon_history", "history"),
          tone: "accent" as const,
          textClass: "text-[var(--accent)]",
          categoryLabel: t("system", "System"),
        };

    const actorDisplay = selectedLog?.profiles?.username
      ? `@${selectedLog.profiles.username}`
      : t("system", "System");
    const roleDisplay = selectedLog?.profiles?.role
      ? normalizeAllCapsForThemeCase(String(selectedLog.profiles.role).toUpperCase())
      : t("audit_automated_role", "Automated");
    const targetDisplay = selectedLog
      ? normalizeAllCapsForThemeCase(
          formatAuditTargetLabel(selectedLog.target_name) ||
            formatAuditTableLabel(selectedLog.target_table, t)
        )
      : "";

    const isShortLegacyFrom = Boolean(
      activeDiffEdit &&
        (activeDiffEdit.isLegacyTruncatedFrom ||
          (resolvedFullFrom &&
            resolvedFullTo &&
            resolvedFullFrom.length < 260 &&
            resolvedFullTo.length > 700))
    );

    const hasInlineDocumentRevision = Boolean(activeDiffEdit && proseDiff);

    return (
      <>
        <SidePanel
          isOpen={!!selectedLog}
          onClose={closeLogDossier}
          title={t("audit_details_title", "Audit Log Details")}
          subtitle={
            selectedLog
              ? new Date(selectedLog.created_at).toLocaleString()
              : undefined
          }
          icon={visualMeta.icon}
          iconColorClass={visualMeta.textClass}
          widthClass={
            hasInlineDocumentRevision
              ? "w-[95vw] md:w-[920px] lg:w-[1040px]"
              : "w-[94vw] md:w-[780px] lg:w-[860px]"
          }
          backdropZ="z-[55000]"
          panelZ="z-[55001]"
          headerActions={
            (activeDiffEdit && resolvedFullTo !== undefined) ||
            (selectedLog?.profiles && !hideEditIdentity) ? (
              <PanelHeaderGroup>
                {activeDiffEdit && resolvedFullTo !== undefined && (
                  <PanelHeaderButton
                    icon={t("icon_content_copy", "content_copy")}
                    tooltip={t("audit_copy_updated_body", "Copy Updated Body")}
                    onClick={() => {
                      navigator.clipboard?.writeText(
                        cleanAuditBodyForReader(String(resolvedFullTo || ""))
                      );
                      pushStatus(
                        t("copied_to_clipboard", "Copied to clipboard"),
                        "success"
                      );
                    }}
                  />
                )}
                {selectedLog?.profiles && !hideEditIdentity && (
                  <PanelHeaderButton
                    icon={t("icon_manage_accounts", "manage_accounts")}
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
                icon={visualMeta.icon}
                overline={visualMeta.categoryLabel}
                title={selectedLog.action || t("action", "Action")}
                description={cleanReason || undefined}
                badge={
                  selectedBurst.length > 1
                    ? `${selectedBurst.length}× ${t("events", "Events")}`
                    : undefined
                }
                badgeIcon={
                  selectedBurst.length > 1
                    ? t("icon_layers", "layers")
                    : undefined
                }
                variant={visualMeta.tone}
              >
                <div
                  className={`grid grid-cols-2 ${
                    effectiveIsKeepers ? "lg:grid-cols-4" : "sm:grid-cols-3"
                  } gap-3 w-full`}
                >
                  <StatBox
                    label={t("actor", "Actor")}
                    value={actorDisplay}
                    icon={t("icon_person", "person")}
                  />
                  <StatBox
                    label={t("role", "Role")}
                    value={roleDisplay}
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
                    value={targetDisplay}
                    icon={t("icon_target", "my_location")}
                  />
                </div>
              </SidePanelHeroCard>

              {/* Card-Based Field Updates Grid (Zero Skinny List Rows) */}
              {scalarChanges.length > 0 && (
                <UniversalGroup
                  title={t("audit_field_updates_heading", "Field Updates")}
                  icon={t("icon_tune", "tune")}
                  count={scalarChanges.length}
                >
                  <div
                    className={`grid grid-cols-1 ${
                      scalarChanges.length > 1 ? "sm:grid-cols-2" : ""
                    } gap-4 w-full`}
                  >
                    {scalarChanges.map((chg: ParsedAuditEdit, idx: number) => {
                      const hasBoth = chg.from !== undefined && chg.to !== undefined;
                      const isVeryLongScalar =
                        String(chg.from || "").length > 90 ||
                        String(chg.to || "").length > 90;
                      return (
                        <div
                          key={`${chg.field}_${idx}`}
                          className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col justify-between gap-3 min-w-0"
                        >
                          <div className="flex items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <div className="w-8 h-8 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                                <span className="material-symbols-outlined !text-[16px]">
                                  {hasBoth
                                    ? t("icon_swap_horiz", "swap_horiz")
                                    : chg.to !== undefined
                                      ? t("icon_add_circle", "add_circle")
                                      : t("icon_remove_circle", "remove_circle")}
                                </span>
                              </div>
                              <span className="text-xs font-black text-[var(--text)] truncate">
                                {chg.label}
                              </span>
                            </div>
                            <span className={VAULT_CHIP_CLASS}>
                              <span
                                className={`material-symbols-outlined !text-[11px] ${
                                  hasBoth
                                    ? "text-[var(--accent)]"
                                    : chg.to !== undefined
                                      ? "text-[var(--success)]"
                                      : "text-[var(--danger)]"
                                }`}
                              >
                                {hasBoth
                                  ? t("icon_edit", "edit")
                                  : chg.to !== undefined
                                    ? t("icon_check_circle", "check_circle")
                                    : t("icon_delete", "delete")}
                              </span>
                              <span>
                                {hasBoth
                                  ? t("modified", "Modified")
                                  : chg.to !== undefined
                                    ? t("set", "Set")
                                    : t("cleared", "Cleared")}
                              </span>
                            </span>
                          </div>

                          {hasBoth ? (
                            <div
                              className={`grid ${
                                isVeryLongScalar ? "grid-cols-1" : "grid-cols-2"
                              } gap-2 w-full no-text-case items-stretch`}
                            >
                              <div className="px-3 py-2 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--danger)_22%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,transparent)] flex flex-col justify-center gap-0.5 min-w-0">
                                <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75">
                                  {t("previous", "Previous")}
                                </span>
                                <span className="text-xs font-bold text-[var(--danger)] line-through break-words">
                                  {chg.from}
                                </span>
                              </div>
                              <div className="px-3 py-2 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--success)_24%,transparent)] bg-[color-mix(in_srgb,var(--success)_7%,transparent)] flex flex-col justify-center gap-0.5 min-w-0">
                                <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75">
                                  {t("updated", "Updated")}
                                </span>
                                <span className="text-xs font-bold text-[var(--success)] break-words">
                                  {chg.to}
                                </span>
                              </div>
                            </div>
                          ) : (
                            <div
                              className={`px-3 py-2.5 rounded-xl glass-panel border no-text-case flex flex-col gap-0.5 min-w-0 ${
                                chg.to !== undefined
                                  ? "border-[color-mix(in_srgb,var(--success)_24%,transparent)] bg-[color-mix(in_srgb,var(--success)_7%,transparent)]"
                                  : "border-[color-mix(in_srgb,var(--danger)_22%,transparent)] bg-[color-mix(in_srgb,var(--danger)_6%,transparent)]"
                              }`}
                            >
                              <span className="text-[9px] font-black uppercase tracking-wider text-[var(--subtext)] opacity-75">
                                {chg.to !== undefined
                                  ? t("value", "Value")
                                  : t("removed", "Removed")}
                              </span>
                              <span
                                className={`text-xs font-bold break-words ${
                                  chg.to !== undefined
                                    ? "text-[var(--success)]"
                                    : "text-[var(--danger)] line-through"
                                }`}
                              >
                                {chg.to !== undefined ? chg.to : chg.from}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </UniversalGroup>
              )}

              {/* Unified Inline Revision Comparison (Zero Second Stacked Drawer Required!) */}
              {activeDiffEdit && proseDiff && (
                <div className="flex flex-col gap-4 w-full">
                  {longChanges.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {longChanges.map((c) => {
                        const selected = c.field === activeDiffEdit.field;
                        return (
                          <button
                            key={c.field}
                            type="button"
                            onClick={() => setFullDiffFieldKey(c.field)}
                            className={`h-9 px-3.5 rounded-xl border text-xs font-black tracking-wide flex items-center gap-2 transition-all cursor-pointer ${
                              selected
                                ? "sa-glass-active text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_45%,transparent)]"
                                : "glass-surface border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                            }`}
                          >
                            <span className="material-symbols-outlined !text-[16px]">
                              {t("icon_article", "article")}
                            </span>
                            <span>{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <SidePanelFilterBar className="grid-cols-1 sm:grid-cols-2 gap-3">
                    <DashboardStatTile
                      variant="filter"
                      className="!w-full"
                      icon={t("icon_chrome_reader_mode", "chrome_reader_mode")}
                      label={t("audit_reader_mode_rendered", "Before & After Reader")}
                      value={`${activeDiffEdit.label} • ${t("audit_reader_mode_rendered_sub", "Formatted View")}`}
                      isActive={readerMode === "rendered"}
                      onClick={() => setReaderMode("rendered")}
                      colorClass="text-[var(--accent)]"
                    />
                    <DashboardStatTile
                      variant="filter"
                      className="!w-full"
                      icon={t("icon_ink_highlighter", "ink_highlighter")}
                      label={t("audit_reader_mode_highlighted", "Highlighted Changes")}
                      value={`+${proseDiff.addedWords} ${t("audit_words_added", "added")} • -${proseDiff.removedWords} ${t("audit_words_removed", "removed")}`}
                      isActive={readerMode === "highlighted"}
                      onClick={() => setReaderMode("highlighted")}
                      colorClass="text-[var(--success)]"
                    />
                  </SidePanelFilterBar>

                  {readerMode === "rendered" ? (
                    resolvedFullFrom !== undefined && resolvedFullTo !== undefined ? (
                      isShortLegacyFrom ? (
                        <div className="flex flex-col gap-4 w-full">
                          <UniversalGroup
                            title={t(
                              "audit_prev_excerpt_heading",
                              "Previous Excerpt (Historical Log Snapshot)"
                            )}
                            icon={t("icon_history", "history")}
                          >
                            <div className="flex flex-col gap-2">
                              <span className="text-[11px] text-[var(--subtext)] opacity-75 no-text-case">
                                {t(
                                  "audit_legacy_trunc_hydrated_note",
                                  "This older log entry stored a 220-character preview of the prior version. Future edits automatically preserve the full prior text."
                                )}
                              </span>
                              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                                {renderFormattedAuditDocument(resolvedFullFrom)}
                              </div>
                            </div>
                          </UniversalGroup>

                          <UniversalGroup
                            title={t("audit_updated_doc_heading", "Updated Version")}
                            icon={t("icon_check_circle", "check_circle")}
                          >
                            <div className="p-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--success)_22%,transparent)]">
                              {renderFormattedAuditDocument(resolvedFullTo)}
                            </div>
                          </UniversalGroup>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start w-full">
                          <UniversalGroup
                            title={t("audit_prev_doc_heading", "Previous Version")}
                            icon={t("icon_history", "history")}
                          >
                            <div className="p-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_22%,transparent)]">
                              {renderFormattedAuditDocument(resolvedFullFrom)}
                            </div>
                          </UniversalGroup>

                          <UniversalGroup
                            title={t("audit_updated_doc_heading", "Updated Version")}
                            icon={t("icon_check_circle", "check_circle")}
                          >
                            <div className="p-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--success)_22%,transparent)]">
                              {renderFormattedAuditDocument(resolvedFullTo)}
                            </div>
                          </UniversalGroup>
                        </div>
                      )
                    ) : (
                      <UniversalGroup
                        title={
                          resolvedFullTo !== undefined
                            ? t("audit_updated_doc_heading", "Published Content")
                            : t("audit_prev_doc_heading", "Removed Content")
                        }
                        icon={t("icon_article", "article")}
                      >
                        <div className="p-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
                          {renderFormattedAuditDocument(
                            resolvedFullTo ?? resolvedFullFrom
                          )}
                        </div>
                      </UniversalGroup>
                    )
                  ) : (
                    <UniversalGroup
                      title={t("audit_reader_mode_highlighted", "Highlighted Changes")}
                      icon={t("icon_ink_highlighter", "ink_highlighter")}
                    >
                      <div className="flex flex-col gap-3.5 p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-sm leading-relaxed text-[var(--text)] no-text-case">
                        {proseDiff.paragraphs.length === 0 ? (
                          <span className="text-xs italic text-[var(--subtext)]">
                            {t(
                              "audit_no_visible_text_changes",
                              "No visible prose differences detected."
                            )}
                          </span>
                        ) : (
                          proseDiff.paragraphs.map((para, pIdx) => {
                            if (para.kind === "same") {
                              return (
                                <p
                                  key={`p_${pIdx}`}
                                  className="m-0 whitespace-pre-wrap break-words opacity-80"
                                >
                                  {para.text}
                                </p>
                              );
                            }
                            if (para.kind === "remove") {
                              return (
                                <div
                                  key={`p_${pIdx}`}
                                  className="pl-3.5 py-1.5 pr-3 rounded-r-xl border-l-2 border-[var(--danger)] bg-[color-mix(in_srgb,var(--danger)_8%,transparent)] text-[var(--danger)] line-through opacity-85 whitespace-pre-wrap break-words"
                                >
                                  {para.text}
                                </div>
                              );
                            }
                            if (para.kind === "add") {
                              return (
                                <div
                                  key={`p_${pIdx}`}
                                  className="pl-3.5 py-1.5 pr-3 rounded-r-xl border-l-2 border-[var(--success)] bg-[color-mix(in_srgb,var(--success)_8%,transparent)] text-[var(--text)] whitespace-pre-wrap break-words"
                                >
                                  {para.text}
                                </div>
                              );
                            }
                            return (
                              <p
                                key={`p_${pIdx}`}
                                className="m-0 pl-3.5 py-1.5 pr-3 rounded-r-xl border-l-2 border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] whitespace-pre-wrap break-words"
                              >
                                {(para.spans || []).map((sp, sIdx) => {
                                  if (!sp.changed) {
                                    return (
                                      <React.Fragment key={sIdx}>
                                        {sp.text}
                                      </React.Fragment>
                                    );
                                  }
                                  if (sp.text.startsWith("\u0000DEL\u0000")) {
                                    return (
                                      <span
                                        key={sIdx}
                                        className="bg-[color-mix(in_srgb,var(--danger)_18%,transparent)] text-[var(--danger)] line-through rounded px-1 mx-0.5"
                                      >
                                        {sp.text.slice(5)}
                                      </span>
                                    );
                                  }
                                  if (sp.text.startsWith("\u0000ADD\u0000")) {
                                    return (
                                      <span
                                        key={sIdx}
                                        className="bg-[color-mix(in_srgb,var(--success)_18%,transparent)] text-[var(--success)] font-semibold rounded px-1 mx-0.5"
                                      >
                                        {sp.text.slice(5)}
                                      </span>
                                    );
                                  }
                                  return (
                                    <React.Fragment key={sIdx}>
                                      {sp.text}
                                    </React.Fragment>
                                  );
                                })}
                              </p>
                            );
                          })
                        )}
                      </div>
                    </UniversalGroup>
                  )}
                </div>
              )}

              {/* Card-Based Burst Occurrence Grid (Zero Vertical List Rows!) */}
              {selectedBurst.length > 1 && (
                <UniversalGroup
                  title={t("audit_burst_timeline_heading", "Grouped Event Burst")}
                  icon={t("icon_layers", "layers")}
                  count={selectedBurst.length}
                >
                  <div className="flex flex-col gap-4 w-full">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 w-full">
                      {selectedBurst
                        .slice(0, burstVisibleCount)
                        .map((item: any, bIdx: number) => {
                          const isCurrent = bIdx === selectedBurstIdx;
                          const itemMeta = getAuditEventVisualMeta(item, t);
                          const itemReason =
                            item._cleanReason ??
                            parseAuditLogEntry(item).cleanReason;
                          const itemChanges: ParsedAuditEdit[] =
                            item._changes ?? parseAuditLogEntry(item).changes;
                          const itemActor = item.profiles?.username
                            ? `@${item.profiles.username}`
                            : t("system", "System");
                          return (
                            <UniversalCard
                              key={item.id || bIdx}
                              layout="vertical-compact"
                              isActive={isCurrent}
                              icon={itemMeta.icon}
                              statusColor={
                                itemMeta.tone === "danger"
                                  ? "danger"
                                  : itemMeta.tone === "warning"
                                    ? "warning"
                                    : itemMeta.tone === "success"
                                      ? "success"
                                      : undefined
                              }
                              title={item.action || t("action", "Action")}
                              subtitle={itemActor}
                              onClick={() => setSelectedBurstIdx(bIdx)}
                              imageOverlay={
                                <div className={VAULT_CHIP_CLASS}>
                                  <span
                                    className={`material-symbols-outlined !text-[12px] ${itemMeta.textClass}`}
                                  >
                                    {isCurrent
                                      ? t("icon_check_circle", "check_circle")
                                      : itemMeta.icon}
                                  </span>
                                  <span>
                                    {isCurrent
                                      ? `#${bIdx + 1} • ${t("audit_selected_chip", "Selected")}`
                                      : `#${bIdx + 1}`}
                                  </span>
                                </div>
                              }
                              footer={
                                <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                  <span className="font-mono opacity-75">
                                    {new Date(item.created_at).toLocaleString()}
                                  </span>
                                  <span className="text-[var(--text)] group-hover:text-[var(--accent)] transition-colors shrink-0">
                                    {isCurrent
                                      ? t("viewing", "Viewing")
                                      : t("select", "Select")}
                                  </span>
                                </div>
                              }
                            >
                              {(itemReason || itemChanges.length > 0) && (
                                <p className="text-xs text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed m-0 no-text-case">
                                  {itemReason ||
                                    itemChanges
                                      .slice(0, 2)
                                      .map(
                                        (c) =>
                                          `${c.label}: ${
                                            c.from !== undefined &&
                                            c.to !== undefined
                                              ? `${c.previewFrom ?? c.from} → ${c.previewTo ?? c.to}`
                                              : (c.previewTo ??
                                                  c.to ??
                                                  c.previewFrom ??
                                                  c.from ??
                                                  "")
                                          }`
                                      )
                                      .join(" • ")}
                                </p>
                              )}
                            </UniversalCard>
                          );
                        })}
                    </div>

                    {selectedBurst.length > burstVisibleCount && (
                      <div className="flex justify-center">
                        <ActionButton
                          variant="glass"
                          icon={t("icon_expand_more", "expand_more")}
                          onClick={() =>
                            setBurstVisibleCount((prev) => prev + 8)
                          }
                        >
                          {`${t("load_more", "Load More")} (${
                            selectedBurst.length - burstVisibleCount
                          })`}
                        </ActionButton>
                      </div>
                    )}
                  </div>
                </UniversalGroup>
              )}
            </div>
          )}
        </SidePanel>

        <SharedIdentityEditor
          profile={selectedProfile}
          onClose={() => setSelectedProfile(null)}
          onUpdated={() => {
            profileCacheRef.current = {};
            setPage(0);
            fetchLogs(0);
          }}
          isWayfinder={effectiveViewerScope === "wayfinder"}
          isSkinny={false}
          isKeepers={effectiveIsKeepers}
          backdropZ="z-[60000]"
          panelZ="z-[60001]"
        />
      </>
    );
  };

  const renderAuditCard = (log: any) => {
    const burstCount = Array.isArray(log._burstItems) ? log._burstItems.length : 1;
    const visualMeta = getAuditEventVisualMeta(log, t);
    const hasUserActor = Boolean(log.profiles?.username);
    const actorName = hasUserActor
      ? `@${log.profiles.username}`
      : t("system", "System");

    const cleanReason = log._cleanReason ?? parseAuditLogEntry(log).cleanReason;
    const changes: ParsedAuditEdit[] =
      log._changes ?? parseAuditLogEntry(log).changes;
    const targetLabel = normalizeAllCapsForThemeCase(
      formatAuditTargetLabel(log.target_name) ||
        formatAuditTableLabel(log.target_table, t)
    );

    const subtitleParts = [
      targetLabel && targetLabel.toLowerCase() !== String(log.action || "").toLowerCase()
        ? targetLabel
        : null,
      effectiveIsKeepers ? log.game_name || "Core OS" : null,
      actorName,
    ].filter(Boolean);

    return (
      <UniversalCard
        key={log.id}
        layout="vertical"
        title={log.action || t("action", "Action")}
        subtitle={subtitleParts.join(" • ")}
        icon={visualMeta.icon}
        statusColor={
          visualMeta.tone === "danger"
            ? "danger"
            : visualMeta.tone === "warning"
              ? "warning"
              : visualMeta.tone === "success"
                ? "success"
                : undefined
        }
        onClick={() => openLogDossier(log)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("btn_inspect", "Inspect"),
              icon: visualMeta.icon,
              onClick: () => openLogDossier(log),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () =>
                navigator.clipboard?.writeText(String(cleanReason || log.action || "")),
            },
          ];
          openSanctuaryContextMenu(e, menuItems);
        }}
        imageOverlay={
          <div className={VAULT_CHIP_CLASS}>
            <span className={`material-symbols-outlined !text-[12px] ${visualMeta.textClass}`}>
              {visualMeta.icon}
            </span>
            <span className="truncate max-w-[150px]">{visualMeta.categoryLabel}</span>
          </div>
        }
        actions={
          burstCount > 1 ? (
            <span className={`${VAULT_CHIP_CLASS} font-mono !text-[10px]`}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_layers", "layers")}
              </span>
              <span className="text-[var(--accent)]">&times;{burstCount}</span>
            </span>
          ) : undefined
        }
        footer={
          <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
            <span className="font-mono opacity-75">
              {new Date(log.created_at).toLocaleString()}
            </span>
            <span className="text-[var(--text)] group-hover:text-[var(--accent)] transition-all flex items-center gap-1 shrink-0">
              {t("btn_inspect", "Inspect")}{" "}
              <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      >
        {(cleanReason || changes.length > 0) && (
          <div className="flex flex-col gap-2">
            {cleanReason && (
              <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0 no-text-case">
                {cleanReason}
              </p>
            )}
            {changes.length > 0 && (
              <div className="flex flex-col gap-1 pl-2.5 border-l-2 border-[color-mix(in_srgb,var(--text)_14%,transparent)] pt-0.5">
                {changes.slice(0, 2).map((chg: ParsedAuditEdit, idx: number) => (
                  <div
                    key={`${chg.field}_${idx}`}
                    className="text-[11px] flex items-center gap-1.5 max-w-full truncate leading-snug no-text-case"
                  >
                    <span className="font-bold text-[var(--subtext)] shrink-0">
                      {chg.label}:
                    </span>
                    {chg.isLong ? (
                      <span className="truncate text-[var(--text)] opacity-85">
                        {chg.previewTo || chg.previewFrom || t("audit_content_revised", "Revised content")}
                      </span>
                    ) : chg.from !== undefined && chg.to !== undefined ? (
                      <span className="truncate text-[var(--text)] font-mono text-[10.5px]">
                        <span className="text-[var(--danger)] line-through opacity-75">
                          {chg.previewFrom ?? chg.from}
                        </span>{" "}
                        &rarr;{" "}
                        <span className="text-[var(--success)] font-bold">
                          {chg.previewTo ?? chg.to}
                        </span>
                      </span>
                    ) : (
                      <span className="truncate text-[var(--accent)] font-bold font-mono text-[10.5px]">
                        {(chg.previewTo ?? chg.to) ?? (chg.previewFrom ?? chg.from)}
                      </span>
                    )}
                  </div>
                ))}
                {changes.length > 2 && (
                  <span className="text-[10px] font-bold text-[var(--subtext)] opacity-65">
                    +{changes.length - 2} {t("more", "more")}
                  </span>
                )}
              </div>
            )}
          </div>
        )}
      </UniversalCard>
    );
  };

  const renderSidePanelAuditRow = (log: any) => renderAuditCard(log);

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
          widthClass="w-[94vw] md:w-[960px] lg:w-[1080px]"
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
          <div ref={topAnchorRef} className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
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
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                  {[...Array(6)].map((_, i) => (
                    <div
                      key={i}
                      className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] min-h-[200px] animate-pulse"
                    />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                  {groupedLogs.map(renderSidePanelAuditRow)}
                  {groupedLogs.length === 0 && (
                    <EmptyState
                      icon={t("icon_history", "history")}
                      title={t("audit_no_logs", "No Audit Logs")}
                      className="col-span-full py-12"
                    />
                  )}
                </div>
              )}
            </UniversalGroup>

            {renderInfiniteScrollSentinel()}
          </div>
        </SidePanel>
        {renderLogDetailsDrawer()}
        {renderRetentionDrawer()}
      </>
    );
  }

  if (embedded) {
    return (
      <div ref={topAnchorRef} className="flex-1 flex flex-col gap-6 w-full animate-in fade-in pb-16">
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
            {groupedLogs.map(renderAuditCard)}
            {groupedLogs.length === 0 && (
              <EmptyState
                icon={t("icon_history", "history")}
                title={t("audit_no_logs", "No Audit Logs")}
                className="col-span-full py-16"
              />
            )}
          </div>
        )}
        {renderInfiniteScrollSentinel()}
        {renderLogDetailsDrawer()}
        {renderRetentionDrawer()}
      </div>
    );
  }

  const highSeverityLogs = groupedLogs.filter((log) => {
    const actionLower = String(log.action || "").toLowerCase();
    return (
      actionLower.includes("malware") ||
      actionLower.includes("ban") ||
      actionLower.includes("demot") ||
      actionLower.includes("revok") ||
      actionLower.includes("defcon") ||
      actionLower.includes("sever") ||
      actionLower.includes("quarantin") ||
      actionLower.includes("purge")
    );
  });

  const anomalyLogs = groupedLogs.filter((log) => {
    const actionLower = String(log.action || "").toLowerCase();
    const tableLower = String(log.target_table || "").toLowerCase();
    return (
      tableLower === "profiles" ||
      tableLower === "masons" ||
      actionLower.includes("malware") ||
      actionLower.includes("ban") ||
      actionLower.includes("demot") ||
      actionLower.includes("revok") ||
      actionLower.includes("defcon") ||
      actionLower.includes("delete") ||
      actionLower.includes("purge") ||
      actionLower.includes("flag") ||
      actionLower.includes("sever")
    );
  });

  const auditOverviewHasDanger = highSeverityLogs.some((log) =>
    /malware|ban|defcon|sever/i.test(String(log.action || ""))
  );

  const auditOverviewMeta = formatOverviewTabMeta({
    issueCount: highSeverityLogs.length,
    fallbackNumber: totalCount,
    hasDanger: auditOverviewHasDanger,
    t,
  });

  const auditQuickActions: HubOverviewQuickAction[] = [
    {
      id: "security_bans_filter",
      icon: t("icon_gpp_maybe", "gpp_maybe"),
      isAlert: highSeverityLogs.length > 0,
      iconColorClass: "text-[var(--danger)]",
      title: t("audit_qa_security_bans", "Security & Bans"),
      subtitle: t(
        "audit_qa_security_bans_sub",
        "Filter bans, malware flags, and DEFCON events."
      ),
      onClick: () => setFilterAction("CAT_SECURITY"),
    },
    {
      id: "identity_changes_filter",
      icon: t("icon_manage_accounts", "manage_accounts"),
      iconColorClass: "text-[var(--accent)]",
      title: t("audit_qa_identity_changes", "Identity Changes"),
      subtitle: t(
        "audit_qa_identity_changes_sub",
        "Inspect role promotions, demotions, and profile edits."
      ),
      onClick: () => setFilterAction("profiles"),
    },
    ...(canManageRetention
      ? [
          {
            id: "storage_and_retention",
            icon: t("icon_auto_delete", "auto_delete"),
            iconColorClass: "text-[var(--warning)]",
            title: t("audit_retention_btn", "Storage & Retention"),
            subtitle: t(
              "audit_retention_subtitle",
              "Manage log volume, cold-storage exports, and rolling retention"
            ),
            onClick: () => setIsRetentionOpen(true),
          },
        ]
      : effectiveViewerScope !== "public"
        ? [
            {
              id: "export_audit_archive",
              icon: t("icon_download", "download"),
              iconColorClass: "text-[var(--warning)]",
              title: t("audit_export_json", "Export JSON Archive"),
              subtitle: `${totalCount.toLocaleString()} ${t("audit_total_records", "Total Records")}`,
              onClick: () => handleExportArchive("json"),
            },
          ]
        : []),
    {
      id: "full_ledger",
      icon: t("icon_receipt_long", "receipt_long"),
      iconColorClass: "text-[var(--success)]",
      title: t("audit_qa_full_ledger", "Full Ledger"),
      subtitle: `${totalCount.toLocaleString()} ${t("events", "Events")}`,
      onClick: () => setFilterAction("ALL"),
    },
  ];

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
          icon: auditOverviewMeta.icon,
          number: auditOverviewMeta.number,
          colorClass: auditOverviewMeta.colorClass,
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
        <HubOverviewLanding
          needsAttention={highSeverityLogs.slice(0, 3).map(renderAuditCard)}
          needsAttentionSeverity={auditOverviewHasDanger ? "danger" : "warning"}
          needsAttentionSubtitle={t(
            "audit_attention_subtitle",
            "Recent high-severity security, ban, demotion, and DEFCON events."
          )}
          quickActions={auditQuickActions}
        >
          <HubOverviewSection
            icon={t("icon_schedule", "schedule")}
            iconColorClass="text-[var(--accent)]"
            title={t("chameleons_overview_recent", "Recent")}
            subtitle={t(
              "audit_overview_recent_sub",
              "Latest administrative mutations, configuration updates, and staff actions."
            )}
            onJump={() => setFilterAction("ALL")}
            jumpTooltip={t("all_logs", "All Logs")}
            isEmpty={groupedLogs.length === 0 && !loading}
            emptyIcon={t("icon_history", "history")}
            emptyTitle={t("audit_no_logs", "No Audit Logs")}
          >
            {groupedLogs.slice(0, 3).map(renderAuditCard)}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_shield", "shield")}
            iconColorClass="text-[var(--warning)]"
            title={t("audit_overview_security_title", "Security & Identity Events")}
            subtitle={t(
              "audit_overview_security_sub",
              "Role assignments, compliance flags, account restrictions, and deletions."
            )}
            onJump={() => setFilterAction("CAT_SECURITY")}
            jumpTooltip={t("security_alert", "Security & Compliance")}
            isEmpty={anomalyLogs.length === 0 && !loading}
            emptyIcon={t("icon_check_circle", "check_circle")}
            emptyTitle={t("no_issues", "No issues detected")}
          >
            {anomalyLogs.slice(0, 3).map(renderAuditCard)}
          </HubOverviewSection>
        </HubOverviewLanding>
      ) : (
        <div ref={topAnchorRef} className="flex-1 flex flex-col gap-6 w-full animate-in fade-in pb-16">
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
              {groupedLogs.map(renderAuditCard)}
              {groupedLogs.length === 0 && (
                <EmptyState
                  icon={t("icon_history", "history")}
                  title={t("audit_no_logs", "No Audit Logs")}
                  className="col-span-full py-16"
                />
              )}
            </div>
          )}
          {renderInfiniteScrollSentinel()}
        </div>
      )}

      {renderLogDetailsDrawer()}
      {renderRetentionDrawer()}
    </ElevatedHubLayout>
  );
}
export default AuditLogViewer;
