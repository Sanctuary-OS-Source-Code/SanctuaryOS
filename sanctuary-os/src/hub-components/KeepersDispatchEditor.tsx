import React, { useState, useEffect, useMemo, useRef } from 'react';
import { supabase, supabaseAuth } from '../supabase';
import { useLexicon } from '../LexiconContext';
import { useStore } from '../store';
import { useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from 'tiptap-markdown';
import Image from '@tiptap/extension-image';
import { IconPlugin } from '../utils/IconPlugin';
import {
  SidePanel, CustomDropdown, EmptyState,
  extractPostImage, getSafeEditorMarkdown,
  PanelHeaderGroup, PanelHeaderButton, LinkAssetSidePanel,
  SidePanelHeroCard, UniversalGroup
} from "../shared";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
} from "../components/layouts/ElevatedHubLayout";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import MasonPostCard from "./mason/MasonPostCard";
import AssetPreviewSidebar from "../side-panels/AssetPreviewSidebar";
import MasonPostViewer from "../side-panels/MasonPostViewer";
import { logArchitectAction, computeAuditDiff } from "../lib/audit";
import { extractDispatchMetadata, DispatchPollData } from "../components/universal/DispatchPollAndMeta";
import { PostEditorMode, UnifiedPostBodyEditor, PostAttachmentsManager, safeSetTipTapContent } from "../components/universal/UnifiedPostEditor";
import { ForwardableCitizenTemplateBuilder } from "../components/universal/ForwardableCitizenTemplateBuilder";
import { parseForwardableCitizenTemplate, type ForwardableBroadcastTemplate } from "../utils/wayfinderAlertPipeline";

export function KeepersDispatchEditor({ authorId, authorProfileId, isSidePanel, isOpen, onClose }: { authorId: string, authorProfileId: string, isSidePanel?: boolean, isOpen?: boolean, onClose?: () => void }) {
  if (isSidePanel && !isOpen) return null;
  const isPostPinned = (p: any) => p?.is_pinned === true || p?.is_pinned === "true";
  const { t } = useLexicon();
  const [posts, setPosts] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [targetAudience, setTargetAudience] = useState<string[]>(["All"]);
  const [communityOptions, setCommunityOptions] = useState<string[]>([]);
  const [category, setCategory] = useState("Update");
  const [actionRequired, setActionRequired] = useState("No Action Required");
  const [pollData, setPollData] = useState<DispatchPollData | null>(null);
  const [forwardableTemplate, setForwardableTemplate] = useState<ForwardableBroadcastTemplate | null>(null);
  const [content, setContent] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingPost, setEditingPost] = useState<any>(null);
  const [previewPost, setPreviewPost] = useState<any>(null);
  const [codeSnippet, setCodeSnippet] = useState("");
  const [showCodeInput, setShowCodeInput] = useState(false);
  const [, setShowImageInput] = useState(false);
  const [, setShowIconPicker] = useState(false);
  const [, setWayfinderName] = useState<string>("");
  const [isAssetPanelOpen, setIsAssetPanelOpen] = useState(false);
  const [activeAsset, setActiveAsset] = useState<{ type: string; id: string } | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<PostEditorMode>("wysiwyg");
  const [searchTerm, setSearchTerm] = useState("");
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [deliveryMethod, setDeliveryMethod] = useState<"Dispatch" | "Alert">("Dispatch");
  const [isUrgent, setIsUrgent] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const [filterAudience] = useState("All");
  const [filterCategory, setFilterCategory] = useState("All");
  const [filterStatus, setFilterStatus] = useState("overview");

  const wayfinderDrafts = useStore(state => state.wayfinderDrafts);
  const setWayfinderDrafts = useStore(state => state.setWayfinderDrafts);
  const session = useStore(state => state.session);

  useEffect(() => {
    setWayfinderDrafts(prev => {
      let changed = false;
      const next = { ...prev };
      Object.keys(next).forEach(k => {
        if (!next[k]?.builderSchema && Number(next[k]?._draftVersion || 0) < 4) {
          delete next[k];
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, []);

  useEffect(() => {
    if (!isEditorOpen) return;
    const timer = setTimeout(() => {
      const draftId = editingPostId || 'new';

      let isUnchanged = false;
      if (editingPost) {
        let rawContent = (editingPost.message || editingPost.content || '').replace(/\[IMG:[\s\S]*?\]\s*/g, '').trim();
        let parsedImage = extractPostImage(editingPost) || "";
        const parsedMeta = extractDispatchMetadata(editingPost, rawContent);
        const normalizedOrigCat = (editingPost.category === "Info" ? "Information" : editingPost.category) || "Update";

        isUnchanged =
          title === editingPost.title &&
          description === (editingPost.description || "") &&
          content === parsedMeta.cleanContent &&
          imageUrl === parsedImage &&
          targetAudience.join(',') === (editingPost.target_audience || "All") &&
          category === normalizedOrigCat &&
          actionRequired === (parsedMeta.actionRequired || "No Action Required") &&
          JSON.stringify(pollData || null) === JSON.stringify(editingPost.poll_data || null) &&
          JSON.stringify(forwardableTemplate || null) === JSON.stringify(parseForwardableCitizenTemplate(editingPost) || null) &&
          codeSnippet === (editingPost.code_snippet || "") &&
          deliveryMethod === (editingPost.category?.includes("Alert") || isPostPinned(editingPost) ? "Alert" : "Dispatch") &&
          isUrgent === isPostPinned(editingPost) &&
          isActive === (editingPost.is_active !== false);
      } else {
        isUnchanged = title === "" &&
          description === "" &&
          content === "" &&
          targetAudience.length === 0 &&
          category === "Update" &&
          actionRequired === "No Action Required" &&
          pollData === null &&
          forwardableTemplate === null &&
          imageUrl === "" &&
          codeSnippet === "" &&
          deliveryMethod === "Dispatch" &&
          isUrgent === false &&
          isActive === true;
      }

      if (isUnchanged) {
        setWayfinderDrafts(prev => {
          if (!prev[draftId]) return prev;
          const next = { ...prev };
          delete next[draftId];
          return next;
        });
      } else {
        setWayfinderDrafts(prev => ({
          ...prev,
          [draftId]: { _draftVersion: 4, title, description, content, targetAudience, category, actionRequired, pollData, forwardableTemplate, imageUrl, codeSnippet, deliveryMethod, isUrgent, isActive }
        }));
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [isEditorOpen, editingPostId, editingPost, title, description, content, targetAudience, category, actionRequired, pollData, forwardableTemplate, imageUrl, codeSnippet, deliveryMethod, isUrgent, isActive]);

  const updateTimeoutRef = useRef<any>(null);

  const editor = useEditor({
    extensions: [
      StarterKit,
      Markdown,
      IconPlugin,
      Image
    ],
    content: content,
    onUpdate: ({ editor: ed }) => {
      if (!ed || ed.isDestroyed) return;
      if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
      updateTimeoutRef.current = setTimeout(() => {
        if (!ed || ed.isDestroyed || !(ed.storage as any)?.markdown) return;
        setContent(getSafeEditorMarkdown(ed));
      }, 500);
    },
    editorProps: {
      attributes: {
        class: 'w-full flex-1 px-6 py-6 text-[var(--text)] text-sm font-sans focus:outline-none custom-scrollbar min-h-[350px] leading-relaxed [&_h1]:text-2xl [&_h1]:font-black [&_h2]:text-xl [&_h2]:font-bold [&_p]:mb-4 [&_ul]:list-disc [&_ul]:ml-6 [&_ol]:list-decimal [&_ol]:ml-6 [&_a]:text-[var(--accent)] [&_img]:rounded-xl [&_img]:max-w-full [&_code]:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] [&_code]:px-1 [&_code]:rounded [&_hr]:border-[color-mix(in_srgb,var(--text)_10%,transparent)] [&_hr]:my-8',
      },
    },
  });

  const fetchPostsAndAssets = async () => {
    const targetTable = 'keeper_system_broadcasts';
    const { data } = await supabase.from(targetTable).select('*').in('category', ['Update', 'Info', 'Information', 'Alert', 'Game Version Alert', 'Malware Alert', 'Artifact Alert', 'Game Issue', 'Mod Issue', 'Announcement', 'System Alert', 'Security Alert', 'Event']).order('created_at', { ascending: false });
    if (data) {
      const hydratedData = data.map((post: any) => {
        let teamName = "Sanctuary OS";
        return {
          ...post,
          mason_id: post.mason_id || 'system',
          masons: {
            ...post.masons,
            name: teamName
          }
        };
      });
      setPosts(hydratedData);
    }

    if (authorId) {
      if (authorId === 'system') {
        setWayfinderName("SYSTEM");
      } else {
        const { data: profileData } = await supabaseAuth.from('profiles').select('username').eq('id', authorId).maybeSingle();
        if (profileData?.username) setWayfinderName(profileData.username);
      }
    }

    const { data: gamesData } = await supabaseAuth.from('sanctuary_games').select('name').not('is_active', 'eq', false);
    if (gamesData) {
      setCommunityOptions(gamesData.map(g => `${g.name} Wayfinders`));
    }
  };

  useEffect(() => { fetchPostsAndAssets(); }, []);
  const handleLinkAsset = (asset: any) => {
    const linkStr = `asset://${asset.type}/${asset.id}`;

    const typeKey = `masonhub_asset_type_${asset.type}`;
    const defaultTypeLabel = asset.type === 'mod' ? 'Artifact' : asset.type === 'blueprint' ? 'Blueprint' : asset.type === 'chameleon' ? 'Theme' : 'Lexicon';
    const translatedType = t(typeKey, defaultTypeLabel) !== typeKey ? t(typeKey, defaultTypeLabel) : defaultTypeLabel;

    const text = `${translatedType}: ${asset.name}`;

    if (editor) {
      editor.chain().focus()
        .insertContent({
          type: 'text',
          text: text,
          marks: [{ type: 'link', attrs: { href: linkStr } }]
        })
        .insertContent(' ')
        .run();
    }

    setIsAssetPanelOpen(false);
  };

  const openEditor = (post?: any) => {
    const draftId = post ? post.id : 'new';
    const rawDraft = useStore.getState().wayfinderDrafts[draftId];
    const isStaleDraft = Boolean(rawDraft && Number(rawDraft._draftVersion || 0) < 4);
    if (isStaleDraft) {
      setWayfinderDrafts(prev => {
        const next = { ...prev };
        delete next[draftId];
        return next;
      });
    }
    const draft = isStaleDraft ? undefined : rawDraft;
    setConfirmDelete(null);

    if (post) {
      setEditingPostId(post.id);
      setEditingPost(post);
      let rawContent = (post.message || post.content || '').replace(/\[IMG:[\s\S]*?\]\s*/g, '').trim();
      let parsedImage = extractPostImage(post) || "";
      const parsedMeta = extractDispatchMetadata(post, rawContent);

      setTitle(draft?.title ?? post.title);
      setDescription(draft?.description ?? (post.description || ""));
      setTargetAudience(draft?.targetAudience ?? (post.target_audience ? post.target_audience.split(',') : ["All"]));
      const rawCat = draft?.category ?? (post.category || "Update");
      setCategory(rawCat === "Info" ? "Information" : rawCat);
      setActionRequired(draft?.actionRequired ?? (parsedMeta.actionRequired || "No Action Required"));
      setPollData(draft?.pollData !== undefined ? draft.pollData : (post.poll_data || null));
      setForwardableTemplate(
        draft?.forwardableTemplate !== undefined
          ? draft.forwardableTemplate
          : parseForwardableCitizenTemplate(post)
      );
      setCodeSnippet(draft?.codeSnippet ?? (post.code_snippet || ""));
      setShowCodeInput(!!(draft?.codeSnippet ?? post.code_snippet));
      setDeliveryMethod(draft?.deliveryMethod ?? (post?.category?.includes("Alert") || isPostPinned(post) ? "Alert" : "Dispatch"));
      setIsUrgent(draft?.isUrgent ?? isPostPinned(post));
      setIsActive(draft?.isActive ?? (post.is_active !== false));

      const contentToSet = draft?.content ?? parsedMeta.cleanContent;
      if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
      setContent(contentToSet);
      safeSetTipTapContent(editor, contentToSet);
      if (contentToSet.includes("<!-- SANCTUARY_POST_BUILDER_JSON:")) {
        setEditorMode("visual");
      }
      setImageUrl(draft?.imageUrl ?? parsedImage);
    } else {
      setEditingPostId(null);
      setEditingPost(null);
      setTitle(draft?.title ?? "");
      setDescription(draft?.description ?? "");
      setTargetAudience(draft?.targetAudience ?? []);
      setCategory(draft?.category ?? "Update");
      setActionRequired(draft?.actionRequired ?? "No Action Required");
      setPollData(draft?.pollData ?? null);
      setForwardableTemplate(draft?.forwardableTemplate ?? null);

      const contentToSet = draft?.content ?? "";
      if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
      setContent(contentToSet);
      safeSetTipTapContent(editor, contentToSet);
      if (contentToSet.includes("<!-- SANCTUARY_POST_BUILDER_JSON:")) {
        setEditorMode("visual");
      }
      setImageUrl(draft?.imageUrl ?? "");
      setCodeSnippet(draft?.codeSnippet ?? "");
      setShowCodeInput(!!draft?.codeSnippet);
      setDeliveryMethod(draft?.deliveryMethod ?? "Dispatch");
      setIsUrgent(draft?.isUrgent ?? false);
      setIsActive(draft?.isActive ?? true);
    }
    setIsEditorOpen(true);
  };

  const closeEditor = () => {
    setIsEditorOpen(false);
    setConfirmDelete(null);
    if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
    if (editingPostId) {
      const post = posts.find(p => p.id === editingPostId);
      if (post) {
        setTitle(post.title);
        setDescription(post.description || "");
        setContent(post.content);
        safeSetTipTapContent(editor, post.content || "");
        setTargetAudience(post.target_audience ? post.target_audience.split(',') : ['All']);
        setCategory(post.category || 'Update');
      }
    } else {
      setTitle("");
      setDescription("");
      setContent("");
      safeSetTipTapContent(editor, "");
      setTargetAudience([]);
      setCategory("Update");
    }
    setTimeout(() => {
      setEditingPostId(null);
      setIsSubmitting(false);
      setPreviewPost(null);
    }, 300);
    setActionRequired("No Action Required");
    setPollData(null);
    setForwardableTemplate(null);
    setImageUrl("");
    setCodeSnippet("");
    setShowCodeInput(false);
    setShowImageInput(false);
    setShowIconPicker(false);
    setDeliveryMethod("Dispatch");
    setIsUrgent(false);
    setIsActive(true);
  };

  const handleDiscardChanges = () => {
    if (!confirmDiscard) {
      setConfirmDiscard(true);
      setTimeout(() => setConfirmDiscard(false), 3000);
      return;
    }
    const draftId = editingPostId || 'new';
    setWayfinderDrafts(prev => {
      const next = { ...prev };
      delete next[draftId];
      return next;
    });
    setConfirmDiscard(false);
    if (editingPost) {
      let rawContent = (editingPost.message || editingPost.content || '').replace(/\[IMG:[\s\S]*?\]\s*/g, '').trim();
      let parsedImage = extractPostImage(editingPost) || "";
      const parsedMeta = extractDispatchMetadata(editingPost, rawContent);
      setTitle(editingPost.title);
      setDescription(editingPost.description || "");
      setTargetAudience(editingPost.target_audience ? editingPost.target_audience.split(',') : ["All"]);
      const rawCat = editingPost.category || "Update";
      setCategory(rawCat === "Info" ? "Information" : rawCat);
      setActionRequired(parsedMeta.actionRequired || "No Action Required");
      setPollData(editingPost.poll_data || null);
      setForwardableTemplate(parseForwardableCitizenTemplate(editingPost));
      setCodeSnippet(editingPost.code_snippet || "");
      setShowCodeInput(!!editingPost.code_snippet);
      setDeliveryMethod(editingPost?.category?.includes("Alert") || isPostPinned(editingPost) ? "Alert" : "Dispatch");
      setIsUrgent(isPostPinned(editingPost));
      setIsActive(editingPost.is_active !== false);
      if (updateTimeoutRef.current) clearTimeout(updateTimeoutRef.current);
      setContent(parsedMeta.cleanContent);
      safeSetTipTapContent(editor, parsedMeta.cleanContent);
      setImageUrl(parsedImage);
    } else {
      closeEditor();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    let finalContent = content;
    if (editor && !editor.isDestroyed && editorMode === "wysiwyg") {
      finalContent = getSafeEditorMarkdown(editor) || content;
      setContent(finalContent);
    }

    if (!title.trim() || !finalContent.trim()) return;

    if (pollData && (!pollData.question.trim() || pollData.options.filter(o => o.label.trim()).length < 2)) {
      alert(t("poll_err_incomplete", "Please enter a poll question and at least 2 options, or remove the poll before posting."));
      return;
    }

    setIsSubmitting(true);
    let finalCategory = category;
    if (deliveryMethod === "Alert" && !category.toLowerCase().includes("alert")) finalCategory = "Alert";
    let isPinned = deliveryMethod === "Alert" && isUrgent;
    const sanitizedPoll = pollData && pollData.question.trim() && pollData.options.filter(o => o.label.trim()).length >= 2
      ? {
          ...pollData,
          question: pollData.question.trim(),
          options: pollData.options.filter(o => o.label.trim()).map(o => ({ ...o, label: o.label.trim() }))
        }
      : null;

    const cleanedFinalContent = finalContent.replace(/\[IMG:[\s\S]*?\]\s*/g, '').trim();
    const cleanedImageUrl = imageUrl.trim().replace(/\\+$/, '').trim();
    const sanitizedTemplate: ForwardableBroadcastTemplate | null =
      forwardableTemplate && forwardableTemplate.content.trim().length > 0
        ? {
            title: (forwardableTemplate.title || title).trim(),
            description: (forwardableTemplate.description || "").trim().slice(0, 250) || null,
            content: forwardableTemplate.content.trim(),
            delivery_method: forwardableTemplate.delivery_method === "Alert" ? "Alert" : "Dispatch",
            category:
              forwardableTemplate.category ||
              (forwardableTemplate.delivery_method === "Alert" ? "Alert" : "Update"),
            is_urgent: Boolean(forwardableTemplate.is_urgent),
            action_required:
              (forwardableTemplate.action_required || "No Action Required").trim(),
            image_url: (forwardableTemplate.image_url || cleanedImageUrl || "").trim() || null,
            code_snippet: (forwardableTemplate.code_snippet || "").trim() || null,
          }
        : null;

    let payload: any = {
      title: title.trim(),
      description: description.trim() || null,
      message: cleanedImageUrl ? `[IMG:${cleanedImageUrl}]\n\n${cleanedFinalContent}` : cleanedFinalContent,
      category: finalCategory,
      target_audience: targetAudience.join(','),
      action_required: actionRequired.trim() || "No Action Required",
      poll_data: sanitizedPoll,
      forwardable_template: sanitizedTemplate,
      code_snippet: codeSnippet.trim() || null,
      is_pinned: isPinned,
      is_active: isActive
    };

    let error = null;
    let newPostId: string | null = null;
    const targetTable = 'keeper_system_broadcasts';
    const performSave = async (data: any) => {
      const payloadWithId = editingPostId ? { id: editingPostId, ...data } : data;
      let res = await supabaseAuth.from(targetTable).upsert(payloadWithId).select();

      if (!res.error && (!res.data || res.data.length === 0) && editingPostId) {
        res.error = { message: "Permission denied or post not found. Check your roles." } as any;
      }

      if (editingPostId) {
        if (!res.error) await logArchitectAction("Updated Dispatch", targetTable, data.title, undefined, "Keepers Core", true, computeAuditDiff(editingPost, data));
      } else {
        if (!res.error && res.data && res.data.length > 0) {
          newPostId = res.data[0].id;
          await logArchitectAction("Created Dispatch", targetTable, data.title, undefined, "Keepers Core", true, computeAuditDiff(null, data));
        }
      }
      return { error: res.error, data: res.data };
    };

    let resObj = await performSave(payload);
    error = resObj.error;

    if (!error) {
      if (!editingPostId && newPostId) {
        const { data: authUser } = await supabase.auth.getUser();
        if (authUser.user) {
          const teamName = "Sanctuary Foundry";
          let actionWord = "a new System Dispatch";
          if (payload.category === "Alert" || payload.category.includes("Alert")) {
            actionWord = payload.is_pinned ? "an Urgent Alert" : "a new Alert";
          } else if (payload.category === "Maintenance") {
            actionWord = "a Maintenance Notice";
          } else if (payload.category === "Update") {
            actionWord = "a new Update";
          } else if (payload.category === "Community") {
            actionWord = "a Community Announcement";
          }
          const broadcastMessage = `${teamName} has posted ${actionWord}: ${payload.title}`;
          const token = useStore.getState().session?.access_token || '';

          try {
            const { data: activeGames } = await supabaseAuth
              .from('sanctuary_games')
              .select('id')
              .not('is_active', 'eq', false);
            const spokeIds = (activeGames || []).map((g: any) => g.id).filter(Boolean);
            if (spokeIds.length > 0) {
              await Promise.allSettled(
                spokeIds.map((gid: string) =>
                  supabase.rpc('dispatch_broadcast_notifications', {
                    p_game_id: gid,
                    p_type: 'system_broadcast',
                    p_reference_id: newPostId,
                    p_message: broadcastMessage,
                    p_token: token,
                  }),
                ),
              );
            } else {
              await supabase.rpc('dispatch_broadcast_notifications', {
                p_type: 'system_broadcast',
                p_reference_id: newPostId,
                p_message: broadcastMessage,
                p_token: token,
              });
            }
            window.dispatchEvent(new CustomEvent('refresh_notifications'));
          } catch (e) {
            console.error("Failed to dispatch broadcast notifications:", e);
          }
        }
      }

      useStore.getState().setWayfinderDrafts(prev => {
        const next = { ...prev };
        delete next[editingPostId || 'new'];
        return next;
      });

      closeEditor();
      fetchPostsAndAssets();
      useStore.getState().pushStatus(editingPostId ? t("update_transmission", "Update {Dispatch}") : t("post_success", "{Dispatch} published successfully."), 'success');
    } else {
      useStore.getState().pushStatus(`Transmission Failed: ${error.message}`, 'error');
    }
    setIsSubmitting(false);
  };

  const handleDelete = async (id: string) => {
    const targetTable = 'keeper_system_broadcasts';
    const postToDelete = posts.find(p => p.id === id);

    const res = await supabaseAuth.from(targetTable).delete().eq('id', id);
    let error = res.error;

    if (!error && postToDelete) await logArchitectAction("Deleted Dispatch", targetTable, postToDelete.title || id, undefined, "Keepers Core", true, computeAuditDiff(postToDelete, null));
    fetchPostsAndAssets();
  };

  const filteredPosts = useMemo(() => {
    return posts.filter(p => {
      const searchMatch = p.title?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        (p.message || p.content)?.toLowerCase().includes(searchTerm.toLowerCase());
      const audienceMatch = filterAudience === "All" || (p.target_audience && p.target_audience.includes(filterAudience));
      const categoryMatch = filterCategory === "All" || p.category === filterCategory || ((filterCategory === "Info" || filterCategory === "Information") && (p.category === "Info" || p.category === "Information"));
      const statusMatch = filterStatus === "overview" || filterStatus === "All" || (filterStatus === "Active" ? p.is_active !== false : p.is_active === false);
      return searchMatch && audienceMatch && categoryMatch && statusMatch;
    });
  }, [posts, searchTerm, filterAudience, filterCategory, filterStatus]);

  const draftKeysStr = useMemo(() => Object.keys(wayfinderDrafts).sort().join(','), [wayfinderDrafts]);

  const renderPostCard = (post: any) => {
    const draftSet = new Set(draftKeysStr.split(','));
    const hasUnsavedEdits = draftSet.has(post.id);
    return (
      <MasonPostCard
        key={post.id}
        layout="vertical"
        post={post}
        index={0}
        onPostClick={() => openEditor(post)}
        onToggleLike={() => { }}
        hasUnsavedEdits={hasUnsavedEdits}
      />
    );
  };

  const activePosts = useMemo(() => posts.filter(p => p.is_active !== false), [posts]);
  const inactivePosts = useMemo(() => posts.filter(p => p.is_active === false), [posts]);
  const urgentAlertPosts = useMemo(
    () => activePosts.filter(p => isPostPinned(p)),
    [activePosts]
  );
  const activeAlertPosts = useMemo(
    () =>
      activePosts.filter(
        p => isPostPinned(p) || String(p.category || "").toLowerCase().includes("alert")
      ),
    [activePosts]
  );
  const draftPostList = useMemo(() => {
    const draftSet = new Set(draftKeysStr.split(',').filter(Boolean));
    return posts.filter(p => draftSet.has(p.id));
  }, [posts, draftKeysStr]);
  const hasNewDraft = Boolean(wayfinderDrafts['new']);

  const dedupedAttentionPosts = useMemo(() => {
    const seen = new Set<string>();
    const list: any[] = [];
    for (const p of [...urgentAlertPosts, ...draftPostList]) {
      if (p?.id && !seen.has(p.id)) {
        seen.add(p.id);
        list.push(p);
      }
    }
    return list;
  }, [urgentAlertPosts, draftPostList]);

  const overviewIssueCount = dedupedAttentionPosts.length + (hasNewDraft ? 1 : 0);
  const overviewMeta = formatOverviewTabMeta({
    issueCount: overviewIssueCount,
    fallbackNumber: posts.length,
    hasDanger: urgentAlertPosts.length > 0,
    t,
  });

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview"),
      ...overviewMeta,
    },
    {
      id: "Active",
      label: t("status_active", "Active"),
      icon: t("icon_cell_tower", "cell_tower"),
      number: activePosts.length.toString(),
    },
    {
      id: "Inactive",
      label: t("tab_inactive", "Inactive"),
      icon: t("icon_portable_wifi_off", "portable_wifi_off"),
      number: inactivePosts.length.toString(),
    }
  ];

  const renderNewDispatchLeadCard = () => {
    const label = wayfinderDrafts['new']
      ? t("action_unsaved_draft", "Resume Draft")
      : t("post_broadcast", "New {Dispatch}");
    return (
      <LiquidGlassAlertCard
        key="new-dispatch-lead"
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_add_circle", "add_circle")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_cell_tower", "cell_tower")}
        badgeLabel={t("wf_tab_dispatch", "Dispatches")}
        overline={t("wf_tab_dispatch", "Dispatches")}
        title={label}
        description={t(
          "dispatch_hub_desc",
          "Broadcast system updates, alerts, and telemetry across the network."
        )}
        actionLabel={label}
        actionIcon={t("icon_add", "add")}
        actionVariant="glass"
        onAction={() => openEditor()}
        onClick={() => openEditor()}
      />
    );
  };

  const renderLanding = () => {
    const attentionCards = [
      ...(hasNewDraft ? [renderNewDispatchLeadCard()] : []),
      ...dedupedAttentionPosts.map(renderPostCard),
    ].slice(0, 3);

    return (
      <HubOverviewLanding
        needsAttention={attentionCards}
        needsAttentionSeverity={urgentAlertPosts.length > 0 ? "danger" : "warning"}
        needsAttentionSubtitle={t(
          "keepers_dispatch_attention_sub",
          "Active urgent alerts and unsaved {dispatch} drafts requiring review."
        )}
        quickActions={[
          {
            id: "qa_new_broadcast",
            icon: t("icon_add_circle", "add_circle"),
            iconColorClass: "text-[var(--warning)]",
            title: hasNewDraft
              ? t("action_unsaved_draft", "Resume Draft")
              : t("post_broadcast", "New {Dispatch}"),
            subtitle: t(
              "keepers_qa_new_broadcast_sub",
              "Compose a system broadcast or Wayfinder directive"
            ),
            onClick: () => openEditor(),
          },
          {
            id: "qa_active_alerts",
            icon: t("icon_campaign", "campaign"),
            iconColorClass: "text-[var(--danger)]",
            isAlert: urgentAlertPosts.length > 0,
            title: t("keepers_qa_global_alerts_title", "Active Global Alerts"),
            subtitle: `${activeAlertPosts.length} ${t("status_active", "Active")}${
              urgentAlertPosts.length > 0
                ? ` • ${urgentAlertPosts.length} ${t("urgent", "Urgent")}`
                : ""
            }`,
            onClick: () => {
              setFilterCategory("Alert");
              setFilterStatus("Active");
            },
          },
          {
            id: "qa_community_dispatches",
            icon: t("icon_cell_tower", "cell_tower"),
            iconColorClass: "text-[var(--accent)]",
            title: t("keepers_qa_community_dispatches", "Community {Dispatches}"),
            subtitle: `${activePosts.length} ${t("status_active", "Active")}`,
            onClick: () => {
              setFilterCategory("All");
              setFilterStatus("Active");
            },
          },
          {
            id: "qa_inactive_archive",
            icon: t("icon_portable_wifi_off", "portable_wifi_off"),
            iconColorClass: "text-[var(--subtext)]",
            title: t("keepers_qa_inactive_archive", "Inactive Archive"),
            subtitle: `${inactivePosts.length} ${t("tab_inactive", "Inactive")}`,
            onClick: () => {
              setFilterCategory("All");
              setFilterStatus("Inactive");
            },
          },
        ]}
      >
        <HubOverviewSection
          icon={t("icon_cell_tower", "cell_tower")}
          iconColorClass="text-[var(--accent)]"
          title={t("recent_active_transmissions", "Recent Active {Dispatches}")}
          subtitle={t(
            "dispatch_hub_desc",
            "Broadcast system updates, alerts, and telemetry across the network."
          )}
          onJump={() => {
            setFilterCategory("All");
            setFilterStatus("Active");
          }}
          jumpTooltip={t("status_active", "Active")}
          isEmpty={false}
        >
          {renderNewDispatchLeadCard()}
          {activePosts.slice(0, 2).map(renderPostCard)}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_portable_wifi_off", "portable_wifi_off")}
          iconColorClass="text-[var(--subtext)]"
          title={t("recent_inactive_transmissions", "Recent Archived {Dispatches}")}
          subtitle={t(
            "keepers_inactive_dispatches_sub",
            "Retired broadcasts and historical system notices."
          )}
          onJump={() => {
            setFilterCategory("All");
            setFilterStatus("Inactive");
          }}
          jumpTooltip={t("tab_inactive", "Inactive")}
          isEmpty={inactivePosts.length === 0}
          emptyIcon={t("icon_feed", "feed")}
          emptyTitle={t("no_transmissions", "No {Dispatches} Found")}
        >
          {inactivePosts.slice(0, 3).map(renderPostCard)}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const contentBlock = (
    <ElevatedHubLayout
      headerTitle={t("wf_tab_dispatch", "Dispatches")}
      headerSubtitle={t("system_broadcasts", "System Broadcasts")}
      headerIcon={t("icon_satellite_alt", "satellite_alt")}
      headerIconColorClass="theme-text-accent"
      hideHeader={isSidePanel}
      search={searchTerm}
      onSearchChange={setSearchTerm}
      searchPlaceholder={t("mason_search_placeholder", "Search {dispatches}...")}
      hideSearch={filterStatus === 'overview'}
      tabs={tabs}
      activeTab={filterStatus === 'overview' ? 'overview' : filterStatus}
      onTabChange={(id) => setFilterStatus(id as any)}
      primaryPopover={
        filterStatus !== 'overview' ? {
          icon: t("icon_tune", "tune"),
          label: t("filters", "Filters"),
          content: (
            <div className="flex flex-col w-[300px] p-4 max-w-[calc(100vw-40px)] gap-4">
              <div className="flex flex-col gap-2">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">{t("category", "Category")}</span>
                <CustomDropdown
                  flat={true}
                  variant="pill"
                  disableTint={true}
                  value={filterCategory}
                  onChange={(v: string[]) => setFilterCategory(v[0])}
                  options={[
                    { id: "All", label: t("all_classes", "All Categories") },
                    { id: "Update", label: t("category_update", "Update") },
                    { id: "Information", label: t("category_info", "Information") },
                    { id: "Event", label: t("category_event", "Event") },
                    { id: "Alert", label: t("category_alert", "Alert") },
                    { id: "Game Version Alert", label: t("category_game_version_alert", "Game Version Alert") },
                    { id: "Malware Alert", label: t("category_malware_alert", "Malware Alert") },
                    { id: "Artifact Alert", label: t("category_artifact_alert", "{Mod} Alert") }
                  ]}
                />
              </div>
            </div>
          )
        } : undefined
      }
    >
      {filterStatus === 'overview' ? renderLanding() : (() => {
        const showLead =
          filterStatus === "Active" && !searchTerm.trim() && filterCategory === "All";
        return (
          <div className="flex flex-col gap-4">
            {!showLead && filteredPosts.length === 0 ? (
              <EmptyState icon={t("icon_cell_tower", "cell_tower")} title={t("no_transmissions", "No {Dispatches} Found")} className="col-span-full py-16" />
            ) : (
              <div className="sa-card-grid">
                {showLead && renderNewDispatchLeadCard()}
                {filteredPosts.map(renderPostCard)}
              </div>
            )}
          </div>
        );
      })()}
    </ElevatedHubLayout>
  );

  const wrappedContent = isSidePanel ? (
    <SidePanel
      isOpen={isOpen!}
      onClose={onClose!}
      title={t("wf_tab_dispatch", "Dispatches")}
      subtitle={t("system_broadcasts", "System Broadcasts")}
      icon={t("icon_satellite_alt", "satellite_alt")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[90vw] max-w-[1200px]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={t("icon_satellite_alt", "satellite_alt")}
          overline={t("wf_tab_dispatch", "Dispatches")}
          title={t("system_broadcasts", "System Broadcasts")}
          description={t("dispatch_hub_desc", "Broadcast system updates, alerts, and telemetry across the network.")}
          variant="accent"
        />
        {contentBlock}
      </div>
    </SidePanel>
  ) : contentBlock;

  return (
    <>
      {wrappedContent}

      {isEditorOpen && (
        <>
          <SidePanel
            isOpen={isEditorOpen}
            onClose={closeEditor}
            icon={t("icon_cell_tower", "cell_tower")}
            iconColorClass="text-[var(--accent)]"
            widthClass="w-[90vw] md:w-[800px]"
            title={editingPostId ? t("update_transmission", "Update {Dispatch}") : t("post_broadcast", "New {Dispatch}")}
            subtitle={editingPostId ? t("editing_record", "Editing {Dispatch}") : t("composing_broadcast", "Create New {Dispatch}")}
            headerActions={
              <>
                <PanelHeaderGroup>
                  {editingPostId && confirmDelete === editingPostId ? (
                    <>
                      <PanelHeaderButton
                        onClick={(e: any) => { e.stopPropagation(); handleDelete(editingPostId); setConfirmDelete(null); closeEditor(); }}
                        disabled={isSubmitting}
                        tooltip={t("confirm", "Confirm")}
                        icon={t("icon_delete_forever", "delete_forever")}
                        variant="danger"
                        className="animate-pulse"
                      />
                      <PanelHeaderButton
                        onClick={(e: any) => { e.stopPropagation(); setConfirmDelete(null); }}
                        disabled={isSubmitting}
                        tooltip={t("cancel", "Cancel")}
                        icon={t("icon_undo", "undo")}
                      />
                    </>
                  ) : confirmDiscard ? (
                    <>
                      <PanelHeaderButton
                        onClick={handleDiscardChanges}
                        disabled={isSubmitting}
                        tooltip={t("ui_confirm_discard", "Confirm Discard")}
                        icon={t("icon_warning", "warning")}
                        variant="danger"
                        className="animate-pulse"
                      />
                      <PanelHeaderButton
                        onClick={() => setConfirmDiscard(false)}
                        disabled={isSubmitting}
                        tooltip={t("cancel", "Cancel")}
                        icon={t("icon_undo", "undo")}
                      />
                    </>
                  ) : (
                    <PanelHeaderButton
                      onClick={handleSubmit}
                      disabled={isSubmitting || !title || !content}
                      tooltip={isSubmitting ? t("btn_saving", "Saving...") : (editingPostId ? t("save", "Save Changes") : t("btn_publish", "Publish"))}
                      icon={isSubmitting ? t("icon_sync", "sync") : t("icon_send", "send")}
                      variant={((editingPostId || 'new') && wayfinderDrafts[editingPostId || 'new']) ? "warning" : "accent"}
                      className={isSubmitting ? "animate-pulse" : ""}
                    />
                  )}
                </PanelHeaderGroup>
                <PanelHeaderGroup overflow>
                  <PanelHeaderButton
                    onClick={() => setIsActive(!isActive)}
                    tooltip={isActive ? t("mark_inactive", "Mark Inactive") : t("mark_active", "Mark Active")}
                    icon={isActive ? t("icon_sensors", "sensors") : t("icon_sensors_off", "sensors_off")}
                    variant={isActive ? "success" : "default"}
                    isActive={isActive}
                  />
                  {Boolean((editingPostId || 'new') && wayfinderDrafts[editingPostId || 'new']) && !confirmDiscard && (
                    <PanelHeaderButton
                      onClick={handleDiscardChanges}
                      disabled={isSubmitting}
                      tooltip={t("ui_btn_discard_edits", "Discard Edits")}
                      icon={t("icon_undo", "undo")}
                      variant="danger"
                    />
                  )}
                  {editingPostId && confirmDelete !== editingPostId && (
                    <PanelHeaderButton
                      onClick={(e: any) => { e.stopPropagation(); setConfirmDelete(editingPostId); }}
                      disabled={isSubmitting}
                      tooltip={t("purge", "{Delete}")}
                      icon={t("icon_delete", "delete")}
                      variant="danger"
                    />
                  )}
                </PanelHeaderGroup>
              </>
            }
          >
            <div className="flex flex-col gap-4 mt-1 relative z-10 w-full pb-8 animate-in fade-in slide-in-from-bottom-2 duration-300">
              <UniversalGroup title={t("metadata", "Metadata")} icon={t("icon_tune", "tune")}>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest ml-1">{t("post_title", "Post Title")}</label>
                    <input value={title} onChange={e => setTitle(e.target.value)} placeholder={t("post_title", "Title")} className="w-full h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent transition-all" />
                  </div>
                  <div className="flex flex-col gap-1.5 flex-1">
                    <div className="flex justify-between items-center mx-1">
                      <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest">{t("post_description", "Short Summary")}</label>
                      <span className={`text-[9px] font-black ${description.length >= 250 ? 'text-[var(--warning)]' : 'text-[var(--subtext)] opacity-60'}`}>{description.length}/250</span>
                    </div>
                    <input maxLength={250} value={description} onChange={e => setDescription(e.target.value)} placeholder={t("post_description_ph", "Brief summary shown on cards...")} className="w-full h-11 glass-surface rounded-xl px-4 text-[var(--text)] text-xs font-bold focus:outline-none focus:theme-border-accent transition-all" />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest ml-1">{t("trans_type", "Transmission Type")}</label>
                    <div className="h-11">
                      <CustomDropdown
                        disableTint={true}
                        searchable={false}
                        value={deliveryMethod === "Dispatch" ? "Dispatch" : (isUrgent ? "UrgentAlert" : "Alert")}
                        onChange={(v: string[]) => {
                          const mode = v[0];
                          if (mode === "Dispatch") {
                            setDeliveryMethod("Dispatch");
                            setIsUrgent(false);
                            if (["System Alert", "Security Alert", "Alert"].includes(category)) setCategory("Update");
                          } else if (mode === "UrgentAlert") {
                            setDeliveryMethod("Alert");
                            setIsUrgent(true);
                            if (["Announcement", "Blog", "Press", "Update", "Maintenance", "Information"].includes(category)) setCategory("Alert");
                          } else {
                            setDeliveryMethod("Alert");
                            setIsUrgent(false);
                            if (["Announcement", "Blog", "Press", "Update", "Maintenance", "Information"].includes(category)) setCategory("Alert");
                          }
                        }}
                        options={[
                          { id: "Dispatch", label: t("dispatch", "Dispatch") },
                          { id: "Alert", label: t("standard_alert", "Standard Alert") },
                          { id: "UrgentAlert", label: t("urgent_alert", "Urgent Alert") }
                        ]}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest ml-1">{t("category", "Category")}</label>
                    <div className="h-11">
                      <CustomDropdown disableTint={true}
                        searchable={true}
                        allowCustom={true}
                        value={category}
                        onChange={(v: string[]) => setCategory(v[0])}
                        options={
                          deliveryMethod === "Alert" ? [
                            { id: "Alert", label: t("category_alert", "Alert") },
                            { id: "Game Version Alert", label: t("category_game_version_alert", "Game Version Alert") },
                            { id: "Malware Alert", label: t("category_malware_alert", "Malware Alert") },
                            { id: "Artifact Alert", label: t("category_artifact_alert", "{Mod} Alert") }
                          ] : [
                            { id: "Update", label: t("category_update", "Update") },
                            { id: "Information", label: t("category_info", "Information") },
                            { id: "Event", label: t("category_event", "Event") }
                          ]
                        }
                        placeholder={t("auto_select_category", "Select category...")}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 w-full">
                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest ml-1">{t("wf_target_audience", "Target Audience")}</label>
                    <div className="h-11">
                      <CustomDropdown disableTint={true}
                        multiSelect={true}
                        searchable={true}
                        value={targetAudience}
                        onChange={setTargetAudience}
                        displayLabel={
                          targetAudience.includes("All") ||
                          (communityOptions.length > 0 &&
                            communityOptions.every((opt) => targetAudience.includes(opt)))
                            ? t("all", "All")
                            : undefined
                        }
                        options={communityOptions.map(name => ({ id: name, label: name }))}
                        placeholder={t("auto_select_audience", "Select audience...")}
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5 flex-1">
                    <label className="text-[9px] font-black text-[var(--subtext)] opacity-60 uppercase tracking-widest ml-1">{t("action_required", "Action Required")}</label>
                    <div className="h-11">
                      <CustomDropdown disableTint={true}
                        searchable={true}
                        allowCustom={true}
                        value={actionRequired}
                        onChange={(v: string[]) => setActionRequired(v[0] || "No Action Required")}
                        options={[
                          { id: "No Action Required", label: t("dispatch_action_none", "No Action Required") },
                          { id: "Review Required", label: t("dispatch_action_review", "Review Required") },
                          { id: "Review Prior to Updating", label: t("dispatch_action_review_prior", "Review Prior to Updating") },
                          { id: "Update Required", label: t("dispatch_action_update", "Update Required") },
                          { id: "Global Alerts - Elevated Malware Risk", label: t("dispatch_action_elevated_malware", "Global Alerts - Elevated Malware Risk") },
                          { id: "Clarify with Oversight & Architect Teams", label: t("dispatch_action_clarify", "Clarify with Oversight & Architect Teams") }
                        ]}
                        placeholder={t("dispatch_ph_action_required", "Select or type action required...")}
                      />
                    </div>
                  </div>
                </div>
              </UniversalGroup>

              <UnifiedPostBodyEditor
                mode={editorMode}
                onModeChange={setEditorMode}
                content={content}
                onContentChange={setContent}
                editor={editor}
                placeholder={t("post_content", "{Dispatch} Body...")}
              />

              <PostAttachmentsManager
                content={content}
                onContentChange={setContent}
                editor={editor}
                onOpenAssetLinker={() => setIsAssetPanelOpen(true)}
                imageUrl={imageUrl}
                onImageUrlChange={setImageUrl}
                showCodeInput={showCodeInput}
                onToggleCodeInput={setShowCodeInput}
                codeSnippet={codeSnippet}
                onCodeSnippetChange={setCodeSnippet}
                pollData={pollData}
                onPollDataChange={setPollData}
              />

              <ForwardableCitizenTemplateBuilder
                template={forwardableTemplate}
                onChange={setForwardableTemplate}
                onPrefillFromCurrent={() => {
                  const liveMd =
                    editor && !editor.isDestroyed && editorMode === "wysiwyg"
                      ? getSafeEditorMarkdown(editor) || content
                      : content;
                  return {
                    title: title.trim(),
                    description: description.trim().slice(0, 250),
                    content: liveMd.replace(/\[IMG:[\s\S]*?\]\s*/g, "").trim(),
                    delivery_method: deliveryMethod,
                    category,
                    is_urgent: isUrgent,
                    action_required:
                      actionRequired &&
                      !actionRequired.toLowerCase().includes("oversight & architect")
                        ? actionRequired
                        : "No Action Required",
                    image_url: imageUrl.trim(),
                    code_snippet: codeSnippet.trim(),
                  };
                }}
              />
            </div>
          </SidePanel>
        </>
      )}

      <LinkAssetSidePanel
        isOpen={isAssetPanelOpen}
        onClose={() => setIsAssetPanelOpen(false)}
        onAssetSelect={handleLinkAsset}
        widthClass="w-[90vw] md:w-[800px]"
        backdropZ="z-[50000]"
        panelZ="z-[50001]"
      />

      {previewPost && (
        <MasonPostViewer
          post={{ ...previewPost, content: previewPost.message || previewPost.content || '' }}
          onClose={() => setPreviewPost(null)}
          userId={session?.user?.id || ''}
          onOpenMasonProfile={undefined}
          onAssetClick={(type: string, id: string) => setActiveAsset({ type, id })}
        />
      )}

      {activeAsset && <AssetPreviewSidebar assetType={activeAsset.type} assetId={activeAsset.id} onClose={() => setActiveAsset(null)} />}
    </>
  );
}
