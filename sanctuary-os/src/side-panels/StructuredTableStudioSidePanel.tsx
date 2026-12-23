import { useCallback, useEffect, useMemo, useState } from "react";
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
  inspectStructuredTableFile,
  saveStructuredTableEdits,
  type StructuredTableCellEdit,
  type StructuredTableDocument,
} from "../utils/creatorStudioClient";

type TableViewMode = "all" | "modified" | "schema";

const DEFAULT_CUSTOM_STRUCT_JSON = `{
  "id": "custom_binary_table",
  "label": "Custom Binary Struct Table",
  "endian": "le",
  "header_size": 0,
  "row_stride": 16,
  "primary_key_field": "record_id",
  "supports_sparse_row_delta": true,
  "fields": [
    { "name": "record_id", "label": "Record ID", "field_type": "u32", "offset": 0, "byte_len": 4 },
    { "name": "flags", "label": "Bitflags", "field_type": "bitflags32", "offset": 4, "byte_len": 4 },
    { "name": "value_f32", "label": "Float Value", "field_type": "f32", "offset": 8, "byte_len": 4 },
    { "name": "param_u32", "label": "Param (u32)", "field_type": "u32", "offset": 12, "byte_len": 4 }
  ]
}`;

export function StructuredTableStudioSidePanel({
  isOpen,
  onClose,
  vaultPath,
  initialFilePath,
  onSaved,
}: {
  isOpen: boolean;
  onClose: () => void;
  vaultPath?: string;
  initialFilePath?: string;
  onSaved?: (savedPath: string) => void;
}) {
  const { t } = useLexicon();
  const [targetFilePath, setTargetFilePath] = useState<string>(initialFilePath || "");
  const [viewMode, setViewMode] = useState<TableViewMode>("all");
  const [doc, setDoc] = useState<StructuredTableDocument | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedRowIndex, setSelectedRowIndex] = useState<number>(0);
  const [pendingEdits, setPendingEdits] = useState<Record<string, StructuredTableCellEdit>>({});
  const [exportSparseDelta, setExportSparseDelta] = useState<boolean>(true);
  const [useCustomStruct, setUseCustomStruct] = useState<boolean>(false);
  const [customStructText, setCustomStructText] = useState<string>(DEFAULT_CUSTOM_STRUCT_JSON);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  useEffect(() => {
    if (initialFilePath) {
      setTargetFilePath(initialFilePath);
      setPendingEdits({});
    }
  }, [initialFilePath]);

  const parsedStructOverride = useMemo(() => {
    if (!useCustomStruct) return null;
    try {
      return JSON.parse(customStructText);
    } catch {
      return null;
    }
  }, [useCustomStruct, customStructText]);

  const loadDocument = useCallback(
    async (pathToLoad?: string) => {
      const fp = (pathToLoad ?? targetFilePath).trim();
      if (!isDesktop() || !vaultPath || !fp) return;
      setIsLoading(true);
      try {
        const loaded = await inspectStructuredTableFile({
          vaultPath,
          filePath: fp,
          structSchemaOverride: parsedStructOverride,
        });
        setDoc(loaded);
        setPendingEdits({});
        if (loaded.rows.length > 0) {
          setSelectedRowIndex(loaded.rows[0].row_index);
        }
      } catch (err: any) {
        useStore.getState().pushStatus(String(err?.message || err), "error");
      } finally {
        setIsLoading(false);
      }
    },
    [vaultPath, targetFilePath, parsedStructOverride]
  );

  useEffect(() => {
    if (isOpen && targetFilePath) {
      void loadDocument(targetFilePath);
    }
  }, [isOpen, targetFilePath, loadDocument]);

  const handleBrowseFile = async () => {
    if (!isDesktop()) return;
    try {
      const picked = await open({
        multiple: false,
        title: t("table_studio_pick_title", "Select Binary Table, XML Tuning, JSON, or INI File"),
      });
      if (typeof picked === "string" && picked.trim()) {
        setTargetFilePath(picked.trim());
      }
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    }
  };

  const editKey = (rowIndex: number, colKey: string) => `${rowIndex}::${colKey}`;

  const getEffectiveCellValue = useCallback(
    (rowIndex: number, colKey: string, original: string) => {
      const pending = pendingEdits[editKey(rowIndex, colKey)];
      return pending ? pending.new_value : original;
    },
    [pendingEdits]
  );

  const handleStageCellEdit = (
    rowIndex: number,
    rowKey: string,
    columnKey: string,
    originalValue: string,
    newValue: string
  ) => {
    const k = editKey(rowIndex, columnKey);
    setPendingEdits((prev) => {
      const next = { ...prev };
      if (newValue === originalValue) {
        delete next[k];
      } else {
        next[k] = {
          row_index: rowIndex,
          row_key: rowKey,
          column_key: columnKey,
          new_value: newValue,
        };
      }
      return next;
    });
  };

  const pendingList = useMemo(() => Object.values(pendingEdits), [pendingEdits]);

  const modifiedRowIndices = useMemo(() => {
    const set = new Set<number>();
    for (const ed of pendingList) {
      set.add(ed.row_index);
    }
    if (doc) {
      for (const r of doc.rows) {
        if (Object.keys(r.baseline_cells || {}).length > 0) {
          set.add(r.row_index);
        }
      }
    }
    return set;
  }, [pendingList, doc]);

  const filteredRows = useMemo(() => {
    if (!doc) return [];
    const needle = searchQuery.trim().toLowerCase();
    return doc.rows.filter((row) => {
      if (viewMode === "modified" && !modifiedRowIndices.has(row.row_index)) {
        return false;
      }
      if (!needle) return true;
      if (row.row_key.toLowerCase().includes(needle)) return true;
      return Object.values(row.cells).some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [doc, viewMode, modifiedRowIndices, searchQuery]);

  const selectedRow = useMemo(() => {
    if (!doc) return null;
    return (
      doc.rows.find((r) => r.row_index === selectedRowIndex) ||
      filteredRows[0] ||
      null
    );
  }, [doc, selectedRowIndex, filteredRows]);

  const handleSaveEdits = async () => {
    if (!vaultPath || !targetFilePath || pendingList.length === 0) return;
    setIsSaving(true);
    try {
      const res = await saveStructuredTableEdits({
        vaultPath,
        filePath: targetFilePath,
        edits: pendingList,
        structSchemaOverride: parsedStructOverride,
        exportSparseDelta,
      });
      useStore
        .getState()
        .pushStatus(
          t(
            "table_studio_saved_toast",
            "Saved structured table edits and row-level delta!"
          ),
          "success"
        );
      await loadDocument(targetFilePath);
      onSaved?.(res.saved_file_path);
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={t("table_studio_title", "Binary DB & Structured Table Studio")}
      subtitle={
        doc
          ? `${doc.file_name} • ${doc.schema_label}`
          : t(
              "table_studio_sub",
              "Spreadsheet & visual form editor for binary struct tables, XML tuning, JSON records, and INI configs"
            )
      }
      icon={t("icon_table_chart", "table_chart")}
      widthClass="w-[95vw] max-w-[1220px]"
      backdropZ="z-[60000]"
      panelZ="z-[60001]"
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_folder_open", "folder_open")}
            onClick={() => void handleBrowseFile()}
            tooltip={t("edge_autopush_btn_browse", "Browse")}
          />
          <PanelHeaderButton
            icon={t("icon_refresh", "refresh")}
            onClick={() => void loadDocument()}
            disabled={isLoading || !targetFilePath}
            tooltip={t("refresh", "Refresh")}
          />
          <PanelHeaderButton
            icon={t("icon_save", "save")}
            variant={pendingList.length > 0 ? "success" : "default"}
            disabled={pendingList.length === 0 || isSaving}
            onClick={() => void handleSaveEdits()}
            tooltip={
              isSaving
                ? t("btn_saving", "Saving...")
                : `${t("save", "Save")} (${pendingList.length})`
            }
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-5 pb-6">
        <SidePanelHeroCard
          icon={t("icon_dataset", "dataset")}
          title={t("table_studio_hero_title", "Declarative Binary Struct & Tuning Spreadsheet IDE")}
          subtitle={t(
            "table_studio_hero_sub",
            "Lossless in-place byte & XML span splicing with non-destructive row-level delta export"
          )}
          description={t(
            "table_studio_hero_desc",
            "Inspect and edit binary database tables (.sanctuary.struct.json), XML tuning parameters, JSON data sheets, and INI configs without corrupting unknown padding bytes, comments, or sibling mod overrides."
          )}
          badge={
            pendingList.length > 0
              ? `${pendingList.length} ${t("table_studio_unsaved_badge", "Staged Edits")}`
              : doc?.format_family
                ? doc.format_family.toUpperCase()
                : t("table_studio_ready_badge", "Lossless Compiler")
          }
          badgeIcon={t("icon_bolt", "bolt")}
          variant="accent"
        />

        <SidePanelFilterBar className="grid-cols-3 gap-2.5">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={viewMode === "all"}
            onClick={() => setViewMode("all")}
            icon={t("icon_table_rows", "table_rows")}
            value={String(doc?.total_rows ?? 0)}
            label={t("all", "All")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={viewMode === "modified"}
            onClick={() => setViewMode("modified")}
            icon={t("icon_difference", "difference")}
            value={String(modifiedRowIndices.size)}
            label={t("table_studio_tab_modified", "Modified & Diffs")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            isActive={viewMode === "schema"}
            onClick={() => setViewMode("schema")}
            icon={t("icon_data_object", "data_object")}
            value={useCustomStruct ? t("active", "Active") : t("auto", "Auto")}
            label={t("table_studio_tab_struct", "Binary Struct Schema")}
          />
        </SidePanelFilterBar>

        {!isDesktop() ? (
          <EmptyState
            icon={t("icon_desktop_windows", "desktop_windows")}
            title={t(
              "table_studio_desktop_req",
              "Structured Table Studio runs locally in the Sanctuary OS Desktop client"
            )}
          />
        ) : viewMode === "schema" ? (
          <UniversalGroup
            title={t(
              "table_studio_struct_group",
              "Declarative Binary Struct Descriptor (.sanctuary.struct.json)"
            )}
            icon={t("icon_data_object", "data_object")}
          >
            <div className="flex flex-col gap-3.5">
              <SidePanelPillToggle
                checked={useCustomStruct}
                onChange={setUseCustomStruct}
                label={t(
                  "table_studio_enable_custom_struct",
                  "Override Active GameSchema with Custom Binary Struct Layout"
                )}
                icon={t("icon_memory", "memory")}
                variant="accent"
              />
              <textarea
                value={customStructText}
                onChange={(e) => setCustomStructText(e.target.value)}
                className="min-h-[240px] glass-surface rounded-xl p-3.5 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)] custom-scrollbar"
              />
              <div className="flex justify-end">
                <ActionButton
                  variant="primary"
                  icon={t("icon_sync", "sync")}
                  onClick={() => {
                    setViewMode("all");
                    void loadDocument();
                  }}
                >
                  {t("table_studio_apply_struct_btn", "Re-Decode Table with Schema")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        ) : !doc && !isLoading ? (
          <UniversalGroup
            title={t("table_studio_open_group", "Select a Sandbox Data or Binary Table File")}
            icon={t("icon_folder_open", "folder_open")}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 py-2">
              <span className="text-xs font-semibold text-[var(--subtext)]">
                {t(
                  "table_studio_open_hint",
                  "Pick any extracted .sanctuary_workspace chunk or Sandbox binary/XML/JSON/INI table to begin editing."
                )}
              </span>
              <div className="ml-auto">
                <ActionButton
                  variant="primary"
                  icon={t("icon_folder_open", "folder_open")}
                  onClick={() => void handleBrowseFile()}
                >
                  {t("edge_autopush_btn_browse", "Browse")}
                </ActionButton>
              </div>
            </div>
          </UniversalGroup>
        ) : (
          <UniversalGroup
            title={t("table_studio_grid_group", "Spreadsheet & Split Visual Row Inspector")}
            icon={t("icon_grid_on", "grid_on")}
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t(
                    "table_studio_search_ph",
                    "Filter rows by key, parameter name, or value..."
                  )}
                  className="h-10 glass-surface rounded-xl px-3.5 text-xs font-semibold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex-1 min-w-[240px] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                />
                {doc?.supports_sparse_delta && (
                  <div className="min-w-[260px]">
                    <SidePanelPillToggle
                      checked={exportSparseDelta}
                      onChange={setExportSparseDelta}
                      label={t(
                        "table_studio_delta_toggle",
                        "Export Sparse Row Delta (.sanctuary.table-delta.json)"
                      )}
                      icon={t("icon_call_split", "call_split")}
                      variant="accent"
                    />
                  </div>
                )}
              </div>

              {isLoading ? (
                <div className="py-12 text-center text-xs font-bold text-[var(--subtext)]">
                  {t("loading", "Loading...")}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  {/* Left: Virtual-sliced Spreadsheet Table (top 250 matching rows for 60 FPS) */}
                  <div className="lg:col-span-7 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] overflow-auto max-h-[430px] custom-scrollbar">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 glass-surface border-b border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
                        <tr>
                          <th className="px-3 py-2 text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                            #
                          </th>
                          {(doc?.columns || []).map((col) => (
                            <th
                              key={col.key}
                              className="px-3 py-2 text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] whitespace-nowrap"
                            >
                              {col.label}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.slice(0, 250).map((row) => {
                          const isSelected = selectedRow?.row_index === row.row_index;
                          const isDirty = modifiedRowIndices.has(row.row_index);
                          return (
                            <tr
                              key={`${row.row_index}_${row.row_key}`}
                              onClick={() => setSelectedRowIndex(row.row_index)}
                              className={`border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] cursor-pointer transition-colors ${
                                isSelected
                                  ? "bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                                  : "hover:bg-[color-mix(in_srgb,var(--text)_5%,transparent)]"
                              }`}
                            >
                              <td className="px-3 py-2 text-[10px] font-mono text-[var(--subtext)] whitespace-nowrap">
                                {row.row_index}
                                {isDirty ? " •" : ""}
                              </td>
                              {(doc?.columns || []).map((col) => {
                                const orig = row.cells[col.key] ?? "";
                                const eff = getEffectiveCellValue(row.row_index, col.key, orig);
                                const cellModified = eff !== orig || row.baseline_cells?.[col.key] !== undefined;
                                return (
                                  <td
                                    key={col.key}
                                    className={`px-3 py-2 text-[11px] font-mono max-w-[210px] truncate ${
                                      cellModified
                                        ? "text-[var(--accent)] font-bold"
                                        : "text-[var(--text)]"
                                    }`}
                                  >
                                    {eff}
                                  </td>
                                );
                              })}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Right: Split Visual Form Inspector for Selected Row */}
                  <div className="lg:col-span-5 p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-3.5 max-h-[430px] overflow-y-auto custom-scrollbar">
                    {!selectedRow ? (
                      <div className="py-10 text-center text-xs font-bold text-[var(--subtext)]">
                        {t("empty", "Empty")}
                      </div>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                          <div className="flex flex-col min-w-0 flex-1">
                            <span className="text-xs font-black text-[var(--text)] leading-snug break-words">
                              {selectedRow.row_key}
                            </span>
                            <span className="text-[10px] font-mono text-[var(--subtext)] leading-snug">
                              {t("table_studio_row_label", "Row")} #{selectedRow.row_index}
                            </span>
                          </div>
                          {modifiedRowIndices.has(selectedRow.row_index) && (
                            <span
                              className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-[var(--accent)] shrink-0`}
                            >
                              {t("modified", "Modified")}
                            </span>
                          )}
                        </div>

                        {(doc?.columns || []).map((col) => {
                          const orig = selectedRow.cells[col.key] ?? "";
                          const eff = getEffectiveCellValue(selectedRow.row_index, col.key, orig);
                          const baselineVal = selectedRow.baseline_cells?.[col.key];
                          const isBool =
                            col.data_type === "bool" ||
                            eff === "true" ||
                            eff === "false";

                          return (
                            <div key={col.key} className="flex flex-col gap-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)]">
                                  {col.label} ({col.data_type})
                                </label>
                                {(eff !== orig || baselineVal !== undefined) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleStageCellEdit(
                                        selectedRow.row_index,
                                        selectedRow.row_key,
                                        col.key,
                                        orig,
                                        baselineVal ?? orig
                                      )
                                    }
                                    className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-0.5 text-[9px] font-mono text-[var(--warning)] cursor-pointer`}
                                  >
                                    {t("table_studio_revert_cell", "Revert")} (
                                    {baselineVal ?? orig})
                                  </button>
                                )}
                              </div>

                              {!col.editable ? (
                                <div className="min-h-[38px] px-3 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-xs font-mono text-[var(--subtext)] break-all">
                                  {eff}
                                </div>
                              ) : col.enum_options && col.enum_options.length > 0 ? (
                                <CustomDropdown
                                  disableTint={true}
                                  value={eff}
                                  onChange={(vals: string[]) => {
                                    if (vals[0] !== undefined) {
                                      handleStageCellEdit(
                                        selectedRow.row_index,
                                        selectedRow.row_key,
                                        col.key,
                                        orig,
                                        vals[0]
                                      );
                                    }
                                  }}
                                  options={col.enum_options.map((o) => ({
                                    id: o.value,
                                    label: `${o.label} (${o.value})`,
                                  }))}
                                />
                              ) : isBool ? (
                                <SidePanelPillToggle
                                  checked={eff.toLowerCase() === "true" || eff === "1"}
                                  onChange={(checked) =>
                                    handleStageCellEdit(
                                      selectedRow.row_index,
                                      selectedRow.row_key,
                                      col.key,
                                      orig,
                                      checked ? "true" : "false"
                                    )
                                  }
                                  label={col.label}
                                  icon={t("icon_toggle_on", "toggle_on")}
                                  variant="accent"
                                />
                              ) : (
                                <input
                                  value={eff}
                                  onChange={(e) =>
                                    handleStageCellEdit(
                                      selectedRow.row_index,
                                      selectedRow.row_key,
                                      col.key,
                                      orig,
                                      e.target.value
                                    )
                                  }
                                  className="h-10 glass-surface rounded-xl px-3 text-xs font-mono text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[color-mix(in_srgb,var(--text)_32%,transparent)]"
                                />
                              )}

                              {col.description && (
                                <span className="text-[10px] font-semibold text-[var(--subtext)]">
                                  {col.description}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}
