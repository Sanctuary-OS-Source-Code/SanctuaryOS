import { useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  ActionButton,
  CustomDropdown,
  DashboardStatTile,
  EmptyState,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../shared";
import { SidePanelPillToggle } from "../components/universal/UniversalLayout";
import {
  compileCreatorTextureOutput,
  decodeBrowserImageBlobToRawRgbaBase64,
  inspectCreatorAudioLoop,
  inspectCreatorTextureFile,
  packPbrChannelMaps,
  writeCreatorAudioLoopPoints,
  type AudioLoopInspectionReport,
  type PbrChannelSourceInput,
  type TextureCompileResult,
  type TextureInspectionReport,
} from "../utils/creatorStudioClient";

type MediaStudioTab = "texture" | "pbr" | "audio";

function buildDefaultCompiledPath(srcPath: string, format: string): string {
  const ext = format.startsWith("KTX2")
    ? ".ktx2"
    : format.startsWith("PNG")
      ? ".png"
      : format.startsWith("TGA")
        ? ".tga"
        : ".dds";
  if (!srcPath) return "";
  return srcPath.replace(/\.[^.\\/]+$/, "") + `_compiled${ext}`;
}

export function TextureAndAudioStudioSidePanel({
  isOpen,
  onClose,
  vaultPath,
  initialFilePath,
  initialTab,
  onOutputWritten,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  initialFilePath?: string;
  initialTab?: MediaStudioTab;
  onOutputWritten?: (outputPath: string) => void;
}) {
  const { t } = useLexicon();
  const [tab, setTab] = useState<MediaStudioTab>(initialTab || "texture");

  // Texture Compiler state
  const [texSourcePath, setTexSourcePath] = useState<string>("");
  const [canvasRgbaSource, setCanvasRgbaSource] = useState<{
    name: string;
    width: number;
    height: number;
    rawRgbaBase64: string;
    previewDataUrl: string;
  } | null>(null);
  const [texInspection, setTexInspection] = useState<TextureInspectionReport | null>(null);
  const [texOutputPath, setTexOutputPath] = useState<string>("");
  const [texOutputFormat, setTexOutputFormat] = useState<string>("DDS_BC3");
  const [generateMipmaps, setGenerateMipmaps] = useState<boolean>(true);
  const [enforcePot, setEnforcePot] = useState<boolean>(true);
  const [fixAlphaBleed, setFixAlphaBleed] = useState<boolean>(true);
  const [invertGreen, setInvertGreen] = useState<boolean>(false);
  const [flipY, setFlipY] = useState<boolean>(false);
  const [compileResult, setCompileResult] = useState<TextureCompileResult | null>(null);
  const [isCompilingTex, setIsCompilingTex] = useState<boolean>(false);
  const browserFileInputRef = useRef<HTMLInputElement | null>(null);

  // PBR 4-Channel Packer state
  const [pbrOutputPath, setPbrOutputPath] = useState<string>("");
  const [pbrFormat, setPbrFormat] = useState<string>("DDS_BC3");
  const [pbrChannels, setPbrChannels] = useState<{
    r: PbrChannelSourceInput;
    g: PbrChannelSourceInput;
    b: PbrChannelSourceInput;
    a: PbrChannelSourceInput;
  }>({
    r: { file_path: "", source_channel: "R", fallback_value: 255, invert: false },
    g: { file_path: "", source_channel: "G", fallback_value: 128, invert: false },
    b: { file_path: "", source_channel: "B", fallback_value: 0, invert: false },
    a: { file_path: "", source_channel: "A", fallback_value: 255, invert: false },
  });
  const [pbrResult, setPbrResult] = useState<TextureCompileResult | null>(null);
  const [isPackingPbr, setIsPackingPbr] = useState<boolean>(false);

  // Audio Loop Studio state
  const [audioFilePath, setAudioFilePath] = useState<string>("");
  const [audioReport, setAudioReport] = useState<AudioLoopInspectionReport | null>(null);
  const [loopStartInput, setLoopStartInput] = useState<string>("0");
  const [loopEndInput, setLoopEndInput] = useState<string>("0");
  const [isSavingLoop, setIsSavingLoop] = useState<boolean>(false);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!initialFilePath) return;
    const low = initialFilePath.toLowerCase();
    if (low.endsWith(".wav") || low.endsWith(".ogg")) {
      setTab("audio");
      setAudioFilePath(initialFilePath);
    } else {
      setTab("texture");
      setTexSourcePath(initialFilePath);
      setCanvasRgbaSource(null);
      setTexOutputPath(buildDefaultCompiledPath(initialFilePath, texOutputFormat));
    }
  }, [initialFilePath]);

  useEffect(() => {
    if (!isOpen || !isDesktop() || !vaultPath || !texSourcePath || canvasRgbaSource) return;
    let active = true;
    inspectCreatorTextureFile(vaultPath, texSourcePath)
      .then((rep) => {
        if (active) setTexInspection(rep);
      })
      .catch((err) => {
        if (active) {
          useStore.getState().pushStatus(String(err?.message || err), "error");
        }
      });
    return () => {
      active = false;
    };
  }, [isOpen, vaultPath, texSourcePath, canvasRgbaSource]);

  useEffect(() => {
    if (!isOpen || !isDesktop() || !vaultPath || !audioFilePath) return;
    let active = true;
    inspectCreatorAudioLoop(vaultPath, audioFilePath)
      .then((rep) => {
        if (!active) return;
        setAudioReport(rep);
        setLoopStartInput(String(rep.loop_start_sample));
        setLoopEndInput(String(rep.loop_end_sample));
      })
      .catch((err) => {
        if (active) {
          useStore.getState().pushStatus(String(err?.message || err), "error");
        }
      });
    return () => {
      active = false;
    };
  }, [isOpen, vaultPath, audioFilePath]);

  const handleBrowseSandboxTexture = async () => {
    if (!isDesktop()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "Textures", extensions: ["dds", "ktx2", "png", "tga"] }],
    });
    if (typeof picked === "string" && picked.trim()) {
      setCanvasRgbaSource(null);
      setTexSourcePath(picked.trim());
      setTexOutputPath(buildDefaultCompiledPath(picked.trim(), texOutputFormat));
    }
  };

  const handleImportBrowserCanvasImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const decoded = await decodeBrowserImageBlobToRawRgbaBase64(file);
      setCanvasRgbaSource({
        name: file.name,
        ...decoded,
      });
      setTexInspection(null);
      if (!texOutputPath && vaultPath) {
        const cleanVault = vaultPath.replace(/[\\/]+$/, "").replace(/[\\/]mods$/i, "");
        const sep = cleanVault.includes("\\") ? "\\" : "/";
        const stem = file.name.replace(/\.[^.]+$/, "");
        setTexOutputPath(
          buildDefaultCompiledPath(`${cleanVault}${sep}Dev${sep}Sandbox${sep}${stem}.png`, texOutputFormat)
        );
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    }
  };

  const handleCompileTexture = async () => {
    if (!vaultPath || !texOutputPath.trim()) return;
    setIsCompilingTex(true);
    try {
      const res = await compileCreatorTextureOutput(vaultPath, {
        source_file_path: canvasRgbaSource ? null : texSourcePath,
        raw_rgba_base64: canvasRgbaSource ? canvasRgbaSource.rawRgbaBase64 : null,
        raw_width: canvasRgbaSource ? canvasRgbaSource.width : null,
        raw_height: canvasRgbaSource ? canvasRgbaSource.height : null,
        output_file_path: texOutputPath.trim(),
        output_format: texOutputFormat,
        generate_mipmaps: generateMipmaps,
        enforce_power_of_two: enforcePot,
        fix_alpha_edge_bleed: fixAlphaBleed,
        flip_y: flipY,
        invert_green_channel: invertGreen,
      });
      setCompileResult(res);
      useStore
        .getState()
        .pushStatus(
          t("tex_studio_compiled_toast", "Compiled texture & mipmap chain in pure Rust!"),
          "success"
        );
      onOutputWritten?.(res.output_file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsCompilingTex(false);
    }
  };

  const handlePickPbrChannelFile = async (slot: "r" | "g" | "b" | "a") => {
    if (!isDesktop()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "Channel Map", extensions: ["png", "dds", "ktx2", "tga"] }],
    });
    if (typeof picked === "string" && picked.trim()) {
      setPbrChannels((prev) => ({
        ...prev,
        [slot]: { ...prev[slot], file_path: picked.trim() },
      }));
      if (!pbrOutputPath) {
        setPbrOutputPath(
          picked.trim().replace(/\.[^.\\/]+$/, "") + "_pbr_packed.dds"
        );
      }
    }
  };

  const handlePackPbr = async () => {
    if (!vaultPath || !pbrOutputPath.trim()) return;
    setIsPackingPbr(true);
    try {
      const res = await packPbrChannelMaps(vaultPath, {
        output_file_path: pbrOutputPath.trim(),
        output_format: pbrFormat,
        generate_mipmaps: true,
        enforce_power_of_two: true,
        r_channel: pbrChannels.r,
        g_channel: pbrChannels.g,
        b_channel: pbrChannels.b,
        a_channel: pbrChannels.a,
      });
      setPbrResult(res);
      useStore
        .getState()
        .pushStatus(
          t("tex_studio_pbr_packed_toast", "Packed 4-channel PBR mask texture!"),
          "success"
        );
      onOutputWritten?.(res.output_file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsPackingPbr(false);
    }
  };

  const handleBrowseAudio = async () => {
    if (!isDesktop()) return;
    const picked = await open({
      multiple: false,
      filters: [{ name: "Audio (WAV / OGG)", extensions: ["wav", "ogg"] }],
    });
    if (typeof picked === "string" && picked.trim()) {
      setAudioFilePath(picked.trim());
    }
  };

  const handleSaveAudioLoop = async (removeLoop: boolean) => {
    if (!vaultPath || !audioFilePath) return;
    setIsSavingLoop(true);
    try {
      const updated = await writeCreatorAudioLoopPoints({
        vaultPath,
        filePath: audioFilePath,
        loopStartSample: Number(loopStartInput) || 0,
        loopEndSample: Number(loopEndInput) || 0,
        removeLoop,
      });
      setAudioReport(updated);
      setLoopStartInput(String(updated.loop_start_sample));
      setLoopEndInput(String(updated.loop_end_sample));
      useStore
        .getState()
        .pushStatus(
          removeLoop
            ? t("audio_loop_removed_toast", "Removed audio loop points.")
            : t("audio_loop_saved_toast", "Wrote sample-accurate seamless loop points!"),
          "success"
        );
      onOutputWritten?.(updated.file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsSavingLoop(false);
    }
  };

  const outputFormatOptions = useMemo(
    () => [
      {
        id: "DDS_BC3",
        label: t("tex_fmt_dds_bc3", "DDS BC3 / DXT5 (RGBA Interpolated Alpha + Mipmaps)"),
      },
      {
        id: "DDS_BC1",
        label: t("tex_fmt_dds_bc1", "DDS BC1 / DXT1 (Opaque 4bpp Compact + Mipmaps)"),
      },
      {
        id: "DDS_BC5",
        label: t("tex_fmt_dds_bc5", "DDS BC5 / ATI2 (Dual-Channel Normal / Mask Map)"),
      },
      {
        id: "DDS_BC4",
        label: t("tex_fmt_dds_bc4", "DDS BC4 / ATI1 (Single-Channel Grayscale Mask)"),
      },
      {
        id: "DDS_RGBA8",
        label: t("tex_fmt_dds_rgba8", "DDS Uncompressed RGBA8 (32-Bit Exact)"),
      },
      {
        id: "KTX2_RGBA8",
        label: t("tex_fmt_ktx2", "Khronos KTX 2.0 (Zlib Supercompressed + Mipmaps)"),
      },
      {
        id: "PNG_RGBA8",
        label: t("tex_fmt_png", "Lossless PNG (32-Bit RGBA8)"),
      },
      {
        id: "TGA_RGBA8",
        label: t("tex_fmt_tga", "Truevision TGA (32-Bit Uncompressed)"),
      },
    ],
    [t]
  );

  const activePreviewUrl =
    compileResult?.preview_png_data_url ||
    canvasRgbaSource?.previewDataUrl ||
    texInspection?.preview_png_data_url ||
    null;

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("tex_audio_studio_title", "Texture, PBR Channel Packer & Audio Loop Studio")}
      subtitle={t(
        "tex_audio_studio_sub",
        "Pure-Rust DDS (BC1–BC5/RGBA8) & KTX2 mipmap compiler, 4-channel PBR packer, and WAV/OGG loop studio"
      )}
      icon={t("icon_palette", "palette")}
      widthClass="w-[94vw] max-w-[1080px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_folder_open", "folder_open")}
            onClick={() => {
              if (tab === "audio") void handleBrowseAudio();
              else void handleBrowseSandboxTexture();
            }}
            tooltip={t("edge_autopush_btn_browse", "Browse")}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_texture", "texture")}
          title={t("tex_audio_hero_title", "Zero Paid Plugins — Pure-Rust GPU Texture & Audio Pipeline")}
          subtitle={t(
            "tex_audio_hero_sub",
            "Convert PNG/WebP/SVG/TGA <-> DDS & KTX2, pack PBR channels, fix alpha bleed, and tag seamless audio loops"
          )}
          description={t(
            "tex_audio_hero_desc",
            "Eliminates legacy DDS plugins, .ytd utilities, and external audio loop taggers. Auto-resizes non-power-of-two textures, builds full mipmap chains down to 1x1, and writes RIFF smpl & Vorbis LOOPSTART metadata."
          )}
          badge={t("tex_audio_badge_purerust", "Pure-Rust Codec")}
          badgeIcon={t("icon_memory", "memory")}
          variant="accent"
        />

        <SidePanelFilterBar className="grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "texture"}
            onClick={() => setTab("texture")}
            icon={t("icon_image", "image")}
            value="DDS/KTX2"
            label={t("tex_studio_tab_compiler", "Texture & Mipmaps")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "pbr"}
            onClick={() => setTab("pbr")}
            icon={t("icon_layers", "layers")}
            value="RGBA"
            label={t("tex_studio_tab_pbr", "PBR Channel Packer")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={tab === "audio"}
            onClick={() => setTab("audio")}
            icon={t("icon_graphic_eq", "graphic_eq")}
            value="WAV/OGG"
            label={t("tex_studio_tab_audio", "Audio Loop Studio")}
          />
        </SidePanelFilterBar>

        {!isDesktop() ? (
          <EmptyState
            icon={t("icon_desktop_windows", "desktop_windows")}
            title={t(
              "tex_audio_desktop_req",
              "Texture & Audio Loop Studio runs locally in the Sanctuary OS Desktop client"
            )}
          />
        ) : tab === "texture" ? (
          <UniversalGroup
            title={t("tex_studio_group_main", "Multi-Format Texture & Mipmap Compiler")}
            icon={t("icon_image", "image")}
          >
            <div className="flex flex-col gap-4">
              <input
                ref={browserFileInputRef}
                type="file"
                accept="image/png,image/webp,image/jpeg,image/svg+xml,image/gif"
                className="hidden"
                onChange={(e) => void handleImportBrowserCanvasImage(e)}
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <ActionButton
                  variant="glass"
                  icon={t("icon_folder_open", "folder_open")}
                  onClick={() => void handleBrowseSandboxTexture()}
                >
                  {t("tex_studio_pick_dds_btn", "Open DDS / KTX2 / PNG / TGA")}
                </ActionButton>

                <ActionButton
                  variant="glass"
                  icon={t("icon_add_photo_alternate", "add_photo_alternate")}
                  onClick={() => browserFileInputRef.current?.click()}
                >
                  {t("tex_studio_import_webp_btn", "Import WebP / SVG / JPEG")}
                </ActionButton>

                {(texInspection || canvasRgbaSource) && (
                  <span
                    className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-mono ${
                      (texInspection?.is_power_of_two ??
                      (((canvasRgbaSource?.width || 0) & ((canvasRgbaSource?.width || 0) - 1)) === 0))
                        ? "text-[var(--success)]"
                        : "text-[var(--warning)]"
                    }`}
                  >
                    {canvasRgbaSource
                      ? `${canvasRgbaSource.width}x${canvasRgbaSource.height} RGBA8`
                      : `${texInspection?.width}x${texInspection?.height} • ${texInspection?.container_kind} ${texInspection?.pixel_format} • ${texInspection?.mip_count} Mips`}
                  </span>
                )}
              </div>

              {activePreviewUrl && (
                <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col items-center justify-center gap-2">
                  <img
                    src={activePreviewUrl}
                    alt={t("preview", "Preview")}
                    className="max-h-[220px] object-contain rounded-xl"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("tex_studio_target_fmt_label", "Target GPU / Image Format")}
                  </label>
                  <CustomDropdown
                    disableTint={true}
                    value={texOutputFormat}
                    onChange={(vals: string[]) => {
                      if (vals[0]) {
                        setTexOutputFormat(vals[0]);
                        if (texSourcePath) {
                          setTexOutputPath(buildDefaultCompiledPath(texSourcePath, vals[0]));
                        }
                      }
                    }}
                    options={outputFormatOptions}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                    {t("tex_studio_out_path_label", "Output File Path (Inside Dev/Sandbox)")}
                  </label>
                  <input
                    value={texOutputPath}
                    onChange={(e) => setTexOutputPath(e.target.value)}
                    placeholder={t("tex_studio_out_path_ph", "Dev/Sandbox/MyMod/albedo.dds")}
                    className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <SidePanelPillToggle
                  checked={generateMipmaps}
                  onChange={setGenerateMipmaps}
                  label={t("tex_toggle_mipmaps", "Generate Full Mipmap Chain (Level 0 -> 1x1)")}
                  icon={t("icon_filter_none", "filter_none")}
                  variant="accent"
                />
                <SidePanelPillToggle
                  checked={enforcePot}
                  onChange={setEnforcePot}
                  label={t("tex_toggle_pot", "Auto-Resize to Nearest Power-of-Two (2^n)")}
                  icon={t("icon_aspect_ratio", "aspect_ratio")}
                  variant="accent"
                />
                <SidePanelPillToggle
                  checked={fixAlphaBleed}
                  onChange={setFixAlphaBleed}
                  label={t("tex_toggle_alpha_bleed", "Fix Transparent Alpha-Edge Halo Bleed")}
                  icon={t("icon_blur_on", "blur_on")}
                  variant="accent"
                />
                <SidePanelPillToggle
                  checked={invertGreen}
                  onChange={setInvertGreen}
                  label={t(
                    "tex_toggle_invert_g",
                    "Invert Green Channel (DirectX <-> OpenGL Normal / Gloss)"
                  )}
                  icon={t("icon_invert_colors", "invert_colors")}
                  variant="warning"
                />
                <SidePanelPillToggle
                  checked={flipY}
                  onChange={setFlipY}
                  label={t("tex_toggle_flip_y", "Flip Texture Vertically (Y-Axis UV Convention)")}
                  icon={t("icon_swap_vert", "swap_vert")}
                  variant="accent"
                />
              </div>

              <div className="flex justify-end pt-1">
                <ActionButton
                  variant="primary"
                  icon={t("icon_auto_fix_high", "auto_fix_high")}
                  disabled={
                    isCompilingTex ||
                    !texOutputPath.trim() ||
                    (!texSourcePath && !canvasRgbaSource)
                  }
                  onClick={() => void handleCompileTexture()}
                >
                  {isCompilingTex
                    ? t("loading", "Loading...")
                    : t("tex_studio_compile_btn", "Compile Texture & Mipmaps")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        ) : tab === "pbr" ? (
          <UniversalGroup
            title={t("pbr_group_title", "4-Channel PBR Mask Packer (AO / Roughness / Metallic / Alpha)")}
            icon={t("icon_layers", "layers")}
          >
            <div className="flex flex-col gap-4">
              {(
                [
                  { slot: "r" as const, title: t("pbr_ch_r", "Red Channel (e.g. Ambient Occlusion)") },
                  { slot: "g" as const, title: t("pbr_ch_g", "Green Channel (e.g. Roughness)") },
                  { slot: "b" as const, title: t("pbr_ch_b", "Blue Channel (e.g. Metallic)") },
                  { slot: "a" as const, title: t("pbr_ch_a", "Alpha Channel (e.g. Opacity / Height)") },
                ]
              ).map(({ slot, title }) => {
                const cfg = pbrChannels[slot];
                return (
                  <div
                    key={slot}
                    className="p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-[var(--text)]">{title}</span>
                      <button
                        type="button"
                        onClick={() => void handlePickPbrChannelFile(slot)}
                        className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-black uppercase tracking-widest text-[var(--accent)] flex items-center gap-1 cursor-pointer`}
                      >
                        <span className="material-symbols-outlined !text-[13px]">
                          {t("icon_folder_open", "folder_open")}
                        </span>
                        <span>{t("edge_autopush_btn_browse", "Browse")}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                      <input
                        value={cfg.file_path || ""}
                        onChange={(e) =>
                          setPbrChannels((prev) => ({
                            ...prev,
                            [slot]: { ...prev[slot], file_path: e.target.value },
                          }))
                        }
                        placeholder={t("pbr_empty_uses_const_ph", "Optional map path (blank uses constant)")}
                        className="h-10 glass-surface rounded-xl px-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                      />

                      <CustomDropdown
                        disableTint={true}
                        value={cfg.source_channel}
                        onChange={(vals: string[]) => {
                          if (vals[0]) {
                            setPbrChannels((prev) => ({
                              ...prev,
                              [slot]: { ...prev[slot], source_channel: vals[0] },
                            }));
                          }
                        }}
                        options={[
                          { id: "R", label: t("pbr_read_r", "Read Source Red") },
                          { id: "G", label: t("pbr_read_g", "Read Source Green") },
                          { id: "B", label: t("pbr_read_b", "Read Source Blue") },
                          { id: "A", label: t("pbr_read_a", "Read Source Alpha") },
                          { id: "LUMA", label: t("pbr_read_luma", "Read Luminance") },
                        ]}
                      />

                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={255}
                          value={cfg.fallback_value}
                          onChange={(e) =>
                            setPbrChannels((prev) => ({
                              ...prev,
                              [slot]: {
                                ...prev[slot],
                                fallback_value: Math.max(0, Math.min(255, Number(e.target.value) || 0)),
                              },
                            }))
                          }
                          className="h-10 w-20 glass-surface rounded-xl px-2.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                        />
                        <div className="flex-1">
                          <SidePanelPillToggle
                            checked={cfg.invert}
                            onChange={(inv) =>
                              setPbrChannels((prev) => ({
                                ...prev,
                                [slot]: { ...prev[slot], invert: inv },
                              }))
                            }
                            label={t("pbr_invert_ch", "Invert")}
                            icon={t("icon_contrast", "contrast")}
                            variant="warning"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <CustomDropdown
                  disableTint={true}
                  value={pbrFormat}
                  onChange={(vals: string[]) => {
                    if (vals[0]) setPbrFormat(vals[0]);
                  }}
                  options={outputFormatOptions}
                />
                <input
                  value={pbrOutputPath}
                  onChange={(e) => setPbrOutputPath(e.target.value)}
                  placeholder={t("pbr_out_ph", "Dev/Sandbox/MyMod/orm_packed.dds")}
                  className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                />
              </div>

              {pbrResult?.preview_png_data_url && (
                <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex justify-center">
                  <img
                    src={pbrResult.preview_png_data_url}
                    alt={t("preview", "Preview")}
                    className="max-h-[160px] object-contain rounded-lg"
                  />
                </div>
              )}

              <div className="flex justify-end">
                <ActionButton
                  variant="primary"
                  icon={t("icon_layers", "layers")}
                  disabled={isPackingPbr || !pbrOutputPath.trim()}
                  onClick={() => void handlePackPbr()}
                >
                  {isPackingPbr
                    ? t("loading", "Loading...")
                    : t("pbr_pack_compile_btn", "Pack 4-Channel PBR Map")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        ) : (
          <UniversalGroup
            title={t("audio_loop_group_title", "Sample-Accurate WAV (smpl) & OGG (Vorbis) Loop Studio")}
            icon={t("icon_graphic_eq", "graphic_eq")}
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ActionButton
                  variant="glass"
                  icon={t("icon_audio_file", "audio_file")}
                  onClick={() => void handleBrowseAudio()}
                >
                  {t("audio_pick_btn", "Select WAV or OGG File")}
                </ActionButton>

                {audioReport && (
                  <span
                    className={`${VAULT_CHIP_CLASS} ml-auto px-2.5 py-1 text-[10px] font-mono ${
                      audioReport.has_loop_points ? "text-[var(--success)]" : "text-[var(--subtext)]"
                    }`}
                  >
                    {audioReport.format} • {audioReport.sample_rate} Hz • {audioReport.channels}ch •{" "}
                    {audioReport.total_samples} {t("audio_samples_unit", "samples")} (
                    {audioReport.duration_seconds.toFixed(2)}s)
                  </span>
                )}
              </div>

              {audioReport && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t("audio_loop_start_label", "Loop Start Sample Frame")}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={audioReport.total_samples}
                        value={loopStartInput}
                        onChange={(e) => setLoopStartInput(e.target.value)}
                        className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                      />
                      <span className="text-[10px] font-mono text-[var(--subtext)] ml-1">
                        {(Number(loopStartInput || 0) / Math.max(1, audioReport.sample_rate)).toFixed(
                          3
                        )}
                        s
                      </span>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t("audio_loop_end_label", "Loop End Sample Frame")}
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={audioReport.total_samples}
                        value={loopEndInput}
                        onChange={(e) => setLoopEndInput(e.target.value)}
                        className="h-11 glass-surface rounded-xl px-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                      />
                      <span className="text-[10px] font-mono text-[var(--subtext)] ml-1">
                        {(Number(loopEndInput || 0) / Math.max(1, audioReport.sample_rate)).toFixed(
                          3
                        )}
                        s
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                    {audioReport.has_loop_points && (
                      <ActionButton
                        variant="danger"
                        icon={t("icon_link_off", "link_off")}
                        disabled={isSavingLoop}
                        onClick={() => void handleSaveAudioLoop(true)}
                      >
                        {t("audio_remove_loop_btn", "Remove Loop Tags")}
                      </ActionButton>
                    )}

                    <ActionButton
                      variant="primary"
                      icon={t("icon_repeat", "repeat")}
                      disabled={isSavingLoop}
                      onClick={() => void handleSaveAudioLoop(false)}
                    >
                      {isSavingLoop
                        ? t("loading", "Loading...")
                        : t("audio_write_loop_btn", "Write Seamless Loop Points")}
                    </ActionButton>
                  </div>
                </>
              )}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
