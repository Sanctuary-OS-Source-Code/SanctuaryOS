/**
 * Spoke Ticket Scope — isolates Keepers support tickets (`keeper_tickets`) to the
 * ACTIVE Spoke inside Wayfinder views (Spoke Control Needs Attention lane, Keepers
 * Support tab, Wayfinder Keeper side panel).
 *
 * Binding is resolved ONLY from explicit identifiers stamped on the ticket (Hub game id
 * / schema id). Supabase URLs are intentionally NOT used as a binding signal: sandbox /
 * simulation Partner Spoke applications may reuse a live Spoke's database coordinates,
 * which would otherwise leak one Spoke's tickets into another Spoke's Wayfinder.
 */

export interface SpokeScopedTicket {
  id?: string;
  author_id?: string | null;
  ticket_type?: string | null;
  title?: string | null;
  description?: string | null;
  metadata?: any;
}

export interface ActiveSpokeScope {
  activeWorkspaceId?: string | null;
  activeWs?: {
    id?: string | null;
    game_id?: string | null;
    schema_id?: string | null;
  } | null;
}

/** Ticket metadata source stamped by the Wayfinder Keepers Support composer. */
export const WAYFINDER_SPOKE_SUPPORT_SOURCE = "spoke_support";

const NON_BINDING_IDS = new Set(["", "default", "default_schema", "default_workspace", "web", "null", "undefined"]);

function normId(raw: unknown): string {
  const clean = String(raw ?? "").trim().toLowerCase();
  return NON_BINDING_IDS.has(clean) ? "" : clean;
}

/** Every identifier that refers to the active Spoke (workspace id, Hub game id, schema id). */
export function collectActiveSpokeIdentifiers(scope: ActiveSpokeScope): Set<string> {
  const ids = new Set<string>();
  [
    scope.activeWorkspaceId,
    scope.activeWs?.id,
    scope.activeWs?.game_id,
    scope.activeWs?.schema_id,
  ].forEach((raw) => {
    const n = normId(raw);
    if (n) ids.add(n);
  });
  return ids;
}

function isPartnerApplicationTicket(ticket: SpokeScopedTicket): boolean {
  const typeStr = String(ticket.ticket_type || "").toLowerCase();
  const titleStr = String(ticket.title || "").toLowerCase();
  return (
    Boolean(ticket.metadata?.partner_application) ||
    typeStr === "partner spoke application" ||
    titleStr.startsWith("[partner spoke]")
  );
}

/** Explicit Spoke identifiers a ticket is bound to (game id / schema id fields only). */
export function getTicketSpokeBindings(ticket: SpokeScopedTicket): string[] {
  const meta = ticket?.metadata || {};
  const pApp = meta.partner_application || {};
  const raw = [
    meta.spoke_id,
    meta.target_spoke_id,
    meta.spoke_game_id,
    meta.spoke_schema_id,
    meta.game_id,
    meta.schema_id,
    pApp.approved_game_id,
    pApp.approved_schema_id,
    pApp.proposed_schema_id,
  ];
  const out: string[] = [];
  raw.forEach((value) => {
    const n = normId(value);
    if (n && !out.includes(n)) out.push(n);
  });
  return out;
}

/** Legal / DMCA / Keeper application tickets never belong in a Spoke Wayfinder support queue. */
function isGloballyExcluded(ticket: SpokeScopedTicket): boolean {
  const typeStr = String(ticket.ticket_type || "").toLowerCase();
  const catStr = String(ticket.metadata?.category || "").toLowerCase();
  const titleStr = String(ticket.title || "").toLowerCase();
  const descStr = String(ticket.description || "").toLowerCase();
  if (ticket.metadata?.dmca_notice_id) return true;
  if (typeStr.includes("legal & compliance") || catStr.includes("legal & compliance")) {
    return true;
  }
  if (
    (typeStr.includes("direct contact") || catStr.includes("direct contact")) &&
    (descStr.includes("512(c)(3)") || descStr.includes("dmca") || titleStr.includes("dmca"))
  ) {
    return true;
  }
  if (
    Boolean(ticket.metadata?.keeper_application) ||
    typeStr === "keeper application" ||
    titleStr.startsWith("[keeper application]")
  ) {
    return true;
  }
  return false;
}

/**
 * Whether a Keepers support ticket may appear in the ACTIVE Spoke's Wayfinder views.
 *
 * - Tickets bound to a Spoke (game id / schema id) show ONLY in that Spoke.
 * - Partner Spoke applications without a matching binding never show.
 * - Unbound tickets show only when authored by the current user AND filed from the
 *   Wayfinder Keepers Support composer (`source_domain === "spoke_support"`). Generic
 *   OS-wide tickets (Citizen support, Bug Reports) remain in the Citizen ticket views.
 */
export function isTicketVisibleInActiveSpoke(
  ticket: SpokeScopedTicket,
  scope: ActiveSpokeScope,
  currentUserId?: string | null
): boolean {
  if (!ticket) return false;
  if (isGloballyExcluded(ticket)) return false;

  const activeIds = collectActiveSpokeIdentifiers(scope);
  const bindings = getTicketSpokeBindings(ticket);

  if (bindings.length > 0) {
    return bindings.some((b) => activeIds.has(b));
  }

  if (isPartnerApplicationTicket(ticket)) return false;

  const authoredByViewer =
    Boolean(currentUserId) && String(ticket.author_id || "") === String(currentUserId);
  const filedFromWayfinder =
    String(ticket.metadata?.source_domain || "").toLowerCase() === WAYFINDER_SPOKE_SUPPORT_SOURCE;
  return authoredByViewer && filedFromWayfinder;
}

export function filterTicketsForActiveSpoke<T extends SpokeScopedTicket>(
  tickets: T[] | null | undefined,
  scope: ActiveSpokeScope,
  currentUserId?: string | null
): T[] {
  if (!Array.isArray(tickets)) return [];
  return tickets.filter((tk) => isTicketVisibleInActiveSpoke(tk, scope, currentUserId));
}
