import {
  ActionButton,
  CustomDropdown,
  HoverTooltip,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalGroup } from "../../components/universal/UniversalLayout";
import {
  GlassNumberInput,
  KeyValueMapBuilder,
  SchemaToggleRow,
  StringListBuilder,
} from "./SchemaStudioPrimitives";

interface SchemaCreationRailsTabProps {
  t: (key: string, fallback: string) => string;
  activeTab: string;
  parsedSchema: Record<string, any>;
  updateField: (key: string, value: any) => void;
  updateNestedField: (parentKey: string, childKey: string, value: any) => void;
  constraintsObj: Record<string, any>;
  extObj: Record<string, any>;
}

export function SchemaCreationRailsTab({
  t,
  activeTab,
  parsedSchema,
  updateField,
  updateNestedField,
  constraintsObj,
  extObj,
}: SchemaCreationRailsTabProps) {
  if (activeTab !== "creation_rails") return null;

  const authoringCodecs: any[] = Array.isArray(parsedSchema.authoring_codecs)
    ? parsedSchema.authoring_codecs
    : [];
  const textureProfiles: any[] = Array.isArray(parsedSchema.texture_audio_profiles)
    ? parsedSchema.texture_audio_profiles
    : [];

  const supportedExts: string[] = Array.isArray(extObj?.supported) ? extObj.supported : [];
  const primaryExt =
    supportedExts.find(
      (e) => !["zip", "7z", "rar"].includes(String(e || "").replace(/^\./, "").toLowerCase())
    ) || ".json";

  const depthByExtStrings: Record<string, string> = {};
  if (
    constraintsObj?.max_depth_by_extension &&
    typeof constraintsObj.max_depth_by_extension === "object"
  ) {
    for (const [extKey, depthVal] of Object.entries(constraintsObj.max_depth_by_extension)) {
      depthByExtStrings[extKey] = String(depthVal ?? "");
    }
  }

  const updateCodecAt = (index: number, patch: Record<string, any>) => {
    const next = [...authoringCodecs];
    next[index] = { ...(next[index] || {}), ...patch };
    updateField("authoring_codecs", next);
  };

  const updateTextureProfileAt = (index: number, patch: Record<string, any>) => {
    const next = [...textureProfiles];
    next[index] = { ...(next[index] || {}), ...patch };
    updateField("texture_audio_profiles", next);
  };

  return (
    <div className="flex flex-col gap-5 pb-12 animate-in fade-in duration-200">
      {/* 1. GLOBAL MOD PACKAGING & SUBFOLDER DEPTH GUARDRAILS */}
      <UniversalGroup
        title={t("schema_rails_sec_packaging", "Global {Mod} Folder & Packaging Guardrails")}
        icon={t("icon_rule", "rule")}
      >
        <div className="flex flex-col gap-4 w-full">
          <div className="grid grid-cols-1 @[560px]:grid-cols-2 @[920px]:grid-cols-4 gap-3.5">
            <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                {t("schema_rails_max_folder_depth", "Max Subfolder Depth")}
              </label>
              <GlassNumberInput
                value={Number(constraintsObj?.max_folder_depth ?? 5)}
                min={0}
                max={16}
                onChange={(next) => updateNestedField("constraints", "max_folder_depth", next)}
              />
            </div>

            <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2 min-w-0">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                {t("schema_rails_nested_archive_depth", "Max Nested Archive Depth")}
              </label>
              <GlassNumberInput
                value={Number(constraintsObj?.max_nested_archive_depth ?? 2)}
                min={0}
                max={8}
                onChange={(next) =>
                  updateNestedField("constraints", "max_nested_archive_depth", next)
                }
              />
            </div>

            <SchemaToggleRow
              label={t("schema_rails_unzip_scripts", "Unzip Outer Archives for Scripts")}
              description={t(
                "schema_rails_unzip_scripts_desc",
                "Prevent double-wrapped archives that stop script modules from loading"
              )}
              checked={Boolean(constraintsObj?.requires_script_unzipping)}
              onChange={(checked) =>
                updateNestedField("constraints", "requires_script_unzipping", checked)
              }
            />

            <SchemaToggleRow
              label={t("schema_rails_wrap_loose", "Wrap Loose {Mods} in Dedicated Folders")}
              description={t(
                "schema_rails_wrap_loose_desc",
                "Keep compiled {mod} outputs isolated inside clean per-{mod} folders"
              )}
              checked={Boolean(constraintsObj?.wrap_loose_files_in_folders)}
              onChange={(checked) =>
                updateNestedField("constraints", "wrap_loose_files_in_folders", checked)
              }
            />
          </div>

          <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5">
            <div className="flex flex-col gap-0.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                {t(
                  "schema_rails_ext_depth_map",
                  "Strict Subfolder Depth Limit by File Extension"
                )}
              </label>
              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80">
                {t(
                  "schema_rails_ext_depth_map_desc",
                  "Enforce shallower folder depth rules for script or plugin extensions when the engine cannot scan deep subfolders."
                )}
              </span>
            </div>
            <KeyValueMapBuilder
              record={depthByExtStrings}
              keyPlaceholder={t("schema_rails_ext_key_ph", ".ext")}
              valPlaceholder={t("schema_rails_depth_val_ph", "Max depth (e.g. 1)")}
              onChange={(nextMap) => {
                const parsedMap: Record<string, number> = {};
                for (const [k, v] of Object.entries(nextMap)) {
                  const normExt = k.startsWith(".") ? k : `.${k}`;
                  const num = Number.parseInt(String(v).replace(/[^0-9]/g, ""), 10);
                  parsedMap[normExt] = Number.isFinite(num) && num >= 0 ? num : 1;
                }
                updateNestedField("constraints", "max_depth_by_extension", parsedMap);
              }}
            />
          </div>
        </div>
      </UniversalGroup>

      {/* 2. CONTAINER & BINARY PACKING RULES (AUTHORING CODECS) */}
      <UniversalGroup
        title={`${t(
          "schema_rails_sec_codecs",
          "Engine Container & Binary Packing Rules"
        )} (${authoringCodecs.length})`}
        icon={t("icon_inventory_2", "inventory_2")}
        headerAction={
          <ActionButton
            variant="accent"
            icon={t("icon_add", "add")}
            onClick={() => {
              const nextCodec = {
                id: `codec_${authoringCodecs.length + 1}`,
                label: t("schema_rails_new_codec_lbl", "Binary Container Codec"),
                codec_family: "binary_chunk_index",
                extensions: [primaryExt],
                magic_bytes: "",
                header_size: 96,
                index_count_offset: 36,
                index_offset_pos: 64,
                entry_size: 32,
                key_size: 16,
                endian: "little",
                compression_codec: "zlib",
                hash_algorithm: "fnv64_high_bit",
              };
              updateField("authoring_codecs", [...authoringCodecs, nextCodec]);
            }}
            className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
          >
            {t("schema_rails_add_codec_btn", "Add Container Rule")}
          </ActionButton>
        }
      >
        {authoringCodecs.length === 0 ? (
          <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-xs font-semibold text-[var(--subtext)]">
            {t(
              "schema_rails_codecs_empty",
              "No custom binary container rules defined yet. Add a Container Rule if this game packs {mods} into indexed binary packages or script bundles."
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {authoringCodecs.map((codec, idx) => (
              <div
                key={`${codec.id || "codec"}_${idx}`}
                className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
                      {t("icon_folder_zip", "folder_zip")}
                    </span>
                    <span className="text-xs font-black text-[var(--text)] truncate">
                      {codec.label || codec.id}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 ml-auto">
                    <span
                      className={`${VAULT_CHIP_CLASS} px-2.5 py-0.5 text-[9px] font-mono font-bold text-[var(--accent)]`}
                    >
                      {codec.codec_family || "binary_chunk_index"}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          "authoring_codecs",
                          authoringCodecs.filter((_, i) => i !== idx)
                        )
                      }
                      className="w-8 h-8 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--danger)] flex items-center justify-center cursor-pointer"
                    >
                      <span className="material-symbols-outlined !text-[15px]">
                        {t("icon_delete", "delete")}
                      </span>
                      <HoverTooltip title={t("delete", "Delete")} />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 @[640px]:grid-cols-4 gap-3">
                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_rails_codec_id", "Rule ID")}
                    </label>
                    <input
                      value={codec.id || ""}
                      onChange={(e) =>
                        updateCodecAt(idx, {
                          id: e.target.value.replace(/[^a-zA-Z0-9_-]/g, "_"),
                        })
                      }
                      className="h-10 glass-surface rounded-xl px-3 text-xs font-mono font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("label", "Label")}
                    </label>
                    <input
                      value={codec.label || ""}
                      onChange={(e) => updateCodecAt(idx, { label: e.target.value })}
                      className="h-10 glass-surface rounded-xl px-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_rails_codec_family", "Container Family")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={codec.codec_family || "binary_chunk_index"}
                      onChange={(v: string[]) =>
                        v[0] && updateCodecAt(idx, { codec_family: v[0] })
                      }
                      options={[
                        {
                          id: "binary_chunk_index",
                          label: t(
                            "schema_rails_family_binary",
                            "Binary Chunk-Index Package"
                          ),
                        },
                        {
                          id: "zip_container",
                          label: t("schema_rails_family_zip", "ZIP / Script Bundle Container"),
                        },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_rails_hash_algo", "Resource ID Hash Rule")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={codec.hash_algorithm || "fnv64_high_bit"}
                      onChange={(v: string[]) =>
                        v[0] && updateCodecAt(idx, { hash_algorithm: v[0] })
                      }
                      options={[
                        { id: "fnv64_high_bit", label: t("hash_fnv64_hi", "FNV-64 (High-Bit)") },
                        { id: "fnv64", label: t("hash_fnv64", "FNV-1a 64-Bit") },
                        { id: "fnv32", label: t("hash_fnv32", "FNV-1a 32-Bit") },
                        { id: "joaat", label: t("hash_joaat", "Jenkins JOAAT 32-Bit") },
                        { id: "crc32", label: t("hash_crc32", "CRC-32") },
                      ]}
                    />
                  </div>
                </div>

                {codec.codec_family !== "zip_container" && (
                  <div className="grid grid-cols-2 @[640px]:grid-cols-4 @[980px]:grid-cols-7 gap-2.5">
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_magic_bytes", "Magic Header")}
                      </label>
                      <input
                        value={codec.magic_bytes || ""}
                        onChange={(e) => updateCodecAt(idx, { magic_bytes: e.target.value })}
                        placeholder="BINP"
                        className="h-10 glass-surface rounded-xl px-3 text-xs font-mono font-bold text-[var(--accent)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_header_sz", "Header Bytes")}
                      </label>
                      <GlassNumberInput
                        value={Number(codec.header_size ?? 96)}
                        min={4}
                        max={4096}
                        onChange={(n) => updateCodecAt(idx, { header_size: n })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_count_off", "Count Offset")}
                      </label>
                      <GlassNumberInput
                        value={Number(codec.index_count_offset ?? 36)}
                        min={0}
                        max={4096}
                        onChange={(n) => updateCodecAt(idx, { index_count_offset: n })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_idx_off", "Index Offset")}
                      </label>
                      <GlassNumberInput
                        value={Number(codec.index_offset_pos ?? 64)}
                        min={0}
                        max={4096}
                        onChange={(n) => updateCodecAt(idx, { index_offset_pos: n })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_entry_sz", "Entry Stride")}
                      </label>
                      <GlassNumberInput
                        value={Number(codec.entry_size ?? 32)}
                        min={8}
                        max={512}
                        onChange={(n) => updateCodecAt(idx, { entry_size: n })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_key_sz", "Key Bytes")}
                      </label>
                      <GlassNumberInput
                        value={Number(codec.key_size ?? 16)}
                        min={4}
                        max={128}
                        onChange={(n) => updateCodecAt(idx, { key_size: n })}
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {t("schema_rails_compression", "Compression")}
                      </label>
                      <CustomDropdown
                        disableTint={true}
                        value={codec.compression_codec || "zlib"}
                        onChange={(v: string[]) =>
                          v[0] && updateCodecAt(idx, { compression_codec: v[0] })
                        }
                        options={[
                          { id: "zlib", label: t("codec_zlib", "Zlib") },
                          { id: "deflate", label: t("codec_deflate", "Deflate") },
                          { id: "lz4", label: t("codec_lz4", "LZ4") },
                          { id: "zstd", label: t("codec_zstd", "Zstandard") },
                          { id: "none", label: t("none", "None") },
                        ]}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("extensions", "Extensions")}
                  </label>
                  <StringListBuilder
                    items={Array.isArray(codec.extensions) ? codec.extensions : []}
                    onChange={(exts) => updateCodecAt(idx, { extensions: exts })}
                    placeholder={t("schema_rails_ext_key_ph", ".ext")}
                    addButtonLabel={t("add", "Add")}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </UniversalGroup>

      {/* 3. GPU TEXTURE, MIPMAP & AUDIO LOOP RULES */}
      <UniversalGroup
        title={`${t(
          "schema_rails_sec_tex_audio",
          "GPU Texture, PBR Channel & Audio Loop Rules"
        )} (${textureProfiles.length})`}
        icon={t("icon_palette", "palette")}
        headerAction={
          <ActionButton
            variant="accent"
            icon={t("icon_add", "add")}
            onClick={() => {
              const nextProfile = {
                id: `media_profile_${textureProfiles.length + 1}`,
                label: t("schema_rails_default_tex_lbl", "Standard Engine Texture & Audio Rule"),
                preferred_dds_format: "DDS_BC3",
                require_power_of_two: true,
                generate_mipmaps: true,
                r_channel_role: "Ambient Occlusion",
                g_channel_role: "Roughness",
                b_channel_role: "Metallic",
                a_channel_role: "Alpha / Emission",
                audio_loop_tag_style: "riff_smpl",
              };
              updateField("texture_audio_profiles", [...textureProfiles, nextProfile]);
            }}
            className="!px-3.5 !py-1.5 !text-[10px] !rounded-xl"
          >
            {t("schema_rails_add_tex_rule_btn", "Add Media Rule")}
          </ActionButton>
        }
      >
        {textureProfiles.length === 0 ? (
          <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-xs font-semibold text-[var(--subtext)]">
            {t(
              "schema_rails_tex_empty",
              "No GPU texture or audio rules configured yet. Add a Media Rule so Texture Studio and Creation Kits automatically enforce mipmaps, power-of-two dimensions, and engine GPU block compression."
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {textureProfiles.map((prof, idx) => (
              <div
                key={`${prof.id || "tex"}_${idx}`}
                className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3.5"
              >
                <div className="grid grid-cols-1 @[640px]:grid-cols-4 gap-3 items-end">
                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("label", "Label")}
                    </label>
                    <input
                      value={prof.label || ""}
                      onChange={(e) => updateTextureProfileAt(idx, { label: e.target.value })}
                      className="h-10 glass-surface rounded-xl px-3 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_rails_gpu_fmt", "Preferred GPU Texture Format")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={prof.preferred_dds_format || "DDS_BC3"}
                      onChange={(v: string[]) =>
                        v[0] && updateTextureProfileAt(idx, { preferred_dds_format: v[0] })
                      }
                      options={[
                        { id: "DDS_BC3", label: t("gpu_fmt_bc3", "DDS BC3 / DXT5 (RGBA Alpha)") },
                        { id: "DDS_BC1", label: t("gpu_fmt_bc1", "DDS BC1 / DXT1 (Opaque RGB)") },
                        { id: "DDS_BC5", label: t("gpu_fmt_bc5", "DDS BC5 / ATI2 (Normal Map)") },
                        { id: "DDS_RGBA8", label: t("gpu_fmt_rgba8", "DDS Uncompressed RGBA8") },
                        { id: "KTX2_RGBA8", label: t("gpu_fmt_ktx2", "KTX2 GPU Container") },
                        { id: "PNG_RGBA8", label: t("gpu_fmt_png", "Lossless PNG RGBA8") },
                      ]}
                    />
                  </div>

                  <div className="flex flex-col gap-1">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                      {t("schema_rails_audio_loop_fmt", "Audio Loop Metadata Format")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={prof.audio_loop_tag_style || "riff_smpl"}
                      onChange={(v: string[]) =>
                        v[0] && updateTextureProfileAt(idx, { audio_loop_tag_style: v[0] })
                      }
                      options={[
                        {
                          id: "riff_smpl",
                          label: t("audio_loop_riff", "WAV RIFF smpl Chunk"),
                        },
                        {
                          id: "vorbis_loopstart",
                          label: t("audio_loop_vorbis", "OGG Vorbis LOOPSTART / LOOPLENGTH"),
                        },
                      ]}
                    />
                  </div>

                  <div className="flex justify-end">
                    <ActionButton
                      variant="danger"
                      icon={t("icon_delete", "delete")}
                      onClick={() =>
                        updateField(
                          "texture_audio_profiles",
                          textureProfiles.filter((_, i) => i !== idx)
                        )
                      }
                    >
                      {t("remove", "Remove")}
                    </ActionButton>
                  </div>
                </div>

                <div className="grid grid-cols-1 @[640px]:grid-cols-2 gap-3">
                  <SchemaToggleRow
                    label={t("schema_rails_pot_toggle", "Require Power-of-Two Dimensions (2^n)")}
                    description={t(
                      "schema_rails_pot_desc",
                      "Validate that textures use GPU-safe sizes (256, 512, 1024, 2048)"
                    )}
                    checked={prof.require_power_of_two !== false}
                    onChange={(checked) =>
                      updateTextureProfileAt(idx, { require_power_of_two: checked })
                    }
                  />
                  <SchemaToggleRow
                    label={t("schema_rails_mipmaps_toggle", "Auto-Generate Mipmap Chain")}
                    description={t(
                      "schema_rails_mipmaps_desc",
                      "Prevent shimmering and black textures at camera distance"
                    )}
                    checked={prof.generate_mipmaps !== false}
                    onChange={(checked) =>
                      updateTextureProfileAt(idx, { generate_mipmaps: checked })
                    }
                  />
                </div>

                <div className="grid grid-cols-2 @[720px]:grid-cols-4 gap-2.5">
                  {(
                    [
                      ["r_channel_role", t("schema_rails_chan_r", "Red (R) Channel Role")],
                      ["g_channel_role", t("schema_rails_chan_g", "Green (G) Channel Role")],
                      ["b_channel_role", t("schema_rails_chan_b", "Blue (B) Channel Role")],
                      ["a_channel_role", t("schema_rails_chan_a", "Alpha (A) Channel Role")],
                    ] as const
                  ).map(([fieldKey, label]) => (
                    <div key={fieldKey} className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                        {label}
                      </label>
                      <input
                        value={prof[fieldKey] || ""}
                        onChange={(e) =>
                          updateTextureProfileAt(idx, { [fieldKey]: e.target.value })
                        }
                        className="h-9 glass-surface rounded-xl px-3 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </UniversalGroup>

      {/* 4. NOTE ON SPOKE DEFAULT CREATION KITS */}
      <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3">
        <span className="material-symbols-outlined !text-[20px] text-[var(--accent)] shrink-0 mt-0.5">
          {t("icon_verified", "verified")}
        </span>
        <div className="flex flex-col gap-1">
          <span className="text-xs font-black text-[var(--text)]">
            {t("schema_rails_default_kits_note_title", "How Default Creation Kits Work")}
          </span>
          <span className="text-xs font-medium text-[var(--subtext)] leading-relaxed">
            {t(
              "schema_rails_default_kits_note_desc",
              "The engine rules above apply globally across the entire Spoke (no {Mason} kit can override them). Community Creation Kits are published to {Nexus} just like Config Templates, and Spoke Staff select which Creation Kits are the active Spoke Defaults inside Moderator Console -> Templates."
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
