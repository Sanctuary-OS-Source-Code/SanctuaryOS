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

export type MasonApplicationMode = "new_creator" | "claim_unlinked";
export type MasonProofMethod = "manifest_or_repo" | "creator_bio" | "sandbox_dna";
export type MasonProofCheckStatus =
  | "unchecked"
  | "verified"
  | "not_found"
  | "unreachable"
  | "dna_bound";
export type MasonApplicationStatus = "pending" | "approved" | "rejected" | "withdrawn";

export interface MasonVerificationApplication {
  id: string;
  applicant_profile_id: string;
  applicant_username: string | null;
  application_mode: MasonApplicationMode;
  target_mason_id: string | null;
  requested_mason_name: string;
  proof_method: MasonProofMethod;
  challenge_token: string;
  proof_url: string | null;
  portfolio_url: string | null;
  artifact_name: string | null;
  artifact_dna_hash: string | null;
  creator_summary: string | null;
  passkey_verified: boolean;
  age_covenant_attested: boolean;
  tier_policy_attested: boolean;
  proof_check_status: MasonProofCheckStatus;
  proof_check_detail: string | null;
  proof_checked_at: string | null;
  status: MasonApplicationStatus;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_notes: string | null;
  approved_mason_id: string | null;
  created_at: string;
  updated_at: string;
  target_mason_mod_count?: number;
  target_mason_record?: any | null;
}

export interface MyMasonApplicationStateResult {
  passkey_enrolled: boolean;
  linked_mason: any | null;
  target_mason: any | null;
  latest_application: MasonVerificationApplication | null;
  recent_applications: MasonVerificationApplication[];
  requested_mason_name: string;
  challenge_token: string;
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

export function normalizeMasonHandle(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .slice(0, 80);
}

export async function computeStandaloneMasonChallengeToken(
  spokeId: string,
  userId: string,
  masonName: string
): Promise<string> {
  const cleanMsg = `sanctuary_standalone_mason_v1|${String(spokeId || "standalone").toLowerCase()}|${String(userId || "").toLowerCase()}|${normalizeMasonHandle(masonName) || "pending_creator"}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(cleanMsg));
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `snc_vfy_${hex.slice(0, 24)}`;
}

export function buildManifestVerificationSnippet(challengeToken: string): string {
  return `"sanctuary_verification": "${challengeToken}"`;
}

export async function fetchMyMasonApplicationState(options?: {
  targetMasonId?: string | null;
  requestedMasonName?: string;
}): Promise<MyMasonApplicationStateResult | null> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || userId === "local_citizen" || !gameId) return null;

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const cachedMfa = getCachedMfaSecurityState(userId) || (await fetchMfaSecurityState());
    const [{ data: appRows }, { data: linkedMason }, targetRes] = await Promise.all([
      client
        .from("mason_applications")
        .select("*")
        .eq("applicant_profile_id", userId)
        .order("created_at", { ascending: false })
        .limit(5),
      client
        .from("masons")
        .select("id, name, profile_id, is_verified")
        .eq("profile_id", userId)
        .maybeSingle(),
      options?.targetMasonId
        ? client
            .from("masons")
            .select("id, name, profile_id, is_verified, website_url, patreon_url")
            .eq("id", options.targetMasonId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    const latest = Array.isArray(appRows) && appRows.length > 0 ? appRows[0] : null;
    const defaultName =
      options?.requestedMasonName ||
      targetRes?.data?.name ||
      latest?.requested_mason_name ||
      state.session?.user?.user_metadata?.username ||
      "";
    const token = await computeStandaloneMasonChallengeToken(gameId, userId, defaultName);
    return {
      passkey_enrolled: Boolean(cachedMfa?.hasPasskey || cachedMfa?.hasTotp),
      linked_mason: linkedMason || null,
      target_mason: targetRes?.data || null,
      latest_application: latest,
      recent_applications: (appRows as MasonVerificationApplication[]) || [],
      requested_mason_name: defaultName,
      challenge_token: token,
    };
  }

  const headers = getAuthHeaders();
  if (!headers) return null;

  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "get_my_mason_application_state",
      game_id: gameId,
      payload: {
        target_mason_id: options?.targetMasonId || null,
        requested_mason_name: options?.requestedMasonName || undefined,
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to load application state.");
  }
  return data as MyMasonApplicationStateResult;
}

export async function verifyMasonProofUrlLive(params: {
  requestedMasonName: string;
  proofUrl: string;
}): Promise<{
  challenge_token: string;
  proof_check_status: MasonProofCheckStatus;
  proof_check_detail: string;
  proof_checked_at: string;
}> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || !gameId) {
    throw new Error("Sign in and mount an active workspace first.");
  }

  if (isStandaloneOrExternalActive()) {
    const token = await computeStandaloneMasonChallengeToken(
      gameId,
      userId,
      params.requestedMasonName
    );
    const checkedAt = new Date().toISOString();
    try {
      const parsed = new URL(params.proofUrl.trim());
      if (parsed.protocol !== "https:") {
        throw new Error("Proof links must use HTTPS (https://).");
      }
      const res = await fetch(parsed.toString(), { method: "GET" });
      if (res.ok) {
        const txt = await res.text();
        if (txt.includes(token)) {
          return {
            challenge_token: token,
            proof_check_status: "verified",
            proof_check_detail: `Cryptographic challenge token matched live on ${parsed.hostname}.`,
            proof_checked_at: checkedAt,
          };
        }
        return {
          challenge_token: token,
          proof_check_status: "not_found",
          proof_check_detail: `Reached ${parsed.hostname}, but token ${token} was not found.`,
          proof_checked_at: checkedAt,
        };
      }
    } catch {
      // Browser CORS on standalone external spoke falls back to staff visual verification
    }
    return {
      challenge_token: token,
      proof_check_status: "unreachable",
      proof_check_detail:
        "Cross-origin browser fetch blocked — Spoke Oversight will verify your live proof link visually.",
      proof_checked_at: checkedAt,
    };
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "verify_mason_proof_url",
      game_id: gameId,
      payload: {
        requested_mason_name: params.requestedMasonName.trim(),
        proof_url: params.proofUrl.trim(),
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to verify proof URL.");
  }
  return data;
}

export async function submitMasonVerificationApplication(input: {
  applicationMode: MasonApplicationMode;
  targetMasonId?: string | null;
  requestedMasonName: string;
  proofMethod: MasonProofMethod;
  proofUrl?: string;
  portfolioUrl?: string;
  artifactName?: string;
  artifactDnaHash?: string;
  creatorSummary?: string;
  ageCovenantAttested: boolean;
  tierPolicyAttested: boolean;
}): Promise<MasonVerificationApplication> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || !gameId) {
    throw new Error("Sign in and mount an active workspace before applying.");
  }

  const cleanSummary = scrubLogUserData(input.creatorSummary || "").trim();
  const cleanName = scrubLogUserData(input.requestedMasonName || "").trim();

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const token = await computeStandaloneMasonChallengeToken(gameId, userId, cleanName);
    const nowIso = new Date().toISOString();
    let checkStatus: MasonProofCheckStatus =
      input.proofMethod === "sandbox_dna" ? "dna_bound" : "unchecked";
    let checkDetail =
      input.proofMethod === "sandbox_dna" && input.artifactDnaHash
        ? `Bound to authored Sandbox SHA-256 DNA (${input.artifactDnaHash.slice(0, 12)}…).`
        : "Pending Spoke Oversight verification.";
    if (input.proofMethod !== "sandbox_dna" && input.proofUrl) {
      const liveCheck = await verifyMasonProofUrlLive({
        requestedMasonName: cleanName,
        proofUrl: input.proofUrl,
      });
      checkStatus = liveCheck.proof_check_status;
      checkDetail = liveCheck.proof_check_detail;
    }
    const rowValues = {
      applicant_profile_id: userId,
      applicant_username: state.session?.user?.user_metadata?.username || null,
      application_mode: input.applicationMode,
      target_mason_id: input.applicationMode === "claim_unlinked" ? input.targetMasonId || null : null,
      requested_mason_name: cleanName,
      proof_method: input.proofMethod,
      challenge_token: token,
      proof_url: input.proofMethod !== "sandbox_dna" ? input.proofUrl?.trim() || null : null,
      portfolio_url: input.portfolioUrl?.trim() || null,
      artifact_name: input.proofMethod === "sandbox_dna" ? input.artifactName || null : null,
      artifact_dna_hash:
        input.proofMethod === "sandbox_dna" ? (input.artifactDnaHash || "").toLowerCase() : null,
      creator_summary: cleanSummary || null,
      passkey_verified: true,
      age_covenant_attested: input.ageCovenantAttested,
      tier_policy_attested: input.tierPolicyAttested,
      proof_check_status: checkStatus,
      proof_check_detail: checkDetail,
      proof_checked_at: nowIso,
      status: "pending",
      updated_at: nowIso,
    };
    const { data: existing } = await client
      .from("mason_applications")
      .select("id")
      .eq("applicant_profile_id", userId)
      .eq("status", "pending")
      .maybeSingle();
    const res = existing?.id
      ? await client
          .from("mason_applications")
          .update(rowValues)
          .eq("id", existing.id)
          .select("*")
          .single()
      : await client
          .from("mason_applications")
          .insert({ ...rowValues, created_at: nowIso })
          .select("*")
          .single();
    if (res.error) throw res.error;
    window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
    return res.data as MasonVerificationApplication;
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "submit_mason_application",
      game_id: gameId,
      payload: {
        application_mode: input.applicationMode,
        target_mason_id: input.targetMasonId || null,
        requested_mason_name: cleanName,
        proof_method: input.proofMethod,
        proof_url: input.proofUrl?.trim() || null,
        portfolio_url: input.portfolioUrl?.trim() || null,
        artifact_name: input.artifactName?.trim() || null,
        artifact_dna_hash: input.artifactDnaHash?.trim().toLowerCase() || null,
        creator_summary: cleanSummary || null,
        age_covenant_attested: input.ageCovenantAttested,
        tier_policy_attested: input.tierPolicyAttested,
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to submit application.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
  return data.application as MasonVerificationApplication;
}

export async function withdrawMyMasonApplication(applicationId?: string): Promise<void> {
  const gameId = resolveActiveSpokeGameId();
  const userId = useStore.getState().session?.user?.id;
  if (!userId || !gameId) return;

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    let q = client
      .from("mason_applications")
      .update({ status: "withdrawn", updated_at: new Date().toISOString() })
      .eq("applicant_profile_id", userId)
      .eq("status", "pending");
    if (applicationId) q = q.eq("id", applicationId);
    const { error } = await q;
    if (error) throw error;
    window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
    return;
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "withdraw_mason_application",
      game_id: gameId,
      payload: { application_id: applicationId || null },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to withdraw application.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
}

export async function fetchSpokeMasonApplications(): Promise<MasonVerificationApplication[]> {
  const gameId = resolveActiveSpokeGameId();
  if (!gameId) return [];

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const { data, error } = await client
      .from("mason_applications")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return [];
    return (data as MasonVerificationApplication[]) || [];
  }

  const headers = getAuthHeaders();
  if (!headers) return [];
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "list_spoke_mason_applications",
      game_id: gameId,
      payload: {},
    },
  });
  if (error || data?.error) {
    return [];
  }
  return Array.isArray(data?.applications) ? data.applications : [];
}

export async function reviewSpokeMasonApplication(params: {
  applicationId: string;
  decision: "approve" | "reject" | "recheck_proof";
  reviewNotes?: string;
  approvedMasonName?: string;
}): Promise<{ application: MasonVerificationApplication; approved_mason_id?: string | null }> {
  const gameId = resolveActiveSpokeGameId();
  const userId = useStore.getState().session?.user?.id;
  if (!gameId || !userId) {
    throw new Error("Active workspace session required.");
  }

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    const { data: appRow, error: loadErr } = await client
      .from("mason_applications")
      .select("*")
      .eq("id", params.applicationId)
      .single();
    if (loadErr || !appRow) throw new Error("Application not found.");
    const nowIso = new Date().toISOString();

    if (params.decision === "recheck_proof") {
      if (!appRow.proof_url) throw new Error("No remote proof URL on this application.");
      const check = await verifyMasonProofUrlLive({
        requestedMasonName: appRow.requested_mason_name,
        proofUrl: appRow.proof_url,
      });
      const { data: updated, error: uErr } = await client
        .from("mason_applications")
        .update({
          proof_check_status: check.proof_check_status,
          proof_check_detail: check.proof_check_detail,
          proof_checked_at: check.proof_checked_at,
          updated_at: nowIso,
        })
        .eq("id", params.applicationId)
        .select("*")
        .single();
      if (uErr) throw uErr;
      window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
      return { application: updated as MasonVerificationApplication };
    }

    if (params.decision === "reject") {
      const { data: rejected, error: rErr } = await client
        .from("mason_applications")
        .update({
          status: "rejected",
          reviewed_by: userId,
          reviewed_at: nowIso,
          review_notes: scrubLogUserData(params.reviewNotes || "").trim(),
          updated_at: nowIso,
        })
        .eq("id", params.applicationId)
        .select("*")
        .single();
      if (rErr) throw rErr;
      window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
      return { application: rejected as MasonVerificationApplication };
    }

    const finalName = (params.approvedMasonName || appRow.requested_mason_name).trim();
    let approvedMasonId: string | null = null;
    if (appRow.application_mode === "claim_unlinked" && appRow.target_mason_id) {
      const { data: linked, error: mErr } = await client
        .from("masons")
        .update({ profile_id: appRow.applicant_profile_id, is_verified: true })
        .eq("id", appRow.target_mason_id)
        .select("id")
        .single();
      if (mErr) throw mErr;
      approvedMasonId = linked.id;
    } else {
      const { data: created, error: cErr } = await client
        .from("masons")
        .upsert(
          {
            name: finalName,
            profile_id: appRow.applicant_profile_id,
            is_verified: true,
            website_url: appRow.portfolio_url || null,
          },
          { onConflict: "name" }
        )
        .select("id")
        .single();
      if (cErr) throw cErr;
      approvedMasonId = created.id;
    }
    const { data: prof } = await client
      .from("profiles")
      .select("role")
      .eq("id", appRow.applicant_profile_id)
      .maybeSingle();
    if (!prof?.role || prof.role === "citizen") {
      await client
        .from("profiles")
        .update({ role: "mason" })
        .eq("id", appRow.applicant_profile_id);
    }
    const { data: approvedRow, error: aErr } = await client
      .from("mason_applications")
      .update({
        status: "approved",
        reviewed_by: userId,
        reviewed_at: nowIso,
        review_notes: scrubLogUserData(params.reviewNotes || "").trim() || null,
        approved_mason_id: approvedMasonId,
        updated_at: nowIso,
      })
      .eq("id", params.applicationId)
      .select("*")
      .single();
    if (aErr) throw aErr;
    window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
    return {
      application: approvedRow as MasonVerificationApplication,
      approved_mason_id: approvedMasonId,
    };
  }

  const headers = getAuthHeaders();
  const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
    headers,
    body: {
      action: "review_spoke_mason_application",
      game_id: gameId,
      payload: {
        application_id: params.applicationId,
        decision: params.decision,
        review_notes: scrubLogUserData(params.reviewNotes || "").trim() || null,
        approved_mason_name: params.approvedMasonName?.trim() || undefined,
      },
    },
  });
  if (error || data?.error) {
    throw new Error(error?.message || data?.error || "Failed to process application review.");
  }
  window.dispatchEvent(new CustomEvent("sanctuary-mason-applications-updated"));
  return {
    application: data.application as MasonVerificationApplication,
    approved_mason_id: data.approved_mason_id || null,
  };
}
