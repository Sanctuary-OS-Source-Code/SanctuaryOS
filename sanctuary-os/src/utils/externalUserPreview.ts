import { invoke } from "@tauri-apps/api/core";
import { useStore, syncGameDatabases, syncMasterSchemas } from "../store";
import { isDesktop } from "./envUtils";
import { recordWorkspaceLoaded } from "./workspacePrefs";
import { isPlaceholderWorkspaceKey } from "./workspaceConfigMatch";
import {
  buildPublicSpokeUplinkBundle,
  findExternalWorkspace,
  listExternalWorkspaces,
  removeExternalWorkspace,
  upsertExternalWorkspaceFromBundle,
  type ExternalWorkspaceRecord,
} from "./externalWorkspaces";

export const RETURN_TO_KEEPER_PARTNER_APP_KEY =
  "sanctuary_return_keeper_partner_app_ticket";

export function getActiveUserOnlyPreviewWorkspace(
  activeWorkspaceId?: string | null
): ExternalWorkspaceRecord | null {
  const wsId = String(
    activeWorkspaceId ?? useStore.getState().activeWorkspaceId ?? ""
  ).trim();
  if (!wsId) return null;
  const found = findExternalWorkspace(wsId);
  if (found?.enforce_user_only === true) {
    return found;
  }
  return null;
}

export async function mountApplyingSpokeExternalUserPreview(params: {
  ticketId?: string;
  gameTitle: string;
  schemaId?: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  uplinkBundle?: string;
}): Promise<ExternalWorkspaceRecord> {
  const cleanUrl = String(params.supabaseUrl || "").trim().replace(/\/+$/, "");
  const cleanAnon = String(params.supabaseAnonKey || "").trim();
  const cleanSchema =
    String(params.schemaId || "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]+/g, "") ||
    String(params.gameTitle || "SPOKE")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 24) ||
    "SPOKE";

  const bundle =
    params.uplinkBundle && /^sanctuary-uplink:\/\//i.test(params.uplinkBundle.trim())
      ? params.uplinkBundle.trim()
      : buildPublicSpokeUplinkBundle({
          name: params.gameTitle || cleanSchema,
          schemaId: cleanSchema,
          supabaseUrl: cleanUrl,
          supabaseAnonKey: cleanAnon,
        });

  const st = useStore.getState();
  const prevWsId =
    st.activeWorkspaceId && !String(st.activeWorkspaceId).toLowerCase().startsWith("ext_")
      ? String(st.activeWorkspaceId)
      : undefined;

  const created = upsertExternalWorkspaceFromBundle(bundle, {
    confirmProvenance: true,
    enforceUserOnly: true,
    onboardingPreviewTicketId: params.ticketId ? String(params.ticketId) : undefined,
    onboardingPreviewGameTitle: params.gameTitle || cleanSchema,
    previousWorkspaceId: prevWsId,
  });

  if (!created) {
    throw new Error("Invalid Spoke public coordinates for external user preview.");
  }

  // Clear any cached external auth session on this preview ID so connection starts strictly unprivileged
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(`sanctuary-ext-auth-${created.id}`);
    }
  } catch {}

  await syncGameDatabases();
  recordWorkspaceLoaded(created);
  try {
    localStorage.setItem("sanctuary_last_active_workspace", created.id);
  } catch {}

  if (isDesktop()) {
    try {
      const globalConfig: any = await invoke("get_global_config");
      const list = Array.isArray(globalConfig.workspaces) ? globalConfig.workspaces : [];
      let existing = list.find(
        (w: any) => String(w?.id || "").trim().toLowerCase() === created.id.toLowerCase()
      );
      if (!existing) {
        const masterVault = globalConfig.vault_path || "";
        const sep = masterVault.includes("/") ? "/" : "\\";
        existing = {
          id: created.id,
          name: created.name || created.schema_id,
          schema_id: created.schema_id,
          live_path: "",
          mods_path: "",
          vault_path: masterVault ? `${masterVault}${sep}${created.id}` : "",
          master_vault_path: masterVault || "",
          supabase_url: created.supabase_url,
          supabase_anon_key: created.supabase_anon_key,
          is_external_spoke: true,
          enforce_user_only: true,
        };
        list.push(existing);
      }
      globalConfig.workspaces = list;
      globalConfig.active_workspace_id = created.id;
      await invoke("save_coordinates", { config: globalConfig });
    } catch {}
  }

  const storeNow = useStore.getState();
  storeNow.hydrateWorkspaceState(created.id);
  storeNow.setOsRole("citizen");
  storeNow.setUserRole("citizen");
  storeNow.setUserRoleScopes(null);
  storeNow.setActiveWorkspaceId(created.id);
  storeNow.setPendingWorkspaceSetupId(null);
  storeNow.setIsConfigured(true);
  storeNow.setView("dashboard");

  if (created.schema_id && !isPlaceholderWorkspaceKey(created.schema_id)) {
    syncMasterSchemas(created.schema_id).catch(() => {});
  }

  if (isDesktop()) {
    setTimeout(() => window.location.reload(), 40);
  } else {
    setTimeout(() => {
      window.location.href = "/" + created.id;
    }, 40);
  }

  return created;
}

export async function exitApplyingSpokeExternalUserPreview(
  extWorkspaceId?: string | null
): Promise<void> {
  const st = useStore.getState();
  const targetId = String(extWorkspaceId || st.activeWorkspaceId || "").trim();
  const extRec =
    findExternalWorkspace(targetId) ||
    listExternalWorkspaces().find((w) => w.enforce_user_only === true) ||
    null;

  const returnTicketId = extRec?.onboarding_preview_ticket_id || "OPEN_TAB";
  const fallbackWs =
    extRec?.previous_workspace_id ||
    (st.workspaces || []).find(
      (w: any) =>
        !w?.is_external_spoke &&
        !String(w?.id || "").toLowerCase().startsWith("ext_") &&
        !isPlaceholderWorkspaceKey(w?.id)
    )?.id ||
    "default_workspace";

  try {
    sessionStorage.setItem(RETURN_TO_KEEPER_PARTNER_APP_KEY, returnTicketId);
  } catch {}

  if (extRec?.id) {
    removeExternalWorkspace(extRec.id);
  }

  if (isDesktop()) {
    try {
      const globalConfig: any = await invoke("get_global_config");
      if (Array.isArray(globalConfig.workspaces) && extRec?.id) {
        globalConfig.workspaces = globalConfig.workspaces.filter(
          (w: any) =>
            String(w?.id || "").trim().toLowerCase() !== extRec.id.toLowerCase()
        );
      }
      globalConfig.active_workspace_id = fallbackWs;
      await invoke("save_coordinates", { config: globalConfig });
    } catch {}
  }

  try {
    localStorage.setItem("sanctuary_last_active_workspace", fallbackWs);
  } catch {}

  await syncGameDatabases();
  st.setActiveWorkspaceId(fallbackWs);
  st.setKeepersActiveTab?.("partner_apps");
  st.setView("KeepersCore");

  if (isDesktop()) {
    setTimeout(() => window.location.reload(), 40);
  } else {
    setTimeout(() => {
      window.location.href = "/";
    }, 40);
  }
}
