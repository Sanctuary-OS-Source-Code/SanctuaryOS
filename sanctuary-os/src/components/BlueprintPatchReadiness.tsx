import { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { CommandScreenLayout, CommandScreenBody, CommandScreenMain, CommandScreenSectionHeading } from "../hub-components/SharedCommandScreenLayout";
import { PatchModBucket, PatchPanelSubFilter } from "./patch-readiness/patchNavigationAndTypes";
import { useBlueprintPatchReadiness } from "./patch-readiness/useBlueprintPatchReadiness";
import { PatchReadinessSimulatorInfoCard, BlueprintPatchReadinessCard, BlueprintPatchReadinessSidePanel } from "./patch-readiness/PatchReadinessCardsAndDrawer";
export * from "./patch-readiness/LiquidGlassReadinessWidgets";
export * from "./patch-readiness/patchNavigationAndTypes";
export * from "./patch-readiness/useBlueprintPatchReadiness";
export * from "./patch-readiness/PatchReadinessCardsAndDrawer";

export function BlueprintPatchReadinessView({
  pinnedBlueprints,
  readiness: externalReadiness,
  initialInspectBlueprint,
  initialInspectBucket,
  initialInspectSubFilter,
  onClearInitialInspect,
}: {
  pinnedBlueprints?: string[];
  readiness?: ReturnType<typeof useBlueprintPatchReadiness>;
  initialInspectBlueprint?: string | null;
  initialInspectBucket?: PatchModBucket | null;
  initialInspectSubFilter?: PatchPanelSubFilter | null;
  onClearInitialInspect?: () => void;
}) {
  const { t } = useLexicon();
  const setView = useStore((s) => s.setView);
  const internalReadiness = useBlueprintPatchReadiness({
    pinnedBlueprintNames: pinnedBlueprints,
    skip: Boolean(externalReadiness),
  });
  const readiness = externalReadiness || internalReadiness;

  const [drawerBpName, setDrawerBpName] = useState<string | null>(
    initialInspectBlueprint ?? null
  );
  const [drawerInitialBucket, setDrawerInitialBucket] =
    useState<PatchModBucket | null>(initialInspectBucket ?? null);
  const [drawerInitialSubFilter, setDrawerInitialSubFilter] =
    useState<PatchPanelSubFilter | null>(initialInspectSubFilter ?? null);

  useEffect(() => {
    if (initialInspectBlueprint) {
      setDrawerBpName(initialInspectBlueprint);
      setDrawerInitialBucket(initialInspectBucket ?? null);
      setDrawerInitialSubFilter(initialInspectSubFilter ?? null);
      if (onClearInitialInspect) onClearInitialInspect();
    }
  }, [
    initialInspectBlueprint,
    initialInspectBucket,
    initialInspectSubFilter,
    onClearInitialInspect,
  ]);

  return (
    <div className="flex flex-col w-full animate-in fade-in slide-in-from-bottom-4 duration-500 flex-1 min-h-[400px]">
      <CommandScreenLayout>
        <CommandScreenBody>
          <CommandScreenMain>
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("patch_sim_title", "{Blueprint} Patch Readiness")}
                subtitle={t(
                  "patch_sim_matrix_sub",
                  "Non-destructive health check across target game patches before you update"
                )}
                icon={t("icon_published_with_changes", "published_with_changes")}
              />

              <div className="sa-card-grid">
                <PatchReadinessSimulatorInfoCard readiness={readiness} />

                {readiness.blueprintReports.map((rep) => (
                  <BlueprintPatchReadinessCard
                    key={rep.blueprintName}
                    report={rep}
                    targetVersion={readiness.targetVersion}
                    onInspect={(name) => {
                      setDrawerInitialBucket(null);
                      setDrawerInitialSubFilter(null);
                      setDrawerBpName(name);
                    }}
                  />
                ))}
              </div>
            </div>
          </CommandScreenMain>
        </CommandScreenBody>
      </CommandScreenLayout>

      {drawerBpName !== null && (
        <BlueprintPatchReadinessSidePanel
          isOpen={drawerBpName !== null}
          onClose={() => {
            setDrawerBpName(null);
            setDrawerInitialBucket(null);
            setDrawerInitialSubFilter(null);
          }}
          initialBlueprintName={drawerBpName || undefined}
          initialBucket={drawerInitialBucket}
          initialSubFilter={drawerInitialSubFilter}
          readiness={readiness}
          onNavigateView={setView}
        />
      )}
    </div>
  );
}

