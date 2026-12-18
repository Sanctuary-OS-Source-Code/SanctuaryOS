import { beforeAll, describe, expect, it } from "vitest";
import {
  applyCardSizeToDocument,
  isHandheldOrDeckViewport,
  normalizeCardSize,
} from "../cardSize";

let parseTicketPresentation: typeof import("../../components/universal/SupportTicketCard").parseTicketPresentation;

beforeAll(async () => {
  if (typeof globalThis.localStorage === "undefined") {
    const mem = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => mem.set(k, String(v)),
      removeItem: (k: string) => mem.delete(k),
      clear: () => mem.clear(),
    };
  }
  const mod = await import("../../components/universal/SupportTicketCard");
  parseTicketPresentation = mod.parseTicketPresentation;
});

describe("cardSize global engine", () => {
  it("normalizes card size tokens with auto fallback", () => {
    expect(normalizeCardSize("small")).toBe("small");
    expect(normalizeCardSize("MEDIUM")).toBe("medium");
    expect(normalizeCardSize(" large ")).toBe("large");
    expect(normalizeCardSize("auto")).toBe("auto");
    expect(normalizeCardSize("unknown")).toBe("auto");
    expect(normalizeCardSize(null)).toBe("auto");
  });

  it("detects Steam Deck (1280x800 / SteamOS) vs desktop and mobile viewports", () => {
    expect(isHandheldOrDeckViewport(1280, 800, "Mozilla/5.0 (X11; Linux x86_64)")).toBe(true);
    expect(isHandheldOrDeckViewport(1920, 1080, "Mozilla/5.0 Steam Deck")).toBe(true);
    expect(isHandheldOrDeckViewport(1920, 1080, "Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(
      false
    );
    expect(isHandheldOrDeckViewport(390, 844, "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)")).toBe(
      false
    );
  });

  it("applies card size onto documentElement dataset when document exists", () => {
    const resolved = applyCardSizeToDocument("small");
    expect(resolved).toBe("small");
    if (typeof document !== "undefined" && document.documentElement) {
      expect(document.documentElement.dataset.saCardSize).toBe("small");
    }
  });
});

describe("parseTicketPresentation structured form extraction", () => {
  const t = (_k: string, fallback?: string) => fallback || _k;

  it("extracts clean vision summary instead of raw key-value dump for partner_application tickets", () => {
    const ticket = {
      title: "[Partner Spoke] Test (Sandbox Simulation)",
      description:
        "Target Game & Engine: Test (Sandbox Simulation)\nProposed Schema ID: TEST\nPrimary Mod File Formats: .zip, .json\n\nWorkspace Scope & Governance Plan:\nSandbox simulation linked to the Test Spoke node.",
      metadata: {
        partner_application: {
          game_title: "Test (Sandbox Simulation)",
          proposed_schema_id: "TEST",
          vision_summary: "Sandbox simulation linked to the Test Spoke node.",
        },
      },
    };
    const parsed = parseTicketPresentation(ticket, t);
    expect(parsed.channelBadge).toBe("Partner Spoke");
    expect(parsed.cleanTitle).toBe("Test (Sandbox Simulation)");
    expect(parsed.previewText).toBe("Sandbox simulation linked to the Test Spoke node.");
    expect(parsed.previewText).not.toContain("Target Game & Engine:");
  });

  it("strips redundant preamble lines from feedback_meta tickets", () => {
    const ticket = {
      title: "[Feedback] Card Size Request",
      description:
        "Platform: Desktop\nStream: UI / UX\nSentiment: Constructive\n\nCards should support Auto, Small, Medium, and Large.",
      metadata: {
        feedback_meta: {
          platform: "Desktop",
          stream: "UI / UX",
          sentiment: "Constructive",
        },
      },
    };
    const parsed = parseTicketPresentation(ticket, t);
    expect(parsed.previewText).toBe("Cards should support Auto, Small, Medium, and Large.");
  });
});

describe("parseMarkdownIntoReleaseSections visual table and callout templates", () => {
  it("parses Markdown pipe tables into structured Visual Bento comparison cards with zero raw pipe dumps", async () => {
    const { parseMarkdownIntoReleaseSections } = await import(
      "../../components/release-notes/releaseMarkdownParser"
    );
    const md = [
      "## Why Switch To Sanctuary OS",
      "### Feature-By-Feature Player Comparison",
      "| Capability | Legacy Portals & Managers | Sanctuary OS |",
      "|:---|:---|:---|",
      "| **Disk & Drive Flexibility** | Hardlinks fail across drives | **Symlink Airgap 2.5**: Zero-byte OS symlinks |",
      "| **Multi-Game Support** | Separate managers per game | **Universal Schema Forge**: 27 built-in presets |",
      "",
      "> [!TIP] Zero Platform Tax",
      "> Creators keep 100% of supporter revenue.",
    ].join("\n");

    const parsed = parseMarkdownIntoReleaseSections(md);
    const compSec = parsed.sections.find((s) =>
      s.title.includes("Feature-By-Feature Player Comparison")
    );
    expect(compSec).toBeDefined();
    expect(compSec!.cards.length).toBe(3);
    expect(compSec!.cards[0].title).toBe("Disk & Drive Flexibility");
    expect(compSec!.cards[0].subItems?.length).toBe(2);
    expect(compSec!.cards[0].subItems?.[0].title).toBe("Legacy Portals & Managers");
    expect(compSec!.cards[0].subItems?.[1].title).toBe("Sanctuary OS");
    expect(compSec!.cards[0].subItems?.[1].variant).toBe("tip");
    expect(compSec!.cards[2].title).toBe("Zero Platform Tax");
    expect(compSec!.cards[2].variant).toBe("tip");
  });
});

