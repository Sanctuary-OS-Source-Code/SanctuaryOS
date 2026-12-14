import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useDeferredValue,
} from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import {
  useLexicon,
  getLoadedBuiltinLexicon,
  loadBuiltinLexiconAsync,
} from "../LexiconContext";
import { useStore } from "../store";
import { supabase } from "../supabase";
import {
  ActionButton,
  SidePanel,
  SidePanelHeroCard,
  SidePanelFilterBar,
  SidePanelPillToggle,
  DashboardStatTile,
  UniversalGroup,
  CustomDropdown,
  PanelHeaderGroup,
  PanelHeaderButton,
  ActionPill,
  VAULT_CHIP_CLASS,
  HoverTooltip,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { DynamicLexiconPreviewBanner } from "../chameleon-components/ThemeCard";
import {
  useAppearanceSpaces,
  cleanLexiconDisplayName,
} from "../hooks/useAppearanceSpaces";

export type LexiconPanelView = "vault" | "workspaces";

export default function LexiconSidePanel({
  isOpen,
  onClose,
  initialView = "vault",
}: {
  isOpen: boolean;
  onClose: () => void;
  initialView?: LexiconPanelView;
}) {
  const {
    t,
    registry,
    activeLang,
    setActiveLang,
    importLexicon,
    deleteLexicon,
    lexiconMeta,
    useGlobalLexicon,
    setUseGlobalLexicon,
    globalLexiconId,
    setGlobalLexiconId,
    setWorkspaceLexiconId,
    autoTranslateDynamic,
    setAutoTranslateDynamic,
    startLexiconPreview,
    stopLexiconPreview,
  } = useLexicon();
  const setView = useStore((state) => state.setView);
  const setMarketTab = useStore((state) => state.setMarketTab);
  const pushStatus = useStore((state) => state.pushStatus);

  const {
    spaceRows,
    getLexiconCodesForTarget,
    getLexiconMetadata: getSharedLexiconMeta,
    getAssignedLexiconForSpace,
  } = useAppearanceSpaces(isOpen);

  const [panelView, setPanelView] = useState<LexiconPanelView>(initialView);

  // Overlapping Workspace Lexicon Picker Drawer State
  const [pickerTargetKey, setPickerTargetKey] = useState<string | null>(null);
  const [pendingLexCode, setPendingLexCode] = useState<string>("");
  const [pickerSearch, setPickerSearch] = useState("");
  const deferredPickerSearch = useDeferredValue(pickerSearch);
  const [pickerLangFilter, setPickerLangFilter] = useState<string | null>(null);
  const [pickerCommFilter, setPickerCommFilter] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPanelView(initialView);
      setPickerTargetKey(null);
      setLexiconSearch("");
      setPickerSearch("");
    } else {
      stopLexiconPreview?.();
    }
  }, [isOpen, initialView, stopLexiconPreview]);

  useEffect(() => {
    return () => {
      stopLexiconPreview?.();
    };
  }, [stopLexiconPreview]);

  const [dbLanguages, setDbLanguages] = useState<Record<string, string>>({});
  const [lexiconSearch, setLexiconSearch] = useState("");
  const deferredLexiconSearch = useDeferredValue(lexiconSearch);
  const [selectedLibraryLang, setSelectedLibraryLang] = useState<string | null>(null);
  const [selectedLibraryCommunity, setSelectedLibraryCommunity] = useState<string | null>(null);
  const [favoriteLexicons, setFavoriteLexicons] = useState<string[]>(() =>
    JSON.parse(
      localStorage.getItem("sanctuary_favorite_lexicons") ||
        '["en-sanctuary", "en-default"]'
    )
  );
  const [confirmDelete, setConfirmDelete] = useState<string | false>(false);
  const [pendingImportedLexicon, setPendingImportedLexicon] = useState<{
    data: Record<string, any>;
    codeInput: string;
  } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    async function fetchLanguages() {
      try {
        const { data } = await supabase
          .from("nexus_assets")
          .select("name, language")
          .eq("asset_type", "lexicon");
        if (data) {
          const map = data.reduce((acc: any, curr: any) => {
            if (curr.name && curr.language) acc[curr.name] = curr.language;
            return acc;
          }, {});
          setDbLanguages(map);
        }
      } catch {}
    }
    fetchLanguages();
  }, [isOpen]);

  const activeGameSchema = useStore((state) => state.activeGameSchema);
  const activeSchemaNameLower = String(
    activeGameSchema?.display_name || activeGameSchema?.name || ""
  )
    .trim()
    .toLowerCase();

  const getLexiconMetadata = useCallback(
    (code: string, wsKeyHint?: string) => {
      const shared = getSharedLexiconMeta(code, wsKeyHint);
      if (code === "en-sanctuary") {
        return {
          ...shared,
          community: t("badge_sanctuary", "Sanctuary"),
          language: "English",
          name: cleanLexiconDisplayName(t("lang_sanctuary", "Sanctuary")),
        };
      }
      if (code === "en-default") {
        return {
          ...shared,
          community: t("badge_sanctuary", "Sanctuary"),
          language: "English",
          name: cleanLexiconDisplayName(t("lang_standard", "Standard English")),
        };
      }
      return {
        ...shared,
        language:
          shared.language ||
          registry?.[code]?._meta_lang ||
          dbLanguages[code] ||
          "English",
      };
    },
    [getSharedLexiconMeta, t, registry, dbLanguages]
  );

  const coreCodes = ["en-sanctuary", "en-default"];
  const dbCodes =
    lexiconMeta && lexiconMeta.length > 0
      ? lexiconMeta.map((m: any) => m.id)
      : [];
  const allLexiconCodes = useMemo(
    () =>
      Array.from(
        new Set([...coreCodes, ...dbCodes, ...Object.keys(registry || {})])
      ).filter((code) => {
        if (coreCodes.includes(code) || activeLang === code) return true;
        if (dbCodes.includes(code)) return true;
        if (getLoadedBuiltinLexicon(code)) {
          const regBadge = String(registry?.[code]?._meta_badge || "")
            .trim()
            .toLowerCase();
          return Boolean(
            activeSchemaNameLower && regBadge && regBadge === activeSchemaNameLower
          );
        }
        return true;
      }),
    [dbCodes, registry, activeLang, activeSchemaNameLower]
  );

  const uniqueLanguages = useMemo(
    () =>
      Array.from(
        new Set(allLexiconCodes.map((code) => getLexiconMetadata(code).language))
      ),
    [allLexiconCodes, getLexiconMetadata]
  );
  const uniqueCommunities = useMemo(
    () =>
      Array.from(
        new Set(allLexiconCodes.map((code) => getLexiconMetadata(code).community))
      ),
    [allLexiconCodes, getLexiconMetadata]
  );

  const toggleFavoriteLexicon = useCallback((code: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setFavoriteLexicons((prev) => {
      const updated = prev.includes(code)
        ? prev.filter((c: string) => c !== code)
        : [...prev, code];
      localStorage.setItem("sanctuary_favorite_lexicons", JSON.stringify(updated));
      return updated;
    });
  }, []);

  const handleImportLexicon = async () => {
    try {
      const selected = await open({
        filters: [{ name: "Lexicon", extensions: ["json"] }],
      });
      if (!selected) return;
      const content = await readTextFile(selected as string);
      const parsed = JSON.parse(content);
      const fileStem = String(selected)
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.json$/i, "")
        ?.trim();
      const suggestedCode = String(
        parsed?._meta_code || parsed?._meta_lang || fileStem || "custom"
      ).trim();
      setPendingImportedLexicon({
        data: parsed,
        codeInput: suggestedCode || "custom",
      });
    } catch (err) {
      useStore
        .getState()
        .pushStatus(`${t("alert_lexicon_failed", "Failed to load {Lexicon} pack.")} ${err}`);
    }
  };

  const confirmPendingLexiconImport = () => {
    if (!pendingImportedLexicon) return;
    const cleanCode = pendingImportedLexicon.codeInput.trim() || "custom";
    importLexicon(pendingImportedLexicon.data, cleanCode);
    setPendingImportedLexicon(null);
  };

  const matchesLexiconFilters = useCallback(
    (
      code: string,
      queryStr: string,
      langFilter: string | null,
      commFilter: string | null,
      wsKeyHint?: string
    ) => {
      const meta = getLexiconMetadata(code, wsKeyHint);
      if (langFilter && meta.language !== langFilter) return false;
      if (commFilter && meta.community !== commFilter) return false;
      if (queryStr.trim()) {
        const q = queryStr.toLowerCase().trim();
        if (
          !meta.name.toLowerCase().includes(q) &&
          !code.toLowerCase().includes(q) &&
          !String(meta.community || "").toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    },
    [getLexiconMetadata]
  );

  const renderLexiconCard = (
    code: string,
    opts?: {
      wsKeyHint?: string;
      overrideActiveCode?: string | null;
      onSelectOverride?: (pickedCode: string) => void;
    }
  ) => {
    const meta = getLexiconMetadata(code, opts?.wsKeyHint);
    const isActive =
      opts?.overrideActiveCode !== undefined
        ? opts.overrideActiveCode === code
        : activeLang === code;
    const isFav = favoriteLexicons.includes(code);
    const canDelete =
      !opts?.onSelectOverride &&
      lexiconMeta &&
      lexiconMeta.find((m: any) => m.id === code) === undefined &&
      !coreCodes.includes(code) &&
      !getLoadedBuiltinLexicon(code);

    return (
      <UniversalCard
        key={code}
        layout="vertical"
        isActive={isActive}
        onClick={() => {
          if (opts?.onSelectOverride) {
            opts.onSelectOverride(code);
          } else {
            setActiveLang(code);
          }
        }}
        title={
          <span className={isActive ? "text-[var(--accent)]" : ""}>
            {meta.name}
          </span>
        }
        subtitle={`${meta.community} • ${meta.language}`}
        customIcon={
          <DynamicLexiconPreviewBanner
            data={{
              id: code,
              name: meta.name,
              language: meta.language,
              badge: meta.community,
              json_data: meta.jsonData || registry?.[code],
            }}
            heightClass="h-full"
          />
        }
        imageOverlay={
          <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
            <div className="flex items-center gap-1.5">
              {isActive && (
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                    {t("icon_check_circle", "check_circle")}
                  </span>
                  <span>{t("selected", "Selected")}</span>
                </span>
              )}
            </div>
            <div
              className="flex items-center gap-1 opacity-90 group-hover/card:opacity-100 transition-opacity pointer-events-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleFavoriteLexicon(code, e);
                }}
                className={`relative w-7 h-7 rounded-lg transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_35%,transparent)] cursor-pointer shadow-sm ${
                  isFav
                    ? "text-[var(--accent)] border-[var(--accent)]"
                    : "text-[var(--subtext)] hover:text-[var(--text)]"
                }`}
              >
                <span
                  className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
                  style={{
                    fontVariationSettings: isFav ? "'FILL' 1" : "'FILL' 0",
                  }}
                >
                  {t("icon_star", "star")}
                </span>
                <HoverTooltip title={t("favorite", "Favorite")} variant="accent" vAlign="bottom" />
              </button>

              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (confirmDelete === code) {
                      deleteLexicon(code);
                      setConfirmDelete(false);
                    } else {
                      setConfirmDelete(code);
                    }
                  }}
                  onMouseLeave={() => setConfirmDelete(false)}
                  className={`relative w-7 h-7 rounded-lg transition-all glass-surface border border-[color-mix(in_srgb,var(--text)_15%,transparent)] cursor-pointer shadow-sm ${
                    confirmDelete === code
                      ? "border-[var(--danger)] text-[var(--danger)] scale-105"
                      : "hover:border-[color-mix(in_srgb,var(--danger)_50%,transparent)] theme-text-danger"
                  }`}
                >
                  <span className="material-symbols-outlined !text-[14px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
                    {confirmDelete === code
                      ? t("icon_warning", "warning")
                      : t("icon_delete", "delete")}
                  </span>
                  <HoverTooltip title={t("delete", "Delete")} variant="danger" vAlign="bottom" />
                </button>
              )}
            </div>
          </div>
        }
        badges={
          <>
            {isActive && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_check_circle", "check_circle")}
                </span>
                <span className="text-[var(--accent)]">{t("selected", "Selected")}</span>
              </div>
            )}
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {t("icon_public", "public")}
              </span>
              <span>{meta.community}</span>
            </div>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_language", "language")}
              </span>
              <span>{meta.language}</span>
            </div>
          </>
        }
      />
    );
  };

  const renderFilterBar = (
    query: string,
    setQuery: (v: string) => void,
    langVal: string | null,
    setLangVal: (v: string | null) => void,
    commVal: string | null,
    setCommVal: (v: string | null) => void
  ) => (
    <ActionPill
      searchQuery={query}
      setSearchQuery={setQuery}
      searchPlaceholder={t("ui_search_lexicons", "Search {Lexicons}...")}
      primaryPopover={{
        icon: t("icon_tune", "tune"),
        label: t("filters", "Filters"),
        isActive: Boolean(langVal || commVal),
        content: (
          <div className="flex flex-col gap-3 w-[260px] p-2">
            <div className="w-full h-10">
              <CustomDropdown
                className="h-full w-full text-xs"
                value={langVal}
                options={[
                  {
                    id: null,
                    label: t("all_languages", "All Languages") as string,
                  },
                  ...uniqueLanguages.map((lang) => ({
                    id: lang,
                    label: lang,
                  })),
                ]}
                onChange={(val: any) => setLangVal(val?.[0] ?? null)}
                placeholder={t("all_languages", "All Languages") as string}
              />
            </div>

            <div className="w-full h-10">
              <CustomDropdown
                className="h-full w-full text-xs"
                value={commVal}
                options={[
                  { id: null, label: t("filter_all", "All") },
                  ...uniqueCommunities.map((community) => ({
                    id: community,
                    label:
                      typeof community === "string"
                        ? community.toUpperCase()
                        : community,
                  })),
                ]}
                onChange={(val: any) => setCommVal(val?.[0] ?? null)}
                placeholder={t("filter_all", "All")}
              />
            </div>
          </div>
        ),
      }}
    />
  );

  const activeMeta = getLexiconMetadata(activeLang);
  const resolvedGlobalLexCode = globalLexiconId || activeLang || "en-sanctuary";
  const globalLexMeta = getLexiconMetadata(resolvedGlobalLexCode);

  const openWorkspacePicker = useCallback(
    (targetKey: string) => {
      if (targetKey === "__global__") {
        setPendingLexCode(resolvedGlobalLexCode);
      } else {
        const space = spaceRows.find(
          (s) => s.wsKey.toLowerCase() === targetKey.toLowerCase()
        );
        const assigned = getAssignedLexiconForSpace(
          targetKey,
          Boolean(space?.isHub)
        );
        setPendingLexCode(
          assigned.isAuto ? "__auto__" : assigned.resolvedWorkspaceCode
        );
      }
      setPickerSearch("");
      setPickerLangFilter(null);
      setPickerCommFilter(null);
      setPickerTargetKey(targetKey);
    },
    [resolvedGlobalLexCode, spaceRows, getAssignedLexiconForSpace]
  );

  const closeWorkspacePicker = useCallback(() => {
    stopLexiconPreview?.();
    setPickerTargetKey(null);
  }, [stopLexiconPreview]);

  const targetSpaceRow = useMemo(
    () =>
      pickerTargetKey && pickerTargetKey !== "__global__"
        ? spaceRows.find(
            (s) => s.wsKey.toLowerCase() === pickerTargetKey.toLowerCase()
          ) || null
        : null,
    [pickerTargetKey, spaceRows]
  );

  const isGlobalPickerTarget = pickerTargetKey === "__global__";
  const effectivePickerTargetKey = isGlobalPickerTarget
    ? "__global__"
    : targetSpaceRow?.wsKey || "default_workspace";
  const isSpokePickerTarget =
    !isGlobalPickerTarget && Boolean(targetSpaceRow && !targetSpaceRow.isHub);

  const assignedForPickerSpace =
    pickerTargetKey && !isGlobalPickerTarget
      ? getAssignedLexiconForSpace(
          effectivePickerTargetKey,
          Boolean(targetSpaceRow?.isHub)
        )
      : null;

  const currentSavedCodeForPicker = isGlobalPickerTarget
    ? resolvedGlobalLexCode
    : assignedForPickerSpace?.isAuto
      ? "__auto__"
      : assignedForPickerSpace?.resolvedWorkspaceCode || "en-sanctuary";

  const effectivePendingLexCode = pendingLexCode || currentSavedCodeForPicker;

  const autoPreviewMeta = assignedForPickerSpace?.defaultSpokeMeta
    ? getLexiconMetadata(
        assignedForPickerSpace.defaultSpokeMeta.id,
        effectivePickerTargetKey
      )
    : getLexiconMetadata("en-sanctuary");

  const pendingDisplayLabel =
    effectivePendingLexCode === "__auto__"
      ? `${t("appearance_auto_short", "Auto")} • ${autoPreviewMeta.name}`
      : getLexiconMetadata(
          effectivePendingLexCode,
          isGlobalPickerTarget ? undefined : effectivePickerTargetKey
        ).name;

  const handleDraftSelectLexicon = useCallback(
    async (pickedCode: string) => {
      setPendingLexCode(pickedCode);
      if (typeof startLexiconPreview !== "function") return;
      const resolvedCode =
        pickedCode === "__auto__"
          ? assignedForPickerSpace?.defaultSpokeMeta?.id || "en-sanctuary"
          : pickedCode;
      const hintKey = isGlobalPickerTarget ? undefined : effectivePickerTargetKey;
      const meta = getLexiconMetadata(resolvedCode, hintKey);
      let dict = registry?.[resolvedCode] || meta.jsonData;
      if (
        resolvedCode === "en-default" ||
        resolvedCode === "en-sanctuary" ||
        resolvedCode === "en-sims" ||
        resolvedCode === "Simlish"
      ) {
        const builtin =
          getLoadedBuiltinLexicon(resolvedCode) ||
          (await loadBuiltinLexiconAsync(resolvedCode));
        dict = { ...(builtin || {}), ...(dict || {}) };
      }
      startLexiconPreview(resolvedCode, meta.name || resolvedCode, dict || {});
    },
    [
      startLexiconPreview,
      assignedForPickerSpace,
      isGlobalPickerTarget,
      effectivePickerTargetKey,
      getLexiconMetadata,
      registry,
    ]
  );

  const handleSaveWorkspacePicker = useCallback(() => {
    if (!pickerTargetKey) return;
    const chosenCode = effectivePendingLexCode;
    stopLexiconPreview?.();

    if (pickerTargetKey === "__global__") {
      setGlobalLexiconId(chosenCode);
      if (!useGlobalLexicon) {
        setUseGlobalLexicon(true);
      }
      const pickedMeta = getLexiconMetadata(chosenCode);
      pushStatus?.(
        t(
          "appearance_toast_global_lexicon_set",
          "Locked {0} across all workspaces."
        ).replace("{0}", String(pickedMeta.name)),
        "success"
      );
    } else if (targetSpaceRow) {
      const isAutoChoice = chosenCode === "__auto__";
      setWorkspaceLexiconId(
        targetSpaceRow.wsKey,
        isAutoChoice ? null : chosenCode
      );
      if (useGlobalLexicon) {
        setUseGlobalLexicon(false);
      }
      const label = isAutoChoice
        ? t("settings_lexicon_auto_default", "Automatic (Workspace Default)")
        : getLexiconMetadata(chosenCode, targetSpaceRow.wsKey).name;
      pushStatus?.(
        t("appearance_toast_ws_lexicon_set", "Assigned {0} to {1}.")
          .replace("{0}", String(label))
          .replace("{1}", String(targetSpaceRow.name)),
        "success"
      );
    }
    setPickerTargetKey(null);
  }, [
    pickerTargetKey,
    effectivePendingLexCode,
    stopLexiconPreview,
    setGlobalLexiconId,
    useGlobalLexicon,
    setUseGlobalLexicon,
    getLexiconMetadata,
    pushStatus,
    t,
    targetSpaceRow,
    setWorkspaceLexiconId,
  ]);

  const pickerAllowedCodes = useMemo(() => {
    if (!pickerTargetKey) return [];
    return getLexiconCodesForTarget(effectivePickerTargetKey).filter((c) =>
      matchesLexiconFilters(
        c,
        deferredPickerSearch,
        pickerLangFilter,
        pickerCommFilter,
        isGlobalPickerTarget ? undefined : effectivePickerTargetKey
      )
    );
  }, [
    pickerTargetKey,
    effectivePickerTargetKey,
    getLexiconCodesForTarget,
    matchesLexiconFilters,
    deferredPickerSearch,
    pickerLangFilter,
    pickerCommFilter,
    isGlobalPickerTarget,
  ]);

  const renderWorkspacesOverview = () => (
    <>
      <SidePanelHeroCard
        icon={
          useGlobalLexicon
            ? t("icon_public", "public")
            : t("icon_workspaces", "workspaces")
        }
        overline={t(
          "settings_lexicon_assignment_title",
          "Workspace {Lexicon} Assignment"
        )}
        title={
          useGlobalLexicon
            ? `${t("scope_global", "Global Scope")} • ${globalLexMeta.name}`
            : t("appearance_per_workspace_lexicons_title", "Independent Workspace {Lexicons}")
        }
        description={
          useGlobalLexicon
            ? t(
                "appearance_global_lexicon_hero_desc",
                "One master {Lexicon} is currently locked across Keepers Core and every game workspace. Toggle off Global Lock below to let each workspace load its own pack."
              )
            : t(
                "appearance_ws_lexicon_hero_desc",
                "Click any workspace card below to assign its {Lexicon} pack visually without loading into that space, or lock one master {Lexicon} everywhere."
              )
        }
        badge={
          useGlobalLexicon
            ? t("scope_global", "Global Scope")
            : `${spaceRows.length} ${t("appearance_spaces_count_label", "Spaces")}`
        }
        badgeIcon={
          useGlobalLexicon
            ? t("icon_lock", "lock")
            : t("icon_view_quilt", "view_quilt")
        }
        variant="accent"
      />

      {/* MASTER GLOBAL LEXICON CARD */}
      <UniversalGroup
        title={t("settings_global_lexicon_label", "Global {Lexicon}")}
        icon={t("icon_public", "public")}
        headerAction={
          <button
            type="button"
            onClick={() => setUseGlobalLexicon(!useGlobalLexicon)}
            className="flex items-center gap-2.5 px-3 py-1.5 my-1.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] cursor-pointer transition-all"
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-[var(--text)]">
              {t("appearance_lock_all_spaces", "Lock All Spaces")}
            </span>
            <div className={`sa-glass-toggle ${useGlobalLexicon ? "is-on" : ""}`}>
              <div className="sa-glass-toggle-thumb" />
            </div>
          </button>
        }
      >
        <UniversalCard
          layout="vertical"
          isActive={useGlobalLexicon}
          onClick={() => openWorkspacePicker("__global__")}
          title={
            <span className={useGlobalLexicon ? "text-[var(--accent)]" : ""}>
              {globalLexMeta.name}
            </span>
          }
          subtitle={
            useGlobalLexicon
              ? t(
                  "appearance_global_lexicon_card_on",
                  "Locked across Keepers Core and all game workspaces. Click to choose a different global {Lexicon}."
                )
              : t(
                  "appearance_global_lexicon_card_off",
                  "Global lock is off—each workspace below uses its own {Lexicon}. Click to choose and lock a global {Lexicon}."
                )
          }
          customIcon={
            <DynamicLexiconPreviewBanner
              data={{
                id: resolvedGlobalLexCode,
                name: globalLexMeta.name,
                language: globalLexMeta.language,
                badge: globalLexMeta.community,
                json_data: globalLexMeta.jsonData,
              }}
              heightClass="h-full"
            />
          }
          imageOverlay={
            <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
              <span className={VAULT_CHIP_CLASS}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    useGlobalLexicon ? "text-[var(--accent)]" : "text-[var(--subtext)]"
                  }`}
                >
                  {useGlobalLexicon
                    ? t("icon_lock", "lock")
                    : t("icon_lock_open", "lock_open")}
                </span>
                <span>
                  {useGlobalLexicon
                    ? t("appearance_locked_everywhere", "Locked Everywhere")
                    : t("appearance_per_space_mode_chip", "Per-Workspace Active")}
                </span>
              </span>

              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_translate", "translate")}
                </span>
                <span>{t("appearance_choose_lexicon", "Choose {Lexicon}")}</span>
              </span>
            </div>
          }
          badges={
            <>
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_public", "public")}
                </span>
                <span>{globalLexMeta.community}</span>
              </div>
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_language", "language")}
                </span>
                <span>{globalLexMeta.language}</span>
              </div>
            </>
          }
        />
      </UniversalGroup>

      {/* VISUAL WORKSPACE LEXICON CARDS GRID */}
      <UniversalGroup
        title={t("landing_workspaces", "Active Workspaces")}
        icon={t("icon_workspaces", "workspaces")}
        count={spaceRows.length}
        headerAction={
          useGlobalLexicon ? (
            <PanelHeaderGroup>
              <PanelHeaderButton
                variant="accent"
                icon={t("icon_lock_open", "lock_open")}
                tooltip={t("appearance_use_per_workspace_btn", "Use Per-Workspace")}
                onClick={() => setUseGlobalLexicon(false)}
              />
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {spaceRows.map((space) => {
            const assigned = getAssignedLexiconForSpace(space.wsKey, space.isHub);
            const displayMeta = assigned.storedMeta;
            const packLabel = assigned.isAuto
              ? `${t("appearance_auto_short", "Auto")} • ${displayMeta.name}`
              : displayMeta.name;

            return (
              <UniversalCard
                key={space.wsKey}
                layout="vertical"
                isActive={!useGlobalLexicon && space.isActiveNow}
                isGhosted={useGlobalLexicon}
                onClick={() => openWorkspacePicker(space.wsKey)}
                title={
                  <span
                    className={
                      !useGlobalLexicon && space.isActiveNow ? "text-[var(--accent)]" : ""
                    }
                  >
                    {space.name}
                  </span>
                }
                subtitle={
                  useGlobalLexicon
                    ? `${t("appearance_overridden_by_global", "Global Override")} (${globalLexMeta.name}) • ${displayMeta.name}`
                    : assigned.isAuto
                      ? `${t("settings_lexicon_auto_default", "Automatic (Workspace Default)")} • ${displayMeta.name}`
                      : `${displayMeta.name} • ${displayMeta.language}`
                }
                customIcon={
                  <DynamicLexiconPreviewBanner
                    data={{
                      id: assigned.resolvedWorkspaceCode,
                      name: displayMeta.name,
                      language: displayMeta.language,
                      badge: displayMeta.community,
                      json_data: displayMeta.jsonData,
                    }}
                    heightClass="h-full"
                  />
                }
                imageOverlay={
                  <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
                    <span className={VAULT_CHIP_CLASS}>
                      {space.iconUrl ? (
                        <img
                          src={space.iconUrl}
                          alt=""
                          className="w-3.5 h-3.5 object-contain shrink-0"
                        />
                      ) : (
                        <span
                          className={`material-symbols-outlined !text-[12px] ${
                            space.isActiveNow
                              ? "text-[var(--success)]"
                              : "text-[var(--accent)]"
                          }`}
                        >
                          {space.isHub
                            ? t("icon_shield", "shield")
                            : space.isExternal
                              ? t("icon_hub", "hub")
                              : t("icon_sports_esports", "sports_esports")}
                        </span>
                      )}
                      <span className="truncate max-w-[115px]">
                        {space.isActiveNow
                          ? t("active", "Active")
                          : space.isHub
                            ? t("audit_scope_core", "Core OS")
                            : t("tab_workspace", "Workspace")}
                      </span>
                    </span>

                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {assigned.isAuto
                          ? t("icon_auto_awesome", "auto_awesome")
                          : t("icon_translate", "translate")}
                      </span>
                      <span className="truncate max-w-[120px]">{packLabel}</span>
                    </span>
                  </div>
                }
                badges={
                  <>
                    <div className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_extension", "extension")}
                      </span>
                      <span>{displayMeta.community}</span>
                    </div>
                    <div className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                        {t("icon_language", "language")}
                      </span>
                      <span>{displayMeta.language}</span>
                    </div>
                  </>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full text-[10px] font-black uppercase tracking-widest">
                    <span className="font-mono text-[var(--subtext)] opacity-75 truncate">
                      {space.isHub ? "core" : space.schemaKey}
                    </span>
                    <span className="text-[var(--subtext)] group-hover/card:text-[var(--accent)] flex items-center gap-1 shrink-0 transition-colors">
                      <span>{t("appearance_change_lexicon_cta", "Assign {Lexicon}")}</span>
                      <span className="material-symbols-outlined !text-[13px]">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  </div>
                }
              />
            );
          })}
        </div>
      </UniversalGroup>
    </>
  );

  const filteredFavLexicons = useMemo(
    () =>
      favoriteLexicons
        .filter((c) => allLexiconCodes.includes(c))
        .filter((c) =>
          matchesLexiconFilters(
            c,
            deferredLexiconSearch,
            selectedLibraryLang,
            selectedLibraryCommunity
          )
        ),
    [
      favoriteLexicons,
      allLexiconCodes,
      matchesLexiconFilters,
      deferredLexiconSearch,
      selectedLibraryLang,
      selectedLibraryCommunity,
    ]
  );

  const filteredVaultLexicons = useMemo(
    () =>
      allLexiconCodes
        .filter((code) => !favoriteLexicons.includes(code))
        .filter((code) =>
          matchesLexiconFilters(
            code,
            deferredLexiconSearch,
            selectedLibraryLang,
            selectedLibraryCommunity
          )
        ),
    [
      allLexiconCodes,
      favoriteLexicons,
      matchesLexiconFilters,
      deferredLexiconSearch,
      selectedLibraryLang,
      selectedLibraryCommunity,
    ]
  );

  const handleCloseParentPanel = useCallback(() => {
    stopLexiconPreview?.();
    setPickerTargetKey(null);
    onClose();
  }, [stopLexiconPreview, onClose]);

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={handleCloseParentPanel}
      title={t("lexicon_title", "{Lexicon} {Vault}")}
      subtitle={t(
        "lexicon_desc",
        "Select your interface language and thematic terminology."
      )}
      icon={t("icon_language", "language")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-full md:w-[840px]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_explore", "explore")}
            tooltip={t("tab_nexus", "{Nexus}")}
            onClick={() => {
              setMarketTab("LEXICONS");
              setView("nexus");
              onClose();
            }}
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelFilterBar className="grid-cols-2 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={t("icon_translate", "translate")}
            label={t("lexicon_title", "{Lexicon} {Vault}")}
            value={allLexiconCodes.length}
            colorClass="text-[var(--accent)]"
            active={panelView === "vault"}
            onClick={() => setPanelView("vault")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={
              useGlobalLexicon
                ? t("icon_public", "public")
                : t("icon_workspaces", "workspaces")
            }
            label={t("landing_workspaces", "Active Workspaces")}
            value={
              useGlobalLexicon ? t("global", "Global") : spaceRows.length
            }
            colorClass="text-[var(--accent)]"
            active={panelView === "workspaces"}
            onClick={() => setPanelView("workspaces")}
          />
        </SidePanelFilterBar>

        {panelView === "workspaces" ? (
          renderWorkspacesOverview()
        ) : (
          <>
            <SidePanelHeroCard
              icon={t("icon_language", "language")}
              overline={t("lexicon_title", "{Lexicon} {Vault}")}
              title={activeMeta.name}
              description={t(
                "lexicon_desc",
                "Select your interface language and thematic terminology."
              )}
              badge={activeMeta.community}
              badgeIcon={t("icon_translate", "translate")}
              variant="accent"
            >
              <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <SidePanelPillToggle
                  checked={Boolean(autoTranslateDynamic)}
                  onChange={(next) => setAutoTranslateDynamic(next)}
                  icon={t("icon_g_translate", "g_translate")}
                  label={t(
                    "settings_auto_translate_posts_title",
                    "Auto-Translate Community {Dispatches}"
                  )}
                  description={t(
                    "lex_dynamic_translate_desc",
                    "Auto-translate database {dispatches}, comments, and {mod} descriptions."
                  )}
                />
              </div>
            </SidePanelHeroCard>

            {renderFilterBar(
              lexiconSearch,
              setLexiconSearch,
              selectedLibraryLang,
              setSelectedLibraryLang,
              selectedLibraryCommunity,
              setSelectedLibraryCommunity
            )}

            {pendingImportedLexicon && (
              <UniversalGroup
                title={t("lexicon_import_card_title", "Import {Lexicon}")}
                icon={t("icon_upload", "upload")}
              >
                <div className="flex flex-col gap-3">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                    {t("prompt_lang_code", "Language code:")}
                  </label>
                  <input
                    value={pendingImportedLexicon.codeInput}
                    onChange={(e) =>
                      setPendingImportedLexicon((prev) =>
                        prev ? { ...prev, codeInput: e.target.value } : prev
                      )
                    }
                    placeholder={t("lexicon_code_placeholder", "e.g. en-custom")}
                    className="w-full glass-surface rounded-xl px-4 py-2.5 text-sm font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <ActionButton
                      variant="glass"
                      icon={t("icon_close", "close")}
                      label={t("cancel", "Cancel")}
                      onClick={() => setPendingImportedLexicon(null)}
                    />
                    <ActionButton
                      variant="primary"
                      icon={t("icon_upload", "upload")}
                      label={t("btn_import", "Import")}
                      onClick={confirmPendingLexiconImport}
                    />
                  </div>
                </div>
              </UniversalGroup>
            )}

            {filteredFavLexicons.length > 0 && (
              <UniversalGroup
                title={t("installed_lexicons", "Favorite {Lexicons}")}
                icon={t("icon_keep", "keep")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {filteredFavLexicons.map((code) => renderLexiconCard(code))}
                </div>
              </UniversalGroup>
            )}

            <UniversalGroup
              title={t("tab_vault", "{Vault}")}
              icon={t("icon_grid_view", "grid_view")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {!lexiconSearch.trim() &&
                  !selectedLibraryLang &&
                  !selectedLibraryCommunity && (
                    <LiquidGlassAlertCard
                      isAlertCard={true}
                      tintedBorder={true}
                      icon={t("icon_upload", "upload")}
                      accentVar="var(--warning)"
                      iconColorClass="text-[var(--warning)]"
                      badgeIcon={t("icon_translate", "translate")}
                      badgeLabel={t("term_lexicons", "{Lexicons}")}
                      overline={t("lexicon_title", "{Lexicon} {Vault}")}
                      title={t("lexicon_import_card_title", "Import {Lexicon}")}
                      description={t(
                        "lexicon_lead_card_desc",
                        "Load a custom {lexicon} JSON pack from disk into your local library."
                      )}
                      actionLabel={t("btn_import", "Import")}
                      actionIcon={t("icon_upload", "upload")}
                      actionVariant="glass"
                      onAction={handleImportLexicon}
                      onClick={handleImportLexicon}
                    />
                  )}
                {filteredVaultLexicons.map((code) => renderLexiconCard(code))}
              </div>
            </UniversalGroup>
          </>
        )}

        {/* OVERLAPPING WORKSPACE LEXICON PICKER PANEL (Stays stacked over Active Workspaces) */}
        <SidePanel
          isOpen={Boolean(pickerTargetKey)}
          onClose={closeWorkspacePicker}
          title={
            isGlobalPickerTarget
              ? t("appearance_pick_global_lexicon_title", "Choose Global Master {Lexicon}")
              : targetSpaceRow?.name || t("tab_workspace", "Workspace")
          }
          subtitle={
            isGlobalPickerTarget
              ? t("settings_global_lexicon_label", "Global {Lexicon}")
              : t("appearance_assigning_lexicon_overline", "Assigning Workspace {Lexicon}")
          }
          icon={
            isGlobalPickerTarget
              ? t("icon_public", "public")
              : targetSpaceRow?.isHub
                ? t("icon_shield", "shield")
                : targetSpaceRow?.isExternal
                  ? t("icon_hub", "hub")
                  : t("icon_sports_esports", "sports_esports")
          }
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[720px]"
          headerActions={
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_check", "check")}
                tooltip={t("save", "Save")}
                variant="success"
                onClick={handleSaveWorkspacePicker}
              />
            </PanelHeaderGroup>
          }
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <SidePanelHeroCard
              icon={t("icon_translate", "translate")}
              overline={
                isGlobalPickerTarget
                  ? t("settings_global_lexicon_label", "Global {Lexicon}")
                  : targetSpaceRow?.name || t("tab_workspace", "Workspace")
              }
              title={pendingDisplayLabel}
              description={
                isGlobalPickerTarget
                  ? t(
                      "appearance_overlay_pick_global_lexicon_desc",
                      "Select a {Lexicon} card below to preview it live across the OS, then click Save to lock it across all workspaces."
                    )
                  : t(
                      "appearance_overlay_pick_ws_lexicon_desc",
                      "Select a {Lexicon} card below to preview it live across the OS, then click Save to assign it to this workspace."
                    )
              }
              badge={
                effectivePendingLexCode !== currentSavedCodeForPicker
                  ? t("appearance_live_preview_badge", "Live Preview")
                  : t("selected", "Selected")
              }
              badgeIcon={
                effectivePendingLexCode !== currentSavedCodeForPicker
                  ? t("icon_visibility", "visibility")
                  : t("icon_check_circle", "check_circle")
              }
              variant={
                effectivePendingLexCode !== currentSavedCodeForPicker
                  ? "warning"
                  : "accent"
              }
            >
              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <ActionButton
                  variant="primary"
                  icon={t("icon_check", "check")}
                  label={t("save", "Save")}
                  onClick={handleSaveWorkspacePicker}
                />
              </div>
            </SidePanelHeroCard>

            {renderFilterBar(
              pickerSearch,
              setPickerSearch,
              pickerLangFilter,
              setPickerLangFilter,
              pickerCommFilter,
              setPickerCommFilter
            )}

            <UniversalGroup
              title={t("term_lexicons", "{Lexicons}")}
              icon={t("icon_translate", "translate")}
              count={pickerAllowedCodes.length + (isSpokePickerTarget ? 1 : 0)}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {isSpokePickerTarget && !deferredPickerSearch.trim() && (
                  <UniversalCard
                    layout="vertical"
                    isActive={effectivePendingLexCode === "__auto__"}
                    onClick={() => {
                      void handleDraftSelectLexicon("__auto__");
                    }}
                    title={
                      <span
                        className={
                          effectivePendingLexCode === "__auto__"
                            ? "text-[var(--accent)]"
                            : ""
                        }
                      >
                        {t(
                          "settings_lexicon_auto_default",
                          "Automatic (Workspace Default)"
                        )}
                      </span>
                    }
                    subtitle={`${t("appearance_resolves_to", "Resolves to")}: ${autoPreviewMeta.name} • ${autoPreviewMeta.language}`}
                    customIcon={
                      <DynamicLexiconPreviewBanner
                        data={{
                          id:
                            assignedForPickerSpace?.defaultSpokeMeta?.id ||
                            "en-sanctuary",
                          name: autoPreviewMeta.name,
                          language: autoPreviewMeta.language,
                          badge: autoPreviewMeta.community,
                          json_data: autoPreviewMeta.jsonData,
                        }}
                        heightClass="h-full"
                      />
                    }
                    imageOverlay={
                      <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between gap-2 z-20">
                        {effectivePendingLexCode === "__auto__" ? (
                          <span className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_check_circle", "check_circle")}
                            </span>
                            <span>{t("selected", "Selected")}</span>
                          </span>
                        ) : (
                          <span />
                        )}
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                            {t("icon_auto_awesome", "auto_awesome")}
                          </span>
                          <span>
                            {t("appearance_recommended_chip", "Recommended")}
                          </span>
                        </span>
                      </div>
                    }
                    badges={
                      <>
                        <div className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_auto_awesome", "auto_awesome")}
                          </span>
                          <span>{autoPreviewMeta.name}</span>
                        </div>
                        <div className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                            {t("icon_language", "language")}
                          </span>
                          <span>{autoPreviewMeta.language}</span>
                        </div>
                      </>
                    }
                  />
                )}

                {pickerAllowedCodes.map((code) =>
                  renderLexiconCard(code, {
                    wsKeyHint: isGlobalPickerTarget
                      ? undefined
                      : effectivePickerTargetKey,
                    overrideActiveCode: effectivePendingLexCode,
                    onSelectOverride: (picked) => {
                      void handleDraftSelectLexicon(picked);
                    },
                  })
                )}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      </div>
    </SidePanel>
  );
}
