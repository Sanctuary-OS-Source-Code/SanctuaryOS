import { useMemo, useState } from "react";
import {
  ActionPill,
  DashboardStatTile,
  EmptyState,
  PillarInfoCard,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";
import { renderCleanInlineText } from "../release-notes/ReleaseMarkdownViewer";
import { renderDirectiveHeading } from "../InteractiveForkingGuideView";
import {
  CitizenGuideInteractiveDemo,
  resolveInteractiveDemoKind,
} from "./CitizenGuideInteractiveDemos";
import {
  resolveRoadmapSubCardStatus,
  getRoadmapStatusMeta,
  RoadmapMilestoneStatus,
} from "../../utils/directivesBuilderSchema";

export function WebGuideView({
  td,
  t,
  guideMode,
  setGuideMode,
  citizenSteps,
  walkthroughStages,
  elevatedRoles,
  customGuideSchema,
}: any) {
  const [guideSearch, setGuideSearch] = useState("");
  const [selectedDetail, setSelectedDetail] = useState<{
    kind: "walkthrough" | "modules" | "roles";
    index: number;
  } | null>(null);

  const customWalkTab = customGuideSchema?.tabs.find(
    (tb: any) => tb.id === "walkthrough"
  );
  const customModTab = customGuideSchema?.tabs.find(
    (tb: any) => tb.id === "modules"
  );
  const customRoleTab = customGuideSchema?.tabs.find(
    (tb: any) => tb.id === "roles"
  );

  const effectiveWalkStages = useMemo(
    () =>
      customWalkTab?.cards?.length
        ? customWalkTab.cards.map((c: any, idx: any) => ({
            num: idx + 1,
            short: td(c.badge || ""),
            overline: td(c.overline || ""),
            icon: c.icon,
            title: td(c.title || ""),
            sub: td(c.footerMeta || ""),
            desc: td(c.desc || ""),
            controls: (c.subCards || []).map((sc: any) => ({
              icon: sc.icon,
              name: td(sc.title || ""),
              desc: td(sc.desc || ""),
            })),
          }))
        : walkthroughStages || [],
    [customWalkTab, walkthroughStages, td]
  );

  const effectiveCitizenSteps = useMemo(
    () =>
      customModTab?.cards?.length
        ? customModTab.cards.map((c: any) => ({
            short: td(c.badge || ""),
            overline: td(c.overline || ""),
            title: td(c.title || ""),
            badge: td(c.footerMeta || ""),
            icon: c.icon,
            desc: td(c.desc || ""),
            tip: td(c.tip || ""),
            cards: (c.subCards || []).map((sc: any) => ({
              icon: sc.icon,
              title: td(sc.title || ""),
              desc: td(sc.desc || ""),
            })),
          }))
        : citizenSteps || [],
    [customModTab, citizenSteps, td]
  );

  const effectiveRoles = useMemo(
    () =>
      customRoleTab?.cards?.length
        ? customRoleTab.cards.map((c: any) => ({
            short: td(c.title || ""),
            icon: c.icon,
            title: td(c.title || ""),
            badge: td(c.overline || c.footerMeta || ""),
            desc: td(c.desc || ""),
            requiresPasskey: c.status !== "citizen",
            subCards: (c.subCards || []).map((sc: any) => ({
              ...sc,
              title: td(sc.title || ""),
              desc: td(sc.desc || ""),
            })),
          }))
        : elevatedRoles || [],
    [customRoleTab, elevatedRoles, td]
  );

  const q = guideSearch.trim().toLowerCase();

  const filteredWalkStages = useMemo(
    () =>
      effectiveWalkStages
        .map((item: any, idx: number) => ({ item, idx }))
        .filter(({ item }: any) => {
          if (!q) return true;
          return `${item.title || ""} ${item.sub || ""} ${item.short || ""} ${item.desc || ""}`
            .toLowerCase()
            .includes(q);
        }),
    [effectiveWalkStages, q]
  );

  const filteredCitizenSteps = useMemo(
    () =>
      effectiveCitizenSteps
        .map((item: any, idx: number) => ({ item, idx }))
        .filter(({ item }: any) => {
          if (!q) return true;
          return `${item.title || ""} ${item.badge || ""} ${item.short || ""} ${item.desc || ""}`
            .toLowerCase()
            .includes(q);
        }),
    [effectiveCitizenSteps, q]
  );

  const filteredRoles = useMemo(
    () =>
      effectiveRoles
        .map((item: any, idx: number) => ({ item, idx }))
        .filter(({ item }: any) => {
          if (!q) return true;
          return `${item.title || ""} ${item.badge || ""} ${item.short || ""} ${item.desc || ""}`
            .toLowerCase()
            .includes(q);
        }),
    [effectiveRoles, q]
  );

  const activeDetailData = useMemo(() => {
    if (!selectedDetail) return null;
    if (selectedDetail.kind === "walkthrough") {
      const stg = effectiveWalkStages[selectedDetail.index];
      if (!stg) return null;
      return {
        icon: stg.icon || t("icon_play_circle", "play_circle"),
        overline:
          stg.overline ||
          t("dir_walk_step_counter", "STAGE {0} OF {1}")
            .replace("{0}", String(selectedDetail.index + 1))
            .replace("{1}", String(effectiveWalkStages.length)),
        title: stg.title,
        subtitle: stg.sub || stg.short,
        badge: stg.short,
        desc: stg.desc,
        demoShort: stg.short,
        demoTitle: stg.title,
        groupTitle: t("guide_detail_controls", "Under the Hood"),
        groupSub: stg.sub,
        items: (stg.controls || []).map((c: any, idx: number) => ({
          icon: c.icon || t("icon_check_circle", "check_circle"),
          title: c.name,
          desc: c.desc,
          footerLeft: `${t("stage_control_label", "Control")} ${String(idx + 1).padStart(2, "0")}`,
        })),
        tip: undefined as string | undefined,
        variant: "accent" as const,
      };
    }
    if (selectedDetail.kind === "modules") {
      const step = effectiveCitizenSteps[selectedDetail.index];
      if (!step) return null;
      return {
        icon: step.icon || t("icon_explore", "explore"),
        overline:
          step.overline ||
          t("sd_guide_step_progress", "Module {0} of {1}")
            .replace("{0}", String(selectedDetail.index + 1))
            .replace("{1}", String(effectiveCitizenSteps.length)),
        title: step.title,
        subtitle: step.badge || step.short,
        badge: step.short,
        desc: step.desc,
        demoShort: step.short,
        demoTitle: step.title,
        groupTitle: t("guide_detail_features", "Under the Hood"),
        groupSub: step.badge,
        items: (step.cards || []).map((c: any, idx: number) => ({
          icon: c.icon || t("icon_check_circle", "check_circle"),
          title: c.title,
          desc: c.desc,
          footerLeft: `${String(idx + 1).padStart(2, "0")}`,
        })),
        tip: step.tip as string | undefined,
        variant: "accent" as const,
      };
    }
    const role = effectiveRoles[selectedDetail.index];
    if (!role) return null;
    return {
      icon: role.icon || t("icon_admin_panel_settings", "admin_panel_settings"),
      overline: role.badge,
      title: role.title,
      subtitle: role.requiresPasskey
        ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
        : t("role_citizen", "{Citizen}"),
      badge: role.requiresPasskey
        ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
        : t("role_citizen", "{Citizen}"),
      desc: role.desc,
      demoShort: undefined,
      demoTitle: undefined,
      groupTitle: t("guide_detail_capabilities", "Clearance Capabilities"),
      groupSub: role.badge,
      items: (role.subCards || []).map((sc: any, idx: number) => ({
        icon: sc.icon || t("icon_check_circle", "check_circle"),
        title: sc.title,
        desc: sc.desc,
        footerLeft: `${String(idx + 1).padStart(2, "0")}`,
      })),
      tip: undefined as string | undefined,
      variant: role.requiresPasskey ? ("warning" as const) : ("success" as const),
    };
  }, [selectedDetail, effectiveWalkStages, effectiveCitizenSteps, effectiveRoles, t]);

  return (
    <div className="flex flex-col gap-5 w-full">
      {/* 1x3 Top Tabs (OS Walkthrough / Citizen Tools / Role Tiers) */}
      <SidePanelFilterBar className="sm:grid-cols-3 gap-3">
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_play_circle", "play_circle")}
          label={`${effectiveWalkStages.length} ${t("dir_guide_stages_unit", "STAGES")}`}
          number={td(
            customWalkTab?.value ||
              t("dir_guide_mode_walk_val", "OS Walkthrough")
          )}
          colorClass="text-[var(--accent)]"
          isActive={guideMode === "walkthrough"}
          onClick={() => setGuideMode("walkthrough")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_explore", "explore")}
          label={`${effectiveCitizenSteps.length} ${t("dir_guide_modules_unit", "MODULES")}`}
          number={td(
            customModTab?.value ||
              t("dir_guide_mode_mod_val", "{Citizen} Tools")
          )}
          colorClass="text-[var(--accent)]"
          isActive={guideMode === "modules"}
          onClick={() => setGuideMode("modules")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_admin_panel_settings", "admin_panel_settings")}
          label={`${effectiveRoles.length} ${t("dir_guide_tiers_unit", "TIERS")}`}
          number={td(
            customRoleTab?.value || t("dir_wt_t8_val", "Role Tiers")
          )}
          colorClass="text-[var(--accent)]"
          isActive={guideMode === "roles"}
          onClick={() => setGuideMode("roles")}
        />
      </SidePanelFilterBar>

      {/* Search Bar (Matches Sanctuary Support Ticket Drawer) */}
      <ActionPill
        searchQuery={guideSearch}
        setSearchQuery={setGuideSearch}
        searchPlaceholder={t("guide_search_ph", "Search stages, tools, or roles...") as string}
        className="w-full"
      />

      {/* Layer 1: At-a-Glance 2-Column Card Grid */}
      {guideMode === "walkthrough" && (
        filteredWalkStages.length === 0 ? (
          <EmptyState
            icon={t("icon_search_off", "search_off")}
            title={t("no_results", "No matching items found.")}
            className="py-10"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {filteredWalkStages.map(({ item: stg, idx }: any) => {
              const hasDemo = Boolean(resolveInteractiveDemoKind(stg.short, stg.title));
              return (
                <UniversalCard
                  key={`walk_${idx}`}
                  layout="vertical-compact"
                  icon={stg.icon || t("icon_play_circle", "play_circle")}
                  title={renderDirectiveHeading(stg.title)}
                  subtitle={stg.sub || stg.short}
                  onClick={() => setSelectedDetail({ kind: "walkthrough", index: idx })}
                  className="h-full"
                  imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-30 pointer-events-none">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {stg.icon || t("icon_play_circle", "play_circle")}
                        </span>
                        <span className="text-[var(--text)]">
                          {stg.short || `${String(idx + 1).padStart(2, "0")}`}
                        </span>
                      </span>
                      {hasDemo && (
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                            {t("icon_touch_app", "touch_app")}
                          </span>
                          <span className="text-[var(--text)]">
                            {t("demo_try_it_live", "Try It Live")}
                          </span>
                        </span>
                      )}
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                        {`${(stg.controls || []).length} ${t("items", "Items")}`}
                      </span>
                      <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                        <span>{t("inspect", "Inspect")}</span>
                        <span className="material-symbols-outlined !text-[13px] leading-none">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                    {renderCleanInlineText(stg.desc)}
                  </p>
                </UniversalCard>
              );
            })}
          </div>
        )
      )}

      {guideMode === "modules" && (
        filteredCitizenSteps.length === 0 ? (
          <EmptyState
            icon={t("icon_search_off", "search_off")}
            title={t("no_results", "No matching items found.")}
            className="py-10"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {filteredCitizenSteps.map(({ item: step, idx }: any) => {
              const hasDemo = Boolean(resolveInteractiveDemoKind(step.short, step.title));
              return (
                <UniversalCard
                  key={`mod_${idx}`}
                  layout="vertical-compact"
                  icon={step.icon || t("icon_explore", "explore")}
                  title={renderDirectiveHeading(step.title)}
                  subtitle={step.badge || step.short}
                  onClick={() => setSelectedDetail({ kind: "modules", index: idx })}
                  className="h-full"
                  imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-30 pointer-events-none">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {step.icon || t("icon_explore", "explore")}
                        </span>
                        <span className="text-[var(--text)]">
                          {step.short || `${String(idx + 1).padStart(2, "0")}`}
                        </span>
                      </span>
                      {hasDemo && (
                        <span className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                            {t("icon_touch_app", "touch_app")}
                          </span>
                          <span className="text-[var(--text)]">
                            {t("demo_try_it_live", "Try It Live")}
                          </span>
                        </span>
                      )}
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                        {`${(step.cards || []).length} ${t("items", "Items")}`}
                      </span>
                      <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                        <span>{t("inspect", "Inspect")}</span>
                        <span className="material-symbols-outlined !text-[13px] leading-none">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                    {renderCleanInlineText(step.desc)}
                  </p>
                </UniversalCard>
              );
            })}
          </div>
        )
      )}

      {guideMode === "roles" && (
        filteredRoles.length === 0 ? (
          <EmptyState
            icon={t("icon_search_off", "search_off")}
            title={t("no_results", "No matching items found.")}
            className="py-10"
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {filteredRoles.map(({ item: role, idx }: any) => (
              <UniversalCard
                key={`role_${idx}`}
                layout="vertical-compact"
                icon={role.icon || t("icon_admin_panel_settings", "admin_panel_settings")}
                statusColor={role.requiresPasskey ? "warning" : "success"}
                title={renderDirectiveHeading(role.title)}
                subtitle={role.badge}
                onClick={() => setSelectedDetail({ kind: "roles", index: idx })}
                className="h-full"
                imageOverlay={
                  <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-30 pointer-events-none">
                    <span className={VAULT_CHIP_CLASS}>
                      <span
                        className={`material-symbols-outlined !text-[12px] ${
                          role.requiresPasskey
                            ? "text-[var(--warning)]"
                            : "text-[var(--success)]"
                        }`}
                      >
                        {role.requiresPasskey
                          ? t("icon_passkey", "passkey")
                          : t("icon_check_circle", "check_circle")}
                      </span>
                      <span className="text-[var(--text)]">
                        {role.requiresPasskey
                          ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
                          : t("role_citizen", "{Citizen}")}
                      </span>
                    </span>
                  </div>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                      {`${(role.subCards || []).length} ${t("items", "Items")}`}
                    </span>
                    <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                      <span>{t("inspect", "Inspect")}</span>
                      <span className="material-symbols-outlined !text-[13px] leading-none">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  </div>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                  {renderCleanInlineText(role.desc)}
                </p>
              </UniversalCard>
            ))}
          </div>
        )
      )}

      {/* Layer 2: Under-the-Hood Detail Drawer (Matches Support Ticket Drawer) */}
      {activeDetailData && (
        <SidePanel
          isOpen={true}
          onClose={() => setSelectedDetail(null)}
          title={activeDetailData.title}
          subtitle={activeDetailData.subtitle}
          icon={activeDetailData.icon}
          widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
          panelZ="z-[50021]"
          backdropZ="z-[50020]"
        >
          <div className="flex flex-col gap-5 pb-16 w-full">
            <SidePanelHeroCard
              icon={activeDetailData.icon}
              overline={activeDetailData.overline}
              title={activeDetailData.title}
              description={renderCleanInlineText(activeDetailData.desc)}
              badge={activeDetailData.badge}
              badgeIcon={activeDetailData.icon}
              variant={activeDetailData.variant}
            />

            {activeDetailData.demoTitle && (
              <CitizenGuideInteractiveDemo
                shortLabel={activeDetailData.demoShort}
                title={activeDetailData.demoTitle}
              />
            )}

            {activeDetailData.items.length > 0 && (
              <UniversalGroup
                title={activeDetailData.groupTitle}
                subtitle={activeDetailData.groupSub}
                icon={t("icon_checklist", "checklist")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {activeDetailData.items.map((it: any, iIdx: number) => (
                    <PillarInfoCard
                      key={`det_it_${iIdx}`}
                      icon={it.icon}
                      iconColorClass="text-[var(--accent)]"
                      title={renderDirectiveHeading(it.title)}
                      description={renderCleanInlineText(it.desc)}
                      footerLeft={it.footerLeft}
                    />
                  ))}
                </div>
              </UniversalGroup>
            )}

            {activeDetailData.tip && (
              <div className="glass-surface rounded-2xl p-4 flex items-start gap-2.5 min-w-0 border border-[color-mix(in_srgb,var(--text)_12%,transparent)]">
                <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] shrink-0 mt-0.5">
                  {t("icon_lightbulb", "lightbulb")}
                </span>
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <span className="text-sm font-bold text-[var(--text)] leading-snug">
                    {t("sd_guide_pro_tip_label", "{Citizen} Pro Tip")}
                  </span>
                  <p className="text-xs font-normal text-[color-mix(in_srgb,var(--text)_82%,transparent)] leading-relaxed m-0">
                    {renderCleanInlineText(activeDetailData.tip)}
                  </p>
                </div>
              </div>
            )}
          </div>
        </SidePanel>
      )}
    </div>
  );
}


export function WebRoadmapView({
  td,
  t,
  roadmapFilter,
  setRoadmapFilter,
  roadmapPhases,
  customRoadmapSchema,
}: any) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedPhaseNum, setSelectedPhaseNum] = useState<number | null>(null);

  const customPhasesTab =
    customRoadmapSchema?.tabs?.find(
      (tab: any) => tab.id === "all" || tab.id === "phases"
    ) || customRoadmapSchema?.tabs?.[0];
  const totalCustomPhases = customPhasesTab?.cards?.length || 14;
  const rawPhases =
    customPhasesTab && customPhasesTab.cards.length > 0
      ? customPhasesTab.cards.map((c: any, idx: any) => {
          const idMatch = (c.id || "").match(/^phase_(\d+)$/i);
          const phaseMatch = (c.overline || c.title || "").match(
            /\bPhase\s+(\d+)/i
          );
          const parsedNum = idMatch
            ? parseInt(idMatch[1], 10)
            : phaseMatch
              ? parseInt(phaseMatch[1], 10)
              : Math.max(1, totalCustomPhases - idx);
          const resolvedCardStatus: "planned" | "active" | "in_testing" | "completed" =
            c.status === "planned" ||
            /\bplanned\b/i.test(c.badge || "")
              ? "planned"
              : c.status === "in_testing" ||
                  /in\s+testing|in\s+dev\s+build/i.test(c.badge || "")
                ? "in_testing"
                : c.status === "active"
                  ? "active"
                  : "completed";
          return {
            num: parsedNum,
            code: td(c.overline || `Phase ${parsedNum}`),
            title: td(c.title || ""),
            sub: td(c.footerMeta || ""),
            status: resolvedCardStatus,
            icon: c.icon || t("icon_rocket_launch", "rocket_launch"),
            desc: td(c.desc || ""),
            milestones: (c.subCards || []).map((sc: any) => {
              const mStatus = resolveRoadmapSubCardStatus(sc);
              return {
                title: td(sc.title || ""),
                desc: td(sc.desc || ""),
                icon: sc.icon || "",
                pending: mStatus === "in_progress" || mStatus === "planned",
                roadmapStatus: mStatus,
              };
            }),
          };
        })
      : roadmapPhases.map((rp: any) => ({
          ...rp,
          status: rp.status as "planned" | "active" | "in_testing" | "completed",
          milestones: rp.milestones.map((m: any) => ({
            ...m,
            icon: "",
            pending: Boolean((m as any).pending),
            roadmapStatus: (rp.status === "planned"
              ? "planned"
              : (m as any).pending
                ? "in_progress"
                : "completed") as RoadmapMilestoneStatus,
          })),
        }));

  const seenPhaseNums = new Set<number>();
  const effectivePhases = rawPhases.filter((p: any) => {
    if (seenPhaseNums.has(p.num)) return false;
    seenPhaseNums.add(p.num);
    return true;
  });

  const topPhaseNum = effectivePhases[0]?.num || 16;
  const activeEraPhase =
    effectivePhases.find((p: any) => p.status === "active") || effectivePhases[0];
  const completedPhases = effectivePhases.filter(
    (p: any) => p.status === "completed"
  );
  const topCompletedPhaseNum =
    completedPhases[0]?.num ?? Math.max(1, topPhaseNum - 1);

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredPhases = useMemo(() => {
    const statusPriority = (status: string) => {
      if (status === "active" || status === "in_progress" || status === "in_testing") return 0;
      if (status === "planned") return 1;
      return 2;
    };
    return effectivePhases
      .filter((p: any) => {
        if (roadmapFilter === "active" && p.status === "completed") return false;
        if (roadmapFilter === "completed" && p.status !== "completed") return false;
        if (!normalizedSearch) return true;
        const hay = `${p.code} ${p.title} ${p.sub} ${p.desc} ${(p.milestones || [])
          .map((m: any) => `${m.title} ${m.desc}`)
          .join(" ")}`.toLowerCase();
        return hay.includes(normalizedSearch);
      })
      .sort((a: any, b: any) => {
        const pa = statusPriority(a.status);
        const pb = statusPriority(b.status);
        if (pa !== pb) return pa - pb;
        // Planned phases sort ascending (Phase 15 Beta before Phase 16 GA); active & completed sort descending
        if (pa === 1) return (a.num || 0) - (b.num || 0);
        return (b.num || 0) - (a.num || 0);
      });
  }, [effectivePhases, roadmapFilter, normalizedSearch]);

  const activePhase = useMemo(
    () =>
      selectedPhaseNum !== null
        ? effectivePhases.find((p: any) => p.num === selectedPhaseNum) || null
        : null,
    [selectedPhaseNum, effectivePhases]
  );
  const activePhaseMeta = activePhase
    ? getRoadmapStatusMeta(activePhase.status, t)
    : null;

  return (
    <div className="flex flex-col gap-5">
      {/* 1x3 Interactive Filter Tabs */}
      <SidePanelFilterBar className="sm:grid-cols-3 gap-3">
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_timeline", "timeline")}
          label={`${effectivePhases.length} ${t("dir_roadmap_phases_unit", "Phases")}`}
          number={t("sd_roadmap_filter_all_val", "Full Timeline")}
          colorClass="text-[var(--accent)]"
          isActive={roadmapFilter === "all"}
          onClick={() => setRoadmapFilter("all")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_rocket_launch", "rocket_launch")}
          label={t("dir_phase_tab_active_lbl", "Current Era")}
          number={`${t("dir_phase_word", "Phase")} ${activeEraPhase?.num || topPhaseNum} ${t("active", "Active")}`}
          colorClass="text-[var(--accent)]"
          isActive={roadmapFilter === "active"}
          onClick={() => setRoadmapFilter("active")}
        />
        <DashboardStatTile
          variant="filter"
          className="!w-full"
          icon={t("icon_check_circle", "check_circle")}
          label={t("dir_roadmap_tile_done", "Completed")}
          number={`${t("dir_roadmap_phases_unit", "Phases")} ${topCompletedPhaseNum} → 1`}
          colorClass="text-[var(--success)]"
          isActive={roadmapFilter === "completed"}
          onClick={() => setRoadmapFilter("completed")}
        />
      </SidePanelFilterBar>

      {/* Search Bar */}
      <ActionPill
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        searchPlaceholder={t("sd_roadmap_search_placeholder", "Search phases or milestones...") as string}
        className="w-full"
      />

      {/* Layer 1: At-a-Glance 2-Column Phase Cards */}
      {filteredPhases.length === 0 ? (
        <EmptyState
          icon={t("icon_timeline", "timeline")}
          title={t("no_results", "No matching items found.")}
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
          {filteredPhases.map((phase: any, idx: number) => {
            const phaseMeta = getRoadmapStatusMeta(phase.status, t);
            return (
              <UniversalCard
                key={`phase-${phase.num}-${idx}`}
                layout="vertical-compact"
                icon={phase.icon}
                title={phase.title}
                subtitle={phase.sub || phase.code}
                onClick={() => setSelectedPhaseNum(phase.num)}
                className="w-full h-full"
                imageOverlay={
                  <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className={`material-symbols-outlined !text-[12px] ${phaseMeta.colorClass}`}>
                        {phaseMeta.icon}
                      </span>
                      <span>{phaseMeta.label}</span>
                    </span>
                  </div>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                      {`${phase.code} • ${(phase.milestones || []).length} ${t("items", "Items")}`}
                    </span>
                    <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                      <span>{t("inspect", "Inspect")}</span>
                      <span className="material-symbols-outlined !text-[13px] leading-none">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  </div>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                  {renderCleanInlineText(phase.desc)}
                </p>
              </UniversalCard>
            );
          })}
        </div>
      )}

      {/* Layer 2: Under-the-Hood Phase Detail Drawer */}
      {activePhase && activePhaseMeta && (
        <SidePanel
          isOpen={true}
          onClose={() => setSelectedPhaseNum(null)}
          title={activePhase.title}
          subtitle={activePhase.sub || activePhase.code}
          icon={activePhase.icon}
          widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
          panelZ="z-[50021]"
          backdropZ="z-[50020]"
        >
          <div className="flex flex-col gap-5 pb-16 w-full">
            <SidePanelHeroCard
              icon={activePhase.icon}
              overline={activePhase.code}
              title={activePhase.title}
              description={renderCleanInlineText(activePhase.desc)}
              badge={activePhaseMeta.label}
              badgeIcon={activePhaseMeta.icon}
              variant={activePhase.status === "completed" ? "success" : "accent"}
            />

            {(activePhase.milestones || []).length > 0 && (
              <UniversalGroup
                title={t("sd_roadmap_milestones_title", "Phase Milestones")}
                subtitle={activePhase.sub || activePhase.code}
                icon={t("icon_checklist", "checklist")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {activePhase.milestones.map((m: any, mIdx: number) => {
                    const mStatus = resolveRoadmapSubCardStatus(m);
                    const mMeta = getRoadmapStatusMeta(mStatus, t);
                    return (
                      <PillarInfoCard
                        key={mIdx}
                        icon={mMeta.icon}
                        iconColorClass={mMeta.colorClass}
                        title={renderDirectiveHeading(
                          m.title.replace(/^(\u2705|\u23F3|\u{1F9EA})\s*/u, "")
                        )}
                        description={renderCleanInlineText(m.desc)}
                        footerLeft={`${t("dir_roadmap_phase_short", "Phase")} ${activePhase.num} • ${String(mIdx + 1).padStart(2, "0")}`}
                        badgeLabel={mMeta.label}
                        badgeIcon={mMeta.icon}
                        badgeColorClass={mMeta.colorClass}
                      />
                    );
                  })}
                </div>
              </UniversalGroup>
            )}
          </div>
        </SidePanel>
      )}
    </div>
  );
}
