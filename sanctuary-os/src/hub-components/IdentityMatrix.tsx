import {
  SidePanelHeroCard,
  SidePanelPillToggle,
  UniversalGroup,
  UniversalInput,
  UniversalTextArea,
} from "../components/universal/UniversalLayout";
import { useState, useEffect } from "react";
import { supabase, supabaseAuth } from "../supabase";
import { useLexicon } from "../LexiconContext";
import {
  CustomDropdown,
  SidePanel,
  StatBox,
  EmptyState,
  ActionButton,
  GlassCheckbox,
  PanelHeaderGroup,
  PanelHeaderButton,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
  type HubOverviewQuickAction,
} from "../components/layouts/ElevatedHubLayout";
import { useStore } from "../store";
import { logArchitectAction } from "../lib/audit";
import TicketDossierSidePanel from "../side-panels/TicketDossierSidePanel";
import {
  MasonApplicationCard,
  MasonApplicationReviewSidePanel,
} from "../side-panels/MasonApplicationReviewSidePanel";
import {
  fetchSpokeMasonApplications,
  type MasonVerificationApplication,
} from "../utils/masonVerificationClient";
import {
  fetchSpokeStaffApplicationsForReview,
  type SpokeStaffApplication,
} from "../utils/spokeStaffApplicationsClient";
import {
  SpokeStaffApplicationCard,
  SpokeStaffApplicationReviewSidePanel,
} from "../side-panels/SpokeStaffApplicationSidePanels";
import {
  normalizeSpokeIdentityTab,
  partitionSpokeIdentities,
  SpokeIdentityTierBody,
} from "./SpokeIdentityTierViews";
import { maskEmailsInText } from "../utils/sanctuaryEmailTemplates";
import {
  getScopeMetaForRole,
  hasStaffScope,
  sanitizeRoleScopesForRole,
} from "../utils/roleScopes";

export const ROLES = ["citizen", "mason", "architect", "oversight", "wayfinder"];

const IDENTITY_ROLE_RANKS: Record<string, number> = {
  citizen: 0,
  mason: 1,
  architect: 2,
  core_dev: 2,
  senior_architect: 3,
  oversight: 4,
  wayfinder: 5,
  admin: 6,
  keeper: 7,
};

export function getIdentityRoleRank(role?: string | null): number {
  const clean = String(role || "citizen").trim().toLowerCase();
  return IDENTITY_ROLE_RANKS[clean] ?? 0;
}

export function detectIdentityDemotion(params: {
  isCreateMason?: boolean;
  isKeepers?: boolean;
  previousRole?: string | null;
  nextRole?: string | null;
  wasMasonVerified?: boolean;
  nextMasonVerified?: boolean;
  wasProfileLinked?: boolean;
  nextProfileLinked?: boolean;
}): {
  isDemotion: boolean;
  isRoleLowered: boolean;
  isMasonVerificationRevoked: boolean;
  isMasonProfileUnlinked: boolean;
} {
  if (params.isCreateMason) {
    return {
      isDemotion: false,
      isRoleLowered: false,
      isMasonVerificationRevoked: false,
      isMasonProfileUnlinked: false,
    };
  }
  const hasPrevRole = Boolean(params.previousRole && String(params.previousRole).trim());
  const isRoleLowered =
    hasPrevRole &&
    getIdentityRoleRank(params.nextRole) < getIdentityRoleRank(params.previousRole);
  const isMasonVerificationRevoked =
    !params.isKeepers &&
    Boolean(params.wasMasonVerified) &&
    !Boolean(params.nextMasonVerified);
  const isMasonProfileUnlinked =
    !params.isKeepers &&
    Boolean(params.wasProfileLinked) &&
    !Boolean(params.nextProfileLinked);

  return {
    isDemotion:
      isRoleLowered || isMasonVerificationRevoked || isMasonProfileUnlinked,
    isRoleLowered,
    isMasonVerificationRevoked,
    isMasonProfileUnlinked,
  };
}

const getRoleMeta = (role: string, t: any) => {
  const r = (role || "citizen").toLowerCase();
  if (r === "mason") {
    return {
      icon: t("icon_architecture", "architecture"),
      iconColor: "text-[var(--success)]",
      colorVar: "var(--success)",
    };
  }
  if (r === "architect" || r === "core_dev") {
    return {
      icon: t("icon_engineering", "engineering"),
      iconColor: "text-[var(--accent)]",
      colorVar: "var(--accent)",
    };
  }
  if (r === "wayfinder" || r === "oversight") {
    return {
      icon: t("icon_admin_panel_settings", "admin_panel_settings"),
      iconColor: "text-[var(--warning)]",
      colorVar: "var(--warning)",
    };
  }
  if (r === "keeper" || r === "admin") {
    return {
      icon: t("icon_admin_panel_settings", "admin_panel_settings"),
      iconColor: "text-[var(--accent)]",
      colorVar: "var(--accent)",
    };
  }
  return {
    icon: t("icon_person", "person"),
    iconColor: "text-[var(--subtext)]",
    colorVar: "var(--subtext)",
  };
};

export function CustomRoleSelect({ value, onChange, roles, isBlacklisted }: any) {
  const { t } = useLexicon();
  const options = roles.map((r: string) => ({
    id: r,
    label: t(`role_${r.toLowerCase()}`, r.replace(/_/g, " ").toUpperCase()),
  }));
  return (
    <div
      className={`w-full ${
        isBlacklisted
          ? "[&_button]:!bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] [&_button]:!border-[color-mix(in_srgb,var(--danger)_30%,transparent)] [&_button]:!text-[var(--danger)]"
          : ""
      }`}
    >
      <CustomDropdown
        disableTint={true}
        value={value}
        options={options}
        onChange={(v: string[]) => onChange(v[0])}
        placeholder={t("select_role", "Select Role")}
      />
    </div>
  );
}

export function ProfileSearchDropdown({ value, onChange, profiles }: any) {
  const { t } = useLexicon();
  const options = [
    {
      id: "__unlinked__",
      label: t("unlinked_profile", "Unlinked Profile"),
    },
    ...(profiles || []).map((p: any) => ({
      id: p.id,
      label: `${p.username || t("unknown", "Unknown")} (${t(
        `role_${(p.role || "citizen").toLowerCase()}`,
        (p.role || "citizen").toUpperCase()
      )})`,
    })),
  ];

  return (
    <div className="w-full">
      <CustomDropdown
        disableTint={true}
        searchable={true}
        value={value || "__unlinked__"}
        options={options}
        onChange={(vals: string[]) => {
          const picked = Array.isArray(vals) ? vals[0] : vals;
          onChange(!picked || picked === "__unlinked__" ? null : picked);
        }}
        placeholder={t("unlinked_profile", "Unlinked Profile")}
      />
    </div>
  );
}

const EMPTY_ARRAY: any[] = [];

export function SharedIdentityEditor({
  profile,
  mason = null,
  isCreateMason = false,
  allProfiles = EMPTY_ARRAY,
  allMasons = EMPTY_ARRAY,
  onClose,
  onUpdated,
  isWayfinder = false,
  isSkinny = false,
  isKeepers = false,
  backdropZ,
  panelZ,
}: {
  profile?: any;
  mason?: any;
  isCreateMason?: boolean;
  allProfiles?: any[];
  allMasons?: any[];
  onClose: () => void;
  onUpdated: () => void;
  isWayfinder?: boolean;
  isSkinny?: boolean;
  isKeepers?: boolean;
  backdropZ?: string;
  panelZ?: string;
}) {
  const { t } = useLexicon();
  const [editRole, setEditRole] = useState("citizen");
  const [editRoleScopes, setEditRoleScopes] = useState<string[] | null>(null);
  const [isBanned, setIsBanned] = useState(false);
  const [isCommBanned, setIsCommBanned] = useState(false);
  const [editReason, setEditReason] = useState("");
  const [editCommReason, setEditCommReason] = useState("");
  const [demotionReason, setDemotionReason] = useState("");
  const [confirmDemotion, setConfirmDemotion] = useState(false);

  // Mason Linking State
  const [enableMasonLink, setEnableMasonLink] = useState(false);
  const [activeMasonId, setActiveMasonId] = useState<string | null>(null);
  const [masonName, setMasonName] = useState("");
  const [linkedProfileId, setLinkedProfileId] = useState<string | null>(null);
  const [isMasonVerified, setIsMasonVerified] = useState(false);
  const [localProfiles, setLocalProfiles] = useState<any[]>(allProfiles);
  const [localMasons, setLocalMasons] = useState<any[]>(allMasons);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [status, setStatus] = useState("");

  const isOpen = Boolean(profile || mason || isCreateMason);
  const currentUser = useStore((state) => state.session?.user);
  const callerRole = useStore((state) => state.userRole);
  const callerRoleScopes = useStore((state) => state.userRoleScopes);

  // Ensure profiles & masons are available even when opened standalone (e.g., from Audit Logs)
  useEffect(() => {
    if (!isOpen || isKeepers) return;
    if (allProfiles.length > 0) setLocalProfiles(allProfiles);
    if (allMasons.length > 0) setLocalMasons(allMasons);

    if (allProfiles.length === 0 || allMasons.length === 0) {
      Promise.all([
        supabase.from("profiles").select("*").order("username"),
        supabase.from("masons").select("*").order("name"),
      ]).then(([profRes, masonRes]) => {
        if (profRes.data) setLocalProfiles(profRes.data);
        if (masonRes.data) setLocalMasons(masonRes.data);
      });
    }
  }, [isOpen, isKeepers, allProfiles, allMasons]);

  // Synchronize initial state when panel opens
  useEffect(() => {
    if (!isOpen) return;
    setStatus("");
    setDemotionReason("");
    setConfirmDemotion(false);

    if (isCreateMason) {
      setEnableMasonLink(true);
      setActiveMasonId(null);
      setMasonName("");
      setLinkedProfileId(null);
      setIsMasonVerified(true);
      setEditRole("citizen");
      setEditRoleScopes(null);
      setIsBanned(false);
      setIsCommBanned(false);
      setEditReason("");
      setEditCommReason("");
      return;
    }

    if (mason) {
      setEnableMasonLink(true);
      setActiveMasonId(mason.id);
      setMasonName(mason.name || "");
      setLinkedProfileId(mason.profile_id || null);
      setIsMasonVerified(Boolean(mason.is_verified));

      const matchedProfile =
        localProfiles.find((p: any) => p.id === mason.profile_id) ||
        allProfiles.find((p: any) => p.id === mason.profile_id) ||
        profile ||
        null;

      setEditRole(matchedProfile?.role || (mason.is_verified ? "mason" : "citizen"));
      setEditRoleScopes(
        Array.isArray(matchedProfile?.role_scopes) ? matchedProfile.role_scopes : null
      );
      setIsBanned(Boolean(matchedProfile?.is_banned));
      setIsCommBanned(Boolean(matchedProfile?.is_comm_banned));
      setEditReason(matchedProfile?.blacklist_reason || "");
      setEditCommReason(matchedProfile?.comm_blacklist_reason || "");
      return;
    }

    if (profile) {
      setEditRole(profile.role || "citizen");
      setEditRoleScopes(
        Array.isArray(profile.role_scopes) ? profile.role_scopes : null
      );
      setIsBanned(Boolean(profile.is_banned));
      setIsCommBanned(Boolean(profile.is_comm_banned));
      setEditReason(profile.blacklist_reason || "");
      setEditCommReason(profile.comm_blacklist_reason || "");

      const matchedMason =
        localMasons.find((m: any) => m.profile_id === profile.id) ||
        allMasons.find((m: any) => m.profile_id === profile.id) ||
        null;

      if (matchedMason) {
        setEnableMasonLink(true);
        setActiveMasonId(matchedMason.id);
        setMasonName(matchedMason.name || profile.username || "");
        setLinkedProfileId(profile.id);
        setIsMasonVerified(Boolean(matchedMason.is_verified));
      } else {
        setEnableMasonLink(false);
        setActiveMasonId(null);
        setMasonName(profile.username || "");
        setLinkedProfileId(profile.id);
        setIsMasonVerified(false);
      }
    }
  }, [isOpen, profile, mason, isCreateMason, localMasons.length, localProfiles.length]);

  // Resolve currently active profile (either passed directly or linked via dropdown)
  const effectiveProfile =
    (linkedProfileId
      ? localProfiles.find((p: any) => p.id === linkedProfileId) ||
        allProfiles.find((p: any) => p.id === linkedProfileId)
      : null) || profile;

  // When changing linkedProfileId in Mason mode, hydrate that profile's role & ban state
  const handleSelectLinkedProfile = (newProfId: string | null) => {
    setLinkedProfileId(newProfId);
    setConfirmDemotion(false);
    if (newProfId) {
      const found =
        localProfiles.find((p: any) => p.id === newProfId) ||
        allProfiles.find((p: any) => p.id === newProfId);
      if (found) {
        if (!masonName.trim() && found.username) {
          setMasonName(found.username);
        }
        setEditRole(
          isMasonVerified && (!found.role || found.role === "citizen")
            ? "mason"
            : found.role || "citizen"
        );
        setEditRoleScopes(
          Array.isArray(found.role_scopes) ? found.role_scopes : null
        );
        setIsBanned(Boolean(found.is_banned));
        setIsCommBanned(Boolean(found.is_comm_banned));
        setEditReason(found.blacklist_reason || "");
        setEditCommReason(found.comm_blacklist_reason || "");
      }
    }
  };

  const isEditingSelf = Boolean(
    effectiveProfile?.id && currentUser?.id === effectiveProfile.id
  );
  const isLockedStaffProfile = Boolean(
    !isWayfinder &&
      !isKeepers &&
      effectiveProfile &&
      ["oversight", "wayfinder", "admin"].includes(String(effectiveProfile.role || "").toLowerCase())
  );

  const canEditRoleScopesFor = (roleName: string) => {
    const clean = String(roleName || "").trim().toLowerCase();
    if (isKeepers || isLockedStaffProfile) return false;
    if (!["oversight", "architect", "senior_architect"].includes(clean)) return false;
    if (isWayfinder) return true;
    return (
      ["architect", "senior_architect"].includes(clean) &&
      hasStaffScope(callerRole, callerRoleScopes, "identities")
    );
  };
  const showRoleScopeGroup = Boolean(
    effectiveProfile && canEditRoleScopesFor(editRole)
  );
  const scopeMetaOptions = getScopeMetaForRole(editRole);

  const originalMasonRecord =
    mason ||
    (activeMasonId
      ? localMasons.find((m: any) => m.id === activeMasonId) ||
        allMasons.find((m: any) => m.id === activeMasonId) ||
        null
      : null);
  const originallyVerifiedMason = Boolean(originalMasonRecord?.is_verified);
  const originallyLinkedProfileId = originalMasonRecord?.profile_id || null;

  const projectedRole =
    !isKeepers && isMasonVerified && editRole === "citizen" ? "mason" : editRole;

  const demotionState = detectIdentityDemotion({
    isCreateMason,
    isKeepers,
    previousRole: effectiveProfile?.role || null,
    nextRole: effectiveProfile ? projectedRole : null,
    wasMasonVerified: originallyVerifiedMason,
    nextMasonVerified: isMasonVerified,
    wasProfileLinked: Boolean(originallyLinkedProfileId),
    nextProfileLinked: Boolean(linkedProfileId),
  });
  const isDemotion = demotionState.isDemotion;
  const isDemotionSafeguardSatisfied =
    !isDemotion || (demotionReason.trim().length >= 3 && confirmDemotion);

  const handleCommitUnified = async () => {
    if (effectiveProfile) {
      if (isEditingSelf && editRole !== effectiveProfile.role) {
        setStatus(t("err_self_role_modify", "Action denied: You cannot modify your own role."));
        return;
      }
      if (isBanned && !editReason.trim()) {
        setStatus(t("err_upload_ban_reason", "Reason is required for upload ban."));
        return;
      }
      if (isCommBanned && !editCommReason.trim()) {
        setStatus(t("err_comms_ban_reason", "Reason is required for comms ban."));
        return;
      }
    }

    if (isDemotion) {
      if (demotionReason.trim().length < 3) {
        setStatus(
          t(
            "err_demotion_reason_req",
            "Reason is required before demoting a role or revoking verified {Mason} status."
          )
        );
        return;
      }
      if (!confirmDemotion) {
        setStatus(
          t(
            "err_demotion_confirm_req",
            "Confirm the demotion safeguard check before saving."
          )
        );
        return;
      }
    }

    const shouldSaveMason =
      !isKeepers &&
      Boolean(
        isMasonVerified ||
          enableMasonLink ||
          activeMasonId ||
          mason ||
          isCreateMason
      );

    if (shouldSaveMason) {
      const resolvedMasonName = (
        masonName.trim() ||
        effectiveProfile?.username ||
        ""
      ).trim();
      if (!resolvedMasonName) {
        setStatus(t("err_mason_name_req", "{Mason} name is required."));
        return;
      }
    }

    setIsSubmitting(true);
    setStatus(t("identities_updating", "Updating..."));

    try {
      // 1. Keepers Core Mode
      if (isKeepers && effectiveProfile) {
        const res = await supabaseAuth
          .from("profiles")
          .update({
            role: editRole,
            is_banned: isBanned,
            blacklist_reason: isBanned ? editReason : null,
          })
          .eq("id", effectiveProfile.id)
          .select();

        if (res.error || !res.data || res.data.length === 0) {
          throw res.error || new Error(t("permission_denied", "Permission Denied."));
        }

        await supabase.rpc("secure_sync_hub_ban_to_spokes", {
          p_target_user_id: effectiveProfile.id,
        });

        await logArchitectAction(
          isBanned
            ? `Banned User (Upload)`
            : demotionState.isRoleLowered
              ? `Demoted role from ${effectiveProfile.role || "citizen"} to ${editRole}`
              : `Updated role to ${editRole}`,
          "profiles",
          effectiveProfile.username || effectiveProfile.id,
          isBanned
            ? editReason
            : isDemotion
              ? demotionReason.trim()
              : "Role Update",
          "Keepers Core",
          true,
          {
            role: { from: effectiveProfile.role || "citizen", to: editRole },
            is_banned: { from: Boolean(effectiveProfile.is_banned), to: Boolean(isBanned) },
          }
        );

        setStatus(t("identities_updated", "Identity updated."));
        onUpdated();
        setTimeout(() => {
          onClose();
          setIsSubmitting(false);
        }, 900);
        return;
      }

      // 2. Spoke Mode: Save Mason Linking / Verification if active
      let targetRoleToApply = editRole;
      if (shouldSaveMason) {
        const cleanMasonName = (
          masonName.trim() ||
          effectiveProfile?.username ||
          ""
        ).trim();
        const targetProfileId =
          linkedProfileId !== undefined
            ? linkedProfileId
            : profile?.id || null;

        if (activeMasonId) {
          const prevMason =
            mason || localMasons.find((m: any) => m.id === activeMasonId);
          const { error: mErr } = await supabase
            .from("masons")
            .update({
              name: cleanMasonName,
              profile_id: targetProfileId,
              is_verified: isMasonVerified,
            })
            .eq("id", activeMasonId);
          if (mErr) throw mErr;

          // If previous profile was unlinked, demote previous citizen if their role was mason
          if (
            prevMason?.profile_id &&
            prevMason.profile_id !== targetProfileId
          ) {
            const oldProf = localProfiles.find(
              (p: any) => p.id === prevMason.profile_id
            );
            if (oldProf && oldProf.role === "mason") {
              await supabase.rpc("secure_update_spoke_profile", {
                p_target_user_id: prevMason.profile_id,
                p_updates: { role: "citizen" },
              });
            }
          }
        } else {
          // Check if an unlinked mason with this exact name exists or insert a new one
          const existingUnlinked = localMasons.find(
            (m: any) =>
              (!m.profile_id || m.profile_id === targetProfileId) &&
              String(m.name || "").toLowerCase() === cleanMasonName.toLowerCase()
          );
          if (existingUnlinked) {
            const { error: mErr } = await supabase
              .from("masons")
              .update({
                name: cleanMasonName,
                profile_id: targetProfileId,
                is_verified: isMasonVerified,
              })
              .eq("id", existingUnlinked.id);
            if (mErr) throw mErr;
          } else {
            const { error: mErr } = await supabase.from("masons").insert({
              name: cleanMasonName,
              profile_id: targetProfileId,
              is_verified: isMasonVerified,
            });
            if (mErr) throw mErr;
          }
        }

        if (isMasonVerified && targetRoleToApply === "citizen") {
          targetRoleToApply = "mason";
        } else if (!isMasonVerified && !targetProfileId && targetRoleToApply === "mason") {
          targetRoleToApply = "citizen";
        }

        await logArchitectAction(
          demotionState.isMasonVerificationRevoked
            ? "Revoked Verified Mason Status"
            : demotionState.isMasonProfileUnlinked
              ? "Unlinked Mason Profile"
              : activeMasonId
                ? "Updated Mason Link & Verification"
                : "Created & Linked Mason Entity",
          "masons",
          cleanMasonName,
          isDemotion && demotionReason.trim()
            ? `${demotionReason.trim()} (Linked Profile: ${targetProfileId || "Unlinked"} | Verified: ${isMasonVerified})`
            : `Linked Profile: ${targetProfileId || "Unlinked"} | Verified: ${isMasonVerified}`,
          "Identity & Masons",
          false,
          {
            name: { to: cleanMasonName },
            profile_id: { to: targetProfileId || null },
            is_verified: { to: Boolean(isMasonVerified) },
          }
        );
      }

      // 3. Spoke Mode: Save Profile Role & Bans if a profile is selected/active
      if (effectiveProfile?.id && !isLockedStaffProfile) {
        const sanitizedScopes = sanitizeRoleScopesForRole(
          targetRoleToApply,
          editRoleScopes
        );
        const updatePayload: Record<string, any> = {
          role: targetRoleToApply,
          is_banned: isBanned,
          is_comm_banned: isCommBanned,
          blacklist_reason: isBanned ? editReason : null,
          comm_blacklist_reason: isCommBanned ? editCommReason : null,
        };
        if (
          canEditRoleScopesFor(targetRoleToApply)
        ) {
          updatePayload.role_scopes = sanitizedScopes;
        } else if (["citizen", "mason"].includes(String(targetRoleToApply).toLowerCase())) {
          updatePayload.role_scopes = null;
        }
        const res: any = await supabase.rpc("secure_update_spoke_profile", {
          p_target_user_id: effectiveProfile.id,
          p_updates: updatePayload,
        });
        const rpcErr =
          res.error || (res.data?.error ? new Error(res.data.error) : null);
        if (rpcErr) throw rpcErr;

        let auditReason =
          isDemotion && demotionReason.trim()
            ? demotionReason.trim()
            : "Role & Identity Update";
        let auditAction = demotionState.isRoleLowered
          ? `Demoted role from ${effectiveProfile.role || "citizen"} to ${targetRoleToApply}`
          : `Updated role to ${targetRoleToApply}`;
        if (isBanned || isCommBanned) {
          auditAction = `Banned User (${isBanned ? "Upload " : ""}${
            isCommBanned ? "Comms" : ""
          })`;
          auditReason = `Upload: ${editReason} | Comms: ${editCommReason}${
            isDemotion && demotionReason.trim()
              ? ` | Demotion: ${demotionReason.trim()}`
              : ""
          }`;
        }

        await logArchitectAction(
          auditAction,
          "profiles",
          effectiveProfile.username || effectiveProfile.id,
          auditReason,
          "Identity & Masons",
          false,
          {
            role: { from: effectiveProfile.role || "citizen", to: targetRoleToApply },
            is_banned: { from: Boolean(effectiveProfile.is_banned), to: Boolean(isBanned) },
            is_comm_banned: {
              from: Boolean(effectiveProfile.is_comm_banned),
              to: Boolean(isCommBanned),
            },
          }
        );
      }

      setStatus(t("identities_updated", "Identity updated."));
      onUpdated();
      setTimeout(() => {
        onClose();
        setIsSubmitting(false);
      }, 900);
    } catch (err: any) {
      setStatus(
        `${t("identities_failed_prefix", "Failed:")} ${
          err?.message || t("permission_denied", "Permission Denied.")
        }`
      );
      setIsSubmitting(false);
    }
  };

  const heroTitle = isCreateMason
    ? masonName || t("new_mason_title", "New {Mason}")
    : mason && !profile
      ? masonName || mason.name
      : effectiveProfile?.username
        ? `@${effectiveProfile.username}`
        : masonName || t("unknown", "Unknown");

  const heroDescription = isCreateMason
    ? t("linker_create_desc", "Register and link a {Mason} creator identity.")
    : effectiveProfile
      ? `${t("landing_id_prefix", "ID:")} ${effectiveProfile.id.substring(0, 12)}`
      : t("unlinked_profile", "Unlinked Profile");

  const showMasonDetails = Boolean(
    isMasonVerified || enableMasonLink || activeMasonId || mason || isCreateMason
  );

  return (
    <SidePanel
      isOpen={isOpen}
      onClose={onClose}
      title={
        isCreateMason
          ? t("btn_link_new_mason", "+ Link {Mason}")
          : t("edit_identity", "Edit Identity")
      }
      icon={
        isCreateMason || mason
          ? t("icon_architecture", "architecture")
          : t("icon_group", "group")
      }
      subtitle={
        effectiveProfile
          ? `#${String(effectiveProfile.id || "").slice(0, 8)} • ${t(
              `role_${(editRole || "citizen").toLowerCase()}`,
              (editRole || "citizen").toUpperCase()
            )}`
          : mason
            ? `#${String(mason.id || "").slice(0, 8)}`
            : t("linker_subtitle", "Verify {Masons} and link to {Citizen} profiles.")
      }
      widthClass={isSkinny ? "w-[90vw] max-w-[540px]" : "w-[92vw] md:w-[680px]"}
      backdropZ={backdropZ || (isSkinny ? "z-[60000]" : undefined)}
      panelZ={panelZ || (isSkinny ? "z-[60001]" : undefined)}
      headerActions={
        <PanelHeaderGroup>
          <PanelHeaderButton
            icon={t("icon_check", "check")}
            variant="success"
            tooltip={
              isSubmitting
                ? t("identities_updating", "Updating...")
                : t("ui_btn_commit", "Commit")
            }
            onClick={handleCommitUnified}
            disabled={
              isSubmitting ||
              !isDemotionSafeguardSatisfied ||
              (Boolean(effectiveProfile) && isBanned && !editReason.trim()) ||
              (Boolean(effectiveProfile) && isCommBanned && !editCommReason.trim()) ||
              (!isKeepers &&
                (Boolean(mason) || isCreateMason) &&
                !masonName.trim())
            }
          />
        </PanelHeaderGroup>
      }
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        <SidePanelHeroCard
          icon={
            isBanned || isCommBanned
              ? t("icon_gavel", "gavel")
              : isMasonVerified
                ? t("icon_verified", "verified")
                : showMasonDetails
                  ? t("icon_architecture", "architecture")
                  : t("icon_badge", "badge")
          }
          overline={
            isKeepers
              ? t("identities_title", "{Citizen} Directory")
              : t("identities_and_masons_title", "Identity & {Masons}")
          }
          title={heroTitle}
          description={heroDescription}
          badge={
            isBanned || isCommBanned
              ? t("status_restricted", "Restricted")
              : isMasonVerified
                ? t("verified", "Verified")
                : undefined
          }
          badgeIcon={
            isBanned || isCommBanned
              ? t("icon_gavel", "gavel")
              : isMasonVerified
                ? t("icon_verified", "verified")
                : undefined
          }
          variant={
            isBanned || isCommBanned
              ? "danger"
              : isMasonVerified
                ? "success"
                : "accent"
          }
        >
          <div className="grid grid-cols-2 gap-3 w-full">
            <StatBox
              label={t("identities_role_label", "Assigned Role")}
              value={
                effectiveProfile
                  ? t(
                      `role_${(editRole || "citizen").toLowerCase()}`,
                      (editRole || "citizen").toUpperCase()
                    )
                  : t("status_unlinked", "Unlinked")
              }
              icon={t("icon_admin_panel_settings", "admin_panel_settings")}
            />
            {isKeepers ? (
              <StatBox
                label={t("registry_label_status", "Status")}
                value={
                  isBanned || isCommBanned
                    ? t("status_restricted", "Restricted")
                    : t("status_active", "Active")
                }
                icon={
                  isBanned || isCommBanned
                    ? t("icon_block", "block")
                    : t("icon_verified_user", "verified_user")
                }
                iconColorClass={
                  isBanned || isCommBanned
                    ? "text-[var(--danger)]"
                    : "text-[var(--success)]"
                }
              />
            ) : (
              <StatBox
                label={t("term_mason", "Creator")}
                value={
                  isMasonVerified
                    ? t("verified", "Verified")
                    : showMasonDetails
                      ? t("status_unlinked", "Unlinked")
                      : t("none", "None")
                }
                icon={
                  isMasonVerified
                    ? t("icon_verified", "verified")
                    : t("icon_architecture", "architecture")
                }
                iconColorClass={
                  isMasonVerified
                    ? "text-[var(--success)]"
                    : showMasonDetails
                      ? "text-[var(--warning)]"
                      : "text-[var(--subtext)]"
                }
              />
            )}
          </div>
        </SidePanelHeroCard>

        {status && (
          <div className="text-center glass-surface p-3 rounded-xl border border-[color-mix(in_srgb,var(--text)_10%,transparent)] w-full">
            <p
              className={`text-[10px] font-black capitalize tracking-widest ${
                status.toLowerCase().includes("failed") ||
                status.toLowerCase().includes("required") ||
                status.toLowerCase().includes("denied")
                  ? "text-[var(--danger)]"
                  : "theme-text-accent"
              }`}
            >
              {status}
            </p>
          </div>
        )}

        {/* SECTION 1: ROLE & MASON VERIFICATION */}
        <UniversalGroup
          title={
            isKeepers
              ? t("identities_role_label", "Assigned Role")
              : t("identities_and_masons_title", "Identity & {Masons}")
          }
          icon={t("icon_verified_user", "verified_user")}
        >
          <div className="flex flex-col gap-3.5 w-full">
            {effectiveProfile && (
              <div className="flex flex-col gap-1.5 w-full">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                  {t("identities_role_label", "Assigned Role")}
                </span>
                {isLockedStaffProfile ? (
                  <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_30%,transparent)] flex items-center gap-3 w-full">
                    <div className="w-9 h-9 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] text-[var(--warning)] flex items-center justify-center shrink-0">
                      <span className="material-symbols-outlined !text-[18px]">
                        {t("icon_lock", "lock")}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-[var(--warning)] m-0">
                      {t(
                        "identities_wayfinder_locked",
                        "Role locked by Wayfinder oversight."
                      )}
                    </p>
                  </div>
                ) : (
                  <CustomRoleSelect
                    value={editRole}
                    roles={
                      isKeepers
                        ? ["citizen", "keeper"]
                        : isWayfinder
                          ? ROLES
                          : ["citizen", "mason", "architect"]
                    }
                    onChange={(newRole: string) => {
                      setEditRole(newRole);
                      setConfirmDemotion(false);
                      if (newRole === "citizen" && isMasonVerified) {
                        setIsMasonVerified(false);
                      }
                      setEditRoleScopes((prev) => sanitizeRoleScopesForRole(newRole, prev));
                    }}
                    isBlacklisted={isBanned}
                  />
                )}
              </div>
            )}

            {!isKeepers && (
              <>
                <SidePanelPillToggle
                  label={
                    isMasonVerified
                      ? t("verified_masons_tab", "Verified {Masons}")
                      : t("mason_linked_toggle", "Mark {Mason} Verified")
                  }
                  checked={isMasonVerified}
                  onChange={(v: boolean) => {
                    setIsMasonVerified(v);
                    setConfirmDemotion(false);
                    if (v) {
                      setEnableMasonLink(true);
                      if (!masonName.trim() && effectiveProfile?.username) {
                        setMasonName(effectiveProfile.username);
                      }
                      if (!linkedProfileId && profile?.id) {
                        setLinkedProfileId(profile.id);
                      }
                      if (editRole === "citizen") {
                        setEditRole("mason");
                      }
                    } else if (editRole === "mason") {
                      setEditRole("citizen");
                    }
                  }}
                  icon={
                    isMasonVerified
                      ? t("icon_verified", "verified")
                      : t("icon_architecture", "architecture")
                  }
                  variant="success"
                />

                {showMasonDetails && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 animate-in fade-in slide-in-from-top-1">
                    <UniversalInput
                      label={t("mason_name", "{Mason} Name")}
                      value={masonName}
                      onChange={setMasonName}
                      placeholder={t(
                        "placeholder_enter_mason_name",
                        "Enter {Mason} name..."
                      )}
                    />

                    <div className="flex flex-col gap-1.5 w-full">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-80 px-1">
                        {t("linked_profile", "Linked Profile")}
                      </span>
                      <ProfileSearchDropdown
                        value={linkedProfileId}
                        profiles={
                          !isWayfinder && !isKeepers
                            ? localProfiles.filter(
                                (p: any) =>
                                  !["oversight", "wayfinder", "admin"].includes(
                                    String(p?.role || "").toLowerCase()
                                  )
                              )
                            : localProfiles
                        }
                        onChange={handleSelectLinkedProfile}
                      />
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </UniversalGroup>

        {/* SECTION 1A: MANDATORY ROLE DEMOTION & REVOCATION SAFEGUARD */}
        {isDemotion && (
          <UniversalGroup
            title={t(
              "identity_demotion_safeguard_title",
              "Demotion & Revocation Safeguard"
            )}
            icon={t("icon_gpp_maybe", "gpp_maybe")}
            headerAction={
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_warning", "warning")}
                </span>
                <span className="text-[var(--warning)]">
                  {demotionState.isRoleLowered && effectiveProfile
                    ? `${t(
                        `role_${String(effectiveProfile.role || "citizen").toLowerCase()}`,
                        String(effectiveProfile.role || "citizen").toUpperCase()
                      )} → ${t(
                        `role_${String(projectedRole || "citizen").toLowerCase()}`,
                        String(projectedRole || "citizen").toUpperCase()
                      )}`
                    : t("identity_privilege_revocation_chip", "Verification Revoked")}
                </span>
              </span>
            }
          >
            <div className="flex flex-col gap-3.5 w-full">
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_32%,transparent)] flex items-start gap-3 w-full">
                <div className="w-9 h-9 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] flex items-center justify-center shrink-0 text-[var(--warning)]">
                  <span className="material-symbols-outlined !text-[18px]">
                    {t("icon_policy", "policy")}
                  </span>
                </div>
                <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                  {t(
                    "identity_demotion_safeguard_desc",
                    "Lowering an assigned role or revoking verified {Mason} clearance permanently logs to the Audit Ledger. Provide a clear reason and confirm below to unlock Commit."
                  )}
                </p>
              </div>

              <UniversalTextArea
                label={t(
                  "identity_demotion_reason_label",
                  "Reason for Demotion / Revocation *"
                )}
                value={demotionReason}
                onChange={setDemotionReason}
                rows={3}
                placeholder={t(
                  "identity_demotion_reason_ph",
                  "Document why this identity's role or verified {Mason} status is being lowered..."
                )}
              />

              <SidePanelPillToggle
                label={t(
                  "identity_demotion_confirm_toggle",
                  "Confirm Role Demotion & Privilege Revocation"
                )}
                checked={confirmDemotion}
                onChange={setConfirmDemotion}
                icon={
                  confirmDemotion
                    ? t("icon_verified_user", "verified_user")
                    : t("icon_lock", "lock")
                }
                variant="danger"
              />
            </div>
          </UniversalGroup>
        )}

        {/* SECTION 1B: DOMAIN ROLE SCOPES (2-COLUMN CAPABILITY CARDS) */}
        {showRoleScopeGroup && scopeMetaOptions.length > 0 && (
          <UniversalGroup
            title={t("identity_role_scopes_label", "Domain Role Scopes")}
            icon={t("icon_admin_panel_settings", "admin_panel_settings")}
            headerAction={
              <span className={VAULT_CHIP_CLASS}>
                <span>
                  {!editRoleScopes || editRoleScopes.length === 0
                    ? t("role_scope_unrestricted", "All Suites")
                    : `${editRoleScopes.length} ${t("role_scope_selected_suffix", "Assigned")}`}
                </span>
              </span>
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <SidePanelPillToggle
                label={t("role_scope_full_tier_access", "Full Tier Access (All Suites)")}
                checked={!editRoleScopes || editRoleScopes.length === 0}
                onChange={(fullAccess: boolean) => {
                  if (fullAccess) {
                    setEditRoleScopes(null);
                  } else {
                    setEditRoleScopes([scopeMetaOptions[0].id]);
                  }
                }}
                icon={t("icon_all_inclusive", "all_inclusive")}
                variant="accent"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
                {scopeMetaOptions.map((scopeItem) => {
                  const isScopedMode =
                    Array.isArray(editRoleScopes) && editRoleScopes.length > 0;
                  const isChecked =
                    !isScopedMode || editRoleScopes!.includes(scopeItem.id);
                  return (
                    <label
                      key={scopeItem.id}
                      className={`p-2.5 rounded-xl glass-surface border transition-all flex items-center justify-between gap-2.5 cursor-pointer select-none ${
                        isChecked
                          ? "border-[color-mix(in_srgb,var(--accent)_42%,transparent)]"
                          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className={`w-7 h-7 rounded-lg glass-surface border flex items-center justify-center shrink-0 transition-colors ${
                            isChecked
                              ? "border-[color-mix(in_srgb,var(--accent)_35%,transparent)] text-[var(--accent)]"
                              : "border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[var(--subtext)]"
                          }`}
                        >
                          <span className="material-symbols-outlined !text-[15px]">
                            {t(`icon_${scopeItem.icon}`, scopeItem.icon)}
                          </span>
                        </div>
                        <span
                          className={`text-xs font-bold leading-snug truncate ${
                            isChecked ? "text-[var(--text)]" : "text-[var(--subtext)]"
                          }`}
                        >
                          {t(scopeItem.key, scopeItem.fallbackLabel)}
                        </span>
                      </div>
                      <GlassCheckbox
                        checked={isChecked}
                        variant="accent"
                        size="sm"
                        ariaLabel={t(scopeItem.key, scopeItem.fallbackLabel)}
                        onChange={(nextChecked) => {
                          if (!isScopedMode) {
                            if (nextChecked) return;
                            const remaining = scopeMetaOptions
                              .map((s) => s.id)
                              .filter((id) => id !== scopeItem.id);
                            setEditRoleScopes(
                              remaining.length > 0 ? remaining : [scopeItem.id]
                            );
                            return;
                          }
                          const current = new Set(editRoleScopes || []);
                          if (nextChecked) {
                            current.add(scopeItem.id);
                          } else {
                            current.delete(scopeItem.id);
                          }
                          if (
                            current.size === 0 ||
                            current.size === scopeMetaOptions.length
                          ) {
                            setEditRoleScopes(null);
                          } else {
                            setEditRoleScopes(Array.from(current));
                          }
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          </UniversalGroup>
        )}

        {/* SECTION 2: NETWORK RESTRICTIONS (Compact 2-Column Grid) */}
        {effectiveProfile && !isLockedStaffProfile && (
          <UniversalGroup
            title={t("ui_network_blacklist", "Network Blacklist")}
            icon={t("icon_gavel", "gavel")}
            headerColorClass={
              isBanned || isCommBanned ? "text-[var(--danger)]" : undefined
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <div
                className={`grid grid-cols-1 ${
                  isWayfinder ? "sm:grid-cols-2" : ""
                } gap-2.5 w-full`}
              >
                <label
                  className={`p-3 rounded-xl glass-surface border transition-all flex items-center justify-between gap-2.5 cursor-pointer select-none ${
                    isBanned
                      ? "border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]"
                      : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="material-symbols-outlined !text-[16px] text-[var(--danger)] shrink-0">
                      {t("icon_gavel", "gavel")}
                    </span>
                    <span className="text-xs font-bold truncate">
                      {isWayfinder
                        ? t("identities_punitive_upload", "Upload & {Nexus} Ban")
                        : t("identities_ban", "Restrict Identity")}
                    </span>
                  </div>
                  <GlassCheckbox
                    checked={isBanned}
                    onChange={setIsBanned}
                    variant="danger"
                    size="sm"
                  />
                </label>

                {isWayfinder && (
                  <label
                    className={`p-3 rounded-xl glass-surface border transition-all flex items-center justify-between gap-2.5 cursor-pointer select-none ${
                      isCommBanned
                        ? "border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]"
                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="material-symbols-outlined !text-[16px] text-[var(--danger)] shrink-0">
                        {t("icon_speaker_notes_off", "speaker_notes_off")}
                      </span>
                      <span className="text-xs font-bold truncate">
                        {t(
                          "identities_punitive_comm",
                          "Communications Restriction"
                        )}
                      </span>
                    </div>
                    <GlassCheckbox
                      checked={isCommBanned}
                      onChange={setIsCommBanned}
                      variant="danger"
                      size="sm"
                    />
                  </label>
                )}
              </div>

              {isBanned && (
                <div className="animate-in fade-in slide-in-from-top-1 w-full">
                  <UniversalTextArea
                    label={t("ban_reason_req", "Restriction Reason")}
                    value={editReason}
                    onChange={setEditReason}
                    placeholder={t(
                      "id_reason_ban",
                      "Enter reason for restriction..."
                    )}
                    className="!min-h-[88px] h-[88px] border-[color-mix(in_srgb,var(--danger)_30%,transparent)] bg-[color-mix(in_srgb,var(--danger)_5%,transparent)] focus:border-[color-mix(in_srgb,var(--danger)_60%,transparent)] w-full text-[var(--danger)]"
                  />
                </div>
              )}

              {isWayfinder && isCommBanned && (
                <div className="animate-in fade-in slide-in-from-top-1 w-full">
                  <UniversalTextArea
                    label={t("ban_reason_req", "Restriction Reason")}
                    value={editCommReason}
                    onChange={setEditCommReason}
                    placeholder={t(
                      "id_reason_comm_ban",
                      "Enter reason for communications restriction..."
                    )}
                    className="!min-h-[88px] h-[88px] border-[color-mix(in_srgb,var(--danger)_30%,transparent)] bg-[color-mix(in_srgb,var(--danger)_5%,transparent)] focus:border-[color-mix(in_srgb,var(--danger)_60%,transparent)] w-full text-[var(--danger)]"
                  />
                </div>
              )}
            </div>
          </UniversalGroup>
        )}
      </div>
    </SidePanel>
  );
}

export function IdentityMatrix({
  isWayfinder = false,
  isKeepers = false,
  initialFilterRole = "overview",
}: {
  isWayfinder?: boolean;
  isKeepers?: boolean;
  initialFilterRole?: string;
}) {
  const { t } = useLexicon();
  const [rawProfiles, setRawProfiles] = useState<any[]>([]);
  const [profiles, setProfiles] = useState<any[]>([]);
  const [blacklistedProfiles, setBlacklistedProfiles] = useState<any[]>([]);
  const [masons, setMasons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState(() =>
    isKeepers
      ? initialFilterRole === "all"
        ? "overview"
        : initialFilterRole
      : normalizeSpokeIdentityTab(initialFilterRole, isWayfinder)
  );

  // FilterBar state (Role & Restriction Status)
  const [roleFilter, setRoleFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  // Unified SidePanel state
  const [selectedProfile, setSelectedProfile] = useState<any | null>(null);
  const [selectedMason, setSelectedMason] = useState<any | null>(null);
  const [isCreatingMason, setIsCreatingMason] = useState(false);
  const [keeperApps, setKeeperApps] = useState<any[]>([]);
  const [selectedKeeperApp, setSelectedKeeperApp] = useState<any | null>(null);
  const [masonApps, setMasonApps] = useState<MasonVerificationApplication[]>([]);
  const [selectedMasonApp, setSelectedMasonApp] =
    useState<MasonVerificationApplication | null>(null);
  const [staffApps, setStaffApps] = useState<SpokeStaffApplication[]>([]);
  const [selectedStaffApp, setSelectedStaffApp] =
    useState<SpokeStaffApplication | null>(null);
  const [acceptingArchitectApps, setAcceptingArchitectApps] = useState(true);
  const [acceptingOversightApps, setAcceptingOversightApps] = useState(false);

  useEffect(() => {
    if (initialFilterRole && initialFilterRole !== "all") {
      setActiveTab(
        isKeepers
          ? initialFilterRole
          : normalizeSpokeIdentityTab(initialFilterRole, isWayfinder)
      );
    }
  }, [initialFilterRole, isKeepers, isWayfinder]);

  const fetchData = async () => {
    setLoading(true);
    const { getActiveGameClient } = await import("../supabase");
    const client = isKeepers ? supabaseAuth : getActiveGameClient() || supabase;

    const [profRes, masonRes, appsRes, spokeMasonApps, spokeStaffRes] = await Promise.all([
      client.from("profiles").select("*").order("username"),
      !isKeepers
        ? client.from("masons").select("*").order("name")
        : Promise.resolve({ data: [] as any[] }),
      isKeepers
        ? supabaseAuth
            .from("keeper_tickets")
            .select("*")
            .order("created_at", { ascending: false })
        : Promise.resolve({ data: [] as any[] }),
      !isKeepers
        ? fetchSpokeMasonApplications().catch(() => [] as MasonVerificationApplication[])
        : Promise.resolve([] as MasonVerificationApplication[]),
      !isKeepers
        ? fetchSpokeStaffApplicationsForReview().catch(() => ({
            accepting_architect_applications: true,
            accepting_oversight_applications: false,
            applications: [] as SpokeStaffApplication[],
          }))
        : Promise.resolve({
            accepting_architect_applications: true,
            accepting_oversight_applications: false,
            applications: [] as SpokeStaffApplication[],
          }),
    ]);

    if (profRes.data) {
      setRawProfiles(profRes.data);
      let filteredData = profRes.data;
      if (!isKeepers && !isWayfinder) {
        filteredData = profRes.data.filter(
          (p: any) =>
            !["oversight", "wayfinder", "admin"].includes(
              String(p.role || "").toLowerCase()
            )
        );
      }
      setProfiles(
        filteredData.filter((p: any) => !p.is_banned && !p.is_comm_banned)
      );
      setBlacklistedProfiles(
        filteredData.filter((p: any) => p.is_banned || p.is_comm_banned)
      );
    }
    if (masonRes.data) {
      setMasons(masonRes.data);
    }
    if (!isKeepers) {
      setMasonApps(Array.isArray(spokeMasonApps) ? spokeMasonApps : []);
      setStaffApps(Array.isArray(spokeStaffRes?.applications) ? spokeStaffRes.applications : []);
      setAcceptingArchitectApps(Boolean(spokeStaffRes?.accepting_architect_applications ?? true));
      setAcceptingOversightApps(Boolean(spokeStaffRes?.accepting_oversight_applications ?? false));
    }
    if (appsRes.data) {
      const kApps = appsRes.data.filter(
        (tk: any) =>
          tk.ticket_type === "Keeper Application" ||
          Boolean(tk.metadata?.keeper_application) ||
          String(tk.title || "").toLowerCase().startsWith("[keeper application]")
      );
      setKeeperApps(kApps);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchData();
  }, [isKeepers, isWayfinder]);

  const allSpokeProfiles = [...profiles, ...blacklistedProfiles];
  const profileLookup = rawProfiles.length > 0 ? rawProfiles : allSpokeProfiles;
  const masonByProfileId = new Map<string, any>();
  masons.forEach((m: any) => {
    if (m.profile_id) masonByProfileId.set(m.profile_id, m);
  });

  const handleOpenProfile = (p: any) => {
    if (
      !isWayfinder &&
      !isKeepers &&
      ["oversight", "wayfinder", "admin"].includes(String(p.role || "").toLowerCase())
    ) {
      useStore
        .getState()
        .pushStatus(
          t("auto_you_cannot_edit_45", "You cannot edit this identity.")
        );
      return;
    }
    setIsCreatingMason(false);
    setSelectedMason(null);
    setSelectedProfile(p);
  };

  const handleOpenMason = (m: any) => {
    if (!isWayfinder && !isKeepers && m?.profile_id) {
      const linkedProf = profileLookup.find((p: any) => p.id === m.profile_id);
      if (
        linkedProf &&
        ["oversight", "wayfinder", "admin"].includes(
          String(linkedProf.role || "").toLowerCase()
        )
      ) {
        useStore
          .getState()
          .pushStatus(
            t("auto_you_cannot_edit_45", "You cannot edit this identity.")
          );
        return;
      }
    }
    setIsCreatingMason(false);
    setSelectedProfile(null);
    setSelectedMason(m);
  };

  const handleOpenCreateMason = () => {
    setSelectedProfile(null);
    setSelectedMason(null);
    setIsCreatingMason(true);
  };

  const handleCloseEditor = () => {
    setSelectedProfile(null);
    setSelectedMason(null);
    setIsCreatingMason(false);
  };

  const matchesProfileFilters = (p: any) => {
    const q = search.trim().toLowerCase();
    const linkedMason = masonByProfileId.get(p.id);
    const matchesSearch =
      !q ||
      p.username?.toLowerCase().includes(q) ||
      p.email?.toLowerCase().includes(q) ||
      p.id?.toLowerCase().includes(q) ||
      linkedMason?.name?.toLowerCase().includes(q);

    const pRole = (p.role || "citizen").toLowerCase();
    const matchesRole =
      roleFilter === "ALL" ||
      pRole === roleFilter.toLowerCase();

    const isRestricted = Boolean(p.is_banned || p.is_comm_banned);
    const matchesStatus =
      statusFilter === "ALL" ||
      (statusFilter === "active" && !isRestricted) ||
      (statusFilter === "restricted" && isRestricted) ||
      (statusFilter === "upload_banned" && Boolean(p.is_banned)) ||
      (statusFilter === "comm_banned" && Boolean(p.is_comm_banned));

    return matchesSearch && matchesRole && matchesStatus;
  };

  const pendingKeeperApps = keeperApps.filter(
    (app: any) =>
      !["RESOLVED", "REJECTED", "DISMISSED"].includes(
        String(app.status || "NEW").toUpperCase()
      )
  );
  const pendingMasonApps = masonApps.filter((app) => app.status === "pending");
  const spokeBuckets = partitionSpokeIdentities({
    rawProfiles: profileLookup,
    masons,
    masonApps,
    staffApps,
  });
  const totalPendingStaffApps =
    spokeBuckets.pendingArchitectApps.length +
    (isWayfinder ? spokeBuckets.pendingOversightApps.length : 0);

  const overviewTabMeta = isKeepers
    ? formatOverviewTabMeta({
        issueCount: pendingKeeperApps.length + blacklistedProfiles.length,
        fallbackNumber:
          profiles.length + blacklistedProfiles.length + keeperApps.length,
        hasDanger: blacklistedProfiles.length > 0,
        t,
      })
    : formatOverviewTabMeta({
        issueCount:
          pendingMasonApps.length +
          totalPendingStaffApps +
          blacklistedProfiles.length +
          spokeBuckets.activeUnlinkedMasons.length,
        fallbackNumber:
          allSpokeProfiles.length + masons.length,
        hasDanger: blacklistedProfiles.length > 0,
        t,
      });

  // Keepers Core tabs vs Tiered Spoke Identity Matrix tabs (4 tabs in Oversight, 6 tabs in Wayfinder)
  const tabs = isKeepers
    ? [
        {
          id: "overview",
          label: t("overview", "Overview"),
          icon: overviewTabMeta.icon,
          number: overviewTabMeta.number,
          colorClass: overviewTabMeta.colorClass,
        },
        {
          id: "citizen",
          label: t("term_citizens", "{Citizens}"),
          icon: t("icon_person", "person"),
          number: String(
            profiles.filter((p) => !p.role || p.role === "citizen").length
          ),
        },
        {
          id: "keeper",
          label: t("role_keeper", "KEEPER"),
          icon: t("icon_admin_panel_settings", "admin_panel_settings"),
          number: String(profiles.filter((p) => p.role === "keeper").length),
        },
        {
          id: "keeper_apps",
          label: t("keepers_tab_keeper_apps", "Keeper Applications"),
          icon: t("icon_verified_user", "verified_user"),
          number: String(keeperApps.length),
        },
      ]
    : [
        {
          id: "overview",
          label: t("overview", "Overview"),
          icon: overviewTabMeta.icon,
          number: overviewTabMeta.number,
          colorClass: overviewTabMeta.colorClass,
          activeColor: "var(--accent)",
        },
        {
          id: "citizens",
          label: t("term_citizens", "{Citizens}"),
          icon: t("icon_person", "person"),
          number: String(spokeBuckets.pureActiveCitizens.length),
          colorClass:
            spokeBuckets.bannedProfiles.length > 0
              ? "text-[var(--danger)]"
              : undefined,
          activeColor: "var(--accent)",
        },
        {
          id: "masons",
          label: t("term_masons", "{Masons}"),
          icon: t("icon_architecture", "architecture"),
          number: String(spokeBuckets.activeVerifiedMasons.length),
          colorClass:
            spokeBuckets.pendingMasonApps.length > 0
              ? "text-[var(--warning)]"
              : undefined,
          activeColor: "var(--success)",
        },
        {
          id: "architects",
          label: t("identity_tab_architects", "Architects"),
          icon: t("icon_engineering", "engineering"),
          number: String(spokeBuckets.currentArchitects.length),
          colorClass:
            spokeBuckets.pendingArchitectApps.length > 0
              ? "text-[var(--warning)]"
              : undefined,
          activeColor: "var(--accent)",
        },
        ...(isWayfinder
          ? [
              {
                id: "oversight",
                label: t("role_oversight", "Oversight"),
                icon: t("icon_admin_panel_settings", "admin_panel_settings"),
                number: String(spokeBuckets.currentOversight.length),
                colorClass:
                  spokeBuckets.pendingOversightApps.length > 0
                    ? "text-[var(--warning)]"
                    : undefined,
                activeColor: "var(--warning)",
              },
              {
                id: "wayfinders",
                label: t("identity_tab_wayfinders", "Wayfinders"),
                icon: t("icon_shield_person", "shield_person"),
                number: String(spokeBuckets.currentWayfinders.length),
                activeColor: "var(--warning)",
              },
            ]
          : []),
      ];

  const renderIdentityCard = (p: any) => {
    const isRestricted = Boolean(p.is_banned || p.is_comm_banned);
    const roleMeta = getRoleMeta(p.role, t);
    const roleLabel = t(
      `role_${(p.role || "citizen").toLowerCase()}`,
      (p.role || "CITIZEN").toUpperCase()
    );
    const linkedMason = masonByProfileId.get(p.id);

    return (
      <UniversalCard
        key={`profile-${p.id}`}
        onClick={() => handleOpenProfile(p)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("edit", "Edit"),
              icon: t("icon_edit", "edit"),
              onClick: () => handleOpenProfile(p),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(String(p.username || p.id || "")),
            },
          ];
          openSanctuaryContextMenu(e, menuItems);
        }}
        className={
          !isWayfinder &&
          !isKeepers &&
          ["oversight", "wayfinder"].includes(p.role)
            ? "opacity-50 cursor-not-allowed pointer-events-none"
            : ""
        }
        layout="vertical"
        icon={isRestricted ? t("icon_block", "block") : roleMeta.icon}
        statusColor={
          isRestricted
            ? "border-[color-mix(in_srgb,var(--danger)_30%,transparent)]"
            : undefined
        }
        title={p.username || t("unknown", "Unknown")}
        subtitle={
          p.is_banned && p.blacklist_reason
            ? `${t("auto_upload", "Upload: ")}${p.blacklist_reason}`
            : p.is_comm_banned && p.comm_blacklist_reason
              ? `${t("auto_comms", "Comms: ")}${p.comm_blacklist_reason}`
              : `@${p.username || t("unknown", "Unknown")}`
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[85%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${roleMeta.iconColor}`}
              >
                {roleMeta.icon}
              </span>
              <span>{roleLabel}</span>
            </div>
            {isRestricted && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {t("icon_block", "block")}
                </span>
                <span>{t("status_restricted", "Restricted")}</span>
              </div>
            )}
          </div>
        }
        badges={
          <>
            {linkedMason && (
              <div className={VAULT_CHIP_CLASS}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    linkedMason.is_verified
                      ? "text-[var(--success)]"
                      : "text-[var(--warning)]"
                  }`}
                >
                  {linkedMason.is_verified
                    ? t("icon_verified", "verified")
                    : t("icon_architecture", "architecture")}
                </span>
                <span>{linkedMason.name}</span>
              </div>
            )}
            {p.is_banned && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {t("icon_gavel", "gavel")}
                </span>
                <span>{t("banned_upload", "Upload Restricted")}</span>
              </div>
            )}
            {p.is_comm_banned && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {t("icon_speaker_notes_off", "speaker_notes_off")}
                </span>
                <span>{t("banned_comm", "Comms Restricted")}</span>
              </div>
            )}
            {Array.isArray(p.role_scopes) && p.role_scopes.length > 0 && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_tune", "tune")}
                </span>
                <span>
                  {p.role_scopes
                    .slice(0, 2)
                    .map((s: string) =>
                      t(`role_scope_${String(s).toLowerCase()}`, String(s).toUpperCase())
                    )
                    .join(" · ")}
                  {p.role_scopes.length > 2 ? ` +${p.role_scopes.length - 2}` : ""}
                </span>
              </div>
            )}
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_fingerprint", "fingerprint")}
              </span>
              <span>{p.id.substring(0, 8)}</span>
            </div>
          </>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span
              className={`text-[10px] font-black uppercase tracking-widest flex items-center gap-1.5 truncate pr-2 ${
                isRestricted
                  ? "text-[var(--danger)] opacity-85"
                  : "text-[var(--subtext)] opacity-75"
              }`}
            >
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  isRestricted ? "text-[var(--danger)]" : "text-[var(--success)]"
                }`}
              >
                {isRestricted
                  ? t("icon_gavel", "gavel")
                  : t("icon_verified_user", "verified_user")}
              </span>
              {isRestricted
                ? t("status_restricted", "Restricted")
                : t("status_active", "Active")}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("edit", "Edit")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const renderMasonCard = (m: any) => {
    const linkedProf =
      profileLookup.find((p: any) => p.id === m.profile_id) || m.profiles;
    const isRestricted = Boolean(
      linkedProf?.is_banned || linkedProf?.is_comm_banned
    );

    return (
      <UniversalCard
        key={`mason-${m.id}`}
        onClick={() => handleOpenMason(m)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("edit", "Edit"),
              icon: t("icon_edit", "edit"),
              onClick: () => handleOpenMason(m),
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(String(m.name || m.id || "")),
            },
          ];
          openSanctuaryContextMenu(e, menuItems);
        }}
        layout="vertical"
        icon={
          m.is_verified
            ? t("icon_verified", "verified")
            : t("icon_architecture", "architecture")
        }
        title={m.name}
        subtitle={
          linkedProf
            ? `@${linkedProf.username}`
            : t("unlinked_profile", "Unlinked Profile")
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[85%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  m.is_verified
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }`}
              >
                {m.is_verified
                  ? t("icon_verified", "verified")
                  : t("icon_pending_actions", "pending_actions")}
              </span>
              <span>
                {m.is_verified
                  ? t("verified", "Verified")
                  : t("unverified", "Unverified")}
              </span>
            </div>
            {isRestricted && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {t("icon_gavel", "gavel")}
                </span>
                <span>{t("status_restricted", "Restricted")}</span>
              </div>
            )}
          </div>
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  m.profile_id
                    ? "text-[var(--accent)]"
                    : "text-[var(--warning)]"
                }`}
              >
                {m.profile_id
                  ? t("icon_link", "link")
                  : t("icon_link_off", "link_off")}
              </span>
              <span>
                {linkedProf
                  ? `@${linkedProf.username}`
                  : t("status_unlinked", "Unlinked")}
              </span>
            </div>
            {linkedProf?.role && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                  {t("icon_badge", "badge")}
                </span>
                <span>
                  {t(
                    `role_${String(linkedProf.role).toLowerCase()}`,
                    String(linkedProf.role).toUpperCase()
                  )}
                </span>
              </div>
            )}
          </>
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-black text-[var(--subtext)] opacity-75 uppercase tracking-widest flex items-center gap-1.5 truncate pr-2">
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  m.is_verified
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }`}
              >
                {m.is_verified
                  ? t("icon_verified", "verified")
                  : t("icon_link_off", "link_off")}
              </span>
              {m.is_verified
                ? t("verified_masons_tab", "Verified {Masons}")
                : t("unlinked_masons_tab", "Unlinked {Masons}")}
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("edit", "Edit")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const handleApproveKeeperApp = async (app: any) => {
    const meta = app.metadata?.keeper_application || {};
    const handleClean = String(meta.applicant_handle || "")
      .replace(/^@/, "")
      .trim()
      .toLowerCase();
    const contactClean = String(meta.applicant_contact || "")
      .trim()
      .toLowerCase();

    const matchedProfile = profileLookup.find(
      (p: any) =>
        (app.author_id && p.id === app.author_id) ||
        (meta.user_id && p.id === meta.user_id) ||
        (handleClean && String(p.username || "").toLowerCase() === handleClean) ||
        (contactClean && String(p.email || "").toLowerCase() === contactClean)
    );

    if (matchedProfile) {
      await supabaseAuth
        .from("profiles")
        .update({ role: "keeper" })
        .eq("id", matchedProfile.id);

      logArchitectAction(
        `Promoted Identity to Keeper from Application`,
        "profiles",
        matchedProfile.username || matchedProfile.id,
        undefined,
        "Keeper Hub",
        true,
        {
          role: { from: matchedProfile.role || "citizen", to: "keeper" },
        }
      );
    }

    const nextMeta = {
      ...(app.metadata || {}),
      resolution_reason: "Approved & Promoted to Keeper",
    };

    const { error } = await supabaseAuth
      .from("keeper_tickets")
      .update({ status: "RESOLVED", metadata: nextMeta })
      .eq("id", app.id);

    if (!error) {
      useStore
        .getState()
        .pushStatus(
          t(
            "keepers_approved_keeper_toast",
            "Application approved and identity promoted to Keeper!"
          ),
          "success"
        );
      fetchData();
    }
  };

  const renderKeeperAppCard = (app: any) => {
    const meta = app.metadata?.keeper_application || {};
    const statusUpper = String(app.status || "NEW").toUpperCase();
    const isResolved = statusUpper === "RESOLVED";
    const skillsList: string[] = Array.isArray(meta.skills) ? meta.skills : [];

    return (
      <UniversalCard
        key={`keeper-app-${app.id}`}
        layout="vertical"
        onClick={() => setSelectedKeeperApp(app)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("view_details", "View Details"),
              icon: t("icon_visibility", "visibility"),
              onClick: () => setSelectedKeeperApp(app),
            },
          ];
          if (!isResolved) {
            menuItems.push({
              label: t("approve", "Approve"),
              icon: t("icon_check_circle", "check_circle"),
              variant: "success",
              dividerBefore: true,
              onClick: () => handleApproveKeeperApp(app),
            });
          }
          menuItems.push({
            label: t("copy", "Copy"),
            icon: t("icon_content_copy", "content_copy"),
            dividerBefore: true,
            onClick: () => navigator.clipboard?.writeText(String(meta.applicant_handle || app.title || "")),
          });
          openSanctuaryContextMenu(e, menuItems);
        }}
        icon={t("icon_admin_panel_settings", "admin_panel_settings")}
        title={
          meta.applicant_handle ||
          app.title ||
          t("keepers_tab_keeper_apps", "Foundry Applications")
        }
        subtitle={
          meta.applicant_contact
            ? maskEmailsInText(meta.applicant_contact)
            : new Date(app.created_at).toLocaleDateString()
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span
                className={`material-symbols-outlined !text-[12px] ${
                  isResolved ? "text-[var(--success)]" : "text-[var(--accent)]"
                }`}
              >
                {isResolved
                  ? t("icon_check_circle", "check_circle")
                  : t("icon_schedule", "schedule")}
              </span>
              <span>{statusUpper}</span>
            </div>
            {meta.clearance_focus && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_work", "work")}
                </span>
                <span>{meta.clearance_focus}</span>
              </div>
            )}
            {meta.availability && (
              <div className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                  {t("icon_schedule", "schedule")}
                </span>
                <span>{meta.availability}</span>
              </div>
            )}
            {skillsList.slice(0, 3).map((sk) => (
              <div key={sk} className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_code", "code")}
                </span>
                <span>{sk}</span>
              </div>
            ))}
          </>
        }
        actions={
          !isResolved ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleApproveKeeperApp(app);
              }}
              className="h-8 px-2.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] text-[var(--accent)] hover:border-[var(--accent)] text-[9px] font-black uppercase tracking-wider flex items-center gap-1 transition-all cursor-pointer"
            >
              <span className="material-symbols-outlined !text-[13px]">
                {t("icon_verified_user", "verified_user")}
              </span>
              <span>
                {t("keepers_approve_keeper_app", "Approve & Appoint Keeper")}
              </span>
            </button>
          ) : undefined
        }
        footer={
          <div className="flex justify-between items-center w-full">
            <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-75 truncate">
              {new Date(app.created_at).toLocaleDateString()}
            </span>
            <span className="text-[10px] font-black text-[var(--accent)] uppercase tracking-widest flex items-center gap-1 shrink-0">
              {t("dossier_subtitle", "Ticket Dossier")} &rarr;
            </span>
          </div>
        }
      >
        <p className="text-[11px] text-[var(--subtext)] opacity-85 line-clamp-2 leading-relaxed mt-1">
          {meta.experience_summary || app.description}
        </p>
      </UniversalCard>
    );
  };

  const renderLanding = () => {
    if (isKeepers) {
      const keepersAttention = [
        ...pendingKeeperApps.map((app: any) => renderKeeperAppCard(app)),
        ...blacklistedProfiles.map((p: any) => renderIdentityCard(p)),
      ].slice(0, 3);

      const keepersQuickActions: HubOverviewQuickAction[] = [
        {
          id: "keeper_apps",
          icon: t("icon_verified_user", "verified_user"),
          iconColorClass:
            pendingKeeperApps.length > 0
              ? "text-[var(--warning)]"
              : "text-[var(--accent)]",
          title: t("keepers_tab_keeper_apps", "Keeper Applications"),
          subtitle: `${pendingKeeperApps.length} ${t("pending", "Pending")}`,
          onClick: () => setActiveTab("keeper_apps"),
        },
        {
          id: "keepers_staff",
          icon: t("icon_admin_panel_settings", "admin_panel_settings"),
          iconColorClass: "text-[var(--accent)]",
          title: t("role_keeper", "KEEPER"),
          subtitle: `${profiles.filter((p) => p.role === "keeper").length} ${t("status_active", "Active")}`,
          onClick: () => {
            setRoleFilter("ALL");
            setStatusFilter("ALL");
            setActiveTab("keeper");
          },
        },
        {
          id: "restricted_accounts",
          icon: t("icon_gavel", "gavel"),
          isAlert: blacklistedProfiles.length > 0,
          iconColorClass: "text-[var(--danger)]",
          title: t("identities_qa_restricted", "Restricted Accounts"),
          subtitle: `${blacklistedProfiles.length} ${t("status_restricted", "Restricted")}`,
          onClick: () => {
            setRoleFilter("ALL");
            setStatusFilter("restricted");
            setActiveTab("citizen");
          },
        },
        {
          id: "all_citizens",
          icon: t("icon_group", "group"),
          iconColorClass: "text-[var(--accent)]",
          title: t("identities_qa_all_citizens", "All {Citizens}"),
          subtitle: `${allSpokeProfiles.length} ${t("term_citizens", "{Citizens}")}`,
          onClick: () => {
            setRoleFilter("ALL");
            setStatusFilter("ALL");
            setActiveTab("citizen");
          },
        },
      ];

      return (
        <HubOverviewLanding
          needsAttention={keepersAttention}
          needsAttentionSeverity={
            blacklistedProfiles.length > 0 ? "danger" : "warning"
          }
          needsAttentionSubtitle={t(
            "identities_keepers_attention_sub",
            "Pending Foundry applications and restricted accounts requiring review."
          )}
          quickActions={keepersQuickActions}
        >
          <HubOverviewSection
            icon={t("icon_verified_user", "verified_user")}
            iconColorClass="text-[var(--accent)]"
            title={t("keepers_tab_keeper_apps", "Foundry Applications")}
            subtitle={t(
              "keepers_apps_section_sub",
              "Incoming applications for Core OS governance and moderation clearance."
            )}
            onJump={() => setActiveTab("keeper_apps")}
            jumpTooltip={t("keepers_tab_keeper_apps", "Foundry Applications")}
            badgeCount={keeperApps.length}
            isEmpty={keeperApps.length === 0}
            emptyIcon={t("icon_verified_user", "verified_user")}
            emptyTitle={t(
              "keepers_no_keeper_apps",
              "No Sanctuary Foundry Applications Yet"
            )}
          >
            {keeperApps.slice(0, 3).map((app: any) => renderKeeperAppCard(app))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_group", "group")}
            iconColorClass="text-[var(--accent)]"
            title={t("identities_active_title", "Recent / Active {Citizens}")}
            subtitle={t(
              "identities_active_section_sub",
              "Registered {citizen} accounts and active Core OS Keepers."
            )}
            onJump={() => {
              setRoleFilter("ALL");
              setStatusFilter("ALL");
              setActiveTab("citizen");
            }}
            jumpTooltip={t("term_citizens", "{Citizens}")}
            isEmpty={profiles.length === 0}
            emptyIcon={t("icon_person_off", "person_off")}
            emptyTitle={t("no_profiles", "No active profiles")}
          >
            {profiles.slice(0, 3).map((p: any) => renderIdentityCard(p))}
          </HubOverviewSection>

          <HubOverviewSection
            icon={t("icon_gavel", "gavel")}
            iconColorClass="text-[var(--danger)]"
            title={t(
              "banned_identities",
              "Restricted / Blacklisted ({count})"
            ).replace("{count}", blacklistedProfiles.length.toString())}
            subtitle={t(
              "identities_restricted_section_sub",
              "Accounts with active network upload bans or global enforcement locks."
            )}
            onJump={() => {
              setRoleFilter("ALL");
              setStatusFilter("restricted");
              setActiveTab("citizen");
            }}
            jumpTooltip={t("identities_qa_restricted", "Restricted Accounts")}
            isEmpty={blacklistedProfiles.length === 0}
            emptyIcon={t("icon_verified_user", "verified_user")}
            emptyTitle={t("no_issues", "No restricted identities")}
          >
            {blacklistedProfiles.slice(0, 3).map((p: any) => renderIdentityCard(p))}
          </HubOverviewSection>
        </HubOverviewLanding>
      );
    }

    const renderLinkMasonLeadCard = () => (
      <LiquidGlassAlertCard
        isAlertCard={true}
        tintedBorder={true}
        icon={t("icon_person_add", "person_add")}
        accentVar="var(--warning)"
        iconColorClass="text-[var(--warning)]"
        badgeIcon={t("icon_group", "group")}
        badgeLabel={t("term_masons", "{Masons}")}
        overline={t("term_masons", "{Masons}")}
        title={t("identity_link_mason_title", "Link {Mason}")}
        description={t(
          "identity_link_mason_desc",
          "Create or link a creator {Mason} profile to a verified {Citizen} account."
        )}
        actionLabel={t("identity_link_mason_title", "Link {Mason}")}
        actionIcon={t("icon_add", "add")}
        actionVariant="glass"
        onAction={handleOpenCreateMason}
        onClick={handleOpenCreateMason}
      />
    );

    const spokeAttentionCards = [
      ...pendingMasonApps.map((app) => (
        <MasonApplicationCard
          key={`mason-app-${app.id}`}
          app={app}
          onSelect={setSelectedMasonApp}
        />
      )),
      ...(isWayfinder ? spokeBuckets.pendingOversightApps : []).map((app) => (
        <SpokeStaffApplicationCard
          key={`ov-staff-app-${app.id}`}
          app={app}
          onSelect={setSelectedStaffApp}
        />
      )),
      ...spokeBuckets.pendingArchitectApps.map((app) => (
        <SpokeStaffApplicationCard
          key={`arch-staff-app-${app.id}`}
          app={app}
          onSelect={setSelectedStaffApp}
        />
      )),
      ...blacklistedProfiles.map((p: any) => renderIdentityCard(p)),
      ...spokeBuckets.activeUnlinkedMasons.map((m: any) => renderMasonCard(m)),
    ].slice(0, 3);

    const spokeQuickActions: HubOverviewQuickAction[] = [
      {
        id: "masons_hub",
        icon: t("icon_architecture", "architecture"),
        isAlert: pendingMasonApps.length > 0,
        iconColorClass:
          pendingMasonApps.length > 0
            ? "text-[var(--warning)]"
            : "text-[var(--success)]",
        title: t("term_masons", "{Masons}"),
        subtitle:
          pendingMasonApps.length > 0
            ? `${pendingMasonApps.length} ${t("pending", "Pending")} • ${spokeBuckets.activeVerifiedMasons.length} ${t("verified", "Verified")}`
            : `${spokeBuckets.activeVerifiedMasons.length} ${t("verified", "Verified")} • ${spokeBuckets.activeUnlinkedMasons.length} ${t("unlinked", "Unlinked")}`,
        onClick: () => setActiveTab("masons"),
      },
      {
        id: "architects_hub",
        icon: t("icon_engineering", "engineering"),
        isAlert: spokeBuckets.pendingArchitectApps.length > 0,
        iconColorClass:
          spokeBuckets.pendingArchitectApps.length > 0
            ? "text-[var(--warning)]"
            : "text-[var(--accent)]",
        title: t("identity_tab_architects", "Architects"),
        subtitle:
          spokeBuckets.pendingArchitectApps.length > 0
            ? `${spokeBuckets.pendingArchitectApps.length} ${t("pending", "Pending")} • ${spokeBuckets.currentArchitects.length} ${t("status_active", "Active")}`
            : `${spokeBuckets.currentArchitects.length} ${t("status_active", "Active")}`,
        onClick: () => setActiveTab("architects"),
      },
      ...(isWayfinder
        ? [
            {
              id: "oversight_hub",
              icon: t("icon_admin_panel_settings", "admin_panel_settings"),
              isAlert: spokeBuckets.pendingOversightApps.length > 0,
              iconColorClass: "text-[var(--warning)]",
              title: t("role_oversight", "Oversight"),
              subtitle:
                spokeBuckets.pendingOversightApps.length > 0
                  ? `${spokeBuckets.pendingOversightApps.length} ${t("pending", "Pending")} • ${spokeBuckets.currentOversight.length} ${t("status_active", "Active")}`
                  : `${spokeBuckets.currentOversight.length} ${t("status_active", "Active")}`,
              onClick: () => setActiveTab("oversight"),
            },
            {
              id: "wayfinders_hub",
              icon: t("icon_shield_person", "shield_person"),
              iconColorClass: "text-[var(--warning)]",
              title: t("identity_tab_wayfinders", "Wayfinders"),
              subtitle: `${spokeBuckets.currentWayfinders.length} ${t("status_active", "Active")}`,
              onClick: () => setActiveTab("wayfinders"),
            },
          ]
        : []),
      {
        id: "link_mason",
        icon: t("icon_person_add", "person_add"),
        iconColorClass: "text-[var(--accent)]",
        title: t("btn_link_new_mason", "+ Link {Mason}"),
        subtitle: t(
          "linker_subtitle",
          "Verify {Masons} and link to {Citizen} profiles."
        ),
        onClick: handleOpenCreateMason,
      },
      {
        id: "all_citizens",
        icon: t("icon_person", "person"),
        isAlert: spokeBuckets.bannedProfiles.length > 0,
        iconColorClass:
          spokeBuckets.bannedProfiles.length > 0
            ? "text-[var(--danger)]"
            : "text-[var(--accent)]",
        title: t("term_citizens", "{Citizens}"),
        subtitle: `${spokeBuckets.pureActiveCitizens.length} ${t("status_active", "Active")} • ${spokeBuckets.bannedProfiles.length} ${t("status_restricted", "Restricted")}`,
        onClick: () => setActiveTab("citizens"),
      },
    ];

    return (
      <HubOverviewLanding
        needsAttention={spokeAttentionCards}
        needsAttentionSeverity={
          blacklistedProfiles.length > 0 ? "danger" : "warning"
        }
        needsAttentionSubtitle={t(
          "identities_spoke_attention_sub",
          "Pending Zero-PII {Mason} & Staff applications, restricted accounts, and unlinked {Mason} records."
        )}
        quickActions={spokeQuickActions}
      >
        <HubOverviewSection
          icon={t("icon_architecture", "architecture")}
          iconColorClass="text-[var(--success)]"
          title={t("term_masons", "{Masons}")}
          subtitle={t(
            "identities_verified_masons_sub",
            "Authenticated creator profiles, incoming Zero-PII applications, and catalog claims."
          )}
          onJump={() => setActiveTab("masons")}
          jumpTooltip={t("term_masons", "{Masons}")}
          badgeCount={spokeBuckets.activeVerifiedMasons.length}
          isEmpty={false}
        >
          {renderLinkMasonLeadCard()}
          {(pendingMasonApps.length > 0
            ? pendingMasonApps.slice(0, 2).map((app) => (
                <MasonApplicationCard
                  key={`overview-mason-app-${app.id}`}
                  app={app}
                  onSelect={setSelectedMasonApp}
                />
              ))
            : spokeBuckets.activeVerifiedMasons
                .slice(0, 2)
                .map((m: any) => renderMasonCard(m)))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_engineering", "engineering")}
          iconColorClass="text-[var(--accent)]"
          title={
            isWayfinder
              ? t("identity_overview_staff_heading", "Workspace Staff (Architects, Oversight & Wayfinders)")
              : t("identity_tab_architects", "Architects")
          }
          subtitle={t(
            "identity_overview_staff_sub",
            "Active workspace moderators, scoped curators, and incoming Zero-PII staff applications."
          )}
          onJump={() => setActiveTab("architects")}
          jumpTooltip={t("identity_tab_architects", "Architects")}
          badgeCount={
            spokeBuckets.currentArchitects.length +
            (isWayfinder
              ? spokeBuckets.currentOversight.length + spokeBuckets.currentWayfinders.length
              : 0)
          }
          isEmpty={
            spokeBuckets.currentArchitects.length === 0 &&
            (!isWayfinder ||
              (spokeBuckets.currentOversight.length === 0 &&
                spokeBuckets.currentWayfinders.length === 0))
          }
          emptyIcon={t("icon_engineering", "engineering")}
          emptyTitle={t("identity_no_staff_yet", "No Staff Profiles Assigned Yet")}
        >
          {[
            ...(isWayfinder ? spokeBuckets.currentWayfinders : []),
            ...(isWayfinder ? spokeBuckets.currentOversight : []),
            ...spokeBuckets.currentArchitects,
          ]
            .slice(0, 3)
            .map((p: any) => renderIdentityCard(p))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_person", "person")}
          iconColorClass="text-[var(--accent)]"
          title={t("term_citizens", "{Citizens}")}
          subtitle={t(
            "identity_pure_citizens_sub",
            "Active {citizen} profiles (separated from verified {Masons} and workspace staff)."
          )}
          onJump={() => setActiveTab("citizens")}
          jumpTooltip={t("term_citizens", "{Citizens}")}
          badgeCount={spokeBuckets.pureActiveCitizens.length}
          isEmpty={spokeBuckets.pureActiveCitizens.length === 0}
          emptyIcon={t("icon_person_off", "person_off")}
          emptyTitle={t("no_profiles", "No active profiles")}
        >
          {spokeBuckets.pureActiveCitizens.slice(0, 3).map((p: any) => renderIdentityCard(p))}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const allowedRoleFilters = isKeepers
    ? ["ALL", "citizen", "keeper"]
    : isWayfinder
      ? ["ALL", ...ROLES]
      : ["ALL", "citizen", "mason", "architect"];

  const hasActiveFilters = roleFilter !== "ALL" || statusFilter !== "ALL";

  const filterPopover = {
    id: "identities_filters",
    icon: t("icon_tune", "tune"),
    label: t("filters", "Filters"),
    isActive: hasActiveFilters,
    badgeCount: (roleFilter !== "ALL" ? 1 : 0) + (statusFilter !== "ALL" ? 1 : 0),
    widthClass: "w-[320px]",
    content: (
      <div className="flex flex-col gap-4 p-1 w-[300px]">
        <div className="flex flex-col gap-2">
          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-70 px-1">
            {t("identities_role_label", "Assigned Role")}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {allowedRoleFilters.map((r) => {
              const active = roleFilter === r;
              const label =
                r === "ALL"
                  ? t("all", "All")
                  : t(`role_${r.toLowerCase()}`, r.toUpperCase());
              return (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRoleFilter(r)}
                  className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all text-left truncate ${
                    active
                      ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--text)]"
                      : "bg-transparent border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] opacity-70 px-1">
            {t("registry_label_status", "Status")}
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {[
              { id: "ALL", label: t("all", "All") },
              { id: "active", label: t("status_active", "Active") },
              { id: "restricted", label: t("status_restricted", "Restricted") },
              { id: "upload_banned", label: t("banned_upload", "Upload Restricted") },
              ...(isWayfinder
                ? [{ id: "comm_banned", label: t("banned_comm", "Comms Restricted") }]
                : []),
            ].map((st) => {
              const active = statusFilter === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setStatusFilter(st.id)}
                  className={`px-3 py-2 rounded-xl text-[10px] font-black uppercase tracking-wider border transition-all text-left truncate ${
                    active
                      ? "bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--text)]"
                      : "bg-transparent border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                  }`}
                >
                  {st.label}
                </button>
              );
            })}
          </div>
        </div>

        {hasActiveFilters && (
          <ActionButton
            onClick={() => {
              setRoleFilter("ALL");
              setStatusFilter("ALL");
            }}
            variant="glass"
            icon={t("icon_filter_alt_off", "filter_alt_off")}
            label={t("clear", "Clear")}
            className="w-full"
          />
        )}
      </div>
    ),
  };

  const renderTabBody = () => {
    if (isKeepers) {
      if (activeTab === "keeper_apps") {
        const q = search.trim().toLowerCase();
        const filteredApps = keeperApps.filter((app: any) => {
          if (!q) return true;
          const meta = app.metadata?.keeper_application || {};
          return (
            app.title?.toLowerCase().includes(q) ||
            app.description?.toLowerCase().includes(q) ||
            meta.applicant_handle?.toLowerCase().includes(q) ||
            meta.applicant_contact?.toLowerCase().includes(q) ||
            meta.clearance_focus?.toLowerCase().includes(q)
          );
        });
        return (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6 pb-16">
            {filteredApps.length === 0 ? (
              <EmptyState
                icon={t("icon_verified_user", "verified_user")}
                title={t(
                  "keepers_no_keeper_apps",
                  "No Keeper Applications Yet"
                )}
                className="col-span-full py-16"
              />
            ) : (
              filteredApps.map((app: any) => renderKeeperAppCard(app))
            )}
          </div>
        );
      }

      const keepersFiltered = allSpokeProfiles.filter((p: any) => {
        const matchesTab =
          activeTab === "overview" ||
          (activeTab === "citizen" && (!p.role || p.role === "citizen")) ||
          p.role === activeTab;
        return matchesTab && matchesProfileFilters(p);
      });
      return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-6 pb-16">
          {keepersFiltered.length === 0 ? (
            <EmptyState
              icon={t("ui_icon_person_off", "person_off")}
              title={t("no_profiles", "No profiles found")}
              className="col-span-full py-16"
            />
          ) : (
            keepersFiltered.map((p: any) => renderIdentityCard(p))
          )}
        </div>
      );
    }

    return (
      <SpokeIdentityTierBody
        activeTab={activeTab}
        search={search}
        isWayfinder={isWayfinder}
        rawProfiles={profileLookup}
        masons={masons}
        masonApps={masonApps}
        staffApps={staffApps}
        acceptingArchitectApps={acceptingArchitectApps}
        acceptingOversightApps={acceptingOversightApps}
        onRecruitingUpdated={(flags) => {
          setAcceptingArchitectApps(flags.accepting_architect_applications);
          setAcceptingOversightApps(flags.accepting_oversight_applications);
        }}
        renderIdentityCard={renderIdentityCard}
        renderMasonCard={renderMasonCard}
        onOpenProfile={handleOpenProfile}
        onOpenCreateMason={handleOpenCreateMason}
        onSelectMasonApp={setSelectedMasonApp}
        onSelectStaffApp={setSelectedStaffApp}
      />
    );
  };

  return (
    <ElevatedHubLayout
      headerTitle={
        isKeepers
          ? t("identities_title", "{Citizen} Directory")
          : t("identities_and_masons_title", "Identity & {Masons}")
      }
      headerSubtitle={
        isKeepers
          ? t(
              "identities_subtitle",
              "Manage {citizens}, assign roles, and handle network violations."
            )
          : t(
              "identities_and_masons_subtitle",
              "Manage {citizens}, verify {masons}, assign clearance roles, and enforce network restrictions."
            )
      }
      headerIcon={t("icon_group", "group")}
      search={search}
      onSearchChange={setSearch}
      searchPlaceholder={t("identities_search", "Search identities...") as string}
      primaryPopover={isKeepers ? filterPopover : undefined}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={(id) => setActiveTab(id as string)}
      hideActiveTabHeading={!isKeepers && activeTab !== "overview"}
    >
      {loading ? (
        <EmptyState
          icon={t("icon_sync", "sync")}
          title={t("audit_fetching", "Fetching identities...")}
        />
      ) : activeTab === "overview" ? (
        renderLanding()
      ) : (
        renderTabBody()
      )}

      <SharedIdentityEditor
        profile={selectedProfile}
        mason={selectedMason}
        isCreateMason={isCreatingMason}
        allProfiles={profileLookup}
        allMasons={masons}
        onClose={handleCloseEditor}
        onUpdated={fetchData}
        isWayfinder={isWayfinder}
        isKeepers={isKeepers}
      />

      {!isKeepers && (
        <>
          <MasonApplicationReviewSidePanel
            application={selectedMasonApp}
            isOpen={Boolean(selectedMasonApp)}
            onClose={() => setSelectedMasonApp(null)}
            onReviewed={() => fetchData()}
          />
          <SpokeStaffApplicationReviewSidePanel
            application={selectedStaffApp}
            isOpen={Boolean(selectedStaffApp)}
            onClose={() => setSelectedStaffApp(null)}
            onReviewed={() => fetchData()}
          />
        </>
      )}

      {isKeepers && (
        <TicketDossierSidePanel
          isOpen={!!selectedKeeperApp}
          onClose={() => setSelectedKeeperApp(null)}
          ticket={selectedKeeperApp}
          tableName="keeper_tickets"
          isReadOnly={false}
          canReply={true}
          availableActions={["RESOLVED", "REJECTED", "ESCALATED", "PENDING"]}
          onTakeAction={async (actionType, reason) => {
            if (!selectedKeeperApp) return;
            if (actionType === "RESOLVED") {
              await handleApproveKeeperApp(selectedKeeperApp);
              setSelectedKeeperApp(null);
              return;
            }
            const nextMeta = {
              ...(selectedKeeperApp.metadata || {}),
              resolution_reason: reason,
            };
            const { error } = await supabaseAuth
              .from("keeper_tickets")
              .update({ status: actionType, metadata: nextMeta })
              .eq("id", selectedKeeperApp.id);
            if (!error) {
              useStore
                .getState()
                .pushStatus(t("alert_saved", "Saved"), "success");
              setSelectedKeeperApp(null);
              fetchData();
            }
          }}
          onReplyAdded={() => {
            fetchData();
          }}
        />
      )}
    </ElevatedHubLayout>
  );
}
