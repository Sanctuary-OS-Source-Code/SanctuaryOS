import { useStore } from "../store";
import { useState, useEffect } from "react";
import { useLexicon } from "../LexiconContext";
import {
  supabase,
  supabaseAuth,
  getBrandConfig,
  fetchActiveSpokeDisplayHandle,
  resolveActiveSpokeDisplayHandle,
} from "../supabase";
import {
  SidePanel,
  SidePanelHeroCard,
  UniversalGroup,
  StatBox,
  ActionButton,
  CustomDropdown,
  HoverTooltip,
  handleOpenUrl,
  renderTextWithIcons,
  PanelHeaderGroup,
  PanelHeaderButton,
  VAULT_CHIP_CLASS,
  SidePanelFilterBar,
  DashboardStatTile,
} from "../shared";
import { UniversalInput, UniversalTextArea, SidePanelPillToggle } from "../components/universal/UniversalLayout";
import {
  DEFAULT_KEEPER_EMAIL_RESPONSE_TEMPLATES,
  dispatchKeeperCustomEmail,
  getKeepersPipelineConfig,
  KeeperEmailResponseTemplate,
  normalizeLegacySenderName,
  resolveKeeperEmailResponseTemplates,
  getSupporterState,
  findAnyActiveMasonSupporterPasses,
  isSpokeSupporter,
  isFoundryPatron,
} from "../utils/supporterManager";
import { UniversalCard } from "../components/universal/UniversalCard";
import {
  getTicketSupporterFlags,
  parseTicketPresentation,
  TicketSupporterFallback,
} from "../components/universal/SupportTicketCard";
import {
  hydrateSpokeTargetsForIdentifiers,
  makeTargetLookupKey,
  normalizeExternalUrl,
  type ResolvedDmcaTargetEntry,
} from "../hub-components/compliance/dmcaQueueHelpers";
import {
  SpokeTargetDossierSidePanel,
  type SpokeTargetPreResolvedMeta,
} from "../landing/SpokeTargetDossierSidePanel";
import type { LegalTargetItem } from "../landing/DmcaAndLegalFlowSteps";
import {
  maskEmailAddress,
  maskEmailsInText,
  getEmailDispatchStatusMeta,
  formatEmailProviderLabel,
} from "../utils/sanctuaryEmailTemplates";
import TicketLogViewer from "./TicketLogViewer";
import EmailConversationSidePanel from "../hub-components/keepers-email/EmailConversationSidePanel";
import {
  approvePartnerSpokeApplication,
  formatCompactSpokeHost,
  getFullSpokeBootstrapSql,
  recordKeeperPartnerExternalUserTest,
  validateApplyingSpokeDatabase,
  type SpokeApplicationValidationReport,
} from "../utils/spokeHealthClient";
import {
  PartnerOnboardingChecklistCard,
  SpokeApplicationValidationCard,
} from "../components/PartnerOnboardingChecklist";
import { computePartnerOnboardingModel } from "../utils/partnerOnboardingChecklist";
import { mountApplyingSpokeExternalUserPreview } from "../utils/externalUserPreview";

function PartnerApplicationKeeperApprovalBox({
  t,
  ticket,
  defaultGameName,
  defaultSchemaId,
  isApprovedForConnect,
  isAlreadyConnected,
  onApproved,
  onTicketUpdated,
}: {
  t: any;
  ticket: any;
  defaultGameName: string;
  defaultSchemaId: string;
  isApprovedForConnect: boolean;
  isAlreadyConnected: boolean;
  onApproved: () => void;
  onTicketUpdated?: (updatedTicket: any) => void;
}) {
  const pushStatus = useStore((s: any) => s.pushStatus);
  const pApp = ticket?.metadata?.partner_application || {};
  const [gameName, setGameName] = useState(defaultGameName);
  const [schemaId, setSchemaId] = useState(defaultSchemaId);
  const [founderIdInput, setFounderIdInput] = useState(
    String(pApp.approved_founder_username || ticket?.author_id || pApp.lead_contact || "")
  );
  const [keeperNote, setKeeperNote] = useState(String(pApp.approval_note || ""));
  const [approving, setApproving] = useState(false);
  const [markingUserTest, setMarkingUserTest] = useState(false);
  const [connectingPreview, setConnectingPreview] = useState(false);

  const hasPublicCoords = Boolean(pApp.supabase_url && pApp.supabase_anon_key);
  const isExternalUserTested = Boolean(
    pApp.external_user_test_verified ||
    pApp.onboarding_checklist?.keeper_external_user_tested
  );

  useEffect(() => {
    setGameName(defaultGameName);
    setSchemaId(defaultSchemaId);
    setFounderIdInput(
      String(pApp.approved_founder_username || ticket?.author_id || pApp.lead_contact || "")
    );
    setKeeperNote(String(pApp.approval_note || ""));
  }, [ticket?.id, defaultGameName, defaultSchemaId]);

  const handleConnectExternalUserPreview = async () => {
    if (!hasPublicCoords) return;
    setConnectingPreview(true);
    try {
      await mountApplyingSpokeExternalUserPreview({
        ticketId: String(ticket.id),
        gameTitle: gameName.trim() || defaultGameName,
        schemaId: schemaId.trim() || defaultSchemaId,
        supabaseUrl: String(pApp.supabase_url),
        supabaseAnonKey: String(pApp.supabase_anon_key),
        uplinkBundle: pApp.uplink_bundle || undefined,
      });
    } catch (err: any) {
      pushStatus(
        err?.message ||
        t("spoke_preview_mount_err", "Failed to mount external {Citizen} preview."),
        "error"
      );
      setConnectingPreview(false);
    }
  };

  const handleMarkExternalUserTestVerified = async () => {
    setMarkingUserTest(true);
    try {
      const res = await recordKeeperPartnerExternalUserTest({
        ticketId: String(ticket.id),
        verified: true,
        note: keeperNote.trim() || undefined,
      });
      if (!res?.success || res?.validation_failed) {
        pushStatus(
          res?.error ||
          t(
            "spoke_val_failed_err",
            "Database or RLS validation failed on external check."
          ),
          "error"
        );
        return;
      }
      if (res?.ticket) {
        onTicketUpdated?.(res.ticket);
      }
      pushStatus(
        t(
          "spoke_preview_verified_toast",
          "External {Citizen}-mode test & live RLS audit recorded on shared onboarding checklist!"
        ),
        "success"
      );
    } catch (err: any) {
      pushStatus(
        err?.message ||
        t("spoke_preview_verify_err", "Failed to record external user test verification."),
        "error"
      );
    } finally {
      setMarkingUserTest(false);
    }
  };

  const handleApprove = async () => {
    if (!gameName.trim() || !schemaId.trim()) return;
    setApproving(true);
    try {
      const res = await approvePartnerSpokeApplication({
        ticketId: String(ticket.id),
        gameName: gameName.trim(),
        schemaId: schemaId.trim().toUpperCase(),
        founderIdentifier: founderIdInput.trim(),
        supabaseUrl: pApp.supabase_url || "",
        supabaseAnonKey: pApp.supabase_anon_key || "",
        keeperNote: keeperNote.trim(),
      });
      pushStatus(
        res?.founder_linked
          ? t(
            "spoke_app_approved_toast",
            "Partner Spoke approved! Direct Connect setup is now unlocked for the Founding Wayfinder."
          )
          : t(
            "spoke_app_approved_no_user_toast",
            "Partner Spoke slot provisioned. Link a registered Hub account handle or UUID to unlock self-serve Direct Connect."
          ),
        "success"
      );
      onApproved();
    } catch (err: any) {
      pushStatus(
        err?.message || t("spoke_app_approve_failed", "Failed to approve Partner Spoke application."),
        "error"
      );
    } finally {
      setApproving(false);
    }
  };

  return (
    <div className="p-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col gap-3 mt-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="material-symbols-outlined !text-[18px] text-[var(--accent)]">
            {t("icon_rocket_launch", "rocket_launch")}
          </span>
          <span className="text-xs font-black uppercase tracking-wider text-[var(--text)]">
            {t("spoke_app_keeper_approval_hdr", "Partner Spoke Onboarding & Direct Connect Approval")}
          </span>
        </div>
        {isApprovedForConnect && (
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${isAlreadyConnected ? "text-[var(--success)]" : "text-[var(--warning)]"
                }`}
            >
              {isAlreadyConnected
                ? t("icon_verified", "verified")
                : t("icon_link", "link")}
            </span>
            <span
              className={
                isAlreadyConnected ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            >
              {isAlreadyConnected
                ? t("spoke_app_status_connected", "Connected")
                : t("spoke_app_status_awaiting_connect", "Approved • Direct Connect")}
            </span>
          </span>
        )}
      </div>

      <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
        {t(
          "spoke_app_keeper_approval_desc_v2",
          "Connect externally to the applying Spoke as a regular {Citizen} (zero special permissions) to confirm live operation, then approve to provision a Pre-Launch slot and unlock Split-Custody Direct Connect."
        )}
      </p>

      {hasPublicCoords && (
        <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text)] flex items-center gap-1.5">
              <span className="material-symbols-outlined !text-[16px] text-[var(--warning)]">
                {t("icon_person_check", "person_check")}
              </span>
              <span>
                {t(
                  "spoke_preview_keeper_box_hdr",
                  "Pre-Onboarding External {Citizen} Test (Zero Special Permissions)"
                )}
              </span>
            </span>
            <span className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${isExternalUserTested ? "text-[var(--success)]" : "text-[var(--warning)]"
                  }`}
              >
                {isExternalUserTested
                  ? t("icon_verified", "verified")
                  : t("icon_pending_actions", "pending_actions")}
              </span>
              <span
                className={
                  isExternalUserTested ? "text-[var(--success)]" : "text-[var(--warning)]"
                }
              >
                {isExternalUserTested
                  ? t("spoke_preview_chip_verified", "{Citizen} Test Verified")
                  : t("spoke_preview_chip_ready", "Ready to Test")}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
            <ActionButton
              variant="glass"
              icon={
                connectingPreview
                  ? t("icon_sync", "sync")
                  : t("icon_open_in_new", "open_in_new")
              }
              label={t(
                "spoke_preview_connect_user_btn",
                "Connect as {Citizen}"
              )}
              disabled={connectingPreview}
              onClick={handleConnectExternalUserPreview}
              className="w-full justify-center !py-2"
            />
            <ActionButton
              variant={isExternalUserTested ? "glass" : "accent"}
              icon={
                markingUserTest
                  ? t("icon_sync", "sync")
                  : t("icon_task_alt", "task_alt")
              }
              label={
                isExternalUserTested
                  ? t("spoke_preview_reconfirm_btn", "Re-Verify {Citizen} Test & RLS")
                  : t("spoke_preview_mark_ok_btn", "Mark {Citizen} Test Verified")
              }
              disabled={markingUserTest}
              onClick={handleMarkExternalUserTestVerified}
              className="w-full justify-center !py-2"
            />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <UniversalInput
          label={t("ui_game_name", "Game Workspace Name")}
          type="text"
          value={gameName}
          onChange={setGameName}
          placeholder={t("ph_game_name", "e.g. My Community Game")}
        />
        <UniversalInput
          label={t("ui_schema_id", "Schema ID")}
          type="text"
          value={schemaId}
          onChange={(v) => setSchemaId(v.toUpperCase())}
          placeholder={t("ph_schema_id", "e.g. CUSTOM_ENGINE")}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <UniversalInput
          label={t("spoke_founder_label", "Founding Community Manager (Username or UUID)")}
          type="text"
          value={founderIdInput}
          onChange={setFounderIdInput}
          placeholder={t("spoke_founder_ph", "Hub username, email, or UUID")}
        />
        <UniversalInput
          label={t("spoke_app_approval_note_lbl", "Approval Note (Optional)")}
          type="text"
          value={keeperNote}
          onChange={setKeeperNote}
          placeholder={t("spoke_app_approval_note_ph", "Visible in onboarding status...")}
        />
      </div>

      <ActionButton
        variant="accent"
        icon={approving ? t("icon_sync", "sync") : t("icon_rocket_launch", "rocket_launch")}
        disabled={approving || !gameName.trim() || !schemaId.trim()}
        onClick={handleApprove}
        className="w-full justify-center !py-2.5"
      >
        {approving
          ? t("loading", "Approving...")
          : isApprovedForConnect
            ? t("spoke_app_update_approval_btn", "Update Onboarding Slot")
            : t("spoke_app_approve_direct_btn", "Approve & Unlock Founder Direct Connect")}
      </ActionButton>
    </div>
  );
}

type DefaultTicketDossierAction = "RESOLVED" | "REJECTED" | "ESCALATED" | "PENDING";

interface TicketDossierProps<
  TAction extends string = DefaultTicketDossierAction,
> {
  isOpen: boolean;
  onClose: () => void;
  ticket: any | null;
  tableName?: string;
  onTakeAction?: (
    actionType: TAction,
    reason: string,
    escalatedScope?: string | null
  ) => void;
  onReplyAdded?: (newMetadata?: any) => void;
  onEditMetadata?: (hash: string) => void;
  isReadOnly?: boolean;
  canReply?: boolean;
  availableActions?: TAction[];
  onClaim?: () => void;
  onRelease?: () => void;
  currentUserId?: string;
}

export default function TicketDossierSidePanel<
  TAction extends string = DefaultTicketDossierAction,
>({
  isOpen,
  onClose,
  ticket,
  tableName = "sanctuary_tickets",
  onTakeAction,
  isReadOnly = false,
  canReply = false,
  availableActions = [
    "RESOLVED",
    "REJECTED",
    "ESCALATED",
    "PENDING",
  ] as unknown as TAction[],
  onReplyAdded,
  onEditMetadata,
  onClaim,
  onRelease,
  currentUserId,
}: TicketDossierProps<TAction>) {
  const { t } = useLexicon();
  const [reason, setReason] = useState("");
  const [replyText, setReplyText] = useState("");
  const [authorName, setAuthorName] = useState(t("loading", "Loading..."));
  const [isAuthorPatron, setIsAuthorPatron] = useState(false);
  const [localAuthorFallback, setLocalAuthorFallback] = useState<
    TicketSupporterFallback | undefined
  >(undefined);
  const [replies, setReplies] = useState<any[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fetchedTargetModName, setFetchedTargetModName] = useState<string | null>(null);
  const [hydratedDmcaTargets, setHydratedDmcaTargets] = useState<
    Record<string, ResolvedDmcaTargetEntry>
  >({});
  const [hydratedGamesMap, setHydratedGamesMap] = useState<Record<string, any>>({});
  const [dossierTarget, setDossierTarget] = useState<{
    item: LegalTargetItem;
    spokeGame: any | null;
    preResolved?: SpokeTargetPreResolvedMeta;
  } | null>(null);
  const [selectedAction, setSelectedAction] = useState<string>("");
  const [escalatedScope, setEscalatedScope] = useState<string>("");
  const [isInternalNoteMode, setIsInternalNoteMode] = useState(false);
  const [internalNotes, setInternalNotes] = useState<any[]>([]);
  const [specialistIds, setSpecialistIds] = useState<string[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<any[]>([]);
  const [isUpdatingSpecialists, setIsUpdatingSpecialists] = useState(false);
  const storeUserRole = useStore((s) => s.userRole);
  const storeOsRole = useStore((s) => s.osRole);
  const [sendEmailCopy, setSendEmailCopy] = useState(false);
  const [emailRecipient, setEmailRecipient] = useState("");
  const [revealContactEmail, setRevealContactEmail] = useState(false);
  const brand = getBrandConfig();
  const defaultSenderName = brand.appTitle || "Sanctuary OS";
  const [senderIdentityLabel, setSenderIdentityLabel] = useState(defaultSenderName);
  const [responseTemplates, setResponseTemplates] = useState<KeeperEmailResponseTemplate[]>(
    () => DEFAULT_KEEPER_EMAIL_RESPONSE_TEMPLATES.map((tpl) => ({ ...tpl }))
  );
  const [activeDispatchThread, setActiveDispatchThread] = useState<{
    threadId?: string | null;
    dispatchId?: string | null;
    subject?: string;
  } | null>(null);
  const [livePartnerTicketOverride, setLivePartnerTicketOverride] = useState<any | null>(null);
  const [livePartnerValidation, setLivePartnerValidation] =
    useState<SpokeApplicationValidationReport | null>(null);
  const [isRevalidatingPartnerDb, setIsRevalidatingPartnerDb] = useState(false);
  const [partnerValidationErr, setPartnerValidationErr] = useState<string | null>(null);
  const [activeDossierTab, setActiveDossierTab] = useState<
    "details" | "validation" | "checklist" | "discussion"
  >("details");

  useEffect(() => {
    setActiveDossierTab("details");
    setLivePartnerTicketOverride(null);
    setLivePartnerValidation(
      ticket?.metadata?.partner_application?.validation_report || null
    );
    setPartnerValidationErr(null);
  }, [ticket?.id]);

  useEffect(() => {
    setRevealContactEmail(false);
    setDossierTarget(null);
    const isKeepersTicket = (ticket?.table_name || tableName) === "keeper_tickets";
    if (!ticket) {
      setSendEmailCopy(false);
      setEmailRecipient("");
      setHydratedDmcaTargets({});
      setHydratedGamesMap({});
      return;
    }

    const parsedTicket = parseTicketPresentation(ticket, t);
    const targetModToken = ticket?.target_mod_id || ticket?.metadata?.target_mod_id;
    const dmcaIds = parsedTicket.dmca?.targetIdentifiers || [];
    const spokeIdToResolve =
      parsedTicket.dmca?.targetSpokeId ||
      ticket?.metadata?.target_spoke_id ||
      ((): string | null => {
        const st = useStore.getState();
        const ws = Array.isArray(st.workspaces)
          ? st.workspaces.find((w: any) => w.id === st.activeWorkspaceId)
          : null;
        return ws?.game_id ? String(ws.game_id) : null;
      })();

    if ((dmcaIds.length > 0 || targetModToken) && spokeIdToResolve) {
      hydrateSpokeTargetsForIdentifiers([
        {
          targetSpokeId: spokeIdToResolve,
          identifiers: [
            ...dmcaIds,
            ...(targetModToken ? [String(targetModToken)] : []),
          ],
        },
      ])
        .then((res) => {
          setHydratedGamesMap(res.gamesMap);
          setHydratedDmcaTargets(res.resolvedTargetsMap);
        })
        .catch(() => { });
    } else if (dmcaIds.length > 0 && parsedTicket.dmca?.targetScope) {
      supabaseAuth
        .from("sanctuary_games")
        .select("id, name, schema_id, supabase_url, supabase_anon_key, icon")
        .ilike("name", parsedTicket.dmca.targetScope)
        .limit(1)
        .then(
          ({ data: matchingGames }) => {
            const matchedId = matchingGames?.[0]?.id;
            if (!matchedId) return;
            hydrateSpokeTargetsForIdentifiers(
              [{ targetSpokeId: String(matchedId), identifiers: dmcaIds }],
              { [String(matchedId)]: matchingGames[0] }
            )
              .then((res) => {
                setHydratedGamesMap(res.gamesMap);
                setHydratedDmcaTargets(res.resolvedTargetsMap);
              })
              .catch(() => { });
          },
          () => { }
        );
    } else {
      setHydratedDmcaTargets({});
    }

    if (!isKeepersTicket) {
      setSendEmailCopy(false);
      setEmailRecipient("");
      return;
    }

    getKeepersPipelineConfig().then((cfg) => {
      const b = getBrandConfig();
      const fallbackBrand = b.appTitle || "Sanctuary OS";
      setSenderIdentityLabel(
        normalizeLegacySenderName(cfg.support_sender_name, fallbackBrand)
      );
      setResponseTemplates(resolveKeeperEmailResponseTemplates(cfg));
    });

    const rawContact =
      ticket.metadata?.contact_meta?.reply_contact ||
      ticket.metadata?.partner_application?.lead_contact ||
      ticket.metadata?.keeper_application?.applicant_contact ||
      "";
    const emailMatch = String(rawContact).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailMatch) {
      setEmailRecipient(emailMatch[0]);
      setSendEmailCopy(true);
    } else {
      setEmailRecipient("");
      setSendEmailCopy(false);
    }
  }, [ticket, tableName]);

  useEffect(() => {
    const targetModId = ticket?.target_mod_id || ticket?.metadata?.target_mod_id;
    if (!ticket || !targetModId) return;
    if (ticket.target_mod_name) return;

    const isUUID =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        targetModId
      );

    const fetchName = async () => {
      try {
        if (isUUID) {
          const { data } = await supabase
            .from("mods")
            .select("name")
            .eq("id", targetModId)
            .single();
          if (data) setFetchedTargetModName(data.name);
        } else {
          const { data: verData } = await supabase
            .from("mod_versions")
            .select("mod_id")
            .eq("dna_hash", targetModId)
            .maybeSingle();
          if (verData?.mod_id) {
            const { data: modData } = await supabase
              .from("mods")
              .select("name")
              .eq("id", verData.mod_id)
              .single();
            if (modData) setFetchedTargetModName(modData.name);
          }
        }
      } catch (err) {
        console.error("Failed to fetch target mod name", err);
      }
    };
    fetchName();
  }, [ticket]);

  useEffect(() => {
    let isMounted = true;
    const initialPatron = Boolean(
      ticket?.metadata?.is_foundry_patron || ticket?.metadata?.expedited_support
    );
    setIsAuthorPatron(initialPatron);
    setLocalAuthorFallback(undefined);

    const resolveAuthorAndSupporter = async () => {
      if (!ticket) return;

      const sessionUser = useStore.getState().session?.user;
      const isCurrentUserAuthor =
        Boolean(ticket.author_id) &&
        (ticket.author_id === currentUserId ||
          ticket.author_id === sessionUser?.id);

      if (isCurrentUserAuthor) {
        try {
          const st = await getSupporterState();
          if (isMounted) {
            const patron = isFoundryPatron(st);
            if (patron) {
              setIsAuthorPatron(true);
            }
            const activeWorkspaceId = useStore.getState().activeWorkspaceId;
            const masonPasses = findAnyActiveMasonSupporterPasses(st);
            const spokePass = isSpokeSupporter(st, activeWorkspaceId);
            setLocalAuthorFallback({
              isMasonSupporter: masonPasses.length > 0,
              masonSupporterName: masonPasses[0]?.mason_name || null,
              isSpokeSupporter: Boolean(spokePass),
              spokeSupporterName: spokePass?.spoke_name || null,
              isFoundryPatron: patron,
            });
          }
        } catch (_) { }
      }

      if (ticket.author_id) {
        let resolvedName = "";

        try {
          const { data: spokeProfile } = await supabase
            .from("profiles")
            .select("username")
            .eq("id", ticket.author_id)
            .maybeSingle();
          if (spokeProfile?.username) {
            resolvedName = spokeProfile.username;
          }
        } catch (_) { }

        const isHubTicket = (ticket?.table_name || tableName || "sanctuary_tickets") === "keeper_tickets";
        if (isHubTicket) {
          try {
            const { data: hubProfile } = await supabaseAuth
              .from("profiles")
              .select("username, total_months_unlocked, dev_build_until")
              .eq("id", ticket.author_id)
              .maybeSingle();
            if (hubProfile) {
              if (!resolvedName && (hubProfile as any).username) {
                resolvedName = (hubProfile as any).username;
              }
              const hubMonths = Number(
                (hubProfile as any).total_months_unlocked || 0
              );
              const hubUntil = (hubProfile as any).dev_build_until
                ? new Date((hubProfile as any).dev_build_until).getTime()
                : 0;
              if (isMounted && (hubMonths > 0 || hubUntil > Date.now())) {
                setIsAuthorPatron(true);
              }
            }
          } catch (_) { }
        }

        if (!resolvedName && !isHubTicket) {
          try {
            const { data: mData } = await supabase
              .from("masons")
              .select("name")
              .or(`id.eq.${ticket.author_id},profile_id.eq.${ticket.author_id}`)
              .maybeSingle();
            if (mData?.name) {
              resolvedName = mData.name;
            }
          } catch (_) { }
        }

        if (!resolvedName && isCurrentUserAuthor && sessionUser) {
          if (isHubTicket) {
            resolvedName =
              sessionUser.user_metadata?.mason_name ||
              sessionUser.user_metadata?.username ||
              sessionUser.email?.split("@")[0] ||
              "";
          } else {
            resolvedName =
              (await fetchActiveSpokeDisplayHandle("")) ||
              resolveActiveSpokeDisplayHandle("");
          }
        }

        if (isMounted) {
          setAuthorName(
            resolvedName ||
            ticket.author_username ||
            ticket.author_id?.substring(0, 8).toUpperCase() ||
            "SYSTEM"
          );
        }
      } else {
        const rawFallbackAuthor =
          ticket.metadata?.keeper_application?.applicant_handle ||
          ticket.metadata?.keeper_application?.applicant_contact ||
          ticket.metadata?.partner_application?.lead_contact ||
          ticket.metadata?.contact_meta?.reply_contact ||
          ticket.metadata?.feedback_meta?.author_label ||
          "VISITOR";
        if (isMounted) setAuthorName(maskEmailsInText(rawFallbackAuthor));
      }
    };

    resolveAuthorAndSupporter();

    if (ticket?.metadata?.replies) {
      setReplies(ticket.metadata.replies);
    } else {
      setReplies([]);
    }
    setSpecialistIds(
      Array.isArray(ticket?.specialist_ids) ? ticket.specialist_ids.map(String) : []
    );
    setEscalatedScope(String(ticket?.escalated_scope || ""));
    setIsInternalNoteMode(false);

    return () => {
      isMounted = false;
    };
  }, [ticket, currentUserId]);

  const targetTicketTable = ticket?.table_name || tableName || "sanctuary_tickets";
  const isKeeperTicketTable = targetTicketTable === "keeper_tickets";
  const viewerIsStaff = isKeeperTicketTable
    ? ["keeper", "core_dev", "admin"].includes(String(storeOsRole || "").toLowerCase())
    : ["architect", "senior_architect", "oversight", "wayfinder", "admin"].includes(
      String(storeUserRole || "").toLowerCase()
    );

  useEffect(() => {
    if (!isOpen || !ticket?.id || !viewerIsStaff) {
      setInternalNotes([]);
      setStaffDirectory([]);
      return;
    }
    let cancelled = false;
    const notesTable = isKeeperTicketTable
      ? "keeper_ticket_internal_notes"
      : "sanctuary_ticket_internal_notes";
    const dbClient = isKeeperTicketTable ? supabaseAuth : supabase;
    const staffRoles = isKeeperTicketTable
      ? ["keeper", "core_dev", "admin"]
      : ["architect", "senior_architect", "oversight", "wayfinder", "admin"];

    Promise.all([
      dbClient
        .from(notesTable)
        .select("*")
        .eq("ticket_id", ticket.id)
        .order("created_at", { ascending: true }),
      dbClient
        .from("profiles")
        .select("id, username, role, role_scopes")
        .in("role", staffRoles)
        .order("username", { ascending: true }),
    ]).then(([notesRes, staffRes]) => {
      if (cancelled) return;
      setInternalNotes(Array.isArray(notesRes.data) ? notesRes.data : []);
      setStaffDirectory(Array.isArray(staffRes.data) ? staffRes.data : []);
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, ticket?.id, viewerIsStaff, isKeeperTicketTable]);

  const handleToggleSpecialist = async (targetStaffId: string, add: boolean) => {
    if (!ticket?.id || !viewerIsStaff || isUpdatingSpecialists) return;
    const cleanId = String(targetStaffId || "").trim();
    if (!cleanId) return;
    const nextIds = add
      ? Array.from(new Set([...specialistIds, cleanId]))
      : specialistIds.filter((id) => id !== cleanId);
    setIsUpdatingSpecialists(true);
    const staffMember = staffDirectory.find((p) => String(p.id) === cleanId);
    const staffLabel = staffMember?.username || cleanId.substring(0, 8);
    const nextMeta = {
      ...(ticket.metadata || {}),
      action_log: [
        ...(ticket.metadata?.action_log || []),
        {
          action: add ? "SPECIALIST_ADDED" : "SPECIALIST_REMOVED",
          reason: staffLabel,
          timestamp: new Date().toISOString(),
          architect: storeUserRole?.toUpperCase() || "STAFF",
        },
      ],
    };
    const dbClient = isKeeperTicketTable ? supabaseAuth : supabase;
    const { error } = await dbClient
      .from(targetTicketTable)
      .update({ specialist_ids: nextIds, metadata: nextMeta })
      .eq("id", ticket.id);
    setIsUpdatingSpecialists(false);
    if (error) {
      useStore.getState().pushStatus(`${t("err_save_failed", "Save failed:")} ${error.message}`, "error");
      return;
    }
    setSpecialistIds(nextIds);
    if (onReplyAdded) onReplyAdded(nextMeta);
    if (add && cleanId !== currentUserId) {
      try {
        await supabase.from("notifications").insert({
          user_id: cleanId,
          actor_id: currentUserId || null,
          title: t("ticket_specialist_assigned_title", "Specialist Support Request"),
          message: (
            t("ticket_specialist_assigned_body", "You were added as a specialist on ticket: {0}") ||
            "You were added as a specialist on ticket: {0}"
          ).replace("{0}", String(ticket.title || "")),
          type: "support_specialist_assigned",
          reference_id: ticket.id,
        });
      } catch { }
    }
    useStore.getState().pushStatus(
      add
        ? t("ticket_specialist_added", "Specialist added to ticket.")
        : t("ticket_specialist_removed", "Specialist removed from ticket."),
      "success"
    );
  };

  const handleSendReply = async () => {
    if (!replyText.trim() || !ticket) return;
    setIsSubmitting(true);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    const targetTable = ticket.table_name || tableName || "sanctuary_tickets";
    const dbClient = targetTable === "keeper_tickets" ? supabaseAuth : supabase;

    let replyAuthor = t("support_team", "Support Team");
    if (user) {
      if (targetTable === "keeper_tickets") {
        replyAuthor =
          user.user_metadata?.mason_name ||
          user.user_metadata?.username ||
          user.email?.split("@")[0] ||
          t("support_team", "Support Team");
      } else {
        replyAuthor = await fetchActiveSpokeDisplayHandle(
          t("support_team", "Support Team")
        );
      }
    }

    if (viewerIsStaff && isInternalNoteMode) {
      const notesTable =
        targetTable === "keeper_tickets"
          ? "keeper_ticket_internal_notes"
          : "sanctuary_ticket_internal_notes";
      const { data: insertedNote, error: noteErr } = await dbClient
        .from(notesTable)
        .insert({
          ticket_id: ticket.id,
          author_id: user?.id || null,
          author_label: replyAuthor,
          note_text: replyText.trim(),
        })
        .select("*")
        .single();

      setIsSubmitting(false);
      if (noteErr) {
        useStore
          .getState()
          .pushStatus(`${t("err_save_failed", "Save failed:")} ${noteErr.message}`, "error");
        return;
      }
      if (insertedNote) {
        setInternalNotes((prev) => [...prev, insertedNote]);
      }
      setReplyText("");
      useStore
        .getState()
        .pushStatus(t("ticket_internal_note_saved", "Internal staff note saved."), "success");

      // Notify only attached staff (claimer + specialists), never the ticket author
      const notifyStaffTargets = new Set<string>();
      if (ticket.assigned_to && ticket.assigned_to !== user?.id) notifyStaffTargets.add(String(ticket.assigned_to));
      if (ticket.metadata?.claimed_by && ticket.metadata.claimed_by !== user?.id) {
        notifyStaffTargets.add(String(ticket.metadata.claimed_by));
      }
      specialistIds.forEach((sid) => {
        if (sid && sid !== user?.id) notifyStaffTargets.add(sid);
      });
      for (const sid of notifyStaffTargets) {
        try {
          await supabase.from("notifications").insert({
            user_id: sid,
            actor_id: user?.id || null,
            title: t("ticket_internal_note_notify_title", "New Internal Staff Note"),
            message: `${replyAuthor}: ${String(ticket.title || "")}`,
            type: "support_internal_note",
            reference_id: ticket.id,
          });
        } catch { }
      }
      return;
    }

    const newReply = {
      id: crypto.randomUUID(),
      author: replyAuthor,
      text: replyText,
      time: new Date().toISOString(),
    };

    const newMetadata = {
      ...(ticket.metadata || {}),
      replies: [...replies, newReply],
    };

    const { error } = await dbClient
      .from(targetTable)
      .update({ metadata: newMetadata })
      .eq("id", ticket.id);

    setIsSubmitting(false);
    if (!error) {
      let updatedMeta = newMetadata;

      if (
        targetTable === "keeper_tickets" &&
        sendEmailCopy &&
        emailRecipient.trim().includes("@")
      ) {
        const replySubject = `Re: ${ticket.title || `${brand.appTitle} Support Inquiry`}`;
        const emailResult = await dispatchKeeperCustomEmail({
          to_email: emailRecipient.trim(),
          subject: replySubject,
          body_text: replyText.trim(),
          ticket_id: ticket.id,
        });

        const dispatchBadge = {
          id: emailResult.dispatch_id || crypto.randomUUID(),
          to_email: maskEmailAddress(emailRecipient.trim()),
          from_identity: senderIdentityLabel,
          subject: replySubject,
          provider: emailResult.provider,
          status: emailResult.status,
          sent_at: new Date().toISOString(),
        };

        updatedMeta = {
          ...newMetadata,
          email_dispatches: [
            ...(Array.isArray(newMetadata.email_dispatches)
              ? newMetadata.email_dispatches
              : []),
            dispatchBadge,
          ],
        };
      }

      setReplies(updatedMeta.replies);
      setReplyText("");
      if (onReplyAdded) onReplyAdded(updatedMeta);
      useStore.getState().pushStatus(
        targetTable === "keeper_tickets" && sendEmailCopy && emailRecipient.trim().includes("@")
          ? t("keeper_email_reply_dispatched", "Reply saved & official email dispatched!")
          : t("support_success", "Reply sent"),
        "success"
      );

      if (ticket.author_id && user && ticket.author_id !== user.id) {
        await supabase.from("notifications").insert({
          user_id: ticket.author_id,
          actor_id: user.id,
          title: t("notification_ticket_reply_title", "New Ticket Reply"),
          message: (
            t("notification_ticket_reply_body", "{0} replied to your ticket: {1}") ||
            "{0} replied to your ticket: {1}"
          )
            .replace("{0}", replyAuthor)
            .replace("{1}", String(ticket.title || "")),
          type: "support_reply",
          reference_id: ticket.id,
        });
      }
    } else {
      useStore
        .getState()
        .pushStatus(t("auto_failed_to_send_25", "Failed to send reply"), "error");
    }
  };

  if (!isOpen || !ticket) return null;

  const statusLower = ticket.status?.toLowerCase() || "open";
  const isClosed = statusLower === "closed";
  const isResolved = statusLower === "resolved";
  const isRejected = statusLower === "rejected";
  const isEscalated = statusLower === "escalated";
  const isPending = statusLower === "investigating" || statusLower === "pending";

  const statusLabel = isClosed
    ? t("filter_closed", "Closed")
    : isResolved
      ? t("ticket_status_resolved", "Resolved")
      : isRejected
        ? t("ticket_status_rejected", "Rejected")
        : isEscalated
        ? t("ticket_status_escalated", "Escalated")
        : isPending
          ? t("ticket_status_pending", "Pending")
          : t("ticket_status_open", "Open");

  const isKeepersSpokeViewCopy =
    (ticket.table_name || tableName) === "keeper_tickets" &&
    (Boolean(ticket?.metadata?.target_spoke_id || ticket?.metadata?.dmca_meta?.target_spoke_id) ||
      String(
        ticket?.metadata?.target_scope ||
        ticket?.metadata?.dmca_meta?.target_scope ||
        ""
      ).toLowerCase() === "spoke");
  const effectiveReadOnly = Boolean(isReadOnly || isKeepersSpokeViewCopy);
  const effectiveCanReply = Boolean(canReply && !isKeepersSpokeViewCopy);

  const heroVariant = isEscalated || isRejected
    ? "danger"
    : isResolved
      ? "success"
      : isPending
        ? "warning"
        : "accent";

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t("ticket_details_title", "Support Ticket")}
        subtitle={`${t("ticket_id_label", "Ticket ID")}: ${ticket.id.substring(0, 8)}`}
        icon={t("icon_support_agent", "support_agent")}
        iconColorClass="text-[var(--accent)]"
        widthClass="w-[92vw] md:w-[820px]"
        headerActions={
          !effectiveReadOnly ? (
            <PanelHeaderGroup>
              {onClaim && !ticket.metadata?.claimed_by && (
                <PanelHeaderButton
                  icon={t("icon_back_hand", "back_hand")}
                  tooltip={t("ticket_claim", "Claim Ticket")}
                  variant="accent"
                  onClick={onClaim}
                />
              )}
              {onRelease && ticket.metadata?.claimed_by === currentUserId && (
                <PanelHeaderButton
                  icon={t("icon_waving_hand", "waving_hand")}
                  tooltip={t("ticket_release", "Release Ticket")}
                  variant="danger"
                  onClick={onRelease}
                />
              )}
              {onTakeAction &&
                !["resolved", "rejected", "closed"].includes(statusLower) && (
                  <PanelHeaderButton
                    icon={t("icon_save", "save")}
                    tooltip={t("dossier_btn_save", "Save Action")}
                    variant="success"
                    onClick={() => onTakeAction(selectedAction as any, reason, selectedAction === "ESCALATED" ? (escalatedScope || null) : undefined)}
                    disabled={!selectedAction || !reason.trim() || isSubmitting}
                  />
                )}
            </PanelHeaderGroup>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          {(() => {
            const supporterFlags = getTicketSupporterFlags(ticket, localAuthorFallback);
            const showPatron = isAuthorPatron || supporterFlags.isFoundryPatron;
            const heroBadges: { label: string; icon?: string; colorClass?: string }[] = [];
            if (supporterFlags.isMasonSupporter) {
              heroBadges.push({
                label: supporterFlags.masonSupporterName
                  ? `${t("ticket_badge_mason_priority", "Priority • {Mason} Supporter")} (${supporterFlags.masonSupporterName})`
                  : t("ticket_badge_mason_priority", "Priority • {Mason} Supporter"),
                icon: t("icon_bolt", "bolt"),
                colorClass: "text-[var(--warning)]",
              });
            } else if (supporterFlags.isSpokeSupporter) {
              heroBadges.push({
                label: t("ticket_badge_spoke_supporter", "Spoke Supporter"),
                icon: t("icon_favorite", "favorite"),
                colorClass: "text-[var(--accent)]",
              });
            } else if (showPatron) {
              heroBadges.push({
                label: t("supporter_patron_badge_label", "Foundry Supporter"),
                icon: t("icon_workspace_premium", "workspace_premium"),
                colorClass: "text-[var(--accent)]",
              });
            }

            const parsedHero = parseTicketPresentation(ticket, t);
            return (
              <SidePanelHeroCard
                icon={parsedHero.dmca ? t("icon_gavel", "gavel") : t("icon_receipt_long", "receipt_long")}
                overline={
                  parsedHero.channelBadge ||
                  (ticket.category || ticket.ticket_type || t("support_ticket", "Support Ticket")).replace(
                    /_/g,
                    " "
                  )
                }
                title={parsedHero.cleanTitle}
                description={
                  parsedHero.dmca
                    ? [parsedHero.dmca.noticeTypeLabel, parsedHero.dmca.noticeId]
                      .filter(Boolean)
                      .join(" • ")
                    : t(
                      "ticket_details_desc",
                      "Ticket details, attached logs, and support replies."
                    )
                }
                badge={statusLabel}
                badgeIcon={t("icon_confirmation_number", "confirmation_number")}
                badges={heroBadges.length > 0 ? heroBadges : undefined}
                variant={heroVariant}
              >
                <div className="grid grid-cols-2 gap-3 pt-1">
                  <StatBox
                    label={t("author", "Author")
                      .replace(/^[^\w]*/, "")
                      .trim()}
                    value={ticket.author_username || authorName}
                    icon={
                      showPatron
                        ? t("icon_workspace_premium", "workspace_premium")
                        : t("icon_person", "person")
                    }
                    iconColorClass="text-[var(--accent)]"
                  />
                  <StatBox
                    label={t("ticket_status", "Ticket Status")
                      .replace(/^[^\w]*/, "")
                      .trim()}
                    value={statusLabel}
                    icon={t("icon_confirmation_number", "confirmation_number")}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <StatBox
                    label={t("category", "Category")
                      .replace(/^[^\w]*/, "")
                      .trim()}
                    value={(ticket.category || ticket.ticket_type || "general").replace(
                      "_",
                      " "
                    )}
                    icon={t("icon_label", "label")}
                    iconColorClass="text-[var(--accent)]"
                  />
                  <StatBox
                    label={t("dossier_created_at", "Created At")
                      .replace(/^[^\w]*/, "")
                      .trim()}
                    value={new Date(ticket.created_at).toLocaleDateString()}
                    icon={t("icon_calendar_today", "calendar_today")}
                    iconColorClass="text-[var(--accent)]"
                  />
                </div>
              </SidePanelHeroCard>
            );
          })()}

          {(() => {
            const activePartnerTicketForTabs = livePartnerTicketOverride || ticket;
            const isPartnerApp = Boolean(activePartnerTicketForTabs?.metadata?.partner_application);
            const isKeeperApp = Boolean(ticket?.metadata?.keeper_application);
            const discussionTotal =
              replies.length +
              (viewerIsStaff ? internalNotes.length : 0) +
              (Array.isArray(ticket?.metadata?.email_dispatches)
                ? ticket.metadata.email_dispatches.length
                : 0);

            if (isPartnerApp) {
              const pAppTab = activePartnerTicketForTabs.metadata.partner_application || {};
              const checklistModel = computePartnerOnboardingModel({
                ticket: activePartnerTicketForTabs,
              });
              const effectiveVal = livePartnerValidation || pAppTab.validation_report || null;
              const dbStatusVal = effectiveVal?.is_ready
                ? t("verified", "Verified")
                : t("review", "Review");
              const schemaShortVal = String(
                pAppTab.approved_schema_id ||
                pAppTab.proposed_schema_id ||
                t("details", "Details")
              ).trim();

              return (
                <SidePanelFilterBar className="grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <DashboardStatTile
                    variant="filter"
                    active={activeDossierTab === "details"}
                    onClick={() => setActiveDossierTab("details")}
                    icon={t("icon_assignment", "assignment")}
                    label={t("spoke_app_tab_application", "Application")}
                    value={schemaShortVal}
                    colorClass="text-[var(--accent)]"
                    bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                  />
                  <DashboardStatTile
                    variant="filter"
                    active={activeDossierTab === "validation"}
                    onClick={() => setActiveDossierTab("validation")}
                    icon={t("icon_database", "database")}
                    label={t("spoke_dossier_tab_validation", "DB & Approval")}
                    value={dbStatusVal}
                    colorClass={
                      effectiveVal?.is_ready
                        ? "text-[var(--success)]"
                        : "text-[var(--warning)]"
                    }
                    bgClass={
                      effectiveVal?.is_ready
                        ? "bg-[var(--success)]/10 border-[var(--success)]/20"
                        : "bg-[var(--warning)]/10 border-[var(--warning)]/20"
                    }
                  />
                  <DashboardStatTile
                    variant="filter"
                    active={activeDossierTab === "checklist"}
                    onClick={() => setActiveDossierTab("checklist")}
                    icon={t("icon_checklist", "checklist")}
                    label={t("spoke_app_tab_checklist_short", "Checklist")}
                    value={`${checklistModel.completedCount}/${checklistModel.totalCount}`}
                    colorClass="text-[var(--accent)]"
                    bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                  />
                  <DashboardStatTile
                    variant="filter"
                    active={activeDossierTab === "discussion"}
                    onClick={() => setActiveDossierTab("discussion")}
                    icon={t("icon_forum", "forum")}
                    label={t("spoke_dossier_tab_discussion", "Discussion")}
                    value={discussionTotal}
                    colorClass="text-[var(--accent)]"
                    bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                  />
                </SidePanelFilterBar>
              );
            }

            return (
              <SidePanelFilterBar className="grid-cols-2 gap-2.5">
                <DashboardStatTile
                  variant="filter"
                  active={activeDossierTab === "details"}
                  onClick={() => setActiveDossierTab("details")}
                  icon={
                    isKeeperApp
                      ? t("icon_assignment", "assignment")
                      : t("icon_description", "description")
                  }
                  label={
                    isKeeperApp
                      ? t("spoke_app_tab_application", "Application")
                      : t("details", "Details")
                  }
                  value={
                    isKeeperApp
                      ? ticket.metadata?.keeper_application?.clearance_focus ||
                      t("dossier_subtitle", "Dossier")
                      : statusLabel
                  }
                  colorClass="text-[var(--accent)]"
                  bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                />
                <DashboardStatTile
                  variant="filter"
                  active={activeDossierTab === "discussion"}
                  onClick={() => setActiveDossierTab("discussion")}
                  icon={t("icon_forum", "forum")}
                  label={t("spoke_dossier_tab_discussion", "Discussion")}
                  value={discussionTotal}
                  colorClass="text-[var(--accent)]"
                  bgClass="bg-[var(--accent)]/10 border-[var(--accent)]/20"
                />
              </SidePanelFilterBar>
            );
          })()}

          {activeDossierTab === "details" &&
            ticket.metadata?.restricted_violations &&
            ticket.metadata.restricted_violations.length > 0 && (
              <SidePanelHeroCard
                icon={t("icon_warning", "warning")}
                overline={t("ticket_restricted_detected", "Restricted {mods} detected in {blueprint}")}
                title={t("ticket_restricted_detected", "Restricted {mods} detected in {blueprint}")}
                variant="danger"
              >
                <div className="flex flex-wrap gap-2">
                  {ticket.metadata.restricted_violations.map(
                    (v: string, i: number) => (
                      <span
                        key={i}
                        className={`${VAULT_CHIP_CLASS} font-mono`}
                      >
                        <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--danger)]">
                          {t("icon_extension", "extension")}
                        </span>
                        <span>{v.replace(/[-_]/g, " ")}</span>
                      </span>
                    )
                  )}
                </div>
              </SidePanelHeroCard>
            )}

          {activeDossierTab === "details" &&
            (ticket.metadata?.claimed_by ||
              ticket.target_mod_id ||
              ticket.metadata?.target_mod_id) && (
              <UniversalGroup
                title={t("ticket_assignment_title", "Assignment & Target")}
                icon={t("icon_extension", "extension")}
              >
                {ticket.metadata?.claimed_by && (
                  <div className="glass-surface px-4 py-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                        <span className="material-symbols-rounded !text-[18px]">
                          {t("icon_back_hand", "back_hand")}
                        </span>
                      </div>
                      <span className="text-xs font-bold text-[var(--subtext)]">
                        {t("ticket_claimed_by", "Claimed By")}
                      </span>
                    </div>
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-rounded !text-[12px] shrink-0 text-[var(--accent)]">
                        {t("icon_person", "person")}
                      </span>
                      <span>
                        {ticket.metadata.claimed_by === currentUserId
                          ? t("you", "You")
                          : t("another_support_member", "Another Team Member")}
                      </span>
                    </span>
                  </div>
                )}

                {(ticket.target_mod_id || ticket.metadata?.target_mod_id) && (() => {
                  const targetModToken = String(
                    ticket.target_mod_id || ticket.metadata?.target_mod_id || ""
                  ).trim();
                  const matchedHydrated = Object.values(hydratedDmcaTargets).find(
                    (entry) =>
                      entry.identifier.toLowerCase() === targetModToken.toLowerCase()
                  );
                  const resolvedTitle =
                    ticket.target_mod_name ||
                    matchedHydrated?.item?.title ||
                    fetchedTargetModName ||
                    targetModToken;
                  const resolvedSub = [
                    matchedHydrated?.item?.subtitle
                      ? `${t("by_prefix", "By")} ${matchedHydrated.item.subtitle}`
                      : null,
                    `#${targetModToken.slice(0, 8)}`,
                  ]
                    .filter(Boolean)
                    .join(" • ");

                  return (
                    <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                          <span className="material-symbols-outlined !text-[18px]">
                            {t("icon_extension", "extension")}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                          <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                            {t("target_artifact", "Target {Mod}")}
                          </span>
                          <span className="text-sm font-black text-[var(--text)] truncate no-text-case">
                            {resolvedTitle}
                          </span>
                          <span className="text-xs font-mono text-[var(--subtext)] truncate no-text-case">
                            {resolvedSub}
                          </span>
                        </div>
                      </div>
                      <div className="ml-auto flex items-center gap-2 shrink-0">
                        <ActionButton
                          variant="glass"
                          icon={t("icon_menu_book", "menu_book")}
                          label={t("view_dossier", "View Dossier")}
                          onClick={() =>
                            setDossierTarget({
                              item: matchedHydrated?.item || {
                                identifier: targetModToken,
                                kind: "mod",
                                title: resolvedTitle,
                              },
                              spokeGame: matchedHydrated?.spokeGame || null,
                              preResolved: matchedHydrated?.preResolved,
                            })
                          }
                        />
                        {onEditMetadata && (
                          <ActionButton
                            variant="glass"
                            icon={t("icon_edit", "edit")}
                            label={t("btn_edit", "Edit")}
                            onClick={() => onEditMetadata(targetModToken)}
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}
              </UniversalGroup>
            )}

          {activeDossierTab === "details" && ticket.metadata?.feedback_meta && (
            <UniversalGroup
              title={t("landing_feedback_section_title", "Platform Feedback & Core Support")}
              icon={t("icon_rate_review", "rate_review")}
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <StatBox
                  label={t("landing_feedback_form_platform", "Target Platform")}
                  value={ticket.metadata.feedback_meta.platform || "Core OS"}
                  icon={t("icon_devices", "devices")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("landing_feedback_form_stream", "Feedback / Support Stream")}
                  value={ticket.metadata.feedback_meta.stream || ticket.ticket_type || "Feedback"}
                  icon={t("icon_alt_route", "alt_route")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("landing_feedback_form_sentiment", "Sentiment")}
                  value={ticket.metadata.feedback_meta.sentiment || "Constructive"}
                  icon={t("icon_mood", "mood")}
                  iconColorClass="text-[var(--accent)]"
                />
              </div>
            </UniversalGroup>
          )}

          {activeDossierTab === "details" && ticket.metadata?.contact_meta && (
            <UniversalGroup
              title={t("landing_contact_card_title", "Direct Human Contact")}
              icon={t("icon_support_agent", "support_agent")}
              headerAction={
                String(ticket.metadata.contact_meta.reply_contact || "").includes("@") ? (
                  <PanelHeaderGroup>
                    <PanelHeaderButton
                      icon={
                        revealContactEmail
                          ? t("icon_visibility_off", "visibility_off")
                          : t("icon_visibility", "visibility")
                      }
                      tooltip={
                        revealContactEmail
                          ? t("keepers_email_mask_recipient", "Hide Recipient Email")
                          : t("keepers_email_reveal_recipient", "Reveal Recipient Email")
                      }
                      onClick={() => setRevealContactEmail((prev) => !prev)}
                    />
                  </PanelHeaderGroup>
                ) : undefined
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <StatBox
                  label={t("landing_contact_form_channel", "Inquiry Channel")}
                  value={ticket.metadata.contact_meta.channel || ticket.ticket_type || "General"}
                  icon={t("icon_mail", "mail")}
                  iconColorClass="text-[var(--accent)]"
                />
                <StatBox
                  label={t("landing_contact_form_reply_to", "Reply Contact")}
                  value={
                    ticket.metadata.contact_meta.reply_contact
                      ? revealContactEmail
                        ? ticket.metadata.contact_meta.reply_contact
                        : maskEmailsInText(ticket.metadata.contact_meta.reply_contact)
                      : "Account Profile"
                  }
                  icon={t("icon_alternate_email", "alternate_email")}
                  iconColorClass="text-[var(--accent)]"
                />
              </div>
            </UniversalGroup>
          )}

          {activeDossierTab === "details" && ticket.metadata?.keeper_application && (() => {
            const kApp = ticket.metadata.keeper_application || {};
            const kSkills: string[] = Array.isArray(kApp.skills) ? kApp.skills : [];
            const safePortfolioUrl = kApp.portfolio_url
              ? normalizeExternalUrl(String(kApp.portfolio_url))
              : null;
            return (
              <>
                <UniversalGroup
                  title={t("landing_keeper_drawer_title", "Foundry Team Application")}
                  icon={t("icon_verified_user", "verified_user")}
                  headerAction={
                    String(kApp.applicant_contact || "").includes("@") ? (
                      <PanelHeaderGroup>
                        <PanelHeaderButton
                          icon={
                            revealContactEmail
                              ? t("icon_visibility_off", "visibility_off")
                              : t("icon_visibility", "visibility")
                          }
                          tooltip={
                            revealContactEmail
                              ? t("keepers_email_mask_recipient", "Hide Recipient Email")
                              : t("keepers_email_reveal_recipient", "Reveal Recipient Email")
                          }
                          onClick={() => setRevealContactEmail((prev) => !prev)}
                        />
                      </PanelHeaderGroup>
                    ) : undefined
                  }
                >
                  <div className="flex flex-col gap-3 w-full">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <StatBox
                        label={t("landing_keeper_handle_label", "Applicant Handle")}
                        value={kApp.applicant_handle || authorName}
                        icon={t("icon_person", "person")}
                        iconColorClass="text-[var(--accent)]"
                      />
                      <StatBox
                        label={t("landing_keeper_contact_label", "Direct Contact")}
                        value={
                          kApp.applicant_contact
                            ? revealContactEmail
                              ? kApp.applicant_contact
                              : maskEmailsInText(kApp.applicant_contact)
                            : "N/A"
                        }
                        icon={t("icon_alternate_email", "alternate_email")}
                        iconColorClass="text-[var(--accent)]"
                      />
                      <StatBox
                        label={t("landing_keeper_focus_label", "Clearance Focus")}
                        value={kApp.clearance_focus || "N/A"}
                        icon={t("icon_work", "work")}
                        iconColorClass="text-[var(--accent)]"
                      />
                      <StatBox
                        label={t("landing_keeper_exp_level_label", "Experience Level")}
                        value={kApp.experience_level || "N/A"}
                        icon={t("icon_military_tech", "military_tech")}
                        iconColorClass="text-[var(--accent)]"
                      />
                      <StatBox
                        label={t("landing_keeper_availability_label", "Availability")}
                        value={kApp.availability || "N/A"}
                        icon={t("icon_schedule", "schedule")}
                        iconColorClass="text-[var(--accent)]"
                      />
                      <StatBox
                        label={t("landing_keeper_timezone_label", "Timezone")}
                        value={kApp.timezone || "N/A"}
                        icon={t("icon_public", "public")}
                        iconColorClass="text-[var(--accent)]"
                      />
                    </div>

                    {kApp.portfolio_url && (
                      <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 no-text-case">
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0 text-[var(--accent)]">
                            <span className="material-symbols-outlined !text-[18px]">
                              {t("icon_link", "link")}
                            </span>
                          </div>
                          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                            <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                              {t("landing_keeper_portfolio_label", "Portfolio / GitHub")}
                            </span>
                            <span className="text-xs font-mono font-bold text-[var(--text)] truncate">
                              {kApp.portfolio_url}
                            </span>
                          </div>
                        </div>
                        {safePortfolioUrl && (
                          <ActionButton
                            variant="glass"
                            icon={t("icon_open_in_new", "open_in_new")}
                            label={t("open", "Open")}
                            onClick={() => handleOpenUrl(safePortfolioUrl)}
                            className="ml-auto shrink-0"
                          />
                        )}
                      </div>
                    )}

                    {kSkills.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {kSkills.map((sk) => (
                          <span key={sk} className={VAULT_CHIP_CLASS}>
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_code", "code")}
                            </span>
                            <span>{sk}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </UniversalGroup>

                {kApp.experience_summary && (
                  <UniversalGroup
                    title={t("landing_keeper_exp_summary_title", "Technical & Moderation Experience")}
                    icon={t("icon_engineering", "engineering")}
                  >
                    <div className="w-full glass-surface rounded-xl px-4 py-3.5 text-[var(--text)] text-sm border border-[color-mix(in_srgb,var(--text)_12%,transparent)] whitespace-pre-wrap leading-relaxed no-text-case">
                      {kApp.experience_summary}
                    </div>
                  </UniversalGroup>
                )}

                {kApp.motivation_summary && (
                  <UniversalGroup
                    title={t("landing_keeper_motivation_title", "Motivation & Alignment")}
                    icon={t("icon_psychology", "psychology")}
                  >
                    <div className="w-full glass-surface rounded-xl px-4 py-3.5 text-[var(--text)] text-sm border border-[color-mix(in_srgb,var(--text)_12%,transparent)] whitespace-pre-wrap leading-relaxed no-text-case">
                      {kApp.motivation_summary}
                    </div>
                  </UniversalGroup>
                )}
              </>
            );
          })()}

          {activeDossierTab === "details" && (() => {
            if (ticket.metadata?.partner_application || ticket.metadata?.keeper_application) {
              return null;
            }
            const parsedBody = parseTicketPresentation(ticket, t);
            if (parsedBody.dmca) {
              const dmca = parsedBody.dmca;
              const resolvedEntries = Object.entries(hydratedDmcaTargets);
              const lookupHydrated = (token: string): ResolvedDmcaTargetEntry | undefined => {
                const directKey = dmca.targetSpokeId
                  ? makeTargetLookupKey(dmca.targetSpokeId, token)
                  : "";
                if (directKey && hydratedDmcaTargets[directKey]) {
                  return hydratedDmcaTargets[directKey];
                }
                const lowerTok = token.trim().toLowerCase();
                const found = resolvedEntries.find(([k]) => k.endsWith(`::${lowerTok}`));
                return found?.[1];
              };
              const firstGameObj =
                (dmca.targetSpokeId && hydratedGamesMap[dmca.targetSpokeId]) ||
                Object.values(hydratedGamesMap)[0] ||
                null;

              return (
                <UniversalGroup
                  title={t("dmca_ticket_filing_group", "Legal & Compliance Filing")}
                  icon={t("icon_gavel", "gavel")}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <StatBox
                      label={t("dmca_request_type_label", "Request Type")}
                      value={dmca.noticeTypeLabel}
                      icon={t("icon_gavel", "gavel")}
                      iconColorClass="text-[var(--warning)]"
                    />
                    <StatBox
                      label={t("dmca_notice_ref_label", "Notice Reference")}
                      value={dmca.noticeId || `#${String(ticket.id).slice(0, 8)}`}
                      icon={t("icon_fingerprint", "fingerprint")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    <StatBox
                      label={t("dmca_scope_label", "Target Scope")}
                      value={dmca.targetScope || t("sanctuary_foundry", "Sanctuary Foundry")}
                      icon={t("icon_hub", "hub")}
                      iconColorClass="text-[var(--accent)]"
                    />
                    <StatBox
                      label={
                        dmca.slaDeadlineAt
                          ? t("dmca_sla_deadline_label", "48h Spoke SLA")
                          : t("dmca_claimant_masked_label", "Claimant")
                      }
                      value={
                        dmca.slaDeadlineAt
                          ? new Date(dmca.slaDeadlineAt).toLocaleString()
                          : dmca.claimantMasked || authorName
                      }
                      icon={
                        dmca.slaDeadlineAt
                          ? t("icon_schedule", "schedule")
                          : t("icon_badge", "badge")
                      }
                      iconColorClass="text-[var(--warning)]"
                    />
                  </div>

                  {dmca.targetIdentifiers.length > 0 && (
                    <div className="flex flex-col gap-2 mt-1">
                      {dmca.targetIdentifiers.map((tok) => {
                        const entry = lookupHydrated(tok);
                        const isUrl = /^https?:\/\//i.test(tok);
                        const isHashToken = /^[0-9a-f]{64}$/i.test(tok);
                        const itemCard: LegalTargetItem = entry?.item || {
                          identifier: tok,
                          kind: "mod",
                          title: tok,
                          subtitle: dmca.targetScope,
                        };
                        const sub = entry
                          ? [
                            entry.item.subtitle
                              ? `${t("by_prefix", "By")} ${entry.item.subtitle}`
                              : dmca.targetScope,
                            typeof entry.preResolved?.complianceTier === "number"
                              ? `${t("stat_tier", "Tier")} ${entry.preResolved.complianceTier}`
                              : null,
                            `#${entry.identifier.slice(0, 8)}`,
                          ]
                            .filter(Boolean)
                            .join(" • ")
                          : isHashToken
                            ? `SHA-256: ${tok.slice(0, 12)}...${tok.slice(-8)}`
                            : `${dmca.targetScope} • ${tok}`;

                        return (
                          <div
                            key={tok}
                            className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 no-text-case"
                          >
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                                <span className="material-symbols-outlined !text-[18px]">
                                  {itemCard.kind === "blueprint"
                                    ? t("icon_layers", "layers")
                                    : t("icon_inventory_2", "inventory_2")}
                                </span>
                              </div>
                              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                                <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                                  {t("target_artifact", "Target {Mod}")}
                                </span>
                                <span className="text-sm font-black text-[var(--text)] truncate no-text-case">
                                  {itemCard.title}
                                </span>
                                <span className="text-xs font-mono text-[var(--subtext)] truncate no-text-case">
                                  {sub}
                                </span>
                              </div>
                            </div>
                            <div className="ml-auto flex items-center gap-2 shrink-0">
                              {isUrl ? (
                                <ActionButton
                                  variant="glass"
                                  icon={t("icon_open_in_new", "open_in_new")}
                                  label={t("btn_open", "Open")}
                                  onClick={() => {
                                    const safe = normalizeExternalUrl(tok);
                                    if (safe) handleOpenUrl(safe);
                                  }}
                                />
                              ) : (
                                <ActionButton
                                  variant="glass"
                                  icon={t("icon_menu_book", "menu_book")}
                                  label={t("view_dossier", "View Dossier")}
                                  onClick={() =>
                                    setDossierTarget({
                                      item: itemCard,
                                      spokeGame: entry?.spokeGame || firstGameObj || null,
                                      preResolved: entry?.preResolved,
                                    })
                                  }
                                />
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {dmca.workUrl && (
                    <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 no-text-case">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                          <span className="material-symbols-outlined !text-[18px]">
                            {t("icon_link", "link")}
                          </span>
                        </div>
                        <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                          <span className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                            {t("dmca_work_url_opt_label", "Original Work / Reference URL")}
                          </span>
                          <span className="text-xs font-mono font-bold text-[var(--text)] truncate no-text-case">
                            {dmca.workUrl}
                          </span>
                        </div>
                      </div>
                      <div className="ml-auto flex items-center gap-2 shrink-0">
                        <ActionButton
                          variant="glass"
                          icon={t("icon_open_in_new", "open_in_new")}
                          label={t("dmca_open_reference_url", "Open Link")}
                          onClick={() => {
                            const safe = normalizeExternalUrl(dmca.workUrl);
                            if (safe) handleOpenUrl(safe);
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center gap-2.5 text-xs text-[var(--subtext)] no-text-case">
                    <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] shrink-0">
                      {t("icon_lock", "lock")}
                    </span>
                    <span>{dmca.privacyNote}</span>
                  </div>
                </UniversalGroup>
              );
            }

            const rawText = String(ticket.description || "").trim();
            let displayBody = rawText;
            let extractedPairs: { label: string; value: string }[] = [];

            if (ticket.metadata?.feedback_meta || ticket.metadata?.contact_meta) {
              const dblIdx = rawText.indexOf("\n\n");
              if (dblIdx > 0 && /^[A-Za-z0-9 /&()_-]+:\s+/m.test(rawText.slice(0, dblIdx))) {
                displayBody = rawText.slice(dblIdx + 2).trim() || rawText;
              }
            } else {
              const dblIdx = rawText.indexOf("\n\n");
              const headerBlock = dblIdx > 0 ? rawText.slice(0, dblIdx) : "";
              const headerLines = headerBlock
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean);
              if (
                headerLines.length >= 2 &&
                headerLines.every((l) => /^[A-Za-z0-9 /&()_-]{2,48}:\s+.+/.test(l))
              ) {
                extractedPairs = headerLines.map((l) => {
                  const colonIdx = l.indexOf(":");
                  return {
                    label: l.slice(0, colonIdx).trim(),
                    value: l.slice(colonIdx + 1).trim(),
                  };
                });
                displayBody = rawText.slice(dblIdx + 2).trim();
              }
            }

            return (
              <>
                {extractedPairs.length > 0 && (
                  <UniversalGroup
                    title={t("spoke_dossier_submitted_fields", "Submitted Form Details")}
                    icon={t("icon_fact_check", "fact_check")}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {extractedPairs.map((pair, idx) => (
                        <StatBox
                          key={`${pair.label}-${idx}`}
                          label={pair.label}
                          value={
                            revealContactEmail
                              ? pair.value
                              : maskEmailsInText(pair.value)
                          }
                          icon={t("icon_info", "info")}
                          iconColorClass="text-[var(--accent)]"
                        />
                      ))}
                    </div>
                  </UniversalGroup>
                )}
                {displayBody && (
                  <UniversalGroup
                    title={t("upload_desc", "Description")}
                    icon={t("icon_description", "description")}
                  >
                    <div className="w-full glass-surface rounded-xl px-4 py-3.5 text-[var(--text)] text-sm border border-[color-mix(in_srgb,var(--text)_12%,transparent)] min-h-24 whitespace-pre-wrap leading-relaxed no-text-case">
                      {displayBody}
                    </div>
                  </UniversalGroup>
                )}
              </>
            );
          })()}

          {ticket.metadata?.partner_application && (() => {
            const activePartnerTicket = livePartnerTicketOverride || ticket;
            const pApp = activePartnerTicket.metadata.partner_application;
            const onboardingStatus = String(pApp.onboarding_status || "").toLowerCase();
            const isApprovedForConnect =
              onboardingStatus === "approved_awaiting_connect" ||
              onboardingStatus === "connected" ||
              onboardingStatus === "ready_for_live_review" ||
              onboardingStatus === "live" ||
              String(activePartnerTicket.status || "").toUpperCase() === "APPROVED";
            const isAlreadyConnected =
              onboardingStatus === "connected" ||
              onboardingStatus === "ready_for_live_review" ||
              onboardingStatus === "live";
            const defaultGameName = String(
              pApp.approved_game_name ||
              pApp.game_title ||
              String(activePartnerTicket.title || "").replace(/^\[Partner Spoke\]\s*/i, "")
            ).trim();
            const defaultSchemaId = String(
              pApp.approved_schema_id ||
              pApp.proposed_schema_id ||
              defaultGameName
                .toUpperCase()
                .replace(/[^A-Z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "")
                .slice(0, 24)
            ).trim();

            const rawDescStr = String(activePartnerTicket.description || "").trim();
            const parsedVisionFallback = rawDescStr
              .split(/Workspace Scope\s*&\s*Governance Plan:\s*/i)[1]
              ?.trim();
            const visionNarrative = String(
              pApp.vision_summary || parsedVisionFallback || ""
            ).trim();
            const safeCommunityUrl = pApp.community_url
              ? normalizeExternalUrl(String(pApp.community_url))
              : null;

            const handleLiveDossierRevalidate = async () => {
              if (!pApp.supabase_url || !pApp.supabase_anon_key) return;
              setIsRevalidatingPartnerDb(true);
              setPartnerValidationErr(null);
              try {
                const snap = await validateApplyingSpokeDatabase({
                  supabaseUrl: String(pApp.supabase_url),
                  supabaseAnonKey: String(pApp.supabase_anon_key),
                  gameTitle: defaultGameName,
                  schemaId: defaultSchemaId,
                  excludeGameId: pApp.approved_game_id
                    ? String(pApp.approved_game_id)
                    : undefined,
                });
                setLivePartnerValidation(snap);
              } catch (err: any) {
                setPartnerValidationErr(
                  err?.message ||
                  t("spoke_val_failed_err", "Database or RLS validation failed.")
                );
              } finally {
                setIsRevalidatingPartnerDb(false);
              }
            };

            if (activeDossierTab === "details") {
              return (
                <>
                  <UniversalGroup
                    title={t("landing_partner_drawer_title", "Partner Game Spoke Application")}
                    icon={t("icon_handshake", "handshake")}
                    headerAction={
                      String(pApp.lead_contact || "").includes("@") ? (
                        <PanelHeaderGroup>
                          <PanelHeaderButton
                            icon={
                              revealContactEmail
                                ? t("icon_visibility_off", "visibility_off")
                                : t("icon_visibility", "visibility")
                            }
                            tooltip={
                              revealContactEmail
                                ? t("keepers_email_mask_recipient", "Hide Recipient Email")
                                : t("keepers_email_reveal_recipient", "Reveal Recipient Email")
                            }
                            onClick={() => setRevealContactEmail((prev) => !prev)}
                          />
                        </PanelHeaderGroup>
                      ) : undefined
                    }
                  >
                    <div className="flex flex-col gap-3 w-full">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <StatBox
                          label={t("landing_partner_game_title", "Target Game Title & Engine")}
                          value={pApp.game_title || defaultGameName || "N/A"}
                          icon={t("icon_sports_esports", "sports_esports")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("spoke_proposed_schema_id_label", "Proposed Schema ID")}
                          value={defaultSchemaId || "N/A"}
                          icon={t("icon_data_object", "data_object")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("landing_partner_extensions", "Primary {Mod} File Formats")}
                          value={pApp.primary_extensions || "N/A"}
                          icon={t("icon_extension", "extension")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("landing_partner_team_size", "Moderation Team Size")}
                          value={pApp.team_size || "N/A"}
                          icon={t("icon_groups", "groups")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("landing_partner_lead_contact", "Lead Wayfinder Contact")}
                          value={
                            pApp.lead_contact
                              ? revealContactEmail
                                ? pApp.lead_contact
                                : maskEmailsInText(pApp.lead_contact)
                              : "N/A"
                          }
                          icon={t("icon_person", "person")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("landing_partner_infra_ready", "Supabase Infrastructure")}
                          value={
                            pApp.supabase_url
                              ? formatCompactSpokeHost(pApp.supabase_url)
                              : pApp.infra_readiness || "N/A"
                          }
                          icon={t("icon_dns", "dns")}
                          iconColorClass={
                            pApp.supabase_url ? "text-[var(--success)]" : "text-[var(--accent)]"
                          }
                        />
                        <StatBox
                          label={t("landing_partner_community_url", "Community / GitHub URL")}
                          value={pApp.community_url || "N/A"}
                          icon={t("icon_link", "link")}
                          iconColorClass="text-[var(--accent)]"
                        />
                        <StatBox
                          label={t("spoke_covenants_status_label", "Partners Agreement & Covenants")}
                          value={
                            pApp.covenant_gates_verified !== false
                              ? t("verified", "Verified")
                              : t("pending", "Pending")
                          }
                          icon={t("icon_verified", "verified")}
                          iconColorClass={
                            pApp.covenant_gates_verified !== false
                              ? "text-[var(--success)]"
                              : "text-[var(--warning)]"
                          }
                        />
                      </div>

                      {safeCommunityUrl && (
                        <div className="flex justify-end">
                          <ActionButton
                            variant="glass"
                            icon={t("icon_open_in_new", "open_in_new")}
                            label={t("spoke_open_community_link_btn", "Open Community / Repository")}
                            onClick={() => handleOpenUrl(safeCommunityUrl)}
                          />
                        </div>
                      )}
                    </div>
                  </UniversalGroup>

                  {visionNarrative && (
                    <UniversalGroup
                      title={t(
                        "spoke_workspace_scope_plan_title",
                        "Workspace Scope & Governance Plan"
                      )}
                      icon={t("icon_architecture", "architecture")}
                    >
                      <div className="w-full glass-surface rounded-xl px-4 py-3.5 text-[var(--text)] text-sm border border-[color-mix(in_srgb,var(--text)_12%,transparent)] whitespace-pre-wrap leading-relaxed no-text-case">
                        {visionNarrative}
                      </div>
                    </UniversalGroup>
                  )}
                </>
              );
            }

            if (activeDossierTab === "validation") {
              return (
                <UniversalGroup
                  title={t(
                    "spoke_dossier_validation_group_title",
                    "Spoke Database Validation & Keeper Review"
                  )}
                  icon={t("icon_database", "database")}
                >
                  <div className="flex flex-col gap-3 w-full">
                    {(pApp.supabase_url || livePartnerValidation) && (
                      <SpokeApplicationValidationCard
                        validation={livePartnerValidation || pApp.validation_report || null}
                        isValidating={isRevalidatingPartnerDb}
                        validationError={partnerValidationErr}
                        supabaseUrl={pApp.supabase_url}
                        canValidate={Boolean(pApp.supabase_url && pApp.supabase_anon_key)}
                        onValidate={handleLiveDossierRevalidate}
                        onCopyBootstrapSql={() => {
                          navigator.clipboard.writeText(getFullSpokeBootstrapSql());
                          useStore
                            .getState()
                            .pushStatus(
                              t(
                                "spoke_bootstrap_sql_copied_toast",
                                "Full Spoke schema.sql bootstrap script copied to clipboard."
                              ),
                              "success"
                            );
                        }}
                      />
                    )}

                    {viewerIsStaff && isKeeperTicketTable && !effectiveReadOnly && (
                      <PartnerApplicationKeeperApprovalBox
                        t={t}
                        ticket={activePartnerTicket}
                        defaultGameName={defaultGameName}
                        defaultSchemaId={defaultSchemaId}
                        isApprovedForConnect={isApprovedForConnect}
                        isAlreadyConnected={isAlreadyConnected}
                        onTicketUpdated={(updated) => {
                          setLivePartnerTicketOverride(updated);
                          if (updated?.metadata?.partner_application?.validation_report) {
                            setLivePartnerValidation(
                              updated.metadata.partner_application.validation_report
                            );
                          }
                          onReplyAdded?.(updated?.metadata);
                        }}
                        onApproved={() => {
                          onReplyAdded?.();
                          onClose();
                        }}
                      />
                    )}

                    {!viewerIsStaff && (
                      <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--accent)_25%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="text-xs font-black text-[var(--accent)] flex items-center gap-1.5">
                            <span className="material-symbols-outlined !text-[16px]">
                              {isAlreadyConnected
                                ? t("icon_verified", "verified")
                                : isApprovedForConnect
                                  ? t("icon_rocket_launch", "rocket_launch")
                                  : t("icon_checklist", "checklist")}
                            </span>
                            <span>
                              {isAlreadyConnected
                                ? t(
                                  "spoke_direct_connect_complete_hdr",
                                  "Partner Spoke Connected & Sealed"
                                )
                                : isApprovedForConnect
                                  ? t(
                                    "spoke_direct_connect_ready_hdr",
                                    "Application Approved — Direct Connect Ready"
                                  )
                                  : t("spoke_onboard_hub_open_hdr", "Partner Spoke Onboarding Hub")}
                            </span>
                          </span>
                          <span className="text-[11px] font-medium text-[var(--subtext)]">
                            {isAlreadyConnected
                              ? `${pApp.approved_game_name || defaultGameName} (${pApp.approved_schema_id || defaultSchemaId})`
                              : isApprovedForConnect
                                ? t(
                                  "spoke_direct_connect_ready_sub",
                                  "Connect your Supabase Project URL, Anon Key, and one-time spk_gw_... token directly."
                                )
                                : t(
                                  "spoke_onboard_hub_open_sub",
                                  "Open your onboarding hub to inspect live database/RLS status or update public coordinates."
                                )}
                          </span>
                        </div>
                        <ActionButton
                          variant="accent"
                          icon={
                            isApprovedForConnect
                              ? t("icon_link", "link")
                              : t("icon_checklist", "checklist")
                          }
                          label={
                            isAlreadyConnected
                              ? t("spoke_direct_connect_manage_btn", "Inspect Direct Connect")
                              : isApprovedForConnect
                                ? t("spoke_direct_connect_open_btn", "Direct Connect Spoke")
                                : t("spoke_onboard_open_checklist_btn", "Open Onboarding Checklist")
                          }
                          onClick={() => {
                            onClose();
                            window.dispatchEvent(
                              new CustomEvent("sanctuary-open-partner-direct-connect", {
                                detail: activePartnerTicket,
                              })
                            );
                          }}
                          className="shrink-0 justify-center"
                        />
                      </div>
                    )}
                  </div>
                </UniversalGroup>
              );
            }

            if (activeDossierTab === "checklist") {
              return (
                <PartnerOnboardingChecklistCard
                  ticket={activePartnerTicket}
                  viewerRole={viewerIsStaff && isKeeperTicketTable ? "keeper" : "applicant"}
                  onTicketUpdated={(updated) => {
                    setLivePartnerTicketOverride(updated);
                    onReplyAdded?.(updated?.metadata);
                  }}
                  onOpenDirectConnect={() => {
                    onClose();
                    window.dispatchEvent(
                      new CustomEvent("sanctuary-open-partner-direct-connect", {
                        detail: activePartnerTicket,
                      })
                    );
                  }}
                  onConnectExternalUserPreview={
                    pApp.supabase_url && pApp.supabase_anon_key
                      ? () => {
                        void mountApplyingSpokeExternalUserPreview({
                          ticketId: String(activePartnerTicket.id),
                          gameTitle: defaultGameName,
                          schemaId: defaultSchemaId,
                          supabaseUrl: String(pApp.supabase_url),
                          supabaseAnonKey: String(pApp.supabase_anon_key),
                          uplinkBundle: pApp.uplink_bundle || undefined,
                        });
                      }
                      : undefined
                  }
                />
              );
            }

            return null;
          })()}

          {activeDossierTab === "details" &&
            ticket.metadata?.logs &&
            ticket.metadata.logs !== "null" &&
            ticket.metadata.logs.trim() !== "" && (
              <UniversalGroup
                title={t("ticket_attached_logs", "Attached Logs")}
                icon={t("icon_terminal", "terminal")}
              >
                <TicketLogViewer logs={ticket.metadata.logs} />
              </UniversalGroup>
            )}

          {activeDossierTab === "discussion" && viewerIsStaff && !effectiveReadOnly && (
            <UniversalGroup
              title={t("ticket_specialists_title", "Assigned Specialists")}
              icon={t("icon_engineering", "engineering")}
              count={specialistIds.length}
            >
              <div className="flex flex-col gap-3 w-full">
                {specialistIds.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {specialistIds.map((sid) => {
                      const prof = staffDirectory.find((p) => String(p.id) === sid);
                      const name = prof?.username || sid.substring(0, 8);
                      const roleTag = prof?.role ? t(`role_${String(prof.role).toLowerCase()}`, String(prof.role).toUpperCase()) : "";
                      return (
                        <div key={sid} className={VAULT_CHIP_CLASS}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_support_agent", "support_agent")}
                          </span>
                          <span>{roleTag ? `${name} (${roleTag})` : name}</span>
                          <button
                            type="button"
                            onClick={() => handleToggleSpecialist(sid, false)}
                            disabled={isUpdatingSpecialists}
                            className="ml-1 text-[var(--subtext)] hover:text-[var(--danger)] transition-colors bg-transparent border-0 cursor-pointer flex items-center relative"
                          >
                            <span className="material-symbols-outlined !text-[13px]">
                              {t("icon_close", "close")}
                            </span>
                            <HoverTooltip title={t("remove", "{Remove}")} variant="danger" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--subtext)] opacity-75 m-0">
                    {t("ticket_no_specialists", "No specialists attached. Add another staff specialist without releasing ticket ownership.")}
                  </p>
                )}
                <CustomDropdown
                  disableTint={true}
                  searchable={true}
                  value=""
                  placeholder={t("ticket_add_specialist_ph", "Add Staff Specialist...")}
                  options={staffDirectory
                    .filter((p) => !specialistIds.includes(String(p.id)))
                    .map((p) => {
                      const scopesText =
                        Array.isArray(p.role_scopes) && p.role_scopes.length > 0
                          ? ` · ${p.role_scopes.join(", ")}`
                          : "";
                      return {
                        id: String(p.id),
                        label: `${p.username || p.id.substring(0, 8)} (${String(p.role || "").toUpperCase()}${scopesText})`,
                      };
                    })}
                  onChange={(vals: string[]) => {
                    const picked = Array.isArray(vals) ? vals[0] : vals;
                    if (picked) handleToggleSpecialist(picked, true);
                  }}
                />
              </div>
            </UniversalGroup>
          )}

          {activeDossierTab === "discussion" &&
            replies.length === 0 &&
            (!viewerIsStaff || internalNotes.length === 0) &&
            (!Array.isArray(ticket.metadata?.email_dispatches) ||
              ticket.metadata.email_dispatches.length === 0) && (
              <UniversalGroup
                title={t("ticket_replies", "Replies")}
                icon={t("icon_forum", "forum")}
              >
                <div className="glass-surface rounded-xl px-4 py-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-xs text-[var(--subtext)]">
                  {t(
                    "ticket_no_replies_yet",
                    "No replies or staff notes have been posted on this ticket yet."
                  )}
                </div>
              </UniversalGroup>
            )}

          {activeDossierTab === "discussion" &&
            (replies.length > 0 || (viewerIsStaff && internalNotes.length > 0)) && (
              <UniversalGroup
                title={t("ticket_replies", "Replies")}
                icon={t("icon_forum", "forum")}
              >
                <div className="flex flex-col gap-3">
                  {[
                    ...replies.map((r) => ({ ...r, _isInternalNote: false, _sortTime: new Date(r.time || 0).getTime() })),
                    ...(viewerIsStaff
                      ? internalNotes.map((n) => ({
                        id: n.id,
                        author: n.author_label,
                        text: n.note_text,
                        time: n.created_at,
                        _isInternalNote: true,
                        _sortTime: new Date(n.created_at || 0).getTime(),
                      }))
                      : []),
                  ]
                    .sort((a, b) => a._sortTime - b._sortTime)
                    .map((r, idx) => (
                      <div
                        key={r.id || idx}
                        className={`glass-panel rounded-2xl overflow-hidden border flex flex-col ${r._isInternalNote
                            ? "border-[color-mix(in_srgb,var(--warning)_28%,transparent)]"
                            : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                          }`}
                      >
                        <div className="px-4 py-2.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-8 h-8 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 ${r._isInternalNote ? "text-[var(--warning)]" : "text-[var(--accent)]"}`}>
                              <span className="text-xs font-black">
                                {(r.author || "U").charAt(0).toUpperCase()}
                              </span>
                            </div>
                            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                              <span className="text-xs font-black text-[var(--text)] leading-snug break-words">
                                {r.author}
                              </span>
                              <span className="text-[10px] font-mono font-medium text-[var(--subtext)] opacity-80 leading-snug">
                                {r.time
                                  ? new Date(r.time).toLocaleString()
                                  : t("date_unknown", "Unknown Date")}
                              </span>
                            </div>
                          </div>
                          {r._isInternalNote && (
                            <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                                {t("icon_lock", "lock")}
                              </span>
                              <span className="text-[var(--warning)]">
                                {t("ticket_internal_staff_note", "Internal Staff Note")}
                              </span>
                            </span>
                          )}
                        </div>

                        <div className="p-4">
                          <div className="glass-surface rounded-xl px-4 py-3 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-xs font-medium text-[var(--text)] leading-relaxed break-words whitespace-pre-wrap">
                            {renderTextWithIcons(r.text)}
                          </div>
                        </div>
                      </div>
                    ))}
                </div>
              </UniversalGroup>
            )}

          {activeDossierTab === "discussion" &&
            Array.isArray(ticket.metadata?.email_dispatches) &&
            ticket.metadata.email_dispatches.length > 0 && (
              <UniversalGroup
                title={t("keeper_email_dispatches_title", "Outbound Custom Email Dispatches")}
                icon={t("icon_outgoing_mail", "outgoing_mail")}
                count={ticket.metadata.email_dispatches.length}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ticket.metadata.email_dispatches.map((ed: any, idx: number) => {
                    const rawSender = String(
                      ed.from_name || ed.from_identity || senderIdentityLabel
                    )
                      .replace(/\s*<[^>]+>/g, "")
                      .trim();
                    const cleanSender = normalizeLegacySenderName(
                      rawSender,
                      senderIdentityLabel
                    );
                    const statusMeta = getEmailDispatchStatusMeta(ed.status, t);
                    const providerLabel = formatEmailProviderLabel(ed.provider);
                    const maskedTo = maskEmailsInText(ed.to_email || "");
                    return (
                      <UniversalCard
                        key={ed.id || idx}
                        layout="vertical"
                        statusColor={statusMeta.cardStatusColor}
                        icon={t("icon_mark_email_read", "mark_email_read")}
                        bannerTopLabel={statusMeta.label}
                        bannerTopRightLabel={providerLabel}
                        bannerBottomLabel={maskedTo || cleanSender}
                        title={
                          <span className="no-text-case font-mono">
                            {maskedTo || cleanSender || senderIdentityLabel}
                          </span>
                        }
                        subtitle={
                          ed.subject
                            ? `${ed.subject} • ${cleanSender}`
                            : cleanSender || senderIdentityLabel
                        }
                        imageOverlay={
                          <div className="absolute top-2.5 left-3 flex flex-nowrap items-center gap-1.5 max-w-[calc(100%-6.5rem)] z-30 pointer-events-none">
                            <span className={VAULT_CHIP_CLASS}>
                              <span
                                className={`material-symbols-outlined !text-[12px] ${statusMeta.iconColorClass}`}
                              >
                                {statusMeta.iconName}
                              </span>
                              <span>{statusMeta.label}</span>
                            </span>
                          </div>
                        }
                        onClick={() =>
                          setActiveDispatchThread({
                            threadId: ed.thread_id || null,
                            dispatchId: ed.id || null,
                            subject: ed.subject || ticket.title || undefined,
                          })
                        }
                        footer={
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className="text-[10px] font-bold text-[var(--subtext)] opacity-80 truncate">
                              {providerLabel}
                              {ed.sent_at ? ` • ${new Date(ed.sent_at).toLocaleDateString()}` : ""}
                            </span>
                            <span className="text-[10px] font-black text-[var(--text)] group-hover/card:text-[var(--accent)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover/card:opacity-100 group-hover:opacity-100 translate-x-2 group-hover/card:translate-x-0 group-hover:translate-x-0 shrink-0">
                              <span>{t("keepers_email_open_thread", "Open Thread")}</span>
                              <span className="text-base leading-none">&rarr;</span>
                            </span>
                          </div>
                        }
                      />
                    );
                  })}
                </div>
              </UniversalGroup>
            )}

          {activeDossierTab === "discussion" &&
            effectiveCanReply &&
            !effectiveReadOnly &&
            !["resolved", "rejected"].includes(statusLower) && (
              <UniversalGroup
                title={t("dossier_add_reply", "Add Reply")}
                icon={t("icon_reply", "reply")}
                headerAction={
                  (ticket.table_name || tableName) === "keeper_tickets" && sendEmailCopy ? (
                    <PanelHeaderGroup>
                      <PanelHeaderButton
                        icon={
                          revealContactEmail
                            ? t("icon_visibility_off", "visibility_off")
                            : t("icon_visibility", "visibility")
                        }
                        tooltip={
                          revealContactEmail
                            ? t("keepers_email_mask_recipient", "Hide Recipient Email")
                            : t("keepers_email_reveal_recipient", "Reveal Recipient Email")
                        }
                        onClick={() => setRevealContactEmail((prev) => !prev)}
                      />
                    </PanelHeaderGroup>
                  ) : undefined
                }
              >
                {(ticket.table_name || tableName) === "keeper_tickets" &&
                  responseTemplates.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                        {t("keepers_email_load_tpl_label", "Load Response Template")}
                      </label>
                      <CustomDropdown
                        disableTint={true}
                        value=""
                        placeholder={t(
                          "keepers_email_load_tpl_ph",
                          "Choose a Human Response Template..."
                        )}
                        onChange={(vals: string[]) => {
                          const chosen = responseTemplates.find((tpl) => tpl.id === vals[0]);
                          if (chosen) {
                            setReplyText(chosen.body);
                          }
                        }}
                        options={responseTemplates.map((tpl) => ({
                          id: tpl.id,
                          label: `${tpl.name} (${tpl.category || t("keepers_email_tpl_default_cat", "Support")})`,
                        }))}
                      />
                    </div>
                  )}

                {viewerIsStaff && (
                  <SidePanelPillToggle
                    label={t("ticket_internal_note_toggle", "Internal Staff Note (Staff Only)")}
                    description={t(
                      "ticket_internal_note_desc",
                      "Hidden from the {Citizen}. Notify only claimer and attached specialists."
                    )}
                    icon={t("icon_lock", "lock")}
                    checked={isInternalNoteMode}
                    onChange={(v: boolean) => {
                      setIsInternalNoteMode(v);
                      if (v) setSendEmailCopy(false);
                    }}
                    variant="warning"
                  />
                )}

                <UniversalTextArea
                  value={replyText}
                  onChange={setReplyText}
                  placeholder={
                    isInternalNoteMode
                      ? t("ticket_internal_note_ph", "Write an internal staff note...")
                      : t("dossier_reply_placeholder", "Write your response...")
                  }
                />

                {(ticket.table_name || tableName) === "keeper_tickets" && !isInternalNoteMode && (
                  <div className="flex flex-col gap-2.5 pt-1">
                    <SidePanelPillToggle
                      label={t(
                        "keeper_email_toggle_label",
                        "Also Dispatch Official Email Reply"
                      )}
                      description={
                        <span className="font-mono">{senderIdentityLabel}</span>
                      }
                      icon={t("icon_outgoing_mail", "outgoing_mail")}
                      checked={sendEmailCopy}
                      onChange={setSendEmailCopy}
                    />
                    {sendEmailCopy && (
                      <UniversalInput
                        label={t("keeper_email_recipient_label", "Recipient Email Address")}
                        type={revealContactEmail ? "email" : "password"}
                        className="no-text-case"
                        value={emailRecipient}
                        onChange={setEmailRecipient}
                        placeholder={t(
                          "keeper_email_recipient_placeholder",
                          "citizen@domain.com"
                        )}
                      />
                    )}
                  </div>
                )}

                <ActionButton
                  onClick={handleSendReply}
                  disabled={
                    !replyText.trim() ||
                    isSubmitting ||
                    ((ticket.table_name || tableName) === "keeper_tickets" &&
                      sendEmailCopy &&
                      !emailRecipient.trim().includes("@"))
                  }
                  className="w-full"
                  icon={t("icon_send", "send")}
                  variant="glass"
                  label={
                    isSubmitting
                      ? t("btn_submitting", "Submitting...")
                      : viewerIsStaff && isInternalNoteMode
                        ? t("ticket_btn_post_internal_note", "Post Internal Staff Note")
                        : (ticket.table_name || tableName) === "keeper_tickets" &&
                          sendEmailCopy
                          ? t(
                            "keeper_email_btn_send_reply_and_email",
                            "Send Reply & Dispatch Custom Email"
                          )
                          : t("btn_send_reply", "Send Reply")
                  }
                />
              </UniversalGroup>
            )}

          {activeDossierTab === "details" && isKeepersSpokeViewCopy && (
            <UniversalGroup
              title={t("dmca_spoke_view_copy_title", "Partner Spoke Relay Copy (Read-Only)")}
              icon={t("icon_visibility", "visibility")}
            >
              <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_24%,transparent)] bg-[color-mix(in_srgb,var(--accent)_5%,transparent)] flex items-start gap-2.5 text-xs no-text-case">
                <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                  {t("icon_info", "info")}
                </span>
                <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                  {t(
                    "dmca_spoke_custody_note_body",
                    "Sanctuary Foundry is non-custodial over Partner Spoke catalogs. This record is a read-only Keepers Core audit copy to track the 48-hour statutory relay SLA before Partner Spoke gateway review."
                  )}
                </span>
              </div>
            </UniversalGroup>
          )}

          {(activeDossierTab === "discussion" || activeDossierTab === "validation") &&
            !effectiveReadOnly &&
            onTakeAction &&
            !["resolved", "rejected", "closed"].includes(statusLower) && (
              <UniversalGroup
                title={t("admin_actions", "Admin Actions")}
                icon={t("icon_admin_panel_settings", "admin_panel_settings")}
                headerColorClass="text-[var(--danger)]"
              >
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 relative z-10">
                  <UniversalInput
                    label={`${t("dossier_action_reason", "Action Reason")} *`}
                    value={reason}
                    onChange={setReason}
                    placeholder={t(
                      "dossier_reason_placeholder",
                      "Provide reason..."
                    )}
                  />

                  <div className="flex flex-col gap-1.5 relative z-[70]">
                    <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                      {t("action", "Action")} *
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={selectedAction}
                      options={availableActions.map((action) => ({
                        id: action,
                        label:
                          t(
                            `ticket_dossier_action_${action.toLowerCase()}`,
                            action
                          ) || action,
                      }))}
                      onChange={(v: string[]) => setSelectedAction(v[0])}
                      placeholder={t("dossier_select_action", "Select Action")}
                    />
                  </div>
                </div>
                {selectedAction === "ESCALATED" && (
                  <div className="flex flex-col gap-1.5 mt-3">
                    <label className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest px-1">
                      {t("ticket_escalated_scope_label", "Target Specialist Scope (Optional)")}
                    </label>
                    <CustomDropdown
                      disableTint={true}
                      value={escalatedScope || ""}
                      placeholder={t("ticket_escalated_scope_ph", "Standard Tier Escalation")}
                      options={[
                        { id: "", label: t("ticket_escalated_scope_ph", "Standard Tier Escalation") },
                        { id: "support", label: t("role_scope_support", "Support Suite") },
                        { id: "malware", label: t("role_scope_malware", "Malware Suite") },
                        { id: "compliance", label: t("role_scope_compliance", "DMCA & Compliance") },
                        { id: "catalog", label: t("role_scope_catalog", "Catalog & Queues") },
                        { id: "taxonomy", label: t("role_scope_taxonomy", "Taxonomy & Schema") },
                      ]}
                      onChange={(v: string[]) => setEscalatedScope(v[0] || "")}
                    />
                  </div>
                )}
              </UniversalGroup>
            )}
        </div>
      </SidePanel>

      <EmailConversationSidePanel
        isOpen={Boolean(activeDispatchThread)}
        onClose={() => setActiveDispatchThread(null)}
        threadId={activeDispatchThread?.threadId}
        dispatchId={activeDispatchThread?.dispatchId}
        ticketId={ticket?.id || null}
        initialSubject={activeDispatchThread?.subject || ticket?.title || undefined}
        templates={responseTemplates}
        fromName={senderIdentityLabel}
        onThreadUpdated={() => onReplyAdded?.(ticket?.metadata)}
      />

      <SpokeTargetDossierSidePanel
        isOpen={Boolean(dossierTarget)}
        onClose={() => setDossierTarget(null)}
        item={dossierTarget?.item || null}
        spokeGame={dossierTarget?.spokeGame || null}
        preResolved={dossierTarget?.preResolved}
      />
    </>
  );
}
