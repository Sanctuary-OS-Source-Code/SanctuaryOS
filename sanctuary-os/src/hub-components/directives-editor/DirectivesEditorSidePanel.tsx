import { useState } from "react";
import {
  SidePanel,
  SidePanelFilterBar,
  CustomDropdown,
  HoverTooltip,
  PanelHeaderGroup,
  PanelHeaderButton,
  LinkAssetSidePanel,
  DashboardStatTile,
  ActionButton,
  ActionPill,
  EmptyState,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import IconPicker from "../../shared-components/IconPicker";
import AssetPreviewSidebar from "../../side-panels/AssetPreviewSidebar";
import MasonPostViewer from "../../side-panels/MasonPostViewer";
import { renderCleanInlineText, LegalDocVersionInfoBlock } from "../../components/ReleaseNotesShowcase";
import {
  UnifiedPostBodyEditor,
  PostAttachmentsManager,
  PostEditorModeTiles,
  AutoResizeTextarea,
} from "../../components/universal/UnifiedPostEditor";
import { CANONICAL_LEGAL_DOCS, LegalDocCategory } from "../../utils/directivesSync";
import { isDesktop } from "../../utils/envUtils";
import { KeeperDocConflictBar } from "../../components/universal/KeeperDocConflictBar";
import {
  RoadmapMilestoneStatus,
  resolveRoadmapSubCardStatus,
  getRoadmapStatusMeta,
  stripDirectiveBuilderComment,
} from "../../utils/directivesBuilderSchema";
import { NEWS_CATEGORIES } from "./directivesEditorConstants";

export function DirectivesEditorSidePanel({
  session,
  t,
  title,
  setTitle,
  category,
  setCategory,
  actionRequired,
  setActionRequired,
  pollData,
  setPollData,
  content,
  setContent,
  imageUrl,
  setImageUrl,
  isSubmitting,
  isSyncing,
  editingPostId,
  editingPost,
  editingRecordKind,
  previewPost,
  setPreviewPost,
  codeSnippet,
  setCodeSnippet,
  showCodeInput,
  setShowCodeInput,
  conflictServerRow,
  setConflictServerRow,
  isConflictSaveBlocked,
  setIsConflictSaveBlocked,
  setIsAssetPanelOpen,
  isAssetPanelOpen,
  setActiveAsset,
  activeAsset,
  isEditorOpen,
  confirmDiscard,
  isActive,
  setIsActive,
  confirmDelete,
  setConfirmDelete,
  editorMode,
  setBuilderSchema,
  builderSchema,
  activeBuilderTabIdx,
  setActiveBuilderTabIdx,
  setSelectedBuilderCardIdx,
  setEditingSubCardIdx,
  editingSubCardIdx,
  isDirty,
  setIsDirty,
  setIconPickerTarget,
  iconPickerTarget,
  baseRevision,
  activeCanonicalSlug,
  activeCanonicalMeta,
  activeDocKey,
  presence,
  editor,
  switchEditorMode,
  handleLinkAsset,
  closeEditor,
  handleDiscardChanges,
  handleImportLocalMdToDraft,
  handlePushActiveLocalMdLive,
  handleLoadLatestFromHub,
  handleOverwriteHubWithMine,
  handleResetBuilderToDefault,
  updateBuilderCard,
  handleAddCardToTab,
  handleMoveCard,
  handleDeleteCard,
  handleAddSubCard,
  updateSubCard,
  handleMoveSubCard,
  handleDeleteSubCard,
  handleSubmit,
  handleDelete,
  activeBuilderTab,
  safeSelectedCardIdx,
  activeBuilderCard,
}: any) {
  const [isCardEditDrawerOpen, setIsCardEditDrawerOpen] = useState(false);
  const [visualCardSearch, setVisualCardSearch] = useState("");

  const filteredVisualCards = (activeBuilderTab?.cards || [])
    .map((card: any, cardIdx: number) => ({ card, cardIdx }))
    .filter(({ card }: { card: any }) => {
      const q = visualCardSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        String(card.title || "").toLowerCase().includes(q) ||
        String(card.overline || "").toLowerCase().includes(q) ||
        String(card.desc || "").toLowerCase().includes(q) ||
        (card.subCards || []).some(
          (sc: any) =>
            String(sc.title || "").toLowerCase().includes(q) ||
            String(sc.desc || "").toLowerCase().includes(q)
        )
      );
    });

  return (
    <>
      {isEditorOpen && (
        <SidePanel
          isOpen={isEditorOpen}
          onClose={closeEditor}
          icon={
            editingRecordKind === "legal"
              ? t("icon_gavel", "gavel")
              : editingRecordKind === "news"
              ? t("icon_newspaper", "newspaper")
              : t("icon_dashboard", "dashboard")
          }
          widthClass="w-[92vw] md:w-[920px]"
          title={
            title ||
            (editingPostId
              ? t("update_transmission", "Update {Dispatch}")
              : t("post_broadcast", "New {Dispatch}"))
          }
          subtitle={
            activeCanonicalMeta
              ? activeCanonicalMeta.file_path
              : editingRecordKind === "legal"
              ? category
              : editingPostId
              ? t("editing_record", "Editing Record")
              : t("composing_broadcast", "Composing Broadcast")
          }
          headerActions={
            <>
              <PanelHeaderGroup>
                {editingPostId &&
                editingRecordKind === "news" &&
                confirmDelete === editingPostId ? (
                  <>
                    <PanelHeaderButton
                      onClick={() => {
                        handleDelete(editingPostId);
                        setConfirmDelete(null);
                        closeEditor();
                      }}
                      tooltip={t("btn_confirm_delete", "Confirm {Delete}")}
                      icon={t("icon_delete_forever", "delete_forever")}
                      variant="danger"
                      className="animate-pulse"
                    />
                    <PanelHeaderButton
                      onClick={() => setConfirmDelete(null)}
                      tooltip={t("cancel", "Cancel")}
                      icon={t("icon_undo", "undo")}
                    />
                  </>
                ) : isDirty && confirmDiscard ? (
                  <PanelHeaderButton
                    onClick={handleDiscardChanges}
                    disabled={isSubmitting}
                    tooltip={t("ui_confirm_discard", "Click again to discard")}
                    icon={t("icon_warning", "warning")}
                    variant="danger"
                    className="animate-pulse"
                  />
                ) : activeCanonicalMeta || editingRecordKind === "legal" ? (
                  <>
                    <PanelHeaderButton
                      onClick={() => handleSubmit(undefined, false)}
                      disabled={isSubmitting || isSyncing || !title}
                      tooltip={
                        isSubmitting
                          ? t("btn_saving", "Saving...")
                          : t("dir_btn_save_sync_staged", "Save Shared Draft")
                      }
                      icon={
                        isSubmitting
                          ? t("icon_sync", "sync")
                          : t("icon_save", "save")
                      }
                      variant={isDirty ? "warning" : "default"}
                      className={isSubmitting ? "animate-pulse" : ""}
                    />
                    <PanelHeaderButton
                      onClick={() => handleSubmit(undefined, true)}
                      disabled={isSubmitting || isSyncing || !title}
                      tooltip={
                        isSubmitting
                          ? t("btn_saving", "Saving...")
                          : t(
                              "dir_btn_publish_live",
                              "Publish Live to {Citizens}"
                            )
                      }
                      icon={
                        isSubmitting
                          ? t("icon_sync", "sync")
                          : t("icon_publish", "publish")
                      }
                      variant={
                        isDirty || Boolean(editingPost?.has_unpublished_changes)
                          ? "warning"
                          : "accent"
                      }
                      className={isSubmitting ? "animate-pulse" : ""}
                    />
                  </>
                ) : (
                  <PanelHeaderButton
                    onClick={() => handleSubmit(undefined, false)}
                    disabled={isSubmitting || isSyncing || !title}
                    tooltip={
                      isSubmitting
                        ? t("btn_saving", "Saving...")
                        : t("save", "Save Changes")
                    }
                    icon={
                      isSubmitting
                        ? t("icon_sync", "sync")
                        : t("icon_send", "send")
                    }
                    variant={isDirty ? "warning" : "accent"}
                    className={isSubmitting ? "animate-pulse" : ""}
                  />
                )}
              </PanelHeaderGroup>

              <PanelHeaderGroup overflow>
                <PanelHeaderButton
                  icon={
                    isActive
                      ? t("icon_cell_tower", "cell_tower")
                      : t("icon_portable_wifi_off", "portable_wifi_off")
                  }
                  variant={isActive ? "success" : "default"}
                  isActive={Boolean(isActive)}
                  tooltip={
                    isActive
                      ? t("status_live", "Live")
                      : t("status_not_live", "Not Live")
                  }
                  onClick={() => {
                    const nextActive = !isActive;
                    setIsActive(nextActive);
                    setBuilderSchema((prev: any) =>
                      prev ? { ...prev, isActive: nextActive } : prev
                    );
                    setIsDirty(true);
                  }}
                />
                {(isDesktop() || import.meta.env.DEV) &&
                  Boolean(editingPost?.local_md_content) && (
                    <PanelHeaderButton
                      onClick={handleImportLocalMdToDraft}
                      disabled={isSubmitting || isSyncing}
                      tooltip={t(
                        "keeper_local_md_import_btn",
                        "Import .md to Draft"
                      )}
                      icon={t("icon_upload_file", "upload_file")}
                      variant={
                        editingPost?.has_local_md_changes ? "warning" : "default"
                      }
                    />
                  )}
                {activeCanonicalMeta && (
                  <PanelHeaderButton
                    onClick={handleResetBuilderToDefault}
                    tooltip={t("dir_builder_btn_reset", "Reset to Default")}
                    icon={t("icon_restart_alt", "restart_alt")}
                  />
                )}
                {isDirty && !confirmDiscard && (
                  <PanelHeaderButton
                    onClick={handleDiscardChanges}
                    disabled={isSubmitting}
                    tooltip={t("ui_btn_discard_edits", "Discard Changes")}
                    icon={t("icon_undo", "undo")}
                    variant="danger"
                  />
                )}
                {editingPostId &&
                  editingRecordKind === "news" &&
                  confirmDelete !== editingPostId && (
                    <PanelHeaderButton
                      onClick={() => setConfirmDelete(editingPostId)}
                      tooltip={t("purge", "{Delete}")}
                      icon={t("icon_delete", "delete")}
                      variant="danger"
                    />
                  )}
              </PanelHeaderGroup>
            </>
          }
        >
          <div
            className={`flex flex-col gap-5 ${
              editorMode === "markdown" ? "flex-1 min-h-0 pb-0" : "shrink-0 pb-8"
            }`}
          >
            <KeeperDocConflictBar
              peerEditors={presence.peersByDocKey[activeDocKey] || []}
              hasLocalMdChanges={Boolean(
                (isDesktop() || import.meta.env.DEV) &&
                  editingPost?.has_local_md_changes
              )}
              localFileName={
                activeCanonicalMeta?.file_path ||
                (editingRecordKind === "legal"
                  ? CANONICAL_LEGAL_DOCS[category as LegalDocCategory]?.file_path
                  : undefined)
              }
              onImportLocalMd={handleImportLocalMdToDraft}
              onPushLocalMdLive={handlePushActiveLocalMdLive}
              isPushingLocalMd={isSubmitting || isSyncing}
              conflictInfo={
                conflictServerRow
                  ? {
                      baseRevision,
                      serverRevision: Number(conflictServerRow.revision || 1),
                      updatedBy: conflictServerRow.updated_by || "Keepers Core",
                      updatedAt:
                        conflictServerRow.updated_at ||
                        conflictServerRow.created_at,
                      serverTitle: conflictServerRow.title,
                      serverMarkdown: stripDirectiveBuilderComment(
                        conflictServerRow.content ||
                          conflictServerRow.message ||
                          ""
                      ),
                      localMarkdown: stripDirectiveBuilderComment(content || ""),
                      isSaveBlocked: isConflictSaveBlocked,
                    }
                  : null
              }
              onLoadLatestFromHub={handleLoadLatestFromHub}
              onOverwriteWithMine={handleOverwriteHubWithMine}
              onDismissConflict={() => {
                setConflictServerRow(null);
                setIsConflictSaveBlocked(false);
              }}
            />

            {editingRecordKind === "legal" && (() => {
              const docVerMatch = (content || "").match(
                /\*\*(Document Version|Version):\*\*\s*([^\n\r|]+)/i
              );
              const docDateMatch = (content || "").match(
                /\*\*(Effective Date|Last Updated|Last Synchronized):\*\*\s*([^\n\r|]+)/i
              );
              const currentDocVer = docVerMatch?.[2]?.trim() || "";
              const currentDocDate = docDateMatch?.[2]?.trim() || "";

              const applyLegalHeaderField = (
                kind: "version" | "date",
                nextVal: string
              ) => {
                let nextMd = String(content || "");
                const cleanVal = nextVal.trim();
                if (kind === "version") {
                  if (/\*\*(?:Document Version|Version):\*\*\s*[^\n\r|]+/i.test(nextMd)) {
                    nextMd = nextMd.replace(
                      /(\*\*(?:Document Version|Version):\*\*\s*)([^\n\r|]+)/i,
                      `$1${cleanVal || "v0.6.0"} `
                    );
                  } else {
                    nextMd = `**Document Version:** ${cleanVal || "v0.6.0"}\n\n${nextMd}`;
                  }
                } else {
                  if (
                    /\*\*(?:Effective Date|Last Updated|Last Synchronized):\*\*\s*[^\n\r|]+/i.test(
                      nextMd
                    )
                  ) {
                    nextMd = nextMd.replace(
                      /(\*\*(?:Effective Date|Last Updated|Last Synchronized):\*\*\s*)([^\n\r|]+)/i,
                      `$1${cleanVal || new Date().toLocaleDateString()} `
                    );
                  } else {
                    nextMd = `**Last Updated:** ${cleanVal || new Date().toLocaleDateString()}\n\n${nextMd}`;
                  }
                }
                setContent(nextMd);
                setIsDirty(true);
                if (editor && editorMode === "wysiwyg") {
                  editor.commands.setContent(nextMd);
                }
              };

              return (
                <UniversalGroup
                  title={t(
                    "legal_doc_version_meta_group",
                    "Document Version & Effective Date"
                  )}
                  icon={t("icon_tag", "tag")}
                  headerAction={
                    <ActionButton
                      variant="glass"
                      icon={t("icon_today", "today")}
                      label={t("keepers_stamp_today_btn", "Set Today's Date")}
                      onClick={() =>
                        applyLegalHeaderField(
                          "date",
                          new Date().toLocaleDateString()
                        )
                      }
                      className="!px-2.5 !py-1 !text-[10px]"
                    />
                  }
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t("release_notes_meta_version", "Version Number")}
                      </label>
                      <input
                        type="text"
                        value={currentDocVer}
                        onChange={(e) =>
                          applyLegalHeaderField("version", e.target.value)
                        }
                        placeholder="v0.6.0"
                        className="w-full glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl px-3.5 py-2 text-xs font-mono font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] ml-1">
                        {t("updated_date", "Last Updated")}
                      </label>
                      <input
                        type="text"
                        value={currentDocDate}
                        onChange={(e) =>
                          applyLegalHeaderField("date", e.target.value)
                        }
                        placeholder={new Date().toLocaleDateString()}
                        className="w-full glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl px-3.5 py-2 text-xs font-mono font-bold text-[var(--text)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  </div>
                </UniversalGroup>
              );
            })()}

            {activeCanonicalMeta && (
              <PostEditorModeTiles
                mode={editorMode}
                onModeChange={(m) => switchEditorMode(m)}
              />
            )}

            {/* =================================================================
                MODE A: 100% FULL-WIDTH SINGLE-COLUMN STACKED VISUAL BUILDER
               ================================================================= */}
            {editorMode === "visual" &&
              builderSchema &&
              activeBuilderTab &&
              activeBuilderCard && (
                <div className="flex flex-col gap-4 animate-in fade-in duration-200 w-full">
                  {/* 1. Directive Tab Selector (mirrors Public View tabs 1:1) */}
                  {builderSchema.tabs.length > 1 && (
                    <SidePanelFilterBar
                      className={
                        builderSchema.tabs.length % 2 === 0
                          ? "md:grid-cols-2 gap-3.5"
                          : "md:grid-cols-3 gap-3.5"
                      }
                    >
                      {builderSchema.tabs.map((tab: any, tIdx: any) => (
                        <DashboardStatTile
                          key={tab.id}
                          variant="filter"
                          icon={tab.icon || t("icon_layers", "layers")}
                          label={`${tab.label} • ${tab.cards.length}`}
                          number={tab.value}
                          colorClass="text-[var(--accent)]"
                          isActive={activeBuilderTabIdx === tIdx}
                          onClick={() => {
                            setActiveBuilderTabIdx(tIdx);
                            setSelectedBuilderCardIdx(0);
                            setEditingSubCardIdx(null);
                            setIsCardEditDrawerOpen(false);
                          }}
                        />
                      ))}
                    </SidePanelFilterBar>
                  )}

                  {/* 2. Search Bar + Add Card Action (mirrors Public View search bar) */}
                  <div className="flex items-center gap-2.5 w-full">
                    <div className="flex-1 min-w-0">
                      <ActionPill
                        searchQuery={visualCardSearch}
                        setSearchQuery={setVisualCardSearch}
                        searchPlaceholder={t("search_sections_placeholder", "Search sections or details...")}
                      />
                    </div>
                    <ActionButton
                      variant="glass"
                      icon={t("icon_add", "add")}
                      onClick={() => {
                        const nextIdx = activeBuilderTab.cards.length;
                        handleAddCardToTab(activeBuilderTabIdx);
                        setSelectedBuilderCardIdx(nextIdx);
                        setEditingSubCardIdx(null);
                        setIsCardEditDrawerOpen(true);
                      }}
                      className="shrink-0"
                    >
                      {t("dir_builder_add_card", "Add Card")}
                    </ActionButton>
                  </div>

                  {/* 3. Layer 1: 2-Column UniversalCard Grid (mirrors Public View cards 1:1) */}
                  {filteredVisualCards.length === 0 ? (
                    <EmptyState
                      icon={t("icon_search", "search")}
                      title={t("no_matches", "No Matches Found")}
                      className="py-10"
                    />
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                      {filteredVisualCards.map(({ card, cardIdx }: { card: any; cardIdx: number }) => {
                        const subCount = (card.subCards || []).length;
                        const statusIcon =
                          activeCanonicalSlug === "phase_roadmap"
                            ? card.status === "completed"
                              ? t("icon_check_circle", "check_circle")
                              : card.status === "in_testing"
                                ? t("icon_science", "science")
                                : t("icon_rocket_launch", "rocket_launch")
                            : card.icon || t("icon_layers", "layers");
                        const statusColorClass =
                          activeCanonicalSlug === "phase_roadmap"
                            ? card.status === "completed"
                              ? "text-[var(--success)]"
                              : card.status === "in_testing"
                                ? "text-[var(--warning)]"
                                : "text-[var(--accent)]"
                            : "text-[var(--accent)]";
                        return (
                          <UniversalCard
                            key={card.id || cardIdx}
                            layout="vertical-compact"
                            icon={card.icon || t("icon_layers", "layers")}
                            title={renderCleanInlineText(card.title || t("untitled", "Untitled"))}
                            subtitle={card.overline || `${t("section", "Section")} ${cardIdx + 1}`}
                            onClick={() => {
                              setSelectedBuilderCardIdx(cardIdx);
                              setEditingSubCardIdx(null);
                              setIsCardEditDrawerOpen(true);
                            }}
                            className="w-full h-full"
                            imageOverlay={
                              card.badge ? (
                                <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 z-30 pointer-events-none">
                                  <span className={VAULT_CHIP_CLASS}>
                                    <span className={`material-symbols-outlined !text-[12px] shrink-0 ${statusColorClass}`}>
                                      {statusIcon}
                                    </span>
                                    <span className="truncate">{card.badge}</span>
                                  </span>
                                </div>
                              ) : undefined
                            }
                            footer={
                              <div className="flex items-center justify-between w-full gap-2">
                                <span className="text-[10px] font-black capitalize tracking-widest opacity-65 text-[var(--subtext)] truncate">
                                  {card.footerMeta ||
                                    `${subCount} ${subCount === 1 ? t("item", "Item") : t("items", "Items")}`}
                                </span>
                                <span className="text-[10px] font-black capitalize tracking-widest text-[var(--text)] opacity-80 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] transition-colors flex items-center gap-1 shrink-0">
                                  <span>{t("edit", "Edit")}</span>
                                  <span className="material-symbols-outlined !text-sm">
                                    {t("icon_arrow_forward", "arrow_forward")}
                                  </span>
                                </span>
                              </div>
                            }
                          >
                            {card.desc && (
                              <p className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-3 m-0">
                                {renderCleanInlineText(card.desc)}
                              </p>
                            )}
                          </UniversalCard>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

            {/* =================================================================
                SHARED METADATA + UNIFIED 3-MODE EDITOR FOR NEWS / LEGAL
               ================================================================= */}
            {!activeCanonicalMeta && (
              <div className="flex flex-col gap-5 w-full">
                <UniversalGroup
                  title={t("metadata", "Metadata")}
                  icon={t("icon_tune", "tune")}
                >
                  <div className="flex flex-col gap-4 w-full">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                        {t("dir_builder_field_title", "Title")}
                      </label>
                      <input
                        value={title}
                        onChange={(e) => {
                          setTitle(e.target.value);
                          setIsDirty(true);
                        }}
                        placeholder={t("post_title_placeholder", "Enter title...")}
                        className="h-11 w-full glass-surface rounded-xl px-4 text-xs font-bold text-[var(--text)] focus:outline-none focus:theme-border-accent"
                      />
                    </div>

                    {editingRecordKind === "legal" && (
                      <LegalDocVersionInfoBlock
                        content={content}
                        updatedAt={
                          editingPost?.updated_at || editingPost?.created_at
                        }
                      />
                    )}

                    {editingRecordKind === "news" && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full">
                        <div className="flex flex-col gap-1.5 flex-1">
                          <label className="text-[9px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest">
                            {t("category", "Category")}
                          </label>
                          <CustomDropdown
                            disableTint={true}
                            searchable={false}
                            value={category}
                            onChange={(v: string[]) => {
                              setCategory(v[0]);
                              setIsDirty(true);
                            }}
                            options={NEWS_CATEGORIES.map((c) => ({
                              id: c,
                              label: c,
                            }))}
                          />
                        </div>
                        <div className="flex flex-col gap-1.5 flex-1">
                          <label className="text-[9px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest">
                            {t("dispatch_meta_action", "Action Required")}
                          </label>
                          <CustomDropdown
                            disableTint={true}
                            searchable={false}
                            value={actionRequired}
                            onChange={(v: string[]) => {
                              setActionRequired(v[0] || "No Action Required");
                              setIsDirty(true);
                            }}
                            options={[
                              {
                                id: "No Action Required",
                                label: t(
                                  "dispatch_action_none",
                                  "No Action Required"
                                ),
                              },
                              {
                                id: "Review Before Updating",
                                label: t(
                                  "dispatch_action_review",
                                  "Review Before Updating"
                                ),
                              },
                              {
                                id: "Update Recommended",
                                label: t(
                                  "dispatch_action_update_rec",
                                  "Update Recommended"
                                ),
                              },
                              {
                                id: "Immediate Action Required",
                                label: t(
                                  "dispatch_action_immediate",
                                  "Immediate Action Required"
                                ),
                              },
                            ]}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </UniversalGroup>

                <UnifiedPostBodyEditor
                  mode={editorMode}
                  onModeChange={(m) => switchEditorMode(m)}
                  content={content}
                  onContentChange={(nextMd) => {
                    setContent(nextMd);
                    setIsDirty(true);
                  }}
                  editor={editor}
                  placeholder={t(
                    "keepers_web_directives_body_ph",
                    "Write or add section boxes to preview how your post will look when published..."
                  )}
                />

                {editingRecordKind === "news" && (
                  <PostAttachmentsManager
                    content={content}
                    onContentChange={(nextMd) => {
                      setContent(nextMd);
                      setIsDirty(true);
                    }}
                    editor={editor}
                    onOpenAssetLinker={() => setIsAssetPanelOpen(true)}
                    imageUrl={imageUrl}
                    onImageUrlChange={(val) => {
                      setImageUrl(val);
                      setIsDirty(true);
                    }}
                    showCodeInput={showCodeInput}
                    onToggleCodeInput={setShowCodeInput}
                    codeSnippet={codeSnippet}
                    onCodeSnippetChange={(val) => {
                      setCodeSnippet(val);
                      setIsDirty(true);
                    }}
                    pollData={pollData}
                    onPollDataChange={(val) => {
                      setPollData(val);
                      setIsDirty(true);
                    }}
                  />
                )}
              </div>
            )}

            {/* =================================================================
                MODE B & C FOR CANONICAL DIRECTIVES (WHEN NOT IN VISUAL BUILDER)
               ================================================================= */}
            {activeCanonicalMeta && editorMode !== "visual" && (
              <UnifiedPostBodyEditor
                mode={editorMode}
                onModeChange={(m) => switchEditorMode(m)}
                content={content}
                onContentChange={(nextMd) => {
                  setContent(nextMd);
                  setIsDirty(true);
                }}
                editor={editor}
                hideModeTiles={true}
              />
            )}
          </div>
        </SidePanel>
      )}

      {/* Layer 2: Stacked Card Editor SidePanel (mirrors Public 2-Layer Detail Drawer) */}
      {isEditorOpen &&
        activeCanonicalMeta &&
        editorMode === "visual" &&
        activeBuilderTab &&
        activeBuilderCard && (
          <SidePanel
            isOpen={isCardEditDrawerOpen}
            onClose={() => {
              setIsCardEditDrawerOpen(false);
              setEditingSubCardIdx(null);
              setIconPickerTarget(null);
            }}
            icon={activeBuilderCard.icon || t("icon_layers", "layers")}
            iconColorClass="text-[var(--accent)]"
            title={
              renderCleanInlineText(activeBuilderCard.title) ||
              t("dir_builder_editing_card", "Editing Card")
            }
            subtitle={
              activeBuilderCard.overline ||
              `${t("dir_builder_editing_card", "Editing Card {0} of {1}")
                .replace("{0}", String(safeSelectedCardIdx + 1))
                .replace("{1}", String(activeBuilderTab.cards.length))}`
            }
            widthClass="w-[92vw] md:w-[820px]"
            backdropZ="z-[50010]"
            panelZ="z-[50011]"
            headerActions={
              <PanelHeaderGroup>
                <PanelHeaderButton
                  icon={t("icon_arrow_upward", "arrow_upward")}
                  tooltip={t("move_up", "Move Up")}
                  disabled={safeSelectedCardIdx === 0}
                  onClick={() => handleMoveCard(activeBuilderTabIdx, safeSelectedCardIdx, -1)}
                />
                <PanelHeaderButton
                  icon={t("icon_arrow_downward", "arrow_downward")}
                  tooltip={t("move_down", "Move Down")}
                  disabled={safeSelectedCardIdx >= activeBuilderTab.cards.length - 1}
                  onClick={() => handleMoveCard(activeBuilderTabIdx, safeSelectedCardIdx, 1)}
                />
                {activeBuilderTab.cards.length > 1 && (
                  <PanelHeaderButton
                    icon={t("icon_delete", "delete")}
                    tooltip={t("dir_builder_delete_card", "Remove Card")}
                    variant="danger"
                    onClick={() => {
                      handleDeleteCard(activeBuilderTabIdx, safeSelectedCardIdx);
                      setIsCardEditDrawerOpen(false);
                    }}
                  />
                )}
              </PanelHeaderGroup>
            }
          >
            <div className="flex flex-col gap-5 pb-12 w-full">
              <UniversalGroup
                title={t("dir_builder_editing_card", "Editing Card {0} of {1}")
                  .replace("{0}", String(safeSelectedCardIdx + 1))
                  .replace("{1}", String(activeBuilderTab.cards.length))}
                icon={t("icon_edit", "edit")}
              >
                <div className="flex flex-col gap-4 w-full">
                  <div className="flex items-end gap-2.5 sm:gap-3 w-full">
                    <div className="relative shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setIconPickerTarget(
                            iconPickerTarget?.type === "card" &&
                              iconPickerTarget.cardIdx === safeSelectedCardIdx
                              ? null
                              : {
                                  type: "card",
                                  tabIdx: activeBuilderTabIdx,
                                  cardIdx: safeSelectedCardIdx,
                                }
                          )
                        }
                        className="h-11 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
                          {activeBuilderCard.icon || t("icon_layers", "layers")}
                        </span>
                        <span className="hidden sm:inline text-[10px] font-black uppercase tracking-wider">
                          {t("visual_editor_icon_btn", "Icon")}
                        </span>
                        <span className="hidden sm:inline material-symbols-outlined !text-[14px] opacity-70">
                          {t("icon_expand_more", "expand_more")}
                        </span>
                        <HoverTooltip title={t("visual_editor_pick_icon", "Pick Icon")} />
                      </button>
                      {iconPickerTarget?.type === "card" &&
                        iconPickerTarget.tabIdx === activeBuilderTabIdx &&
                        iconPickerTarget.cardIdx === safeSelectedCardIdx && (
                          <div className="absolute left-0 top-12 z-[200]">
                            <IconPicker
                              onSelect={(icon) => {
                                updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, { icon });
                                setIconPickerTarget(null);
                              }}
                              onClose={() => setIconPickerTarget(null)}
                            />
                          </div>
                        )}
                    </div>

                    <div className="flex flex-col gap-1 flex-1 min-w-0">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                        {t("dir_builder_field_title", "Card Title")}
                      </label>
                      <input
                        value={activeBuilderCard.title}
                        onChange={(e) =>
                          updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, {
                            title: e.target.value,
                          })
                        }
                        className="h-11 w-full glass-surface rounded-xl px-4 text-xs font-bold text-[var(--text)] focus:outline-none focus:theme-border-accent"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                        {t("dir_builder_field_overline", "Overline / Stage / Phase Label")}
                      </label>
                      <input
                        value={activeBuilderCard.overline}
                        onChange={(e) =>
                          updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, {
                            overline: e.target.value,
                          })
                        }
                        className="h-11 w-full glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] focus:outline-none focus:theme-border-accent"
                      />
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                        {t("dir_builder_field_badge", "Top-Right Status Badge")}
                      </label>
                      {activeCanonicalSlug === "phase_roadmap" ? (
                        <CustomDropdown
                          disableTint={true}
                          value={
                            activeBuilderCard.status === "planned"
                              ? "planned"
                              : activeBuilderCard.status === "completed"
                                ? "completed"
                                : activeBuilderCard.status === "in_testing"
                                  ? "in_testing"
                                  : "in_progress"
                          }
                          options={(
                            ["planned", "in_progress", "in_testing", "completed"] as RoadmapMilestoneStatus[]
                          ).map((st) => {
                            const meta = getRoadmapStatusMeta(st, t);
                            return {
                              id: st,
                              label: meta.label,
                              icon: meta.icon,
                              iconColorClass: meta.colorClass,
                            };
                          })}
                          onChange={(vals: string[]) => {
                            const picked = (vals[0] || "in_progress") as RoadmapMilestoneStatus;
                            const meta = getRoadmapStatusMeta(picked, t);
                            const cardStatusKey =
                              picked === "planned"
                                ? "planned"
                                : picked === "in_progress"
                                  ? "active"
                                  : picked === "in_testing"
                                    ? "in_testing"
                                    : "completed";
                            updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, {
                              status: cardStatusKey,
                              badge: meta.label,
                            });
                          }}
                        />
                      ) : (
                        <input
                          value={activeBuilderCard.badge}
                          onChange={(e) =>
                            updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, {
                              badge: e.target.value,
                            })
                          }
                          className="h-11 w-full glass-surface rounded-xl px-3.5 text-xs font-bold text-[var(--text)] focus:outline-none focus:theme-border-accent"
                        />
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1 w-full">
                    <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                      {t("dir_builder_field_desc", "Full Description (Shows in Drawer)")}
                    </label>
                    <AutoResizeTextarea
                      minRows={3}
                      value={activeBuilderCard.desc}
                      onChange={(e) =>
                        updateBuilderCard(activeBuilderTabIdx, safeSelectedCardIdx, {
                          desc: e.target.value,
                        })
                      }
                      className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-normal text-[var(--text)] leading-relaxed focus:outline-none focus:theme-border-accent"
                    />
                  </div>
                </div>
              </UniversalGroup>

              <UniversalGroup
                title={`${t("dir_builder_subcards_heading", "Expanded Drawer Info Blocks / Milestones")} (${(activeBuilderCard.subCards || []).length})`}
                icon={t("icon_dashboard", "dashboard")}
                headerAction={
                  <button
                    type="button"
                    onClick={() => {
                      const nextSubIdx = (activeBuilderCard.subCards || []).length;
                      handleAddSubCard(activeBuilderTabIdx, safeSelectedCardIdx);
                      setEditingSubCardIdx(nextSubIdx);
                    }}
                    className="h-7 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[10px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1 cursor-pointer transition-all"
                  >
                    <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                      {t("icon_add", "add")}
                    </span>
                    <span>{t("dir_builder_add_subcard", "Add Drawer Item")}</span>
                  </button>
                }
              >
                {(activeBuilderCard.subCards || []).length === 0 ? (
                  <div className="p-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_8%,transparent)] text-center text-xs text-[var(--subtext)] opacity-75">
                    {t(
                      "dir_builder_no_subcards",
                      "No drawer items yet. Click 'Add Drawer Item' to add milestones, features, or steps."
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5 w-full">
                    {(activeBuilderCard.subCards || []).map((sub: any, subIdx: number) => {
                      const isEditingSub = editingSubCardIdx === subIdx;

                      if (!isEditingSub) {
                        return (
                          <div
                            key={sub.id || subIdx}
                            role="button"
                            tabIndex={0}
                            onClick={() => setEditingSubCardIdx(subIdx)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setEditingSubCardIdx(subIdx);
                              }
                            }}
                            className="px-3.5 py-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] flex items-center justify-between gap-2.5 cursor-pointer transition-all"
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <span
                                className={`material-symbols-outlined !text-[16px] shrink-0 ${
                                  activeCanonicalSlug === "phase_roadmap"
                                    ? getRoadmapStatusMeta(resolveRoadmapSubCardStatus(sub), t).colorClass
                                    : "text-[var(--accent)]"
                                }`}
                              >
                                {activeCanonicalSlug === "phase_roadmap"
                                  ? getRoadmapStatusMeta(resolveRoadmapSubCardStatus(sub), t).icon
                                  : sub.icon || t("icon_check_circle", "check_circle")}
                              </span>
                              <div className="flex flex-col min-w-0 flex-1">
                                <span className="text-xs font-bold text-[var(--text)] truncate">
                                  {renderCleanInlineText(
                                    sub.title || t("dir_builder_subcard_title_ph", "Info block title...")
                                  )}
                                </span>
                                {sub.desc && (
                                  <span className="text-[11px] text-[var(--subtext)] opacity-75 truncate">
                                    {renderCleanInlineText(sub.desc)}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div
                              className="flex items-center gap-1 shrink-0"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {activeCanonicalSlug === "phase_roadmap" && (
                                <span className={`${VAULT_CHIP_CLASS} hidden sm:inline-flex mr-1`}>
                                  {getRoadmapStatusMeta(resolveRoadmapSubCardStatus(sub), t).label}
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={subIdx === 0}
                                onClick={() =>
                                  handleMoveSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, -1)
                                }
                                className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_arrow_upward", "arrow_upward")}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={subIdx >= (activeBuilderCard.subCards || []).length - 1}
                                onClick={() =>
                                  handleMoveSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, 1)
                                }
                                className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_arrow_downward", "arrow_downward")}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSubCardIdx(subIdx)}
                                className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] hover:text-[var(--accent)] flex items-center justify-center cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_edit", "edit")}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={sub.id || subIdx}
                          className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_22%,transparent)] flex flex-col gap-3 w-full"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                            <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                              {t("dir_builder_editing_subcard", "Editing Drawer Item {0} of {1}")
                                .replace("{0}", String(subIdx + 1))
                                .replace("{1}", String((activeBuilderCard.subCards || []).length))}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={subIdx === 0}
                                onClick={() => {
                                  handleMoveSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, -1);
                                  setEditingSubCardIdx(subIdx - 1);
                                }}
                                className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_arrow_upward", "arrow_upward")}
                                </span>
                              </button>
                              <button
                                type="button"
                                disabled={subIdx >= (activeBuilderCard.subCards || []).length - 1}
                                onClick={() => {
                                  handleMoveSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, 1);
                                  setEditingSubCardIdx(subIdx + 1);
                                }}
                                className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center disabled:opacity-30 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_arrow_downward", "arrow_downward")}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  handleDeleteSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx);
                                  setEditingSubCardIdx(null);
                                }}
                                className="h-7 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--danger)] text-[10px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_delete", "delete")}
                                </span>
                                <span>{t("purge", "Delete")}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSubCardIdx(null)}
                                className="h-7 px-2.5 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] text-[10px] font-black uppercase tracking-wider flex items-center gap-1 cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[14px]">
                                  {t("icon_check", "check")}
                                </span>
                                <span>{t("dir_builder_done_btn", "Done")}</span>
                              </button>
                            </div>
                          </div>

                          <div className="flex flex-wrap sm:flex-nowrap items-end gap-2.5 w-full">
                            <div className="relative shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setIconPickerTarget(
                                    iconPickerTarget?.type === "subcard" &&
                                      iconPickerTarget.subIdx === subIdx
                                      ? null
                                      : {
                                          type: "subcard",
                                          tabIdx: activeBuilderTabIdx,
                                          cardIdx: safeSelectedCardIdx,
                                          subIdx,
                                        }
                                  )
                                }
                                className="h-10 px-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] text-[var(--text)] flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                              >
                                <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
                                  {sub.icon || t("icon_check_circle", "check_circle")}
                                </span>
                                <span className="material-symbols-outlined !text-[14px] opacity-70">
                                  {t("icon_expand_more", "expand_more")}
                                </span>
                                <HoverTooltip title={t("visual_editor_pick_icon", "Pick Icon")} />
                              </button>
                              {iconPickerTarget?.type === "subcard" &&
                                iconPickerTarget.tabIdx === activeBuilderTabIdx &&
                                iconPickerTarget.cardIdx === safeSelectedCardIdx &&
                                iconPickerTarget.subIdx === subIdx && (
                                  <div className="absolute left-0 top-12 z-[200]">
                                    <IconPicker
                                      onSelect={(icon) => {
                                        updateSubCard(
                                          activeBuilderTabIdx,
                                          safeSelectedCardIdx,
                                          subIdx,
                                          { icon }
                                        );
                                        setIconPickerTarget(null);
                                      }}
                                      onClose={() => setIconPickerTarget(null)}
                                    />
                                  </div>
                                )}
                            </div>

                            <div className="flex flex-col gap-1 flex-1 min-w-0">
                              <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                                {t("dir_builder_field_title", "Title")}
                              </label>
                              <input
                                value={sub.title}
                                onChange={(e) =>
                                  updateSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, {
                                    title: e.target.value,
                                  })
                                }
                                placeholder={t("dir_builder_subcard_title_ph", "Info block title...")}
                                className="w-full h-10 glass-surface rounded-xl px-3.5 py-2 text-xs font-bold text-[var(--text)] focus:outline-none focus:theme-border-accent"
                              />
                            </div>

                            {activeCanonicalSlug === "phase_roadmap" && (
                              <CustomDropdown
                                disableTint={true}
                                iconOnlyTrigger={true}
                                tooltipPrefix={t("status", "Status")}
                                menuMinWidth={260}
                                value={resolveRoadmapSubCardStatus(sub)}
                                options={(
                                  ["planned", "in_progress", "in_testing", "completed"] as RoadmapMilestoneStatus[]
                                ).map((st) => {
                                  const meta = getRoadmapStatusMeta(st, t);
                                  return {
                                    id: st,
                                    label: meta.label,
                                    icon: meta.icon,
                                    iconColorClass: meta.colorClass,
                                  };
                                })}
                                onChange={(vals: string[]) => {
                                  const picked = (vals[0] || "in_progress") as RoadmapMilestoneStatus;
                                  const meta = getRoadmapStatusMeta(picked, t);
                                  updateSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, {
                                    roadmapStatus: picked,
                                    pending: picked === "in_progress" || picked === "planned",
                                    icon: meta.icon,
                                  });
                                }}
                              />
                            )}
                          </div>

                          <div className="flex flex-col gap-1 w-full">
                            <label className="text-[9px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-75">
                              {t("dir_builder_field_desc", "Description")}
                            </label>
                            <AutoResizeTextarea
                              minRows={3}
                              value={sub.desc}
                              onChange={(e) =>
                                updateSubCard(activeBuilderTabIdx, safeSelectedCardIdx, subIdx, {
                                  desc: e.target.value,
                                })
                              }
                              placeholder={t("dir_builder_subcard_desc_ph", "Concise description...")}
                              className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-normal text-[var(--text)] leading-relaxed focus:outline-none focus:theme-border-accent"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </UniversalGroup>
            </div>
          </SidePanel>
        )}

      <LinkAssetSidePanel
        isOpen={isAssetPanelOpen}
        onClose={() => setIsAssetPanelOpen(false)}
        onAssetSelect={handleLinkAsset}
        widthClass="w-[92vw] md:w-[920px]"
        backdropZ="z-[50000]"
        panelZ="z-[50001]"
      />

      {previewPost && (
        <MasonPostViewer
          post={{
            ...previewPost,
            content: previewPost.message || previewPost.content || "",
          }}
          onClose={() => setPreviewPost(null)}
          userId={session?.user?.id || ""}
          onOpenMasonProfile={undefined}
          onAssetClick={(type: string, id: string) =>
            setActiveAsset({ type, id })
          }
        />
      )}

      {activeAsset && (
        <AssetPreviewSidebar
          assetType={activeAsset.type}
          assetId={activeAsset.id}
          onClose={() => setActiveAsset(null)}
        />
      )}
    </>
  );
}
