import React, { useState, useEffect } from "react";
import { supabase } from "../supabase";
import { useLexicon } from "../LexiconContext";
import MarkdownRenderer from "../shared-components/MarkdownRenderer";
import CodeSnippetSidebar from "./CodeSnippetSidebar";
import {
  SidePanel,
  renderTextWithIcons,
  ActionButton,
  PanelHeaderGroup,
  PanelHeaderButton,
  SidePanelHeroCard,
  UniversalGroup,
  DashboardStatTile,
  SidePanelFilterBar,
  StatBox,
  handleOpenUrl,
} from "../shared";
import { StructuredReleaseNotesView } from "../components/release-notes/ReleaseMarkdownViewer";
import { formatStructuredPostForBroadcastProse } from "../components/release-notes/releaseMarkdownParser";
import { extractLinkedAssetsFromMarkdown } from "../components/universal/UnifiedPostEditor";
import FlagContentSidePanel from "./FlagContentSidePanel";
import { VAULT_CHIP_CLASS } from "../shared-components/Cards";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import {
  DispatchMetadataHeader,
  DispatchPollViewer,
  extractDispatchMetadata,
  formatDispatchCategory,
} from "../components/universal/DispatchPollAndMeta";
import {
  copyKeeperTemplateToWayfinderPost,
  parseForwardableCitizenTemplate,
} from "../utils/wayfinderAlertPipeline";
import {
  DmcaNoticeReviewSidePanel,
  fetchDmcaQueueNotices,
  type ResolvedDmcaTargetEntry,
} from "../hub-components/compliance/DmcaOversightQueueSection";
import {
  extractDmcaNoticeRefFromText,
  formatCleanInfractionCardTitle,
} from "./SpokeInfractionDossierSidePanel";

export function humanizeComplianceBroadcastMarkdown(raw: string): string {
  if (!raw) return "";
  let cleaned = raw
    .replace(/\r\n/g, "\n")
    // Strip redundant leading `# Global Alert` / `## Global Alert` wrapper above escalation sections
    .replace(/^#{1,3}\s*Global\s+Alert\s*\n+/i, "")
    // Remove legacy boilerplate navigation sentence that concatenated onto Keeper Directive notes
    .replace(
      /\n*Open\s+\*{0,2}Wayfinder Operations\s*(?:→|->)\s*Command\s*(?:→|->)\s*DMCA\s*&\s*Legal\*{0,2}\s+to complete statutory triage immediately\.?/gi,
      ""
    )
    .replace(/`?COUNTER_NOTICE_PENDING_10_14D`?/g, "Counter-Notice Window (10–14 Business Days)")
    .replace(/`?SPOKE_PENDING_SLA`?/g, "Pending 48h Spoke SLA")
    .replace(/`?HUB_PENDING_TRIAGE`?/g, "Pending Triage")
    .replace(/`?AUTHORITY_HOLD`?/g, "Paused — Authority Verification")
    .replace(/`?VALIDATED_TIER1_HOLD`?/g, "Validated — Soft-Hidden (Tier 5)")
    .replace(/`?VALIDATED_TIER5_HOLD`?/g, "Validated — Soft-Hidden (Tier 5)")
    .replace(/`?VALIDATED_TAKEDOWN`?/g, "Validated — Soft-Hidden (Tier 5)")
    .replace(
      /((?:asset|https?):\/\/[^\s)]+)|`([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`|\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
      (_match, uri, codePrefix, barePrefix) => {
        if (uri) return uri;
        return `#${codePrefix || barePrefix}`;
      }
    );

  // If a human-readable Reported Target is already present, drop raw hex Target Identifiers / Reference lines
  if (/-\s*\*\*Reported Target:\*\*\s*\S+/i.test(cleaned)) {
    cleaned = cleaned.replace(
      /^[ \t]*-\s*\*\*Target (?:Identifiers|Reference):\*\*[^\n]*\n?/gim,
      ""
    );
  }

  // If an older escalation used `### Partner Spoke Compliance Escalation` without any top H2, promote it to H2
  if (
    !/^##\s+/m.test(cleaned) &&
    /^###\s+Partner Spoke Compliance Escalation/im.test(cleaned)
  ) {
    cleaned = cleaned.replace(
      /^###\s+(Partner Spoke Compliance Escalation[^\n]*)/im,
      "## $1"
    );
  }

  // Convert legacy `### Keeper Directive\n<note>` subheading blocks under escalation bullets into a clean bullet card
  if (
    /Partner Spoke Compliance Escalation/i.test(cleaned) &&
    /^###\s+Keeper Directive\s*\n+/im.test(cleaned)
  ) {
    cleaned = cleaned.replace(
      /^###\s+Keeper Directive\s*\n+([^\n#]+)/im,
      (_, note) => `- **Keeper Directive:** ${String(note || "").trim()}`
    );
  }

  return cleaned.trim();
}

export default function MasonPostViewer({
  post,
  onClose,
  onOpenMasonProfile,
  onAssetClick,
  onCopyTemplateToPost,
  userId,
  hideActions,
  backdropZ = "z-[50000]",
  panelZ = "z-[50001]",
}: {
  post: any;
  onClose: () => void;
  onOpenMasonProfile?: (id: string) => void;
  onAssetClick?: (type: string, id: string) => void;
  onCopyTemplateToPost?: (post: any) => void;
  userId: string | null;
  initialFocusCommentId?: string | null;
  hideActions?: boolean;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t, td } = useLexicon();
  const currentView = useStore((state) => state.view);
  const isBanned = localStorage.getItem("sanctuary_blacklisted") === "true";
  const [forceTranslatePost, setForceTranslatePost] = useState(false);
  const [activeCodeSnippet, setActiveCodeSnippet] = useState<string | null>(null);
  const [flagTarget, setFlagTarget] = useState<{
    id: string;
    type: "post" | "comment" | "broadcast";
  } | null>(null);

  const [viewMode, setViewMode] = useState<"ui" | "normal">("ui");
  const userRole = useStore((state) => state.userRole);
  const osRole = useStore((state) => (state as any).osRole);
  const [linkedDmcaNotice, setLinkedDmcaNotice] = useState<any | null>(null);
  const [isLinkedDmcaOpen, setIsLinkedDmcaOpen] = useState(false);
  const [dmcaTargetsMap, setDmcaTargetsMap] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [dmcaGamesMap, setDmcaGamesMap] = useState<Record<string, any>>({});

  const isComplianceStaff =
    ["wayfinder", "oversight", "admin", "keeper"].includes(
      String(userRole || "").toLowerCase()
    ) ||
    ["keeper", "core_dev", "admin"].includes(String(osRole || "").toLowerCase());
  const isKeepersContext = currentView === "KeepersCore";

  const detectedDmcaRef = React.useMemo(
    () =>
      isComplianceStaff && post
        ? extractDmcaNoticeRefFromText(
            post.title,
            post.description,
            post.message,
            post.content
          )
        : null,
    [isComplianceStaff, post]
  );

  const loadLinkedDmcaNotice = React.useCallback(async () => {
    if (!detectedDmcaRef || !isComplianceStaff) {
      setLinkedDmcaNotice(null);
      return;
    }
    try {
      const res = await fetchDmcaQueueNotices({ isKeepersHub: isKeepersContext });
      const tok = detectedDmcaRef.toLowerCase();
      const found =
        (res.notices || []).find((n: any) => {
          const nid = String(n?.id || "").toLowerCase();
          return nid === tok || nid.startsWith(tok);
        }) || null;
      setLinkedDmcaNotice(found);
      setDmcaTargetsMap(res.resolvedTargetsMap || {});
      setDmcaGamesMap(res.gamesMap || {});
    } catch {
      setLinkedDmcaNotice(null);
    }
  }, [detectedDmcaRef, isComplianceStaff, isKeepersContext]);

  useEffect(() => {
    setIsLinkedDmcaOpen(false);
    loadLinkedDmcaNotice();
  }, [loadLinkedDmcaNotice]);

  const showCommLinkImages = useStore((state) => state.showCommLinkImages);
  const [hiddenLinkedAssetIds, setHiddenLinkedAssetIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setViewMode("ui");
  }, [post?.id]);

  useEffect(() => {
    setHiddenLinkedAssetIds(new Set());
    const rawContent = post?.content || "";
    const linked = extractLinkedAssetsFromMarkdown(rawContent);
    if (linked.length === 0) return;

    const modIds = Array.from(new Set(linked.filter((a) => a.type === "mod").map((a) => a.id)));
    const bpIds = Array.from(new Set(linked.filter((a) => a.type === "blueprint").map((a) => a.id)));
    const nexusIds = Array.from(
      new Set(linked.filter((a) => a.type !== "mod" && a.type !== "blueprint").map((a) => a.id))
    );

    let cancelled = false;
    (async () => {
      const hidden = new Set<string>();
      const disallowedStatuses = new Set(["unverified", "under_review", "pending", "rejected", "unknown"]);

      if (modIds.length > 0) {
        const { data, error } = await supabase.from("mods").select("*").in("id", modIds);
        if (!error && data) {
          const foundMap = new Map(data.map((r: any) => [String(r.id), r]));
          for (const id of modIds) {
            const row: any = foundMap.get(String(id));
            if (
              !row ||
              Number(row.compliance_tier || 0) >= 1 ||
              row.has_pending_flag === true ||
              disallowedStatuses.has(String(row.status || "").toLowerCase())
            ) {
              hidden.add(String(id));
            }
          }
        }
      }

      if (bpIds.length > 0) {
        const { data, error } = await supabase.from("blueprints").select("*").in("id", bpIds);
        if (!error && data) {
          const foundMap = new Map(data.map((r: any) => [String(r.id), r]));
          for (const id of bpIds) {
            const row: any = foundMap.get(String(id));
            if (!row || Number(row.compliance_tier || 0) >= 1 || row.has_pending_flag === true) {
              hidden.add(String(id));
            }
          }
        }
      }

      if (nexusIds.length > 0) {
        const { data, error } = await supabase.from("nexus_assets").select("*").in("id", nexusIds);
        if (!error && data) {
          const foundMap = new Map(data.map((r: any) => [String(r.id), r]));
          for (const id of nexusIds) {
            const row: any = foundMap.get(String(id));
            if (!row || row.has_pending_flag === true || row.is_public === false) {
              hidden.add(String(id));
            }
          }
        }
      }

      if (!cancelled && hidden.size > 0) {
        setHiddenLinkedAssetIds(hidden);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [post?.id, post?.content]);

  useEffect(() => {
    const onFlagged = (e: any) => {
      const targetType = String(e?.detail?.targetType || "").toLowerCase();
      const targetId = e?.detail?.targetId;
      if (!targetId) return;
      if ((targetType === "post" || targetType === "broadcast") && String(post?.id) === String(targetId)) {
        onClose();
      } else {
        setHiddenLinkedAssetIds((prev) => {
          if (prev.has(String(targetId))) return prev;
          const next = new Set(prev);
          next.add(String(targetId));
          return next;
        });
      }
    };
    window.addEventListener("sanctuary-content-flagged", onFlagged);
    return () => window.removeEventListener("sanctuary-content-flagged", onFlagged);
  }, [post?.id]);

  if (!post) return null;

  const nonDispatchCategories = ["EULA", "Privacy", "Terms"];
  const isDispatchPost = Boolean(
    (post.mason_id === "system" || post.category || post.target_audience) &&
      !nonDispatchCategories.includes(post.category || "")
  );

  const parsePostContent = (p: any) => {
    let content = p.content || p.message || "";
    let imageUrl = p.image_url || "";
    if (content.startsWith("[IMG:")) {
      const endIdx = content.indexOf("]");
      if (endIdx !== -1) {
        imageUrl = content.substring(5, endIdx);
        content = content.substring(endIdx + 1).trim();
      }
    }
    if (isDispatchPost) {
      const meta = extractDispatchMetadata(p, content);
      content = meta.cleanContent;
    }
    return { content, imageUrl };
  };

  const { content: rawParsedContent, imageUrl } = parsePostContent(post);
  const content = humanizeComplianceBroadcastMarkdown(rawParsedContent);
  const isPostAuthor = Boolean(userId && post.mason_id && userId === post.masons?.profile_id);

  const isSystem = post.mason_id === "system";
  const isOneWaySystemBroadcast = Boolean(
    isSystem ||
      post._sourceTable === "keeper_system_broadcasts" ||
      post._sourceTable === "system_broadcasts"
  );
  const isAlert = Boolean(
    isSystem &&
      (post.category?.toLowerCase().includes("alert") ||
        post.is_pinned === true ||
        String(post.is_pinned).toLowerCase() === "true")
  );
  const { cleanTitle: formattedHeroTitle, windowHint: heroWindowHint } =
    isSystem
      ? formatCleanInfractionCardTitle(post.title)
      : { cleanTitle: String(post.title || ""), windowHint: null };
  const attachedCitizenTemplate = parseForwardableCitizenTemplate(post);
  const canForwardAsWayfinderTemplate = Boolean(
    attachedCitizenTemplate &&
      (onCopyTemplateToPost ||
        (currentView === "Wayfinder" && post._sourceTable === "keeper_system_broadcasts"))
  );
  const triggerForwardTemplate = () => {
    if (onCopyTemplateToPost) {
      onCopyTemplateToPost(post);
      return;
    }
    copyKeeperTemplateToWayfinderPost(post, {
      statusToast: t(
        "wayfinder_template_copied_toast",
        "Alert template copied into a new Spoke {Dispatch} draft."
      ),
    });
    onClose();
  };

  const handleOpenSupportTicket = () => {
    const modalState = useModalStore.getState();
    modalState.setSupportPanelStream("community");
    modalState.setIsSupportPanelOpen(true);
  };

  const authorDisplayName = isSystem
    ? post.masons?.name || t("author_sanctuary_team", "Sanctuary Foundry")
    : post.masons?.name || t("unknown_architect", "Unknown Architect");

  return (
    <>
      <SidePanel
        isOpen={true}
        onClose={onClose}
        title={
          isAlert
            ? t("tile_global_alert", "Global Alert")
            : post.category
              ? t("dispatch_header", "Dispatch")
              : t("comm_link", "Comm-Link")
        }
        icon={isAlert ? t("icon_priority_high", "priority_high") : t("icon_forum", "forum")}
        iconColorClass={isAlert ? "text-[var(--danger)]" : "text-[var(--accent)]"}
        widthClass="w-[94vw] sm:w-[88vw] lg:w-[74vw] xl:w-[64vw] max-w-5xl"
        panelZ={panelZ}
        backdropZ={backdropZ}
        panelClass={isAlert ? "danger-accent-override" : ""}
        subtitle={
          isAlert
            ? t("alert_subtitle", "Critical System Broadcast")
            : post.category
              ? t("dispatch_subtitle", "Official Sanctuary Dispatch")
              : t("transmission_subtitle", "Direct communications and logs from Sanctuary {Masons}")
        }
        headerActions={
          !hideActions ? (
            <>
              <PanelHeaderGroup>
                {linkedDmcaNotice ? (
                  <PanelHeaderButton
                    icon={t("icon_gavel", "gavel")}
                    tooltip={t("review_dmca_notice", "Review DMCA Notice")}
                    variant="accent"
                    onClick={() => setIsLinkedDmcaOpen(true)}
                  />
                ) : canForwardAsWayfinderTemplate ? (
                  <PanelHeaderButton
                    icon={t("icon_forward_to_inbox", "forward_to_inbox")}
                    tooltip={t("copy_template", "Copy Template")}
                    variant="accent"
                    onClick={triggerForwardTemplate}
                  />
                ) : null}
                <PanelHeaderButton
                  icon={t("icon_translate", "translate")}
                  tooltip={t("lex_translate_post", "Translate {Dispatch}")}
                  isActive={forceTranslatePost}
                  onClick={() => setForceTranslatePost((prev) => !prev)}
                />
              </PanelHeaderGroup>
              <PanelHeaderGroup overflow>
                {linkedDmcaNotice && canForwardAsWayfinderTemplate && (
                  <PanelHeaderButton
                    icon={t("icon_forward_to_inbox", "forward_to_inbox")}
                    tooltip={t("copy_template", "Copy Template")}
                    variant="accent"
                    onClick={triggerForwardTemplate}
                  />
                )}
                {!isOneWaySystemBroadcast && post.mason_id !== "system" && (
                  <PanelHeaderButton
                    icon={t("icon_contact_support", "contact_support")}
                    tooltip={t("open_support_ticket_btn", "Open Support Ticket")}
                    onClick={handleOpenSupportTicket}
                  />
                )}
                {post.mason_id !== "system" && onOpenMasonProfile && (
                  <PanelHeaderButton
                    icon={t("icon_person", "person")}
                    tooltip={t("btn_view_profile", "View Profile")}
                    onClick={() => {
                      onOpenMasonProfile(post.mason_id);
                    }}
                  />
                )}
                {post.mason_id !== "system" && post.masons?.patreon_url && (
                  <PanelHeaderButton
                    icon={t("icon_favorite", "favorite")}
                    tooltip={t("btn_patreon", "Patreon")}
                    onClick={() => handleOpenUrl(post.masons.patreon_url)}
                    variant="danger"
                  />
                )}
                {post.mason_id !== "system" && post.masons?.discord_url && (
                  <PanelHeaderButton
                    icon={t("icon_forum", "forum")}
                    tooltip={t("btn_discord", "Discord")}
                    onClick={() => handleOpenUrl(post.masons.discord_url)}
                  />
                )}
                {!isOneWaySystemBroadcast &&
                  (!userId || isBanned ? (
                    <PanelHeaderButton
                      icon={t("icon_flag", "flag")}
                      tooltip={
                        isBanned
                          ? t("alert_comm_banned", "Communications Restricted")
                          : t("alert_guest_mode_uploads", "Authentication Required")
                      }
                      tooltipSubtitle={
                        isBanned
                          ? t("alert_comm_banned_flag_desc", "Your account cannot submit flags.")
                          : t("alert_guest_mode_desc", "Sign in to interact with transmissions.")
                      }
                      disabled={true}
                      variant="danger"
                    />
                  ) : (
                    !isPostAuthor && (
                      <PanelHeaderButton
                        icon={t("icon_flag", "flag")}
                        tooltip={t("feed_btn_flag", "Flag")}
                        onClick={() => setFlagTarget({ id: post.id, type: "post" })}
                        variant="danger"
                      />
                    )
                  ))}
              </PanelHeaderGroup>
            </>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-6 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            title={renderTextWithIcons(
              td
                ? td(formattedHeroTitle || post.title || "", {
                    forceTranslate: forceTranslatePost,
                  })
                : formattedHeroTitle || post.title
            )}
            subtitle={
              isAlert
                ? heroWindowHint
                  ? `${t("tile_global_alert", "Global Alert")} • ${heroWindowHint}`
                  : t("tile_global_alert", "Global Alert")
                : post.category
                  ? formatDispatchCategory(post.category, t)
                  : t("comm_link", "Comm-Link")
            }
            label={new Date(post.created_at).toLocaleDateString()}
            icon={isAlert ? t("icon_priority_high", "priority_high") : t("icon_forum", "forum")}
            variant={isAlert ? "danger" : "accent"}
            badges={[
              {
                icon: isSystem
                  ? t("icon_verified", "verified")
                  : t("icon_person", "person"),
                label: authorDisplayName,
                colorClass: isAlert
                  ? "text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_35%,transparent)]"
                  : "text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_35%,transparent)]",
              },
            ]}
          >
            <div className="flex flex-col gap-4 w-full">
              {showCommLinkImages !== false && imageUrl && (
                <div className="w-full h-52 sm:h-64 rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--text)_10%,transparent)] relative">
                  <img
                    src={imageUrl}
                    className="w-full h-full object-cover object-center"
                    alt={t("auto_post_cover", "Post Cover")}
                  />
                </div>
              )}

              {isDispatchPost ? (
                <DispatchMetadataHeader post={post} />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 w-full">
                  <StatBox
                    className="w-full"
                    icon={t("icon_person", "person")}
                    iconColorClass="text-[var(--accent)]"
                    label={t("author", "Author")}
                    value={authorDisplayName}
                    onClick={
                      post.mason_id !== "system" && onOpenMasonProfile
                        ? () => {
                            onOpenMasonProfile(post.mason_id);
                          }
                        : undefined
                    }
                  />
                  <StatBox
                    className="w-full"
                    icon={t("icon_calendar_today", "calendar_today")}
                    iconColorClass="text-[var(--accent)]"
                    label={t("date", "Date")}
                    value={new Date(post.created_at).toLocaleDateString()}
                  />
                  <StatBox
                    className="w-full"
                    icon={t("icon_forum", "forum")}
                    iconColorClass="text-[var(--accent)]"
                    label={t("category", "Category")}
                    value={
                      post.category
                        ? formatDispatchCategory(post.category, t)
                        : t("comm_link", "Comm-Link")
                    }
                  />
                </div>
              )}

              {linkedDmcaNotice && (
                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--warning)_32%,transparent)] bg-[color-mix(in_srgb,var(--warning)_6%,transparent)] flex flex-col gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="material-symbols-outlined !text-[18px] text-[var(--warning)] shrink-0 mt-0.5">
                      {t("icon_gavel", "gavel")}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <span className="text-xs font-black text-[var(--text)]">
                        {`${t("dmca_admin_panel_title", "DMCA & Legal Notice")} #${String(
                          linkedDmcaNotice.id
                        ).slice(0, 8)}`}
                      </span>
                      <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                        {t(
                          "spoke_open_linked_dmca_sub",
                          "Open statutory notice dossier to execute takedown, hold, restoration, or rejection"
                        )}
                      </span>
                    </div>
                  </div>
                  <ActionButton
                    variant="accent"
                    icon={t("icon_gavel", "gavel")}
                    label={t("review_dmca_notice", "Review DMCA Notice")}
                    className="w-full justify-center"
                    onClick={() => setIsLinkedDmcaOpen(true)}
                  />
                </div>
              )}

              {canForwardAsWayfinderTemplate && (
                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_28%,transparent)] flex flex-col gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                      {t("icon_forward_to_inbox", "forward_to_inbox")}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <span className="text-xs font-black text-[var(--text)]">
                        {t("wayfinder_forward_template_title", "Forward or Adapt for Spoke {Citizens}")}
                      </span>
                      <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                        {t(
                          "wayfinder_forward_template_desc",
                          "Clean {Citizen}-ready template attached by Keepers Core — one-click copy into a new Spoke {Dispatch} to publish as-is with zero edits or customize first."
                        )}
                      </span>
                    </div>
                  </div>
                  <ActionButton
                    variant="accent"
                    icon={t("icon_forward_to_inbox", "forward_to_inbox")}
                    label={t("copy_template", "Copy Template")}
                    className="w-full justify-center"
                    onClick={triggerForwardTemplate}
                  />
                </div>
              )}
            </div>
          </SidePanelHeroCard>

          <SidePanelFilterBar className="grid-cols-2 gap-4">
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_dashboard", "dashboard")}
              label={t("btn_view", "View")}
              number={t("tab_visual", "Visual")}
              colorClass={isAlert ? "text-[var(--danger)]" : "text-[var(--accent)]"}
              isActive={viewMode === "ui"}
              onClick={() => setViewMode("ui")}
            />
            <DashboardStatTile
              variant="filter"
              className="!w-full"
              icon={t("icon_menu_book", "menu_book")}
              label={t("btn_view", "View")}
              number={t("btn_post", "Post")}
              colorClass={isAlert ? "text-[var(--danger)]" : "text-[var(--accent)]"}
              isActive={viewMode === "normal"}
              onClick={() => setViewMode("normal")}
            />
          </SidePanelFilterBar>

          {/* Post Content */}
          {viewMode === "ui" ? (
            <div className="flex flex-col gap-5 min-w-0">
              <StructuredReleaseNotesView
                content={content}
                forceTranslate={forceTranslatePost}
                hideImages={showCommLinkImages === false}
              />

              {(() => {
                const linkedAssets = extractLinkedAssetsFromMarkdown(content).filter(
                  (asset) => !hiddenLinkedAssetIds.has(String(asset.id))
                );
                if (linkedAssets.length === 0 && !post.code_snippet && !post.poll_data) {
                  return null;
                }
                return (
                  <div className="flex flex-col gap-4 min-w-0">
                    {linkedAssets.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                        {linkedAssets.map((asset) => {
                          const assetIcon =
                            asset.type === "mod"
                              ? t("icon_inventory_2", "inventory_2")
                              : asset.type === "blueprint"
                                ? t("icon_architecture", "architecture")
                                : asset.type === "theme" || asset.type === "chameleon"
                                  ? t("icon_palette", "palette")
                                  : asset.type === "lexicon"
                                    ? t("icon_translate", "translate")
                                    : asset.type === "workbench_template"
                                      ? t("icon_description", "description")
                                      : t("icon_engineering", "engineering");
                          return (
                            <div
                              key={`${asset.type}-${asset.id}`}
                              onClick={() => onAssetClick?.(asset.type, asset.id)}
                              className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--accent)] transition-all group"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center text-[var(--accent)] shrink-0">
                                  <span className="material-symbols-outlined !text-[20px]">
                                    {assetIcon}
                                  </span>
                                </div>
                                <div className="flex flex-col min-w-0 gap-1">
                                  <span className="text-xs sm:text-sm font-bold text-[var(--text)] group-hover:text-[var(--accent)] transition-colors truncate">
                                    {asset.label}
                                  </span>
                                  <span className={`${VAULT_CHIP_CLASS} w-fit`}>
                                    <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                                      {assetIcon}
                                    </span>
                                    {asset.type}
                                  </span>
                                </div>
                              </div>
                              <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors shrink-0">
                                {t("icon_open_in_new", "open_in_new")}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {post.code_snippet && (
                      <button
                        type="button"
                        onClick={() => setActiveCodeSnippet(post.code_snippet)}
                        className="w-full text-left glass-panel rounded-2xl p-4 flex items-center justify-between gap-4 hover:border-[var(--accent)] transition-all cursor-pointer group"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center shrink-0">
                            <span className="material-symbols-outlined !text-[20px]">
                              {t("icon_data_object", "data_object")}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <h4 className="text-xs font-black uppercase tracking-wider text-[var(--text)] group-hover:text-[var(--accent)] transition-colors truncate m-0">
                              {t("code_snippet", "Code Snippet")}
                            </h4>
                            <p className="text-[11px] font-medium text-[var(--subtext)] truncate m-0">
                              {t("code_desc", "View attached code")}
                            </p>
                          </div>
                        </div>
                        <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_visibility", "visibility")}
                          </span>
                          <span>{t("show_code", "Show Code")}</span>
                        </span>
                      </button>
                    )}

                    {post.poll_data && <DispatchPollViewer post={post} userId={userId} />}
                  </div>
                );
              })()}
            </div>
          ) : (
            <UniversalGroup
              title={
                isAlert
                  ? t("tile_global_alert", "Global Alert")
                  : post.category
                    ? formatDispatchCategory(post.category, t)
                    : t("comm_link", "Comm-Link")
              }
              icon={
                isAlert ? t("icon_priority_high", "priority_high") : t("icon_menu_book", "menu_book")
              }
            >
              <div className="flex flex-col gap-5 min-w-0">
                <div className="glass-surface rounded-2xl p-5 sm:p-6 markdown-body text-[var(--text)] opacity-95 leading-relaxed text-sm border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                  <MarkdownRenderer
                    content={formatStructuredPostForBroadcastProse(content)}
                    isAlert={isAlert}
                    forceTranslate={forceTranslatePost}
                    hideImages={showCommLinkImages === false}
                    onAssetClick={(type: string, id: string) => {
                      onAssetClick?.(type, id);
                    }}
                  />
                </div>

                {(() => {
                  const linkedAssets = extractLinkedAssetsFromMarkdown(content).filter(
                    (asset) => !hiddenLinkedAssetIds.has(String(asset.id))
                  );
                  if (linkedAssets.length === 0) return null;
                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                      {linkedAssets.map((asset) => {
                        const assetIcon =
                          asset.type === "mod"
                            ? t("icon_inventory_2", "inventory_2")
                            : asset.type === "blueprint"
                              ? t("icon_architecture", "architecture")
                              : asset.type === "theme" || asset.type === "chameleon"
                                ? t("icon_palette", "palette")
                                : asset.type === "lexicon"
                                  ? t("icon_translate", "translate")
                                  : asset.type === "workbench_template"
                                    ? t("icon_description", "description")
                                    : t("icon_engineering", "engineering");
                        return (
                          <div
                            key={`${asset.type}-${asset.id}`}
                            onClick={() => onAssetClick?.(asset.type, asset.id)}
                            className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-3 cursor-pointer hover:border-[var(--accent)] transition-all group"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center text-[var(--accent)] shrink-0">
                                <span className="material-symbols-outlined !text-[20px]">
                                  {assetIcon}
                                </span>
                              </div>
                              <div className="flex flex-col min-w-0 gap-1">
                                <span className="text-xs sm:text-sm font-bold text-[var(--text)] group-hover:text-[var(--accent)] transition-colors truncate">
                                  {asset.label}
                                </span>
                                <span className={`${VAULT_CHIP_CLASS} w-fit`}>
                                  <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                                    {assetIcon}
                                  </span>
                                  {asset.type}
                                </span>
                              </div>
                            </div>
                            <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] group-hover:text-[var(--accent)] transition-colors shrink-0">
                              {t("icon_open_in_new", "open_in_new")}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}

                {post.code_snippet && (
                  <button
                    type="button"
                    onClick={() => setActiveCodeSnippet(post.code_snippet)}
                    className="w-full text-left glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-4 hover:border-[var(--accent)] transition-all cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--accent)] flex items-center justify-center shrink-0">
                        <span className="material-symbols-outlined !text-[20px]">
                          {t("icon_data_object", "data_object")}
                        </span>
                      </div>
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <h4 className="text-xs font-black uppercase tracking-wider text-[var(--text)] group-hover:text-[var(--accent)] transition-colors truncate m-0">
                          {t("code_snippet", "Code Snippet")}
                        </h4>
                        <p className="text-[11px] font-medium text-[var(--subtext)] truncate m-0">
                          {t("code_desc", "View attached code")}
                        </p>
                      </div>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_visibility", "visibility")}
                      </span>
                      <span>{t("show_code", "Show Code")}</span>
                    </span>
                  </button>
                )}

                {post.poll_data && <DispatchPollViewer post={post} userId={userId} />}
              </div>
            </UniversalGroup>
          )}

          {attachedCitizenTemplate && (
            <UniversalGroup
              title={t(
                "attached_citizen_template_preview_title",
                "Attached {Citizen} {Dispatch} Template"
              )}
              icon={t("icon_forward_to_inbox", "forward_to_inbox")}
            >
              <div className="glass-surface rounded-2xl p-4 sm:p-5 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] flex flex-col gap-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-col gap-1 min-w-0">
                    <span className="text-sm font-black text-[var(--text)] break-words">
                      {attachedCitizenTemplate.title}
                    </span>
                    {attachedCitizenTemplate.description && (
                      <span className="text-xs text-[var(--subtext)] leading-relaxed">
                        {attachedCitizenTemplate.description}
                      </span>
                    )}
                  </div>
                  <div className="ml-auto flex items-center gap-1.5 shrink-0">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {t("icon_category", "category")}
                      </span>
                      <span>
                        {formatDispatchCategory(attachedCitizenTemplate.category, t)}
                      </span>
                    </span>
                    {attachedCitizenTemplate.is_urgent && (
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                          {t("icon_priority_high", "priority_high")}
                        </span>
                        <span className="text-[var(--danger)]">
                          {t("urgent_alert", "Urgent Alert")}
                        </span>
                      </span>
                    )}
                  </div>
                </div>

                <div className="glass-panel rounded-2xl p-4 markdown-body text-[var(--text)] opacity-95 leading-relaxed text-xs sm:text-sm">
                  <MarkdownRenderer
                    content={formatStructuredPostForBroadcastProse(attachedCitizenTemplate.content)}
                    forceTranslate={forceTranslatePost}
                    hideImages={showCommLinkImages === false}
                  />
                </div>

                {canForwardAsWayfinderTemplate && (
                  <ActionButton
                    variant="accent"
                    icon={t("icon_forward_to_inbox", "forward_to_inbox")}
                    label={t("copy_template", "Copy Template")}
                    className="w-full justify-center"
                    onClick={triggerForwardTemplate}
                  />
                )}
              </div>
            </UniversalGroup>
          )}

          {/* Tier-0-Guarded Support Ticket Pathway (Replaces Open-Forum Replies) */}
          {!hideActions && !isOneWaySystemBroadcast && post.mason_id !== "system" && (
            <UniversalGroup
              title={t("post_creator_support_group_title", "{Mason} Support & Bug Reports")}
              icon={t("icon_contact_support", "contact_support")}
              headerAction={
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                    {t("icon_verified_user", "verified_user")}
                  </span>
                  <span>{t("tier0_guarded_badge", "Tier 0 Guarded")}</span>
                </span>
              }
            >
              <div className="flex flex-col gap-3.5 p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center text-[var(--accent)] shrink-0 mt-0.5">
                    <span className="material-symbols-outlined !text-[18px]">
                      {t("icon_confirmation_number", "confirmation_number")}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1 min-w-0 flex-1">
                    <span className="text-xs font-black tracking-wide text-[var(--text)]">
                      {t(
                        "post_creator_support_card_title",
                        "Need Assistance or Found a {Mod} Issue?"
                      )}
                    </span>
                    <p className="text-xs text-[var(--subtext)] leading-relaxed m-0">
                      {t(
                        "post_creator_support_card_desc",
                        "Public comment walls are disabled across Sanctuary OS. Submit a structured Support Ticket linked to an approved Tier 0 {Mod} to reach the {Mason} privately with clean diagnostic telemetry."
                      )}
                    </p>
                  </div>
                </div>
                <ActionButton
                  variant="accent"
                  icon={t("icon_confirmation_number", "confirmation_number")}
                  label={t("open_support_ticket_btn", "Open Support Ticket")}
                  className="w-full justify-center"
                  onClick={handleOpenSupportTicket}
                />
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      {flagTarget && userId && (
        <FlagContentSidePanel
          isOpen={!!flagTarget}
          onClose={() => setFlagTarget(null)}
          targetId={flagTarget.id}
          targetType={flagTarget.type}
          userId={userId}
        />
      )}

      {activeCodeSnippet && (
        <CodeSnippetSidebar code={activeCodeSnippet} onClose={() => setActiveCodeSnippet(null)} />
      )}

      <DmcaNoticeReviewSidePanel
        notice={linkedDmcaNotice}
        isOpen={Boolean(isLinkedDmcaOpen && linkedDmcaNotice)}
        onClose={() => setIsLinkedDmcaOpen(false)}
        resolvedTargetsMap={dmcaTargetsMap}
        gamesMap={dmcaGamesMap}
        isKeepersView={isKeepersContext}
        backdropZ="z-[100080]"
        panelZ="z-[100081]"
        onRefresh={loadLinkedDmcaNotice}
        onTriageCompleted={() => {
          setIsLinkedDmcaOpen(false);
          loadLinkedDmcaNotice();
        }}
      />
    </>
  );
}
