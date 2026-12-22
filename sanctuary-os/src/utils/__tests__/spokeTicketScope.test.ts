import { describe, it, expect } from "vitest";
import {
  collectActiveSpokeIdentifiers,
  filterTicketsForActiveSpoke,
  getTicketSpokeBindings,
  isTicketVisibleInActiveSpoke,
} from "../spokeTicketScope";

const VIEWER = "user-1";
const SPOKE_A = { activeWorkspaceId: "game-a", activeWs: { id: "game-a", game_id: "game-a", schema_id: "ALPHA" } };
const SPOKE_B = { activeWorkspaceId: "game-b", activeWs: { id: "game-b", game_id: "game-b", schema_id: "beta" } };

const sandboxPartnerApp = {
  id: "app-b",
  author_id: VIEWER,
  ticket_type: "Partner Spoke Application",
  title: "[Partner Spoke] Spoke B (Sandbox Simulation)",
  metadata: {
    partner_application: {
      proposed_schema_id: "BETA",
      is_sandbox_test: true,
      // Shares Spoke A's database coordinates — must never bind via URL.
      supabase_url: "https://spoke-a.example.co",
    },
  },
};

const legacyGenericTicket = {
  id: "generic-1",
  author_id: VIEWER,
  ticket_type: "Bug Reports - OS",
  title: "Test Ticket",
  metadata: { custom_fields: {}, target_mod_id: null },
};

const wayfinderTicketA = {
  id: "wf-a",
  author_id: VIEWER,
  ticket_type: "Spoke Gateway",
  title: "Gateway question",
  metadata: { source_domain: "spoke_support", spoke_id: "game-a" },
};

const wayfinderUnboundTicket = {
  id: "wf-unbound",
  author_id: VIEWER,
  ticket_type: "Spoke Gateway",
  title: "Generic Wayfinder question",
  metadata: { source_domain: "spoke_support", spoke_id: null },
};

describe("spokeTicketScope", () => {
  it("collects active Spoke identifiers case-insensitively", () => {
    expect([...collectActiveSpokeIdentifiers(SPOKE_A)].sort()).toEqual(["alpha", "game-a"]);
  });

  it("never binds partner applications by supabase url", () => {
    expect(getTicketSpokeBindings(sandboxPartnerApp)).toEqual(["beta"]);
    expect(isTicketVisibleInActiveSpoke(sandboxPartnerApp, SPOKE_A, VIEWER)).toBe(false);
    expect(isTicketVisibleInActiveSpoke(sandboxPartnerApp, SPOKE_B, VIEWER)).toBe(true);
  });

  it("hides another Spoke's bound tickets", () => {
    expect(isTicketVisibleInActiveSpoke(wayfinderTicketA, SPOKE_A, VIEWER)).toBe(true);
    expect(isTicketVisibleInActiveSpoke(wayfinderTicketA, SPOKE_B, VIEWER)).toBe(false);
  });

  it("hides unbound OS-wide tickets but keeps the viewer's unbound Wayfinder tickets", () => {
    expect(isTicketVisibleInActiveSpoke(legacyGenericTicket, SPOKE_A, VIEWER)).toBe(false);
    expect(isTicketVisibleInActiveSpoke(wayfinderUnboundTicket, SPOKE_A, VIEWER)).toBe(true);
    expect(isTicketVisibleInActiveSpoke(wayfinderUnboundTicket, SPOKE_A, "someone-else")).toBe(false);
  });

  it("excludes legal / DMCA tickets even when bound to the active Spoke", () => {
    const dmca = {
      id: "dmca",
      author_id: VIEWER,
      ticket_type: "Direct Contact - Legal & Compliance",
      title: "[Legal • DMCA §512(c)(3)] Spoke A",
      metadata: { dmca_notice_id: "n1", target_spoke_id: "game-a" },
    };
    expect(isTicketVisibleInActiveSpoke(dmca, SPOKE_A, VIEWER)).toBe(false);
  });

  it("filters a mixed list for the active Spoke", () => {
    const list = [sandboxPartnerApp, legacyGenericTicket, wayfinderTicketA, wayfinderUnboundTicket];
    expect(filterTicketsForActiveSpoke(list, SPOKE_A, VIEWER).map((t) => t.id)).toEqual([
      "wf-a",
      "wf-unbound",
    ]);
  });
});
