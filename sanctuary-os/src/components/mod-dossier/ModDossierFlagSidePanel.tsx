import { useEffect, useMemo, useState } from "react";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import {
  ActionButton,
  DashboardStatTile,
  PanelHeaderButton,
  PanelHeaderGroup,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalInput, UniversalTextArea } from "../universal/UniversalLayout";
import {
  BLINDED_EMAIL_REGEX,
  collectAllLegalTargetIdentifiers,
  DEFAULT_LEGAL_COMPLIANCE_DRAFT,
  DmcaGuidedComplianceForm,
  DmcaSubTypeSelector,
  getLegalComplianceMissingReasons,
  isLegalComplianceDraftValid,
  isRealLegalEmail,
  type LegalComplianceDraft,
  type LegalNoticeSubType,
} from "../../landing/DmcaAndLegalFlowSteps";
import { resolveActiveGatewayGameId } from "../../hub-components/compliance/dmcaQueueHelpers";
import { invalidateHubCommandCache } from "../../utils/hubCommandCache";
import { formatCleanModTitle } from "../../side-panels/CommandIncompatiblePanel";
import {
  extractCleanUuid,
  getComplianceTierDisplay,
  isPlaceholderVersionStr,
  pickFirstValidAuthor,
} from "../../mod-dossier/dossierHelpersAndFetch";

type FlagDrawerCategory = "fcl" | "metadata" | "legal";
type MetadataFlagSubIssue =
  | "Outdated Information"
  | "Inaccurate Information"
  | "Broken Link"
  | "Suspected Malware";

let cachedPartnerGamesList: any[] | null = null;

function resolveTargetIdentifierAndKind(
  targetMod: any,
  parentMod: any
): {
  identifier: string;
  dbId: string;
  sha256: string;
  kind: "mod" | "collection";
  title: string;
  author: string;
} {
  const directUuid =
    extractCleanUuid(targetMod?.dbId) ||
    extractCleanUuid(targetMod?.id) ||
    (Array.isArray(targetMod?.flavors)
      ? targetMod.flavors
          .map((fl: any) => extractCleanUuid(fl?.dbId) || extractCleanUuid(fl?.id))
          .find(Boolean)
      : "") ||
    (Array.isArray(targetMod?._groupedMods)
      ? targetMod._groupedMods
          .map((gm: any) => extractCleanUuid(gm?.dbId) || extractCleanUuid(gm?.id))
          .find(Boolean)
      : "") ||
    "";

  const rawHashCandidate =
    [
      targetMod?.hash,
      ...(Array.isArray(targetMod?.flavors)
        ? targetMod.flavors.map((fl: any) => fl?.hash)
        : []),
      ...(Array.isArray(targetMod?._groupedMods)
        ? targetMod._groupedMods.map((gm: any) => gm?.hash)
        : []),
      parentMod?.hash,
    ]
      .map((h) => String(h || "").trim())
      .find((h) => /^[0-9a-f]{64}$/i.test(h)) || "";

  const sha256 = rawHashCandidate ? rawHashCandidate.toLowerCase() : "";

  const rawTitle =
    targetMod?._groupedTitle ||
    (targetMod?.displayName &&
    !/^(FOLDER_|SET_|LOCAL_SET_)/i.test(String(targetMod.displayName))
      ? targetMod.displayName
      : String(targetMod?.name || parentMod?.displayName || parentMod?.name || "")
          .replace(/^(FOLDER_|SET_|LOCAL_SET_)/i, "")
          .split(/[/\\]/)
          .pop() || "");
  const cleanTitle =
    formatCleanModTitle(
      String(rawTitle)
        .replace(/_/g, " ")
        .replace(/\.[^/.]+$/, "")
    ) || String(rawTitle || "Unknown");

  const author = String(
    targetMod?.author || parentMod?.author || ""
  ).trim();

  const isCollection = Boolean(
    targetMod?.isVirtual ||
      (Array.isArray(targetMod?.flavors) && targetMod.flavors.length > 1)
  );

  return {
    identifier: directUuid || sha256,
    dbId: directUuid,
    sha256,
    kind: isCollection ? "collection" : "mod",
    title: cleanTitle,
    author,
  };
}

export interface ModDossierFlagSidePanelProps {
  isOpen: boolean;
  onClose: () => void;
  t: (key: string, fallback?: string) => string;
  targetMod: any;
  parentMod: any;
  isNexusView: boolean;
  flagComplianceTier: number;
  setFlagComplianceTier: (tier: number) => void;
  flagReasonNotes: string;
  setFlagReasonNotes: (val: string) => void;
  isSubmittingFlag: boolean;
  onSubmitCommunityFlag: (
    reason: string,
    customTier?: number,
    explicitTargetMod?: any,
    explicitNotes?: string
  ) => void;
  onStatutoryFilingSubmitted?: () => void;
}

export function ModDossierFlagSidePanel({
  isOpen,
  onClose,
  t,
  targetMod,
  parentMod,
  isNexusView,
  flagComplianceTier,
  setFlagComplianceTier,
  flagReasonNotes,
  setFlagReasonNotes,
  isSubmittingFlag,
  onSubmitCommunityFlag,
  onStatutoryFilingSubmitted,
}: ModDossierFlagSidePanelProps) {
  const session = useStore((state) => state.session);
  const sessionEmail = String(session?.user?.email || "");

  const [activeCategory, setActiveCategory] =
    useState<FlagDrawerCategory>("fcl");
  const [selectedMetadataIssue, setSelectedMetadataIssue] =
    useState<MetadataFlagSubIssue>("Outdated Information");
  const [selectedLegalType, setSelectedLegalType] =
    useState<Exclude<LegalNoticeSubType, "dmca_counter" | "privacy_general">>(
      "dmca_takedown"
    );
  const [selectedQuickChips, setSelectedQuickChips] = useState<string[]>([]);

  const [isStatutoryDrawerOpen, setIsStatutoryDrawerOpen] = useState(false);
  const [partnerGames, setPartnerGames] = useState<any[]>(
    () => cachedPartnerGamesList || []
  );
  const [legalDraft, setLegalDraft] = useState<LegalComplianceDraft>(
    DEFAULT_LEGAL_COMPLIANCE_DRAFT
  );
  const [legalReplyEmail, setLegalReplyEmail] = useState("");
  const [isSubmittingStatutory, setIsSubmittingStatutory] = useState(false);

  const effectiveTarget = targetMod || parentMod;
  const resolvedTarget = useMemo(
    () => resolveTargetIdentifierAndKind(effectiveTarget, parentMod),
    [effectiveTarget, parentMod]
  );

  const resolvedAuthor =
    pickFirstValidAuthor(t, effectiveTarget, parentMod) ||
    t("unknown", "Unknown");

  const resolvedVersion = useMemo(() => {
    const candidates = [
      ...(Array.isArray(effectiveTarget?.mod_versions)
        ? effectiveTarget.mod_versions.map((mv: any) => mv?.version_label)
        : []),
      effectiveTarget?.latest_version,
      effectiveTarget?.version,
      parentMod?.latest_version,
      parentMod?.version,
    ];
    const valid = candidates.find((v) => !isPlaceholderVersionStr(v, t));
    return valid ? String(valid).trim() : t("unknown", "Unknown");
  }, [effectiveTarget, parentMod, t]);

  const currentComplianceMeta = useMemo(
    () => getComplianceTierDisplay(effectiveTarget, isNexusView, t),
    [effectiveTarget, isNexusView, t]
  );

  const normalizedFclTier = useMemo(() => {
    const num = Number(flagComplianceTier || 1);
    if (num >= 1 && num <= 4) return num;
    return 1;
  }, [flagComplianceTier]);

  useEffect(() => {
    if (!isOpen) return;
    if (flagComplianceTier < 1 || flagComplianceTier > 4) {
      setFlagComplianceTier(1);
    }
    setSelectedQuickChips([]);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    if (cachedPartnerGamesList && cachedPartnerGamesList.length > 0) {
      setPartnerGames(cachedPartnerGamesList);
      return;
    }
    let mounted = true;
    supabaseAuth
      .from("sanctuary_games")
      .select("id, name, schema_id, status")
      .order("name", { ascending: true })
      .then(({ data }) => {
        if (!mounted || !Array.isArray(data)) return;
        cachedPartnerGamesList = data;
        setPartnerGames(data);
      });
    return () => {
      mounted = false;
    };
  }, [isOpen]);

  const matchedPartnerSpoke = useMemo(() => {
    const candidate = String(resolveActiveGatewayGameId() || "").trim();
    if (!candidate || partnerGames.length === 0) return null;
    const low = candidate.toLowerCase();
    return (
      partnerGames.find(
        (g: any) =>
          String(g.id || "").toLowerCase() === low ||
          String(g.schema_id || "").toLowerCase() === low
      ) || null
    );
  }, [partnerGames]);

  const fclCards = useMemo(
    () => [
      {
        tier: 1,
        badge: "T1",
        icon: t("icon_18_up_rating", "18_up_rating"),
        title: t("flag_fcl_t1_title", "Explicit / Mature"),
        desc: t(
          "flag_fcl_t1_desc",
          "Unlabeled 18+ nudity, adult animations, or mature romantic/intimate gameplay."
        ),
        colorClass: "text-[var(--warning)]",
      },
      {
        tier: 2,
        badge: "T2",
        icon: t("icon_medication", "medication"),
        title: t("flag_fcl_t2_title", "Illicit / Substance"),
        desc: t(
          "flag_fcl_t2_desc",
          "Unlabeled narcotics, illicit trafficking systems, or controlled-substance mechanics."
        ),
        colorClass: "text-[var(--warning)]",
      },
      {
        tier: 3,
        badge: "T3",
        icon: t("icon_local_fire_department", "local_fire_department"),
        title: t("flag_fcl_t3_violence_title", "Extreme Violence"),
        desc: t(
          "flag_fcl_t3_violence_desc",
          "Graphic gore, dismemberment, or extreme lethal violence unsuitable for unrated catalogs."
        ),
        colorClass: "text-[var(--danger)]",
      },
      {
        tier: 4,
        badge: "T4",
        icon: t("icon_block", "block"),
        title: t("flag_fcl_t4_taboo_title", "Taboo / Prohibited"),
        desc: t(
          "flag_fcl_t4_taboo_desc",
          "Severe taboo or non-statutory prohibited themes excluded from public {Nexus} discovery."
        ),
        colorClass: "text-[var(--danger)]",
      },
    ],
    [t]
  );

  const fclQuickChips = useMemo(() => {
    if (normalizedFclTier === 1) {
      return [
        t("flag_chip_unlabeled_18", "Unlabeled 18+ textures or meshes"),
        t("flag_chip_adult_anim", "Explicit adult animations"),
        t("flag_chip_mature_dialogue", "Mature / explicit dialogue or UI"),
        t("flag_chip_missing_fcl_tag", "Published as Tier 0 without rating"),
      ];
    }
    if (normalizedFclTier === 2) {
      return [
        t("flag_chip_substance_gameplay", "Controlled substance gameplay system"),
        t("flag_chip_illicit_trade", "Illicit dealing or contraband mechanics"),
        t("flag_chip_substance_props", "Unlabeled drug / paraphernalia assets"),
      ];
    }
    if (normalizedFclTier === 3) {
      return [
        t("flag_chip_graphic_gore", "Graphic gore or dismemberment"),
        t("flag_chip_extreme_weapons", "Extreme lethal violence animations"),
        t("flag_chip_distressing_blood", "Explicit blood/injury textures"),
      ];
    }
    return [
      t("flag_chip_taboo_theme", "Prohibited taboo theme in public catalog"),
      t("flag_chip_hate_harassment", "Targeted harassment or hateful imagery"),
      t("flag_chip_severe_policy", "Violates public {Nexus} content boundary"),
    ];
  }, [normalizedFclTier, t]);

  const metadataCards = useMemo(
    () => [
      {
        id: "Outdated Information" as MetadataFlagSubIssue,
        badge: t("outdated", "Outdated"),
        icon: t("icon_history", "history"),
        title: t("flag_meta_outdated_title", "Outdated Patch / Version"),
        desc: t(
          "flag_meta_outdated_desc",
          "Broken by a recent game patch, superseded version number, or stale compatibility tag."
        ),
        colorClass: "text-[var(--warning)]",
      },
      {
        id: "Inaccurate Information" as MetadataFlagSubIssue,
        badge: t("metadata", "Metadata"),
        icon: t("icon_edit_note", "edit_note"),
        title: t("flag_meta_inaccurate_title", "Inaccurate Credits or Dependencies"),
        desc: t(
          "flag_meta_inaccurate_desc",
          "Missing required dependency, wrong {Mason} attribution, or inaccurate category."
        ),
        colorClass: "text-[var(--accent)]",
      },
      {
        id: "Broken Link" as MetadataFlagSubIssue,
        badge: t("link", "URL"),
        icon: t("icon_link_off", "link_off"),
        title: t("flag_meta_broken_link_title", "Broken Download or Source URL"),
        desc: t(
          "flag_meta_broken_link_desc",
          "404 download URL, dead external host, or moved manifest endpoint."
        ),
        colorClass: "text-[var(--warning)]",
      },
      {
        id: "Suspected Malware" as MetadataFlagSubIssue,
        badge: "T8",
        icon: t("icon_gpp_bad", "gpp_bad"),
        title: t("flag_meta_malware_title", "Suspected Malware / Unsafe Script"),
        desc: t(
          "flag_meta_malware_desc",
          "Obfuscated payload, unauthorized network/webhook call, or destructive script (routes to Malware Queue)."
        ),
        colorClass: "text-[var(--danger)]",
      },
    ],
    [t]
  );

  const metadataQuickChips = useMemo(() => {
    if (selectedMetadataIssue === "Suspected Malware") {
      return [
        t("flag_chip_mal_network", "Unauthorized outbound network / webhook call"),
        t("flag_chip_mal_obfuscated", "Heavily obfuscated script payload"),
        t("flag_chip_mal_exec", "Unexpected executable / native binary"),
        t("flag_chip_mal_fs", "Reads or modifies files outside game sandbox"),
      ];
    }
    if (selectedMetadataIssue === "Broken Link") {
      return [
        t("flag_chip_url_404", "Source URL returns 404 / page removed"),
        t("flag_chip_url_redirect", "Redirects to unrelated or expired domain"),
        t("flag_chip_manifest_dead", "Static Edge manifest URL unreachable"),
      ];
    }
    if (selectedMetadataIssue === "Inaccurate Information") {
      return [
        t("flag_chip_missing_dep", "Missing required dependency in dossier"),
        t("flag_chip_wrong_category", "Miscategorized {Mod} type"),
        t("flag_chip_wrong_author", "Incorrect {Mason} credit"),
        t("flag_chip_missing_dlc", "Missing required DLC pack tag"),
      ];
    }
    return [
      t("flag_chip_broken_patch", "Broken on latest game update"),
      t("flag_chip_newer_release", "Newer release available from {Mason}"),
      t("flag_chip_ui_exception", "Causes UI glitches or script exception"),
    ];
  }, [selectedMetadataIssue, t]);

  const legalCards = useMemo(
    () => [
      {
        id: "dmca_takedown" as const,
        badge: "T5 • 17 U.S.C. § 512",
        icon: t("icon_copyright", "copyright"),
        title: t("flag_legal_dmca_title", "DMCA Copyright Takedown (Tier 5)"),
        desc: t(
          "flag_legal_dmca_desc",
          "For copyright owners or authorized agents reporting stolen meshes, code, or assets. Triggers immediate Tier 5 soft-hide (48h Spoke SLA). Claimant legal identity is forwarded to the {Mason} upon validation; eligible for 10–14 business day § 512(g) counter-notice."
        ),
        colorClass: "text-[var(--warning)]",
      },
      {
        id: "take_it_down_ncii" as const,
        badge: "T6 • 47 U.S.C. § 223a",
        icon: t("icon_policy", "policy"),
        title: t(
          "flag_legal_take_it_down_title",
          "Federal TAKE IT DOWN Act — 48h NCII / AI Deepfake (Tier 6)"
        ),
        desc: t(
          "flag_legal_take_it_down_desc",
          "For depicted individuals, parents/guardians, or representatives reporting authentic or AI-generated non-consensual intimate depictions. Triggers immediate Tier 6 soft-hide + duplicate SHA-256 hash scrub within 48 hours. Victim identity remains sealed."
        ),
        colorClass: "text-[var(--danger)]",
      },
      {
        id: "report_act_csam" as const,
        badge: "T7 • 18 U.S.C. § 2258A",
        icon: t("icon_shield_lock", "shield_lock"),
        title: t(
          "flag_legal_report_act_title",
          "Federal REPORT Act — Child Safety Emergency Lockdown (Tier 7)"
        ),
        desc: t(
          "flag_legal_report_act_desc",
          "Emergency report of apparent CSAM, child sexual exploitation, child trafficking, or minor enticement. Triggers immediate Tier 7 lockdown, strict zero suspect tip-off, and a 1-year encrypted forensic capsule in Keepers Core for NCMEC CyberTipline filing."
        ),
        colorClass: "text-[var(--danger)]",
      },
    ],
    [t]
  );

  const toggleQuickChip = (chipText: string) => {
    const exists = selectedQuickChips.includes(chipText);
    const nextChips = exists
      ? selectedQuickChips.filter((c) => c !== chipText)
      : [...selectedQuickChips, chipText];
    setSelectedQuickChips(nextChips);

    if (!exists) {
      const current = flagReasonNotes.trim();
      if (!current.toLowerCase().includes(chipText.toLowerCase())) {
        setFlagReasonNotes(current ? `${current}\n• ${chipText}` : `• ${chipText}`);
      }
    }
  };

  const openSwornStatutoryFlow = (
    subType: Exclude<LegalNoticeSubType, "dmca_counter" | "privacy_general">
  ) => {
    const spokeId = matchedPartnerSpoke?.id ? String(matchedPartnerSpoke.id) : "";
    const hasSpokeScope = Boolean(spokeId);
    const preTarget = resolvedTarget.identifier
      ? [
          {
            identifier: resolvedTarget.identifier,
            kind: resolvedTarget.kind,
            title: resolvedTarget.title,
            subtitle: resolvedAuthor,
          },
        ]
      : [];

    setLegalDraft({
      ...DEFAULT_LEGAL_COMPLIANCE_DRAFT,
      subType,
      targetScope: hasSpokeScope ? "spoke" : "hub",
      targetSpokeId: spokeId,
      selectedTargets: hasSpokeScope ? preTarget : [],
      targetIdentifiersRaw:
        !hasSpokeScope && resolvedTarget.identifier
          ? resolvedTarget.identifier
          : "",
      workUrl: String(effectiveTarget?.url || parentMod?.url || "").trim().startsWith("http")
        ? String(effectiveTarget?.url || parentMod?.url || "").trim()
        : "",
    });
    const unblinded =
      sessionEmail && !BLINDED_EMAIL_REGEX.test(sessionEmail) ? sessionEmail : "";
    setLegalReplyEmail(unblinded);
    setIsStatutoryDrawerOpen(true);
  };

  const unblindedSessionEmail =
    sessionEmail && !BLINDED_EMAIL_REGEX.test(sessionEmail) ? sessionEmail : "";
  const effectiveLegalEmail = legalReplyEmail || unblindedSessionEmail;

  const statutoryMissingReasons = useMemo(
    () =>
      getLegalComplianceMissingReasons(
        legalDraft,
        effectiveLegalEmail,
        "",
        "",
        t
      ),
    [legalDraft, effectiveLegalEmail, t]
  );

  const handleSubmitSwornStatutoryNotice = async () => {
    if (
      !isLegalComplianceDraftValid(
        legalDraft,
        effectiveLegalEmail,
        "",
        ""
      )
    ) {
      useStore
        .getState()
        .pushStatus(
          t(
            "dmca_incomplete_notice_err",
            "Please complete all required statutory elements and attestations before submitting."
          ),
          "warning"
        );
      return;
    }

    setIsSubmittingStatutory(true);
    try {
      const token = session?.access_token || "";
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: {
          ...(legalDraft.targetScope === "spoke" && legalDraft.targetSpokeId
            ? { game_id: legalDraft.targetSpokeId }
            : {}),
          action: "submit_dmca_or_legal_notice",
          payload: {
            notice_type: legalDraft.subType,
            report_category: legalDraft.reportCategory || "csam_2258a",
            target_scope: legalDraft.targetScope,
            target_spoke_id:
              legalDraft.targetScope === "spoke" ? legalDraft.targetSpokeId : null,
            target_identifiers: collectAllLegalTargetIdentifiers(legalDraft),
            original_notice_id: legalDraft.originalNoticeId.trim() || null,
            work_description: legalDraft.workDescription.trim(),
            work_url: legalDraft.workUrl.trim() || null,
            legal_contact: {
              full_legal_name: legalDraft.fullLegalName.trim(),
              company_or_agent: legalDraft.companyOrAgent.trim(),
              physical_address: legalDraft.physicalAddress.trim(),
              phone: legalDraft.phone.trim(),
              email: effectiveLegalEmail.trim(),
            },
            good_faith_attested: legalDraft.goodFaithAttested,
            perjury_authority_attested: legalDraft.perjuryAuthorityAttested,
            jurisdiction_attested: legalDraft.jurisdictionAttested,
            forwarding_acknowledged: true,
            electronic_signature:
              legalDraft.electronicSignature.trim() ||
              legalDraft.fullLegalName.trim(),
          },
        },
      });

      if (error || data?.error || data?.ok === false) {
        throw new Error(
          error?.message ||
            data?.error ||
            t("alert_error", "Failed to submit statutory notice.")
        );
      }

      if (data?.hub_ticket_id) {
        void supabaseAuth.functions
          .invoke("keeper-email-dispatch", {
            body: { mode: "ticket_ack", ticket_id: data.hub_ticket_id },
          })
          .catch(() => {});
      }

      invalidateHubCommandCache("wayfinder");
      invalidateHubCommandCache("oversight");
      invalidateHubCommandCache("keeper");
      window.dispatchEvent(new CustomEvent("sanctuary-compliance-updated"));

      useStore
        .getState()
        .pushStatus(
          data?.relay_status === "PENDING_NCMEC_REPORT"
            ? t(
                "report_act_tier7_sealed_toast",
                "Emergency REPORT Act filing locked at Tier 7 and sealed in Keepers Core 1-Year Forensic Preservation Vault for NCMEC CyberTipline review."
              )
            : legalDraft.subType === "take_it_down_ncii"
              ? t(
                  "take_it_down_spoke_relay_toast",
                  "TAKE IT DOWN Act notice soft-hidden at Tier 6 across identical SHA-256 hashes and routed to Partner Spoke Wayfinder & Oversight queue (48h SLA)."
                )
              : t(
                  "dmca_spoke_relay_toast",
                  "Statutory DMCA notice soft-hidden at Tier 5 and routed to Partner Spoke Wayfinder & Oversight queue (48h SLA)."
                ),
          "success"
        );

      setIsStatutoryDrawerOpen(false);
      onClose();
      onStatutoryFilingSubmitted?.();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          err?.message || t("alert_error", "Failed to submit statutory notice."),
          "error"
        );
    } finally {
      setIsSubmittingStatutory(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <SidePanel
        isOpen={isOpen}
        onClose={onClose}
        title={t("flag_title", "Flag {Mod}")}
        subtitle={t(
          "flag_wide_subtitle",
          "Route content classification, metadata/security reports, or sworn statutory filings."
        )}
        icon={t("icon_flag", "flag")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[92vw] md:w-[760px] max-w-[100vw]"
        backdropZ="z-[120008]"
        panelZ="z-[120009]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_flag", "flag")}
            overline={`${resolvedAuthor} • ${resolvedVersion}`}
            title={resolvedTarget.title}
            description={t(
              "flag_wide_hero_desc",
              "Choose a report pathway below: FCL Content Ratings (Tiers 1–4) route to Oversight Compliance as Pending; Metadata & Malware checks open guided corrections or alert Security Oversight; Statutory Legal Notices (Tiers 5, 6, and 7) launch sworn statutory workflows."
            )}
            badge={currentComplianceMeta.value}
            badgeIcon={t("icon_shield", "shield")}
            variant="warning"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
              <StatBox
                label={t("target", "Target")}
                value={
                  resolvedTarget.kind === "collection"
                    ? t("dmca_kind_collection", "Collection")
                    : t("dmca_kind_mod", "{Mod}")
                }
                icon={
                  resolvedTarget.kind === "collection"
                    ? t("icon_folder_special", "folder_special")
                    : t("icon_inventory_2", "inventory_2")
                }
                iconColorClass="text-[var(--accent)]"
              />
              <StatBox
                label={t("identifier", "Identifier")}
                value={
                  resolvedTarget.dbId
                    ? `#${resolvedTarget.dbId.slice(0, 8)}`
                    : resolvedTarget.sha256
                      ? `SHA-256 • ${resolvedTarget.sha256.slice(0, 10)}…`
                      : t("source_local", "Local")
                }
                icon={t("icon_fingerprint", "fingerprint")}
                iconColorClass="text-[var(--success)]"
              />
            </div>
          </SidePanelHeroCard>

          <SidePanelFilterBar className="grid-cols-1 sm:grid-cols-3 gap-2.5">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_policy", "policy")}
              label={t("flag_tab_fcl", "Content Rating")}
              value="T1–T4"
              isActive={activeCategory === "fcl"}
              onClick={() => {
                setActiveCategory("fcl");
                setSelectedQuickChips([]);
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_troubleshoot", "troubleshoot")}
              label={t("metadata_and_security", "Metadata & Security")}
              value={4}
              isActive={activeCategory === "metadata"}
              onClick={() => {
                setActiveCategory("metadata");
                setSelectedQuickChips([]);
              }}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_gavel", "gavel")}
              label={t("flag_tab_legal", "Legal & Statutory")}
              value="T5•T6•T7"
              isActive={activeCategory === "legal"}
              onClick={() => {
                setActiveCategory("legal");
                setSelectedQuickChips([]);
              }}
            />
          </SidePanelFilterBar>

          {activeCategory === "fcl" && (
            <>
              <UniversalGroup
                title={t(
                  "flag_fcl_group_title",
                  "Select FCL Content Classification (Tiers 1–4)"
                )}
                icon={t("icon_policy", "policy")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {fclCards.map((card) => {
                    const active = normalizedFclTier === card.tier;
                    return (
                      <button
                        key={card.tier}
                        type="button"
                        onClick={() => {
                          setFlagComplianceTier(card.tier);
                          setSelectedQuickChips([]);
                        }}
                        className={`text-left p-4 rounded-2xl glass-surface border transition-all cursor-pointer flex flex-col gap-2.5 no-text-case ${
                          active
                            ? "border-[var(--accent)] sa-glass-active"
                            : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0">
                            <span
                              className={`material-symbols-outlined !text-[18px] ${card.colorClass}`}
                            >
                              {card.icon}
                            </span>
                          </div>
                          <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                            <span
                              className={`material-symbols-rounded !text-[12px] ${card.colorClass}`}
                            >
                              {active
                                ? t("icon_check_circle", "check_circle")
                                : t("icon_shield", "shield")}
                            </span>
                            <span className={card.colorClass}>{card.badge}</span>
                          </span>
                        </div>
                        <div className="flex flex-col gap-1">
                          <span className="text-xs sm:text-sm font-black text-[var(--text)] leading-snug">
                            {card.title}
                          </span>
                          <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                            {card.desc}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </UniversalGroup>

              <UniversalGroup
                title={t("flag_context_group_title", "Quick Reasons & Evidence Notes")}
                icon={t("icon_notes", "notes")}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {fclQuickChips.map((chip) => {
                      const active = selectedQuickChips.includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => toggleQuickChip(chip)}
                          className={`px-3 py-1.5 rounded-xl glass-surface border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer no-text-case ${
                            active
                              ? "border-[var(--accent)] sa-glass-active text-[var(--text)]"
                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                          }`}
                        >
                          <span
                            className={`material-symbols-outlined !text-[14px] ${
                              active ? "text-[var(--accent)]" : ""
                            }`}
                          >
                            {active
                              ? t("icon_check_circle", "check_circle")
                              : t("icon_add", "add")}
                          </span>
                          <span>{chip}</span>
                        </button>
                      );
                    })}
                  </div>

                  <UniversalTextArea
                    label={t("reason", "Reason")}
                    value={flagReasonNotes}
                    onChange={(val) => setFlagReasonNotes(val)}
                    placeholder={t(
                      "flag_fcl_notes_ph",
                      "Add specific details (where the content appears, missing warnings, or affected modules) so Oversight staff can verify quickly..."
                    )}
                    rows={4}
                  />

                  <ActionButton
                    variant="warning"
                    icon={
                      isSubmittingFlag
                        ? t("icon_sync", "sync")
                        : t("icon_policy", "policy")
                    }
                    label={
                      isSubmittingFlag
                        ? t("submitting", "Submitting...")
                        : `${t("submit_compliance_flag_btn", "Submit to Oversight Compliance")} (T${normalizedFclTier})`
                    }
                    disabled={isSubmittingFlag}
                    onClick={() =>
                      onSubmitCommunityFlag(
                        "compliance",
                        normalizedFclTier,
                        effectiveTarget,
                        flagReasonNotes
                      )
                    }
                    className="!w-full !h-11 !justify-center"
                  />
                </div>
              </UniversalGroup>
            </>
          )}

          {activeCategory === "metadata" && (
            <>
              <UniversalGroup
                title={t(
                  "flag_meta_group_title",
                  "Select Metadata, Link, or Malware Issue"
                )}
                icon={t("icon_troubleshoot", "troubleshoot")}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {metadataCards.map((card) => {
                    const active = selectedMetadataIssue === card.id;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => {
                          setSelectedMetadataIssue(card.id);
                          setSelectedQuickChips([]);
                        }}
                        className={`text-left p-4 rounded-2xl glass-surface border transition-all cursor-pointer flex flex-col gap-2.5 no-text-case ${
                          active
                            ? "border-[var(--accent)] sa-glass-active"
                            : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0">
                            <span
                              className={`material-symbols-outlined !text-[18px] ${card.colorClass}`}
                            >
                              {card.icon}
                            </span>
                          </div>
                          <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                            <span
                              className={`material-symbols-rounded !text-[12px] ${card.colorClass}`}
                            >
                              {active
                                ? t("icon_check_circle", "check_circle")
                                : card.icon}
                            </span>
                            <span className={card.colorClass}>{card.badge}</span>
                          </span>
                        </div>
                        <div className="flex flex-col gap-1">
                          <span className="text-xs sm:text-sm font-black text-[var(--text)] leading-snug">
                            {card.title}
                          </span>
                          <span className="text-[11px] text-[var(--subtext)] leading-relaxed">
                            {card.desc}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </UniversalGroup>

              <UniversalGroup
                title={t("flag_context_group_title", "Quick Reasons & Evidence Notes")}
                icon={t("icon_notes", "notes")}
              >
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {metadataQuickChips.map((chip) => {
                      const active = selectedQuickChips.includes(chip);
                      return (
                        <button
                          key={chip}
                          type="button"
                          onClick={() => toggleQuickChip(chip)}
                          className={`px-3 py-1.5 rounded-xl glass-surface border text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer no-text-case ${
                            active
                              ? "border-[var(--accent)] sa-glass-active text-[var(--text)]"
                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                          }`}
                        >
                          <span
                            className={`material-symbols-outlined !text-[14px] ${
                              active ? "text-[var(--accent)]" : ""
                            }`}
                          >
                            {active
                              ? t("icon_check_circle", "check_circle")
                              : t("icon_add", "add")}
                          </span>
                          <span>{chip}</span>
                        </button>
                      );
                    })}
                  </div>

                  <UniversalTextArea
                    label={t("details", "Details")}
                    value={flagReasonNotes}
                    onChange={(val) => setFlagReasonNotes(val)}
                    placeholder={
                      selectedMetadataIssue === "Suspected Malware"
                        ? t(
                            "flag_malware_notes_ph",
                            "Describe suspicious file paths, external endpoints, or behavior so Security Oversight can audit the binary/script..."
                          )
                        : t(
                            "flag_meta_notes_ph",
                            "Optional notes to pre-fill your metadata correction or help Architects verify the update..."
                          )
                    }
                    rows={4}
                  />

                  <ActionButton
                    variant={
                      selectedMetadataIssue === "Suspected Malware"
                        ? "danger"
                        : "accent"
                    }
                    icon={
                      isSubmittingFlag
                        ? t("icon_sync", "sync")
                        : selectedMetadataIssue === "Suspected Malware"
                          ? t("icon_gpp_bad", "gpp_bad")
                          : t("icon_edit_note", "edit_note")
                    }
                    label={
                      isSubmittingFlag
                        ? t("submitting", "Submitting...")
                        : selectedMetadataIssue === "Suspected Malware"
                          ? t(
                              "flag_submit_malware_btn",
                              "Route Suspected Malware to Security Oversight (Tier 8 Review)"
                            )
                          : t(
                              "flag_open_meta_correction_btn",
                              "Continue to Guided Metadata Correction"
                            )
                    }
                    disabled={isSubmittingFlag}
                    onClick={() =>
                      onSubmitCommunityFlag(
                        selectedMetadataIssue,
                        undefined,
                        effectiveTarget,
                        flagReasonNotes
                      )
                    }
                    className="!w-full !h-11 !justify-center"
                  />
                </div>
              </UniversalGroup>
            </>
          )}

          {activeCategory === "legal" && (
            <UniversalGroup
              title={t(
                "flag_legal_group_title",
                "Sworn Statutory Legal & Child-Safety Filings (Tiers 5 • 6 • 7)"
              )}
              icon={t("icon_gavel", "gavel")}
            >
              <div className="flex flex-col gap-3">
                <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] flex items-start gap-3">
                  <span className="material-symbols-outlined !text-[18px] text-[var(--accent)] shrink-0 mt-0.5">
                    {t("icon_verified_user", "verified_user")}
                  </span>
                  <p className="text-xs text-[var(--subtext)] leading-relaxed m-0 no-text-case">
                    {t(
                      "flag_legal_separation_note",
                      "Statutory removals cannot be triggered by anonymous 1-click flags. Selecting a statutory pathway below opens the sworn compliance form pre-linked to this {Mod} and workspace."
                    )}
                  </p>
                </div>

                <div className="flex flex-col gap-3">
                  {legalCards.map((card) => {
                    const active = selectedLegalType === card.id;
                    return (
                      <div
                        key={card.id}
                        onClick={() => setSelectedLegalType(card.id)}
                        className={`p-4 rounded-2xl glass-surface border transition-all cursor-pointer flex flex-col gap-3 no-text-case ${
                          active
                            ? "border-[var(--accent)] sa-glass-active"
                            : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] flex items-center justify-center shrink-0">
                              <span
                                className={`material-symbols-outlined !text-[20px] ${card.colorClass}`}
                              >
                                {card.icon}
                              </span>
                            </div>
                            <span className="text-xs sm:text-sm font-black text-[var(--text)] leading-snug">
                              {card.title}
                            </span>
                          </div>
                          <span className={`${VAULT_CHIP_CLASS} ml-auto shrink-0`}>
                            <span
                              className={`material-symbols-rounded !text-[12px] ${card.colorClass}`}
                            >
                              {active
                                ? t("icon_check_circle", "check_circle")
                                : card.icon}
                            </span>
                            <span className={card.colorClass}>{card.badge}</span>
                          </span>
                        </div>
                        <p className="text-xs text-[var(--subtext)] leading-relaxed m-0">
                          {card.desc}
                        </p>
                      </div>
                    );
                  })}
                </div>

                <ActionButton
                  variant={
                    selectedLegalType === "report_act_csam"
                      ? "danger"
                      : "primary"
                  }
                  icon={t("icon_gavel", "gavel")}
                  label={
                    selectedLegalType === "report_act_csam"
                      ? t(
                          "flag_open_report_act_btn",
                          "Open Federal REPORT Act Emergency Filing (Tier 7)"
                        )
                      : selectedLegalType === "take_it_down_ncii"
                        ? t(
                            "flag_open_take_it_down_btn",
                            "Open Federal TAKE IT DOWN Act 48h Filing (Tier 6)"
                          )
                        : t(
                            "flag_open_dmca_btn",
                            "Open Sworn DMCA Takedown Notice (Tier 5)"
                          )
                  }
                  onClick={() => openSwornStatutoryFlow(selectedLegalType)}
                  className="!w-full !h-11 !justify-center"
                />
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      {/* =====================================================================
          STACKED SWORN STATUTORY LEGAL FILING DRAWER (PRE-TARGETED TO MOD)
         ===================================================================== */}
      <SidePanel
        isOpen={isStatutoryDrawerOpen}
        onClose={() => setIsStatutoryDrawerOpen(false)}
        title={t("landing_contact_type_legal", "Legal, DMCA & Privacy")}
        subtitle={`${resolvedTarget.title} • ${matchedPartnerSpoke?.name || t("sanctuary_foundry", "Sanctuary Foundry")}`}
        icon={t("icon_gavel", "gavel")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[92vw] md:w-[760px] max-w-[100vw]"
        backdropZ="z-[120010]"
        panelZ="z-[120011]"
        headerActions={
          <PanelHeaderGroup>
            <PanelHeaderButton
              icon={
                isSubmittingStatutory
                  ? t("icon_sync", "sync")
                  : t("icon_send", "send")
              }
              variant="accent"
              disabled={
                isSubmittingStatutory || statutoryMissingReasons.length > 0
              }
              tooltip={
                statutoryMissingReasons.length > 0
                  ? `${t("form_missing_prefix", "Missing:")} ${statutoryMissingReasons
                      .slice(0, 3)
                      .join(" • ")}`
                  : t("dmca_submit_short_btn", "Submit Notice")
              }
              onClick={handleSubmitSwornStatutoryNotice}
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <UniversalGroup
            title={t("landing_contact_group_routing", "Inquiry & Reply Contact")}
            icon={t("icon_tune", "tune")}
          >
            <DmcaSubTypeSelector
              draft={legalDraft}
              onChange={(next) =>
                setLegalDraft({
                  ...next,
                  selectedTargets:
                    next.subType === "privacy_general"
                      ? []
                      : legalDraft.selectedTargets,
                })
              }
            />

            <div className="flex flex-col gap-1.5">
              <UniversalInput
                label={
                  legalDraft.subType === "report_act_csam"
                    ? t("report_act_email_opt_label", "Email Address (Optional)")
                    : `${t("dmca_email_short_label", "Email Address")} *`
                }
                type="email"
                className="no-text-case"
                value={effectiveLegalEmail}
                onChange={setLegalReplyEmail}
                placeholder={
                  legalDraft.subType === "report_act_csam"
                    ? t(
                        "report_act_email_opt_ph",
                        "Optional contact email (never shared with uploader)"
                      )
                    : "legal@company.com"
                }
              />
              {legalDraft.subType !== "report_act_csam" &&
                Boolean(sessionEmail) &&
                BLINDED_EMAIL_REGEX.test(sessionEmail) &&
                !legalReplyEmail.trim() && (
                  <span className="text-[11px] font-medium text-[var(--subtext)] px-1 no-text-case">
                    {legalDraft.subType === "take_it_down_ncii"
                      ? t(
                          "take_it_down_blinded_autofill_suppressed",
                          "Blinded Email autofill was withheld: 47 U.S.C. § 223a (Pub. L. 119-12) requires a real, non-blinded email address for tracking and removal confirmation."
                        )
                      : t(
                          "dmca_512_blinded_autofill_suppressed",
                          "Blinded Email autofill was withheld: 17 U.S.C. § 512 requires a real, non-blinded email address."
                        )}
                  </span>
                )}
              {legalDraft.subType !== "report_act_csam" &&
                effectiveLegalEmail.trim().length > 0 &&
                !isRealLegalEmail(effectiveLegalEmail) && (
                  <span className="text-[11px] font-bold text-[var(--warning)] px-1 no-text-case">
                    {t(
                      "dmca_strict_email_validation_err",
                      "A valid, non-blinded email address is required for statutory takedown and counter-notice filings."
                    )}
                  </span>
                )}
            </div>
          </UniversalGroup>

          <DmcaGuidedComplianceForm
            draft={legalDraft}
            onChange={setLegalDraft}
            games={partnerGames}
          />

          <ActionButton
            variant={
              legalDraft.subType === "report_act_csam" ? "danger" : "primary"
            }
            className="w-full"
            icon={
              isSubmittingStatutory
                ? t("icon_sync", "sync")
                : t("icon_send", "send")
            }
            label={
              isSubmittingStatutory
                ? t("btn_submitting", "Submitting...")
                : legalDraft.subType === "report_act_csam"
                  ? t("report_act_submit_short_btn", "Submit REPORT Act Escalation")
                  : t("dmca_submit_short_btn", "Submit Notice")
            }
            disabled={
              isSubmittingStatutory || statutoryMissingReasons.length > 0
            }
            tooltip={
              statutoryMissingReasons.length > 0
                ? t("form_incomplete_tooltip_title", "Complete Required Fields to Submit")
                : undefined
            }
            tooltipSubtitle={
              statutoryMissingReasons.length > 0
                ? `${t("form_missing_prefix", "Missing:")} ${statutoryMissingReasons
                    .slice(0, 4)
                    .join(" • ")}`
                : undefined
            }
            onClick={handleSubmitSwornStatutoryNotice}
          />
        </div>
      </SidePanel>
    </>
  );
}
