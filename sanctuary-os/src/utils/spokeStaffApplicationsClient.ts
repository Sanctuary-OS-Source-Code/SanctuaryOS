import {
  findWorkspaceByIdentifier,
  getActiveGameClient,
  isStandaloneOrExternalActive,
  supabase,
  supabaseAuth,
} from "../supabase";
import { useStore } from "../store";
import { scrubLogUserData } from "./logScrubber";
import { fetchMfaSecurityState, getCachedMfaSecurityState } from "./passkeyUtils";
import { sanitizeRoleScopesForRole } from "./roleScopes";

export type SpokeStaffTargetRole = "architect" | "oversight";
export type SpokeStaffApplicationStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface SpokeStandingSnapshot {
  current_spoke_role?: string;
  account_tenure_days?: number;
  is_verified_mason?: boolean;
  verified_mason_name?: string | null;
  published_mods_count?: number;
  published_assets_count?: number;
  clean_ban_record?: boolean;
  passkey_enrolled?: boolean;
}

export interface SpokeStaffApplication {
  id: string;
  applicant_profile_id: string;
  applicant_username: string | null;
  target_role: SpokeStaffTargetRole;
  preferred_scopes: string[] | null;
  availability: string;
  experience_summary: string;
  portfolio_url: string | null;
  standing_snapshot: SpokeStandingSnapshot;
  passkey_verified: boolean;
  age_covenant_attested: boolean;
  confidentiality_attested: boolean;
  status: SpokeStaffApplicationStatus;
  approved_scopes: string[] | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface MySpokeStaffApplicationState {
  accepting_architect_applications: boolean;
  accepting_oversight_applications: boolean;
  passkey_enrolled: boolean;
  standing_snapshot: SpokeStandingSnapshot;
  my_applications: SpokeStaffApplication[];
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

export async function fetchPublicSpokeRecruitingFlags(): Promise<{
  accepting_architect_applications: boolean;
  accepting_oversight_applications: boolean;
}> {
  try {
    const client = getActiveGameClient() || supabase;
    const { data } = await client
      .from("global_network_status")
      .select("accepting_architect_applications, accepting_oversight_applications")
      .eq("id", 1)
      .maybeSingle();
    return {
      accepting_architect_applications:
        data?.accepting_architect_applications !== undefined
          ? Boolean(data.accepting_architect_applications)
          : true,
      accepting_oversight_applications:
        data?.accepting_oversight_applications !== undefined
          ? Boolean(data.accepting_oversight_applications)
          : false,
    };
  } catch {
    return {
      accepting_architect_applications: true,
      accepting_oversight_applications: false,
    };
  }
}

export async function fetchMySpokeStaffApplicationState(): Promise<MySpokeStaffApplicationState | null> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || userId === "local_citizen" || !gameId) return null;

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const cachedMfa = getCachedMfaSecurityState(userId) || (await fetchMfaSecurityState());
    const [flags, { data: myApps }, { data: prof }, { data: masonRow }] = await Promise.all([
      fetchPublicSpokeRecruitingFlags(),
      client
        .from("spoke_staff_applications")
        .select("*")
        .eq("applicant_profile_id", userId)
        .order("created_at", { ascending: false })
        .limit(10),
      client.from("profiles").select("*").eq("id", userId).maybeSingle(),
      client
        .from("masons")
        .select("id, name, is_verified")
        .eq("profile_id", userId)
        .maybeSingle(),
    ]);
    const hasPk = Boolean(cachedMfa?.hasPasskey || cachedMfa?.hasTotp);
    const createdMs = prof?.created_at ? Date.parse(String(prof.created_at)) : NaN;
    const tenureDays =
      Number.isFinite(createdMs) && createdMs > 0
        ? Math.max(0, Math.floor((Date.now() - createdMs) / 86_400_000))
        : 0;
    return {
      ...flags,
      passkey_enrolled: hasPk,
      standing_snapshot: {
        current_spoke_role: String(prof?.role || state.userRole || "citizen").toLowerCase(),
        account_tenure_days: tenureDays,
        is_verified_mason: Boolean(masonRow?.is_verified),
        verified_mason_name: masonRow?.is_verified ? masonRow.name : null,
        clean_ban_record: !prof?.is_banned && !prof?.is_comm_banned,
        passkey_enrolled: hasPk,
      },
      my_applications: (myApps as SpokeStaffApplication[]) || [],
    };
  }

  const headers = getAuthHeaders();
  if (!headers) return null;
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "get_my_spoke_staff_application_state",
      game_id: gameId,
      payload: {},
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to load staff application state.");
  }
  return data as MySpokeStaffApplicationState;
}

export async function submitSpokeStaffApplication(input: {
  targetRole: SpokeStaffTargetRole;
  preferredScopes: string[] | null;
  availability: string;
  experienceSummary: string;
  portfolioUrl?: string;
  ageCovenantAttested: boolean;
  confidentialityAttested: boolean;
}): Promise<SpokeStaffApplication> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || !gameId) {
    throw new Error("Sign in and mount an active workspace before applying.");
  }
  const cleanSummary = scrubLogUserData(input.experienceSummary || "").trim();
  const cleanScopes = sanitizeRoleScopesForRole(input.targetRole, input.preferredScopes);

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const currentState = await fetchMySpokeStaffApplicationState();
    const nowIso = new Date().toISOString();
    const rowValues = {
      applicant_profile_id: userId,
      applicant_username: state.session?.user?.user_metadata?.username || null,
      target_role: input.targetRole,
      preferred_scopes: cleanScopes,
      availability: input.availability,
      experience_summary: cleanSummary,
      portfolio_url: input.portfolioUrl?.trim() || null,
      standing_snapshot: currentState?.standing_snapshot || {},
      passkey_verified: true,
      age_covenant_attested: input.ageCovenantAttested,
      confidentiality_attested: input.confidentialityAttested,
      status: "pending",
      updated_at: nowIso,
    };
    const { data: existing } = await client
      .from("spoke_staff_applications")
      .select("id")
      .eq("applicant_profile_id", userId)
      .eq("target_role", input.targetRole)
      .eq("status", "pending")
      .maybeSingle();
    const res = existing?.id
      ? await client
          .from("spoke_staff_applications")
          .update(rowValues)
          .eq("id", existing.id)
          .select("*")
          .single()
      : await client
          .from("spoke_staff_applications")
          .insert({ ...rowValues, created_at: nowIso })
          .select("*")
          .single();
    if (res.error) throw res.error;
    window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
    return res.data as SpokeStaffApplication;
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "submit_spoke_staff_application",
      game_id: gameId,
      payload: {
        target_role: input.targetRole,
        preferred_scopes: cleanScopes,
        availability: input.availability,
        experience_summary: cleanSummary,
        portfolio_url: input.portfolioUrl?.trim() || null,
        age_covenant_attested: input.ageCovenantAttested,
        confidentiality_attested: input.confidentialityAttested,
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to submit staff application.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
  return data.application as SpokeStaffApplication;
}

export async function withdrawMySpokeStaffApplication(applicationId: string): Promise<void> {
  const gameId = resolveActiveSpokeGameId();
  const userId = useStore.getState().session?.user?.id;
  if (!userId || !gameId) return;

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const { error } = await client
      .from("spoke_staff_applications")
      .update({ status: "withdrawn", updated_at: new Date().toISOString() })
      .eq("id", applicationId)
      .eq("applicant_profile_id", userId);
    if (error) throw error;
    window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
    return;
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "withdraw_spoke_staff_application",
      game_id: gameId,
      payload: { application_id: applicationId },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to withdraw application.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
}

export async function fetchSpokeStaffApplicationsForReview(): Promise<{
  accepting_architect_applications: boolean;
  accepting_oversight_applications: boolean;
  applications: SpokeStaffApplication[];
}> {
  const gameId = resolveActiveSpokeGameId();
  if (!gameId) {
    return {
      accepting_architect_applications: true,
      accepting_oversight_applications: false,
      applications: [],
    };
  }

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const [flags, { data }] = await Promise.all([
      fetchPublicSpokeRecruitingFlags(),
      client
        .from("spoke_staff_applications")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);
    return {
      ...flags,
      applications: (data as SpokeStaffApplication[]) || [],
    };
  }

  const headers = getAuthHeaders();
  if (!headers) {
    return {
      accepting_architect_applications: true,
      accepting_oversight_applications: false,
      applications: [],
    };
  }

  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "list_spoke_staff_applications",
      game_id: gameId,
      payload: {},
    },
  });
  if (error || data?.error) {
    return {
      accepting_architect_applications: true,
      accepting_oversight_applications: false,
      applications: [],
    };
  }
  return {
    accepting_architect_applications:
      data?.accepting_architect_applications !== undefined
        ? Boolean(data.accepting_architect_applications)
        : true,
    accepting_oversight_applications:
      data?.accepting_oversight_applications !== undefined
        ? Boolean(data.accepting_oversight_applications)
        : false,
    applications: Array.isArray(data?.applications) ? data.applications : [],
  };
}

export async function updateSpokeStaffRecruitingFlags(patch: {
  accepting_architect_applications?: boolean;
  accepting_oversight_applications?: boolean;
}): Promise<{
  accepting_architect_applications: boolean;
  accepting_oversight_applications: boolean;
}> {
  const gameId = resolveActiveSpokeGameId();
  if (!gameId) throw new Error("No active workspace selected.");

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const { error } = await client
      .from("global_network_status")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("id", 1);
    if (error) throw error;
    window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
    return fetchPublicSpokeRecruitingFlags();
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "set_spoke_staff_recruiting_config",
      game_id: gameId,
      payload: patch,
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to update recruiting status.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
  return {
    accepting_architect_applications: Boolean(data.accepting_architect_applications),
    accepting_oversight_applications: Boolean(data.accepting_oversight_applications),
  };
}

export async function reviewSpokeStaffApplication(params: {
  applicationId: string;
  decision: "approve" | "reject";
  approvedScopes?: string[] | null;
  reviewNotes?: string;
}): Promise<SpokeStaffApplication> {
  const gameId = resolveActiveSpokeGameId();
  const userId = useStore.getState().session?.user?.id;
  if (!gameId || !userId) throw new Error("Active workspace session required.");

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const { data: appRow, error: lErr } = await client
      .from("spoke_staff_applications")
      .select("*")
      .eq("id", params.applicationId)
      .single();
    if (lErr || !appRow) throw new Error("Application not found.");
    const nowIso = new Date().toISOString();
    const cleanScopes = sanitizeRoleScopesForRole(
      appRow.target_role,
      params.approvedScopes !== undefined ? params.approvedScopes : appRow.preferred_scopes
    );

    if (params.decision === "approve") {
      const { error: pErr } = await client
        .from("profiles")
        .update({ role: appRow.target_role, role_scopes: cleanScopes })
        .eq("id", appRow.applicant_profile_id);
      if (pErr) throw pErr;
    }

    const { data: updated, error: uErr } = await client
      .from("spoke_staff_applications")
      .update({
        status: params.decision === "approve" ? "approved" : "rejected",
        approved_scopes: params.decision === "approve" ? cleanScopes : null,
        reviewed_by: userId,
        reviewed_at: nowIso,
        review_notes: scrubLogUserData(params.reviewNotes || "").trim() || null,
        updated_at: nowIso,
      })
      .eq("id", params.applicationId)
      .select("*")
      .single();
    if (uErr) throw uErr;
    window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
    return updated as SpokeStaffApplication;
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "review_spoke_staff_application",
      game_id: gameId,
      payload: {
        application_id: params.applicationId,
        decision: params.decision,
        approved_scopes: params.approvedScopes,
        review_notes: scrubLogUserData(params.reviewNotes || "").trim() || null,
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to review staff application.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-staff-applications-updated"));
  return data.application as SpokeStaffApplication;
}
