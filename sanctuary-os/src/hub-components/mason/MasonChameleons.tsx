import {
  EmptyState,
  SidePanel,
  PanelHeaderGroup,
  PanelHeaderButton,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../../LexiconContext";
import { useTheme } from "../../ThemeContext";
import { useStore } from "../../store";
import { MarketUploadPanel } from "../../side-panels/NexusSidePanels";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
} from "../../components/layouts/ElevatedHubLayout";
import type { HubOverviewQuickAction } from "../../components/layouts/ElevatedHubLayout";
import {
  ThemeCard,
  DynamicLexiconPreviewBanner,
} from "../../chameleon-components/ThemeCard";
import { ChameleonControlDashboard } from "../../chameleon-components/ChameleonControlDashboard";
import { ChameleonSandboxPreview } from "../../chameleon-components/ChameleonSandboxPreview";
import {
  exportThemeWithAssets,
  importThemeWithAssets,
  uploadThemeAssetsToCloud,
} from "../../chameleon-components/ChameleonShared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../../components/BlueprintPatchReadiness";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../../shared-components/ContextMenu";
import MasonFileBrowser from "../MasonFileBrowser";
import MasonEditorPanel from "../MasonEditorPanel";
import CreateLexiconSidePanel from "../CreateLexiconSidePanel";
import {
  useMasonFiles,
  clearIdeCachedDraft,
  writeWebMasonSandboxFile,
} from "../../hooks/useMasonFiles";
import { isDesktop } from "../../utils/envUtils";
import enDefault from "../../lexicons/en-default.json";
import {
  deepCountKeys,
  deepCompare,
  deepAddMissing,
  deepPurgeDeprecated,
} from "../../lib/MasonValidation";

function CreateThemePanel({ isOpen, onClose, onSelect, CORE_THEMES, customThemes }: any) {
  const { t } = useLexicon();
  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      widthClass="w-[800px] max-w-[95vw]"
      backdropZ="z-[15000]"
      panelZ="z-[15001]"
      title={t("theme_select_base", "Select Base {Chameleon}")}
      subtitle={t("theme_choose_blueprint", "Choose a {blueprint} to start your new signature")}
      icon={t("icon_palette", "palette")}
    >
      <div className="flex flex-col gap-8">
        <UniversalCard
          layout="horizontal"
          icon={t("icon_add", "add")}
          title={t("theme_blank", "Blank Theme")}
          onClick={() => onSelect(null)}
          className="w-full bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] border-[color-mix(in_srgb,var(--accent)_30%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] hover:scale-[1.01] transition-all cursor-pointer shadow-sm group"
        >
          <p className="text-[10px] font-bold text-[var(--subtext)] opacity-80 mt-1">
            {t("theme_scratch_desc", "Start from scratch")}
          </p>
        </UniversalCard>

        <div>
          <h4 className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest mb-4 ml-2">
            {t("theme_core_arch", "Core Themes")}
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(CORE_THEMES).map(([id, theme]: any) => (
              <UniversalCard
                key={id}
                layout="horizontal"
                title={theme.name}
                customIcon={
                  <div
                    className="w-10 h-10 rounded-xl shrink-0 shadow-sm"
                    style={{
                      backgroundColor: theme.bg || "var(--bg)",
                      border: `1px solid ${theme.accent || "var(--accent)"}`,
                    }}
                  />
                }
                onClick={() => onSelect(theme)}
                className="w-full cursor-pointer hover:scale-[1.02] transition-all group"
              >
                <p className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate mt-1">
                  {t("theme_core_os", "Core Theme")}
                </p>
              </UniversalCard>
            ))}
          </div>
        </div>

        <div>
          <h4 className="text-[9px] font-black text-[var(--subtext)] opacity-60 capitalize tracking-widest mb-4 ml-2">
            {t("theme_personal", "Your Personal {Chameleons}")}
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {Object.entries(customThemes).map(([id, theme]: any) => (
              <UniversalCard
                key={id}
                layout="horizontal"
                title={theme.name}
                customIcon={
                  <div
                    className="w-10 h-10 rounded-xl shrink-0 shadow-sm"
                    style={{
                      backgroundColor: theme.bg || "var(--bg)",
                      border: `1px solid ${theme.accent || "var(--accent)"}`,
                    }}
                  />
                }
                onClick={() => onSelect(theme)}
                className="w-full cursor-pointer hover:scale-[1.02] transition-all group"
              >
                <p className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate mt-1">
                  {t("theme_custom", "Custom Theme")}
                </p>
              </UniversalCard>
            ))}
          </div>
        </div>
      </div>
    </SidePanel>
  );
}

export function MasonChameleons({
  masonProfile,
  isVerifiedMason = false,
  vaultPath,
}: {
  masonProfile: any;
  isVerifiedMason?: boolean;
  vaultPath?: string;
}) {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const {
    currentTheme: osTheme,
    activeThemeId,
    setActiveThemeId,
    CORE_THEMES,
    customThemes,
    devThemes,
    updateTheme,
    renameTheme,
    createNewDevTheme,
    exportDevThemeToCustom,
    importTheme,
    deleteTheme,
  } = useTheme();

  // Lexicon file management hook (local Dev/Sandbox lexicons + Monaco IDE)
  const mason = useMasonFiles({ vaultPath, isCloudMode: false });
  const {
    pushStatus,
    files,
    showTimeline,
    setShowTimeline,
    problemsList,
    setProblemsList,
    activeVersionTimestamp,
    setActiveVersionTimestamp,
    editorRef,
    setEditorRef,
    renamingFile,
    setRenamingFile,
    renameInput,
    setRenameInput,
    renameExt,
    setRenameExt,
    deleteConfirmPath,
    setDeleteConfirmPath,
    isCreatePanelOpen: isCreateLexiconOpen,
    setIsCreatePanelOpen: setIsCreateLexiconOpen,
    showReference,
    setShowReference,
    referenceData,
    referenceLabel,
    splitRatio,
    isFullscreen,
    setIsFullscreen,
    openFiles,
    setOpenFiles,
    activeFileIndex,
    setActiveFileIndex,
    validateContent,
    openFile,
    closeFile,
    handleEditorChange,
    handleDeleteFile,
    handleRenameSubmit,
    handleCreateSubmit,
    handleImport,
  } = mason;

  const isResizing = useRef(false);

  const [editingThemeId, setEditingThemeId] = useState<string | null>(null);
  const [livePreview, setLivePreview] = useState(false);
  const [originalThemeId, setOriginalThemeId] = useState(activeThemeId);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTab, setActiveTab] = useState<
    "overview" | "themes_local" | "themes_synced" | "lexicons_local" | "lexicons_synced"
  >("overview");
  const [syncedThemes, setSyncedThemes] = useState<any[]>([]);
  const [syncedThemeEdits, setSyncedThemeEdits] = useState<Record<string, any>>({});
  const [syncedLexicons, setSyncedLexicons] = useState<any[]>([]);
  const [flags, setFlags] = useState<any[]>([]);

  const parseSyncedThemeData = (pt: any) => {
    const raw =
      typeof pt?.json_data === "string"
        ? (() => {
            try {
              return JSON.parse(pt.json_data);
            } catch {
              return {};
            }
          })()
        : pt?.json_data || pt?.theme_data || {};
    return {
      ...raw,
      id: pt?.id,
      name: raw?.name || pt?.name || t("market_untitled", "Untitled"),
    };
  };

  const fetchPublished = async () => {
    if (!masonProfile?.id) return;
    const { supabase } = await import("../../supabase");
    const { escapePostgrestFilterValue } = await import("../../utils/postgrestUtils");
    const uid = session?.user?.id || masonProfile?.profile_id || masonProfile?.id;
    const safeMasonId = escapePostgrestFilterValue(masonProfile.id);
    const safeUid = escapePostgrestFilterValue(uid);
    const orParts = [`author_id.eq.${safeMasonId}`];
    if (safeUid && safeUid !== safeMasonId) orParts.push(`author_id.eq.${safeUid}`);
    if (masonProfile.name) {
      const safeName = escapePostgrestFilterValue(masonProfile.name);
      if (safeName) {
        orParts.push(`author.ilike."${safeName}"`);
      }
    }
    const orFilter = orParts.join(",");

    const [themesRes, lexRes, flagsRes] = await Promise.all([
      supabase
        .from("nexus_assets")
        .select("*")
        .eq("asset_type", "chameleon")
        .or(orFilter),
      supabase
        .from("nexus_assets")
        .select("*")
        .eq("asset_type", "lexicon")
        .or(orFilter),
      supabase.from("nexus_reports").select("*").order("created_at", { ascending: false }),
    ]);

    if (themesRes.data) setSyncedThemes(themesRes.data);
    if (lexRes.data) setSyncedLexicons(lexRes.data);
    if (flagsRes.data) {
      const allMyAssets = [...(themesRes.data || []), ...(lexRes.data || [])];
      const assetMap = new Map(allMyAssets.map((a: any) => [a.id, a]));
      setFlags(
        flagsRes.data.filter((f: any) => {
          const asset = assetMap.get(f.asset_id);
          if (!asset) return false;
          if (f.status === "dismissed" || f.status === "creator_resolved") return false;
          return f.status === "pending" || asset.is_public === false || f.status !== "resolved";
        })
      );
    }
  };

  useEffect(() => {
    fetchPublished();
  }, [masonProfile?.id, session?.user?.id]);

  const syncedThemesMap = syncedThemes.reduce((acc: Record<string, any>, pt: any) => {
    acc[pt.id] = syncedThemeEdits[pt.id] || parseSyncedThemeData(pt);
    return acc;
  }, {});

  const allThemes: Record<string, any> = {
    ...CORE_THEMES,
    ...syncedThemesMap,
    ...customThemes,
    ...devThemes,
  };
  const baseEditingTheme = editingThemeId && allThemes[editingThemeId] ? allThemes[editingThemeId] : osTheme;
  const [draftMasonTheme, setDraftMasonTheme] = useState<any>(null);
  const draftMasonThemeRef = useRef<any>(null);
  const pendingMasonUpdatesRef = useRef<{ id: string; updates: Record<string, any> } | null>(null);
  const masonPersistTimerRef = useRef<number>(0);

  const flushMasonThemePersist = () => {
    if (masonPersistTimerRef.current) {
      window.clearTimeout(masonPersistTimerRef.current);
      masonPersistTimerRef.current = 0;
    }
    if (pendingMasonUpdatesRef.current) {
      const { id: targetId, updates: toCommit } = pendingMasonUpdatesRef.current;
      pendingMasonUpdatesRef.current = null;
      updateTheme(targetId, toCommit);
    }
  };

  useEffect(() => {
    if (editingThemeId) {
      const initial = allThemes[editingThemeId] || osTheme;
      setDraftMasonTheme(initial);
      draftMasonThemeRef.current = initial;
    } else {
      flushMasonThemePersist();
      setDraftMasonTheme(null);
      draftMasonThemeRef.current = null;
    }
  }, [editingThemeId]);

  useEffect(() => {
    return () => {
      flushMasonThemePersist();
    };
  }, []);

  const currentTheme = editingThemeId ? (draftMasonTheme || baseEditingTheme) : baseEditingTheme;

  const handleUpdateTheme = (updates: any) => {
    if (!editingThemeId || !updates) return;
    const nextDraft = { ...(draftMasonThemeRef.current || baseEditingTheme || {}), ...updates };
    draftMasonThemeRef.current = nextDraft;
    setDraftMasonTheme(nextDraft);

    if (syncedThemes.some((st) => st.id === editingThemeId) && !customThemes[editingThemeId] && !devThemes[editingThemeId]) {
      setSyncedThemeEdits((prev) => ({
        ...prev,
        [editingThemeId]: nextDraft,
      }));
      if (activeThemeId === editingThemeId || livePreview) {
        pendingMasonUpdatesRef.current = { id: editingThemeId, updates: nextDraft };
      } else {
        return;
      }
    } else {
      const prevPending =
        pendingMasonUpdatesRef.current?.id === editingThemeId
          ? pendingMasonUpdatesRef.current.updates
          : {};
      pendingMasonUpdatesRef.current = {
        id: editingThemeId,
        updates: { ...prevPending, ...updates },
      };
    }

    if (masonPersistTimerRef.current) {
      window.clearTimeout(masonPersistTimerRef.current);
    }
    masonPersistTimerRef.current = window.setTimeout(() => {
      flushMasonThemePersist();
    }, 220);
  };

  const handleExportThemeCard = (e: React.MouseEvent, themeObj: any) => {
    e.stopPropagation();
    exportThemeWithAssets(themeObj, {
      vaultPath,
      t,
      pushStatus: useStore.getState().pushStatus,
    });
  };

  const [isCreatePanelOpen, setIsCreatePanelOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | false>(false);
  const [uploadState, setUploadState] = useState({
    isOpen: false,
    editId: null as string | null,
    assetType: "chameleon",
    isHidden: false,
    fileContent: null as any,
    fileName: "",
    name: "",
    version: "1.0.0",
    description: "",
    releaseNotes: "",
    language: "English",
    newLanguage: "",
    lexiconType: "Theme",
    themeMode: "Dark",
  });

  const publishThemeToNexus = () => {
    if (!isVerifiedMason) {
      useStore
        .getState()
        .pushStatus(
          t(
            "nexus_upload_verified_mason_only",
            "Publishing Templates, {Lexicons}, and {Chameleons} to {Nexus} requires a Verified {Mason} studio. Local JSON export remains unrestricted."
          ),
          "warning"
        );
      return;
    }
    const bgHex = (currentTheme.bg || "#000000").replace("#", "");
    let themeMode = "Dark";
    if (bgHex.length === 6) {
      const r = parseInt(bgHex.substring(0, 2), 16);
      const g = parseInt(bgHex.substring(2, 4), 16);
      const b = parseInt(bgHex.substring(4, 6), 16);
      const yiq = (r * 299 + g * 587 + b * 114) / 1000;
      themeMode = yiq >= 128 ? "Light" : "Dark";
    }

    const isEdit =
      !!editingThemeId &&
      !editingThemeId.startsWith("dev_") &&
      !editingThemeId.startsWith("custom_") &&
      syncedThemes.some((st) => st.id === editingThemeId);
    const editThemeMeta = isEdit ? syncedThemes.find((st) => st.id === editingThemeId) : null;

    setUploadState({
      isOpen: true,
      editId: isEdit ? editingThemeId : null,
      assetType: "chameleon",
      isHidden: false,
      fileContent: currentTheme,
      fileName: currentTheme.name + ".json",
      name: currentTheme.name,
      version: editThemeMeta?.version || "1.0.0",
      description: editThemeMeta?.description || "",
      releaseNotes: "",
      language: "English",
      newLanguage: "",
      lexiconType: "Theme",
      themeMode,
    });
  };

  const handlePublishLexicon = async (file: any) => {
    if (!isVerifiedMason) {
      pushStatus(
        t(
          "nexus_upload_verified_mason_only",
          "Publishing Templates, {Lexicons}, and {Chameleons} to {Nexus} requires a Verified {Mason} studio. Local JSON export remains unrestricted."
        ),
        "warning"
      );
      return;
    }
    try {
      const parsed = JSON.parse(file.content);
      if (!parsed._meta_name) {
        pushStatus(t("alert_error", "Error"), "error");
        return;
      }
      const langMap: Record<string, string> = {
        en: "English",
        es: "Spanish",
        fr: "French",
        de: "German",
        it: "Italian",
        pt: "Portuguese",
        ru: "Russian",
        ja: "Japanese",
        ko: "Korean",
        zh: "Chinese",
      };
      const resolvedLang = parsed._meta_lang
        ? langMap[parsed._meta_lang.toLowerCase()] || parsed._meta_lang
        : "add_new";

      setUploadState({
        isOpen: true,
        editId: null,
        assetType: "lexicon",
        isHidden: false,
        fileContent: parsed,
        fileName: file.name,
        name: parsed._meta_name,
        version: String(parsed._meta_version || "1.0.0"),
        description: `Language Pack: ${resolvedLang === "add_new" ? "Custom" : resolvedLang}`,
        releaseNotes: "",
        language: resolvedLang,
        newLanguage: "",
        lexiconType: "Theme",
        themeMode: "Dark",
      });
    } catch (e: any) {
      pushStatus((t("alert_error", "Error: ")) + e.message, "error");
    }
  };

  const submitUpload = async (e?: React.FormEvent) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!isVerifiedMason) {
      useStore
        .getState()
        .pushStatus(
          t(
            "nexus_upload_verified_mason_only",
            "Publishing Templates, {Lexicons}, and {Chameleons} to {Nexus} requires a Verified {Mason} studio. Local JSON export remains unrestricted."
          ),
          "warning"
        );
      return;
    }
    try {
      const { supabase } = await import("../../supabase");
      const finalContent = { ...uploadState.fileContent };

      if (uploadState.assetType === "lexicon") {
        const finalLanguage =
          uploadState.language === "add_new" ? uploadState.newLanguage : uploadState.language;
        finalContent.version = uploadState.version;
        finalContent._meta_version = uploadState.version;

        const payload = {
          name: uploadState.name,
          version: uploadState.version,
          description: uploadState.description,
          release_notes: uploadState.releaseNotes,
          json_data: finalContent,
          asset_type: "lexicon",
          is_public: true,
          language: finalLanguage,
          lexicon_type: uploadState.lexiconType,
          author: masonProfile.name,
          author_id: session?.user?.id || masonProfile.id,
        };

        if (uploadState.editId) {
          const { error } = await supabase
            .from("nexus_assets")
            .update(payload)
            .eq("id", uploadState.editId);
          if (error) throw error;
          await supabase
            .from("nexus_reports")
            .update({ status: "dismissed" })
            .eq("asset_id", uploadState.editId);
          setFlags((prev) => prev.filter((f) => f.asset_id !== uploadState.editId));
          pushStatus(
            t("flag_res_toast_success", "Updated and resubmitted! Active flag cleared."),
            "success"
          );
        } else {
          const { error } = await supabase
            .from("nexus_assets")
            .insert([{ ...payload, downloads: 0 }]);
          if (error) throw error;
          pushStatus(t("upload_success", "Asset published successfully."), "success");
        }
        setUploadState((s) => ({ ...s, isOpen: false }));
        fetchPublished();
        return;
      }

      const { themeData: syncedThemeContent } = await uploadThemeAssetsToCloud(
        finalContent,
        supabase,
        { t }
      );

      const payload: any = {
        name: uploadState.name,
        version: uploadState.version,
        description: uploadState.description,
        release_notes: uploadState.releaseNotes,
        json_data: syncedThemeContent,
        asset_type: "chameleon",
        is_public: true,
        theme_mode: uploadState.themeMode,
        author: masonProfile.name,
        author_id: session?.user?.id || masonProfile.id,
      };

      if (uploadState.editId) {
        const { error } = await supabase
          .from("nexus_assets")
          .update(payload)
          .eq("id", uploadState.editId);
        if (error) throw error;
        await supabase
          .from("nexus_reports")
          .update({ status: "dismissed" })
          .eq("asset_id", uploadState.editId);
        setFlags((prev) => prev.filter((f) => f.asset_id !== uploadState.editId));
        useStore
          .getState()
          .pushStatus(
            t("flag_res_toast_success", "Updated and resubmitted! Active flag cleared."),
            "success"
          );
      } else {
        payload.downloads = 0;
        const { error } = await supabase.from("nexus_assets").insert([payload]);
        if (error) throw error;
        useStore
          .getState()
          .pushStatus(t("upload_success", "Asset published successfully."), "success");
      }
      setUploadState((s) => ({ ...s, isOpen: false }));
      fetchPublished();
    } catch (err: any) {
      useStore.getState().pushStatus(`Error: ${err.message}`, "error");
    }
  };

  // Lexicon Editor helpers
  const saveFile = async () => {
    if (activeFileIndex < 0) return;
    const file = openFiles[activeFileIndex];
    try {
      if (file.path.startsWith("web://sandbox/") || !isDesktop()) {
        writeWebMasonSandboxFile(file.path, file.content);
      } else {
        const normalizedPath = file.path.replace(/\//g, "\\");
        await invoke("save_file_with_history", { path: normalizedPath, content: file.content });
      }
      clearIdeCachedDraft(file.path);
      const newFiles = [...openFiles];
      newFiles[activeFileIndex].originalContent = file.content;
      setOpenFiles(newFiles);
      setActiveVersionTimestamp(null);
      try {
        const parsedLocal = JSON.parse(file.content);
        if (parsedLocal && (parsedLocal._meta_lang || parsedLocal.term_mod)) {
          const localId = file.name.replace(/\.json$/i, "");
          window.dispatchEvent(
            new CustomEvent("sanctuary-lexicon-updated", {
              detail: { id: localId, lexiconData: parsedLocal },
            })
          );
        }
      } catch {}
      pushStatus(t("alert_saved", "Saved"), "success");
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const activeFile = activeFileIndex >= 0 ? openFiles[activeFileIndex] : null;
  const isDirty = activeFile ? activeFile.content !== activeFile.originalContent : false;
  const isActiveFileLexicon = Boolean(
    activeFile &&
      (activeFile.content?.includes("_meta_lang") ||
        activeFile.content?.includes('"a_citizen"') ||
        activeFile.content?.includes('"term_mod"') ||
        activeFile.name?.match(/^[a-z]{2}-.+\.json$/i) !== null ||
        activeFile.name?.toLowerCase() === "simlish.json")
  );

  let validationStats: {
    total: number;
    missing: number;
    completelyMissing: number;
    deprecated: number;
  } | null = null;

  if (activeFile) {
    try {
      const parsed = JSON.parse(activeFile.content);
      const isEnDefault = activeFile.name.includes("en-default");
      const reference = isEnDefault
        ? null
        : referenceData && Object.keys(referenceData).length > 0
          ? referenceData
          : isActiveFileLexicon
            ? enDefault
            : null;
      if (reference) {
        const total = deepCountKeys(reference);
        const stats = deepCompare(reference, parsed, isActiveFileLexicon);
        validationStats = { total, ...stats };
      }
    } catch {}
  }

  const addMissingStrings = () => {
    if (!activeFile) return;
    try {
      const parsed = JSON.parse(activeFile.content);
      const reference =
        referenceData && Object.keys(referenceData).length > 0
          ? referenceData
          : isActiveFileLexicon
            ? enDefault
            : null;
      if (!reference) return;
      const newObj = deepAddMissing(reference, parsed, isActiveFileLexicon);
      const newContent = JSON.stringify(newObj, null, 2);
      if (editorRef && editorRef.getModel()) {
        const model = editorRef.getModel();
        editorRef.executeEdits("add-missing", [
          { range: model.getFullModelRange(), text: newContent, forceMoveMarkers: true },
        ]);
      } else {
        handleEditorChange(newContent);
      }
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const purgeDeprecatedStrings = () => {
    if (!activeFile) return;
    try {
      const parsed = JSON.parse(activeFile.content);
      const reference =
        referenceData && Object.keys(referenceData).length > 0
          ? referenceData
          : isActiveFileLexicon
            ? enDefault
            : null;
      if (!reference) return;
      const newObj = deepPurgeDeprecated(reference, parsed, isActiveFileLexicon);
      const newContent = JSON.stringify(newObj, null, 2);
      if (editorRef && editorRef.getModel()) {
        const model = editorRef.getModel();
        editorRef.executeEdits("purge-deprecated", [
          { range: model.getFullModelRange(), text: newContent, forceMoveMarkers: true },
        ]);
      } else {
        handleEditorChange(newContent);
      }
    } catch {
      pushStatus(t("alert_error", "Error"), "error");
    }
  };

  const jumpToNextEmpty = () => {
    if (!editorRef) return;
    const model = editorRef.getModel();
    if (!model) return;
    const matches = model.findMatches('"[^"]+"\\s*:\\s*(""|\\[\\]|\\{\\})', false, true, false, null, true);
    if (matches && matches.length > 0) {
      const position = editorRef.getPosition();
      if (!position) return;
      let nextMatch = matches.find(
        (m: any) =>
          m.range.startLineNumber > position.lineNumber ||
          (m.range.startLineNumber === position.lineNumber && m.range.startColumn > position.column)
      );
      if (!nextMatch) nextMatch = matches[0];
      editorRef.revealLineInCenter(nextMatch.range.startLineNumber);
      editorRef.setPosition({
        lineNumber: nextMatch.range.endLineNumber,
        column: nextMatch.range.endColumn - 1,
      });
      editorRef.focus();
    }
  };

  const initialEditSnapshotRef = useRef<any>(null);

  const openEditor = (id: string) => {
    setLivePreview(false);
    setEditingThemeId(id);
    setOriginalThemeId(activeThemeId);
    const snap = allThemes[id] || osTheme;
    initialEditSnapshotRef.current = snap ? JSON.parse(JSON.stringify(snap)) : null;
  };

  const localCustomThemes = Object.entries(customThemes);
  const localDevThemes = Object.entries(devThemes);
  const localLexiconFiles = (files || []).filter(
    (f: any) => f.name.match(/^[a-z]{2}-.+\.json$/i) || f.name.toLowerCase() === "simlish.json"
  );

  const unsavedLexicons = openFiles.filter((f: any) => f.content !== f.originalContent);
  const flaggedThemes = syncedThemes.filter(
    (st) => flags.some((f) => f.asset_id === st.id) || st.is_public === false
  );
  const flaggedLexicons = syncedLexicons.filter(
    (lx) => flags.some((f) => f.asset_id === lx.id) || lx.is_public === false
  );
  const dirtySyncedThemes = syncedThemes.filter(
    (st) =>
      Boolean(syncedThemeEdits[st.id]) &&
      !flags.some((f) => f.asset_id === st.id) &&
      st.is_public !== false
  );
  const totalAestheticsIssues =
    flaggedThemes.length +
    flaggedLexicons.length +
    dirtySyncedThemes.length +
    unsavedLexicons.length;
  const hasAestheticsDanger =
    syncedThemes.some((st) => flags.some((f) => f.asset_id === st.id)) ||
    syncedLexicons.some((lx) => flags.some((f) => f.asset_id === lx.id));
  const totalAestheticsCount =
    localCustomThemes.length +
    localDevThemes.length +
    syncedThemes.length +
    localLexiconFiles.length +
    syncedLexicons.length;

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...formatOverviewTabMeta({
        issueCount: totalAestheticsIssues,
        fallbackNumber: totalAestheticsCount,
        hasDanger: hasAestheticsDanger,
        t,
      }),
    },
    {
      id: "themes_local",
      label: t("chameleons_tab_themes_local", "Local {Chameleons}"),
      icon: t("icon_palette", "palette"),
      number: String(localCustomThemes.length + localDevThemes.length),
    },
    {
      id: "themes_synced",
      label: t("chameleons_tab_themes_synced", "{Nexus} {Chameleons}"),
      icon: t("icon_cloud_done", "cloud_done"),
      number: String(syncedThemes.length),
    },
    {
      id: "lexicons_local",
      label: t("chameleons_tab_lexicons_local", "Local {Lexicons}"),
      icon: t("icon_translate", "translate"),
      number: String(localLexiconFiles.length),
    },
    {
      id: "lexicons_synced",
      label: t("chameleons_tab_lexicons_synced", "{Nexus} {Lexicons}"),
      icon: t("icon_public", "public"),
      number: String(syncedLexicons.length),
    },
  ];

  const renderThemeLeadCard = () => (
    <LiquidGlassAlertCard
      isAlertCard={true}
      tintedBorder={true}
      icon={t("icon_add_circle", "add_circle")}
      accentVar="var(--warning)"
      iconColorClass="text-[var(--warning)]"
      badgeIcon={t("icon_palette", "palette")}
      badgeLabel={t("term_chameleons", "{Chameleons}")}
      overline={t("term_chameleons", "{Chameleons}")}
      title={t("chameleons_btn_new_theme", "New {Chameleon}")}
      description={t(
        "chameleon_lead_card_desc",
        "Design a custom {chameleon} in Theme Forge or import a theme file."
      )}
      actionLabel={t("auto_create_file", "Create")}
      actionIcon={t("icon_add", "add")}
      actionVariant="glass"
      onAction={() => setIsCreatePanelOpen(true)}
      secondaryActionLabel={t("btn_import", "Import")}
      secondaryActionIcon={t("icon_upload", "upload")}
      onSecondaryAction={async () => {
        const res = await importThemeWithAssets({
          t,
          pushStatus: useStore.getState().pushStatus,
        });
        if (res?.theme) {
          importTheme(res.theme);
        }
      }}
      onClick={() => setIsCreatePanelOpen(true)}
    />
  );

  const renderLexiconLeadCard = () => (
    <LiquidGlassAlertCard
      isAlertCard={true}
      tintedBorder={true}
      icon={t("icon_add_circle", "add_circle")}
      accentVar="var(--warning)"
      iconColorClass="text-[var(--warning)]"
      badgeIcon={t("icon_translate", "translate")}
      badgeLabel={t("term_lexicons", "{Lexicons}")}
      overline={t("term_lexicons", "{Lexicons}")}
      title={t("chameleons_btn_new_lexicon", "New {Lexicon}")}
      description={t(
        "lexicon_create_lead_desc",
        "Author a new {lexicon} pack or import an existing JSON dictionary."
      )}
      actionLabel={t("auto_create_file", "Create")}
      actionIcon={t("icon_add", "add")}
      actionVariant="glass"
      onAction={() => {
        mason.setCreateMode("lexicon");
        setIsCreateLexiconOpen(true);
      }}
      secondaryActionLabel={t("btn_import", "Import")}
      secondaryActionIcon={t("icon_upload", "upload")}
      onSecondaryAction={handleImport}
      onClick={() => {
        mason.setCreateMode("lexicon");
        setIsCreateLexiconOpen(true);
      }}
    />
  );

  const renderLanding = () => {
    const recentThemeItems = [
      ...localDevThemes.map(([id, th]: any) => ({
        id,
        themeData: th,
        isDev: true,
        isCloud: false,
      })),
      ...localCustomThemes.map(([id, th]: any) => ({
        id,
        themeData: th,
        isDev: false,
        isCloud: false,
      })),
      ...[...syncedThemes]
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
        .map((pt: any) => ({
          id: pt.id,
          themeData: syncedThemesMap[pt.id] || parseSyncedThemeData(pt),
          isDev: false,
          isCloud: true,
        })),
    ].slice(0, 2);

    const recentLexiconItems = [
      ...localLexiconFiles.map((file: any) => ({
        kind: "local" as const,
        id: file.path,
        title: file.name.replace(/\.json$/i, ""),
        subtitle: t("auto_lexicon_pack", "Lexicon Pack"),
        badge: t("local", "Local"),
        onClick: () => openFile(file),
      })),
      ...syncedLexicons.map((lx: any) => ({
        kind: "synced" as const,
        id: lx.id,
        title: lx.name,
        subtitle: `${lx.language || t("language", "Language")} • v${lx.version || "1.0.0"}`,
        badge: t("synced_badge", "Synced"),
        onClick: () => {
          const parsed =
            typeof lx.json_data === "string" ? JSON.parse(lx.json_data) : lx.json_data;
          setUploadState({
            isOpen: true,
            editId: lx.id,
            assetType: "lexicon",
            isHidden: lx.is_public === false,
            fileContent: parsed,
            fileName: `${lx.name}.json`,
            name: lx.name,
            version: lx.version || "1.0.0",
            description: lx.description || "",
            releaseNotes: lx.release_notes || "",
            language: lx.language || "English",
            newLanguage: "",
            lexiconType: lx.lexicon_type || "Theme",
            themeMode: "Dark",
          });
        },
      })),
    ].slice(0, 2);

    const attentionCards: React.ReactNode[] = [
      ...flaggedThemes.map((pt: any) => {
        const themeData = syncedThemesMap[pt.id] || parseSyncedThemeData(pt);
        const itemFlag = flags.find((f) => f.asset_id === pt.id);
        const flagReason =
          itemFlag?.reason ||
          itemFlag?.description ||
          t(
            "flag_res_default_issue_desc",
            "Reported for missing keys, broken formatting, or version incompatibility."
          );
        return (
          <ThemeCard
            key={`flag_theme_${pt.id}`}
            id={pt.id}
            data={themeData}
            theme={themeData}
            isDev={false}
            isFlagged={true}
            flagReason={flagReason}
            activeThemeId={activeThemeId}
            onClick={() => openEditor(pt.id)}
            confirmDelete={confirmDelete}
            setConfirmDelete={setConfirmDelete}
            isCloud={true}
          />
        );
      }),
      ...flaggedLexicons.map((lx: any) => {
        const itemFlag = flags.find((f) => f.asset_id === lx.id);
        const flagReason =
          itemFlag?.reason ||
          itemFlag?.description ||
          t(
            "flag_res_default_issue_desc",
            "Reported for missing keys, broken formatting, or version incompatibility."
          );
        const openFlagged = () => {
          const parsed =
            typeof lx.json_data === "string" ? JSON.parse(lx.json_data) : lx.json_data;
          setUploadState({
            isOpen: true,
            editId: lx.id,
            assetType: "lexicon",
            isHidden: lx.is_public === false,
            fileContent: parsed,
            fileName: `${lx.name}.json`,
            name: lx.name,
            version: lx.version || "1.0.0",
            description: lx.description || "",
            releaseNotes: lx.release_notes || "",
            language: lx.language || "English",
            newLanguage: "",
            lexiconType: lx.lexicon_type || "Theme",
            themeMode: "Dark",
          });
        };
        return (
          <UniversalCard
            key={`flag_lex_${lx.id}`}
            layout="vertical"
            icon={t("icon_translate", "translate")}
            customIcon={<DynamicLexiconPreviewBanner data={lx} heightClass="h-full" />}
            title={lx.name}
            subtitle={`${t("flagged", "Flagged")} • ${lx.language || t("language", "Language")} • v${lx.version || "1.0.0"}`}
            onClick={openFlagged}
            onContextMenu={(e) => {
              openSanctuaryContextMenu(e, [
                {
                  label: t("flag_res_resolve_btn_short", "Resolve & Resubmit"),
                  icon: t("icon_edit", "edit"),
                  onClick: openFlagged,
                },
                {
                  label: t("copy", "Copy"),
                  icon: t("icon_content_copy", "content_copy"),
                  dividerBefore: true,
                  onClick: () => navigator.clipboard?.writeText(String(lx.name || "")),
                },
              ]);
            }}
            imageOverlay={
              <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                <div className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                    {t("icon_flag", "flag")}
                  </span>
                  <span>{t("flagged", "Flagged")}</span>
                </div>
              </div>
            }
            badges={
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_translate", "translate")}
                </span>
                <span>{t("auto_lexicon_pack", "Lexicon Pack")}</span>
              </div>
            }
            footer={
              <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                <span className="flex items-center gap-1.5 text-[var(--danger)]">
                  <span className="material-symbols-outlined !text-[13px]">
                    {t("icon_flag", "flag")}
                  </span>
                  <span>{t("flag_res_action_needed", "Action Needed")}</span>
                </span>
                <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                  {t("flag_res_resolve_btn_short", "Resolve & Resubmit")}{" "}
                  <span className="text-base leading-none">&rarr;</span>
                </span>
              </div>
            }
          >
            <div className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_26%,transparent)] flex items-center gap-2.5 mt-1">
              <div className="w-6 h-6 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined !text-[13px] text-[var(--danger)]">
                  {t("icon_flag", "flag")}
                </span>
              </div>
              <p className="text-[11px] font-semibold text-[var(--text)] opacity-90 leading-snug line-clamp-2">
                {String(flagReason).replace(/\s+\?\s+/g, " — ")}
              </p>
            </div>
          </UniversalCard>
        );
      }),
      ...dirtySyncedThemes.map((pt: any) => {
        const themeData = syncedThemesMap[pt.id] || parseSyncedThemeData(pt);
        return (
          <ThemeCard
            key={`dirty_theme_${pt.id}`}
            id={pt.id}
            data={themeData}
            theme={themeData}
            isDev={true}
            activeThemeId={activeThemeId}
            onClick={() => openEditor(pt.id)}
            handleExportTheme={handleExportThemeCard}
            confirmDelete={confirmDelete}
            setConfirmDelete={setConfirmDelete}
            isCloud={true}
          />
        );
      }),
      ...unsavedLexicons.map((file: any) => (
        <UniversalCard
          key={`unsaved_${file.path}`}
          layout="vertical"
          icon={t("icon_translate", "translate")}
          customIcon={<DynamicLexiconPreviewBanner data={file} heightClass="h-full" />}
          title={file.name.replace(/\.json$/i, "")}
          subtitle={t("ide_unsaved_files", "Unsaved Changes")}
          onClick={() => openFile(file)}
          onContextMenu={(e) => {
            const menuItems: SanctuaryContextMenuItem[] = [
              {
                label: t("edit", "Edit"),
                icon: t("icon_edit", "edit"),
                onClick: () => openFile(file),
              },
              {
                label: t("copy", "Copy"),
                icon: t("icon_content_copy", "content_copy"),
                dividerBefore: true,
                onClick: () => navigator.clipboard?.writeText(String(file.name || "")),
              },
            ];
            openSanctuaryContextMenu(e, menuItems);
          }}
          className="border-[color-mix(in_srgb,var(--warning)_40%,transparent)]"
          imageOverlay={
            <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_warning", "warning")}
                </span>
                <span>{t("unsaved_changes", "Unsaved")}</span>
              </div>
            </div>
          }
          badges={
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_translate", "translate")}
              </span>
              <span>{t("auto_lexicon_pack", "Lexicon Pack")}</span>
            </div>
          }
        />
      )),
    ].slice(0, 3);

    const firstEditableThemeId =
      localDevThemes[0]?.[0] || localCustomThemes[0]?.[0] || syncedThemes[0]?.id || null;

    const quickActions: HubOverviewQuickAction[] = [
      {
        id: "qa-new-chameleon",
        icon: t("icon_add_circle", "add_circle"),
        title: t("chameleons_btn_new_theme", "New {Chameleon}"),
        subtitle: t("mason_qa_new_chameleon_sub", "Start from base or blank signature"),
        onClick: () => setIsCreatePanelOpen(true),
        iconColorClass: "text-[var(--accent)]",
      },
      {
        id: "qa-open-theme-forge",
        icon: t("icon_palette", "palette"),
        title: t("mason_qa_open_forge_title", "Open Theme Forge"),
        subtitle: t("mason_qa_open_forge_sub", "Launch live {Chameleon} sandbox editor"),
        onClick: () => {
          if (firstEditableThemeId) openEditor(firstEditableThemeId);
          else setIsCreatePanelOpen(true);
        },
      },
      {
        id: "qa-new-lexicon",
        icon: t("icon_translate", "translate"),
        title: t("chameleons_btn_new_lexicon", "New {Lexicon}"),
        subtitle: t("mason_qa_new_lexicon_sub", "Create a new dictionary pack"),
        onClick: () => {
          mason.setCreateMode("lexicon");
          setIsCreateLexiconOpen(true);
        },
      },
      {
        id: "qa-import-theme-json",
        icon: t("icon_upload_file", "upload_file"),
        title: t("mason_qa_import_json_title", "Import JSON"),
        subtitle: t("mason_qa_import_json_sub", "Load a local {Chameleon} package"),
        onClick: async () => {
          const res = await importThemeWithAssets({
            t,
            pushStatus: useStore.getState().pushStatus,
          });
          if (res?.theme) {
            importTheme(res.theme);
          }
        },
      },
      {
        id: "qa-published-chameleons",
        icon: t("icon_cloud_done", "cloud_done"),
        title: t("chameleons_tab_themes_synced", "{Nexus} {Chameleons}"),
        subtitle: `${syncedThemes.length} ${t("term_chameleons", "{Chameleons}")}`,
        onClick: () => setActiveTab("themes_synced"),
        iconColorClass: "text-[var(--success)]",
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={attentionCards}
        needsAttentionSubtitle={t(
          "mason_chameleons_attention_sub",
          "Flagged packages and unsaved local {Chameleon} or {Lexicon} edits"
        )}
        needsAttentionSeverity={hasAestheticsDanger ? "danger" : "warning"}
        quickActions={quickActions}
      >
        <HubOverviewSection
          icon={t("icon_palette", "palette")}
          iconColorClass="text-[var(--accent)]"
          title={t("term_chameleons", "{Chameleons}")}
          subtitle={t(
            "mason_chameleons_themes_sub",
            "Design custom {Chameleons} in Theme Forge or manage published signatures"
          )}
          onJump={() => setActiveTab("themes_local")}
          jumpTooltip={t("chameleons_tab_themes_local", "Local {Chameleons}")}
          isEmpty={false}
        >
          {renderThemeLeadCard()}
          {recentThemeItems.map((item) => (
            <ThemeCard
              key={item.id}
              id={item.id}
              data={item.themeData}
              theme={item.themeData}
              isDev={item.isDev}
              activeThemeId={activeThemeId}
              onClick={() => openEditor(item.id)}
              handleExportTheme={handleExportThemeCard}
              deleteTheme={item.isCloud ? undefined : deleteTheme}
              confirmDelete={confirmDelete}
              setConfirmDelete={setConfirmDelete}
              isCloud={item.isCloud}
            />
          ))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_translate", "translate")}
          iconColorClass="text-[var(--accent)]"
          title={t("term_lexicons", "{Lexicons}")}
          subtitle={t(
            "mason_chameleons_lexicons_sub",
            "Author localization dictionaries and thematic {Lexicon} packs"
          )}
          onJump={() => setActiveTab("lexicons_local")}
          jumpTooltip={t("chameleons_tab_lexicons_local", "Local {Lexicons}")}
          isEmpty={false}
        >
          {renderLexiconLeadCard()}
          {recentLexiconItems.map((lx) => (
            <UniversalCard
              key={lx.id}
              layout="vertical"
              icon={t("icon_translate", "translate")}
              customIcon={
                <DynamicLexiconPreviewBanner data={{ name: lx.title, ...lx }} heightClass="h-full" />
              }
              title={lx.title}
              subtitle={lx.subtitle}
              onClick={lx.onClick}
              onContextMenu={(e) => {
                const menuItems: SanctuaryContextMenuItem[] = [
                  {
                    label: t("edit", "Edit"),
                    icon: t("icon_edit", "edit"),
                    onClick: lx.onClick,
                  },
                  {
                    label: t("copy", "Copy"),
                    icon: t("icon_content_copy", "content_copy"),
                    dividerBefore: true,
                    onClick: () => navigator.clipboard?.writeText(String(lx.title || "")),
                  },
                ];
                openSanctuaryContextMenu(e, menuItems);
              }}
              imageOverlay={
                <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                  <div className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {lx.kind === "synced"
                        ? t("icon_cloud_done", "cloud_done")
                        : t("icon_science", "science")}
                    </span>
                    <span>{lx.badge}</span>
                  </div>
                </div>
              }
              badges={
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_translate", "translate")}
                    </span>
                    <span>{t("auto_lexicon_pack", "Lexicon Pack")}</span>
                  </div>
                </div>
              }
            />
          ))}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const renderContent = () => {
    if (activeTab === "overview") return renderLanding();

    if (activeTab === "themes_synced") {
      const filteredSynced = syncedThemes.filter(
        (pt) => !searchQuery || (pt.name || "").toLowerCase().includes(searchQuery.toLowerCase())
      );
      return (
        <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
          {filteredSynced.length === 0 ? (
            <EmptyState
              icon={t("icon_cloud_done", "cloud_done")}
              title={t("no_themes", "No Synced {Chameleons}")}
              className="py-12"
            />
          ) : (
            <div className="sa-card-grid w-full">
              {filteredSynced.map((pt: any) => {
                const themeData = syncedThemesMap[pt.id] || parseSyncedThemeData(pt);
                const itemFlag = flags.find((f) => f.asset_id === pt.id);
                const isItemFlagged = Boolean(itemFlag);
                const flagReason =
                  itemFlag?.reason ||
                  itemFlag?.description ||
                  t(
                    "flag_res_default_issue_desc",
                    "Reported for missing keys, broken formatting, or version incompatibility."
                  );
                return (
                  <ThemeCard
                    key={pt.id}
                    id={pt.id}
                    data={themeData}
                    theme={themeData}
                    isDev={false}
                    isFlagged={isItemFlagged}
                    flagReason={isItemFlagged ? flagReason : ""}
                    activeThemeId={activeThemeId}
                    onClick={() => openEditor(pt.id)}
                    handleExportTheme={handleExportThemeCard}
                    confirmDelete={confirmDelete}
                    setConfirmDelete={setConfirmDelete}
                    isCloud={true}
                  />
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (activeTab === "themes_local") {
      const filteredCustom = localCustomThemes.filter(
        ([, theme]: any) =>
          !searchQuery || (theme?.name || "").toLowerCase().includes(searchQuery.toLowerCase())
      );
      const filteredDev = localDevThemes.filter(
        ([, theme]: any) =>
          !searchQuery || (theme?.name || "").toLowerCase().includes(searchQuery.toLowerCase())
      );
      const hasSearch = Boolean(searchQuery.trim());
      return (
        <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
          {hasSearch && filteredCustom.length === 0 && filteredDev.length === 0 ? (
            <EmptyState
              icon={t("icon_palette", "palette")}
              title={t("no_themes", "No Local {Chameleons}")}
              className="py-12"
            />
          ) : (
            <div className="sa-card-grid w-full">
              {!hasSearch && renderThemeLeadCard()}
              {filteredCustom.map(([id, theme]: any) => (
                <ThemeCard
                  key={id}
                  id={id}
                  data={theme}
                  theme={theme}
                  isDev={false}
                  activeThemeId={activeThemeId}
                  onClick={() => openEditor(id)}
                  handleExportTheme={handleExportThemeCard}
                  deleteTheme={deleteTheme}
                  onDelete={deleteTheme}
                  confirmDelete={confirmDelete}
                  setConfirmDelete={setConfirmDelete}
                />
              ))}
              {filteredDev.map(([id, theme]: any) => (
                <ThemeCard
                  key={id}
                  id={id}
                  data={theme}
                  theme={theme}
                  isDev={true}
                  activeThemeId={activeThemeId}
                  onClick={() => openEditor(id)}
                  handleExportTheme={handleExportThemeCard}
                  deleteTheme={deleteTheme}
                  onDelete={deleteTheme}
                  confirmDelete={confirmDelete}
                  setConfirmDelete={setConfirmDelete}
                />
              ))}
            </div>
          )}
        </div>
      );
    }

    if (activeTab === "lexicons_local") {
      return (
        <MasonFileBrowser
          t={t}
          isCloudMode={false}
          internalCloudTarget="sanctuary_lexicons"
          files={localLexiconFiles}
          searchQuery={searchQuery}
          fileTypeFilter="lexicon"
          fetchError={mason.fetchError}
          openFile={openFile}
          renamingFile={renamingFile}
          setRenamingFile={setRenamingFile}
          renameInput={renameInput}
          setRenameInput={setRenameInput}
          renameExt={renameExt}
          setRenameExt={setRenameExt}
          handleRenameSubmit={handleRenameSubmit}
          deleteConfirmPath={deleteConfirmPath}
          setDeleteConfirmPath={setDeleteConfirmPath}
          handleDeleteFile={handleDeleteFile}
          openFiles={openFiles}
          handlePublishLexicon={isVerifiedMason ? handlePublishLexicon : undefined}
          leadCard={!searchQuery.trim() ? renderLexiconLeadCard() : undefined}
        />
      );
    }

    // lexicons_synced
    return (
      <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
        {syncedLexicons.length === 0 ? (
          <EmptyState icon={t("icon_public", "public")} title={t("registry_no_mods", "No {Mods} Found")} className="py-12" />
        ) : (
          <div className="sa-card-grid w-full">
            {syncedLexicons
              .filter(
                (lx) => !searchQuery || (lx.name || "").toLowerCase().includes(searchQuery.toLowerCase())
              )
              .map((lx: any) => {
                const itemFlag = flags.find((f) => f.asset_id === lx.id);
                const isItemFlagged = Boolean(itemFlag);
                const flagReason =
                  itemFlag?.reason ||
                  itemFlag?.description ||
                  t(
                    "flag_res_default_issue_desc",
                    "Reported for missing keys, broken formatting, or version incompatibility."
                  );
                return (
                  <UniversalCard
                    key={lx.id}
                    layout="vertical"
                    title={lx.name}
                    subtitle={
                      isItemFlagged
                        ? `${t("flagged", "Flagged")} • ${lx.language || "Language"} • v${lx.version || "1.0.0"}`
                        : `${lx.language || "Language"} • v${lx.version || "1.0.0"}`
                    }
                    onClick={() => {
                      const parsed =
                        typeof lx.json_data === "string" ? JSON.parse(lx.json_data) : lx.json_data;
                      setUploadState({
                        isOpen: true,
                        editId: lx.id,
                        assetType: "lexicon",
                        isHidden: lx.is_public === false,
                        fileContent: parsed,
                        fileName: `${lx.name}.json`,
                        name: lx.name,
                        version: lx.version || "1.0.0",
                        description: lx.description || "",
                        releaseNotes: lx.release_notes || "",
                        language: lx.language || "English",
                        newLanguage: "",
                        lexiconType: lx.lexicon_type || "Theme",
                        themeMode: "Dark",
                      });
                    }}
                    onContextMenu={(e) => {
                      const openSynced = () => {
                        const parsed =
                          typeof lx.json_data === "string" ? JSON.parse(lx.json_data) : lx.json_data;
                        setUploadState({
                          isOpen: true,
                          editId: lx.id,
                          assetType: "lexicon",
                          isHidden: lx.is_public === false,
                          fileContent: parsed,
                          fileName: `${lx.name}.json`,
                          name: lx.name,
                          version: lx.version || "1.0.0",
                          description: lx.description || "",
                          releaseNotes: lx.release_notes || "",
                          language: lx.language || "English",
                          newLanguage: "",
                          lexiconType: lx.lexicon_type || "Theme",
                          themeMode: "Dark",
                        });
                      };
                      openSanctuaryContextMenu(e, [
                        {
                          label: isItemFlagged
                            ? t("flag_res_resolve_btn_short", "Resolve & Resubmit")
                            : t("edit", "Edit"),
                          icon: t("icon_edit", "edit"),
                          onClick: openSynced,
                        },
                        {
                          label: t("copy", "Copy"),
                          icon: t("icon_content_copy", "content_copy"),
                          dividerBefore: true,
                          onClick: () => navigator.clipboard?.writeText(String(lx.name || "")),
                        },
                      ]);
                    }}
                    customIcon={<DynamicLexiconPreviewBanner data={lx} heightClass="h-full" />}
                    imageOverlay={
                      <div className="absolute top-2.5 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
                        <div className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0">
                          <span
                            className={`material-symbols-outlined !text-[12px] ${
                              isItemFlagged ? "text-[var(--danger)]" : "text-[var(--accent)]"
                            }`}
                          >
                            {isItemFlagged
                              ? t("icon_flag", "flag")
                              : t("icon_cloud_done", "cloud_done")}
                          </span>
                          <span>
                            {isItemFlagged ? t("flagged", "Flagged") : t("synced", "Synced")}
                          </span>
                        </div>
                      </div>
                    }
                    badges={
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[9px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5 shrink-0">
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_language", "language")}
                          </span>
                          <span>{lx.language || t("auto_lexicon_pack", "Lexicon Pack")}</span>
                        </div>
                      </div>
                    }
                    footer={
                      isItemFlagged ? (
                        <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          <span className="flex items-center gap-1.5 text-[var(--danger)]">
                            <span className="material-symbols-outlined !text-[13px]">
                              {t("icon_flag", "flag")}
                            </span>
                            <span>{t("flag_res_action_needed", "Action Needed")}</span>
                          </span>
                          <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 shrink-0">
                            {t("flag_res_resolve_btn_short", "Resolve & Resubmit")}{" "}
                            <span className="text-base leading-none">&rarr;</span>
                          </span>
                        </div>
                      ) : undefined
                    }
                  >
                    {isItemFlagged && (
                      <div className="px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_28%,transparent)] flex items-start gap-2 mt-1">
                        <span className="material-symbols-outlined !text-[14px] text-[var(--danger)] shrink-0 mt-0.5">
                          {t("icon_report", "report")}
                        </span>
                        <p className="text-[11px] font-semibold text-[var(--text)] leading-snug line-clamp-2">
                          {flagReason}
                        </p>
                      </div>
                    )}
                  </UniversalCard>
                );
              })}
          </div>
        )}
      </div>
    );
  };

  return (
    <ElevatedHubLayout
      headerTitle={t("tab_aesthetics", "Aesthetics")}
      headerIcon={t("icon_palette", "palette") as string}
      search={searchQuery}
      onSearchChange={setSearchQuery}
      searchPlaceholder={t("ui_search_chameleons", "Search {Chameleons}...") as string}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as any)}
      hideSearch={activeTab === "overview"}
    >
      {renderContent()}

      {/* Chameleon Theme Editor SidePanel */}
      <SidePanel
        isOpen={!!editingThemeId}
        onClose={() => {
          flushMasonThemePersist();
          setLivePreview(false);
          setEditingThemeId(null);
          setActiveThemeId(originalThemeId);
        }}
        title={t("ui_theme_editor", "Theme Editor")}
        subtitle={
          typeof editingThemeId === "string" && editingThemeId.startsWith("dev_")
            ? t("ui_dev_matrix", "Dev Matrix")
            : t("ui_system_theme", "System Theme")
        }
        icon={t("icon_palette", "palette")}
        iconColorClass="theme-text-accent"
        isResizable={true}
        defaultWidth={1400}
        noPadding={true}
        noScroll={true}
        headerActions={
          typeof editingThemeId === "string" ? (
            <>
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={
                    livePreview
                      ? t("icon_visibility", "visibility")
                      : t("icon_visibility_off", "visibility_off")
                  }
                  tooltip={
                    livePreview
                      ? t("ui_os_preview_on", "Live Preview On")
                      : t("ui_os_preview_off", "Live Preview Off")
                  }
                  variant={livePreview ? "success" : "default"}
                  onClick={() => setLivePreview((prev) => !prev)}
                />
                <PanelHeaderButton
                  icon={t("icon_check_circle", "check_circle")}
                  tooltip={t("ui_btn_apply", "Apply Theme")}
                  variant={editingThemeId === activeThemeId ? "success" : "default"}
                  onClick={() => {
                    setActiveThemeId(editingThemeId);
                    setOriginalThemeId(editingThemeId);
                    useStore
                      .getState()
                      .pushStatus(t("ui_theme_applied", "Theme Applied"), "success");
                  }}
                />
                {editingThemeId.startsWith("dev_") && (
                  <PanelHeaderButton
                    icon={t("icon_save", "save")}
                    tooltip={t("ui_export_theme", "Save Locally")}
                    onClick={() => {
                      exportDevThemeToCustom(editingThemeId);
                      useStore
                        .getState()
                        .pushStatus(t("ui_saved_personal", "Saved to Themes"), "success");
                    }}
                    variant="primary"
                  />
                )}
                {isVerifiedMason && (
                  <PanelHeaderButton
                    icon={t("icon_cloud_upload", "cloud_upload")}
                    tooltip={t("btn_publish", "Publish")}
                    onClick={publishThemeToNexus}
                    variant="primary"
                  />
                )}
              </PanelHeaderGroup>
              <PanelHeaderGroup overflow>
                <PanelHeaderButton
                  icon={t("icon_download", "download")}
                  tooltip={t("btn_import", "Import")}
                  onClick={async () => {
                    const res = await importThemeWithAssets({
                      t,
                      pushStatus: useStore.getState().pushStatus,
                    });
                    if (res?.theme) {
                      handleUpdateTheme(res.theme);
                    } else if (res?.imageOnlyDataUrl) {
                      handleUpdateTheme({ bgImage: res.imageOnlyDataUrl });
                    }
                  }}
                />
                <PanelHeaderButton
                  icon={t("icon_upload", "upload")}
                  tooltip={t("btn_export", "Export")}
                  onClick={() => {
                    exportThemeWithAssets(currentTheme, {
                      vaultPath,
                      t,
                      pushStatus: useStore.getState().pushStatus,
                    });
                  }}
                />
                <PanelHeaderButton
                  icon={t("icon_content_copy", "content_copy")}
                  tooltip={t("forge_btn_copy_json", "Copy JSON")}
                  onClick={() => {
                    try {
                      navigator.clipboard.writeText(JSON.stringify(currentTheme, null, 2));
                      useStore
                        .getState()
                        .pushStatus(
                          t("forge_status_copied_json", "{Chameleon} JSON copied to clipboard."),
                          "success"
                        );
                    } catch {
                      // ignore clipboard errors
                    }
                  }}
                />
                <PanelHeaderButton
                  icon={t("icon_restart_alt", "restart_alt")}
                  tooltip={t("btn_reset", "Reset")}
                  onClick={() => {
                    if (initialEditSnapshotRef.current) {
                      handleUpdateTheme(initialEditSnapshotRef.current);
                      useStore
                        .getState()
                        .pushStatus(t("ui_theme_reset", "Theme Reset"), "success");
                    }
                  }}
                />
              </PanelHeaderGroup>
            </>
          ) : undefined
        }
      >
        {editingThemeId && (
          <div className="flex-1 flex flex-col w-full h-full min-h-0 overflow-hidden">
          {editingThemeId && flags.some((f) => f.asset_id === editingThemeId) && (
            <div className="shrink-0 mx-4 mt-3 p-3.5 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--danger)_32%,transparent)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-center justify-center shrink-0 text-[var(--danger)]">
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_flag", "flag")}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--danger)]">
                    {t("flag_res_theme_banner_title", "Flagged {Chameleon} — Action Required")}
                  </span>
                  <p className="text-xs font-semibold text-[var(--text)] leading-snug">
                    {flags.find((f) => f.asset_id === editingThemeId)?.reason ||
                      flags.find((f) => f.asset_id === editingThemeId)?.description ||
                      t(
                        "flag_res_default_issue_desc",
                        "Reported for missing keys, broken formatting, or version incompatibility."
                      )}
                  </p>
                  <span className="text-[11px] font-medium text-[var(--subtext)]">
                    {t(
                      "flag_res_theme_banner_how",
                      "Adjust your theme settings or click Auto-Harmonize above, then click Resolve & Resubmit to update and clear the flag."
                    )}
                  </span>
                </div>
              </div>
              {isVerifiedMason && (
                <button
                  type="button"
                  onClick={publishThemeToNexus}
                  className="px-4 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] hover:border-[var(--accent)] text-xs font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-2 shrink-0 cursor-pointer transition-all"
                >
                  <span className="material-symbols-outlined !text-[16px] text-[var(--accent)]">
                    {t("icon_published_with_changes", "published_with_changes")}
                  </span>
                  <span>{t("flag_res_btn_resubmit", "Resolve & Resubmit Fix")}</span>
                </button>
              )}
            </div>
          )}
          <div className="flex-1 flex flex-col lg:flex-row w-full h-full min-h-0 overflow-hidden">
            <ChameleonControlDashboard
              currentTheme={currentTheme}
              handleUpdateTheme={handleUpdateTheme}
              editingThemeId={editingThemeId}
              renameTheme={renameTheme}
              livePreview={livePreview}
              onToggleLivePreview={() => setLivePreview((prev) => !prev)}
              isActiveOnOs={editingThemeId === activeThemeId}
              onApplyTheme={
                typeof editingThemeId === "string"
                  ? () => {
                      setActiveThemeId(editingThemeId);
                      setOriginalThemeId(editingThemeId);
                      useStore
                        .getState()
                        .pushStatus(t("ui_theme_applied", "Theme Applied"), "success");
                    }
                  : undefined
              }
              onSaveTheme={
                typeof editingThemeId === "string" && editingThemeId.startsWith("dev_")
                  ? () => {
                      exportDevThemeToCustom(editingThemeId);
                      useStore
                        .getState()
                        .pushStatus(t("ui_saved_personal", "Saved to Themes"), "success");
                    }
                  : undefined
              }
              saveLabel={t("save", "Save")}
              onPublishTheme={isVerifiedMason ? publishThemeToNexus : undefined}
              publishLabel={t("btn_publish", "Publish")}
              themeBadge={
                typeof editingThemeId === "string" && editingThemeId.startsWith("dev_")
                  ? t("ui_dev_matrix", "Dev Matrix")
                  : t("ui_system_theme", "System Theme")
              }
            />
            <ChameleonSandboxPreview currentTheme={currentTheme} />
          </div>
          </div>
        )}
      </SidePanel>

      {/* Lexicon Monaco IDE Editor Panel */}
      <MasonEditorPanel
        t={t}
        isCloudMode={false}
        isKeepers={false}
        isFullscreen={isFullscreen}
        setIsFullscreen={setIsFullscreen}
        showReference={showReference}
        setShowReference={setShowReference}
        showTimeline={showTimeline}
        setShowTimeline={setShowTimeline}
        activeFile={activeFile}
        activeFileIndex={activeFileIndex}
        setActiveFileIndex={setActiveFileIndex}
        problemsList={problemsList}
        setProblemsList={setProblemsList}
        validationStats={validationStats}
        isDirty={isDirty}
        saveFile={saveFile}
        discardChanges={mason.discardChanges}
        handlePublishLexicon={isVerifiedMason ? handlePublishLexicon : undefined}
        openFiles={openFiles}
        closeFile={closeFile}
        splitRatio={splitRatio}
        isLight={false}
        addMissingStrings={addMissingStrings}
        purgeDeprecatedStrings={purgeDeprecatedStrings}
        jumpToNextEmpty={jumpToNextEmpty}
        handleEditorWillMount={() => {}}
        handleEditorChange={handleEditorChange}
        setEditorRef={setEditorRef}
        validateContent={validateContent}
        referenceLabel={referenceLabel}
        referenceData={referenceData}
        isResizing={isResizing}
        editorRef={editorRef}
        activeVersionTimestamp={activeVersionTimestamp}
        setActiveVersionTimestamp={setActiveVersionTimestamp}
        setOpenFiles={setOpenFiles}
        pushStatus={pushStatus}
      />

      {/* Create New Lexicon Pack SidePanel */}
      <CreateLexiconSidePanel
        isOpen={isCreateLexiconOpen}
        onClose={() => setIsCreateLexiconOpen(false)}
        onCreate={(opts) => handleCreateSubmit(opts)}
        isCloudMode={false}
      />

      <MarketUploadPanel
        uploadState={uploadState}
        setUploadState={setUploadState}
        marketTab={uploadState.assetType === "lexicon" ? "LEXICONS" : "CHAMELEONS"}
        flags={flags}
        availableLanguages={[
          "English",
          "Spanish",
          "French",
          "German",
          "Italian",
          "Portuguese",
          "Russian",
          "Japanese",
          "Korean",
          "Chinese",
        ]}
        submitUpload={submitUpload}
        backdropZ="z-[50000]"
        panelZ="z-[50001]"
      />
      <CreateThemePanel
        isOpen={isCreatePanelOpen}
        onClose={() => setIsCreatePanelOpen(false)}
        onSelect={(baseTheme: any) => {
          setIsCreatePanelOpen(false);
          const newId = createNewDevTheme(baseTheme);
          setEditingThemeId(newId);
        }}
        CORE_THEMES={CORE_THEMES}
        customThemes={customThemes}
      />
    </ElevatedHubLayout>
  );
}
