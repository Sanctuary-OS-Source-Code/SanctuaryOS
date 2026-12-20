import { describe, expect, it } from "vitest";
import {
  detectWorkbenchFormat,
  parseStructuredConfig,
} from "../workbench/workbenchFormatUtils";

describe("detectWorkbenchFormat & parseStructuredConfig", () => {
  it("sniffs JSON payloads stored inside generic .cfg / .conf / .txt files", () => {
    const sampleA = JSON.stringify(
      {
        GroupA: { Adult: 0, Child: 1 },
        GroupB: { Adult: 0, Child: 2 },
      },
      null,
      4
    );
    const sampleB = JSON.stringify(
      {
        GroupA: { Adult: 6, Child: 1 },
        GroupB: { Adult: 0, Child: 2 },
      },
      null,
      4
    );

    expect(detectWorkbenchFormat("settings.cfg", sampleA)).toBe("jsonc");
    expect(detectWorkbenchFormat("settings.conf", `\uFEFF${sampleA}`)).toBe("jsonc");
    expect(detectWorkbenchFormat("settings.txt", sampleA)).toBe("jsonc");

    const parsedA = parseStructuredConfig(sampleA, "settings.cfg");
    const parsedB = parseStructuredConfig(sampleB, "settings.cfg");
    expect(parsedA.format).toBe("jsonc");
    expect(parsedA.data.GroupA.Adult).toBe(0);
    expect(parsedB.data.GroupA.Adult).toBe(6);
    expect(parsedB.data.GroupB.Adult).toBe(0);
  });

  it("keeps standard INI payloads inside .cfg / .ini files as INI", () => {
    const iniText = "[Display]\nFullscreen = true\nWidth = 1920\n";
    expect(detectWorkbenchFormat("engine.cfg", iniText)).toBe("ini");
    const parsed = parseStructuredConfig(iniText, "engine.cfg");
    expect(parsed.format).toBe("ini");
    expect(parsed.data["Display::Fullscreen"]).toBe(true);
    expect(parsed.data["Display::Width"]).toBe(1920);
  });

  it("sniffs XML payloads stored inside generic .cfg files", () => {
    const xmlText = `<?xml version="1.0" encoding="utf-8"?>\n<Config><Enabled>true</Enabled></Config>`;
    expect(detectWorkbenchFormat("prefs.cfg", xmlText)).toBe("xml");
  });
});
