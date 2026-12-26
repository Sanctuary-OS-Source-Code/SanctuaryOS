export const EXTERNAL_SPOKES_STORAGE_KEY = "sanctuary_external_spokes_v1";
const LEGACY_RUNTIME_UPLINK_KEY = "sanctuary_runtime_uplink_bundle";

export interface ExternalWorkspaceRecord {
  id: string;
  name: string;
  schema_id: string;
  icon: string;
  supabase_url: string;
  supabase_anon_key: string;
  uplink_bundle: string;
  is_external_spoke: true;
  provenance: "external_standalone";
  founder_identifier?: string;
  enforce_user_only?: boolean;
  onboarding_preview_ticket_id?: string;
  onboarding_preview_game_title?: string;
  previous_workspace_id?: string;
  provenance_confirmed_at: string;
  added_at: string;
}

export interface ParsedExternalUplinkBundle {
  supabase_url: string;
  supabase_anon_key: string;
  schema_id: string;
  name: string;
  icon: string;
  founder_identifier?: string;
  branding?: Record<string, any>;
}

export function getExternalHostname(rawUrl: string | null | undefined): string {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "external-host";
  try {
    return new URL(clean).hostname || clean;
  } catch {
    return clean.replace(/^https?:\/\//i, "").split("/")[0] || "external-host";
  }
}

export function computeExternalWorkspaceId(
  supabaseUrl: string,
  schemaId: string
): string {
  const normalizedUrl = String(supabaseUrl || "").trim().replace(/\/+$/, "").toLowerCase();
  const normalizedSchema = String(schemaId || "universal").trim().toLowerCase();
  const input = `${normalizedUrl}|${normalizedSchema}`;

  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex =
    ((h1 >>> 0).toString(16).padStart(8, "0")) +
    ((h2 >>> 0).toString(16).padStart(8, "0"));
  return `ext_${hex.slice(0, 12)}`;
}

export function parseExternalUplinkBundle(
  rawBundle: string
): ParsedExternalUplinkBundle | null {
  const clean = String(rawBundle || "").trim();
  if (!/^sanctuary-uplink:\/\//i.test(clean)) return null;
  try {
    const rawToken = clean.replace(/^sanctuary-uplink:\/\//i, "").trim();
    const b64 = rawToken.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded));
    if (
      parsed &&
      typeof parsed.supabase_url === "string" &&
      typeof parsed.supabase_anon_key === "string"
    ) {
      const cleanUrl = parsed.supabase_url.trim().replace(/\/+$/, "");
      const cleanKey = parsed.supabase_anon_key.trim();
      const isAllowedUrl =
        /^https:\/\/[^/\s]+/i.test(cleanUrl) ||
        /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(cleanUrl);
      if (!cleanUrl || !cleanKey || !isAllowedUrl) {
        return null;
      }
      const schemaId = String(parsed.schema_id || "universal").trim() || "universal";
      const name = String(parsed.name || schemaId).trim() || schemaId;
      const icon = String(parsed.icon || "dns").trim() || "dns";
      return {
        ...parsed,
        supabase_url: cleanUrl,
        supabase_anon_key: cleanKey,
        schema_id: schemaId,
        name,
        icon,
        founder_identifier:
          typeof parsed.founder_identifier === "string" && parsed.founder_identifier.trim()
            ? parsed.founder_identifier.trim()
            : undefined,
      };
    }
  } catch {}
  return null;
}

function writeExternalWorkspaces(records: ExternalWorkspaceRecord[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(EXTERNAL_SPOKES_STORAGE_KEY, JSON.stringify(records));
  } catch {}
}

export function listExternalWorkspaces(): ExternalWorkspaceRecord[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(EXTERNAL_SPOKES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item: any): item is ExternalWorkspaceRecord =>
        Boolean(item) &&
        typeof item.id === "string" &&
        item.id.startsWith("ext_") &&
        typeof item.supabase_url === "string" &&
        typeof item.supabase_anon_key === "string" &&
        item.is_external_spoke === true
    );
  } catch {
    return [];
  }
}

export function findExternalWorkspace(
  idOrUrl: string | null | undefined
): ExternalWorkspaceRecord | null {
  const needle = String(idOrUrl || "").trim().toLowerCase();
  if (!needle) return null;
  const normalizedUrl = needle.replace(/\/+$/, "");
  return (
    listExternalWorkspaces().find(
      (w) =>
        w.id.toLowerCase() === needle ||
        w.supabase_url.trim().replace(/\/+$/, "").toLowerCase() === normalizedUrl
    ) || null
  );
}

export function buildPublicSpokeUplinkBundle(params: {
  name: string;
  schemaId: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
}): string {
  const payload = {
    name: String(params.name || params.schemaId || "Partner Spoke").trim(),
    schema_id:
      String(params.schemaId || "SPOKE")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9_]+/g, "") || "SPOKE",
    supabase_url: String(params.supabaseUrl || "").trim().replace(/\/+$/, ""),
    supabase_anon_key: String(params.supabaseAnonKey || "").trim(),
  };
  return `SANCTUARY-UPLINK://${btoa(JSON.stringify(payload))}`;
}

export function upsertExternalWorkspaceFromBundle(
  rawBundle: string,
  opts?: {
    confirmProvenance?: boolean;
    enforceUserOnly?: boolean;
    onboardingPreviewTicketId?: string;
    onboardingPreviewGameTitle?: string;
    previousWorkspaceId?: string;
  }
): ExternalWorkspaceRecord | null {
  const parsed = parseExternalUplinkBundle(rawBundle);
  if (!parsed) return null;
  const cleanBundle = String(rawBundle || "").trim();
  const id = computeExternalWorkspaceId(parsed.supabase_url, parsed.schema_id);
  const existing = listExternalWorkspaces();
  const prev = existing.find((w) => w.id === id);
  const nowIso = new Date().toISOString();

  const enforceUserOnly =
    typeof opts?.enforceUserOnly === "boolean"
      ? opts.enforceUserOnly
      : Boolean(prev?.enforce_user_only);

  const record: ExternalWorkspaceRecord = {
    id,
    name: opts?.onboardingPreviewGameTitle?.trim() || parsed.name,
    schema_id: parsed.schema_id,
    icon: parsed.icon || "dns",
    supabase_url: parsed.supabase_url,
    supabase_anon_key: parsed.supabase_anon_key,
    uplink_bundle: cleanBundle,
    is_external_spoke: true,
    provenance: "external_standalone",
    founder_identifier: parsed.founder_identifier || prev?.founder_identifier,
    ...(enforceUserOnly ? { enforce_user_only: true } : {}),
    ...(opts?.onboardingPreviewTicketId || prev?.onboarding_preview_ticket_id
      ? {
          onboarding_preview_ticket_id:
            opts?.onboardingPreviewTicketId || prev?.onboarding_preview_ticket_id,
        }
      : {}),
    ...(opts?.onboardingPreviewGameTitle || prev?.onboarding_preview_game_title
      ? {
          onboarding_preview_game_title:
            opts?.onboardingPreviewGameTitle || prev?.onboarding_preview_game_title,
        }
      : {}),
    ...(opts?.previousWorkspaceId || prev?.previous_workspace_id
      ? {
          previous_workspace_id: opts?.previousWorkspaceId || prev?.previous_workspace_id,
        }
      : {}),
    provenance_confirmed_at: opts?.confirmProvenance
      ? nowIso
      : prev?.provenance_confirmed_at || nowIso,
    added_at: prev?.added_at || nowIso,
  };

  const next = [record, ...existing.filter((w) => w.id !== id)];
  writeExternalWorkspaces(next);
  return record;
}

export function removeExternalWorkspace(id: string): boolean {
  const target = String(id || "").trim().toLowerCase();
  if (!target) return false;
  const existing = listExternalWorkspaces();
  const next = existing.filter((w) => w.id.toLowerCase() !== target);
  if (next.length === existing.length) return false;
  writeExternalWorkspaces(next);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`sanctuary-ext-auth-${id}`);
    }
  } catch {}
  return true;
}

export function migrateLegacyRuntimeUplinkIfNeeded(
  hasCompiledForkBundle: boolean
): ExternalWorkspaceRecord | null {
  if (hasCompiledForkBundle) return null;
  try {
    if (typeof localStorage === "undefined") return null;
    const legacyBundle = String(localStorage.getItem(LEGACY_RUNTIME_UPLINK_KEY) || "").trim();
    if (!legacyBundle) return null;
    const migrated = upsertExternalWorkspaceFromBundle(legacyBundle);
    localStorage.removeItem(LEGACY_RUNTIME_UPLINK_KEY);
    return migrated;
  } catch {
    return null;
  }
}

export const LOCAL_SANDBOX_WORKSPACES_KEY = "sanctuary_local_sandbox_workspaces_v1";

export interface LocalSandboxWorkspaceRecord {
  id: string;
  name: string;
  schema_id: string;
  preset_id: string;
  icon: string;
  supabase_url: "";
  supabase_anon_key: "";
  is_local_sandbox: true;
  has_custom_schema?: boolean;
  sample_files_dir?: string;
  mock_rig_root?: string;
  added_at: string;
}

export function isLocalSandboxWorkspace(wsOrId: any): boolean {
  if (typeof wsOrId === "string") {
    return wsOrId.trim().toLowerCase().startsWith("sandbox_");
  }
  if (!wsOrId || typeof wsOrId !== "object") return false;
  return (
    wsOrId.is_local_sandbox === true ||
    String(wsOrId.id || "").trim().toLowerCase().startsWith("sandbox_")
  );
}

function writeLocalSandboxWorkspaces(records: LocalSandboxWorkspaceRecord[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LOCAL_SANDBOX_WORKSPACES_KEY, JSON.stringify(records));
  } catch {}
}

export function listLocalSandboxWorkspaces(): LocalSandboxWorkspaceRecord[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(LOCAL_SANDBOX_WORKSPACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item: any): item is LocalSandboxWorkspaceRecord =>
        Boolean(item) &&
        typeof item.id === "string" &&
        item.id.startsWith("sandbox_") &&
        item.is_local_sandbox === true
    );
  } catch {
    return [];
  }
}

export function upsertLocalSandboxWorkspace(params: {
  presetId: string;
  displayName?: string;
  basePresetSchema?: Record<string, any>;
  customSchemaJson?: string;
  explicitId?: string;
  sampleFilesDir?: string;
  mockRigRoot?: string;
}): LocalSandboxWorkspaceRecord {
  let parsedCustom: Record<string, any> | null = null;
  if (params.customSchemaJson && params.customSchemaJson.trim()) {
    const obj = JSON.parse(params.customSchemaJson);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      throw new Error("Master Schema JSON must be a JSON object.");
    }
    parsedCustom = obj;
  }

  const cleanPreset =
    String(params.presetId || "universal")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, "") || "universal";

  const rawSlugSource =
    params.explicitId ||
    (parsedCustom?.id ? `custom_${parsedCustom.id}` : cleanPreset);
  const cleanSlug =
    String(rawSlugSource)
      .trim()
      .toLowerCase()
      .replace(/^sandbox_/, "")
      .replace(/[^a-z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "universal";
  const id = `sandbox_${cleanSlug}`;
  const schemaId = parsedCustom
    ? id
    : String(params.basePresetSchema?.game_id || params.basePresetSchema?.id || cleanPreset);
  const resolvedName =
    String(
      params.displayName ||
        parsedCustom?.display_name ||
        parsedCustom?.name ||
        params.basePresetSchema?.display_name ||
        cleanSlug
    ).trim() || "Offline Sandbox";

  const schemaPayload = JSON.parse(
    JSON.stringify(parsedCustom || params.basePresetSchema || { id, game_id: schemaId })
  );
  schemaPayload.id = schemaId;
  schemaPayload.game_id = schemaPayload.game_id || schemaId;
  schemaPayload.display_name = resolvedName;

  try {
    if (typeof localStorage !== "undefined") {
      const serialized = JSON.stringify(schemaPayload);
      localStorage.setItem(`sanctuary_master_schema_${id}`, serialized);
      localStorage.setItem(`sanctuary_master_schema_${schemaId}`, serialized);
    }
  } catch {}

  const existing = listLocalSandboxWorkspaces();
  const prev = existing.find((w) => w.id === id);
  const record: LocalSandboxWorkspaceRecord = {
    id,
    name: resolvedName,
    schema_id: schemaId,
    preset_id: cleanPreset,
    icon: "science",
    supabase_url: "",
    supabase_anon_key: "",
    is_local_sandbox: true,
    has_custom_schema: Boolean(parsedCustom),
    ...(params.sampleFilesDir || prev?.sample_files_dir
      ? { sample_files_dir: params.sampleFilesDir || prev?.sample_files_dir }
      : {}),
    ...(params.mockRigRoot || prev?.mock_rig_root
      ? { mock_rig_root: params.mockRigRoot || prev?.mock_rig_root }
      : {}),
    added_at: prev?.added_at || new Date().toISOString(),
  };

  writeLocalSandboxWorkspaces([record, ...existing.filter((w) => w.id !== id)]);
  return record;
}

export function removeLocalSandboxWorkspace(id: string): boolean {
  const target = String(id || "").trim().toLowerCase();
  if (!target) return false;
  const existing = listLocalSandboxWorkspaces();
  const next = existing.filter((w) => w.id.toLowerCase() !== target);
  if (next.length === existing.length) return false;
  writeLocalSandboxWorkspaces(next);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`sanctuary_master_schema_${target}`);
    }
  } catch {}
  return true;
}
