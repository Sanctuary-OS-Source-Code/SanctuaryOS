import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  if (typeof globalThis.localStorage === "undefined") {
    const mem = new Map<string, string>();
    (globalThis as any).localStorage = {
      getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
      setItem: (k: string, v: string) => {
        mem.set(k, String(v));
      },
      removeItem: (k: string) => {
        mem.delete(k);
      },
      clear: () => {
        mem.clear();
      },
    };
  }
});
import {
  POST_BUILDER_COMMENT_PREFIX,
  computePostBuilderBodySig,
  parseMarkdownIntoReleaseSections,
  stripPostBuilderComment,
  type ParsedVisualPostDoc,
} from "./releaseMarkdownParser";
import { serializeReleaseSectionsToMarkdown } from "../universal/post-editor/postEditorPrimitives";
import {
  ALL_MATERIAL_SYMBOLS,
  searchMaterialSymbols,
} from "../../shared-components/materialSymbolsCatalog";

describe("Visual Post Builder V3 checklist persistence & Material Symbols catalog", () => {
  it("preserves card steps alongside titled sub-blocks even when SANCTUARY_POST_BUILDER_JSON is stripped", () => {
    const doc: ParsedVisualPostDoc = {
      introTitle: "",
      intro: "",
      sections: [
        {
          title: "Part 2: Anatomy of Modern Traps (How They Execute)",
          icon: "bolt",
          description:
            "Recognizing these four specific execution mechanics will save you from 99% of modern attacks.",
          cards: [
            {
              title: 'The "ClickFix" / Fake CAPTCHA Clipboard Hijack',
              icon: "verified_user",
              paragraphs: [
                'You click a link to download a build and hit a "Confirm You Are Human" overlay.',
              ],
              steps: [
                'Press "Win + R" to open Run (or open Terminal/PowerShell)',
                'Press "Ctrl + V" to paste the verification code',
                'Press "Enter"',
              ],
              subItems: [
                {
                  title: "What actually happened",
                  body: "Clicking the fake button copied a malicious script onto your clipboard.",
                },
                {
                  title: "Hard Rule",
                  variant: "danger",
                  body: "No legitimate website will ever ask you to paste commands into a terminal.",
                },
              ],
            },
          ],
        },
      ],
    };

    const serialized = serializeReleaseSectionsToMarkdown(doc);
    expect(serialized).toContain('1. Press "Win + R"');
    expect(serialized).toContain('2. Press "Ctrl + V"');
    expect(serialized).toContain('3. Press "Enter"');

    // Round-trip WITH embedded v3 builder JSON
    const parsedWithMeta = parseMarkdownIntoReleaseSections(serialized);
    expect(parsedWithMeta.sections[0].cards[0].steps).toEqual(doc.sections[0].cards[0].steps);
    expect(parsedWithMeta.sections[0].cards[0].subItems?.map((s) => s.title)).toEqual([
      "What actually happened",
      "Hard Rule",
    ]);

    // Round-trip WITHOUT embedded JSON (simulating Raw / Editor Markdown edit)
    const rawOnly = stripPostBuilderComment(serialized);
    const parsedFromRaw = parseMarkdownIntoReleaseSections(rawOnly);
    expect(parsedFromRaw.sections[0].cards[0].steps).toEqual(doc.sections[0].cards[0].steps);
    expect(parsedFromRaw.sections[0].cards[0].subItems?.map((s) => s.title)).toEqual([
      "What actually happened",
      "Hard Rule",
    ]);
  });

  it("auto-heals legacy v2 embedded drafts where checklist steps degraded into untitled sub-blocks, while preserving v3 intentional untitled sub-blocks", () => {
    const cleanMd = `### Trap Anatomy\n\n- **ClickFix:** Lead explanation.\n  - Step Alpha\n  - Step Beta\n  - **Hard Rule:** Never run clipboard scripts.`;
    const sig = computePostBuilderBodySig(cleanMd);
    const degradedDoc: ParsedVisualPostDoc = {
      introTitle: "",
      intro: "",
      sections: [
        {
          title: "Trap Anatomy",
          cards: [
            {
              title: "ClickFix",
              paragraphs: ["Lead explanation."],
              subItems: [
                { title: "", body: "Step Alpha" },
                { title: "", body: "Step Beta" },
                {
                  title: "Hard Rule",
                  variant: "danger",
                  body: "Never run clipboard scripts.",
                },
              ],
            },
          ],
        },
      ],
    };

    const legacyV2Payload = `${cleanMd}\n\n${POST_BUILDER_COMMENT_PREFIX} ${JSON.stringify({
      v: 2,
      _bodySig: sig,
      doc: degradedDoc,
    })} -->`;
    const healed = parseMarkdownIntoReleaseSections(legacyV2Payload);
    expect(healed.sections[0].cards[0].steps).toEqual(["Step Alpha", "Step Beta"]);
    expect(healed.sections[0].cards[0].subItems?.map((s) => s.title)).toEqual(["Hard Rule"]);

    const explicitV3Payload = `${cleanMd}\n\n${POST_BUILDER_COMMENT_PREFIX} ${JSON.stringify({
      v: 3,
      _bodySig: sig,
      doc: degradedDoc,
    })} -->`;
    const preservedV3 = parseMarkdownIntoReleaseSections(explicitV3Payload);
    expect(preservedV3.sections[0].cards[0].steps).toBeUndefined();
    expect(preservedV3.sections[0].cards[0].subItems?.length).toBe(3);
  });

  it("exposes the full 3,890+ Material Symbols catalog and resolves semantic English queries like 'hammer'", () => {
    expect(ALL_MATERIAL_SYMBOLS.length).toBeGreaterThan(3800);

    const hammerMatches = searchMaterialSymbols("hammer");
    expect(hammerMatches.length).toBeGreaterThan(5);
    expect(hammerMatches.slice(0, 8)).toEqual(
      expect.arrayContaining(["hardware", "gavel", "handyman", "construction", "build"])
    );

    const malwareMatches = searchMaterialSymbols("infostealer");
    expect(malwareMatches.slice(0, 10)).toEqual(
      expect.arrayContaining(["skull", "gpp_bad", "coronavirus", "bug_report"])
    );
  });
});
