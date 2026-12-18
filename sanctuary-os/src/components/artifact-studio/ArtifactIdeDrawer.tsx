import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { PanelHeaderButton, PanelHeaderGroup, SidePanel } from "../../shared";
import { WorkbenchRawEditor } from "../../workbench/WorkbenchRawEditor";
import VersionTimeline from "../../shared-components/VersionTimeline";

export function ArtifactIdeDrawer({
  cwSelectedFile,
  hasUnsavedIdeChanges,
  wbFileState,
  wbEditorState,
  wbLayoutState,
  wbShowTimeline,
  setWbShowTimeline,
}: {
  cwSelectedFile: { name: string; path: string } | null;
  hasUnsavedIdeChanges: boolean;
  wbFileState: any;
  wbEditorState: any;
  wbLayoutState: any;
  wbShowTimeline: boolean;
  setWbShowTimeline: (val: boolean) => void;
}) {
  const { t } = useLexicon();

  if (!cwSelectedFile) return null;

  const lowerFileName = cwSelectedFile.name.toLowerCase();
  const trimmedRaw = (wbEditorState.rawText || "").trimStart();
  const detectedLanguage = (() => {
    if (lowerFileName.endsWith(".py")) return "python";
    if (lowerFileName.endsWith(".lua")) return "lua";
    if (lowerFileName.endsWith(".ts") || lowerFileName.endsWith(".tsx")) return "typescript";
    if (lowerFileName.endsWith(".js") || lowerFileName.endsWith(".mjs") || lowerFileName.endsWith(".cjs")) return "javascript";
    if (lowerFileName.endsWith(".cs")) return "csharp";
    if (lowerFileName.endsWith(".rs")) return "rust";
    if (lowerFileName.endsWith(".xml") || trimmedRaw.startsWith("<")) return "xml";
    if (lowerFileName.endsWith(".json") || trimmedRaw.startsWith("{") || trimmedRaw.startsWith("[")) return "json";
    if (lowerFileName.endsWith(".yaml") || lowerFileName.endsWith(".yml")) return "yaml";
    if (lowerFileName.endsWith(".md")) return "markdown";
    if (lowerFileName.endsWith(".cfg") || lowerFileName.endsWith(".ini") || lowerFileName.endsWith(".conf") || lowerFileName.endsWith(".toml")) return "ini";
    if (lowerFileName.endsWith(".txt") || lowerFileName.endsWith(".csv") || lowerFileName.endsWith(".tsv")) return "plaintext";
    return "plaintext";
  })();

  const showStructuredSyntaxBanner =
    (detectedLanguage === "json" || detectedLanguage === "ini" || detectedLanguage === "xml") &&
    wbEditorState.problemsList.length > 0;

  return (
    <>
      <SidePanel
        isOpen={!!cwSelectedFile}
        onClose={() => useStore.getState().setCwSelectedFile(null)}
        title={t("editor_mode", "Editor Mode")}
        subtitle={cwSelectedFile.name}
        icon={t("icon_code", "code")}
        iconColorClass="theme-text-accent"
        noScroll
        backdropZ="z-[64000]"
        panelZ="z-[64001]"
        isResizable={!wbLayoutState.isFullscreen}
        defaultWidth={wbLayoutState.isFullscreen ? window.innerWidth : 900}
        panelClass={wbLayoutState.isFullscreen ? "!w-full !max-w-[100vw] !border-r-0 !rounded-none" : ""}
        headerActions={
          <>
            <PanelHeaderGroup>
              <PanelHeaderButton
                icon={t("icon_save", "save")}
                tooltip={wbFileState.isSaving ? t("btn_saving", "Saving...") : t("save", "Save")}
                variant={hasUnsavedIdeChanges ? "success" : "default"}
                disabled={!hasUnsavedIdeChanges || wbFileState.isSaving}
                onClick={() => wbFileState.saveConfig(wbEditorState.rawText, (savedRaw: string) => wbEditorState.syncSavedBaseline(savedRaw))}
              />
            </PanelHeaderGroup>
            <PanelHeaderGroup overflow>
              <PanelHeaderButton
                icon={t("icon_undo", "undo")}
                tooltip={t("workbench_undo_all_unsaved", "Revert Edits")}
                variant={hasUnsavedIdeChanges ? "warning" : "default"}
                disabled={!hasUnsavedIdeChanges}
                onClick={() => wbEditorState.handleUndoAllUnsaved()}
              />
              <PanelHeaderButton
                icon={t("icon_history", "history")}
                tooltip={t("btn_timeline", "Version History")}
                onClick={() => setWbShowTimeline(true)}
              />
              <PanelHeaderButton
                icon={wbLayoutState.isFullscreen ? t("icon_fullscreen_exit", "fullscreen_exit") : t("icon_fullscreen", "fullscreen")}
                tooltip={
                  wbLayoutState.isFullscreen
                    ? t("btn_exit_fullscreen", "Exit Fullscreen")
                    : t("btn_fullscreen", "Fullscreen")
                }
                isActive={wbLayoutState.isFullscreen}
                onClick={() => wbLayoutState.setIsFullscreen(!wbLayoutState.isFullscreen)}
              />
            </PanelHeaderGroup>
          </>
        }
      >
        <div className="flex-1 min-h-0 flex flex-col h-full w-full relative gap-3 p-1">
          {showStructuredSyntaxBanner && (
            <div
              onClick={() => {
                if (wbEditorState.editorRef && wbEditorState.problemsList[0]) {
                  wbEditorState.editorRef.revealLineInCenter(wbEditorState.problemsList[0].line);
                  wbEditorState.editorRef.setPosition({
                    lineNumber: wbEditorState.problemsList[0].line,
                    column: wbEditorState.problemsList[0].column,
                  });
                  wbEditorState.editorRef.focus();
                }
              }}
              className="w-full flex items-center justify-between gap-4 glass-surface border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] rounded-xl px-4 py-3 cursor-pointer transition-all shrink-0"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="material-symbols-outlined !text-[18px] text-[var(--danger)] shrink-0">
                  {t("icon_error", "error")}
                </span>
                <div className="flex flex-col min-w-0">
                  <span className="text-xs font-bold text-[var(--danger)] flex items-center gap-2">
                    <span>
                      {wbEditorState.problemsList.length} {t("syntax_error_title", "Syntax Error")}
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-md glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--text)]">
                      {t("line_label", "Line")} {wbEditorState.problemsList[0]?.line}
                    </span>
                  </span>
                  <span className="text-[11px] text-[var(--subtext)] font-mono truncate">
                    {wbEditorState.problemsList[0]?.message}
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="monaco-wrapper relative flex flex-col flex-1 min-w-0 min-h-0 glass-panel rounded-2xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] overflow-hidden">
            <WorkbenchRawEditor
              value={wbEditorState.rawText}
              onChange={wbEditorState.handleRawChange}
              language={detectedLanguage}
              isLight={wbLayoutState.isLight}
              problemsList={wbEditorState.problemsList}
              setProblemsList={wbEditorState.setProblemsList}
              fileName={cwSelectedFile.name}
              isDirty={Boolean(hasUnsavedIdeChanges)}
              onEditorMount={(editor) => {
                wbEditorState.setEditorRef(editor);
              }}
            />
          </div>
        </div>
      </SidePanel>

      {wbShowTimeline && cwSelectedFile && (
        <VersionTimeline
          key={cwSelectedFile.path}
          filePath={cwSelectedFile.path}
          hasUnsavedChanges={useStore.getState().cwUnsavedEdits[cwSelectedFile.path] !== undefined}
          activeVersionTimestamp={null}
          currentContent={wbEditorState.rawText}
          savedContent={wbEditorState.savedRawText}
          onApplySettingValue={wbEditorState.handleVisualChange}
          onUndoAllUnsaved={wbEditorState.handleUndoAllUnsaved}
          initialSelection={hasUnsavedIdeChanges ? "unsaved" : "latest"}
          onRestore={async (content) => {
            wbEditorState.syncSavedBaseline(content, cwSelectedFile.name);
            wbEditorState.handleRawChange(content, true);
            useStore.getState().setCwUnsavedEdits((prev) => {
              const next = { ...prev };
              delete next[cwSelectedFile.path];
              return next;
            });
            try {
              await invoke("save_file_silently", { path: cwSelectedFile.path, content });
              useStore.getState().pushStatus(t("alert_saved", "Saved"), "success");
            } catch {
              useStore.getState().pushStatus(t("alert_error", "Error"), "error");
            }
          }}
          onClose={() => setWbShowTimeline(false)}
        />
      )}
    </>
  );
}
