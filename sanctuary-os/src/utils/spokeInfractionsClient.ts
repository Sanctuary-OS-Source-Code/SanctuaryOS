import {
  findWorkspaceByIdentifier,
  isStandaloneOrExternalActive,
  supabaseAuth,
} from "../supabase";
import { useStore } from "../store";

export type SpokeInfractionType =
  | "dmca_sla_overdue"
  | "dmca_counter_overdue"
  | "take_it_down_36h_auto_purge"
  | "malware_sla"
  | "compliance_covenant"
  | "schema_update_overdue"
  | "other";

export type SpokeInfractionSeverity = "warning" | "strike" | "critical";
export type SpokeInfractionStatus = "open" | "acknowledged" | "resolved";

export interface SpokeComplianceInfraction {
  id: string;
  spoke_id: string;
  spoke_name: string;
  dmca_notice_id: string | null;
  alert_broadcast_id: string | null;
  infraction_type: SpokeInfractionType;
  severity: SpokeInfractionSeverity;
  title: string;
  reason: string;
  status: SpokeInfractionStatus;
  issued_by: string | null;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  acknowledgment_note: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
  metadata?: Record<string, any>;
  created_at: string;
  updated_at: string;
}

export interface ListSpokeInfractionsResult {
  infractions: SpokeComplianceInfraction[];
  openCountsBySpoke: Record<string, number>;
  strikeCountsBySpoke: Record<string, number>;
}

function getAuthHeaders(): Record<string, string> | undefined {
  const token = useStore.getState().session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : undefined;
}

function resolveActiveSpokeGameId(): string | null {
  const state = useStore.getState();
  const activeWs = findWorkspaceByIdentifier(state.workspaces, state.activeWorkspaceId);
  const id = String(
    activeWs?.id || activeWs?.game_id || activeWs?.schema_id || state.activeWorkspaceId || ""
  ).trim();
  if (!id || id === "default_workspace") return null;
  return id;
}

export async function fetchSpokeComplianceInfractions(options?: {
  isKeepersHub?: boolean;
  spokeId?: string;
  dmcaNoticeId?: string;
  status?: SpokeInfractionStatus;
}): Promise<ListSpokeInfractionsResult> {
  if (isStandaloneOrExternalActive() && !options?.isKeepersHub) {
    return { infractions: [], openCountsBySpoke: {}, strikeCountsBySpoke: {} };
  }
  const headers = getAuthHeaders();
  if (!headers) {
    return { infractions: [], openCountsBySpoke: {}, strikeCountsBySpoke: {} };
  }

  const gameId = options?.isKeepersHub ? undefined : options?.spokeId || resolveActiveSpokeGameId();
  if (!options?.isKeepersHub && !gameId) {
    return { infractions: [], openCountsBySpoke: {}, strikeCountsBySpoke: {} };
  }

  const res = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      ...(gameId ? { game_id: gameId } : {}),
      action: "list_spoke_infractions",
      payload: {
        ...(options?.spokeId ? { spoke_id: options.spokeId } : {}),
        ...(options?.dmcaNoticeId ? { dmca_notice_id: options.dmcaNoticeId } : {}),
        ...(options?.status ? { status: options.status } : {}),
      },
    },
  });

  if (res.error || res.data?.error) {
    throw new Error(res.error?.message || res.data?.error || "Failed to load compliance infractions");
  }

  return {
    infractions: Array.isArray(res.data?.infractions) ? res.data.infractions : [],
    openCountsBySpoke: res.data?.open_counts_by_spoke || {},
    strikeCountsBySpoke: res.data?.strike_counts_by_spoke || {},
  };
}

export async function pushKeeperSpokeDmcaAlert(payload: {
  notice_id?: string;
  spoke_id: string;
  title?: string;
  description?: string;
  directive_note?: string;
  target_title?: string;
  overdue_summary?: string;
  action_required?: string;
  is_urgent?: boolean;
  record_infraction?: boolean;
  infraction_type?: SpokeInfractionType;
  infraction_severity?: SpokeInfractionSeverity;
  infraction_reason?: string;
}) {
  const res = await supabaseAuth.functions.invoke("game-gateway", {
    headers: getAuthHeaders(),
    body: {
      action: "keeper_push_spoke_dmca_alert",
      payload,
    },
  });
  if (res.error || res.data?.error) {
    throw new Error(res.error?.message || res.data?.error || "Failed to push Wayfinder alert");
  }
  return res.data;
}

export async function recordKeeperSpokeInfraction(payload: {
  spoke_id: string;
  dmca_notice_id?: string | null;
  infraction_type: SpokeInfractionType;
  severity: SpokeInfractionSeverity;
  title: string;
  reason: string;
  push_wayfinder_alert?: boolean;
}) {
  const res = await supabaseAuth.functions.invoke("game-gateway", {
    headers: getAuthHeaders(),
    body: {
      action: "keeper_record_spoke_infraction",
      payload,
    },
  });
  if (res.error || res.data?.error) {
    throw new Error(res.error?.message || res.data?.error || "Failed to record compliance infraction");
  }
  return res.data;
}

export async function updateKeeperSpokeInfraction(payload: {
  infraction_id: string;
  status: SpokeInfractionStatus;
  resolution_notes?: string;
}) {
  const res = await supabaseAuth.functions.invoke("game-gateway", {
    headers: getAuthHeaders(),
    body: {
      action: "keeper_update_spoke_infraction",
      payload,
    },
  });
  if (res.error || res.data?.error) {
    throw new Error(res.error?.message || res.data?.error || "Failed to update compliance infraction");
  }
  return res.data;
}

export async function acknowledgeWayfinderSpokeInfraction(payload: {
  infraction_id: string;
  acknowledgment_note?: string;
  spoke_id?: string;
}) {
  const gameId = payload.spoke_id || resolveActiveSpokeGameId();
  if (!gameId) {
    throw new Error("Active Partner Spoke workspace not resolved");
  }
  const res = await supabaseAuth.functions.invoke("game-gateway", {
    headers: getAuthHeaders(),
    body: {
      game_id: gameId,
      action: "wayfinder_acknowledge_spoke_infraction",
      payload: {
        infraction_id: payload.infraction_id,
        acknowledgment_note: payload.acknowledgment_note || "",
      },
    },
  });
  if (res.error || res.data?.error) {
    throw new Error(res.error?.message || res.data?.error || "Failed to acknowledge infraction");
  }
  return res.data;
}

export function formatInfractionTypeLabel(
  type: string | undefined,
  t: (k: string, f?: string) => string
): string {
  switch (String(type || "").toLowerCase()) {
    case "dmca_sla_overdue":
      return t("infraction_type_dmca_sla", "48h DMCA SLA Overdue");
    case "dmca_counter_overdue":
      return t("infraction_type_dmca_counter", "Counter-Notice Window Overdue");
    case "take_it_down_36h_auto_purge":
      return t("infraction_type_tid_36h", "Hour-36 TAKE IT DOWN Auto-Purge");
    case "malware_sla":
      return t("infraction_type_malware_sla", "Malware Triage SLA Violation");
    case "compliance_covenant":
      return t("infraction_type_covenant", "Partner Covenant Violation");
    case "schema_update_overdue":
      return t("infraction_type_schema_update", "Spoke Schema Update Overdue");
    default:
      return t("infraction_type_other", "Compliance Infraction");
  }
}

export function formatInfractionSeverityMeta(
  severity: string | undefined,
  t: (k: string, f?: string) => string
): { label: string; colorClass: string; iconName: string } {
  const sev = String(severity || "strike").toLowerCase();
  if (sev === "critical") {
    return {
      label: t("infraction_sev_critical", "Critical Strike"),
      colorClass: "text-[var(--danger)]",
      iconName: t("icon_gpp_bad", "gpp_bad"),
    };
  }
  if (sev === "warning") {
    return {
      label: t("infraction_sev_warning", "Warning"),
      colorClass: "text-[var(--warning)]",
      iconName: t("icon_warning", "warning"),
    };
  }
  return {
    label: t("infraction_sev_strike", "Strike"),
    colorClass: "text-[var(--danger)]",
    iconName: t("icon_gavel", "gavel"),
  };
}

export function formatInfractionStatusMeta(
  status: string | undefined,
  t: (k: string, f?: string) => string
): { label: string; colorClass: string; iconName: string } {
  const st = String(status || "open").toLowerCase();
  if (st === "resolved") {
    return {
      label: t("status_resolved", "Resolved"),
      colorClass: "text-[var(--success)]",
      iconName: t("icon_check_circle", "check_circle"),
    };
  }
  if (st === "acknowledged") {
    return {
      label: t("infraction_status_acknowledged", "Acknowledged"),
      colorClass: "text-[var(--warning)]",
      iconName: t("icon_schedule", "schedule"),
    };
  }
  return {
    label: t("status_open", "Open"),
    colorClass: "text-[var(--danger)]",
    iconName: t("icon_error", "error"),
  };
}
