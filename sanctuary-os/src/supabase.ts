import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { useStore } from "./store";
import { fnv1aHashHex } from "./lib/cryptoUtils";
import { createQuotaResilientAuthStorage } from "./utils/authStorage";
import { isDesktop } from "./utils/envUtils";
import { isRootDomain } from "./utils/routingUtils";
import {
    ExternalWorkspaceRecord,
    findExternalWorkspace,
    migrateLegacyRuntimeUplinkIfNeeded,
} from "./utils/externalWorkspaces";

export interface SanctuaryForkOverlay {
    uplinkBundle?: string;
    mode?: "hub_and_spoke" | "standalone";
    supabaseUrl?: string;
    supabaseAnonKey?: string;
    standaloneWorkspace?: {
        id?: string;
        name?: string;
        schema_id?: string;
        icon?: string;
    };
    branding?: {
        appTitle?: string;
        orgName?: string;
        logoUrl?: string;
        supportEmail?: string;
        githubReleaseRepo?: string;
        webauthnRpId?: string;
        subtitles?: string[];
    };
    tauri?: {
        identifier?: string;
        productName?: string;
        updaterPubkey?: string;
    };
}

declare const __SANCTUARY_FORK_CONFIG__: SanctuaryForkOverlay | null | undefined;

export function getCompiledForkOverlay(): SanctuaryForkOverlay | null {
    try {
        if (
            typeof __SANCTUARY_FORK_CONFIG__ !== "undefined" &&
            __SANCTUARY_FORK_CONFIG__ &&
            typeof __SANCTUARY_FORK_CONFIG__ === "object"
        ) {
            return __SANCTUARY_FORK_CONFIG__;
        }
    } catch {}
    return null;
}

const DEFAULT_BRAND_SUBTITLES = [
    "Advice Never Dictate",
    "Verify Everything",
    "Control Your Code",
    "Own Your Mod List",
    "Respect Creators",
    "Community Driven",
    "Cloud Not Required",
    "Your Personal Co-Pilot",
    "Update Not Required",
    "Yeeting Conflicts Since '26",
    "King Notepad++ Dethroned",
    "No Black Boxes",
    "Private By Design",
];

function buildBaseSanctuaryConfig(forkOverlay?: SanctuaryForkOverlay | null) {
    const env = (import.meta as any).env || {};
    const fork = forkOverlay && typeof forkOverlay === "object" ? forkOverlay : null;
    const forkBranding = fork?.branding && typeof fork.branding === "object" ? fork.branding : {};
    const forkWs = fork?.standaloneWorkspace && typeof fork.standaloneWorkspace === "object" ? fork.standaloneWorkspace : {};

    const uplinkBundle = String(env.VITE_SANCTUARY_UPLINK_BUNDLE || fork?.uplinkBundle || "").trim();
    const mode = (String(env.VITE_SANCTUARY_MODE || fork?.mode || "hub_and_spoke").trim() || "hub_and_spoke") as
        | "hub_and_spoke"
        | "standalone";
    const isStandaloneLike = mode === "standalone" || /^sanctuary-uplink:\/\//i.test(uplinkBundle);

    const supabaseUrl =
        env.VITE_SUPABASE_PRIVACY_RELAY_URL ||
        env.VITE_SUPABASE_URL ||
        env.VITE_SPOKE_SUPABASE_URL ||
        fork?.supabaseUrl ||
        "https://tpsbtaqxlczrysqqmanp.supabase.co";
    const supabaseAnonKey =
        env.VITE_SUPABASE_ANON_KEY ||
        env.VITE_SPOKE_SUPABASE_ANON_KEY ||
        fork?.supabaseAnonKey ||
        "sb_publishable_UfZsGP0-5CvUlFOXpLJXaw_eCqQoKaC";

    const explicitRpId = String(env.VITE_WEBAUTHN_RP_ID || forkBranding.webauthnRpId || "").trim();
    const webauthnRpId =
        explicitRpId ||
        (isStandaloneLike && typeof window !== "undefined" && window.location?.hostname
            ? window.location.hostname
            : "sanctuaryos.net");

    return {
        /**
         * QUICK FORK OPTION A — Run `npm run fork:configure -- --uplink SANCTUARY-UPLINK://...`
         * or set VITE_SANCTUARY_UPLINK_BUNDLE. Generates untracked-conflict `sanctuary.fork.json`.
         */
        uplinkBundle,
        /**
         * QUICK FORK OPTION B — Manual / Fork Overlay Configuration
         * - "hub_and_spoke": Official multi-game network (Core OS Hub DB + Community Spoke DBs via game-gateway).
         * - "standalone":    Single-database community fork! Uses your single Spoke DB (schema.sql).
         */
        mode,
        supabaseUrl,
        supabaseAnonKey,
        standaloneWorkspace: {
            id: env.VITE_STANDALONE_WORKSPACE_ID || env.VITE_SPOKE_ID || forkWs.id || "standalone",
            name: env.VITE_STANDALONE_WORKSPACE_NAME || forkWs.name || "Community Workspace",
            schema_id: env.VITE_STANDALONE_SCHEMA_ID || forkWs.schema_id || "universal",
            icon: env.VITE_STANDALONE_ICON || forkWs.icon || "sports_esports",
        },
        branding: {
            appTitle: env.VITE_APP_TITLE || forkBranding.appTitle || "Sanctuary OS",
            orgName: env.VITE_ORG_NAME || forkBranding.orgName || "Sanctuary Foundry",
            logoUrl: env.VITE_LOGO_URL || forkBranding.logoUrl || "/icon.png",
            supportEmail: env.VITE_SUPPORT_EMAIL || forkBranding.supportEmail || "support@sanctuaryos.net",
            githubReleaseRepo: env.VITE_GITHUB_RELEASE_REPO || forkBranding.githubReleaseRepo || "",
            webauthnRpId,
            subtitles:
                Array.isArray(forkBranding.subtitles) && forkBranding.subtitles.length > 0
                    ? forkBranding.subtitles.map((s) => String(s || "").trim()).filter(Boolean)
                    : [...DEFAULT_BRAND_SUBTITLES],
        },
    };
}

// ============================================================================
// SANCTUARY OS — FORK & NETWORK CONFIGURATION (RESOLVED ENV > FORK > DEFAULTS)
// ============================================================================
export const SANCTUARY_CONFIG = buildBaseSanctuaryConfig(getCompiledForkOverlay());
// ============================================================================

export function getConfiguredUpdaterPubkey(forkOverride?: SanctuaryForkOverlay | null): string {
    const activeFork = forkOverride !== undefined ? forkOverride : getCompiledForkOverlay();
    return String(
        (import.meta as any).env?.VITE_TAURI_UPDATER_PUBKEY ||
        activeFork?.tauri?.updaterPubkey ||
        ""
    ).trim();
}

export const SANCTUARY_RUNTIME_UPLINK_KEY = "sanctuary_runtime_uplink_bundle";

export function getRuntimeUplinkBundle(): string {
    try {
        return typeof localStorage !== "undefined"
            ? String(localStorage.getItem(SANCTUARY_RUNTIME_UPLINK_KEY) || "").trim()
            : "";
    } catch {
        return "";
    }
}

export function parseUplinkBundle(rawBundle: string): any | null {
    const clean = String(rawBundle || "").trim();
    if (!/^sanctuary-uplink:\/\//i.test(clean)) return null;
    try {
        const rawToken = clean.replace(/^sanctuary-uplink:\/\//i, "").trim();
        const b64 = rawToken.replace(/-/g, "+").replace(/_/g, "/");
        const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
        const parsed = JSON.parse(atob(padded));
        if (parsed && typeof parsed.supabase_url === "string" && typeof parsed.supabase_anon_key === "string") {
            const cleanUrl = parsed.supabase_url.trim().replace(/\/+$/, "");
            const cleanKey = parsed.supabase_anon_key.trim();
            const isAllowedUrl =
                /^https:\/\/[^/\s]+/i.test(cleanUrl) ||
                /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(cleanUrl);
            if (!cleanUrl || !cleanKey || !isAllowedUrl) {
                return null;
            }
            return {
                ...parsed,
                supabase_url: cleanUrl,
                supabase_anon_key: cleanKey,
            };
        }
    } catch {}
    return null;
}

export function setRuntimeUplinkBundle(rawBundle: string | null): boolean {
    try {
        if (typeof localStorage === "undefined") return false;
        const clean = String(rawBundle || "").trim();
        if (!clean) {
            localStorage.removeItem(SANCTUARY_RUNTIME_UPLINK_KEY);
            return true;
        }
        if (!parseUplinkBundle(clean)) return false;
        localStorage.setItem(SANCTUARY_RUNTIME_UPLINK_KEY, clean);
        return true;
    } catch {
        return false;
    }
}

export function resolveSanctuaryConfig(
    bundleOverride?: string,
    forkOverride?: SanctuaryForkOverlay | null,
) {
    const activeFork = forkOverride !== undefined ? forkOverride : getCompiledForkOverlay();
    if (bundleOverride === undefined) {
        migrateLegacyRuntimeUplinkIfNeeded(Boolean(activeFork?.uplinkBundle));
    }
    const baseCfg = forkOverride !== undefined ? buildBaseSanctuaryConfig(activeFork) : SANCTUARY_CONFIG;
    const runtimeBundle = bundleOverride === undefined ? getRuntimeUplinkBundle() : "";
    const bundle = (bundleOverride ?? (runtimeBundle || baseCfg.uplinkBundle || "")).trim();
    const defaultBranding = baseCfg.branding;
    if (/^sanctuary-uplink:\/\//i.test(bundle)) {
        try {
            const parsed = parseUplinkBundle(bundle);
            if (parsed?.supabase_url && parsed?.supabase_anon_key) {
                const schemaId = (parsed.schema_id || baseCfg.standaloneWorkspace.schema_id || "universal").trim();
                const parsedBranding = parsed.branding && typeof parsed.branding === "object" ? parsed.branding : {};
                return {
                    mode: "standalone" as const,
                    supabaseUrl: parsed.supabase_url.trim(),
                    supabaseAnonKey: parsed.supabase_anon_key.trim(),
                    standaloneWorkspace: {
                        id: schemaId,
                        name: (parsed.name || baseCfg.standaloneWorkspace.name || schemaId).trim(),
                        schema_id: schemaId,
                        icon: (parsed.icon || baseCfg.standaloneWorkspace.icon || "sports_esports").trim(),
                    },
                    branding: {
                        appTitle: String(parsedBranding.appTitle || defaultBranding.appTitle).trim() || "Sanctuary OS",
                        orgName: String(parsedBranding.orgName || defaultBranding.orgName).trim() || "Sanctuary Foundry",
                        logoUrl: String(parsedBranding.logoUrl || defaultBranding.logoUrl).trim() || "/icon.png",
                        supportEmail: String(parsedBranding.supportEmail || defaultBranding.supportEmail).trim() || "support@sanctuaryos.net",
                        githubReleaseRepo: String(parsedBranding.githubReleaseRepo || defaultBranding.githubReleaseRepo || "").trim(),
                        webauthnRpId:
                            String(
                                parsedBranding.webauthnRpId ||
                                (import.meta as any).env?.VITE_WEBAUTHN_RP_ID ||
                                activeFork?.branding?.webauthnRpId ||
                                ""
                            ).trim() ||
                            (typeof window !== "undefined" && window.location?.hostname
                                ? window.location.hostname
                                : "sanctuaryos.net"),
                        subtitles: Array.isArray(parsedBranding.subtitles) && parsedBranding.subtitles.length > 0
                            ? parsedBranding.subtitles.map((s: any) => String(s || "").trim()).filter(Boolean)
                            : [...defaultBranding.subtitles],
                    },
                };
            }
        } catch (err) {
            console.error("Failed to parse SANCTUARY-UPLINK:// bundle in SANCTUARY_CONFIG:", err);
        }
    }
    return {
        mode: baseCfg.mode,
        supabaseUrl: baseCfg.supabaseUrl.trim(),
        supabaseAnonKey: baseCfg.supabaseAnonKey.trim(),
        standaloneWorkspace: baseCfg.standaloneWorkspace,
        branding: defaultBranding,
    };
}

export const RESOLVED_SANCTUARY_CONFIG = resolveSanctuaryConfig();
export const isStandaloneFork = RESOLVED_SANCTUARY_CONFIG.mode === "standalone";

export function getBrandConfig() {
    return RESOLVED_SANCTUARY_CONFIG.branding;
}

export function getReleaseRepoSlug(): string {
    const explicit = String(RESOLVED_SANCTUARY_CONFIG.branding.githubReleaseRepo || "").trim().replace(/^\/+|\/+$/g, "");
    if (explicit && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(explicit)) {
        return explicit;
    }
    return isStandaloneFork ? "" : "Sanctuary-OS-Source-Code/SanctuaryOS";
}

export function getReleaseBaseUrl(): string {
    const slug = getReleaseRepoSlug();
    return slug ? `https://github.com/${slug}/releases` : "";
}

export function getReleaseApiBaseUrl(): string {
    const slug = getReleaseRepoSlug();
    return slug ? `https://api.github.com/repos/${slug}/releases` : "";
}

// Main Core OS Database Credentials (or Standalone Spoke Credentials when isStandaloneFork === true)
const authUrl = RESOLVED_SANCTUARY_CONFIG.supabaseUrl;
const authKey = RESOLVED_SANCTUARY_CONFIG.supabaseAnonKey;

export const sanctuaryAuthStorage = createQuotaResilientAuthStorage();

let hubAuthDegradedState = false;

export function isHubAuthDegraded(): boolean {
    if (isStandaloneFork || isActiveWorkspaceExternalStandalone()) return false;
    return hubAuthDegradedState;
}

export function setHubAuthDegraded(degraded: boolean): void {
    const next = Boolean(degraded) && !isStandaloneFork;
    if (hubAuthDegradedState === next) return;
    hubAuthDegradedState = next;
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(
            new CustomEvent("sanctuary-hub-health-changed", {
                detail: { degraded: next },
            })
        );
    }
}

export function isHubNetworkOrGatewayOutageError(err: any): boolean {
    if (!err) return false;
    const status = Number(err?.status ?? err?.statusCode ?? 0);
    if (status === 408 || status === 429 || (status >= 500 && status <= 599)) {
        return true;
    }
    const msg = String(err?.message || err?.details || err || "").toLowerCase();
    return (
        msg.includes("failed to fetch") ||
        msg.includes("networkerror") ||
        msg.includes("network request failed") ||
        msg.includes("load failed") ||
        msg.includes("timeout") ||
        msg.includes("timed out") ||
        msg.includes("aborted") ||
        msg.includes("econnrefused") ||
        msg.includes("enotfound") ||
        msg.includes("502") ||
        msg.includes("503") ||
        msg.includes("504") ||
        msg.includes("edge function returned a non-2xx")
    );
}

/**
 * Restores locally persisted session metadata strictly for degraded read-only / local-keyring /
 * Spoke Relink Token continuity when Keepers Core Auth is unreachable while the user is online.
 * Never bypasses server JWT verification on mutations or FIDO2 step-up on Elevated Hubs.
 */
export function readCachedHubSessionForDegradedContinuity(): any | null {
    if (typeof localStorage !== "undefined" && localStorage.getItem("sanctuary_blacklisted") === "true") {
        return null;
    }
    try {
        const raw =
            sanctuaryAuthStorage.getItem("sanctuary-os-auth-token") ||
            (typeof localStorage !== "undefined" ? localStorage.getItem("sanctuary-os-auth-token") : null);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        const candidate = parsed?.currentSession || parsed?.session || parsed;
        if (candidate && typeof candidate === "object" && candidate.user?.id) {
            return {
                ...candidate,
                __degraded_offline_continuity: true,
            };
        }
    } catch {}
    return null;
}

/**
 * Privacy-hardened fetch & client headers for all Supabase clients:
 * - Forces `referrerPolicy: "no-referrer"` and empty `referrer` so local/web origin URLs are never logged in API Gateway headers.
 * - Neutralizes `x-client-info` so runtime/SDK version fingerprints are not broadcast.
 */
export const sanctuaryPrivacyFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
    headers.set("x-client-info", "sanctuary");
    return fetch(input, {
        ...init,
        headers,
        referrer: "",
        referrerPolicy: "no-referrer",
    });
};

export const SANCTUARY_SUPABASE_GLOBAL_OPTIONS = {
    headers: {
        "x-client-info": "sanctuary",
    },
    fetch: sanctuaryPrivacyFetch,
};

const rawAuthClient = createClient(authUrl, authKey, {
    auth: {
        storageKey: "sanctuary-os-auth-token",
        storage: sanctuaryAuthStorage,
    },
    global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
});

/**
 * Zero-JWT anonymous Hub client for public reads (e.g., PipelineConfig, release metadata,
 * monthly server-goal summaries) so Supabase API Gateway logs cannot tag public polls with a user UUID.
 */
const rawPublicHubClient = createClient(authUrl, authKey, {
    auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: "sanctuary-public-hub-anon",
    },
    global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
});

const createStaticPostgrestBuilder = (staticData: any = [], countOverride?: number) => {
    const resolvedCount = typeof countOverride === "number" ? countOverride : (Array.isArray(staticData) ? staticData.length : 0);
    const response = { data: staticData, error: null, count: resolvedCount, status: 200, statusText: 'OK' };
    const builder: any = Promise.resolve(response);
    builder.select = () => builder;
    builder.insert = () => builder;
    builder.upsert = () => builder;
    builder.update = () => builder;
    builder.delete = () => builder;
    builder.eq = () => builder;
    builder.neq = () => builder;
    builder.gt = () => builder;
    builder.lt = () => builder;
    builder.gte = () => builder;
    builder.lte = () => builder;
    builder.like = () => builder;
    builder.ilike = () => builder;
    builder.is = () => builder;
    builder.in = () => builder;
    builder.contains = () => builder;
    builder.containedBy = () => builder;
    builder.rangeGt = () => builder;
    builder.rangeGte = () => builder;
    builder.rangeLt = () => builder;
    builder.rangeLte = () => builder;
    builder.rangeAdjacent = () => builder;
    builder.overlaps = () => builder;
    builder.textSearch = () => builder;
    builder.match = () => builder;
    builder.not = () => builder;
    builder.or = () => builder;
    builder.filter = () => builder;
    builder.order = () => builder;
    builder.limit = () => builder;
    builder.range = () => builder;
    builder.abortSignal = () => builder;
    builder.single = () => Promise.resolve({
        data: Array.isArray(staticData) ? (staticData[0] ?? null) : staticData,
        error: null,
        count: resolvedCount,
        status: 200,
        statusText: 'OK'
    });
    builder.maybeSingle = () => Promise.resolve({
        data: Array.isArray(staticData) ? (staticData[0] ?? null) : staticData,
        error: null,
        count: resolvedCount,
        status: 200,
        statusText: 'OK'
    });
    builder.csv = () => builder;
    builder.then = (onfulfilled: any, onrejected?: any) => Promise.resolve(response).then(onfulfilled, onrejected);
    builder.catch = (onrejected: any) => Promise.resolve(response).catch(onrejected);
    builder.finally = (onfinally: any) => Promise.resolve(response).finally(onfinally);
    return builder;
};

const createMockPostgrestBuilder = () => createStaticPostgrestBuilder([], 0);

export function hasActiveGameDatabase(): boolean {
    if (isStandaloneFork) return true;
    return getActiveGameClient() !== null;
}

function getStandaloneWorkspaceRow() {
    const ws = RESOLVED_SANCTUARY_CONFIG.standaloneWorkspace;
    return {
        id: ws.id,
        name: ws.name,
        schema_id: ws.schema_id,
        supabase_url: authUrl,
        supabase_anon_key: authKey,
        icon: ws.icon || "sports_esports",
        is_active: true,
        created_at: new Date().toISOString(),
    };
}

// 1. Export the persistent Auth Client (with automatic Standalone table mapping when in "standalone" fork mode)
export const supabaseAuth: SupabaseClient = new Proxy(rawAuthClient, {
    get(target, prop) {
        if (isStandaloneFork && prop === 'from') {
            return (table: string) => {
                if (table === 'sanctuary_games') {
                    return createStaticPostgrestBuilder([getStandaloneWorkspaceRow()]);
                }
                if (table === 'keeper_heuristic_signatures') {
                    // In standalone mode, Spoke `heuristic_signatures` is already queried in parallel
                    return createStaticPostgrestBuilder([], 0);
                }
                if (table === 'keeper_system_broadcasts') {
                    return target.from('system_broadcasts');
                }
                if (table === 'keeper_dispatch_poll_votes') {
                    return target.from('dispatch_poll_votes');
                }
                if (table === 'keeper_tickets') {
                    return target.from('sanctuary_tickets');
                }
                if (table === 'keeper_support_categories') {
                    return target.from('sanctuary_support_categories');
                }
                return target.from(table);
            };
        }
        const value = (target as any)[prop];
        return typeof value === 'function' ? value.bind(target) : value;
    }
});

export const supabasePublicHub: SupabaseClient = new Proxy(rawPublicHubClient, {
    get(target, prop) {
        if (isStandaloneFork && prop === 'from') {
            return (table: string) => {
                if (table === 'sanctuary_games') {
                    return createStaticPostgrestBuilder([getStandaloneWorkspaceRow()]);
                }
                if (table === 'keeper_system_broadcasts') {
                    return target.from('system_broadcasts');
                }
                return target.from(table);
            };
        }
        const value = (target as any)[prop];
        return typeof value === 'function' ? value.bind(target) : value;
    }
});

// Dynamic Game Client variables
let currentGameClient: SupabaseClient | null = null;
let currentGameId = "";
let currentToken = "";
let currentSpokeUrl = "";
let currentSpokeKey = "";
const spokeClientCache = new Map<string, SupabaseClient>();

const PLACEHOLDER_WORKSPACE_IDS = new Set([
    "",
    "default",
    "default_schema",
    "default_workspace",
    "web",
]);

const externalSpokeClientCache = new Map<string, SupabaseClient>();

export function getExternalSpokeClient(extWs: {
    id: string;
    supabase_url: string;
    supabase_anon_key: string;
}): SupabaseClient {
    const cleanUrl = String(extWs.supabase_url || "").trim().replace(/\/+$/, "");
    const cleanKey = String(extWs.supabase_anon_key || "").trim();
    const cacheKey = `${extWs.id}::${cleanUrl}::${cleanKey}`;
    const existing = externalSpokeClientCache.get(cacheKey);
    if (existing) return existing;

    const client = createClient(cleanUrl, cleanKey, {
        auth: {
            storageKey: `sanctuary-ext-auth-${extWs.id}`,
            storage: sanctuaryAuthStorage,
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
        },
        global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
    });
    externalSpokeClientCache.set(cacheKey, client);
    return client;
}

export function getActiveExternalWorkspace(): ExternalWorkspaceRecord | null {
    if (isStandaloneFork) return null;
    try {
        const state = useStore.getState();
        if (
            (!isDesktop() && isRootDomain()) ||
            state?.view === "landing" ||
            state?.view === "KeepersCore"
        ) {
            return null;
        }
        const activeWsId =
            state.activeWorkspaceId ||
            (typeof localStorage !== "undefined"
                ? localStorage.getItem("sanctuary_active_workspace") || ""
                : "");
        if (!activeWsId || activeWsId === "default_workspace") return null;

        const workspaces = state.workspaces || [];
        const activeWs = findWorkspaceByIdentifier(workspaces, activeWsId);
        if (activeWs?.is_external_spoke === true && hasValidSpokeHttpUrl(activeWs)) {
            return activeWs as ExternalWorkspaceRecord;
        }
        const registered = findExternalWorkspace(activeWsId);
        if (registered && hasValidSpokeHttpUrl(registered)) {
            return registered;
        }
    } catch {}
    return null;
}

export function isActiveWorkspaceExternalStandalone(): boolean {
    return !isStandaloneFork && Boolean(getActiveExternalWorkspace());
}

export function isStandaloneOrExternalActive(): boolean {
    return isStandaloneFork || isActiveWorkspaceExternalStandalone();
}

export function getActiveAuthClient(): SupabaseClient {
    const extWs = getActiveExternalWorkspace();
    if (extWs) return getExternalSpokeClient(extWs);
    return supabaseAuth;
}

export function findWorkspaceByIdentifier(
    workspaces: any[] | null | undefined,
    rawId?: string | null,
): any | undefined {
    const clean = String(rawId || "").trim().toLowerCase();
    if (!clean || PLACEHOLDER_WORKSPACE_IDS.has(clean) || !Array.isArray(workspaces)) {
        return undefined;
    }
    const exactIdMatch = workspaces.find((w: any) => {
        if (!w || typeof w !== "object") return false;
        return String(w.id || "").trim().toLowerCase() === clean;
    });
    if (exactIdMatch) return exactIdMatch;
    if (clean.startsWith("ext_")) return undefined;

    return workspaces.find((w: any) => {
        if (!w || typeof w !== "object") return false;
        if (w.is_external_spoke === true || String(w.id || "").trim().toLowerCase().startsWith("ext_")) {
            return false;
        }
        return [w.id, w.schema_id, w.game_id].some((candidate) => {
            const norm = String(candidate || "").trim().toLowerCase();
            return Boolean(norm) && !PLACEHOLDER_WORKSPACE_IDS.has(norm) && norm === clean;
        });
    });
}

export function hasValidSpokeHttpUrl(ws: any): boolean {
    if (!ws || typeof ws !== "object") return false;
    const url = String(ws.supabase_url || "").trim();
    const key = String(ws.supabase_anon_key || "").trim();
    return /^https?:\/\/[^/\s]+\.[^/\s]+/i.test(url) && key.length > 0;
}

export function getActiveGameClient(): SupabaseClient {
    // In Standalone Fork Mode, the Auth DB and the Game Spoke DB are the exact same Supabase instance
    if (isStandaloneFork) {
        return rawAuthClient;
    }

    const extWs = getActiveExternalWorkspace();
    if (extWs) {
        return getExternalSpokeClient(extWs);
    }

    const state = useStore.getState();
    const activeWsId = state.activeWorkspaceId;
    const workspaces = state.workspaces || [];
    const activeWs = findWorkspaceByIdentifier(workspaces, activeWsId);
    const session = state.session;
    const token = session?.access_token || "";

    // If no workspace is active or it has no valid Spoke HTTPS endpoint, return null
    if (
        !activeWs ||
        activeWsId === 'default_workspace' ||
        !hasValidSpokeHttpUrl(activeWs)
    ) {
        return null as unknown as SupabaseClient; // Handled by proxy traps
    }

    const cleanSpokeUrl = activeWs.supabase_url.trim().replace(/\/+$/, '');
    const cleanSpokeKey = activeWs.supabase_anon_key.trim();

    // Re-instantiate or swap client whenever workspace ID, token, Spoke URL, or Spoke publishable/anon key changes
    if (
        currentGameId !== activeWs.id ||
        currentToken !== token ||
        currentSpokeUrl !== cleanSpokeUrl ||
        currentSpokeKey !== cleanSpokeKey ||
        !currentGameClient
    ) {
        currentGameId = activeWs.id;
        currentToken = token;
        currentSpokeUrl = cleanSpokeUrl;
        currentSpokeKey = cleanSpokeKey;

        // If the Spoke URL matches the Hub URL, reuse rawAuthClient so session JWTs work seamlessly
        if (cleanSpokeUrl === authUrl.trim().replace(/\/+$/, '')) {
            currentGameClient = rawAuthClient;
            return currentGameClient;
        }

        const cacheKey = `${cleanSpokeUrl}::${cleanSpokeKey}`;
        if (spokeClientCache.has(cacheKey)) {
            currentGameClient = spokeClientCache.get(cacheKey)!;
            return currentGameClient;
        }

        const clientOptions: any = {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
                detectSessionInUrl: false,
                storageKey: `sb-spoke-client-${activeWs.id}`,
            },
            global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
        };

        // In Hub-and-Spoke mode, we DO NOT inject the Hub JWT token into external Spoke clients
        // because external Spoke databases have their own JWT secrets.
        currentGameClient = createClient(cleanSpokeUrl, cleanSpokeKey, clientOptions);
        spokeClientCache.set(cacheKey, currentGameClient);
    }

    return currentGameClient as SupabaseClient;
}

const NEXUS_CATALOG_MUTATION_TABLES = new Set([
    'mods',
    'mod_versions',
    'mod_relationships',
    'collections',
    'collection_members',
    'blueprints',
    'nexus_assets',
]);

const SPOKE_PROFILE_ID_MAP_KEY = 'sanctuary_pairwise_spoke_uids_v1';
const UUID_V_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pairwiseSpokeProfileCache = new Map<string, string>();
let pairwiseCacheHydrated = false;

function hydratePairwiseSpokeProfileCache(): void {
    if (pairwiseCacheHydrated || typeof localStorage === 'undefined') return;
    pairwiseCacheHydrated = true;
    try {
        const raw = localStorage.getItem(SPOKE_PROFILE_ID_MAP_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
                if (typeof v === 'string' && UUID_V_REGEX.test(v.trim())) {
                    pairwiseSpokeProfileCache.set(String(k).toLowerCase(), v.trim().toLowerCase());
                }
            }
        }
    } catch {
        // Ignore storage read errors
    }
}

function persistPairwiseSpokeProfileCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
        const out: Record<string, string> = {};
        let count = 0;
        for (const [k, v] of pairwiseSpokeProfileCache.entries()) {
            out[k] = v;
            count += 1;
            if (count >= 256) break;
        }
        localStorage.setItem(SPOKE_PROFILE_ID_MAP_KEY, JSON.stringify(out));
    } catch {
        // Ignore quota errors
    }
}

export function recordCachedSpokeProfileId(
    hubUserId: string,
    workspaceKey: string,
    spokeProfileId: string,
    wsObj?: any
): void {
    const cleanHub = String(hubUserId || '').trim().toLowerCase();
    const cleanSpokePid = String(spokeProfileId || '').trim().toLowerCase();
    if (!UUID_V_REGEX.test(cleanHub) || !UUID_V_REGEX.test(cleanSpokePid)) return;
    hydratePairwiseSpokeProfileCache();

    const candidateWsKeys = new Set<string>();
    const addKey = (raw: unknown) => {
        const norm = String(raw || '').trim().toLowerCase();
        if (norm && !PLACEHOLDER_WORKSPACE_IDS.has(norm)) {
            candidateWsKeys.add(norm);
        }
    };
    addKey(workspaceKey);
    if (wsObj && typeof wsObj === 'object') {
        addKey(wsObj.id);
        addKey(wsObj.game_id);
        addKey(wsObj.schema_id);
        if (wsObj.supabase_url) {
            addKey(String(wsObj.supabase_url).trim().replace(/\/+$/, ''));
        }
    }
    if (candidateWsKeys.size === 0) return;

    let mutated = false;
    for (const wk of candidateWsKeys) {
        const mapKey = `${cleanHub}::${wk}`;
        if (pairwiseSpokeProfileCache.get(mapKey) !== cleanSpokePid) {
            pairwiseSpokeProfileCache.set(mapKey, cleanSpokePid);
            mutated = true;
        }
    }
    if (mutated) {
        persistPairwiseSpokeProfileCache();
    }
}

export function getCachedSpokeProfileId(
    hubUserId?: string | null,
    workspaceKey?: string | null
): string | null {
    if (isStandaloneFork || isActiveWorkspaceExternalStandalone()) {
        return hubUserId ? String(hubUserId).trim().toLowerCase() : null;
    }
    const state = useStore.getState();
    const cleanHub = String(hubUserId || state.session?.user?.id || '').trim().toLowerCase();
    if (!UUID_V_REGEX.test(cleanHub)) return null;
    hydratePairwiseSpokeProfileCache();

    const activeWsId = String(workspaceKey || state.activeWorkspaceId || '').trim();
    const activeWs = findWorkspaceByIdentifier(state.workspaces || [], activeWsId);
    const keysToTry = [
        activeWsId,
        activeWs?.id,
        activeWs?.game_id,
        activeWs?.schema_id,
        activeWs?.supabase_url ? String(activeWs.supabase_url).trim().replace(/\/+$/, '') : '',
    ]
        .map((x) => String(x || '').trim().toLowerCase())
        .filter((x) => Boolean(x) && !PLACEHOLDER_WORKSPACE_IDS.has(x));

    for (const wk of keysToTry) {
        const hit = pairwiseSpokeProfileCache.get(`${cleanHub}::${wk}`);
        if (hit) return hit;
    }
    return null;
}

const SPOKE_HANDLE_MAP_KEY = 'sanctuary_pairwise_spoke_handles_v1';
const pairwiseSpokeHandleCache = new Map<string, string>();
let pairwiseHandleCacheHydrated = false;

function hydratePairwiseSpokeHandleCache(): void {
    if (pairwiseHandleCacheHydrated || typeof localStorage === 'undefined') return;
    pairwiseHandleCacheHydrated = true;
    try {
        const raw = localStorage.getItem(SPOKE_HANDLE_MAP_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
                if (typeof v === 'string' && v.trim()) {
                    pairwiseSpokeHandleCache.set(String(k).toLowerCase(), v.trim());
                }
            }
        }
    } catch {}
}

function persistPairwiseSpokeHandleCache(): void {
    if (typeof localStorage === 'undefined') return;
    try {
        const out: Record<string, string> = {};
        let count = 0;
        for (const [k, v] of pairwiseSpokeHandleCache.entries()) {
            out[k] = v;
            count += 1;
            if (count >= 256) break;
        }
        localStorage.setItem(SPOKE_HANDLE_MAP_KEY, JSON.stringify(out));
    } catch {}
}

export function recordCachedSpokeUsername(
    hubUserId: string,
    workspaceKey: string,
    spokeUsername: string,
    wsObj?: any
): void {
    const cleanHub = String(hubUserId || '').trim().toLowerCase();
    const cleanHandle = String(spokeUsername || '').trim();
    if (!UUID_V_REGEX.test(cleanHub) || !cleanHandle) return;
    hydratePairwiseSpokeHandleCache();

    const candidateWsKeys = new Set<string>();
    const addKey = (raw: unknown) => {
        const norm = String(raw || '').trim().toLowerCase();
        if (norm && !PLACEHOLDER_WORKSPACE_IDS.has(norm)) {
            candidateWsKeys.add(norm);
        }
    };
    addKey(workspaceKey);
    if (wsObj && typeof wsObj === 'object') {
        addKey(wsObj.id);
        addKey(wsObj.game_id);
        addKey(wsObj.schema_id);
        if (wsObj.supabase_url) {
            addKey(String(wsObj.supabase_url).trim().replace(/\/+$/, ''));
        }
    }
    if (candidateWsKeys.size === 0) return;

    let mutated = false;
    for (const wk of candidateWsKeys) {
        const mapKey = `${cleanHub}::${wk}`;
        if (pairwiseSpokeHandleCache.get(mapKey) !== cleanHandle) {
            pairwiseSpokeHandleCache.set(mapKey, cleanHandle);
            mutated = true;
        }
    }
    if (mutated) persistPairwiseSpokeHandleCache();
}

export function getCachedSpokeUsername(
    hubUserId?: string | null,
    workspaceKey?: string | null
): string | null {
    const state = useStore.getState();
    const cleanHub = String(hubUserId || state.session?.user?.id || '').trim().toLowerCase();
    if (!UUID_V_REGEX.test(cleanHub)) return null;
    hydratePairwiseSpokeHandleCache();

    const activeWsId = String(workspaceKey || state.activeWorkspaceId || '').trim();
    const activeWs = findWorkspaceByIdentifier(state.workspaces || [], activeWsId);
    const keysToTry = [
        activeWsId,
        activeWs?.id,
        activeWs?.game_id,
        activeWs?.schema_id,
        activeWs?.supabase_url ? String(activeWs.supabase_url).trim().replace(/\/+$/, '') : '',
    ]
        .map((x) => String(x || '').trim().toLowerCase())
        .filter((x) => Boolean(x) && !PLACEHOLDER_WORKSPACE_IDS.has(x));

    for (const wk of keysToTry) {
        const hit = pairwiseSpokeHandleCache.get(`${cleanHub}::${wk}`);
        if (hit) return hit;
    }
    return null;
}

/**
 * Returns a Spoke-scoped display handle (cached Spoke Mason/profile handle or pseudonymous `Citizen_<8hex>`),
 * NEVER leaking the Citizen's Hub `session.user.user_metadata.username` or `session.user.email` onto federated Spokes.
 */
export function resolveActiveSpokeDisplayHandle(fallback = 'Citizen'): string {
    const state = useStore.getState();
    const hubUid = String(state.session?.user?.id || '').trim();
    if (isStandaloneOrExternalActive()) {
        const localCached = hubUid ? getCachedSpokeUsername(hubUid) : null;
        if (localCached) return localCached;
        const localMetaName = String(state.session?.user?.user_metadata?.username || '').trim();
        return localMetaName || fallback;
    }
    if (hubUid) {
        const cachedHandle = getCachedSpokeUsername(hubUid);
        if (cachedHandle) return cachedHandle;
        const cachedSpokePid = getCachedSpokeProfileId(hubUid);
        if (cachedSpokePid) {
            const hex = cachedSpokePid.replace(/[^a-f0-9]/gi, '').toLowerCase();
            if (hex.length >= 8) {
                return `Citizen_${hex.slice(0, 8)}`;
            }
        }
    }
    return fallback;
}

export async function fetchActiveSpokeDisplayHandle(fallback = 'Citizen'): Promise<string> {
    const state = useStore.getState();
    const hubUid = String(state.session?.user?.id || '').trim();
    const activeWsId = String(state.activeWorkspaceId || '').trim();
    if (!hubUid || !hasActiveGameDatabase()) {
        return resolveActiveSpokeDisplayHandle(fallback);
    }
    const existingCached = getCachedSpokeUsername(hubUid, activeWsId);
    if (existingCached) return existingCached;

    try {
        const { data: mRow } = await supabase
            .from('masons')
            .select('name')
            .eq('profile_id', hubUid)
            .maybeSingle();
        if (mRow?.name && String(mRow.name).trim()) {
            const cleanMason = String(mRow.name).trim();
            recordCachedSpokeUsername(hubUid, activeWsId, cleanMason);
            return cleanMason;
        }
    } catch {}

    try {
        const { data: pRow } = await supabase
            .from('profiles')
            .select('id, username')
            .eq('id', hubUid)
            .maybeSingle();
        if (pRow?.username && String(pRow.username).trim()) {
            const cleanProf = String(pRow.username).trim();
            if (pRow.id) {
                recordCachedSpokeProfileId(hubUid, activeWsId, String(pRow.id));
            }
            recordCachedSpokeUsername(hubUid, activeWsId, cleanProf);
            return cleanProf;
        }
    } catch {}

    return resolveActiveSpokeDisplayHandle(fallback);
}

export async function deriveDomainSaltedSpokeHwid(
    hwidHash: string,
    workspaceIdOverride?: string | null
): Promise<string> {
    const cleanHash = String(hwidHash || '').trim().toLowerCase();
    const state = useStore.getState();
    const rawWsId = String(
        workspaceIdOverride ||
        state.activeWorkspaceId ||
        (typeof localStorage !== 'undefined' ? localStorage.getItem('sanctuary_active_workspace') : '') ||
        'default'
    ).trim();
    const matchedWs = findWorkspaceByIdentifier(state.workspaces || [], rawWsId);
    const canonicalWsId = String(matchedWs?.id || matchedWs?.schema_id || rawWsId || 'default').trim().toLowerCase();
    const payload = new TextEncoder().encode(`sanctuary-spoke-hwid-v2:${canonicalWsId}:${cleanHash}`);
    const digest = await crypto.subtle.digest('SHA-256', payload);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
}

export async function insertSpokeDomainSaltedHardwareBan(
    hwidHash: string,
    reason: 'Nuclear Override' | 'Malware Evasion'
): Promise<void> {
    const cleanHash = String(hwidHash || '').trim().toLowerCase();
    if (!cleanHash || isStandaloneOrExternalActive() || !hasActiveGameDatabase()) return;
    try {
        const saltedSpokeHash = await deriveDomainSaltedSpokeHwid(cleanHash);
        const router = createSpokeGatewayQuery('hardware_bans', 'insert', {
            values: { hwid_hash: saltedSpokeHash, reason },
        });
        await router;
    } catch {}
}

const CLIENT_SPOKE_USER_UUID_COLUMNS = new Set([
    'user_id',
    'profile_id',
    'author_id',
    'actor_id',
    'applicant_profile_id',
    'reviewed_by',
    'resolved_by',
    'assigned_to',
    'added_by',
    'last_updated_by',
    'banned_by',
    'created_by',
    'mason_id',
    'specialist_ids',
]);

function isClientSpokeUserColumn(table: string, col: unknown): boolean {
    const cleanCol = String(col || '').trim().toLowerCase();
    if (!cleanCol) return false;
    if (cleanCol === 'id') {
        return String(table || '').trim().toLowerCase() === 'profiles';
    }
    return CLIENT_SPOKE_USER_UUID_COLUMNS.has(cleanCol);
}

function substituteHubUidWithSpokeUid(val: any, lowerHubUid: string, spokeUid: string): { next: any; touchedHubUid: boolean } {
    if (typeof val === 'string') {
        if (val.trim().toLowerCase() === lowerHubUid) {
            return { next: spokeUid, touchedHubUid: true };
        }
        return { next: val, touchedHubUid: false };
    }
    if (Array.isArray(val)) {
        let anyTouched = false;
        const mapped = val.map((item) => {
            const sub = substituteHubUidWithSpokeUid(item, lowerHubUid, spokeUid);
            if (sub.touchedHubUid) anyTouched = true;
            return sub.next;
        });
        return { next: anyTouched ? mapped : val, touchedHubUid: anyTouched };
    }
    return { next: val, touchedHubUid: false };
}

function translateSpokeRowUserColumns(table: string, values: any, hubUid: string, spokeUid: string): any {
    if (!values || typeof values !== 'object' || !hubUid || !spokeUid || hubUid === spokeUid) {
        return values;
    }
    if (Array.isArray(values)) {
        return values.map((row) => translateSpokeRowUserColumns(table, row, hubUid, spokeUid));
    }
    let mutated = false;
    const copy: Record<string, any> = { ...values };
    for (const [k, v] of Object.entries(copy)) {
        if (isClientSpokeUserColumn(table, k)) {
            const sub = substituteHubUidWithSpokeUid(v, hubUid, spokeUid);
            if (sub.touchedHubUid) {
                copy[k] = sub.next;
                mutated = true;
            }
        }
    }
    return mutated ? copy : values;
}

const STRIPPED_SPOKE_PROFILE_COLS = ['email', 'donation_credit_cents', 'total_months_unlocked', 'dev_build_until'];

function stripClientSpokeProfileDonationCols<T>(rows: T): T {
    if (!rows) return rows;
    if (Array.isArray(rows)) {
        return rows.map((r) => stripClientSpokeProfileDonationCols(r)) as unknown as T;
    }
    if (typeof rows === 'object') {
        const copy: Record<string, any> = { ...(rows as Record<string, any>) };
        for (const col of STRIPPED_SPOKE_PROFILE_COLS) {
            if (col in copy) delete copy[col];
        }
        return copy as T;
    }
    return rows;
}

let nexusMutationDispatchTimer: ReturnType<typeof setTimeout> | null = null;

function notifyNexusCatalogMutated(table?: string) {
    if (table && !NEXUS_CATALOG_MUTATION_TABLES.has(String(table).trim())) return;
    if (typeof window === 'undefined') return;
    const cache = (window as any).__sanctuaryCache;
    if (cache?.nexus) {
        cache.nexus.homeStats = null;
        cache.nexus.nexusItems = null;
        cache.nexus.recentFeed = [];
        cache.nexus.assetResultsMap = {};
        cache.nexus.lastHomeFetch = 0;
        cache.nexus.lastNexusFetch = 0;
        cache.nexus.lastAssetFetch = 0;
    }
    if (nexusMutationDispatchTimer !== null) {
        clearTimeout(nexusMutationDispatchTimer);
    }
    nexusMutationDispatchTimer = setTimeout(() => {
        nexusMutationDispatchTimer = null;
        window.dispatchEvent(new CustomEvent('sanctuary-compliance-updated'));
    }, 50);
}

/**
 * Direct Database RPC Execution for Standalone Fork Mode
 * Executes all `secure_*` operations directly against the single community Supabase database
 * so forks do NOT need a separate Hub database or the `game-gateway` Edge Function.
 */
async function executeStandaloneDirectRpc(
    fnName: string,
    args: any = {},
    targetClient: SupabaseClient = rawAuthClient
) {
    try {
        const { data: userData } = await targetClient.auth.getUser();
        const user = userData?.user;

        if (fnName === 'secure_sync_spoke_profile') {
            if (!user) return { data: null, error: null };
            Promise.resolve(targetClient.rpc('ping_spoke_autonomous_watchdog')).catch(() => { });
            const { data: existingProfile } = await targetClient
                .from('profiles')
                .select('*')
                .eq('id', user.id)
                .maybeSingle();

            if (existingProfile) {
                if (typeof args?.p_relink_commitment_hash === 'string' && /^[0-9a-f]{64}$/i.test(args.p_relink_commitment_hash)) {
                    try {
                        await targetClient.rpc('register_spoke_relink_commitment', {
                            p_commitment_hash: args.p_relink_commitment_hash.trim().toLowerCase(),
                        });
                    } catch { }
                }
                return { data: existingProfile, error: null };
            }

            // Audit #5.1: Only promote first user when zero Wayfinder or Admin accounts exist
            const { count: wfCount } = await targetClient
                .from('profiles')
                .select('*', { count: 'exact', head: true })
                .in('role', ['wayfinder', 'admin']);

            const initialRole = (wfCount === 0 || wfCount === null) ? 'wayfinder' : 'citizen';
            const username = user.user_metadata?.username || user.email?.split('@')[0] || 'Citizen';

            const { data: createdProfile, error: createError } = await targetClient
                .from('profiles')
                .upsert({
                    id: user.id,
                    username,
                    role: initialRole,
                    is_banned: false,
                    is_comm_banned: false,
                }, { onConflict: 'id' })
                .select()
                .single();

            if (typeof args?.p_relink_commitment_hash === 'string' && /^[0-9a-f]{64}$/i.test(args.p_relink_commitment_hash)) {
                try {
                    await targetClient.rpc('register_spoke_relink_commitment', {
                        p_commitment_hash: args.p_relink_commitment_hash.trim().toLowerCase(),
                    });
                } catch { }
            }

            return { data: createdProfile || { id: user.id, username, role: initialRole }, error: createError };
        }

        if (fnName === 'secure_update_spoke_profile') {
            const { data, error } = await targetClient
                .from('profiles')
                .update(args.p_updates || {})
                .eq('id', args.p_target_user_id)
                .select()
                .single();
            return { data, error };
        }

        if (fnName === 'secure_sync_hub_ban_to_spokes') {
            return { data: { success: true, mode: 'standalone' }, error: null };
        }

        if (fnName === 'secure_rotate_spoke_gateway_token') {
            const { data, error } = await targetClient.rpc('mint_spoke_gateway_token', {
                p_label: args?.p_payload?.label || 'Standalone Rotation',
                p_grace_seconds: typeof args?.p_payload?.grace_seconds === 'number' ? args.p_payload.grace_seconds : 60,
            });
            return {
                data: data
                    ? {
                        success: true,
                        credential_kind: 'spoke_gateway',
                        key_version: 'standalone',
                        key_fingerprint: (data as any).key_fingerprint || 'spk_gw_...local',
                        rotated_at: new Date().toISOString(),
                    }
                    : null,
                error,
            };
        }

        if (fnName === 'secure_get_spoke_credential_status') {
            return {
                data: {
                    has_credential: true,
                    credential_kind: 'standalone_direct',
                    key_version: 'standalone',
                    key_fingerprint: 'standalone',
                    rotated_at: null,
                },
                error: null,
            };
        }

        if (fnName === 'secure_verify_and_bootstrap_spoke') {
            const requiredTables = ['mods', 'mod_versions', 'masons', 'blueprints', 'logical_conflicts', 'profiles', 'system_broadcasts', 'dispatch_poll_votes', 'heuristic_signatures', 'known_exception_rules', 'dlc_registry', 'global_network_status', 'audit_logs'];
            const verifiedTables: string[] = [];
            const missingTables: string[] = [];
            for (const tbl of requiredTables) {
                const { error } = await targetClient.from(tbl).select('*', { count: 'exact', head: true });
                if (error && (error.code === '42P01' || error.message?.includes('does not exist'))) {
                    missingTables.push(tbl);
                } else {
                    verifiedTables.push(tbl);
                }
            }
            return {
                data: {
                    success: missingTables.length === 0,
                    verified_tables: verifiedTables,
                    missing_tables: missingTables,
                },
                error: null
            };
        }

        if (fnName === 'secure_sever_spoke_cord' || fnName === 'secure_update_spoke_uplink') {
            return {
                data: {
                    success: true,
                    mode: 'standalone',
                    message: 'Already running in Standalone Fork Mode (no Hub cord attached).'
                },
                error: null
            };
        }

        if (fnName === 'secure_wayfinder_update_launch_stage' || fnName === 'secure_keeper_update_partner_spoke_stage') {
            return {
                data: {
                    success: true,
                    mode: 'standalone',
                    launch_stage: args?.p_payload?.launch_stage || 'live',
                },
                error: null
            };
        }

        if (fnName === 'secure_upsert_cloud_file') {
            const { data, error } = await targetClient
                .from(args.p_target)
                .upsert(args.p_payload)
                .select();
            if (!error) notifyNexusCatalogMutated(args?.p_target);
            return { data, error };
        }

        if (fnName === 'secure_delete_cloud_file') {
            const { data, error } = await targetClient
                .from(args.p_target)
                .delete()
                .eq('id', args.p_id);
            if (!error) notifyNexusCatalogMutated(args?.p_target);
            return { data, error };
        }

        if (fnName === 'secure_update_mason_profile') {
            const { data, error } = await targetClient
                .from('masons')
                .update(args.p_payload)
                .eq('id', args.p_mason_id)
                .select()
                .single();
            return { data, error };
        }

        if (fnName === 'secure_toggle_mason_follow') {
            if (!user) return { data: null, error: new Error('Not authenticated') as any };
            if (args?.p_action === 'follow') {
                await targetClient
                    .from('mason_followers')
                    .upsert({ user_id: user.id, mason_id: args.p_mason_id }, { onConflict: 'user_id,mason_id' });
            } else {
                await targetClient
                    .from('mason_followers')
                    .delete()
                    .eq('user_id', user.id)
                    .eq('mason_id', args.p_mason_id);
            }
            const { count } = await targetClient
                .rpc('get_mason_follower_count', { p_mason_id: args.p_mason_id })
                .then(async (rpcRes: any) => {
                    if (!rpcRes.error && typeof rpcRes.data === 'number') {
                        return { count: rpcRes.data };
                    }
                    return await targetClient
                        .from('mason_followers')
                        .select('mason_id', { count: 'exact', head: true })
                        .eq('mason_id', args.p_mason_id);
                });
            if (typeof count === 'number') {
                await targetClient.from('masons').update({ followers_count: count }).eq('id', args.p_mason_id);
            }
            return { data: { success: true, followers_count: count ?? 0 }, error: null };
        }

        if (fnName === 'secure_fetch_notifications') {
            if (!user) return { data: [], error: null };
            const { data, error } = await targetClient
                .from('notifications')
                .select('*')
                .eq('user_id', user.id)
                .order('created_at', { ascending: false })
                .limit(100);
            return { data: data || [], error };
        }

        if (fnName === 'secure_mark_notifications_read') {
            if (!user) return { data: [], error: null };
            const { data, error } = await targetClient
                .from('notifications')
                .update({ is_read: true })
                .eq('id', args?.p_id)
                .eq('user_id', user.id);
            return { data, error };
        }

        if (fnName === 'secure_delete_notifications') {
            if (!user) return { data: [], error: null };
            const { data, error } = await targetClient
                .from('notifications')
                .delete()
                .eq('id', args?.p_id)
                .eq('user_id', user.id);
            return { data, error };
        }

        if (fnName === 'secure_mark_all_notifications_read') {
            if (!user) return { data: [], error: null };
            const { data, error } = await targetClient
                .from('notifications')
                .update({ is_read: true })
                .eq('user_id', user.id);
            return { data, error };
        }

        if (fnName === 'secure_delete_all_notifications') {
            if (!user) return { data: [], error: null };
            const { data, error } = await targetClient
                .from('notifications')
                .delete()
                .eq('user_id', user.id);
            return { data, error };
        }

        if (fnName === 'bulk_ingest_vault_mods') {
            const res = await targetClient.rpc('bulk_ingest_vault_mods', {
                p_items: args?.p_items || args?.items || [],
            });
            if (!res?.error) notifyNexusCatalogMutated('mods');
            return res;
        }

        if (fnName === 'dispatch_follower_notifications') {
            return await targetClient.rpc('dispatch_follower_notifications', {
                p_mason_id: args?.p_mason_id || args?.mason_id,
                p_type: args?.p_type || args?.type || 'new_post',
                p_reference_id: args?.p_reference_id || args?.reference_id,
                p_message: args?.p_message || args?.message || '',
            });
        }

        if (fnName === 'dispatch_broadcast_notifications') {
            const masonId = args?.p_mason_id || args?.mason_id;
            if (masonId) {
                return await targetClient.rpc('dispatch_follower_notifications', {
                    p_mason_id: masonId,
                    p_type: args?.p_type || args?.type || 'new_post',
                    p_reference_id: args?.p_reference_id || args?.reference_id,
                    p_message: args?.p_message || args?.message || '',
                });
            }
            if (!user) return { data: null, error: new Error('Not authenticated') as any };
            const { data: recipients, error: recErr } = await targetClient
                .from('profiles')
                .select('id')
                .or('is_banned.is.null,is_banned.eq.false');
            if (recErr) return { data: null, error: recErr };
            const excludeSelf = args?.p_exclude_self !== false;
            const rows = (recipients || [])
                .filter((r: any) => r?.id && (!excludeSelf || r.id !== user.id))
                .map((r: any) => ({
                    user_id: r.id,
                    actor_id: user.id,
                    type: args?.p_type || args?.type || 'system_broadcast',
                    reference_id: args?.p_reference_id || args?.reference_id,
                    message: args?.p_message || args?.message || '',
                }));
            let dispatched = 0;
            for (let i = 0; i < rows.length; i += 500) {
                const chunk = rows.slice(i, i + 500);
                const { error: insErr } = await targetClient.from('notifications').insert(chunk);
                if (insErr) return { data: null, error: insErr };
                dispatched += chunk.length;
            }
            return { data: { success: true, dispatched }, error: null };
        }

        if (fnName === 'flag_mod_for_compliance') {
            let modId = String(args?.p_mod_id || args?.mod_id || '').trim();
            const dnaHash = String(args?.p_dna_hash || args?.dna_hash || '').trim().toLowerCase();
            const modName = String(args?.p_mod_name || args?.mod_name || '').trim() || 'Unindexed Flagged Artifact';
            const requestedTier = Math.min(8, Math.max(1, Math.round(Number(args?.p_tier || args?.tier || 1))));
            const cleanReason = String(args?.p_reason || args?.reason || '').trim() || `Flagged Tier ${requestedTier} for Compliance Review`;

            // Prefer the v16 SQL SECURITY DEFINER RPC (enforces Audit #4.2 anti-griefing & anonymous audit logging)
            const rpcAttempt = await targetClient.rpc('flag_mod_for_compliance', {
                p_mod_id: modId || null,
                p_dna_hash: dnaHash || null,
                p_mod_name: modName,
                p_tier: requestedTier,
                p_reason: cleanReason,
            });
            if (!rpcAttempt.error) {
                notifyNexusCatalogMutated('mods');
                return rpcAttempt;
            }

            const effectiveFallbackTier = Math.min(4, requestedTier);
            if (!modId && dnaHash) {
                const { data: mv } = await targetClient
                    .from('mod_versions')
                    .select('mod_id')
                    .eq('dna_hash', dnaHash)
                    .limit(1)
                    .maybeSingle();
                if (mv?.mod_id) modId = String(mv.mod_id);
            }

            if (!modId && dnaHash) {
                const { data: created, error: insErr } = await targetClient
                    .from('mods')
                    .insert({
                        name: modName,
                        compliance_tier: effectiveFallbackTier,
                        status: 'pending',
                        status_reason: cleanReason,
                    })
                    .select()
                    .maybeSingle();
                if (insErr || !created?.id) return { data: null, error: insErr || new Error('Failed to create pending artifact') };
                await targetClient
                    .from('mod_versions')
                    .upsert({ mod_id: created.id, dna_hash: dnaHash, version_label: '1.0' }, { onConflict: 'mod_id,dna_hash' });
                notifyNexusCatalogMutated('mods');
                return { data: { success: true, queued_pending: true, created_unindexed: true, mod_id: created.id, mod: created }, error: null };
            }

            if (!modId) return { data: null, error: new Error('Missing mod_id or dna_hash') };
            const [{ data: existing }, { data: callerProf }] = await Promise.all([
                targetClient
                    .from('mods')
                    .select('id, name, status, compliance_tier, has_pending_flag')
                    .eq('id', modId)
                    .maybeSingle(),
                user?.id
                    ? targetClient.from('profiles').select('role').eq('id', user.id).maybeSingle()
                    : Promise.resolve({ data: null }),
            ]);
            const callerRole = String(callerProf?.role || 'citizen').trim().toLowerCase();
            const isStaffCaller = ['architect', 'senior_architect', 'oversight', 'wayfinder', 'admin', 'core_dev'].includes(callerRole);
            const existingTierNum = Number(existing?.compliance_tier ?? 0);
            const existingStatusLower = String(existing?.status || '').toLowerCase();
            const isPublishedCleanTier0 =
                existingTierNum === 0 &&
                ['verified', 'stable', 'active', 'published'].includes(existingStatusLower);

            // Audit #4.2: Non-staff Citizen FCL 1–4 flag on published clean Tier-0 mod queues in content_flags without mutating mods
            if (!isStaffCaller && isPublishedCleanTier0) {
                let flagRes = await targetClient.from('content_flags').insert({
                    content_type: 'mod',
                    content_id: modId,
                    requested_tier: effectiveFallbackTier,
                    reason: cleanReason,
                    reporter_id: null,
                    status: 'pending',
                });
                if (flagRes.error && String(flagRes.error.message || '').includes('requested_tier')) {
                    flagRes = await targetClient.from('content_flags').insert({
                        content_type: 'mod',
                        content_id: modId,
                        reason: cleanReason,
                        reporter_id: null,
                        status: 'pending',
                    });
                }
                if (flagRes.error) return { data: null, error: flagRes.error };
                return {
                    data: {
                        success: true,
                        queued_pending: true,
                        mod_kept_live: true,
                        mod_id: modId,
                        mod: existing,
                    },
                    error: null,
                };
            }

            const nextStatus = existingTierNum >= 7 && existingStatusLower === 'blacklisted'
                ? 'blacklisted'
                : existingTierNum >= 1 && existingTierNum <= 6 && existingStatusLower === 'verified'
                    ? 'verified'
                    : 'pending';
            const nextTier = existingTierNum >= 7 ? existingTierNum : effectiveFallbackTier;
            const { data: updated, error: updErr } = await targetClient
                .from('mods')
                .update({
                    compliance_tier: nextTier,
                    status: nextStatus,
                    status_reason: cleanReason,
                })
                .eq('id', modId)
                .select()
                .maybeSingle();
            if (updErr) return { data: null, error: updErr };
            notifyNexusCatalogMutated('mods');
            return { data: { success: true, queued_pending: nextStatus === 'pending', mod_id: modId, mod: updated }, error: null };
        }

        if (fnName === 'claim_severed_mason_fallback') {
            return await targetClient.rpc('relink_orphaned_severed_mason_profile', {
                p_mason_id: args?.p_mason_id || args?.p_target_mason_id || args?.target_mason_id || args?.mason_id,
                p_target_user_id: args?.p_target_user_id || args?.target_user_id || args?.p_target_profile_id || null,
                p_proof_mode: args?.p_proof_mode || args?.p_proof_method || args?.proof_method || 'ed25519_lineage',
                p_signing_pubkey_b64: args?.p_signing_pubkey_b64 || args?.p_public_key_b64 || args?.public_key_b64 || null,
                p_override_note: args?.p_override_note || args?.override_note || args?.p_proof_url || args?.proof_url || null,
                p_attestation_sig_b64: args?.p_attestation_sig_b64 || args?.attestation_sig_b64 || null,
            });
        }

        if (fnName === 'increment_mason_post_view') {
            return await targetClient.rpc('increment_mason_post_view', {
                p_post_id: args?.p_post_id || args?.post_id,
            });
        }

        return await targetClient.rpc(fnName, args);
    } catch (err: any) {
        console.error(`Standalone RPC Error (${fnName}):`, err);
        return { data: null, error: err };
    }
}

const RESTRICTED_SPOKE_SELECT_TABLES = new Set([
    'sanctuary_tickets',
    'sanctuary_ticket_internal_notes',
    'mason_applications',
    'spoke_staff_applications',
    'hardware_bans',
    'mason_followers',
    'blueprint_reports',
    'nexus_reports',
    'content_flags',
    'malware_reports',
    'notifications',
    'pwa_push_subscriptions',
    'citizen_staging_queue',
]);

interface PendingSpokeSelectItem {
    spec: any;
    resolve: (res: any) => void;
}

const pendingSpokeSelectQueues = new Map<string, PendingSpokeSelectItem[]>();

async function invokeSingleSpokeGatewaySelect(targetGameId: string, token: string, spec: any) {
    try {
        const res = await supabaseAuth.functions.invoke('game-gateway', {
            headers: {
                Authorization: `Bearer ${token}`,
            },
            body: {
                game_id: targetGameId,
                action: 'spoke_query',
                payload: spec,
            },
        });

        if (res.error) {
            if (isHubNetworkOrGatewayOutageError(res.error)) {
                setHubAuthDegraded(true);
            }
            return {
                data: null,
                error: res.error,
                count: null,
                status: 500,
                statusText: 'Gateway Error',
            };
        }
        setHubAuthDegraded(false);
        if (res.data?.error) {
            return {
                data: null,
                error: { message: res.data.error, details: res.data.original_error },
                count: null,
                status: 403,
                statusText: 'Forbidden',
            };
        }
        if (res.data && res.data.__spoke_query_v1) {
            return {
                data: res.data.data ?? null,
                error: null,
                count: res.data.count ?? null,
                status: 200,
                statusText: 'OK',
            };
        }
        return {
            data: res.data ?? null,
            error: null,
            count: Array.isArray(res.data) ? res.data.length : null,
            status: 200,
            statusText: 'OK',
        };
    } catch (err: any) {
        if (isHubNetworkOrGatewayOutageError(err)) {
            setHubAuthDegraded(true);
        }
        return {
            data: null,
            error: { message: err?.message || 'Spoke gateway query failed' },
            count: null,
            status: 500,
            statusText: 'Internal Error',
        };
    }
}

function enqueueBatchedSpokeSelect(targetGameId: string, token: string, spec: any): Promise<any> {
    const queueKey = `${targetGameId}::${token}`;
    return new Promise((resolve) => {
        let queue = pendingSpokeSelectQueues.get(queueKey);
        if (!queue) {
            queue = [];
            pendingSpokeSelectQueues.set(queueKey, queue);
            queueMicrotask(async () => {
                const fullBatch = pendingSpokeSelectQueues.get(queueKey) || [];
                pendingSpokeSelectQueues.delete(queueKey);
                if (fullBatch.length === 0) return;

                const CHUNK_SIZE = 32;
                const chunks: PendingSpokeSelectItem[][] = [];
                for (let i = 0; i < fullBatch.length; i += CHUNK_SIZE) {
                    chunks.push(fullBatch.slice(i, i + CHUNK_SIZE));
                }

                await Promise.all(
                    chunks.map(async (chunk) => {
                        if (chunk.length === 1) {
                            const singleRes = await invokeSingleSpokeGatewaySelect(targetGameId, token, chunk[0].spec);
                            chunk[0].resolve(singleRes);
                            return;
                        }

                        try {
                            const res = await supabaseAuth.functions.invoke('game-gateway', {
                                headers: {
                                    Authorization: `Bearer ${token}`,
                                },
                                body: {
                                    game_id: targetGameId,
                                    action: 'spoke_query_batch',
                                    payload: {
                                        queries: chunk.map((item) => item.spec),
                                    },
                                },
                            });

                            if (res.data?.__spoke_batch_v1 && Array.isArray(res.data.results)) {
                                setHubAuthDegraded(false);
                                chunk.forEach((item, idx) => {
                                    const itemRes = res.data.results[idx];
                                    if (!itemRes) {
                                        item.resolve({
                                            data: null,
                                            error: { message: 'Missing batch item response' },
                                            count: null,
                                            status: 500,
                                            statusText: 'Gateway Error',
                                        });
                                    } else if (itemRes.ok === false || itemRes.error) {
                                        item.resolve({
                                            data: null,
                                            error: { message: itemRes.error || 'Spoke query failed', details: itemRes.original_error },
                                            count: null,
                                            status: 403,
                                            statusText: 'Forbidden',
                                        });
                                    } else {
                                        item.resolve({
                                            data: itemRes.data ?? null,
                                            error: null,
                                            count: itemRes.count ?? null,
                                            status: 200,
                                            statusText: 'OK',
                                        });
                                    }
                                });
                                return;
                            }

                            // Fallback if gateway returned an unexpected shape or legacy action error
                            if (res.data?.error && String(res.data.error).includes('Unknown action')) {
                                await Promise.all(
                                    chunk.map(async (item) => {
                                        item.resolve(await invokeSingleSpokeGatewaySelect(targetGameId, token, item.spec));
                                    })
                                );
                                return;
                            }

                            if (res.error && isHubNetworkOrGatewayOutageError(res.error)) {
                                setHubAuthDegraded(true);
                            }
                            const errPayload = res.error || { message: res.data?.error || 'Spoke batch gateway error', details: res.data?.original_error };
                            chunk.forEach((item) => {
                                item.resolve({
                                    data: null,
                                    error: errPayload,
                                    count: null,
                                    status: res.error ? 500 : 403,
                                    statusText: res.error ? 'Gateway Error' : 'Forbidden',
                                });
                            });
                        } catch (err: any) {
                            chunk.forEach((item) => {
                                item.resolve({
                                    data: null,
                                    error: { message: err?.message || 'Spoke batch gateway query failed' },
                                    count: null,
                                    status: 500,
                                    statusText: 'Internal Error',
                                });
                            });
                        }
                    })
                );
            });
        }
        queue.push({ spec: { ...spec, filters: [...spec.filters], orders: [...spec.orders] }, resolve });
    });
}

function createSpokeGatewayQuery(
    table: string,
    op: 'select' | 'insert' | 'update' | 'upsert' | 'delete',
    initialSpec: Record<string, any> = {},
    explicitGameIdOverride?: string
) {
    const spec: any = {
        table,
        op,
        selectColumns: initialSpec.selectColumns ?? '*',
        selectOpts: initialSpec.selectOpts ?? undefined,
        values: initialSpec.values ?? undefined,
        upsertOpts: initialSpec.upsertOpts ?? undefined,
        returnSelect: initialSpec.returnSelect ?? null,
        filters: [] as Array<{ method: string; args: any[] }>,
        orders: [] as Array<{ column: string; options?: any }>,
        limit: undefined as number | undefined,
        range: undefined as [number, number] | undefined,
        singleMode: null as 'single' | 'maybeSingle' | null,
    };

    let executionPromise: Promise<any> | null = null;

    const execute = async () => {
        const state = useStore.getState();
        let token = state.session?.access_token || '';
        if (!token) {
            try {
                const { data } = await rawAuthClient.auth.getSession();
                token = data?.session?.access_token || '';
            } catch { }
        }

        if (!token) {
            if (op === 'select') {
                return {
                    data: spec.singleMode ? null : [],
                    error: null,
                    count: 0,
                    status: 200,
                    statusText: 'OK',
                };
            }
            return {
                data: null,
                error: { message: 'Authentication required for Spoke mutation' },
                count: null,
                status: 401,
                statusText: 'Unauthorized',
            };
        }

        const activeWsId = explicitGameIdOverride || state.activeWorkspaceId;
        const workspaces = state.workspaces || [];
        const activeWs = findWorkspaceByIdentifier(workspaces, activeWsId);
        const targetGameId = explicitGameIdOverride
            ? (activeWs?.id || activeWs?.game_id || activeWs?.schema_id || explicitGameIdOverride)
            : (activeWs?.game_id || activeWs?.schema_id || activeWs?.id || activeWsId);

        if (
            !targetGameId ||
            targetGameId === 'default_workspace' ||
            (activeWs && !hasValidSpokeHttpUrl(activeWs))
        ) {
            return {
                data: op === 'select' && !spec.singleMode ? [] : null,
                error: null,
                count: 0,
                status: 200,
                statusText: 'OK',
            };
        }

        const hubUid = String(state.session?.user?.id || '').trim().toLowerCase();
        const cachedSpokeUid = hubUid ? getCachedSpokeProfileId(hubUid, targetGameId) : null;
        if (hubUid && cachedSpokeUid && cachedSpokeUid !== hubUid && spec.values) {
            spec.values = translateSpokeRowUserColumns(table, spec.values, hubUid, cachedSpokeUid);
        }

        if (op === 'select') {
            return enqueueBatchedSpokeSelect(targetGameId, token, spec);
        }

        try {
            const res = await supabaseAuth.functions.invoke('game-gateway', {
                headers: {
                    Authorization: `Bearer ${token}`,
                },
                body: {
                    game_id: targetGameId,
                    action: 'spoke_query',
                    payload: spec,
                },
            });

            if (res.error) {
                return {
                    data: null,
                    error: res.error,
                    count: null,
                    status: 500,
                    statusText: 'Gateway Error',
                };
            }
            if (res.data?.error) {
                return {
                    data: null,
                    error: { message: res.data.error, details: res.data.original_error },
                    count: null,
                    status: 403,
                    statusText: 'Forbidden',
                };
            }
            if (res.data && res.data.__spoke_query_v1) {
                notifyNexusCatalogMutated(table);
                return {
                    data: res.data.data ?? null,
                    error: null,
                    count: res.data.count ?? null,
                    status: 200,
                    statusText: 'OK',
                };
            }
            notifyNexusCatalogMutated(table);
            return {
                data: res.data ?? null,
                error: null,
                count: Array.isArray(res.data) ? res.data.length : null,
                status: 200,
                statusText: 'OK',
            };
        } catch (err: any) {
            return {
                data: null,
                error: { message: err?.message || 'Spoke gateway query failed' },
                count: null,
                status: 500,
                statusText: 'Internal Error',
            };
        }
    };

    const getPromise = () => {
        if (!executionPromise) {
            executionPromise = execute();
        }
        return executionPromise;
    };

    const filterMethods = [
        'eq',
        'neq',
        'gt',
        'gte',
        'lt',
        'lte',
        'like',
        'ilike',
        'is',
        'in',
        'contains',
        'containedBy',
        'overlaps',
        'not',
        'or',
        'match',
        'filter',
        'textSearch',
    ];

    const builder: any = {
        select: (cols = '*', opts?: any) => {
            if (op === 'select') {
                spec.selectColumns = cols || '*';
                if (opts) spec.selectOpts = opts;
            } else {
                spec.returnSelect = cols || '*';
            }
            return builder;
        },
        order: (column: string, options?: any) => {
            spec.orders.push({ column, options });
            return builder;
        },
        limit: (n: number) => {
            spec.limit = n;
            return builder;
        },
        range: (from: number, to: number) => {
            spec.range = [from, to];
            return builder;
        },
        abortSignal: () => builder,
        csv: () => builder,
        single: () => {
            spec.singleMode = 'single';
            return builder;
        },
        maybeSingle: () => {
            spec.singleMode = 'maybeSingle';
            return builder;
        },
        then: (onfulfilled?: any, onrejected?: any) => getPromise().then(onfulfilled, onrejected),
        catch: (onrejected?: any) => getPromise().catch(onrejected),
        finally: (onfinally?: any) => getPromise().finally(onfinally),
    };

    for (const m of filterMethods) {
        builder[m] = (...args: any[]) => {
            const hubUid = String(useStore.getState().session?.user?.id || '').trim().toLowerCase();
            const cachedSpokeUid = hubUid ? getCachedSpokeProfileId(hubUid) : null;
            let mappedArgs = args;
            if (hubUid && cachedSpokeUid && cachedSpokeUid !== hubUid) {
                if (m === 'or' && typeof args[0] === 'string') {
                    const escaped = hubUid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    mappedArgs = [args[0].replace(new RegExp(escaped, 'gi'), cachedSpokeUid), ...args.slice(1)];
                } else if (m === 'match' && args[0] && typeof args[0] === 'object') {
                    mappedArgs = [translateSpokeRowUserColumns(table, args[0], hubUid, cachedSpokeUid), ...args.slice(1)];
                } else if ((m === 'not' || m === 'filter') && typeof args[0] === 'string' && isClientSpokeUserColumn(table, args[0])) {
                    const sub = substituteHubUidWithSpokeUid(args[2], hubUid, cachedSpokeUid);
                    if (sub.touchedHubUid) mappedArgs = [args[0], args[1], sub.next, ...args.slice(3)];
                } else if (typeof args[0] === 'string' && isClientSpokeUserColumn(table, args[0])) {
                    const sub = substituteHubUidWithSpokeUid(args[1], hubUid, cachedSpokeUid);
                    if (sub.touchedHubUid) mappedArgs = [args[0], sub.next, ...args.slice(2)];
                }
            }
            spec.filters.push({ method: m, args: mappedArgs });
            return builder;
        };
    }

    return builder;
}

function wrapDirectSpokeSelectWithPairwiseRouting(
    table: string,
    client: SupabaseClient,
    columns: string,
    options?: any
) {
    let rawBuilder: any = (client.from(table) as any).select(columns, options);
    let gatewayFallbackBuilder: any = null;
    const replayCalls: Array<{ method: string; args: any[] }> = [];

    const switchToGatewayFallback = () => {
        if (!gatewayFallbackBuilder) {
            gatewayFallbackBuilder = createSpokeGatewayQuery(table, 'select', {
                selectColumns: columns || '*',
                selectOpts: options,
            });
            for (const c of replayCalls) {
                if (typeof gatewayFallbackBuilder[c.method] === 'function') {
                    gatewayFallbackBuilder[c.method](...c.args);
                }
            }
        }
        return gatewayFallbackBuilder;
    };

    const sanitizeResult = (res: any) => {
        if (table.trim().toLowerCase() === 'profiles' && res && res.data) {
            return { ...res, data: stripClientSpokeProfileDonationCols(res.data) };
        }
        return res;
    };

    const proxy: any = new Proxy(
        {},
        {
            get(_t, prop: string | symbol) {
                if (typeof prop !== 'string') {
                    return (gatewayFallbackBuilder || rawBuilder)[prop];
                }
                if (prop === 'then') {
                    return (onfulfilled?: any, onrejected?: any) => {
                        const active = gatewayFallbackBuilder || rawBuilder;
                        return Promise.resolve(active).then(sanitizeResult).then(onfulfilled, onrejected);
                    };
                }
                if (prop === 'catch') {
                    return (onrejected?: any) => {
                        const active = gatewayFallbackBuilder || rawBuilder;
                        return Promise.resolve(active).then(sanitizeResult).catch(onrejected);
                    };
                }
                if (prop === 'finally') {
                    return (onfinally?: any) => {
                        const active = gatewayFallbackBuilder || rawBuilder;
                        return Promise.resolve(active).then(sanitizeResult).finally(onfinally);
                    };
                }

                return (...args: any[]) => {
                    if (gatewayFallbackBuilder) {
                        if (typeof gatewayFallbackBuilder[prop] === 'function') {
                            gatewayFallbackBuilder[prop](...args);
                        }
                        return proxy;
                    }

                    const hubUid = String(useStore.getState().session?.user?.id || '').trim().toLowerCase();
                    const cachedSpokeUid = hubUid ? getCachedSpokeProfileId(hubUid) : null;
                    let mappedArgs = args;
                    let referencesCallerHubUid = false;

                    if (hubUid) {
                        if (prop === 'or' && typeof args[0] === 'string' && args[0].toLowerCase().includes(hubUid)) {
                            referencesCallerHubUid = true;
                            if (cachedSpokeUid) {
                                const escaped = hubUid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                                mappedArgs = [args[0].replace(new RegExp(escaped, 'gi'), cachedSpokeUid), ...args.slice(1)];
                            }
                        } else if (prop === 'match' && args[0] && typeof args[0] === 'object') {
                            for (const [k, v] of Object.entries(args[0])) {
                                if (isClientSpokeUserColumn(table, k) && String(v || '').trim().toLowerCase() === hubUid) {
                                    referencesCallerHubUid = true;
                                }
                            }
                            if (referencesCallerHubUid && cachedSpokeUid) {
                                mappedArgs = [translateSpokeRowUserColumns(table, args[0], hubUid, cachedSpokeUid), ...args.slice(1)];
                            }
                        } else if ((prop === 'not' || prop === 'filter') && typeof args[0] === 'string' && isClientSpokeUserColumn(table, args[0])) {
                            const sub = substituteHubUidWithSpokeUid(args[2], hubUid, cachedSpokeUid || hubUid);
                            if (sub.touchedHubUid) {
                                referencesCallerHubUid = true;
                                if (cachedSpokeUid) mappedArgs = [args[0], args[1], sub.next, ...args.slice(3)];
                            }
                        } else if (typeof args[0] === 'string' && isClientSpokeUserColumn(table, args[0])) {
                            const sub = substituteHubUidWithSpokeUid(args[1], hubUid, cachedSpokeUid || hubUid);
                            if (sub.touchedHubUid) {
                                referencesCallerHubUid = true;
                                if (cachedSpokeUid) mappedArgs = [args[0], sub.next, ...args.slice(2)];
                            }
                        }
                    }

                    // Route any authenticated self-profile query or un-cached self-UUID filter through game-gateway
                    // so (Citizen_Home_IP, spoke_profile_id) and raw Hub UUIDs never hit Spoke PostgREST directly.
                    if (referencesCallerHubUid && (!cachedSpokeUid || table.trim().toLowerCase() === 'profiles')) {
                        const gw = switchToGatewayFallback();
                        if (typeof gw[prop] === 'function') {
                            gw[prop](...args);
                        }
                        return proxy;
                    }

                    replayCalls.push({ method: prop, args });
                    if (typeof rawBuilder[prop] === 'function') {
                        rawBuilder = rawBuilder[prop](...mappedArgs);
                    }
                    return proxy;
                };
            },
        }
    );

    return proxy;
}

const RESTRICTED_SPOKE_PROFILE_COL_REGEX =
    /\b(is_banned|blacklist_reason|is_comm_banned|comm_blacklist_reason|dmca_strike_count|cloud_publishing_revoked|created_at|web_dev_channel_enabled)\b/i;

function createSpokeTableRouter(
    table: string,
    client: SupabaseClient,
    forceGatewaySelect = false,
    explicitGameIdOverride?: string
) {
    if (client === rawAuthClient) {
        return client.from(table);
    }

    const cleanTbl = String(table || '').trim().toLowerCase();

    return {
        select: (columns = '*', options?: any) => {
            const cleanCols = String(columns || '*').trim();
            const hasSessionToken = Boolean(useStore.getState().session?.access_token);
            const isRestrictedProfileSelect =
                cleanTbl === 'profiles' &&
                (cleanCols === '*' || RESTRICTED_SPOKE_PROFILE_COL_REGEX.test(cleanCols));
            const isAuthenticatedSocialSelect =
                hasSessionToken &&
                !isHubAuthDegraded() &&
                (cleanTbl === 'mason_post_likes' || cleanTbl === 'dispatch_poll_votes');

            if (
                forceGatewaySelect ||
                RESTRICTED_SPOKE_SELECT_TABLES.has(cleanTbl) ||
                isRestrictedProfileSelect ||
                isAuthenticatedSocialSelect
            ) {
                return createSpokeGatewayQuery(
                    table,
                    'select',
                    {
                        selectColumns: cleanCols || '*',
                        selectOpts: options,
                    },
                    explicitGameIdOverride
                );
            }

            const effectiveCols =
                cleanTbl === 'dispatch_poll_votes' && cleanCols === '*'
                    ? 'id, broadcast_id, poll_id, option_id'
                    : columns;
            return wrapDirectSpokeSelectWithPairwiseRouting(table, client, effectiveCols, options);
        },
        insert: (values: any, _options?: any) =>
            createSpokeGatewayQuery(table, 'insert', { values }, explicitGameIdOverride),
        upsert: (values: any, options?: any) =>
            createSpokeGatewayQuery(table, 'upsert', { values, upsertOpts: options }, explicitGameIdOverride),
        update: (values: any, _options?: any) =>
            createSpokeGatewayQuery(table, 'update', { values }, explicitGameIdOverride),
        delete: (_options?: any) =>
            createSpokeGatewayQuery(table, 'delete', {}, explicitGameIdOverride),
    } as any;
}

/**
 * Authenticated Spoke table access for Oversight / Wayfinder / Architect compliance workflows.
 * Routes SELECT through Keepers Core `game-gateway` (with live JWT role verification) so
 * Tier 1-4 Compliance records remain hidden from public/anon Spoke RLS while remaining readable
 * to authorized Oversight and Wayfinder operators.
 */
const CORE_HUB_ONLY_TABLES = new Set([
    'sanctuary_themes',
    'sanctuary_games',
    'system_directives',
    'keeper_tickets',
    'keeper_ticket_internal_notes',
    'keeper_email_dispatches',
    'keeper_system_broadcasts',
    'keeper_dispatch_poll_votes',
    'keeper_support_categories',
    'keeper_heuristic_signatures',
    'sanctuary_theme_images',
    'hardware_bans',
    'spoke_onboarding_staff',
]);

export function spokeOversightFrom(table: string) {
    if (isStandaloneFork) {
        return supabaseAuth.from(table);
    }
    const extWs = getActiveExternalWorkspace();
    if (extWs) {
        if (CORE_HUB_ONLY_TABLES.has(table)) {
            return createStaticPostgrestBuilder([], 0);
        }
        return getExternalSpokeClient(extWs).from(table);
    }
    const client = getActiveGameClient();
    if (!client) {
        return createMockPostgrestBuilder();
    }
    return createSpokeTableRouter(table, client, true);
}

// 2. Create the Magic Proxy Client
export const supabase = new Proxy({} as SupabaseClient, {
    get(_target, prop) {
        // Intercept any authentication calls and route them to the active Spoke/Hub auth client
        if (prop === 'auth') {
            return getActiveAuthClient().auth;
        }

        if (prop === 'from') {
            return (table: string) => {
                if (isStandaloneFork) {
                    return supabaseAuth.from(table);
                }

                const extWs = getActiveExternalWorkspace();
                if (extWs) {
                    if (CORE_HUB_ONLY_TABLES.has(table)) {
                        return createStaticPostgrestBuilder([], 0);
                    }
                    return getExternalSpokeClient(extWs).from(table);
                }

                const osTables = [
                    'sanctuary_themes',
                    'sanctuary_games', 'system_directives',
                    'keeper_tickets',
                    'keeper_ticket_internal_notes',
                    'keeper_email_dispatches',
                    'keeper_system_broadcasts',
                    'keeper_dispatch_poll_votes',
                    'keeper_support_categories',
                    'keeper_heuristic_signatures',
                    'sanctuary_theme_images',
                    'hardware_bans'
                ];

                // Route OS-level tables to the Main OS Database
                if (osTables.includes(table)) {
                    return supabaseAuth.from(table);
                }

                // Route Game-level tables (including Spoke profiles, audit_logs, schemas, lexicons, master_tags) to the Game Database
                const client = getActiveGameClient();
                if (!client) {
                    if (table === 'profiles') {
                        return supabaseAuth.from(table);
                    }
                    return createMockPostgrestBuilder();
                }
                return createSpokeTableRouter(table, client);
            };
        }

        // Intercept secure RPC calls and route them to the OS Edge Function (or direct DB in Standalone Fork Mode)
        if (prop === 'rpc') {
            return async (fnName: string, args: any = {}) => {
                const isInterceptedRpc = [
                    'secure_sync_spoke_profile',
                    'secure_update_spoke_profile',
                    'secure_sync_hub_ban_to_spokes',
                    'secure_verify_and_bootstrap_spoke',
                    'secure_sever_spoke_cord',
                    'secure_update_spoke_uplink',
                    'secure_rotate_spoke_gateway_token',
                    'secure_get_spoke_credential_status',
                    'secure_wayfinder_update_launch_stage',
                    'secure_keeper_update_partner_spoke_stage',
                    'secure_upsert_cloud_file',
                    'secure_delete_cloud_file',
                    'secure_update_mason_profile',
                    'secure_toggle_mason_follow',
                    'secure_fetch_notifications',
                    'secure_mark_notifications_read',
                    'secure_delete_notifications',
                    'secure_mark_all_notifications_read',
                    'secure_delete_all_notifications',
                    'bulk_ingest_vault_mods',
                    'dispatch_follower_notifications',
                    'dispatch_broadcast_notifications',
                    'flag_mod_for_compliance',
                    'claim_severed_mason_fallback',
                    'increment_asset_downloads',
                    'increment_blueprint_downloads',
                    'increment_mason_post_view'
                ].includes(fnName);

                if (isStandaloneFork && isInterceptedRpc) {
                    return await executeStandaloneDirectRpc(fnName, args);
                }

                const activeExtWs = getActiveExternalWorkspace();
                if (activeExtWs) {
                    const extClient = getExternalSpokeClient(activeExtWs);
                    if (isInterceptedRpc) {
                        return await executeStandaloneDirectRpc(fnName, args, extClient);
                    }
                    return await (extClient as any)[prop](fnName, args);
                }

                const state = useStore.getState();
                const activeWsId = state.activeWorkspaceId;
                const workspaces = state.workspaces || [];
                const activeWs = findWorkspaceByIdentifier(workspaces, activeWsId);
                const explicitTargetWs = args?.p_game_id
                    ? findWorkspaceByIdentifier(workspaces, args.p_game_id)
                    : activeWs;

                if (isInterceptedRpc) {
                    const token = args?.p_token || state.session?.access_token || '';

                    if (fnName === 'secure_sync_hub_ban_to_spokes') {
                        return await supabaseAuth.functions.invoke('game-gateway', {
                            headers: {
                                Authorization: `Bearer ${token}`
                            },
                            body: {
                                action: 'sync_hub_ban_to_spokes',
                                payload: { target_user_id: args?.p_target_user_id }
                            }
                        });
                    }

                    if (fnName === 'secure_verify_and_bootstrap_spoke') {
                        return await supabaseAuth.functions.invoke('game-gateway', {
                            headers: {
                                Authorization: `Bearer ${token}`
                            },
                            body: {
                                action: 'verify_and_bootstrap_spoke',
                                payload: args?.p_payload || {}
                            }
                        });
                    }

                    if (fnName === 'secure_keeper_update_partner_spoke_stage') {
                        return await supabaseAuth.functions.invoke('game-gateway', {
                            headers: {
                                Authorization: `Bearer ${token}`
                            },
                            body: {
                                action: 'keeper_update_partner_spoke_stage',
                                payload: args?.p_payload || {}
                            }
                        });
                    }

                    let targetGameId = args?.p_game_id || activeWs?.game_id || activeWs?.schema_id || activeWs?.id || activeWsId;

                    // If on the dummy default workspace, an unconfigured Spoke (e.g. a Keeper sandbox row without an HTTPS URL), or no active Game DB, skip gateway call cleanly
                    if (
                        ((targetGameId === 'default_workspace' || !activeWs) && !args?.p_game_id) ||
                        (!args?.p_game_id && !getActiveGameClient()) ||
                        (explicitTargetWs && !hasValidSpokeHttpUrl(explicitTargetWs))
                    ) {
                        return { data: [], error: null };
                    }

                    const actionMap: Record<string, string> = {
                        'secure_sync_spoke_profile': 'sync_spoke_profile',
                        'secure_update_spoke_profile': 'update_spoke_profile',
                        'secure_sever_spoke_cord': 'sever_spoke_cord',
                        'secure_update_spoke_uplink': 'update_spoke_uplink',
                        'secure_rotate_spoke_gateway_token': 'rotate_spoke_gateway_token',
                        'secure_get_spoke_credential_status': 'get_spoke_credential_status',
                        'secure_wayfinder_update_launch_stage': 'wayfinder_update_launch_stage',
                        'secure_keeper_update_partner_spoke_stage': 'keeper_update_partner_spoke_stage',
                        'secure_upsert_cloud_file': 'upsert_cloud_file',
                        'secure_delete_cloud_file': 'delete_cloud_file',
                        'secure_update_mason_profile': 'update_mason_profile',
                        'secure_toggle_mason_follow': args?.p_action === 'follow' ? 'follow_mason' : 'unfollow_mason',
                        'secure_fetch_notifications': 'fetch_notifications',
                        'secure_mark_notifications_read': 'mark_notifications_read',
                        'secure_delete_notifications': 'delete_notifications',
                        'secure_mark_all_notifications_read': 'mark_all_notifications_read',
                        'secure_delete_all_notifications': 'delete_all_notifications',
                        'bulk_ingest_vault_mods': 'bulk_ingest_vault_mods',
                        'dispatch_follower_notifications': 'dispatch_broadcast_notifications',
                        'dispatch_broadcast_notifications': 'dispatch_broadcast_notifications',
                        'flag_mod_for_compliance': 'flag_mod_for_compliance',
                        'claim_severed_mason_fallback': 'claim_severed_mason_fallback',
                        'increment_asset_downloads': 'increment_spoke_counter',
                        'increment_blueprint_downloads': 'increment_spoke_counter',
                        'increment_mason_post_view': 'increment_mason_post_view'
                    };

                    let payload: any = {};
                    if (fnName === 'increment_mason_post_view') {
                        payload = { post_id: args?.p_post_id || args?.post_id };
                    } else if (fnName === 'increment_asset_downloads') {
                        payload = { kind: 'asset', id: args?.asset_id };
                    } else if (fnName === 'increment_blueprint_downloads') {
                        payload = { kind: 'blueprint', id: args?.blueprint_id };
                    } else if (fnName === 'secure_sync_spoke_profile') {
                        payload = {
                            relink_commitment_hash: args?.p_relink_commitment_hash || undefined,
                        };
                    } else if (fnName === 'secure_update_spoke_profile') {
                        payload = { target_user_id: args.p_target_user_id, updates: args.p_updates };
                    } else if (fnName === 'flag_mod_for_compliance') {
                        payload = {
                            mod_id: args?.p_mod_id || args?.mod_id,
                            dna_hash: args?.p_dna_hash || args?.dna_hash,
                            mod_name: args?.p_mod_name || args?.mod_name,
                            tier: args?.p_tier ?? args?.tier ?? 1,
                            reason: args?.p_reason || args?.reason || '',
                        };
                    } else if (fnName === 'claim_severed_mason_fallback') {
                        payload = {
                            target_mason_id: args?.p_target_mason_id || args?.target_mason_id || args?.mason_id,
                            proof_method: args?.p_proof_method || args?.proof_method,
                            proof_url: args?.p_proof_url || args?.proof_url,
                            public_key_b64: args?.p_public_key_b64 || args?.public_key_b64,
                            attestation_sig_b64: args?.p_attestation_sig_b64 || args?.attestation_sig_b64,
                        };
                    } else if (
                        fnName === 'secure_sever_spoke_cord' ||
                        fnName === 'secure_update_spoke_uplink' ||
                        fnName === 'secure_rotate_spoke_gateway_token' ||
                        fnName === 'secure_get_spoke_credential_status' ||
                        fnName === 'secure_wayfinder_update_launch_stage' ||
                        fnName === 'secure_keeper_update_partner_spoke_stage'
                    ) {
                        payload = args.p_payload || {};
                    } else if (fnName === 'secure_upsert_cloud_file') {
                        payload = { target_table: args.p_target, payload_data: args.p_payload };
                    } else if (fnName === 'secure_delete_cloud_file') {
                        payload = { target_table: args.p_target, id_value: args.p_id };
                    } else if (fnName === 'secure_update_mason_profile') {
                        payload = { mason_id: args.p_mason_id, profile_data: args.p_payload };
                    } else if (fnName === 'secure_toggle_mason_follow') {
                        payload = { mason_id: args.p_mason_id };
                    } else if (fnName === 'secure_mark_notifications_read') {
                        payload = { notification_id: args?.p_id };
                    } else if (fnName === 'secure_delete_notifications') {
                        payload = { notification_id: args?.p_id };
                    } else if (fnName === 'bulk_ingest_vault_mods') {
                        payload = { items: args?.p_items || args?.items || [] };
                    } else if (fnName === 'dispatch_follower_notifications' || fnName === 'dispatch_broadcast_notifications') {
                        payload = {
                            mason_id: args?.p_mason_id || args?.mason_id || undefined,
                            type: args?.p_type || args?.type || 'system_broadcast',
                            reference_id: args?.p_reference_id || args?.reference_id,
                            message: args?.p_message || args?.message || '',
                            exclude_self: args?.p_exclude_self ?? true,
                        };
                    }

                    const res = await supabaseAuth.functions.invoke('game-gateway', {
                        ...(token
                            ? {
                                headers: {
                                    Authorization: `Bearer ${token}`,
                                },
                            }
                            : {}),
                        body: {
                            game_id: targetGameId,
                            action: actionMap[fnName],
                            payload: payload
                        }
                    });
                    if (res.data?.error) {
                        if (res.data.error.includes('mason_post_views_post_id_user_id_key')) {
                            return { data: [payload] };
                        }
                        console.error('Magic Proxy Edge Function Error:', res.data.error, 'Game ID sent:', targetGameId);
                        res.error = new Error(res.data.error) as any;
                    } else if (!res.error) {
                        if (fnName === 'secure_sync_spoke_profile' && res.data && state.session?.user?.id) {
                            const hubUid = String(state.session.user.id);
                            const returnedSpokePid = String(
                                res.data.spoke_profile_id || res.data.id || ''
                            ).trim();
                            const returnedSpokeUsername = String(res.data.username || '').trim();
                            if (returnedSpokeUsername) {
                                recordCachedSpokeUsername(
                                    hubUid,
                                    String(targetGameId),
                                    returnedSpokeUsername,
                                    explicitTargetWs
                                );
                            }
                            if (UUID_V_REGEX.test(returnedSpokePid)) {
                                const prevCached = getCachedSpokeProfileId(hubUid, String(targetGameId));
                                recordCachedSpokeProfileId(
                                    hubUid,
                                    String(targetGameId),
                                    returnedSpokePid,
                                    explicitTargetWs
                                );
                                const scopeForRelink =
                                    explicitTargetWs?.supabase_url || `workspace:${String(targetGameId)}`;
                                const sentCommitment =
                                    typeof args?.p_relink_commitment_hash === 'string'
                                        ? args.p_relink_commitment_hash.trim().toLowerCase()
                                        : '';
                                import('./utils/staging-crypto/cryptoPrimitives')
                                    .then(async (cryptoMod) => {
                                        const pairwiseCommit =
                                            await cryptoMod.deriveSpokeRelinkCommitmentHash(hubUid, {
                                                spokeScope: scopeForRelink,
                                                spokeProfileId: returnedSpokePid,
                                            });
                                        const expectedFp = pairwiseCommit.slice(0, 16).toLowerCase();
                                        const normScope = cryptoMod.normalizeSpokeRelinkScope(scopeForRelink);
                                        const existingLedger = cryptoMod
                                            .readSpokeRelinkLedger(hubUid)
                                            .find((entry) => entry.scope === normScope);
                                        const alreadyRegisteredThisCall =
                                            sentCommitment === pairwiseCommit.toLowerCase();
                                        const needsCommitmentSync =
                                            Boolean(token) &&
                                            !alreadyRegisteredThisCall &&
                                            (prevCached !== returnedSpokePid.toLowerCase() ||
                                                existingLedger?.commitmentFingerprint !== expectedFp);

                                        if (needsCommitmentSync) {
                                            const regRes = await supabaseAuth.functions.invoke('game-gateway', {
                                                headers: { Authorization: `Bearer ${token}` },
                                                body: {
                                                    game_id: targetGameId,
                                                    action: 'register_relink_commitment',
                                                    payload: { relink_commitment_hash: pairwiseCommit },
                                                },
                                            });
                                            if (!regRes.error && !regRes.data?.error) {
                                                cryptoMod.recordSpokeRelinkLedgerEntry(hubUid, {
                                                    scope: scopeForRelink,
                                                    label: explicitTargetWs?.name || String(targetGameId),
                                                    workspaceId: String(explicitTargetWs?.id || targetGameId),
                                                    spokeProfileId: returnedSpokePid,
                                                    commitmentFingerprint: expectedFp,
                                                });
                                                return;
                                            }
                                        }

                                        cryptoMod.recordSpokeRelinkLedgerEntry(hubUid, {
                                            scope: scopeForRelink,
                                            label: explicitTargetWs?.name || String(targetGameId),
                                            workspaceId: String(explicitTargetWs?.id || targetGameId),
                                            spokeProfileId: returnedSpokePid,
                                            ...(alreadyRegisteredThisCall
                                                ? { commitmentFingerprint: expectedFp }
                                                : {}),
                                        });
                                    })
                                    .catch(() => { });
                            }
                        }
                        if (fnName === 'secure_upsert_cloud_file' || fnName === 'secure_delete_cloud_file') {
                            notifyNexusCatalogMutated(args?.p_target);
                        } else if (fnName === 'flag_mod_for_compliance' || fnName === 'bulk_ingest_vault_mods') {
                            notifyNexusCatalogMutated('mods');
                        }
                    }
                    return res;
                }
                const client = getActiveGameClient();
                if (!client) {
                    return Promise.resolve({ data: [], error: null });
                }
                return (client as any)[prop](fnName, args);
            };
        }

        if (prop === 'channel') {
            return (name: string, opts?: any) => {
                if (isStandaloneFork) {
                    return rawAuthClient.channel(name, opts);
                }

                const activeExtWs = getActiveExternalWorkspace();
                if (activeExtWs) {
                    if (
                        name.includes('keeper_') ||
                        name.includes('sanctuary_games') ||
                        name.includes('system_directives')
                    ) {
                        const mockChannel: any = {
                            on: () => mockChannel,
                            subscribe: () => mockChannel,
                            unsubscribe: () => mockChannel,
                        };
                        return mockChannel;
                    }
                    return getExternalSpokeClient(activeExtWs).channel(name, opts);
                }

                // Route Core Hub-only channels explicitly; Spoke channels (notifications, system_broadcasts, etc.) route to the active Spoke client
                if (
                    name.includes('keeper_') ||
                    name.includes('sanctuary_games') ||
                    name.includes('system_directives')
                ) {
                    return supabaseAuth.channel(name, opts);
                }

                const client = getActiveGameClient();
                if (!client) {
                    const mockChannel: any = {
                        on: () => mockChannel,
                        subscribe: () => mockChannel,
                        unsubscribe: () => mockChannel
                    };
                    return mockChannel;
                }
                return client.channel(name, opts);
            };
        }

        if (prop === 'removeChannel') {
            return async (ch: any) => {
                try {
                    const client = getActiveGameClient();
                    if (client && typeof client.removeChannel === 'function') {
                        await client.removeChannel(ch).catch(() => { });
                    }
                    if (typeof supabaseAuth.removeChannel === 'function') {
                        await supabaseAuth.removeChannel(ch).catch(() => { });
                    }
                    if (ch && typeof ch.unsubscribe === 'function') {
                        return ch.unsubscribe();
                    }
                } catch (e) { }
                return 'ok';
            };
        }

        // All other requests get routed to the Active Game Database
        const client = getActiveGameClient();
        if (!client) {
            return undefined;
        }
        return (client as any)[prop];
    }
});

const spokeCredentialsCache = new Map<string, { id: string; schema_id: string; supabase_url: string; supabase_anon_key: string }>();
if (typeof window !== 'undefined') {
    window.addEventListener('sanctuary-games-updated', () => {
        spokeCredentialsCache.clear();
    });
}

export async function getSpokeClientById(targetSpokeId?: string): Promise<SupabaseClient | null> {
    if (isStandaloneFork) {
        return rawAuthClient;
    }

    const state = useStore.getState();
    const wsId = String(targetSpokeId || state.activeWorkspaceId || localStorage.getItem('sanctuary_active_workspace') || '').trim();
    if (!wsId || wsId === 'default_workspace' || wsId === 'global') {
        return null;
    }

    const extDirect = findExternalWorkspace(wsId);
    if (extDirect && hasValidSpokeHttpUrl(extDirect)) {
        return getExternalSpokeClient(extDirect);
    }

    if (wsId.toLowerCase() === String(state.activeWorkspaceId || '').trim().toLowerCase()) {
        const direct = getActiveGameClient();
        if (direct) return direct;
    }

    try {
        const matchedLocal = findWorkspaceByIdentifier(state.workspaces || [], wsId);
        const localMatch = matchedLocal && hasValidSpokeHttpUrl(matchedLocal) ? matchedLocal : null;
        if (matchedLocal && !localMatch) {
            return null;
        }

        const normCacheKey = wsId.toLowerCase();
        let creds = localMatch
            ? {
                id: String(localMatch.id || wsId),
                schema_id: String(localMatch.schema_id || wsId),
                supabase_url: String(localMatch.supabase_url),
                supabase_anon_key: String(localMatch.supabase_anon_key),
            }
            : spokeCredentialsCache.get(normCacheKey) || null;

        if (!creds && typeof localStorage !== 'undefined') {
            try {
                const rawCachedGames = localStorage.getItem('sanctuary_cached_game_dbs_v2');
                if (rawCachedGames) {
                    const parsedGames = JSON.parse(rawCachedGames);
                    const cachedMatch = findWorkspaceByIdentifier(parsedGames, wsId);
                    if (cachedMatch && hasValidSpokeHttpUrl(cachedMatch)) {
                        creds = {
                            id: String(cachedMatch.id || wsId),
                            schema_id: String(cachedMatch.schema_id || wsId),
                            supabase_url: String(cachedMatch.supabase_url),
                            supabase_anon_key: String(cachedMatch.supabase_anon_key),
                        };
                        spokeCredentialsCache.set(normCacheKey, creds);
                    }
                }
            } catch {}
        }

        if (!creds && !isHubAuthDegraded()) {
            const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wsId);
            let query = supabaseAuth
                .from('sanctuary_games')
                .select('id, schema_id, supabase_url, supabase_anon_key');
            query = isUuid ? query.eq('id', wsId) : query.ilike('schema_id', wsId);
            const raceRes = (await Promise.race([
                query.maybeSingle(),
                new Promise<{ data: null; timedOut: true }>((resolve) =>
                    setTimeout(() => resolve({ data: null, timedOut: true }), 2500)
                ),
            ])) as any;
            if (raceRes?.timedOut) {
                setHubAuthDegraded(true);
            }
            const game = raceRes?.data;
            if (game && hasValidSpokeHttpUrl(game)) {
                creds = {
                    id: String(game.id || wsId),
                    schema_id: String(game.schema_id || wsId),
                    supabase_url: String(game.supabase_url),
                    supabase_anon_key: String(game.supabase_anon_key),
                };
                spokeCredentialsCache.set(normCacheKey, creds);
                if (creds.schema_id) spokeCredentialsCache.set(creds.schema_id.toLowerCase(), creds);
                if (creds.id) spokeCredentialsCache.set(creds.id.toLowerCase(), creds);
            }
        }

        if (creds && hasValidSpokeHttpUrl(creds)) {
            const cleanUrl = String(creds.supabase_url).trim().replace(/\/+$/, '');
            const cleanKey = String(creds.supabase_anon_key).trim();
            if (cleanUrl === authUrl.trim().replace(/\/+$/, '')) {
                return rawAuthClient;
            }
            const cacheKey = `${cleanUrl}::${cleanKey}`;
            if (spokeClientCache.has(cacheKey)) {
                return spokeClientCache.get(cacheKey)!;
            }
            const client = createClient(cleanUrl, cleanKey, {
                auth: {
                    persistSession: false,
                    autoRefreshToken: false,
                    detectSessionInUrl: false,
                    storageKey: `sb-spoke-client-${creds.schema_id || wsId}`,
                },
                global: SANCTUARY_SUPABASE_GLOBAL_OPTIONS,
            });
            spokeClientCache.set(cacheKey, client);
            return client;
        }
    } catch (e) {
        console.warn('Spoke client resolution warning:', e);
    }
    return null;
}

export async function getRoutedSpokeClientById(targetSpokeId?: string): Promise<SupabaseClient | null> {
    if (isStandaloneFork) {
        return supabaseAuth;
    }
    const wsId = String(targetSpokeId || useStore.getState().activeWorkspaceId || '').trim();
    if (!wsId || wsId === 'default_workspace' || wsId === 'global') {
        return null;
    }
    const extDirect = findExternalWorkspace(wsId);
    if (extDirect && hasValidSpokeHttpUrl(extDirect)) {
        return getExternalSpokeClient(extDirect);
    }
    const rawSpokeClient = await getSpokeClientById(wsId);
    if (!rawSpokeClient) {
        return null;
    }
    if (rawSpokeClient === rawAuthClient) {
        return supabaseAuth;
    }
    return new Proxy(rawSpokeClient, {
        get(target, prop) {
            if (prop === 'from') {
                return (table: string) => createSpokeTableRouter(table, target, false, wsId);
            }
            const val = (target as any)[prop];
            return typeof val === 'function' ? val.bind(target) : val;
        },
    });
}

async function resolveFallbackSpokeClient(): Promise<SupabaseClient | null> {
    return getSpokeClientById();
}

export async function submitThreatManifestToSpoke(
    item: any,
    options?: { isAuto?: boolean; defaultSignature?: string }
): Promise<{ data: any; error: any; skipped?: boolean }> {
    try {
        if (typeof localStorage !== 'undefined') {
            if (localStorage.getItem('sanctuary_local_only') === 'true') {
                return { data: null, error: null, skipped: true };
            }
            if (options?.isAuto && localStorage.getItem('sanctuary_share_malware_reports') !== 'true') {
                return { data: null, error: null, skipped: true };
            }
        }
        const state = useStore.getState();
        const wsId = String(
            state.activeWorkspaceId ||
            (typeof localStorage !== 'undefined' ? localStorage.getItem('sanctuary_active_workspace') : '') ||
            ''
        ).trim();
        if (!wsId || wsId === 'default_workspace') {
            return { data: null, error: null, skipped: true };
        }
        const detectedHash = String(item?.detected_hash || item?.hash || 'unknown-hash').trim();
        const rawArtifactLabel = String(
            item?.artifact_name || item?.displayName || item?.name || item?.filename || 'Unknown'
        ).trim();
        const { scrubLogUserData } = await import('./utils/logScrubber');
        // Scrub OS user paths, emails, hostnames, and tokens BEFORE extracting leaf names, and coarsen detected_at to the hour
        const scrubbedFullLabel = scrubLogUserData(rawArtifactLabel);
        const artifactName =
            scrubbedFullLabel
                .split(/[\\/]/)
                .pop()
                ?.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED]')
                .trim() || 'Unknown';
        const scrubbedMatchedEntry = item?.matched_entry
            ? scrubLogUserData(String(item.matched_entry))
            : null;
        const rawSig = String(item?.matched_signature || item?.signature || '').trim();
        const cleanSig =
            rawSig && rawSig.toUpperCase() !== 'NO SIGNATURE MATCH'
                ? rawSig
                : options?.defaultSignature || 'Known Malware Hash Match';
        const rawDate = new Date(item?.detected_at || Date.now());
        if (!Number.isNaN(rawDate.getTime())) {
            rawDate.setUTCMinutes(0, 0, 0);
        }
        const detectedAt = Number.isNaN(rawDate.getTime())
            ? new Date(Math.floor(Date.now() / 3600000) * 3600000).toISOString()
            : rawDate.toISOString();

        // Deduplicate automatic background sweeps per local incident (hashed so local paths never hit localStorage)
        const incidentId = `inc_${fnv1aHashHex(
            `${wsId}::${detectedHash}::${item?.detected_at || item?.quarantine_path || item?.path || artifactName}`
        )}`;
        if (options?.isAuto && typeof localStorage !== 'undefined') {
            try {
                const seenMap = JSON.parse(localStorage.getItem('sanctuary_submitted_malware_manifests') || '{}');
                const lastTs = seenMap[incidentId];
                if (lastTs && Date.now() - Number(lastTs) < 1000 * 60 * 60 * 12) {
                    return { data: null, error: null, skipped: true };
                }
            } catch { }
        }

        const rawStatus = String(item?.status || 'pending').trim().toLowerCase();
        const normalizedStatus =
            rawStatus === 'resolved' || rawStatus === 'dismissed'
                ? rawStatus
                : 'pending';

        const inferredExt =
            item?.file_extension ||
            (artifactName.includes('.')
                ? `.${artifactName.split('.').pop()!.toLowerCase()}`
                : null);

        const configuredIngestMode =
            typeof localStorage !== 'undefined'
                ? localStorage.getItem('sanctuary_ingest_file_mode') || 'copy'
                : 'copy';
        const ingestMode = String(item?.ingest_mode || configuredIngestMode).toLowerCase();
        const sourceMoved = Boolean(
            item?.source_moved ||
            (ingestMode === 'move' && !item?.original_exists)
        );
        const isHeuristicHit =
            Boolean(rawSig) &&
            rawSig.toUpperCase() !== 'NO SIGNATURE MATCH' &&
            rawSig.toUpperCase() !== 'MALWARE DNA MATCH' &&
            rawSig.toUpperCase() !== 'KNOWN MALWARE HASH MATCH' &&
            rawSig.toUpperCase() !== 'RADAR SWEEP DETECTION' &&
            rawSig.toUpperCase() !== 'PERSISTENT QUARANTINE ARTIFACT';
        const detectionType =
            item?.detection_type ||
            (isHeuristicHit ? 'heuristic_signature' : 'hash_blacklist');
        const detectionSource =
            item?.detection_source ||
            (isHeuristicHit ? 'heuristics_scanner' : 'spoke_blacklist');
        const osPlatform =
            item?.os_platform ||
            (typeof navigator !== 'undefined'
                ? /win/i.test(navigator.userAgent)
                    ? 'windows'
                    : /mac/i.test(navigator.userAgent)
                        ? 'macos'
                        : /linux/i.test(navigator.userAgent)
                            ? 'linux'
                            : 'desktop'
                : 'desktop');

        const baseRowPayload = {
            artifact_name: artifactName,
            detected_hash: detectedHash,
            signature: cleanSig,
            original_hash_at_import: item?.original_hash_at_import || detectedHash || null,
            original_exists: sourceMoved ? false : Boolean(item?.original_exists),
            original_shredded: Boolean(item?.original_shredded),
            quarantined_file_shredded: Boolean(item?.quarantined_file_shredded),
            detected_at: detectedAt,
            status: normalizedStatus,
        };

        const extendedRowPayload = {
            ...baseRowPayload,
            source_moved: sourceMoved,
            ingest_mode: ingestMode,
            file_size_bytes:
                typeof item?.file_size_bytes === 'number' ? item.file_size_bytes : null,
            file_extension: inferredExt,
            matched_entry: scrubbedMatchedEntry,
            detection_type: detectionType,
            detection_source: detectionSource,
            os_platform: osPlatform,
        };

        let insertedData: any = null;
        let lastError: any = null;

        // Zero-PII Anonymous Routing: ALWAYS submit Threat Manifests via unauthenticated `supabasePublicHub`
        // so user session JWTs and account UUIDs are never attached to malware telemetry.
        const matchedWs = findWorkspaceByIdentifier(state.workspaces || [], wsId);
        const targetGameId =
            matchedWs?.game_id ||
            matchedWs?.schema_id ||
            wsId;
        if (!isStandaloneFork) {
            const anonGw = await supabasePublicHub.functions.invoke('game-gateway', {
                body: {
                    game_id: targetGameId,
                    action: 'submit_anonymous_malware_manifest',
                    payload: extendedRowPayload,
                },
            });
            if (!anonGw?.error && !anonGw?.data?.error && anonGw?.data?.success !== false) {
                insertedData = anonGw.data?.data ?? anonGw.data;
            } else if (anonGw?.error || anonGw?.data?.error) {
                lastError = anonGw?.error || new Error(anonGw?.data?.error);
            }
        }

        // 2. Fallback to direct Spoke client insert (works for unauthenticated / anon Spoke clients)
        if (!insertedData) {
            const spokeClient = await resolveFallbackSpokeClient();
            if (!spokeClient) {
                return {
                    data: null,
                    error: lastError || new Error('Active Spoke database client is not connected.'),
                };
            }
            let { data, error } = await spokeClient
                .from('malware_reports')
                .insert(extendedRowPayload)
                .select();
            if (error) {
                const retryRes = await spokeClient
                    .from('malware_reports')
                    .insert(baseRowPayload)
                    .select();
                data = retryRes.data;
                error = retryRes.error;
            }
            if (error) {
                return { data: null, error };
            }
            insertedData = data;
        }

        if (typeof localStorage !== 'undefined') {
            try {
                const seenMap = JSON.parse(localStorage.getItem('sanctuary_submitted_malware_manifests') || '{}');
                seenMap[incidentId] = Date.now();
                localStorage.setItem('sanctuary_submitted_malware_manifests', JSON.stringify(seenMap));
            } catch { }
        }

        return { data: insertedData, error: null };
    } catch (err: any) {
        console.error('submitThreatManifestToSpoke error:', err);
        return { data: null, error: err };
    }
}

export async function updateThreatManifestShredStatus(
    detectedHash: string,
    updates: {
        original_shredded?: boolean;
        original_exists?: boolean;
        quarantined_file_shredded?: boolean;
        source_moved?: boolean;
    }
): Promise<void> {
    if (!detectedHash) return;
    if (typeof localStorage !== 'undefined') {
        if (
            localStorage.getItem('sanctuary_local_only') === 'true' ||
            localStorage.getItem('sanctuary_share_malware_reports') !== 'true'
        ) {
            return;
        }
    }
    try {
        const spokeClient = await resolveFallbackSpokeClient();
        if (spokeClient) {
            const { error } = await spokeClient
                .from('malware_reports')
                .update(updates)
                .eq('detected_hash', detectedHash);
            if (error && 'source_moved' in updates) {
                const { source_moved: _, ...baseUpdates } = updates;
                await spokeClient
                    .from('malware_reports')
                    .update(baseUpdates)
                    .eq('detected_hash', detectedHash);
            }
        }
    } catch (e) {
        console.warn('Failed to update threat manifest shred status on Spoke:', e);
    }
}
