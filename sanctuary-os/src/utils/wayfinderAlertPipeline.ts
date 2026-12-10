import { findWorkspaceByIdentifier } from "../supabase";
import { useStore } from "../store";

export const INTERNAL_HUB_BROADCAST_CATEGORIES = new Set([
  "PipelineConfig",
  "KeeperPipelineConfig",
  "SpokeDonationConfig",
  "MonthlyDonationLedger",
  "CoreTitleAreaConfig",
  "EULA",
  "Privacy",
  "Terms",
  "PartnersAgreement",
  "ComplianceProtocol",
  "ReleasePost_Public",
  "ReleasePost_Dev",
  "ReleaseArchive_Public",
  "ReleaseArchive_Dev",
  "ReleaseChangelog_Public",
  "ReleaseChangelog_Dev",
  "ReleaseNotesBlog",
]);

export const WAYFINDER_ALERT_CATEGORIES = [
  "Alert",
  "Game Version Alert",
  "Malware Alert",
  "Artifact Alert",
  "System Alert",
  "Security Alert",
] as const;

export const WAYFINDER_DIRECTIVE_CATEGORIES = [
  "Update",
  "Info",
  "Information",
  "Alert",
  "Game Version Alert",
  "Malware Alert",
  "Artifact Alert",
  "Game Issue",
  "Mod Issue",
  "Announcement",
  "System Alert",
  "Security Alert",
  "Event",
  "System",
] as const;

export interface ForwardableBroadcastTemplate {
  title: string;
  description?: string | null;
  content: string;
  delivery_method?: "Dispatch" | "Alert";
  category?: string;
  is_urgent?: boolean;
  action_required?: string;
  image_url?: string | null;
  code_snippet?: string | null;
}

export interface ActiveSpokeAudienceContext {
  spokeId?: string | null;
  spokeName?: string | null;
  schemaId?: string | null;
  schemaDisplayName?: string | null;
}

export function resolveActiveSpokeAudienceContext(): ActiveSpokeAudienceContext {
  const state = useStore.getState();
  const activeWs = findWorkspaceByIdentifier(state.workspaces, state.activeWorkspaceId);
  const schema = state.activeGameSchema;
  return {
    spokeId: activeWs?.id || activeWs?.game_id || state.activeWorkspaceId || null,
    spokeName: activeWs?.name || schema?.display_name || schema?.name || null,
    schemaId: activeWs?.schema_id || schema?.game_id || schema?.id || null,
    schemaDisplayName: schema?.display_name || schema?.name || null,
  };
}

export function parseBroadcastAudienceTokens(rawAudience: unknown): string[] {
  if (!rawAudience) return [];
  if (Array.isArray(rawAudience)) {
    return rawAudience
      .flatMap((entry) => String(entry || "").split(","))
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const str = String(rawAudience).trim();
  if (!str) return [];
  if (str.startsWith("[") && str.endsWith("]")) {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return parsed
          .flatMap((entry) => String(entry || "").split(","))
          .map((s) => s.trim())
          .filter(Boolean);
      }
    } catch {
      // Fall through to comma split
    }
  }
  return str
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function extractOfficialPartnerSpokeNames(
  workspaces: unknown,
  extraNames?: string[] | null
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const pushName = (raw: unknown) => {
    const clean = String(raw || "").replace(/\s+/g, " ").trim();
    const lower = clean.toLowerCase();
    if (!clean || lower === "default" || lower === "default_workspace") return;
    if (seen.has(lower)) return;
    seen.add(lower);
    out.push(clean);
  };

  if (Array.isArray(extraNames)) {
    for (const n of extraNames) pushName(n);
  }

  const wsList = Array.isArray(workspaces)
    ? workspaces
    : workspaces && typeof workspaces === "object"
      ? Object.values(workspaces as Record<string, any>)
      : [];
  for (const ws of wsList) {
    if (!ws || typeof ws !== "object") continue;
    const wsId = String(ws.id || "").trim().toLowerCase();
    if (!wsId || wsId === "default_workspace" || wsId.startsWith("ext_")) continue;
    if (ws.is_external_spoke === true || ws.is_external === true) continue;
    pushName(ws.name);
  }

  return out;
}

export function isAllBroadcastWayfindersSelected(
  rawAudience: unknown,
  knownSpokeNames: string[] = []
): boolean {
  const tokens = parseBroadcastAudienceTokens(rawAudience);
  if (tokens.length === 0) return true;

  const lowerTokens = tokens.map((tok) => tok.toLowerCase().replace(/\s+/g, " ").trim());
  const globalSet = new Set([
    "all",
    "all communities",
    "all spokes",
    "all citizens",
    "all roles",
    "all users",
    "all wayfinders",
    "wayfinders",
    "spoke wayfinders",
    "global",
    "public",
    "everyone",
  ]);
  if (lowerTokens.some((tok) => globalSet.has(tok))) {
    return true;
  }

  const lowerTokenSet = new Set(lowerTokens);
  const hasAllSpokeRoles =
    lowerTokenSet.has("citizens") &&
    lowerTokenSet.has("masons") &&
    (lowerTokenSet.has("oversight") || lowerTokenSet.has("senior architects")) &&
    lowerTokenSet.has("wayfinders");
  if (hasAllSpokeRoles) {
    return true;
  }

  const cleanSpokes = knownSpokeNames
    .map((n) => String(n || "").toLowerCase().replace(/\s+/g, " ").trim())
    .filter((n) => Boolean(n) && n !== "default" && n !== "default_workspace");

  if (cleanSpokes.length > 0) {
    const coversAllKnownSpokes = cleanSpokes.every(
      (spoke) =>
        lowerTokenSet.has(spoke) ||
        lowerTokenSet.has(`${spoke} wayfinder`) ||
        lowerTokenSet.has(`${spoke} wayfinders`)
    );
    const minRequiredForCollapse = cleanSpokes.length === 1 ? 2 : cleanSpokes.length;
    if (coversAllKnownSpokes && lowerTokens.length >= minRequiredForCollapse) {
      return true;
    }
  }

  return false;
}

export function formatBroadcastAudienceSummary(
  rawAudience: unknown,
  knownSpokeNames: string[] = [],
  options?: {
    allLabel?: string;
    oversightLabel?: string;
    maxInline?: number;
  }
): {
  isAll: boolean;
  display: string;
  items: string[];
} {
  const allLabel = options?.allLabel || "All";
  const oversightLabel = options?.oversightLabel || "Oversight";
  const maxInline = options?.maxInline;

  const items = parseBroadcastAudienceTokens(rawAudience).map((tok) =>
    tok.toLowerCase() === "senior architects" ? oversightLabel : tok
  );

  if (isAllBroadcastWayfindersSelected(rawAudience, knownSpokeNames)) {
    return {
      isAll: true,
      display: allLabel,
      items: items.length > 0 ? items : [allLabel],
    };
  }

  const display =
    typeof maxInline === "number" && maxInline > 0 && items.length > maxInline
      ? `${items.slice(0, maxInline).join(", ")} +${items.length - maxInline}`
      : items.join(", ");

  return {
    isAll: false,
    display: display || allLabel,
    items,
  };
}

export function isInternalHubBroadcastRow(post: any): boolean {
  const cat = String(post?.category || "").trim();
  if (INTERNAL_HUB_BROADCAST_CATEGORIES.has(cat)) return true;
  const aud = String(post?.target_audience || "").trim();
  if (aud.startsWith("Internal_") || aud === "Dev") return true;
  return false;
}

export function matchesWayfinderBroadcastAudience(
  post: any,
  ctx?: ActiveSpokeAudienceContext
): boolean {
  if (!post || isInternalHubBroadcastRow(post)) return false;

  const resolvedCtx = ctx || resolveActiveSpokeAudienceContext();
  const tokens = parseBroadcastAudienceTokens(post.target_audience);
  if (tokens.length === 0) return true;

  const lowerTokens = tokens.map((tok) => tok.toLowerCase().replace(/\s+/g, " ").trim());

  const globalMatches = new Set([
    "all",
    "all communities",
    "all spokes",
    "wayfinder",
    "wayfinders",
    "all wayfinders",
    "spoke wayfinders",
  ]);
  if (lowerTokens.some((tok) => globalMatches.has(tok))) {
    return true;
  }

  const candidateBases = [
    resolvedCtx.spokeName,
    resolvedCtx.schemaDisplayName,
    resolvedCtx.schemaId,
  ]
    .map((v) => String(v || "").toLowerCase().replace(/\s+/g, " ").trim())
    .filter((v) => Boolean(v) && v !== "default" && v !== "default_workspace");

  const exactAllowed = new Set<string>();
  for (const base of candidateBases) {
    exactAllowed.add(base);
    exactAllowed.add(`${base} wayfinder`);
    exactAllowed.add(`${base} wayfinders`);
  }
  const spokeIdClean = String(resolvedCtx.spokeId || "").trim().toLowerCase();
  if (spokeIdClean && spokeIdClean !== "default_workspace") {
    exactAllowed.add(spokeIdClean);
    exactAllowed.add(`spoke:${spokeIdClean}`);
  }

  return lowerTokens.some((tok) => exactAllowed.has(tok));
}

export function isBroadcastUrgentOrAlert(post: any): boolean {
  if (!post) return false;
  const isPinned = post.is_pinned === true || String(post.is_pinned).toLowerCase() === "true";
  if (isPinned) return true;
  const cat = String(post.category || "").toLowerCase();
  return cat.includes("alert");
}

function normalizeSpokeCategoryFromKeeperPost(
  rawCategory: string,
  deliveryMethod: "Alert" | "Dispatch"
): string {
  const trimmed = String(rawCategory || "").trim();
  const lower = trimmed.toLowerCase();
  if (deliveryMethod === "Alert") {
    if (lower === "game version alert") return "Game Version Alert";
    if (lower === "malware alert") return "Malware Alert";
    if (lower === "artifact alert") return "Artifact Alert";
    return "Alert";
  }
  if (lower === "info" || lower === "information" || lower === "announcement") {
    return "Information";
  }
  if (lower === "event") return "Event";
  return "Update";
}

export function parseForwardableCitizenTemplate(
  post: any
): ForwardableBroadcastTemplate | null {
  if (!post?.forwardable_template) return null;
  let raw = post.forwardable_template;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== "object") return null;
  const cleanBody = String(raw.content || "").trim();
  if (!cleanBody) return null;
  const cleanTitle = String(raw.title || post.title || "").trim();
  const deliveryMethod: "Alert" | "Dispatch" =
    raw.delivery_method === "Alert" ||
    Boolean(raw.is_urgent) ||
    String(raw.category || "")
      .toLowerCase()
      .includes("alert")
      ? "Alert"
      : "Dispatch";

  return {
    title: cleanTitle,
    description: raw.description ? String(raw.description).trim().slice(0, 250) : "",
    content: cleanBody,
    delivery_method: deliveryMethod,
    category: normalizeSpokeCategoryFromKeeperPost(
      String(raw.category || post.category || "Update"),
      deliveryMethod
    ),
    is_urgent: Boolean(raw.is_urgent),
    action_required: String(raw.action_required || "No Action Required").trim(),
    image_url: raw.image_url ? String(raw.image_url).trim() : "",
    code_snippet: raw.code_snippet ? String(raw.code_snippet) : "",
  };
}

export function hasForwardableCitizenTemplate(post: any): boolean {
  return parseForwardableCitizenTemplate(post) !== null;
}

/**
 * 1-click copies the attached clean Keepers `forwardable_template` into a fresh
 * Wayfinder Spoke Dispatch draft targeted at `{Citizens}`, switches to
 * Wayfinder Operations -> Dispatch, and opens the post editor immediately.
 */
export function copyKeeperTemplateToWayfinderPost(
  post: any,
  options?: {
    onNavigateToWayfinderDispatch?: () => void;
    statusToast?: string;
  }
): boolean {
  const tpl = parseForwardableCitizenTemplate(post);
  if (!tpl) return false;

  const deliveryMethod: "Alert" | "Dispatch" =
    tpl.delivery_method === "Alert" ? "Alert" : "Dispatch";

  const nextDraft = {
    _draftVersion: 4,
    _autoOpenEditor: true,
    _copiedFromKeeperId: post?.id || null,
    title: tpl.title,
    description: String(tpl.description || "").slice(0, 250),
    content: tpl.content,
    targetAudience: ["Citizens"],
    category:
      tpl.category || (deliveryMethod === "Alert" ? "Alert" : "Update"),
    actionRequired: tpl.action_required || "No Action Required",
    pollData: null,
    imageUrl: tpl.image_url || "",
    codeSnippet: tpl.code_snippet || "",
    deliveryMethod,
    isUrgent: Boolean(tpl.is_urgent),
    isActive: true,
  };

  const store = useStore.getState();
  store.setWayfinderDrafts((prev: Record<string, any>) => ({
    ...prev,
    new: nextDraft,
  }));
  store.setIsAlertsOpen(false);

  if (options?.onNavigateToWayfinderDispatch) {
    options.onNavigateToWayfinderDispatch();
  } else {
    if (store.view !== "Wayfinder") {
      store.setView("Wayfinder");
    }
    store.setWayfinderActiveTab("wf_comms_title");
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sanctuary-open-wayfinder-draft"));
  }

  if (options?.statusToast) {
    store.pushStatus(options.statusToast, "success");
  }
  return true;
}
