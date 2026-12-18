import { invoke } from "@tauri-apps/api/core";
import {
  findWorkspaceByIdentifier,
  getActiveGameClient,
  isStandaloneOrExternalActive,
  supabase,
  supabaseAuth,
} from "../supabase";
import { useStore } from "../store";
import { isDesktop } from "./envUtils";
import { authenticateFidoPasskey } from "./passkeyUtils";

export interface MasonLocalSigningKeyInfo {
  public_key_b64: string;
  key_fingerprint: string;
  rotated_from_pubkey_b64?: string | null;
  created_at?: string | null;
}

export interface SpokeMasonSigningKeyRecord {
  id: string;
  mason_id: string;
  public_key_b64: string;
  key_fingerprint: string;
  key_slot_label: string;
  rotated_from_pubkey?: string | null;
  fido2_attested_at: string;
  revoked_at?: string | null;
  revocation_reason?: string | null;
  created_at: string;
}

export interface SandboxPreflightIssue {
  code: string;
  severity: "error" | "warning";
  rel_path: string;
  detail: string;
  auto_fixable: boolean;
}

export interface SandboxReleasePreflightReport {
  ok: boolean;
  resolved_dir: string;
  total_files: number;
  module_files: number;
  junk_files: number;
  over_depth_files: number;
  bytehound_clean: boolean;
  signing_key_fingerprint: string;
  signing_pubkey_b64: string;
  issues: SandboxPreflightIssue[];
}

export interface GuidedReleaseResult {
  release_dir: string;
  zip_path: string;
  zip_filename: string;
  primary_dna_hash: string;
  archive_sha256: string;
  resolved_manifest_url: string;
  resolved_download_url: string;
  mirrors: string[];
  signer_pubkey_b64: string;
  key_fingerprint: string;
  manifest_sig_b64: string;
  signed_payload_sha256: string;
  prev_signature_sha256?: string | null;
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

async function invokeGatewayWithPasskeyRetry<T = any>(
  action: string,
  payload: Record<string, any>
): Promise<T> {
  const gameId = resolveActiveSpokeGameId();
  if (!gameId) {
    throw new Error("Mount an active Game Workspace before syncing Creator Lineage Keys.");
  }

  const runOnce = async () => {
    const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
      body: {
        action,
        game_id: gameId,
        payload,
      },
      headers: getAuthHeaders(),
    });
    if (error) {
      let detail = error.message || "Gateway request failed";
      try {
        const ctx = (error as any)?.context;
        if (ctx && typeof ctx.json === "function") {
          const parsed = await ctx.json();
          if (parsed?.error) detail = String(parsed.error);
        }
      } catch {}
      throw new Error(detail);
    }
    if (data?.error) {
      throw new Error(String(data.error));
    }
    return data as T;
  };

  try {
    return await runOnce();
  } catch (err: any) {
    const msg = String(err?.message || err || "");
    if (/passkey verification is required/i.test(msg)) {
      const stepUp = await authenticateFidoPasskey(undefined, { forceFreshCeremony: true });
      if (stepUp.error) {
        throw stepUp.error;
      }
      return await runOnce();
    }
    throw err;
  }
}

export async function fetchLocalMasonSigningKeyInfo(): Promise<MasonLocalSigningKeyInfo | null> {
  if (!isDesktop()) return null;
  try {
    return await invoke<MasonLocalSigningKeyInfo>("get_mason_signing_key_info");
  } catch {
    return null;
  }
}

export async function fetchSpokeMasonSigningKeys(
  masonId?: string | null
): Promise<SpokeMasonSigningKeyRecord[]> {
  const state = useStore.getState();
  const userId = state.session?.user?.id;
  const gameId = resolveActiveSpokeGameId();
  if (!userId || userId === "local_citizen" || !gameId) return [];

  if (isStandaloneOrExternalActive()) {
    const client = getActiveGameClient() || supabase;
    if (!masonId) return [];
    const { data } = await client
      .from("mason_signing_keys")
      .select("*")
      .eq("mason_id", masonId)
      .order("created_at", { ascending: false });
    return (data || []) as SpokeMasonSigningKeyRecord[];
  }

  try {
    const res = await invokeGatewayWithPasskeyRetry<{ keys?: SpokeMasonSigningKeyRecord[] }>(
      "list_mason_signing_keys",
      { mason_id: masonId || undefined }
    );
    return Array.isArray(res?.keys) ? res.keys : [];
  } catch {
    return [];
  }
}

export async function enrollFidoAttestedRigSigningKey(params: {
  masonId: string;
  keySlotLabel?: string;
}): Promise<SpokeMasonSigningKeyRecord> {
  if (!isDesktop()) {
    throw new Error("Hardware-sealed Ed25519 rig signing keys require the Sanctuary OS desktop client.");
  }
  const userId = useStore.getState().session?.user?.id;
  if (!userId || userId === "local_citizen") {
    throw new Error("Sign in to your Creator account before attesting a rig signing key.");
  }

  const attestation = await invoke<{
    public_key_b64: string;
    key_fingerprint: string;
    attestation_sig_b64: string;
  }>("sign_mason_key_attestation", {
    masonId: params.masonId,
    userId,
  });

  const res = await invokeGatewayWithPasskeyRetry<{ key: SpokeMasonSigningKeyRecord }>(
    "enroll_mason_signing_key",
    {
      mason_id: params.masonId,
      public_key_b64: attestation.public_key_b64,
      attestation_sig_b64: attestation.attestation_sig_b64,
      key_slot_label: params.keySlotLabel || "Primary Studio Rig",
    }
  );
  return res.key;
}

export async function rotateFidoAttestedRigSigningKey(params: {
  masonId: string;
  revocationReason?: string;
  newKeySlotLabel?: string;
}): Promise<{
  revoked_public_key_b64: string;
  new_key: SpokeMasonSigningKeyRecord | null;
}> {
  if (!isDesktop()) {
    throw new Error("Hardware-sealed Ed25519 key rotation requires the Sanctuary OS desktop client.");
  }
  const userId = useStore.getState().session?.user?.id;
  if (!userId || userId === "local_citizen") {
    throw new Error("Sign in to your Creator account before rotating a rig signing key.");
  }

  const bundle = await invoke<{
    old_public_key_b64: string;
    new_public_key_b64: string;
    new_key_fingerprint: string;
    new_attestation_sig_b64: string;
    rotation_cert_sig_b64: string;
  }>("rotate_local_mason_signing_key", {
    masonId: params.masonId,
    userId,
  });

  return await invokeGatewayWithPasskeyRetry("rotate_or_revoke_mason_signing_key", {
    mason_id: params.masonId,
    revoke_public_key_b64: bundle.old_public_key_b64,
    revocation_reason: params.revocationReason || "Creator-initiated rig key rotation",
    new_public_key_b64: bundle.new_public_key_b64,
    new_attestation_sig_b64: bundle.new_attestation_sig_b64,
    rotation_cert_sig_b64: bundle.rotation_cert_sig_b64,
    new_key_slot_label: params.newKeySlotLabel || "Rotated Studio Rig",
  });
}

export async function syncSignedReleaseLineageToSpoke(params: {
  modId: string;
  versionLabel: string;
  gameVersion?: string;
  release: GuidedReleaseResult;
}): Promise<boolean> {
  const { modId, versionLabel, gameVersion, release } = params;
  if (!modId || !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(modId)) {
    return false;
  }
  try {
    const { data: existingMod } = await supabase
      .from("mods")
      .select("id, lineage_root_pubkey, genesis_dna_hash")
      .eq("id", modId)
      .maybeSingle();

    const modUpdate: Record<string, any> = {
      latest_version: versionLabel,
      latest_manifest_sig_b64: release.manifest_sig_b64,
      latest_signed_payload_sha256: release.signed_payload_sha256,
      updated_at: new Date().toISOString(),
    };
    if (release.resolved_download_url && !release.resolved_download_url.includes("example.com")) {
      modUpdate.url = release.resolved_download_url;
    }
    if (!existingMod?.lineage_root_pubkey && release.signer_pubkey_b64) {
      modUpdate.lineage_root_pubkey = release.signer_pubkey_b64;
    }
    if (!existingMod?.genesis_dna_hash && release.primary_dna_hash) {
      modUpdate.genesis_dna_hash = release.primary_dna_hash;
    }

    await supabase.from("mods").update(modUpdate).eq("id", modId);

    if (release.primary_dna_hash) {
      await supabase.from("mod_versions").upsert(
        {
          mod_id: modId,
          version_label: versionLabel,
          game_version: gameVersion || null,
          dna_hash: release.primary_dna_hash,
          download_url:
            release.resolved_download_url && !release.resolved_download_url.includes("example.com")
              ? release.resolved_download_url
              : null,
          is_core_file: true,
          signer_pubkey_b64: release.signer_pubkey_b64 || null,
          manifest_sig_b64: release.manifest_sig_b64 || null,
          prev_signature_sha256: release.prev_signature_sha256 || null,
        },
        { onConflict: "dna_hash" }
      );
    }
    return true;
  } catch {
    return false;
  }
}
