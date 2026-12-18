import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "./envUtils";

export interface CreatorResourceHashSuite {
  input: string;
  normalized_lower: string;
  fnv1_32_hex: string;
  fnv1_32_dec: string;
  fnv1a_32_hex: string;
  fnv1_64_hex: string;
  fnv1_64_dec: string;
  fnv1_64_high_bit_hex: string;
  fnv1_64_high_bit_dec: string;
  fnv1a_64_hex: string;
  joaat_32_hex: string;
  crc32_hex: string;
  sha256_prefix_64_hex: string;
}

export interface SchemaRecipeStarterFile {
  relative_path: string;
  content_template: string;
}

export interface SchemaCreatorRecipe {
  id: string;
  title: string;
  title_lexicon_key?: string | null;
  description: string;
  desc_lexicon_key?: string | null;
  icon?: string | null;
  difficulty?: string | null;
  workflow_kind: string;
  target_extension?: string | null;
  scaffold_folders?: string[];
  starter_files?: SchemaRecipeStarterFile[];
  coach_steps?: string[];
}

export interface SandboxProjectCoachState {
  schema_version: number;
  project_folder: string;
  project_name: string;
  recipe_id: string;
  recipe_title: string;
  workflow_kind: string;
  coach_mode: "guided" | "pro" | string;
  active_step: number;
  completed_steps: string[];
  has_container_project: boolean;
  compiled_output_file?: string | null;
  created_at: string;
  updated_at: string;
}

export interface VirtualContainerDescriptor {
  container_path: string;
  display_name: string;
  relative_hint: string;
  source_lane: "sandbox" | "vanilla" | string;
  extension: string;
  size_bytes: number;
  codec_family: string;
  writable_compile_supported: boolean;
}

export interface VirtualContainerEntry {
  entry_id: string;
  display_key: string;
  inferred_label: string;
  asset_kind: "xml" | "json" | "text" | "image" | "nested_archive" | "binary" | string;
  compressed_size: number;
  uncompressed_size: number;
  is_compressed: boolean;
  is_nested_container: boolean;
  nested_virtual_path?: string | null;
}

export interface VirtualEntryPreview {
  entry_id: string;
  display_key: string;
  inferred_label: string;
  asset_kind: string;
  size_bytes: number;
  text_preview?: string | null;
  image_data_url?: string | null;
  hex_preview: string;
  referenced_keys: string[];
}

export interface ContainerWorkspaceEntryMapping {
  entry_id: string;
  original_entry_id: string;
  workspace_rel_file: string;
  label: string;
  asset_kind: string;
  compress_on_build: boolean;
}

export interface CloneAndCompileResult {
  project_folder: string;
  project_dir: string;
  compiled_output_path: string;
  cloned_entry_count: number;
  dependency_linked_count: number;
  workspace_files: string[];
}

function computeWebFallbackHashes(input: string): CreatorResourceHashSuite {
  const lower = input.trim().toLowerCase();
  const bytes = new TextEncoder().encode(lower);

  let fnv1_32 = 0x811c9dc5 >>> 0;
  let fnv1a_32 = 0x811c9dc5 >>> 0;
  let joaat = 0 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    fnv1_32 = Math.imul(fnv1_32, 0x01000193) >>> 0;
    fnv1_32 = (fnv1_32 ^ b) >>> 0;
    fnv1a_32 = (fnv1a_32 ^ b) >>> 0;
    fnv1a_32 = Math.imul(fnv1a_32, 0x01000193) >>> 0;
    joaat = (joaat + b) >>> 0;
    joaat = (joaat + (joaat << 10)) >>> 0;
    joaat = (joaat ^ (joaat >>> 6)) >>> 0;
  }
  joaat = (joaat + (joaat << 3)) >>> 0;
  joaat = (joaat ^ (joaat >>> 11)) >>> 0;
  joaat = (joaat + (joaat << 15)) >>> 0;

  const prime64 = 0x100000001b3n;
  const mask64 = 0xffffffffffffffffn;
  let fnv1_64 = 0xcbf29ce484222325n;
  let fnv1a_64 = 0xcbf29ce484222325n;
  for (let i = 0; i < bytes.length; i++) {
    const b = BigInt(bytes[i]);
    fnv1_64 = ((fnv1_64 * prime64) & mask64) ^ b;
    fnv1a_64 = ((fnv1a_64 ^ b) * prime64) & mask64;
  }
  const fnv1_64_hi = fnv1_64 | 0x8000000000000000n;

  let crc = 0xffffffff >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) >>> 0 : (crc >>> 1) >>> 0;
    }
  }
  crc = (~crc) >>> 0;

  const hex32 = (n: number) => `0x${(n >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
  const hex64 = (n: bigint) => `0x${n.toString(16).toUpperCase().padStart(16, "0")}`;

  return {
    input,
    normalized_lower: lower,
    fnv1_32_hex: hex32(fnv1_32),
    fnv1_32_dec: String(fnv1_32 >>> 0),
    fnv1a_32_hex: hex32(fnv1a_32),
    fnv1_64_hex: hex64(fnv1_64),
    fnv1_64_dec: fnv1_64.toString(10),
    fnv1_64_high_bit_hex: hex64(fnv1_64_hi),
    fnv1_64_high_bit_dec: fnv1_64_hi.toString(10),
    fnv1a_64_hex: hex64(fnv1a_64),
    joaat_32_hex: hex32(joaat),
    crc32_hex: hex32(crc),
    sha256_prefix_64_hex: hex64(fnv1a_64),
  };
}

export function buildFallbackSchemaRecipes(schema?: any): SchemaCreatorRecipe[] {
  if (Array.isArray(schema?.creator_recipes) && schema.creator_recipes.length > 0) {
    return schema.creator_recipes;
  }
  const supported = schema?.extensions?.supported || [];
  const primaryExt =
    supported.find((e: string) => {
      const clean = String(e || "").trim().replace(/^\./, "").toLowerCase();
      return clean && clean !== "zip" && clean !== "7z" && clean !== "rar";
    }) || ".json";
  const configExt = schema?.extensions?.config_extensions?.[0] || ".json";

  return [
    {
      id: "clone_vanilla_asset",
      title: "Clone & Customize a Vanilla Asset",
      title_lexicon_key: "recipe_clone_vanilla_title",
      description:
        "Browse the read-only Clean Vanilla Baseline, clone any item with its linked dependency graph, auto-salt collision-free IDs, and compile in 1 click.",
      desc_lexicon_key: "recipe_clone_vanilla_desc",
      icon: "file_copy",
      difficulty: "beginner",
      workflow_kind: "vanilla_clone",
      target_extension: primaryExt,
      coach_steps: [
        "Open Virtual Archive Explorer and pick a base item to clone.",
        "Edit extracted tuning, text, or image assets and click Compile Container.",
        "Run Pre-Flight Doctor to verify folder depth and Bytecode Hound cleanliness.",
        "Test inside isolated Homestead Lab.",
        "Sign with your Ed25519 Lineage Key and push to your hosts.",
      ],
    },
    {
      id: "gameplay_data_tuning",
      title: "Tweak Gameplay Rules & Data Tables",
      title_lexicon_key: "recipe_data_tuning_title",
      description:
        "Scaffold a clean data/config project with editable structured tuning files and automatic Workbench configuration support.",
      desc_lexicon_key: "recipe_data_tuning_desc",
      icon: "tune",
      difficulty: "beginner",
      workflow_kind: "data_override",
      target_extension: configExt,
    },
    {
      id: "texture_or_swatch_pack",
      title: "Create a Visual Swatch or Texture Pack",
      title_lexicon_key: "recipe_texture_swatch_title",
      description:
        "Clone an existing visual asset or stage custom textures, thumbnails, and variant swatches into a conflict-free package.",
      desc_lexicon_key: "recipe_texture_swatch_desc",
      icon: "palette",
      difficulty: "beginner",
      workflow_kind: "texture_swatch",
      target_extension: primaryExt,
    },
    {
      id: "translation_or_string_pack",
      title: "Build a Localization / String-Table Pack",
      title_lexicon_key: "recipe_translation_title",
      description:
        "Author localized string overrides with built-in FNV-32 / FNV-64 / CRC32 key hashing and link your parent dependency.",
      desc_lexicon_key: "recipe_translation_desc",
      icon: "translate",
      difficulty: "beginner",
      workflow_kind: "translation",
      target_extension: ".json",
    },
  ];
}

export async function computeCreatorResourceHashes(
  input: string
): Promise<CreatorResourceHashSuite> {
  if (!isDesktop()) {
    return computeWebFallbackHashes(input);
  }
  return invoke<CreatorResourceHashSuite>("compute_creator_resource_hashes", { input });
}

export async function listGuidedCreatorRecipes(schema?: any): Promise<SchemaCreatorRecipe[]> {
  if (!isDesktop()) {
    return buildFallbackSchemaRecipes(schema);
  }
  try {
    return await invoke<SchemaCreatorRecipe[]>("list_guided_creator_recipes");
  } catch {
    return buildFallbackSchemaRecipes(schema);
  }
}

export async function scaffoldGuidedCreatorRecipe(params: {
  vaultPath: string;
  recipeId: string;
  projectName: string;
  authorName: string;
}): Promise<SandboxProjectCoachState> {
  return invoke<SandboxProjectCoachState>("scaffold_guided_creator_recipe", params);
}

export async function getSandboxProjectCoachState(
  vaultPath: string,
  sandboxModName: string
): Promise<SandboxProjectCoachState | null> {
  if (!isDesktop() || !vaultPath || !sandboxModName) return null;
  try {
    return await invoke<SandboxProjectCoachState | null>("get_sandbox_project_coach_state", {
      vaultPath,
      sandboxModName,
    });
  } catch {
    return null;
  }
}

export async function updateSandboxProjectCoachState(params: {
  vaultPath: string;
  sandboxModName: string;
  coachMode?: string | null;
  activeStep?: number | null;
  markCompletedStep?: string | null;
}): Promise<SandboxProjectCoachState | null> {
  if (!isDesktop() || !params.vaultPath || !params.sandboxModName) return null;
  return invoke<SandboxProjectCoachState | null>("update_sandbox_project_coach_state", params);
}

export async function listVanillaAndSandboxContainers(
  vaultPath: string,
  livePath?: string | null
): Promise<VirtualContainerDescriptor[]> {
  if (!isDesktop()) return [];
  return invoke<VirtualContainerDescriptor[]>("list_vanilla_and_sandbox_containers", {
    vaultPath,
    livePath: livePath || null,
  });
}

export async function inspectVirtualContainerEntries(params: {
  containerPath: string;
  searchQuery?: string;
  limit?: number;
}): Promise<VirtualContainerEntry[]> {
  if (!isDesktop()) return [];
  return invoke<VirtualContainerEntry[]>("inspect_virtual_container_entries", {
    containerPath: params.containerPath,
    searchQuery: params.searchQuery || null,
    limit: params.limit ?? 500,
  });
}

export async function previewVirtualContainerEntry(
  containerPath: string,
  entryId: string
): Promise<VirtualEntryPreview> {
  return invoke<VirtualEntryPreview>("preview_virtual_container_entry", {
    containerPath,
    entryId,
  });
}

export async function cloneVirtualEntriesToSandbox(params: {
  vaultPath: string;
  projectName: string;
  containerPath: string;
  entryIds: string[];
  includeDependencies: boolean;
  cloneMode: "standalone_clone" | "vanilla_override";
  customIdentifierSeed?: string | null;
}): Promise<CloneAndCompileResult> {
  return invoke<CloneAndCompileResult>("clone_virtual_entries_to_sandbox", {
    vaultPath: params.vaultPath,
    projectName: params.projectName,
    containerPath: params.containerPath,
    entryIds: params.entryIds,
    includeDependencies: params.includeDependencies,
    cloneMode: params.cloneMode,
    customIdentifierSeed: params.customIdentifierSeed || null,
  });
}

export async function listSandboxWorkspaceSourceFiles(
  vaultPath: string,
  sandboxModName: string
): Promise<ContainerWorkspaceEntryMapping[]> {
  if (!isDesktop() || !vaultPath || !sandboxModName) return [];
  try {
    return await invoke<ContainerWorkspaceEntryMapping[]>("list_sandbox_workspace_source_files", {
      vaultPath,
      sandboxModName,
    });
  } catch {
    return [];
  }
}

export async function compileSandboxContainerProject(
  vaultPath: string,
  projectFolder: string
): Promise<string> {
  return invoke<string>("compile_sandbox_container_project", {
    vaultPath,
    projectFolder,
  });
}

// ---------------------------------------------------------------------------
// Phase 3: Binary DB / Structured Table Spreadsheet IDE & Texture/Audio Studio
// ---------------------------------------------------------------------------
export interface SchemaBinaryFieldEnumOption {
  value: string;
  label: string;
}

export interface StructuredTableColumn {
  key: string;
  label: string;
  data_type: string;
  editable: boolean;
  description?: string | null;
  enum_options: SchemaBinaryFieldEnumOption[];
  min_value?: number | null;
  max_value?: number | null;
  foreign_key_hint?: string | null;
}

export interface StructuredTableRow {
  row_index: number;
  row_key: string;
  cells: Record<string, string>;
  baseline_cells: Record<string, string>;
}

export interface StructuredTableDocument {
  file_path: string;
  file_name: string;
  format_family: "binary_struct" | "xml_tuning" | "json_array_table" | "json_object_table" | "ini_table" | string;
  schema_id?: string | null;
  schema_label: string;
  primary_key_column: string;
  total_rows: number;
  truncated: boolean;
  supports_sparse_delta: boolean;
  columns: StructuredTableColumn[];
  rows: StructuredTableRow[];
}

export interface StructuredTableCellEdit {
  row_index: number;
  row_key: string;
  column_key: string;
  new_value: string;
}

export interface StructuredTableSaveResult {
  saved_file_path: string;
  applied_edit_count: number;
  sparse_delta_path?: string | null;
}

export interface TextureInspectionReport {
  file_path: string;
  file_name: string;
  container_kind: "DDS" | "KTX2" | "PNG" | "TGA" | string;
  pixel_format: string;
  width: number;
  height: number;
  mip_count: number;
  is_power_of_two: boolean;
  has_transparent_pixels: boolean;
  r_range: [number, number];
  g_range: [number, number];
  b_range: [number, number];
  a_range: [number, number];
  preview_png_data_url: string;
}

export interface TextureCompileRequest {
  source_file_path?: string | null;
  raw_rgba_base64?: string | null;
  raw_width?: number | null;
  raw_height?: number | null;
  output_file_path: string;
  output_format: string;
  generate_mipmaps: boolean;
  enforce_power_of_two: boolean;
  fix_alpha_edge_bleed: boolean;
  flip_y: boolean;
  invert_green_channel: boolean;
}

export interface PbrChannelSourceInput {
  file_path?: string | null;
  source_channel: "R" | "G" | "B" | "A" | "LUMA" | string;
  fallback_value: number;
  invert: boolean;
}

export interface PbrChannelPackRequest {
  output_file_path: string;
  output_format: string;
  target_width?: number | null;
  target_height?: number | null;
  generate_mipmaps: boolean;
  enforce_power_of_two: boolean;
  r_channel: PbrChannelSourceInput;
  g_channel: PbrChannelSourceInput;
  b_channel: PbrChannelSourceInput;
  a_channel: PbrChannelSourceInput;
}

export interface TextureCompileResult {
  output_file_path: string;
  output_format: string;
  width: number;
  height: number;
  mip_count: number;
  size_bytes: number;
  preview_png_data_url: string;
}

export interface AudioLoopInspectionReport {
  file_path: string;
  file_name: string;
  format: "WAV" | "OGG" | string;
  sample_rate: number;
  channels: number;
  bits_per_sample: number;
  total_samples: number;
  duration_seconds: number;
  has_loop_points: boolean;
  loop_start_sample: number;
  loop_end_sample: number;
}

export async function inspectStructuredTableFile(params: {
  vaultPath: string;
  filePath: string;
  structSchemaOverride?: any | null;
  baselineFilePath?: string | null;
}): Promise<StructuredTableDocument> {
  return invoke<StructuredTableDocument>("inspect_structured_table_file", {
    vaultPath: params.vaultPath,
    filePath: params.filePath,
    structSchemaOverride: params.structSchemaOverride || null,
    baselineFilePath: params.baselineFilePath || null,
  });
}

export async function saveStructuredTableEdits(params: {
  vaultPath: string;
  filePath: string;
  edits: StructuredTableCellEdit[];
  structSchemaOverride?: any | null;
  exportSparseDelta: boolean;
}): Promise<StructuredTableSaveResult> {
  return invoke<StructuredTableSaveResult>("save_structured_table_edits", {
    vaultPath: params.vaultPath,
    filePath: params.filePath,
    edits: params.edits,
    structSchemaOverride: params.structSchemaOverride || null,
    exportSparseDelta: params.exportSparseDelta,
  });
}

export async function inspectCreatorTextureFile(
  vaultPath: string,
  filePath: string
): Promise<TextureInspectionReport> {
  return invoke<TextureInspectionReport>("inspect_creator_texture_file", {
    vaultPath,
    filePath,
  });
}

export async function compileCreatorTextureOutput(
  vaultPath: string,
  request: TextureCompileRequest
): Promise<TextureCompileResult> {
  return invoke<TextureCompileResult>("compile_creator_texture_output", {
    vaultPath,
    request,
  });
}

export async function packPbrChannelMaps(
  vaultPath: string,
  request: PbrChannelPackRequest
): Promise<TextureCompileResult> {
  return invoke<TextureCompileResult>("pack_pbr_channel_maps", {
    vaultPath,
    request,
  });
}

export async function inspectCreatorAudioLoop(
  vaultPath: string,
  filePath: string
): Promise<AudioLoopInspectionReport> {
  return invoke<AudioLoopInspectionReport>("inspect_creator_audio_loop", {
    vaultPath,
    filePath,
  });
}

export async function writeCreatorAudioLoopPoints(params: {
  vaultPath: string;
  filePath: string;
  loopStartSample: number;
  loopEndSample: number;
  removeLoop: boolean;
}): Promise<AudioLoopInspectionReport> {
  return invoke<AudioLoopInspectionReport>("write_creator_audio_loop_points", {
    vaultPath: params.vaultPath,
    filePath: params.filePath,
    loopStartSample: Math.max(0, Math.round(params.loopStartSample)),
    loopEndSample: Math.max(0, Math.round(params.loopEndSample)),
    removeLoop: params.removeLoop,
  });
}

/**
 * Decodes any browser-supported image (`PNG`, `WebP`, `JPEG`, `SVG`, `AVIF`, `GIF`)
 * via an offscreen HTML5 Canvas into raw RGBA8 bytes (Base64) so the pure-Rust
 * `compile_creator_texture_output` pipeline can pack it directly into `BC1`/`BC3`/`BC4`/`BC5`
 * `.dds` or `.ktx2` with full mipmap chains!
 */
export async function decodeBrowserImageBlobToRawRgbaBase64(
  fileOrBlob: Blob
): Promise<{ width: number; height: number; rawRgbaBase64: string; previewDataUrl: string }> {
  const bitmap = await createImageBitmap(fileOrBlob);
  const width = bitmap.width;
  const height = bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    throw new Error("2D Canvas context unavailable for RGBA texture extraction.");
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const imgData = ctx.getImageData(0, 0, width, height);
  const bytes = imgData.data;

  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...Array.from(sub));
  }
  return {
    width,
    height,
    rawRgbaBase64: btoa(binary),
    previewDataUrl: canvas.toDataURL("image/png"),
  };
}

// ---------------------------------------------------------------------------
// Phase 4: WebGL2 3D Viewport, Swatch Studio, .glb Blender Bridge & Modular Installer
// ---------------------------------------------------------------------------
export interface Mesh3dInspectionReport {
  file_path: string;
  file_name: string;
  format_kind: "GLB" | "OBJ" | "BINARY_ADAPTER" | "PROCEDURAL" | string;
  adapter_id?: string | null;
  vertex_count: number;
  triangle_count: number;
  has_uvs: boolean;
  is_rigged: boolean;
  active_bone_count: number;
  joint_names: string[];
  bounds_min: [number, number, number];
  bounds_max: [number, number, number];
  dimensions: [number, number, number];
  preflight_warnings: string[];
  interleaved_vertices_f32_b64: string;
  indices_u32_b64: string;
}

export interface Mesh3dCompileRequest {
  source_file_path: string;
  output_file_path: string;
  target_format: "GLB" | "OBJ" | "BINARY_ADAPTER" | string;
  template_binary_path?: string | null;
  adapter_override?: any | null;
  generate_lod_chain: boolean;
  recalculate_smooth_normals: boolean;
  flip_uv_v: boolean;
}

export interface Mesh3dCompileResult {
  output_file_path: string;
  target_format: string;
  vertex_count: number;
  triangle_count: number;
  generated_lod_files: string[];
  preflight_warnings: string[];
}

export interface CreatorSwatchVariant {
  id: string;
  label: string;
  primary_hex: string;
  secondary_hex?: string | null;
  roughness: number;
  metallic: number;
  albedo_texture_rel?: string | null;
}

export interface SandboxSwatchStudioState {
  schema_version: number;
  active_mesh_rel?: string | null;
  thumbnail_rel?: string | null;
  swatches: CreatorSwatchVariant[];
}

export interface ModularInstallerFileMapping {
  source_rel: string;
  destination_rel: string;
  is_folder: boolean;
}

export interface ModularInstallerOption {
  id: string;
  name: string;
  description: string;
  image_rel?: string | null;
  selection_state: "Required" | "Recommended" | "Optional" | string;
  condition_flag_set?: string | null;
  files: ModularInstallerFileMapping[];
}

export interface ModularInstallerGroup {
  id: string;
  title: string;
  group_type: "SelectExactlyOne" | "SelectAtMostOne" | "SelectAny" | "SelectAll" | string;
  options: ModularInstallerOption[];
}

export interface ModularInstallerStep {
  id: string;
  title: string;
  required_flag?: string | null;
  groups: ModularInstallerGroup[];
}

export interface ModularInstallerProject {
  schema_version: number;
  package_name: string;
  author: string;
  version: string;
  summary: string;
  emit_fomod_xml: boolean;
  steps: ModularInstallerStep[];
}

export interface ModularInstallerCompileResult {
  project_json_path: string;
  fomod_info_xml_path?: string | null;
  fomod_module_config_xml_path?: string | null;
  step_count: number;
  option_count: number;
}

export function decodeBase64ToFloat32Array(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Float32Array(bytes.buffer);
}

export function decodeBase64ToUint32Array(b64: string): Uint32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Uint32Array(bytes.buffer);
}

function encodeTypedArrayToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function buildWebFallbackShowcaseMesh(): Mesh3dInspectionReport {
  const rings: Array<[number, number, number]> = [
    [-0.85, 0.72, 0.0],
    [-0.65, 0.78, 0.15],
    [-0.55, 0.52, 0.28],
    [0.15, 0.58, 0.62],
    [0.55, 0.34, 0.85],
    [0.95, 0.001, 1.0],
  ];
  const segs = 24;
  const verts: number[] = [];
  for (let ri = 0; ri < rings.length; ri++) {
    const [y, rad, v] = rings[ri];
    const heat = ri / (rings.length - 1);
    for (let si = 0; si <= segs; si++) {
      const theta = (si / segs) * Math.PI * 2;
      const nx = Math.cos(theta);
      const nz = Math.sin(theta);
      verts.push(rad * nx, y, rad * nz, nx, 0.25, nz, si / segs, v, heat);
    }
  }
  const stride = segs + 1;
  const idx: number[] = [];
  for (let ri = 0; ri < rings.length - 1; ri++) {
    for (let si = 0; si < segs; si++) {
      const a = ri * stride + si;
      const b = a + 1;
      const c = (ri + 1) * stride + si;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const f32 = new Float32Array(verts);
  const u32 = new Uint32Array(idx);
  return {
    file_path: "procedural://sanctuary_showcase_pedestal",
    file_name: "Sanctuary_Showcase_Mesh.glb",
    format_kind: "PROCEDURAL",
    adapter_id: null,
    vertex_count: verts.length / 9,
    triangle_count: idx.length / 3,
    has_uvs: true,
    is_rigged: true,
    active_bone_count: 2,
    joint_names: ["Root_Base", "Crown_Tip"],
    bounds_min: [-0.78, -0.85, -0.78],
    bounds_max: [0.78, 0.95, 0.78],
    dimensions: [1.56, 1.8, 1.56],
    preflight_warnings: [],
    interleaved_vertices_f32_b64: encodeTypedArrayToBase64(f32.buffer),
    indices_u32_b64: encodeTypedArrayToBase64(u32.buffer),
  };
}

export async function inspectCreator3dMesh(params: {
  vaultPath?: string;
  filePath?: string | null;
  adapterOverride?: any | null;
  previewLodRatio?: number | null;
}): Promise<Mesh3dInspectionReport> {
  if (!isDesktop() || !params.vaultPath) {
    return buildWebFallbackShowcaseMesh();
  }
  return invoke<Mesh3dInspectionReport>("inspect_creator_3d_mesh", {
    vaultPath: params.vaultPath,
    filePath: params.filePath || null,
    adapterOverride: params.adapterOverride || null,
    previewLodRatio: params.previewLodRatio ?? null,
  });
}

export async function exportMeshToBlenderGlb(params: {
  vaultPath: string;
  sourceFilePath?: string | null;
  outputGlbPath: string;
  adapterOverride?: any | null;
}): Promise<Mesh3dCompileResult> {
  return invoke<Mesh3dCompileResult>("export_mesh_to_blender_glb", {
    vaultPath: params.vaultPath,
    sourceFilePath: params.sourceFilePath || null,
    outputGlbPath: params.outputGlbPath,
    adapterOverride: params.adapterOverride || null,
  });
}

export async function compile3dMeshTarget(
  vaultPath: string,
  request: Mesh3dCompileRequest
): Promise<Mesh3dCompileResult> {
  return invoke<Mesh3dCompileResult>("compile_3d_mesh_target", {
    vaultPath,
    request,
  });
}

export async function loadSandboxSwatchStudioState(
  vaultPath?: string,
  sandboxModName?: string
): Promise<SandboxSwatchStudioState> {
  if (!isDesktop() || !vaultPath || !sandboxModName) {
    return {
      schema_version: 1,
      swatches: [
        {
          id: "swatch_01",
          label: "Classic Slate",
          primary_hex: "#5CE1E6",
          secondary_hex: "#1E293B",
          roughness: 0.45,
          metallic: 0.15,
        },
        {
          id: "swatch_02",
          label: "Gilded Amber",
          primary_hex: "#F59E0B",
          secondary_hex: "#292524",
          roughness: 0.3,
          metallic: 0.65,
        },
      ],
    };
  }
  return invoke<SandboxSwatchStudioState>("load_sandbox_swatch_studio_state", {
    vaultPath,
    sandboxModName,
  });
}

export async function saveSandboxSwatchAndThumbnail(params: {
  vaultPath: string;
  sandboxModName: string;
  swatches: CreatorSwatchVariant[];
  webpThumbnailBase64?: string | null;
}): Promise<SandboxSwatchStudioState> {
  return invoke<SandboxSwatchStudioState>("save_sandbox_swatch_and_thumbnail", {
    vaultPath: params.vaultPath,
    sandboxModName: params.sandboxModName,
    swatches: params.swatches,
    webpThumbnailBase64: params.webpThumbnailBase64 || null,
  });
}

export async function loadSandboxModularInstaller(
  vaultPath: string,
  sandboxModName: string
): Promise<ModularInstallerProject> {
  return invoke<ModularInstallerProject>("load_sandbox_modular_installer", {
    vaultPath,
    sandboxModName,
  });
}

export async function compileSandboxModularInstaller(params: {
  vaultPath: string;
  sandboxModName: string;
  project: ModularInstallerProject;
}): Promise<ModularInstallerCompileResult> {
  return invoke<ModularInstallerCompileResult>("compile_sandbox_modular_installer", params);
}
