import {
  SidePanel,
  SidePanelHeroCard,
} from "../shared";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";

export function DropzoneSidePanel({
  isDropzoneOpen,
  isDragging,
  setIsDragging,
  dropzoneState,
  setIsDropzoneOpen,
  setDropzoneState,
  setDroppedFiles,
}: any) {
  const { t } = useLexicon();
  const activeGameSchema = useStore((s) => s.activeGameSchema);
  const schemaExts = Array.isArray(activeGameSchema?.extensions?.supported)
    ? activeGameSchema.extensions.supported.filter(Boolean).slice(0, 2)
    : [];
  const primaryExtLabel = schemaExts[0] || t("term_mod", "{Mod}");
  const secondaryExtLabel = schemaExts[1] || t("auto_7z", ".7z");

  return (
    <SidePanel
      isOpen={isDragging || (isDropzoneOpen && dropzoneState === "awaiting")}
      onClose={() => {
        setIsDragging(false);
        setIsDropzoneOpen(false);
        setDropzoneState("awaiting");
        if (setDroppedFiles) setDroppedFiles([]);
      }}
      backdropZ="z-[99998]"
      panelZ="z-[99999]"
      title={t("awaiting_title", "Awaiting Payload")}
      subtitle={
        <>
          {t("awaiting_desc1", "Drop ")}
          <span className="text-[var(--text)]">{primaryExtLabel}</span>
          {t("awaiting_desc2", ", ")}
          <span className="text-[var(--text)]">{secondaryExtLabel}</span>
          {t("awaiting_desc3", ", ")}
          <span className="text-[var(--text)]">{t("auto_zip", ".zip")}</span>
          {t(
            "awaiting_desc_json",
            ", {Blueprints}, {Chameleons}, {Lexicons}, or templates directly into this zone to install them."
          )}
        </>
      }
      icon={t("icon_cloud_upload", "cloud_upload")}
      iconColorClass="theme-text-accent"
      widthClass="w-[90vw] md:w-[620px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_cloud_upload", "cloud_upload")}
          overline={t("awaiting_title", "Vault Ingestion")}
          description={t(
            "modal_drop_files_universal",
            "Drag and drop {Mod} archives, {Blueprints}, {Chameleons}, {Lexicons}, or templates directly into this window."
          )}
          badge={t("modal_drop_files", "Drop Files Here")}
          badgeIcon={t("icon_cloud_upload", "cloud_upload")}
          variant="accent"
        />

        <div
          className={`glass-panel rounded-2xl p-12 border-2 border-dashed flex flex-col items-center justify-center gap-3 pointer-events-none transition-all min-h-[280px] ${
            isDragging
              ? "border-[var(--accent)]"
              : "border-[color-mix(in_srgb,var(--text)_18%,transparent)]"
          }`}
        >
          <div className="w-16 h-16 rounded-2xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center">
            <span className="material-symbols-outlined !text-[34px] animate-bounce">
              {t("icon_cloud_upload", "cloud_upload")}
            </span>
          </div>
          <span className="text-xs font-black text-[var(--text)] uppercase tracking-widest">
            {t("modal_drop_files", "Drop Files Here")}
          </span>
        </div>
      </div>
    </SidePanel>
  );
}
