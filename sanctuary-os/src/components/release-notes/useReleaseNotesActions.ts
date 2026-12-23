import React from "react";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import { getSafeEditorMarkdown } from "../../shared-components/stringUtils";
import {
  writeLocalDirectiveFile,
  markLocalDocSyncedHash,
  LocalDocSlug,
} from "../../utils/directivesSync";
import { isDesktop } from "../../utils/envUtils";
import {
  PUBLIC_CHANGELOG_BROADCAST_CATEGORY,
  DEV_CHANGELOG_BROADCAST_CATEGORY,
  PUBLIC_ARCHIVE_BROADCAST_CATEGORY,
  DEV_ARCHIVE_BROADCAST_CATEGORY,
  KeepersReleasePostRecord,
  KeepersReleaseArchiveEntry,
} from "./releaseMarkdownParser";
import {
  parseSeedCommunityBlog,
  formatReleasePostToMarkdownFile,
  serializeReleasePostMessage,
  deserializeReleasePostRow,
  normalizeReleaseVersionKey,
  extractChangelogForVersion,
} from "./releasePostSerializers";
import { ReleaseDocSlotKey } from "./releaseNotesShowcaseTypes";

export function useReleaseNotesActions({
  t,
  setWayfinderDrafts,
  resolvedKeeperName,
  defaultPublicPost,
  defaultDevPost,
  workingPublicPost,
  setWorkingPublicPost,
  publishedPublicPost,
  setPublishedPublicPost,
  workingDevPost,
  setWorkingDevPost,
  publishedDevPost,
  setPublishedDevPost,
  workingStableChangelog,
  setWorkingStableChangelog,
  publishedStableChangelog,
  setPublishedStableChangelog,
  workingDevChangelog,
  setWorkingDevChangelog,
  publishedDevChangelog,
  setPublishedDevChangelog,
  stableChangelogRowId,
  setStableChangelogRowId,
  devChangelogRowId,
  setDevChangelogRowId,
  setIsEditorOpen,
  editorMode,
  editorChannel,
  editorDocType,
  setDraftTitle,
  draftTitle,
  setDraftSummary,
  draftSummary,
  setDraftVersion,
  draftVersion,
  setDraftReleaseDate,
  draftReleaseDate,
  setDraftPlatform,
  draftPlatform,
  draftImageUrl,
  draftCodeSnippet,
  draftPollData,
  setDraftBody,
  draftBody,
  setIsAssetPanelOpen,
  setIsSaving,
  setIsPublishing,
  setIsSyncing,
  setRevisionsBySlot,
  localMdBySlot,
  setLocalMdBySlot,
  baseRevision,
  setBaseRevision,
  setIsDirty,
  setConflictServerInfo,
  pendingPublishRef,
  getReleaseDocKey,
  getScopedReleaseDraftKey,
  updateTimeoutRef,
  tiptapEditorRef,
  setEditorSyncSeq,
  persistReleaseStateCache,
  activePresence,
  loadPostsAndReleases,
  populateDraftForChannel,
}: any) {
  const handleImportLocalReleaseMd = () => {
    const slotKey: ReleaseDocSlotKey = `${editorChannel}:${editorDocType}` as ReleaseDocSlotKey;
    const localInfo = localMdBySlot[slotKey];
    if (!localInfo?.localContent || !localInfo.localContent.trim()) return;

    if (editorDocType === "changelog") {
      const nextBody = localInfo.localContent.trim();
      setDraftBody(nextBody);
      setEditorSyncSeq((n: any) => n + 1);
    } else {
      const parsed = parseSeedCommunityBlog(localInfo.localContent);
      if (parsed.mainTitle) setDraftTitle(parsed.mainTitle);
      if (parsed.summary) setDraftSummary(parsed.summary);
      if (parsed.version) setDraftVersion(parsed.version);
      if (parsed.releaseDate) setDraftReleaseDate(parsed.releaseDate);
      if (parsed.platform) setDraftPlatform(parsed.platform);
      const nextBody = (parsed.cleanBody || localInfo.localContent).trim();
      setDraftBody(nextBody);
      setEditorSyncSeq((n: any) => n + 1);
    }
    setIsDirty(true);
    useStore
      .getState()
      .pushStatus(
        t(
          "keeper_toast_imported_md",
          "Imported local .md into your draft — review and Save or Publish when ready."
        ),
        "info"
      );
  };

  const buildReleasePostFromLocalMd = (
    channel: "stable" | "dev",
    rawMd: string
  ): KeepersReleasePostRecord => {
    const base = channel === "dev" ? workingDevPost : workingPublicPost;
    const parsed = parseSeedCommunityBlog(rawMd);
    return {
      ...base,
      title: parsed.mainTitle || base.title,
      summary: parsed.summary || base.summary,
      version: (parsed.version || base.version).replace(/^v/i, "").trim(),
      releaseDate: parsed.releaseDate || base.releaseDate,
      platform: parsed.platform || base.platform,
      body: (parsed.cleanBody || rawMd).trim(),
    };
  };

  const handlePushLocalChannelMdLive = async (
    channel: "stable" | "dev",
    e?: React.MouseEvent
  ): Promise<boolean> => {
    if (e) e.stopPropagation();
    const postSlot = localMdBySlot[`${channel}:post` as ReleaseDocSlotKey];
    const clSlot = localMdBySlot[`${channel}:changelog` as ReleaseDocSlotKey];

    const nextPost =
      postSlot?.hasLocalChanges && postSlot.localContent.trim()
        ? buildReleasePostFromLocalMd(channel, postSlot.localContent)
        : channel === "dev"
          ? workingDevPost
          : workingPublicPost;

    const nextCl =
      clSlot?.hasLocalChanges && clSlot.localContent.trim()
        ? clSlot.localContent.trim()
        : channel === "dev"
          ? workingDevChangelog
          : workingStableChangelog;

    if (channel === "dev") {
      setWorkingDevPost(nextPost);
      setWorkingDevChangelog(nextCl);
    } else {
      setWorkingPublicPost(nextPost);
      setWorkingStableChangelog(nextCl);
    }

    const postDraftKey = getScopedReleaseDraftKey(channel, "post");
    const clDraftKey = getScopedReleaseDraftKey(channel, "changelog");
    setWayfinderDrafts((prev: any) => {
      const next = { ...prev };
      delete next[postDraftKey];
      delete next[clDraftKey];
      return next;
    });

    const ok = await handlePublishChannel(channel, undefined, nextPost, nextCl);

    if (ok && editorChannel === channel) {
      if (editorDocType === "changelog") {
        setDraftBody(nextCl);
      } else {
        setDraftTitle(nextPost.title);
        setDraftSummary(nextPost.summary);
        setDraftVersion(nextPost.version);
        setDraftReleaseDate(nextPost.releaseDate);
        setDraftPlatform(nextPost.platform);
        setDraftBody(nextPost.body);
      }
      setEditorSyncSeq((n: any) => n + 1);
      setIsDirty(false);
    }
    return ok;
  };

  const handlePushLocalReleaseMdLive = async () => {
    const ok = await handlePushLocalChannelMdLive(editorChannel);
    if (ok) {
      setIsEditorOpen(false);
    }
  };

  const handleLoadLatestReleaseFromHub = async () => {
    const draftKey = getScopedReleaseDraftKey(editorChannel, editorDocType);
    setWayfinderDrafts((prev: any) => {
      if (!prev[draftKey]) return prev;
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });
    setConflictServerInfo(null);
    setIsDirty(false);
    await loadPostsAndReleases(false, "hub_only");
    setTimeout(() => {
      populateDraftForChannel(editorChannel, editorDocType);
    }, 50);
    useStore
      .getState()
      .pushStatus(
        t(
          "keeper_toast_loaded_latest_hub",
          "Loaded latest version from Keepers Core."
        ),
        "info"
      );
  };

  const handleLinkAsset = (asset: any) => {
    const linkStr = `asset://${asset.type}/${asset.id}`;
    const typeKey = `masonhub_asset_type_${asset.type}`;
    const translatedType =
      t(typeKey) !== typeKey
        ? t(typeKey)
        : asset.type === "mod"
          ? "Artifact"
          : asset.type === "blueprint"
            ? "Blueprint"
            : asset.type === "chameleon"
              ? "Theme"
              : "Lexicon";
    const text = `${translatedType}: ${asset.name}`;

    const activeEditor = tiptapEditorRef.current;
    if (activeEditor) {
      activeEditor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text,
          marks: [{ type: "link", attrs: { href: linkStr } }],
        })
        .insertContent(" ")
        .run();
    }
    setIsAssetPanelOpen(false);
  };

  const upsertReleaseArchiveSnapshot = async (
    channel: "stable" | "dev",
    postRecord: KeepersReleasePostRecord,
    changelogMd: string,
    nowIso: string
  ) => {
    const verKey = normalizeReleaseVersionKey(postRecord?.version);
    if (!verKey || (!postRecord?.body?.trim() && !changelogMd?.trim())) return;

    const isDev = channel === "dev";
    const archiveCat = isDev
      ? DEV_ARCHIVE_BROADCAST_CATEGORY
      : PUBLIC_ARCHIVE_BROADCAST_CATEGORY;
    const versionChangelog =
      (postRecord.archivedChangelog && postRecord.archivedChangelog.trim()) ||
      extractChangelogForVersion(changelogMd, postRecord.version);

    const archivedRecord: KeepersReleasePostRecord = {
      ...postRecord,
      version: postRecord.version.replace(/^v/i, "").trim(),
      archivedChangelog: versionChangelog,
    };
    const serializedArchiveMsg = serializeReleasePostMessage(archivedRecord);
    const fallbackPost = isDev ? defaultDevPost : defaultPublicPost;

    try {
      const { data: existingArchiveRows } = await supabaseAuth
        .from("keeper_system_broadcasts")
        .select("id, title, description, message, published_title, published_description, published_message, revision")
        .eq("category", archiveCat)
        .order("updated_at", { ascending: false })
        .limit(60);

      const matchingRow = (existingArchiveRows || []).find((r: any) => {
        const parsed = deserializeReleasePostRow(r, fallbackPost, true);
        return normalizeReleaseVersionKey(parsed.version) === verKey;
      });

      if (matchingRow?.id) {
        await supabaseAuth
          .from("keeper_system_broadcasts")
          .update({
            title: archivedRecord.title,
            description: archivedRecord.summary || null,
            message: serializedArchiveMsg,
            published_title: archivedRecord.title,
            published_description: archivedRecord.summary || null,
            published_message: serializedArchiveMsg,
            published_at: nowIso,
            updated_at: nowIso,
            updated_by: resolvedKeeperName,
            revision: Number(matchingRow.revision || 1) + 1,
          })
          .eq("id", matchingRow.id);
      } else {
        await supabaseAuth.from("keeper_system_broadcasts").insert({
          title: archivedRecord.title,
          description: archivedRecord.summary || null,
          category: archiveCat,
          target_audience: isDev ? "Dev" : "Public",
          message: serializedArchiveMsg,
          published_title: archivedRecord.title,
          published_description: archivedRecord.summary || null,
          published_message: serializedArchiveMsg,
          published_at: nowIso,
          updated_at: nowIso,
          updated_by: resolvedKeeperName,
          revision: 1,
          is_active: false,
          is_pinned: "false",
        });
      }
    } catch {
      // Non-fatal archive failure must not block primary release publish
    }
  };

  const incrementReleaseVersion = (rawVer: string, isDev: boolean): string => {
    const clean = String(rawVer || "").replace(/^v/i, "").trim();
    const trailingNum = clean.match(/^(.*?)(\d+)$/);
    if (trailingNum) {
      return `${trailingNum[1]}${Number(trailingNum[2]) + 1}`;
    }
    return isDev ? `${clean || "0.6.0"}-Dev.2` : `${clean || "0.6.0"}.1`;
  };

  const handleStartNewVersionDraft = async () => {
    const isDev = editorChannel === "dev";
    const nowIso = new Date().toISOString();
    const prevPublished = isDev ? publishedDevPost : publishedPublicPost;
    const prevPublishedCl = isDev ? publishedDevChangelog : publishedStableChangelog;
    const currentDraftPost: KeepersReleasePostRecord = {
      id: null,
      title: draftTitle.trim() || prevPublished.title,
      summary: draftSummary.trim(),
      version: draftVersion.trim().replace(/^v/i, ""),
      releaseDate: draftReleaseDate.trim(),
      platform: draftPlatform.trim() || prevPublished.platform,
      imageUrl: draftImageUrl.trim(),
      codeSnippet: draftCodeSnippet.trim(),
      pollData: draftPollData || null,
      body: draftBody.trim(),
    };

    await upsertReleaseArchiveSnapshot(editorChannel, prevPublished, prevPublishedCl, nowIso);
    if (
      normalizeReleaseVersionKey(currentDraftPost.version) &&
      normalizeReleaseVersionKey(currentDraftPost.version) !==
        normalizeReleaseVersionKey(prevPublished.version)
    ) {
      await upsertReleaseArchiveSnapshot(
        editorChannel,
        currentDraftPost,
        isDev ? workingDevChangelog : workingStableChangelog,
        nowIso
      );
    }

    const nextVer = incrementReleaseVersion(
      draftVersion || prevPublished.version,
      isDev
    );
    const todayFormatted = new Date().toLocaleDateString("en-US", {
      month: "2-digit",
      day: "2-digit",
      year: "numeric",
    });

    setDraftVersion(nextVer);
    setDraftReleaseDate(todayFormatted);
    setDraftTitle(
      isDev
        ? `Sanctuary OS — v${nextVer}`
        : `Sanctuary OS — Version ${nextVer}`
    );
    setDraftSummary("");
    setDraftBody("## Overview\n\n");
    setIsDirty(true);
    setEditorSyncSeq((n: any) => n + 1);
    await loadPostsAndReleases(false, "hub_only");

    useStore
      .getState()
      .pushStatus(
        t(
          "release_notes_new_version_draft_toast",
          "Previous release archived! Ready to compose the next version."
        ),
        "success"
      );
  };

  const handleDeleteArchiveEntry = async (entry: KeepersReleaseArchiveEntry) => {
    if (!entry?.dbRowId) return;
    const { error } = await supabaseAuth
      .from("keeper_system_broadcasts")
      .delete()
      .eq("id", entry.dbRowId);
    if (error) {
      useStore.getState().pushStatus(error.message, "error");
      return;
    }
    await loadPostsAndReleases(false, "hub_only");
    useStore
      .getState()
      .pushStatus(
        t("release_notes_archive_deleted_toast", "Archived release entry deleted."),
        "success"
      );
  };

  const handlePublishChannel = async (
    channel: "stable" | "dev",
    e?: React.MouseEvent,
    overridePost?: KeepersReleasePostRecord,
    overrideCl?: string
  ): Promise<boolean> => {
    if (e) e.stopPropagation();
    setIsPublishing(true);
    try {
      const isDev = channel === "dev";
      // When only one slot is explicitly passed (e.g. publishing Release Notes from the editor without touching
      // the Changelog, or vice versa), only publish and write that slot so a stale cloud draft in the OTHER slot
      // can NEVER clobber local `changelog.md` or `Release Notes (Dev).md`.
      const publishPost = !(overrideCl !== undefined && overridePost === undefined);
      const publishCl = !(overridePost !== undefined && overrideCl === undefined);

      const targetPost = overridePost || (isDev ? workingDevPost : workingPublicPost);
      const targetCl = overrideCl ?? (isDev ? workingDevChangelog : workingStableChangelog);
      const prevPublishedPost = isDev ? publishedDevPost : publishedPublicPost;
      const prevPublishedCl = isDev ? publishedDevChangelog : publishedStableChangelog;
      const postCat = isDev ? "ReleasePost_Dev" : "ReleasePost_Public";
      const clCat = isDev
        ? DEV_CHANGELOG_BROADCAST_CATEGORY
        : PUBLIC_CHANGELOG_BROADCAST_CATEGORY;
      const nowIso = new Date().toISOString();

      let postId = targetPost.id;
      let nextPostRev = 1;

      if (publishPost) {
        const serializedPostMsg = serializeReleasePostMessage(targetPost);

        // 1. Publish Release Post row (reading full current row first so outgoing published builds archive automatically)
        const { data: existingPostRow } = await supabaseAuth
          .from("keeper_system_broadcasts")
          .select("*")
          .eq("category", postCat)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        // Archive outgoing published version before overwriting the active broadcast row
        if (existingPostRow) {
          const prevRowPost = deserializeReleasePostRow(
            existingPostRow,
            isDev ? defaultDevPost : defaultPublicPost,
            true
          );
          if (
            normalizeReleaseVersionKey(prevRowPost.version) &&
            normalizeReleaseVersionKey(prevRowPost.version) !==
              normalizeReleaseVersionKey(targetPost.version)
          ) {
            await upsertReleaseArchiveSnapshot(
              channel,
              prevRowPost,
              prevPublishedCl || targetCl,
              existingPostRow.published_at || existingPostRow.updated_at || nowIso
            );
          }
        } else if (
          normalizeReleaseVersionKey(prevPublishedPost.version) &&
          normalizeReleaseVersionKey(prevPublishedPost.version) !==
            normalizeReleaseVersionKey(targetPost.version)
        ) {
          await upsertReleaseArchiveSnapshot(channel, prevPublishedPost, prevPublishedCl, nowIso);
        }

        postId = existingPostRow?.id || targetPost.id;
        nextPostRev = Number(existingPostRow?.revision || 1) + 1;

        if (postId) {
          const { data: pubData } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .update({
              title: targetPost.title,
              description: targetPost.summary || null,
              message: serializedPostMsg,
              published_title: targetPost.title,
              published_description: targetPost.summary || null,
              published_message: serializedPostMsg,
              published_at: nowIso,
              updated_at: nowIso,
              updated_by: resolvedKeeperName,
              revision: nextPostRev,
            })
            .eq("id", postId)
            .select("id, revision");
          if (pubData?.[0]?.revision) nextPostRev = Number(pubData[0].revision);
        } else {
          nextPostRev = 1;
          const { data } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .insert({
              title: targetPost.title,
              description: targetPost.summary || null,
              category: postCat,
              target_audience: isDev ? "Dev" : "Public",
              message: serializedPostMsg,
              published_title: targetPost.title,
              published_description: targetPost.summary || null,
              published_message: serializedPostMsg,
              published_at: nowIso,
              updated_at: nowIso,
              updated_by: resolvedKeeperName,
              revision: 1,
              is_active: false,
              is_pinned: "false",
            })
            .select("id");
          if (data?.[0]?.id) postId = data[0].id;
        }
      }

      // 2. Publish Changelog row (only when publishing changelog or full channel)
      let clId = isDev ? devChangelogRowId : stableChangelogRowId;
      let nextClRev = 1;

      if (publishCl) {
        const { data: existingClRow } = await supabaseAuth
          .from("keeper_system_broadcasts")
          .select("id, revision")
          .eq("category", clCat)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        clId = existingClRow?.id || clId;
        nextClRev = Number(existingClRow?.revision || 1) + 1;

        if (clId) {
          const { data: clUpd } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .update({
              message: targetCl,
              published_message: targetCl,
              published_at: nowIso,
              updated_at: nowIso,
              updated_by: resolvedKeeperName,
              revision: nextClRev,
            })
            .eq("id", clId)
            .select("id, revision");
          if (clUpd?.[0]?.revision) nextClRev = Number(clUpd[0].revision);
        } else {
          nextClRev = 1;
          const { data } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .insert({
              title: isDev ? "Full Change Log (Dev)" : "Full Change Log (Stable)",
              description: isDev
                ? "Current Dev Build technical changelog"
                : "Running changelog across dev builds since last stable release",
              category: clCat,
              target_audience: isDev ? "Dev" : "Public",
              message: targetCl,
              published_title: isDev ? "Full Change Log (Dev)" : "Full Change Log (Stable)",
              published_message: targetCl,
              published_at: nowIso,
              updated_at: nowIso,
              updated_by: resolvedKeeperName,
              revision: 1,
              is_active: false,
              is_pinned: "false",
            })
            .select("id");
          if (data?.[0]?.id) clId = data[0].id;
        }
      }

      // 3. Downstream Local .md Fallback Write + Content-Hash Mark ONLY FOR THE PUBLISHED SLOT(S)
      if (isDesktop() || import.meta.env.DEV) {
        const postSlug: LocalDocSlug = isDev ? "release_notes_dev" : "release_notes_public";
        const clSlug: LocalDocSlug = isDev ? "changelog_dev" : "changelog_running";
        const writes: Promise<any>[] = [];
        const localPatch: Record<string, any> = {};

        // Protect any slot that has unimported local edits on disk unless explicitly overridden.
        const postLocalAhead = !overridePost && Boolean(localMdBySlot?.[`${channel}:post`]?.hasLocalChanges);
        const clLocalAhead = !overrideCl && Boolean(localMdBySlot?.[`${channel}:changelog`]?.hasLocalChanges);

        if (publishPost && !postLocalAhead) {
          const postMd = formatReleasePostToMarkdownFile(targetPost);
          writes.push(
            writeLocalDirectiveFile(postSlug, postMd).then(() => {
              markLocalDocSyncedHash(postSlug, postMd);
            })
          );
          localPatch[`${channel}:post`] = {
            ...(localMdBySlot?.[`${channel}:post`] || {}),
            hasLocalChanges: false,
            localContent: postMd,
          };
        }

        if (publishCl && !clLocalAhead) {
          const clMd = `${targetCl.trim()}\n`;
          writes.push(
            writeLocalDirectiveFile(clSlug, clMd).then(() => {
              markLocalDocSyncedHash(clSlug, clMd);
            })
          );
          localPatch[`${channel}:changelog`] = {
            ...(localMdBySlot?.[`${channel}:changelog`] || {}),
            hasLocalChanges: false,
            localContent: clMd,
          };
        }

        if (writes.length > 0) {
          await Promise.all(writes);
          setLocalMdBySlot((prev: any) => ({
            ...prev,
            ...localPatch,
          }));
        }
      }

      setRevisionsBySlot((prev: any) => ({
        ...prev,
        ...(publishPost
          ? {
              [`${channel}:post`]: {
                revision: nextPostRev,
                updatedBy: resolvedKeeperName,
                updatedAt: nowIso,
              },
            }
          : {}),
        ...(publishCl
          ? {
              [`${channel}:changelog`]: {
                revision: nextClRev,
                updatedBy: resolvedKeeperName,
                updatedAt: nowIso,
              },
            }
          : {}),
      }));

      const nextPubPublished =
        !isDev && publishPost ? { ...targetPost, id: postId } : publishedPublicPost;
      const nextDevPublished =
        isDev && publishPost ? { ...targetPost, id: postId } : publishedDevPost;
      const nextStableClPublished =
        !isDev && publishCl ? targetCl : publishedStableChangelog;
      const nextDevClPublished =
        isDev && publishCl ? targetCl : publishedDevChangelog;

      if (isDev) {
        if (publishPost) setPublishedDevPost(nextDevPublished);
        if (publishCl) {
          setPublishedDevChangelog(nextDevClPublished);
          setDevChangelogRowId(clId);
        }
      } else {
        if (publishPost) setPublishedPublicPost(nextPubPublished);
        if (publishCl) {
          setPublishedStableChangelog(nextStableClPublished);
          setStableChangelogRowId(clId);
        }
      }

      // Also preserve/update the newly published version in permanent release archives
      await upsertReleaseArchiveSnapshot(
        channel,
        publishPost ? targetPost : prevPublishedPost,
        publishCl ? targetCl : prevPublishedCl,
        nowIso
      );
      await loadPostsAndReleases(false, "hub_only");

      persistReleaseStateCache({
        workingPublicPost,
        publishedPublicPost: nextPubPublished,
        workingDevPost,
        publishedDevPost: nextDevPublished,
        workingStableChangelog,
        publishedStableChangelog: nextStableClPublished,
        workingDevChangelog,
        publishedDevChangelog: nextDevClPublished,
      });

      if (publishPost) {
        activePresence.broadcastDocSaved({
          docKey: getReleaseDocKey(channel, "post"),
          revision: nextPostRev,
          updatedBy: resolvedKeeperName,
          updatedAt: nowIso,
          published: true,
        });
        import("../../utils/webPushClient")
          .then(({ triggerPwaWebPush }) =>
            triggerPwaWebPush({
              type: "broadcast",
              broadcast_type: "patch_update_logs",
              target_scope: "hub",
              title: targetPost.title || `Sanctuary OS ${targetPost.version || ""}`.trim(),
              body:
                targetPost.summary ||
                `New ${isDev ? "Dev" : "Stable"} release notes published (${targetPost.version || "latest"}).`,
            })
          )
          .catch(() => {});
      }
      if (publishCl) {
        activePresence.broadcastDocSaved({
          docKey: getReleaseDocKey(channel, "changelog"),
          revision: nextClRev,
          updatedBy: resolvedKeeperName,
          updatedAt: nowIso,
          published: true,
        });
      }

      window.dispatchEvent(
        new CustomEvent("keepers_release_posts_updated", {
          detail: { syncDirection: "hub_only" },
        })
      );
      useStore
        .getState()
        .pushStatus(
          t(
            "dir_toast_published_live",
            "Published live to {Citizens} and synced with local .md file!"
          ),
          "success"
        );
      return true;
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          err?.message || t("alert_error", "Error"),
          "error"
        );
      return false;
    } finally {
      setIsPublishing(false);
    }
  };

  const handleSaveKeepersPost = async (
    publishLive = false,
    forceOverwrite = false
  ) => {
    pendingPublishRef.current = publishLive;
    if (updateTimeoutRef.current) {
      clearTimeout(updateTimeoutRef.current);
      updateTimeoutRef.current = null;
    }
    let finalBody = draftBody;
    const activeEditor = tiptapEditorRef.current;
    if (activeEditor && !activeEditor.isDestroyed && editorMode === "wysiwyg") {
      finalBody = getSafeEditorMarkdown(activeEditor) || draftBody;
      setDraftBody(finalBody);
    }
    if (!finalBody.trim()) return;
    if (editorDocType === "post" && !draftTitle.trim()) return;

    setIsSaving(true);
    try {
      const isDev = editorChannel === "dev";
      const nowIso = new Date().toISOString();

      if (editorDocType === "changelog") {
        const clCat = isDev
          ? DEV_CHANGELOG_BROADCAST_CATEGORY
          : PUBLIC_CHANGELOG_BROADCAST_CATEGORY;
        const trimmedCl = finalBody.trim();

        const { data: currentClRow, error: clFetchErr } = await supabaseAuth
          .from("keeper_system_broadcasts")
          .select("*")
          .eq("category", clCat)
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (clFetchErr) {
          useStore
            .getState()
            .pushStatus(`Failed to check Changelog revision: ${clFetchErr.message}`, "error");
          return;
        }

        if (
          currentClRow &&
          !forceOverwrite &&
          baseRevision &&
          Number(currentClRow.revision || 1) !== baseRevision
        ) {
          setConflictServerInfo({
            baseRevision,
            serverRevision: Number(currentClRow.revision || 1),
            updatedBy: currentClRow.updated_by || "Keepers Core",
            updatedAt: currentClRow.updated_at || currentClRow.created_at,
            serverTitle: currentClRow.title,
            serverMarkdown: String(currentClRow.message || ""),
            localMarkdown: trimmedCl,
            isSaveBlocked: true,
          });
          useStore
            .getState()
            .pushStatus(
              t(
                "keeper_conflict_blocked_title",
                "Save paused — newer revision detected on Keepers Core"
              ),
              "warning"
            );
          return;
        }

        const currentRev = Number(currentClRow?.revision || 1);
        const nextRev = currentClRow ? currentRev + 1 : 1;
        let clId = currentClRow?.id || (isDev ? devChangelogRowId : stableChangelogRowId);

        const clPayload: any = {
          title: isDev ? "Full Change Log (Dev)" : "Full Change Log (Stable)",
          description: isDev
            ? "Current Dev Build technical changelog"
            : "Running changelog across dev builds since last stable release",
          category: clCat,
          target_audience: isDev ? "Dev" : "Public",
          message: trimmedCl,
          updated_at: nowIso,
          updated_by: resolvedKeeperName,
          revision: nextRev,
          is_active: false,
          is_pinned: "false",
        };
        if (publishLive) {
          clPayload.published_title = clPayload.title;
          clPayload.published_description = clPayload.description;
          clPayload.published_message = trimmedCl;
          clPayload.published_at = nowIso;
        }

        if (clId && currentClRow) {
          let query = supabaseAuth
            .from("keeper_system_broadcasts")
            .update(clPayload)
            .eq("id", clId);
          if (!forceOverwrite) {
            query = query.eq("revision", currentRev);
          }
          const { data: updRows, error: updErr } = await query.select("*");
          if (updErr) {
            useStore
              .getState()
              .pushStatus(`Failed to save Changelog: ${updErr.message}`, "error");
            return;
          }
          if (!forceOverwrite && (!updRows || updRows.length === 0)) {
            const { data: latestRace } = await supabaseAuth
              .from("keeper_system_broadcasts")
              .select("*")
              .eq("id", clId)
              .maybeSingle();
            setConflictServerInfo({
              baseRevision,
              serverRevision: Number(latestRace?.revision || currentRev + 1),
              updatedBy: latestRace?.updated_by || "Keepers Core",
              updatedAt: latestRace?.updated_at || nowIso,
              serverTitle: latestRace?.title,
              serverMarkdown: String(latestRace?.message || ""),
              localMarkdown: trimmedCl,
              isSaveBlocked: true,
            });
            return;
          }
        } else {
          if (!publishLive) {
            clPayload.published_title = clPayload.title;
            clPayload.published_description = clPayload.description;
            clPayload.published_message = isDev
              ? publishedDevChangelog
              : publishedStableChangelog;
            clPayload.published_at = nowIso;
          }
          const { data, error: insErr } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .insert(clPayload)
            .select("id");
          if (insErr) {
            useStore
              .getState()
              .pushStatus(`Failed to save Changelog: ${insErr.message}`, "error");
            return;
          }
          if (data?.[0]?.id) clId = data[0].id;
        }

        if (isDev) {
          setWorkingDevChangelog(trimmedCl);
          setDevChangelogRowId(clId);
          if (publishLive) setPublishedDevChangelog(trimmedCl);
        } else {
          setWorkingStableChangelog(trimmedCl);
          setStableChangelogRowId(clId);
          if (publishLive) setPublishedStableChangelog(trimmedCl);
        }

        const draftKey = getScopedReleaseDraftKey(editorChannel, "changelog");
        setWayfinderDrafts((prev: any) => {
          if (!prev[draftKey]) return prev;
          const next = { ...prev };
          delete next[draftKey];
          return next;
        });
        setConflictServerInfo(null);
        setIsDirty(false);
        setBaseRevision(nextRev);
        setRevisionsBySlot((prev: any) => ({
          ...prev,
          [`${editorChannel}:changelog`]: {
            revision: nextRev,
            updatedBy: resolvedKeeperName,
            updatedAt: nowIso,
          },
        }));

        if (publishLive) {
          await handlePublishChannel(editorChannel, undefined, undefined, trimmedCl);
        } else {
          persistReleaseStateCache({
            workingPublicPost,
            publishedPublicPost,
            workingDevPost,
            publishedDevPost,
            workingStableChangelog: isDev ? workingStableChangelog : trimmedCl,
            publishedStableChangelog,
            workingDevChangelog: isDev ? trimmedCl : workingDevChangelog,
            publishedDevChangelog,
          });
          activePresence.broadcastDocSaved({
            docKey: getReleaseDocKey(editorChannel, "changelog"),
            revision: nextRev,
            updatedBy: resolvedKeeperName,
            updatedAt: nowIso,
            published: false,
          });
          window.dispatchEvent(
            new CustomEvent("keepers_release_posts_updated", {
              detail: { syncDirection: "hub_only" },
            })
          );
          useStore
            .getState()
            .pushStatus(
              t(
                "dir_toast_staged_hub",
                "Saved shared draft to Keepers Core! Click Publish when ready to push live & sync .md."
              ),
              "success"
            );
        }
        setIsEditorOpen(false);
        return;
      }

      // Post mode: Save Shared Draft to Hub DB, and write local .md ONLY if Publish Live
      const targetCategory = isDev ? "ReleasePost_Dev" : "ReleasePost_Public";
      const sanitizedPoll =
        draftPollData &&
        draftPollData.question.trim() &&
        draftPollData.options.filter((o: any) => o.label.trim()).length >= 2
          ? {
              ...draftPollData,
              question: draftPollData.question.trim(),
              options: draftPollData.options
                .filter((o: any) => o.label.trim())
                .map((o: any) => ({ ...o, label: o.label.trim() })),
            }
          : null;

      const { data: currentPostRow, error: postFetchErr } = await supabaseAuth
        .from("keeper_system_broadcasts")
        .select("*")
        .eq("category", targetCategory)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (postFetchErr) {
        useStore
          .getState()
          .pushStatus(`Failed to check Release Post revision: ${postFetchErr.message}`, "error");
        return;
      }

      const existingId = currentPostRow?.id || (isDev ? workingDevPost.id : workingPublicPost.id);
      const nextRecord: KeepersReleasePostRecord = {
        id: existingId || null,
        title: draftTitle.trim(),
        summary: draftSummary.trim(),
        version: draftVersion.trim().replace(/^v/i, ""),
        releaseDate: draftReleaseDate.trim(),
        platform:
          draftPlatform.trim() ||
          t("release_notes_meta_platform_default", "Windows & macOS"),
        imageUrl: draftImageUrl.trim(),
        codeSnippet: draftCodeSnippet.trim(),
        pollData: sanitizedPoll,
        body: finalBody.trim(),
      };

      if (
        currentPostRow &&
        !forceOverwrite &&
        baseRevision &&
        Number(currentPostRow.revision || 1) !== baseRevision
      ) {
        const serverPost = deserializeReleasePostRow(
          currentPostRow,
          isDev ? defaultDevPost : defaultPublicPost,
          false
        );
        setConflictServerInfo({
          baseRevision,
          serverRevision: Number(currentPostRow.revision || 1),
          updatedBy: currentPostRow.updated_by || "Keepers Core",
          updatedAt: currentPostRow.updated_at || currentPostRow.created_at,
          serverTitle: currentPostRow.title,
          serverMarkdown: formatReleasePostToMarkdownFile(serverPost),
          localMarkdown: formatReleasePostToMarkdownFile(nextRecord),
          isSaveBlocked: true,
        });
        useStore
          .getState()
          .pushStatus(
            t(
              "keeper_conflict_blocked_title",
              "Save paused — newer revision detected on Keepers Core"
            ),
            "warning"
          );
        return;
      }

      const serializedMessage = serializeReleasePostMessage(nextRecord);
      const currentRev = Number(currentPostRow?.revision || 1);
      const nextRev = currentPostRow ? currentRev + 1 : 1;

      const payload: any = {
        title: nextRecord.title,
        description: nextRecord.summary || null,
        category: targetCategory,
        target_audience: isDev ? "Dev" : "Public",
        message: serializedMessage,
        code_snippet: nextRecord.codeSnippet || null,
        poll_data: sanitizedPoll,
        updated_at: nowIso,
        updated_by: resolvedKeeperName,
        revision: nextRev,
        is_active: false,
        is_pinned: "false",
      };

      if (publishLive) {
        payload.published_title = nextRecord.title;
        payload.published_description = nextRecord.summary || null;
        payload.published_message = serializedMessage;
        payload.published_at = nowIso;
      }

      let savedId = existingId;
      let saveError: any = null;

      if (savedId && currentPostRow) {
        let query = supabaseAuth
          .from("keeper_system_broadcasts")
          .update(payload)
          .eq("id", savedId);
        if (!forceOverwrite) {
          query = query.eq("revision", currentRev);
        }
        const { data: updRows, error } = await query.select("*");
        saveError = error;
        if (!saveError && !forceOverwrite && (!updRows || updRows.length === 0)) {
          const { data: latestRace } = await supabaseAuth
            .from("keeper_system_broadcasts")
            .select("*")
            .eq("id", savedId)
            .maybeSingle();
          const serverPost = deserializeReleasePostRow(
            latestRace,
            isDev ? defaultDevPost : defaultPublicPost,
            false
          );
          setConflictServerInfo({
            baseRevision,
            serverRevision: Number(latestRace?.revision || currentRev + 1),
            updatedBy: latestRace?.updated_by || "Keepers Core",
            updatedAt: latestRace?.updated_at || nowIso,
            serverTitle: latestRace?.title,
            serverMarkdown: formatReleasePostToMarkdownFile(serverPost),
            localMarkdown: formatReleasePostToMarkdownFile(nextRecord),
            isSaveBlocked: true,
          });
          return;
        }
      } else {
        if (!publishLive) {
          const prevPub = isDev ? publishedDevPost : publishedPublicPost;
          payload.published_title = prevPub.title;
          payload.published_description = prevPub.summary || null;
          payload.published_message = serializeReleasePostMessage(prevPub);
          payload.published_at = nowIso;
        }
        const { data, error } = await supabaseAuth
          .from("keeper_system_broadcasts")
          .insert(payload)
          .select("id");
        saveError = error;
        if (data && data[0]?.id) {
          savedId = data[0].id;
        }
      }

      if (saveError) {
        useStore
          .getState()
          .pushStatus(`Failed to save Release Post: ${saveError.message}`, "error");
        return;
      }

      nextRecord.id = savedId || null;

      const nextWorkingPublic = isDev ? workingPublicPost : nextRecord;
      const nextWorkingDev = isDev ? nextRecord : workingDevPost;

      if (isDev) {
        setWorkingDevPost(nextRecord);
      } else {
        setWorkingPublicPost(nextRecord);
      }

      const draftKey = getScopedReleaseDraftKey(editorChannel, "post");
      setWayfinderDrafts((prev: any) => {
        if (!prev[draftKey]) return prev;
        const next = { ...prev };
        delete next[draftKey];
        return next;
      });
      setConflictServerInfo(null);
      setIsDirty(false);
      setBaseRevision(nextRev);
      setRevisionsBySlot((prev: any) => ({
        ...prev,
        [`${editorChannel}:post`]: {
          revision: nextRev,
          updatedBy: resolvedKeeperName,
          updatedAt: nowIso,
        },
      }));

      if (publishLive) {
        await handlePublishChannel(editorChannel, undefined, nextRecord);
      } else {
        persistReleaseStateCache({
          workingPublicPost: nextWorkingPublic,
          publishedPublicPost,
          workingDevPost: nextWorkingDev,
          publishedDevPost,
          workingStableChangelog,
          publishedStableChangelog,
          workingDevChangelog,
          publishedDevChangelog,
        });
        activePresence.broadcastDocSaved({
          docKey: getReleaseDocKey(editorChannel, "post"),
          revision: nextRev,
          updatedBy: resolvedKeeperName,
          updatedAt: nowIso,
          published: false,
        });
        window.dispatchEvent(
          new CustomEvent("keepers_release_posts_updated", {
            detail: { syncDirection: "hub_only" },
          })
        );
        useStore
          .getState()
          .pushStatus(
            t(
              "dir_toast_staged_hub",
              "Saved shared draft to Keepers Core! Click Publish when ready to push live & sync .md."
            ),
            "success"
          );
      }
      setIsEditorOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleRefreshGitHubChangelog = async () => {
    setIsSyncing(true);
    try {
      await loadPostsAndReleases(true);
      useStore
        .getState()
        .pushStatus(
          t("release_notes_synced_toast", "Synced latest Release Notes & Changelog!"),
          "success"
        );
    } finally {
      setIsSyncing(false);
    }
  };

  return {
    handleImportLocalReleaseMd,
    handlePushLocalReleaseMdLive,
    handlePushLocalChannelMdLive,
    handleLoadLatestReleaseFromHub,
    handleLinkAsset,
    handlePublishChannel,
    handleSaveKeepersPost,
    handleRefreshGitHubChangelog,
    handleStartNewVersionDraft,
    handleDeleteArchiveEntry,
  };
}
