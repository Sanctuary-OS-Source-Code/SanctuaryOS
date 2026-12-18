import { describe, expect, it } from "vitest";
import {
  buildFallbackSchemaRecipes,
  buildWebFallbackShowcaseMesh,
  computeCreatorResourceHashes,
  decodeBase64ToFloat32Array,
  decodeBase64ToUint32Array,
} from "../creatorStudioClient";

describe("creatorStudioClient", () => {
  it("computes deterministic FNV-1, FNV-1a, JOAAT, and CRC32 hashes on Web fallback", async () => {
    const res = await computeCreatorResourceHashes("MasonCreator:Custom_Table_01");
    expect(res.normalized_lower).toBe("masoncreator:custom_table_01");
    expect(res.fnv1_32_hex).toMatch(/^0x[0-9A-F]{8}$/);
    expect(res.fnv1a_32_hex).toMatch(/^0x[0-9A-F]{8}$/);
    expect(res.fnv1_64_hex).toMatch(/^0x[0-9A-F]{16}$/);
    expect(res.fnv1_64_high_bit_hex).toMatch(/^0x[89ABCDEF][0-9A-F]{15}$/);
    expect(res.joaat_32_hex).toMatch(/^0x[0-9A-F]{8}$/);
    expect(res.crc32_hex).toMatch(/^0x[0-9A-F]{8}$/);

    // Case-insensitive parity
    const lowerRes = await computeCreatorResourceHashes("masoncreator:custom_table_01");
    expect(lowerRes.fnv1_64_high_bit_hex).toBe(res.fnv1_64_high_bit_hex);
    expect(lowerRes.crc32_hex).toBe(res.crc32_hex);
  });

  it("derives universal game-agnostic starter recipes", () => {
    const recipes = buildFallbackSchemaRecipes();
    expect(recipes.length).toBeGreaterThanOrEqual(4);
    expect(recipes.some((r) => r.workflow_kind === "vanilla_clone")).toBe(true);
    expect(recipes.some((r) => r.workflow_kind === "data_override")).toBe(true);
  });

  it("generates and decodes interleaved 9-float WebGL2 3D geometry buffers cleanly", () => {
    const mesh = buildWebFallbackShowcaseMesh();
    expect(mesh.vertex_count).toBeGreaterThan(20);
    expect(mesh.triangle_count).toBeGreaterThan(20);
    expect(mesh.is_rigged).toBe(true);

    const vBuf = decodeBase64ToFloat32Array(mesh.interleaved_vertices_f32_b64);
    const iBuf = decodeBase64ToUint32Array(mesh.indices_u32_b64);
    expect(vBuf.length).toBe(mesh.vertex_count * 9);
    expect(iBuf.length).toBe(mesh.triangle_count * 3);
  });
});
