import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useShallow } from "zustand/react/shallow";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { useModalStore } from "../store/modalStore";
import { isDesktop } from "../utils/envUtils";
import {
  supabase,
  supabaseAuth,
  getActiveAuthClient,
  hasActiveGameDatabase,
  getBrandConfig,
} from "../supabase";
import {
  buildSpokeRelinkToken,
  buildSpokeRelinkTokenCandidates,
  clearLocalStagingSecrets,
  collectAllCitizenStagingTokens,
  parseSpokeRelinkToken,
} from "../utils/stagingCrypto";
import {
  copySensitiveSecretWithAutoScrub,
  downloadEncryptedVaultFile,
  MIN_OFFLINE_VAULT_PASSPHRASE_LEN,
  sealOfflineRecoveryVault,
  type SpokeRelinkVaultItem,
} from "../utils/offlineRecoveryVault";
import { getLocalPushEndpoint } from "../utils/webPushClient";
import {
  TabContainer,
  SettingsGrid,
  SettingsBannerOverlay,
  SettingsTelemetryBanner,
} from "./shared";
import { UniversalCard } from "../components/universal/UniversalCard";
import { LiquidGlassAlertCard } from "../components/BlueprintPatchReadiness";
import { SchemaChannelPreferenceCard } from "../components/SchemaChannelPreferenceCard";
import {
  UniversalGroup,
} from "../components/universal/UniversalLayout";
import {
  HoverTooltip,
  SidePanel,
} from "../shared";
import { openSanctuaryLogin } from "../AuthWrapper";
import {
  fetchMfaSecurityState,
  getCachedMfaSecurityState,
  prewarmPasskeyAuthenticationOptions,
  registerFidoPasskey,
  authenticateFidoPasskey,
  deleteSecurityFactor,
  verifyPasswordWithoutSessionDowngrade,
  isElevatedRoleRequiringPasskey,
  isNativeLocalPasskeySupported,
  notifyMfaStateChanged,
  maskEmailAddress,
  isBlindedEmailAddress,
  deriveBlindedEmailAlias,
  generateSovereignRecoveryKey,
  getCitizenSecurityPolicy,
  updateCitizenSecurityPolicy,
  updateUserCredentialsZeroKnowledge,
  CitizenSecurityPolicy,
} from "../utils/passkeyUtils";

import { CoreSecuritySidePanels } from "./core/CoreSecuritySidePanels";
import { ByoApiKeyBrokerCard } from "./core/ByoApiKeyBrokerCard";
import {
  fetchMySpokeStaffApplicationState,
  type MySpokeStaffApplicationState,
} from "../utils/spokeStaffApplicationsClient";
import { SpokeStaffApplicationSidePanel } from "../side-panels/SpokeStaffApplicationSidePanels";
import { isLocalSandboxWorkspace } from "../utils/externalWorkspaces";
export default function CoreTab() {
  const { t } = useLexicon();
  const { session, userRole, osRole, activeWorkspaceId, localOnly, setLocalOnly } = useStore(
    useShallow((s) => ({
      session: s.session,
      userRole: s.userRole,
      osRole: s.osRole,
      activeWorkspaceId: s.activeWorkspaceId,
      localOnly: s.localOnly,
      setLocalOnly: s.setLocalOnly,
    }))
  );
  const [shareMalwareReports, setShareMalwareReports] = useState(
    () => localStorage.getItem("sanctuary_share_malware_reports") === "true"
  );
  const [shareLabReports, setShareLabReports] = useState(
    () => localStorage.getItem("sanctuary_share_lab_reports") !== "false"
  );
  const [cloudBlueprintSync, setCloudBlueprintSync] = useState(
    () => localStorage.getItem("sanctuary_cloud_blueprint_sync") !== "false"
  );
  const [edgeTelemetryPolling, setEdgeTelemetryPolling] = useState(
    () => localStorage.getItem("sanctuary_edge_polling_enabled") !== "false"
  );
  const [companionSyncEnabled, setCompanionSyncEnabled] = useState(
    () => localStorage.getItem("sanctuary_cloud_companion_sync") === "true"
  );
  const useInternalBrowser = useModalStore((state) => state.useInternalBrowser);
  const setUseInternalBrowser = useModalStore((state) => state.setUseInternalBrowser);
  const [protocolPrefs, setProtocolPrefs] = useState<{
    nxm: boolean;
    ror2mm: boolean;
    curseforge: boolean;
  }>({ nxm: false, ror2mm: false, curseforge: false });
  const [savingProtocolPrefs, setSavingProtocolPrefs] = useState(false);
  const [isBanned, setIsBanned] = useState(false);
  const [banReason, setBanReason] = useState("");
  const [emailInput, setEmailInput] = useState("");
  const [blindEmailOnSave, setBlindEmailOnSave] = useState<boolean>(true);
  const [currentPasswordInput, setCurrentPasswordInput] = useState("");
  const [passwordInput, setPasswordInput] = useState("");
  const [confirmPasswordInput, setConfirmPasswordInput] = useState("");
  const [pendingUnenrollFactorId, setPendingUnenrollFactorId] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [relinkTokenInput, setRelinkTokenInput] = useState("");
  const [claimingRelink, setClaimingRelink] = useState(false);
  const [isProtocolCaptureOpen, setIsProtocolCaptureOpen] = useState(false);
  const [hasProtocolCaptureMounted, setHasProtocolCaptureMounted] = useState(false);
  const [hasSecurityPanelMounted, setHasSecurityPanelMounted] = useState(false);
  const [isStaffAppDrawerOpen, setIsStaffAppDrawerOpen] = useState(false);
  const [myStaffAppState, setMyStaffAppState] =
    useState<MySpokeStaffApplicationState | null>(null);
  const isLocalSandbox = isLocalSandboxWorkspace(activeWorkspaceId);

  useEffect(() => {
    if (
      isLocalSandbox ||
      !session?.user?.id ||
      !activeWorkspaceId ||
      activeWorkspaceId === "default_workspace"
    ) {
      setMyStaffAppState(null);
      return;
    }
    let active = true;
    const loadStaffState = () => {
      fetchMySpokeStaffApplicationState()
        .then((res) => {
          if (active) setMyStaffAppState(res);
        })
        .catch(() => {});
    };
    loadStaffState();
    window.addEventListener("sanctuary-staff-applications-updated", loadStaffState);
    return () => {
      active = false;
      window.removeEventListener("sanctuary-staff-applications-updated", loadStaffState);
    };
  }, [session?.user?.id, activeWorkspaceId]);
  const enabledProtocolCount = [
    protocolPrefs.nxm,
    protocolPrefs.ror2mm,
    protocolPrefs.curseforge,
  ].filter(Boolean).length;
  const [activePanel, setActivePanel] = useState<"email" | "password" | "system_id" | "2fa" | "delete_account" | null>(() => {
    if (typeof window !== "undefined" && localStorage.getItem("sanctuary_open_2fa_panel") === "true") {
      localStorage.removeItem("sanctuary_open_2fa_panel");
      return "2fa";
    }
    return null;
  });
  const [deleteConfirmInput, setDeleteConfirmInput] = useState("");
  const [shreddingAccount, setShreddingAccount] = useState(false);
  const [exportingAccountJson, setExportingAccountJson] = useState(false);

  const initialMfa = getCachedMfaSecurityState(session?.user?.id);
  const [factors, setFactors] = useState<any[]>(() => initialMfa?.allVerifiedFactors || []);
  const [passkeys, setPasskeys] = useState<any[]>(() => initialMfa?.passkeys || []);
  const [totpFactors, setTotpFactors] = useState<any[]>(() => initialMfa?.totpFactors || []);
  const [isPasskeyVerified, setIsPasskeyVerified] = useState<boolean>(() =>
    Boolean(initialMfa?.isPasskeyVerified)
  );
  const [isVerifiedMason, setIsVerifiedMason] = useState(false);
  const [loading2FA, setLoading2FA] = useState<boolean>(() => !initialMfa);
  const [mfaEnrollTab, setMfaEnrollTab] = useState<"passkey" | "totp">("passkey");
  const [showAddPasskeyForm, setShowAddPasskeyForm] = useState(false);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [enrollError, setEnrollError] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [passkeyNameInput, setPasskeyNameInput] = useState("");
  const [enrollPasswordInput, setEnrollPasswordInput] = useState("");
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [verifyingStepUp, setVerifyingStepUp] = useState(false);
  const [passkeyError, setPasskeyError] = useState("");
  const [citizenPolicy, setCitizenPolicy] = useState<CitizenSecurityPolicy>(() =>
    getCitizenSecurityPolicy(
      session,
      Boolean(initialMfa?.hasPasskey || initialMfa?.hasTotp),
      Boolean(initialMfa?.hasPasskey)
    )
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const isElevatedRole = isElevatedRoleRequiringPasskey({
    userRole,
    osRole,
    isVerifiedMason,
  });

  const requiresPasskeyStepUp = passkeys.length > 0 && !isPasskeyVerified;
  const isCurrentEmailBlinded = isBlindedEmailAddress(session?.user?.email);
  const [blindEmailPreview, setBlindEmailPreview] = useState("");
  const [generatedKeyPreview, setGeneratedKeyPreview] = useState("");

  useEffect(() => {
    setBlindEmailOnSave(isCurrentEmailBlinded);
  }, [isCurrentEmailBlinded]);

  useEffect(() => {
    let cancelled = false;
    const candidateEmail =
      emailInput.trim() || (!isCurrentEmailBlinded ? session?.user?.email || "" : "");
    if (blindEmailOnSave && candidateEmail) {
      deriveBlindedEmailAlias(candidateEmail).then((alias) => {
        if (!cancelled) setBlindEmailPreview(alias);
      });
    } else {
      setBlindEmailPreview("");
    }
    return () => {
      cancelled = true;
    };
  }, [emailInput, blindEmailOnSave, isCurrentEmailBlinded, session?.user?.email]);

  const resetSecurityInputs = () => {
    setEmailInput("");
    setBlindEmailOnSave(isCurrentEmailBlinded);
    setCurrentPasswordInput("");
    setPasswordInput("");
    setConfirmPasswordInput("");
    setGeneratedKeyPreview("");
    setEnrollPasswordInput("");
    setPendingUnenrollFactorId(null);
    setPasskeyError("");
    setEnrollError("");
    setShowAddPasskeyForm(false);
  };

  const handleClosePanel = () => {
    resetSecurityInputs();
    setActivePanel(null);
  };

  const loadFactors = async () => {
    setLoading2FA(true);
    const state = await fetchMfaSecurityState();
    setPasskeys(state.passkeys);
    setTotpFactors(state.totpFactors);
    setFactors(state.allVerifiedFactors);
    setIsPasskeyVerified(Boolean(state.isPasskeyVerified));
    setCitizenPolicy(
      getCitizenSecurityPolicy(
        useStore.getState().session || session,
        state.hasPasskey || state.hasTotp,
        state.hasPasskey
      )
    );
    setLoading2FA(false);
  };

  useEffect(() => {
    loadFactors();
    const handleMfaUpdated = () => {
      loadFactors();
    };
    window.addEventListener("sanctuary-mfa-updated", handleMfaUpdated);
    return () => window.removeEventListener("sanctuary-mfa-updated", handleMfaUpdated);
  }, []);

  useEffect(() => {
    if (!isDesktop()) return;
    invoke<{ nxm?: boolean; ror2mm?: boolean; curseforge?: boolean }>(
      "get_protocol_handler_preferences"
    )
      .then((prefs) => {
        if (prefs) {
          setProtocolPrefs({
            nxm: Boolean(prefs.nxm),
            ror2mm: Boolean(prefs.ror2mm),
            curseforge: Boolean(prefs.curseforge),
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleToggleProtocolPref = async (key: "nxm" | "ror2mm" | "curseforge") => {
    if (!isDesktop() || savingProtocolPrefs) return;
    const prev = protocolPrefs;
    const next = { ...prev, [key]: !prev[key] };
    setProtocolPrefs(next);
    setSavingProtocolPrefs(true);
    try {
      const saved = await invoke<{ nxm: boolean; ror2mm: boolean; curseforge: boolean }>(
        "set_protocol_handler_preferences",
        { prefs: next }
      );
      setProtocolPrefs(saved);
      useStore
        .getState()
        .pushStatus(
          saved[key]
            ? t(
                "settings_proto_handler_enabled",
                "Registered {scheme}:// links with Sanctuary OS."
              ).replace("{scheme}", key)
            : t(
                "settings_proto_handler_disabled",
                "Released Sanctuary OS registration for {scheme}:// links."
              ).replace("{scheme}", key),
          "success"
        );
    } catch (err) {
      setProtocolPrefs(prev);
      useStore
        .getState()
        .pushStatus(
          t("alert_error", "Error saving:") + " " + String(err || ""),
          "error"
        );
    } finally {
      setSavingProtocolPrefs(false);
    }
  };

  useEffect(() => {
    if (!session?.user?.id) {
      setIsVerifiedMason(false);
      return;
    }
    Promise.resolve(
      supabase
        .from("masons")
        .select("id, is_verified")
        .eq("profile_id", session.user.id)
        .maybeSingle()
    )
      .then(({ data }) => {
        setIsVerifiedMason(Boolean(data?.is_verified));
      })
      .catch(() => { });
  }, [session?.user?.id, activeWorkspaceId]);

  const verifyCurrentPassword = async (): Promise<boolean> => {
    const activeEmail = session?.user?.email;
    if (!activeEmail) return false;
    if (!currentPasswordInput) {
      useStore.getState().pushStatus(
        t("auth_current_password_required_err", "Please enter your current password to authorize this security change."),
        "error"
      );
      return false;
    }
    const { verified } = await verifyPasswordWithoutSessionDowngrade(activeEmail, currentPasswordInput);
    if (!verified) {
      useStore.getState().pushStatus(
        t("auth_current_password_invalid_err", "Current password verification failed. Please check your password and try again."),
        "error"
      );
      return false;
    }
    return true;
  };

  const formatPasskeyError = (rawMessage: string): string => {
    const lower = rawMessage.toLowerCase();
    if (lower.includes("mfa enroll is disabled") || lower.includes("passkey is disabled")) {
      return t(
        "passkey_err_supabase_mfa_disabled",
        "Passkey authentication is disabled on the Hub database. Enable 'Passkeys' under Supabase Dashboard → Authentication → Passkeys (/auth/passkeys)."
      );
    }
    if (
      lower.includes("relying party") ||
      lower.includes("registrable domain") ||
      lower.includes("securityerror")
    ) {
      const origin = typeof window !== "undefined" ? window.location.origin : "localhost";
      return t(
        "passkey_err_rp_domain_mismatch",
        "Passkey domain mismatch: The current app origin ({0}) does not match the Relying Party ID configured in Supabase → Authentication → Passkeys. Set Relying Party ID to 'localhost' (and Relying Party Origins to 'http://localhost:1420,http://tauri.localhost') when using the Desktop client."
      ).replace("{0}", origin);
    }
    return rawMessage;
  };

  useEffect(() => {
    if (
      activePanel === "2fa" &&
      requiresPasskeyStepUp &&
      isNativeLocalPasskeySupported()
    ) {
      void prewarmPasskeyAuthenticationOptions();
    }
  }, [activePanel, requiresPasskeyStepUp]);

  const handlePasskeyStepUp = async () => {
    setVerifyingStepUp(true);
    setPasskeyError("");
    const { error } = await authenticateFidoPasskey(passkeys[0]?.id);
    if (error) {
      setPasskeyError(formatPasskeyError(error.message));
      setVerifyingStepUp(false);
      return;
    }
    const optimistic = getCachedMfaSecurityState(session?.user?.id);
    if (optimistic) {
      setPasskeys(optimistic.passkeys);
      setTotpFactors(optimistic.totpFactors);
      setFactors(optimistic.allVerifiedFactors);
      setIsPasskeyVerified(Boolean(optimistic.isPasskeyVerified));
      setLoading2FA(false);
      setVerifyingStepUp(false);
      void loadFactors();
      return;
    }
    await loadFactors();
    setVerifyingStepUp(false);
  };

  const handleRegisterPasskey = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (requiresPasskeyStepUp) {
      setPasskeyError(
        t(
          "auth_passkey_stepup_required_desc",
          "Your account already has an active FIDO2 Passkey. To prevent unauthorized credential enrollment from stolen sessions or passwords, you must authenticate with an existing Passkey on this device before adding or modifying security factors."
        )
      );
      return;
    }
    if (!enrollPasswordInput.trim()) {
      setPasskeyError(
        t(
          "auth_current_password_required_err",
          "Please enter your current password to authorize this security change."
        )
      );
      return;
    }
    setRegisteringPasskey(true);
    setPasskeyError("");
    const basePasskeyName = t("auth_passkey_badge_fido", "FIDO2 Passkey");
    const defaultLabel =
      passkeyNameInput.trim() ||
      (passkeys.length > 0 ? `${basePasskeyName} (${passkeys.length + 1})` : basePasskeyName);

    const { error } = await registerFidoPasskey(defaultLabel, {
      currentPassword: enrollPasswordInput,
    });
    if (error) {
      setPasskeyError(formatPasskeyError(error.message));
      setRegisteringPasskey(false);
      return;
    }

    setPasskeyNameInput("");
    setEnrollPasswordInput("");
    setShowAddPasskeyForm(false);
    setRegisteringPasskey(false);
    useStore.getState().pushStatus(
      t("auth_passkey_enrolled_toast", "FIDO2 Passkey registered and verified!"),
      "success"
    );
    await loadFactors();
  };

  const startEnrollment = async () => {
    if (requiresPasskeyStepUp) {
      setEnrollError(
        t(
          "auth_passkey_stepup_required_desc",
          "Your account already has an active FIDO2 Passkey. To prevent unauthorized credential enrollment from stolen sessions or passwords, you must authenticate with an existing Passkey on this device before adding or modifying security factors."
        )
      );
      return;
    }
    setEnrolling(true);
    setEnrollError("");

    try {
      const { data: existingFactors } = await supabaseAuth.auth.mfa.listFactors();
      if (existingFactors && existingFactors.all) {
        for (const f of existingFactors.all) {
          if (f.status === "unverified") {
            await supabaseAuth.auth.mfa.unenroll({ factorId: f.id });
          }
        }
      }

      const verifiedCount =
        existingFactors && existingFactors.all
          ? existingFactors.all.filter((f) => f.status === "verified" && f.factor_type === "totp").length
          : 0;
      const baseTotpLabel = t("auth_passkey_badge_totp", "Authenticator App");
      const fName =
        verifiedCount > 0 ? `${baseTotpLabel} (${verifiedCount + 1})` : baseTotpLabel;

      const { data, error } = await supabaseAuth.auth.mfa.enroll({
        factorType: "totp",
        issuer: getBrandConfig().appTitle || "Sanctuary OS",
        friendlyName: fName,
      });
      if (error) {
        setEnrollError(error.message);
        setEnrolling(false);
        return;
      }
      if (data) {
        setFactorId(data.id);
        setQrCode(data.totp.qr_code);
        setTotpSecret(data.totp.secret);
      }
    } catch (err: any) {
      setEnrollError(err.message || "An error occurred during enrollment.");
      console.error(err);
    } finally {
      setEnrolling(false);
    }
  };

  const cancelEnrollment = async () => {
    if (factorId) {
      try {
        await supabaseAuth.auth.mfa.unenroll({ factorId });
      } catch (err) {
        console.error("Failed to unenroll on cancel:", err);
      }
    }
    setFactorId(null);
    setQrCode(null);
    setTotpSecret(null);
    setVerifyCode("");
    setEnrollError("");
  };

  const verifyEnrollment = async () => {
    if (!factorId) return;
    setEnrolling(true);
    setEnrollError("");
    const { error } = await supabaseAuth.auth.mfa.challengeAndVerify({
      factorId,
      code: verifyCode,
    });

    if (error) {
      setEnrollError(error.message);
      setEnrolling(false);
      return;
    }

    setFactorId(null);
    setQrCode(null);
    setTotpSecret(null);
    setVerifyCode("");
    setEnrolling(false);
    notifyMfaStateChanged();
    loadFactors();
  };

  const confirmUnenrollFactor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingUnenrollFactorId) return;
    const targetFactor = factors.find((f) => f.id === pendingUnenrollFactorId);
    if (isElevatedRole && targetFactor?.factor_type === "webauthn" && passkeys.length <= 1) {
      useStore.getState().pushStatus(
        t(
          "auth_passkey_last_required_err",
          "Elevated roles must keep at least one active FIDO2 Passkey. Register a backup Passkey before removing this one."
        ),
        "error"
      );
      return;
    }

    setAuthLoading(true);
    try {
      const verified = await verifyCurrentPassword();
      if (!verified) {
        setAuthLoading(false);
        return;
      }
      const { error } = await deleteSecurityFactor(
        targetFactor || { id: pendingUnenrollFactorId, factor_type: "totp" }
      );
      if (error) throw error;
      setPendingUnenrollFactorId(null);
      setCurrentPasswordInput("");
      useStore.getState().pushStatus(
        t("auth_passkey_removed_toast", "Security credential removed."),
        "success"
      );
      notifyMfaStateChanged();
      await loadFactors();
    } catch (err: any) {
      useStore.getState().pushStatus(err.message || String(err), "error");
    } finally {
      setAuthLoading(false);
    }
  };

  const handleToggleCitizenPolicy = async (key: keyof CitizenSecurityPolicy, nextVal: boolean) => {
    if (requiresPasskeyStepUp) {
      useStore.getState().pushStatus(
        t(
          "auth_passkey_stepup_required_desc",
          "Your account already has an active FIDO2 Passkey. To prevent unauthorized credential enrollment from stolen sessions or passwords, you must authenticate with an existing Passkey on this device before adding or modifying security factors."
        ),
        "error"
      );
      return;
    }
    setSavingPolicy(true);
    const patch: Partial<CitizenSecurityPolicy> =
      key === "enforceSessionLock"
        ? {
          enforceSessionLock: nextVal,
          strictPasskeyOnly: nextVal,
          ...(nextVal ? { enforceLoginMfa: true } : {}),
        }
        : { [key]: nextVal };
    setCitizenPolicy((prev) => ({ ...prev, ...patch }));
    const { policy, error } = await updateCitizenSecurityPolicy(patch);
    setSavingPolicy(false);
    if (error) {
      useStore.getState().pushStatus(error.message, "error");
      await loadFactors();
      return;
    }
    setCitizenPolicy(policy);
    useStore.getState().pushStatus(
      t("auth_policy_saved_toast", "Account security lockdown policy updated."),
      "success"
    );
  };

  const handleGenerateSovereignKey = () => {
    const generated = generateSovereignRecoveryKey();
    setPasswordInput(generated);
    setConfirmPasswordInput(generated);
    setGeneratedKeyPreview(generated);
    try {
      navigator.clipboard.writeText(generated);
    } catch { }
    useStore.getState().pushStatus(
      t(
        "auth_sovereign_key_generated_toast",
        "256-bit Sovereign Key generated and copied to clipboard! Click Update to save."
      ),
      "success"
    );
  };

  const updateAuth = async (type: "email" | "password") => {
    setAuthLoading(true);
    try {
      if (passkeys.length > 0 && !isPasskeyVerified) {
        const { error: stepUpErr } = await authenticateFidoPasskey(passkeys[0]?.id);
        if (stepUpErr) {
          useStore.getState().pushStatus(formatPasskeyError(stepUpErr.message), "error");
          setAuthLoading(false);
          return;
        }
        await loadFactors();
      }
      if (type === "email") {
        const typedEmail = emailInput.trim();
        const fallbackCurrentEmail =
          !typedEmail && !isCurrentEmailBlinded
            ? (session?.user?.email || "").trim()
            : "";
        const sourceEmail = typedEmail || fallbackCurrentEmail;

        if (!sourceEmail || sourceEmail.length < 3) {
          useStore.getState().pushStatus(
            t("auth_blind_seed_invalid_err", "Please enter an email or blind login handle (min. 3 characters)."),
            "error"
          );
          setAuthLoading(false);
          return;
        }
        if (!currentPasswordInput.trim()) {
          useStore.getState().pushStatus(
            t("err_enter_current_password", "Please enter your current password to verify."),
            "error"
          );
          setAuthLoading(false);
          return;
        }

        const targetEmail = await deriveBlindedEmailAlias(sourceEmail);

        const { error } = await updateUserCredentialsZeroKnowledge({
          currentPassword: currentPasswordInput,
          newEmail: targetEmail,
          metadataPatch: {
            email_blinded_v2: true,
            email_blinded_v1: true,
            email_blinded: true,
          },
        });
        if (error) throw error;

        useStore.getState().pushStatus(
          t(
            "auth_blind_email_converted_toast",
            "Personal email shredded! Account converted to Blinded Email Alias."
          ),
          "success"
        );
        handleClosePanel();
      }
      if (type === "password") {
        if (passwordInput.length < 8) {
          useStore.getState().pushStatus(
            t("auth_recovery_min_length_err", "Password must be at least 8 characters long."),
            "error"
          );
          setAuthLoading(false);
          return;
        }
        if (passwordInput !== confirmPasswordInput) {
          useStore.getState().pushStatus(
            t("auth_recovery_mismatch_err", "Passwords do not match."),
            "error"
          );
          setAuthLoading(false);
          return;
        }
        if (!currentPasswordInput.trim()) {
          useStore.getState().pushStatus(
            t("err_enter_current_password", "Please enter your current password to verify."),
            "error"
          );
          setAuthLoading(false);
          return;
        }

        const { error } = await updateUserCredentialsZeroKnowledge({
          currentPassword: currentPasswordInput,
          newPassword: passwordInput,
          metadataPatch: { zk_password_v2: true, zk_password_v1: true },
        });
        if (error) throw error;

        useStore.getState().pushStatus(
          t("auto_password_updated_successfully_34", "Password updated successfully."),
          "success"
        );
        handleClosePanel();
      }
    } catch (err: any) {
      useStore.getState().pushStatus(err.message || String(err), "error");
    }
    setAuthLoading(false);
  };

  useEffect(() => {
    if (session?.user?.id && hasActiveGameDatabase()) {
      Promise.resolve(
        supabase
          .from("profiles")
          .select("is_comm_banned, comm_blacklist_reason")
          .eq("id", session.user.id)
          .maybeSingle()
      )
        .then(({ data }) => {
          if (data?.is_comm_banned) {
            setIsBanned(true);
            setBanReason(data.comm_blacklist_reason || t("comm_ban_title", "Communications Ban"));
          } else {
            setIsBanned(false);
            setBanReason("");
          }
        })
        .catch(() => {});
    } else {
      setIsBanned(false);
      setBanReason("");
    }
  }, [session?.user?.id, activeWorkspaceId]);

  const toggleLocalOnly = () => {
    setLocalOnly(!localOnly);
  };

  const handleCopySystemId = () => {
    navigator.clipboard.writeText(session?.user?.id || "");
    useStore.getState().pushStatus(
      t("auto_copied_to_clipboard_45", "Copied to clipboard!"),
      "success"
    );
  };

  const handleCopyRelinkToken = async (spokeScope?: string, spokeLabel?: string) => {
    if (!session?.user?.id) return;
    const cleanScope = String(spokeScope || "").trim();
    if (!cleanScope) {
      useStore.getState().pushStatus(
        t(
          "spoke_relink_scope_required",
          "Select a Spoke or enter a Spoke URL to derive its isolated Relink Token."
        ),
        "warning"
      );
      return;
    }
    try {
      const token = await buildSpokeRelinkToken(session.user.id, {
        spokeScope: cleanScope,
      });
      await copySensitiveSecretWithAutoScrub(token, 45_000);
      useStore.getState().pushStatus(
        spokeLabel
          ? t(
              "spoke_relink_token_copied_autoscrub_for",
              "Isolated Relink Token for {0} copied (clipboard auto-clears in 45s)!"
            ).replace("{0}", spokeLabel)
          : t(
              "spoke_relink_token_copied_autoscrub",
              "Spoke Relink Token copied (clipboard auto-clears in 45s)!"
            ),
        "success"
      );
    } catch (err: any) {
      useStore.getState().pushStatus(
        err?.message || t("spoke_relink_token_copy_fail", "Failed to generate Spoke Relink Token."),
        "error"
      );
    }
  };

  const handleExportRelinkBackup = async (
    entries: Array<{ scope: string; host: string; label: string; isArchived?: boolean }>,
    vaultPassphrase?: string
  ): Promise<boolean> => {
    if (!session?.user?.id || !Array.isArray(entries) || entries.length === 0) return false;
    const cleanPass = String(vaultPassphrase || "").trim();
    if (cleanPass.length < MIN_OFFLINE_VAULT_PASSPHRASE_LEN) {
      useStore.getState().pushStatus(
        t(
          "offline_vault_passphrase_min_err",
          "Enter a vault passphrase of at least 8 characters to encrypt your recovery file."
        ),
        "warning"
      );
      return false;
    }
    try {
      const spokes: SpokeRelinkVaultItem[] = [];
      for (const entry of entries) {
        try {
          const candidates = await buildSpokeRelinkTokenCandidates(session.user.id, {
            spokeScope: entry.scope,
          });
          spokes.push({
            scope: entry.scope,
            host: entry.host,
            label: entry.label,
            isArchived: Boolean(entry.isArchived),
            primaryToken: candidates.primaryToken,
            fallbackTokens: candidates.fallbackTokens,
          });
        } catch {
          // Skip Spokes whose pairwise profile ID has not been synced on this device yet
        }
      }

      if (spokes.length === 0) {
        useStore.getState().pushStatus(
          t(
            "spoke_relink_sync_required",
            "Open the target Spoke workspace once while signed in so its isolated profile UUID can be synced before exporting a Relink Token."
          ),
          "warning"
        );
        return false;
      }

      const envelope = await sealOfflineRecoveryVault(
        {
          kind: "spoke_relink_backup",
          generatedAt: new Date().toISOString(),
          hubSystemId: session.user.id,
          spokes,
        },
        cleanPass
      );
      downloadEncryptedVaultFile(
        envelope,
        `sanctuary-spoke-relink-${new Date().toISOString().slice(0, 10)}`
      );
      useStore.getState().pushStatus(
        t(
          "spoke_relink_encrypted_vault_exported",
          "Exported AES-256-GCM encrypted Spoke Relink Vault (.sanctuary.vault.json)."
        ),
        "success"
      );
      return true;
    } catch (err: any) {
      useStore.getState().pushStatus(
        err?.message || t("spoke_relink_token_copy_fail", "Failed to generate Spoke Relink Token."),
        "error"
      );
      return false;
    }
  };

  const handleClaimLegacySpokeProfile = async (candidateTokensOverride?: string[]) => {
    if (!session?.user?.id || claimingRelink) return;
    const rawCandidates =
      Array.isArray(candidateTokensOverride) && candidateTokensOverride.length > 0
        ? candidateTokensOverride
        : [relinkTokenInput];
    const parsedCandidates = rawCandidates
      .map((tok) => parseSpokeRelinkToken(tok))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (parsedCandidates.length === 0) {
      useStore.getState().pushStatus(
        t("auth_relink_token_invalid", "Invalid Spoke Relink Token format. Expected SRK1.<uuid>.<secret>."),
        "warning"
      );
      return;
    }
    setClaimingRelink(true);
    try {
      const authClient = getActiveAuthClient();
      let lastError: any = null;
      let claimData: any = null;
      for (const parsed of parsedCandidates) {
        const { data, error } = await authClient.rpc("claim_severed_spoke_profile", {
          p_legacy_uuid: parsed.legacyUuid,
          p_claim_secret: parsed.claimSecret,
        });
        if (!error) {
          claimData = data;
          lastError = null;
          break;
        }
        lastError = error;
      }
      if (lastError) throw lastError;
      if (claimData?.role) {
        useStore.getState().setUserRole(String(claimData.role));
      }
      setRelinkTokenInput("");
      useStore.getState().pushStatus(
        t(
          "spoke_relink_claim_success",
          "Legacy Spoke profile, {Mason} studio, and {Blueprints} cryptographically relinked!"
        ),
        "success"
      );
    } catch (err: any) {
      useStore.getState().pushStatus(
        err?.message || t("spoke_relink_claim_fail", "Failed to verify Spoke Relink Token."),
        "error"
      );
    } finally {
      setClaimingRelink(false);
    }
  };

  const handleExportAccountJson = async () => {
    if (!session?.user?.id || exportingAccountJson) return;
    setExportingAccountJson(true);
    try {
      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        body: {
          action: "export_citizen_account_json",
          payload: {},
        },
      });
      if (error || data?.error) {
        throw new Error(error?.message || data?.error || "Export failed");
      }
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sanctuary-account-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      useStore.getState().pushStatus(
        t("auth_account_export_success_toast", "Zero-PII account metadata exported to JSON."),
        "success"
      );
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setExportingAccountJson(false);
    }
  };

  const handleShredAccount = async () => {
    if (!session?.user?.id || shreddingAccount) return;
    if (deleteConfirmInput.trim().toUpperCase() !== "DELETE MY ACCOUNT") {
      useStore.getState().pushStatus(
        t(
          "auth_delete_account_phrase_err",
          'Please type "DELETE MY ACCOUNT" to confirm irreversible account erasure.'
        ),
        "warning"
      );
      return;
    }
    setShreddingAccount(true);
    try {
      if (passkeys.length > 0 && !isPasskeyVerified) {
        const { error: stepUpErr } = await authenticateFidoPasskey(passkeys[0]?.id);
        if (stepUpErr) {
          throw new Error(formatPasskeyError(stepUpErr.message));
        }
      }
      const uid = session.user.id;
      const stagingTokens = await collectAllCitizenStagingTokens(uid, session.user.email);
      const pushEndpoint = getLocalPushEndpoint();

      const { data, error } = await supabaseAuth.functions.invoke("game-gateway", {
        body: {
          action: "shred_citizen_identity",
          payload: {
            confirm_phrase: "DELETE MY ACCOUNT",
            staging_tokens: stagingTokens,
            push_endpoint: pushEndpoint,
            delete_public_blueprints: true,
          },
        },
      });
      if (error || data?.error) {
        throw new Error(error?.message || data?.error || "Account erasure failed");
      }

      clearLocalStagingSecrets();
      try {
        if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          await sub?.unsubscribe();
        }
      } catch {}
      try {
        localStorage.removeItem("sanctuary_pwa_push_endpoint");
        localStorage.removeItem("sanctuary_last_login_handle");
        localStorage.removeItem("sanctuary_blind_donation_vouchers_v1");
        sessionStorage.clear();
      } catch {}

      await supabase.auth.signOut().catch(() => {});
      useStore.getState().setSession(null);
      setDeleteConfirmInput("");
      handleClosePanel();
      useStore.getState().pushStatus(
        t(
          "auth_delete_account_success_toast",
          "Account and federated Spoke traces permanently shredded. Local {Vault} files remain untouched."
        ),
        "success"
      );
    } catch (err: any) {
      useStore.getState().pushStatus(err?.message || String(err), "error");
    } finally {
      setShreddingAccount(false);
    }
  };

  const passkeyCardSubtitle =
    isElevatedRole && passkeys.length === 0
      ? t("auth_passkey_required_card_sub", "Action Required: FIDO2 Passkey Needed for Role")
      : factors.length > 0
        ? t("auth_passkey_active_summary", "Active Passkeys: {0} • 2FA Apps: {1}")
          .replace("{0}", String(passkeys.length))
          .replace("{1}", String(totpFactors.length))
        : t("auth_passkey_2fa_subtitle", "Manage FIDO2 Passkeys and Authenticator Apps");

  const activeTabFactors = mfaEnrollTab === "passkey" ? passkeys : totpFactors;
  const isPasskeyFormOpen = showAddPasskeyForm || passkeys.length === 0;
  const passkeyActionNeeded = Boolean(session?.user?.id && isElevatedRole && passkeys.length === 0);

  return (
    <>
      <div className="flex flex-col gap-12 w-full pb-32">
        <TabContainer title={t("settings_auth_title", "Identity & Security")} icon={t("icon_lock", "lock")}>
          <SettingsGrid>
            {(!session?.user?.id || passkeyActionNeeded) && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={
                  passkeyActionNeeded
                    ? t("icon_passkey", "passkey")
                    : t("icon_verified_user", "verified_user")
                }
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t("icon_shield", "shield")}
                badgeLabel={
                  !session?.user?.id
                    ? t("auto_guest_mode_active_45", "Guest Mode Active")
                    : t("status_action_required", "Action Required")
                }
                overline={t("settings_identity_guide_overline", "Sovereign Account Security")}
                title={
                  passkeyActionNeeded
                    ? t("auth_passkey_required_card_sub", "Action Required: FIDO2 Passkey Needed for Role")
                    : t("settings_identity_guide_title", "Blinded Identity & Passkey Protection")
                }
                description={t(
                  "settings_identity_guide_desc",
                  "Your account supports client-side 600k-iteration PBKDF2 Blinded Email Aliases, FIDO2 Hardware/Phone Passkeys, and cryptographic Spoke Relink Tokens—syncing across rigs without exposing personal identifiers."
                )}
                actionLabel={
                  !session?.user?.id
                    ? t("btn_sign_in", "Sign In")
                    : t("auth_passkey_2fa_title", "Passkeys & Two-Factor Auth (2FA)")
                }
                actionIcon={
                  !session?.user?.id
                    ? t("icon_login", "login")
                    : t("icon_passkey", "passkey")
                }
                actionVariant="warning"
                onAction={
                  !session?.user?.id
                    ? () => openSanctuaryLogin()
                    : () => {
                        resetSecurityInputs();
                        setHasSecurityPanelMounted(true);
                        setActivePanel("2fa");
                      }
                }
              />
            )}

            {session?.user?.id && (
              <>
                <UniversalCard
                  title={t("auth_user_id", "System ID")}
                  subtitle={t("auth_user_id_desc", "Your permanent system identifier on the Sanctuary Network.")}
                  onClick={() => {
                    resetSecurityInputs();
                    setHasSecurityPanelMounted(true);
                    setActivePanel("system_id");
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_badge", "badge")}
                      tone="accent"
                      rows={[
                        {
                          label: t("identity", "Identity"),
                          value: `${String(session.user.id).slice(0, 8)}…`,
                          mono: true,
                          tone: "accent",
                        },
                        {
                          label: t("bridge", "Migration"),
                          value: t("settings_relink_ready_chip", "Spoke Relink"),
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone="accent"
                      statusIcon={t("icon_fingerprint", "fingerprint")}
                      statusLabel={t("settings_zero_pii_badge", "Zero-PII")}
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("auth_user_id", "System ID")}
                      onActionClick={() => {
                        resetSecurityInputs();
                        setHasSecurityPanelMounted(true);
                        setActivePanel("system_id");
                      }}
                    />
                  }
                />

                <UniversalCard
                  title={t("auth_email", "Update Email")}
                  subtitle={t(
                    "auth_email_card_clean_desc",
                    "Update your login address or shred your personal email into a client-side PBKDF2 Blinded Email Alias."
                  )}
                  isActive={Boolean(isCurrentEmailBlinded)}
                  onClick={() => {
                    resetSecurityInputs();
                    setHasSecurityPanelMounted(true);
                    setActivePanel("email");
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={
                        isCurrentEmailBlinded
                          ? t("icon_visibility_off", "visibility_off")
                          : t("icon_mail", "mail")
                      }
                      tone={isCurrentEmailBlinded ? "success" : "accent"}
                      rows={[
                        {
                          label: t("email", "Address"),
                          value: session?.user?.email
                            ? maskEmailAddress(session.user.email)
                            : t("path_not_set", "Not Set"),
                          mono: true,
                          tone: isCurrentEmailBlinded ? "success" : "accent",
                        },
                        {
                          label: t("privacy", "Privacy"),
                          value: isCurrentEmailBlinded
                            ? t("auth_blind_email_badge", "Blinded Email Alias")
                            : t("verified", "Verified"),
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone={isCurrentEmailBlinded ? "success" : "accent"}
                      statusIcon={
                        isCurrentEmailBlinded
                          ? t("icon_visibility_off", "visibility_off")
                          : t("icon_mail", "mail")
                      }
                      statusLabel={
                        isCurrentEmailBlinded
                          ? t("auth_blind_short", "Blinded")
                          : t("verified", "Verified")
                      }
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("auth_email", "Update Email")}
                      onActionClick={() => {
                        resetSecurityInputs();
                        setHasSecurityPanelMounted(true);
                        setActivePanel("email");
                      }}
                    />
                  }
                />

                <UniversalCard
                  title={t("auth_password", "Update Password")}
                  subtitle={t(
                    "auth_password_card_clean_desc",
                    "Rotate your account password or generate a high-entropy 256-bit Sovereign Recovery Key."
                  )}
                  onClick={() => {
                    resetSecurityInputs();
                    setHasSecurityPanelMounted(true);
                    setActivePanel("password");
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_key", "key")}
                      tone="accent"
                      rows={[
                        {
                          label: t("encryption", "Key Derivation"),
                          value: t("auth_pbkdf2_short", "PBKDF2"),
                          tone: "accent",
                        },
                        {
                          label: t("rounds", "Work Factor"),
                          value: t("auth_zk_password_badge", "600k PBKDF2 + Bcrypt"),
                          mono: true,
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone="accent"
                      statusIcon={t("icon_enhanced_encryption", "enhanced_encryption")}
                      statusLabel={t("auth_pbkdf2_short", "PBKDF2")}
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("auth_password", "Update Password")}
                      onActionClick={() => {
                        resetSecurityInputs();
                        setHasSecurityPanelMounted(true);
                        setActivePanel("password");
                      }}
                    />
                  }
                />

                <UniversalCard
                  title={t("auth_passkey_2fa_title", "Passkeys & Two-Factor Auth (2FA)")}
                  subtitle={passkeyCardSubtitle}
                  isActive={passkeys.length > 0 || totpFactors.length > 0}
                  statusColor={passkeyActionNeeded ? "warning" : undefined}
                  onClick={() => {
                    resetSecurityInputs();
                    setHasSecurityPanelMounted(true);
                    setActivePanel("2fa");
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={
                        passkeys.length > 0
                          ? t("icon_passkey", "passkey")
                          : t("icon_gpp_good", "gpp_good")
                      }
                      tone={
                        passkeyActionNeeded
                          ? "warning"
                          : passkeys.length > 0 || totpFactors.length > 0
                            ? "success"
                            : "neutral"
                      }
                      tileValue={`${passkeys.length + totpFactors.length}`}
                      rows={[
                        {
                          label: t("auth_passkey_fido2_short", "FIDO2"),
                          value: `${passkeys.length}`,
                          mono: true,
                          tone: passkeys.length > 0 ? "success" : "neutral",
                        },
                        {
                          label: t("auth_totp_2fa_short", "TOTP 2FA"),
                          value: `${totpFactors.length}`,
                          mono: true,
                          tone: totpFactors.length > 0 ? "success" : "neutral",
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone={
                        passkeyActionNeeded
                          ? "warning"
                          : passkeys.length > 0 || totpFactors.length > 0
                            ? "success"
                            : "neutral"
                      }
                      statusIcon={
                        passkeyActionNeeded
                          ? t("icon_warning", "warning")
                          : t("icon_passkey", "passkey")
                      }
                      statusLabel={
                        passkeyActionNeeded
                          ? t("status_action_required", "Action Required")
                          : `${passkeys.length + totpFactors.length} ${t("active", "Active")}`
                      }
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("auth_passkey_2fa_title", "Passkeys & Two-Factor Auth (2FA)")}
                      onActionClick={() => {
                        resetSecurityInputs();
                        setHasSecurityPanelMounted(true);
                        setActivePanel("2fa");
                      }}
                    />
                  }
                />

                {Boolean(
                  !isLocalSandbox &&
                    activeWorkspaceId &&
                    activeWorkspaceId !== "default_workspace"
                ) &&
                  (() => {
                    const latestStaffApp =
                      myStaffAppState?.my_applications?.find(
                        (a) => a.status !== "withdrawn"
                      ) || null;
                    const isPendingApp = latestStaffApp?.status === "pending";
                    const isApprovedApp = latestStaffApp?.status === "approved";
                    const isRejectedApp = latestStaffApp?.status === "rejected";
                    const normalizedRole = String(userRole || "citizen")
                      .trim()
                      .toLowerCase();
                    const normalizedOsRole = String(osRole || "")
                      .trim()
                      .toLowerCase();
                    const hasOutrankingClearance =
                      normalizedRole === "oversight" ||
                      normalizedRole === "wayfinder" ||
                      normalizedRole === "keeper" ||
                      normalizedRole === "admin" ||
                      normalizedOsRole === "keeper" ||
                      normalizedOsRole === "admin";
                    const anyOpen = Boolean(
                      (myStaffAppState?.accepting_architect_applications ?? true) ||
                        myStaffAppState?.accepting_oversight_applications
                    );
                    const tone: "success" | "warning" | "accent" | "neutral" =
                      hasOutrankingClearance || isApprovedApp
                        ? "success"
                        : isPendingApp || isRejectedApp
                          ? "warning"
                          : anyOpen
                            ? "accent"
                            : "neutral";
                    return (
                      <UniversalCard
                        onClick={() => setIsStaffAppDrawerOpen(true)}
                        title={t(
                          "settings_spoke_clearances_card_title",
                          "Spoke Clearances & Staff Applications"
                        )}
                        subtitle={t(
                          "settings_spoke_clearances_card_desc",
                          "Inspect your workspace clearance tier, track Zero-PII Architect or Oversight applications, or apply when recruiting is open."
                        )}
                        isActive={Boolean(
                          isPendingApp || isApprovedApp || hasOutrankingClearance
                        )}
                        customIcon={
                          <SettingsTelemetryBanner
                            icon={t("icon_admin_panel_settings", "admin_panel_settings")}
                            tone={tone}
                            rows={[
                              {
                                label: t("identities_role_label", "Assigned Role"),
                                value: String(userRole || "citizen").toUpperCase(),
                                tone: "accent",
                              },
                              {
                                label: t("identity_section_applications", "Applications"),
                                value: hasOutrankingClearance
                                  ? t("staff_clearance_active", "Clearance Active")
                                  : isPendingApp
                                    ? `${String(latestStaffApp?.target_role || "").toUpperCase()} (${t("pending", "Pending")})`
                                    : isRejectedApp
                                      ? t("mason_app_status_feedback", "Feedback Ready")
                                      : anyOpen
                                        ? t("staff_recruiting_open", "Recruiting Open")
                                        : t("staff_recruiting_closed", "Invite-Only"),
                                tone,
                              },
                            ]}
                          />
                        }
                        imageOverlay={
                          <SettingsBannerOverlay
                            tone={tone}
                            statusIcon={t("icon_verified_user", "verified_user")}
                            statusLabel={
                              hasOutrankingClearance
                                ? t("staff_clearance_active", "Clearance Active")
                                : isPendingApp
                                  ? t("pending", "Pending")
                                  : anyOpen
                                    ? t("staff_recruiting_open", "Recruiting Open")
                                    : t("staff_recruiting_closed", "Invite-Only")
                            }
                            actionIcon={t("icon_open_in_new", "open_in_new")}
                            actionTooltip={t(
                              "settings_spoke_clearances_card_title",
                              "Spoke Clearances & Staff Applications"
                            )}
                            onActionClick={() => setIsStaffAppDrawerOpen(true)}
                          />
                        }
                      />
                    );
                  })()}

                <UniversalCard
                  title={t("auth_delete_account_card_title", "{Delete} Sanctuary Account")}
                  subtitle={t(
                    "auth_delete_account_card_sub",
                    "Export your Zero-PII network record or permanently shred your Hub identity, E2EE staging queues, and federated Spoke profiles."
                  )}
                  statusColor="danger"
                  onClick={() => {
                    resetSecurityInputs();
                    setDeleteConfirmInput("");
                    setHasSecurityPanelMounted(true);
                    setActivePanel("delete_account");
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_person_remove", "person_remove")}
                      tone="danger"
                      rows={[
                        {
                          label: t("scope", "Scope"),
                          value: t("auth_delete_scope_val", "Hub + All Spokes"),
                          tone: "danger",
                        },
                        {
                          label: t("term_vault", "Local {Vault}"),
                          value: t("auth_delete_local_untouched", "Untouched"),
                          tone: "success",
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone="danger"
                      statusIcon={t("icon_delete_forever", "delete_forever")}
                      statusLabel={t("auth_self_service_erasure_chip", "Self-Service Erasure")}
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("auth_delete_account_card_title", "{Delete} Sanctuary Account")}
                      onActionClick={() => {
                        resetSecurityInputs();
                        setDeleteConfirmInput("");
                        setHasSecurityPanelMounted(true);
                        setActivePanel("delete_account");
                      }}
                    />
                  }
                />
              </>
            )}
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 2: Network & Privacy */}
        <TabContainer
          title={t("prefs_section_privacy", "Network & Privacy")}
          icon={t("icon_security", "security")}
        >
          <SettingsGrid>
            {localOnly && (
              <LiquidGlassAlertCard
                isAlertCard={true}
                tintedBorder={true}
                icon={t("icon_wifi_off", "wifi_off")}
                accentVar="var(--warning)"
                iconColorClass="text-[var(--warning)]"
                badgeIcon={t("icon_cloud_off", "cloud_off")}
                badgeLabel={t("offline", "Offline")}
                overline={t("settings_privacy_guide_overline", "Zero-Knowledge Architecture")}
                title={t("settings_offline_mode_active", "Strict Air-Gapped Offline Mode Active")}
                description={t(
                  "settings_privacy_guide_desc",
                  "All cross-device Rig Beams, Supporter perks, and Notification states are encrypted locally with AES-256-GCM behind blind SHA-256 tokens before touching the network. Enable Local Network Only at any time to sever all cloud traffic."
                )}
                actionLabel={t("settings_reconnect_network", "Reconnect Cloud Network")}
                actionIcon={t("icon_wifi", "wifi")}
                actionVariant="warning"
                onAction={toggleLocalOnly}
              />
            )}

            <UniversalCard
              title={t("local_only", "Local Network Only")}
              subtitle={t(
                "local_only_clean_desc",
                "Severs all external cloud uploads and downloads to run Sanctuary OS inside a strict local offline airgap."
              )}
              isActive={Boolean(localOnly)}
              statusColor={localOnly ? "warning" : undefined}
              onClick={toggleLocalOnly}
              customIcon={
                <SettingsTelemetryBanner
                  icon={localOnly ? t("icon_wifi_off", "wifi_off") : t("icon_verified_user", "verified_user")}
                  tone={localOnly ? "warning" : "success"}
                  tileValue={localOnly ? t("on", "ON") : t("off", "OFF")}
                  rows={[
                    {
                      label: t("network", "Network"),
                      value: localOnly ? t("offline", "Offline") : t("settings_zero_pii_badge", "Zero-PII"),
                      tone: localOnly ? "warning" : "success",
                    },
                    {
                      label: t("mode", "Airgap"),
                      value: localOnly ? t("enabled", "Enabled") : t("disabled", "Disabled"),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={localOnly ? "warning" : "success"}
                  statusIcon={
                    localOnly ? t("icon_cloud_off", "cloud_off") : t("icon_verified_user", "verified_user")
                  }
                  statusLabel={
                    localOnly ? t("offline", "Offline") : t("settings_zero_pii_badge", "Zero-PII")
                  }
                  toggleChecked={Boolean(localOnly)}
                />
              }
            />

            <div className="relative group/malware flex">
              <UniversalCard
                className="w-full"
                title={t("malware_share_title", "Share Malware Reports")}
                subtitle={t(
                  "malware_share_clean_desc",
                  "Submits anonymous, metadata-only quarantine file hashes to Sanctuary Threat Defense without uploading personal paths."
                )}
                isActive={Boolean(shareMalwareReports && !isBanned && !localOnly)}
                onClick={() => {
                  if (isBanned || localOnly) return;
                  const val = !shareMalwareReports;
                  setShareMalwareReports(val);
                  localStorage.setItem("sanctuary_share_malware_reports", val.toString());
                }}
                customIcon={
                  <SettingsTelemetryBanner
                    icon={t("icon_security", "security")}
                    tone={
                      shareMalwareReports && !localOnly && !isBanned ? "success" : "neutral"
                    }
                    tileValue={
                      shareMalwareReports && !localOnly && !isBanned
                        ? t("on", "ON")
                        : t("off", "OFF")
                    }
                    rows={[
                      {
                        label: t("telemetry", "Payload"),
                        value: t("settings_hashes_only_short", "SHA-256 Hashes"),
                      },
                      {
                        label: t("status", "Status"),
                        value:
                          shareMalwareReports && !localOnly && !isBanned
                            ? t("enabled", "Enabled")
                            : t("disabled", "Disabled"),
                        tone:
                          shareMalwareReports && !localOnly && !isBanned
                            ? "success"
                            : "neutral",
                      },
                    ]}
                  />
                }
                imageOverlay={
                  <SettingsBannerOverlay
                    tone={
                      shareMalwareReports && !localOnly && !isBanned ? "success" : "neutral"
                    }
                    statusIcon={
                      shareMalwareReports && !localOnly && !isBanned
                        ? t("icon_shield", "shield")
                        : t("icon_lock", "lock")
                    }
                    statusLabel={
                      shareMalwareReports && !localOnly && !isBanned
                        ? t("enabled", "Enabled")
                        : t("disabled", "Disabled")
                    }
                    toggleChecked={Boolean(shareMalwareReports && !localOnly)}
                    toggleDisabled={Boolean(isBanned || localOnly)}
                  />
                }
              />
              {isBanned && (
                <HoverTooltip
                  title={t("access_denied", "Access Denied")}
                  subtitle={`Communications Ban: ${banReason}`}
                  variant="danger"
                  className="group-hover/malware:flex group-hover/malware:opacity-100"
                />
              )}
            </div>

            <div className="relative group/companion flex">
              <UniversalCard
                className="w-full"
                title={t("companion_sync_title", "Mobile Companion Cloud Sync")}
                subtitle={t(
                  "companion_sync_clean_desc",
                  "Syncs end-to-end encrypted {Vault} and {Blueprint} readiness snapshots with your paired Mobile Companion app."
                )}
                isActive={Boolean(companionSyncEnabled && session && !isBanned && !localOnly)}
                onClick={() => {
                  if (!session || isBanned || localOnly) return;
                  const val = !companionSyncEnabled;
                  setCompanionSyncEnabled(val);
                  localStorage.setItem("sanctuary_cloud_companion_sync", val.toString());
                }}
                customIcon={
                  <SettingsTelemetryBanner
                    icon={t("icon_devices", "devices")}
                    tone={
                      companionSyncEnabled && session && !localOnly && !isBanned
                        ? "success"
                        : "neutral"
                    }
                    tileValue={
                      companionSyncEnabled && session && !localOnly && !isBanned
                        ? t("on", "ON")
                        : t("off", "OFF")
                    }
                    rows={[
                      {
                        label: t("encryption", "Cipher"),
                        value: t("crypto_aes_256_gcm", "AES-256-GCM"),
                        mono: true,
                      },
                      {
                        label: t("status", "Status"),
                        value:
                          companionSyncEnabled && session && !localOnly && !isBanned
                            ? t("enabled", "Enabled")
                            : t("disabled", "Disabled"),
                        tone:
                          companionSyncEnabled && session && !localOnly && !isBanned
                            ? "success"
                            : "neutral",
                      },
                    ]}
                  />
                }
                imageOverlay={
                  <SettingsBannerOverlay
                    tone={
                      companionSyncEnabled && session && !localOnly && !isBanned
                        ? "success"
                        : "neutral"
                    }
                    statusIcon={
                      companionSyncEnabled && session && !localOnly && !isBanned
                        ? t("icon_phonelink_ring", "phonelink_ring")
                        : t("icon_phonelink_off", "phonelink_off")
                    }
                    statusLabel={
                      companionSyncEnabled && session && !localOnly && !isBanned
                        ? t("enabled", "Enabled")
                        : t("disabled", "Disabled")
                    }
                    toggleChecked={Boolean(companionSyncEnabled && session && !localOnly)}
                    toggleDisabled={Boolean(!session || isBanned || localOnly)}
                  />
                }
              />
              {(!session || isBanned) && (
                <HoverTooltip
                  title={t("access_denied", "Access Denied")}
                  subtitle={isBanned ? `Communications Ban: ${banReason}` : t("auto_guest_mode_active_45", "Guest Mode Active")}
                  variant="danger"
                  className="group-hover/companion:flex group-hover/companion:opacity-100"
                />
              )}
            </div>

            <UniversalCard
              className="w-full"
              title={t("privacy_share_lab_reports_title", "Share {Lab} Diagnostic Reports")}
              subtitle={t(
                "privacy_share_lab_reports_desc",
                "Allow PII-scrubbed crash and exception diagnostics from {Lab} to be submitted to help {Masons} fix broken {mods}."
              )}
              isActive={Boolean(shareLabReports && !isBanned && !localOnly)}
              onClick={() => {
                if (isBanned || localOnly) return;
                const val = !shareLabReports;
                setShareLabReports(val);
                localStorage.setItem("sanctuary_share_lab_reports", val.toString());
              }}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t("icon_biotech", "biotech")}
                  tone={shareLabReports && !localOnly && !isBanned ? "success" : "neutral"}
                  tileValue={shareLabReports && !localOnly && !isBanned ? t("on", "ON") : t("off", "OFF")}
                  rows={[
                    {
                      label: t("telemetry", "Payload"),
                      value: t("privacy_pii_scrubbed_short", "PII-Scrubbed"),
                    },
                    {
                      label: t("status", "Status"),
                      value:
                        shareLabReports && !localOnly && !isBanned
                          ? t("enabled", "Enabled")
                          : t("disabled", "Disabled"),
                      tone: shareLabReports && !localOnly && !isBanned ? "success" : "neutral",
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={shareLabReports && !localOnly && !isBanned ? "success" : "neutral"}
                  statusIcon={
                    shareLabReports && !localOnly && !isBanned
                      ? t("icon_biotech", "biotech")
                      : t("icon_lock", "lock")
                  }
                  statusLabel={
                    shareLabReports && !localOnly && !isBanned
                      ? t("enabled", "Enabled")
                      : t("disabled", "Disabled")
                  }
                  toggleChecked={Boolean(shareLabReports && !localOnly && !isBanned)}
                  toggleDisabled={Boolean(isBanned || localOnly)}
                />
              }
            />

            <UniversalCard
              className="w-full"
              title={t("privacy_blueprint_cloud_sync_title", "{Blueprint} Cloud Sync")}
              subtitle={t(
                "privacy_blueprint_cloud_sync_desc",
                "Sync hash-only {Blueprint} manifests across your signed-in devices. Turn off to keep all {Blueprints} strictly on this device."
              )}
              isActive={Boolean(cloudBlueprintSync && session && !localOnly)}
              onClick={() => {
                if (!session || localOnly) return;
                const val = !cloudBlueprintSync;
                setCloudBlueprintSync(val);
                localStorage.setItem("sanctuary_cloud_blueprint_sync", val.toString());
              }}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t("icon_cloud_sync", "cloud_sync")}
                  tone={cloudBlueprintSync && session && !localOnly ? "success" : "neutral"}
                  tileValue={cloudBlueprintSync && session && !localOnly ? t("on", "ON") : t("off", "OFF")}
                  rows={[
                    {
                      label: t("telemetry", "Payload"),
                      value: t("privacy_hash_only_manifests", "Hash Manifests"),
                    },
                    {
                      label: t("status", "Status"),
                      value:
                        cloudBlueprintSync && session && !localOnly
                          ? t("enabled", "Enabled")
                          : t("disabled", "Disabled"),
                      tone: cloudBlueprintSync && session && !localOnly ? "success" : "neutral",
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={cloudBlueprintSync && session && !localOnly ? "success" : "neutral"}
                  statusIcon={
                    cloudBlueprintSync && session && !localOnly
                      ? t("icon_cloud_done", "cloud_done")
                      : t("icon_cloud_off", "cloud_off")
                  }
                  statusLabel={
                    cloudBlueprintSync && session && !localOnly
                      ? t("enabled", "Enabled")
                      : t("disabled", "Disabled")
                  }
                  toggleChecked={Boolean(cloudBlueprintSync && session && !localOnly)}
                  toggleDisabled={Boolean(!session || localOnly)}
                />
              }
            />

            <UniversalCard
              className="w-full"
              title={t("privacy_edge_polling_title", "Background Update & Catalog Sync")}
              subtitle={t(
                "privacy_edge_polling_desc",
                "Poll static edge feeds for {Mod} updates, patch advisories, and safety notices. Disable for manual-only checks."
              )}
              isActive={Boolean(edgeTelemetryPolling && !localOnly)}
              onClick={() => {
                if (localOnly) return;
                const val = !edgeTelemetryPolling;
                setEdgeTelemetryPolling(val);
                localStorage.setItem("sanctuary_edge_polling_enabled", val.toString());
              }}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t("icon_sensors", "sensors")}
                  tone={edgeTelemetryPolling && !localOnly ? "success" : "neutral"}
                  tileValue={edgeTelemetryPolling && !localOnly ? t("on", "ON") : t("off", "OFF")}
                  rows={[
                    {
                      label: t("network", "Network"),
                      value: t("privacy_static_edge_short", "Static Edge"),
                    },
                    {
                      label: t("status", "Status"),
                      value:
                        edgeTelemetryPolling && !localOnly
                          ? t("enabled", "Enabled")
                          : t("disabled", "Disabled"),
                      tone: edgeTelemetryPolling && !localOnly ? "success" : "neutral",
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone={edgeTelemetryPolling && !localOnly ? "success" : "neutral"}
                  statusIcon={
                    edgeTelemetryPolling && !localOnly
                      ? t("icon_sensors", "sensors")
                      : t("icon_sensors_off", "sensors_off")
                  }
                  statusLabel={
                    edgeTelemetryPolling && !localOnly
                      ? t("enabled", "Enabled")
                      : t("disabled", "Disabled")
                  }
                  toggleChecked={Boolean(edgeTelemetryPolling && !localOnly)}
                  toggleDisabled={Boolean(localOnly)}
                />
              }
            />

            {!isDesktop() && <SchemaChannelPreferenceCard />}
          </SettingsGrid>
        </TabContainer>

        {/* SECTION 3: Browser & Controls */}
        <TabContainer
          title={t("settings_browser_controls_section", "Browser & Controls")}
          icon={t("icon_keyboard_command_key", "keyboard_command_key")}
        >
          <SettingsGrid>
            {isDesktop() && (
              <>
                <UniversalCard
                  title={t("settings_use_internal_browser", "Use the Sanctuary Browser")}
                  subtitle={t(
                    "use_internal_browser_clean_desc",
                    "Opens supported {Mod} download pages inside Sanctuary's guided browser, or hands links off to your system default browser."
                  )}
                  isActive={Boolean(useInternalBrowser)}
                  onClick={() => setUseInternalBrowser(!useInternalBrowser)}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_language", "language")}
                      tone={useInternalBrowser ? "success" : "neutral"}
                      tileValue={useInternalBrowser ? t("on", "ON") : t("off", "OFF")}
                      rows={[
                        {
                          label: t("target", "Target"),
                          value: useInternalBrowser
                            ? t("settings_internal_browser_chip", "Sanctuary Browser")
                            : t("settings_system_browser_chip", "Default Browser"),
                          tone: useInternalBrowser ? "success" : "neutral",
                        },
                        {
                          label: t("status", "Status"),
                          value: useInternalBrowser
                            ? t("enabled", "Enabled")
                            : t("disabled", "Disabled"),
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone={useInternalBrowser ? "success" : "neutral"}
                      statusIcon={
                        useInternalBrowser
                          ? t("icon_web", "web")
                          : t("icon_open_in_browser", "open_in_browser")
                      }
                      statusLabel={
                        useInternalBrowser
                          ? t("settings_internal_browser_chip", "Sanctuary Browser")
                          : t("settings_system_browser_chip", "Default Browser")
                      }
                      toggleChecked={Boolean(useInternalBrowser)}
                    />
                  }
                />
                <UniversalCard
                  title={t("settings_proto_capture_card_title", "External {Mod} Manager Links")}
                  subtitle={t(
                    "settings_proto_capture_card_desc",
                    "Choose which external manager URL schemes are intercepted directly by Sanctuary OS."
                  )}
                  isActive={enabledProtocolCount > 0}
                  onClick={() => {
                    setHasProtocolCaptureMounted(true);
                    setIsProtocolCaptureOpen(true);
                  }}
                  customIcon={
                    <SettingsTelemetryBanner
                      icon={t("icon_link", "link")}
                      tone={enabledProtocolCount > 0 ? "success" : "neutral"}
                      tileValue={`${enabledProtocolCount}/3`}
                      rows={[
                        {
                          label: t("protocols", "Schemes"),
                          value: "nxm • ror2mm • curseforge",
                          mono: true,
                        },
                        {
                          label: t("active", "Active"),
                          value: `${enabledProtocolCount} / 3`,
                          mono: true,
                          tone: enabledProtocolCount > 0 ? "success" : "neutral",
                        },
                      ]}
                    />
                  }
                  imageOverlay={
                    <SettingsBannerOverlay
                      tone={enabledProtocolCount > 0 ? "success" : "neutral"}
                      statusIcon={t("icon_link", "link")}
                      statusLabel={`${enabledProtocolCount}/3 ${t("active", "Active")}`}
                      actionIcon={t("icon_open_in_new", "open_in_new")}
                      actionTooltip={t("settings_proto_capture_card_title", "External {Mod} Manager Links")}
                      onActionClick={() => {
                        setHasProtocolCaptureMounted(true);
                        setIsProtocolCaptureOpen(true);
                      }}
                    />
                  }
                />
                <ByoApiKeyBrokerCard />
              </>
            )}

            <UniversalCard
              title={t("cmd_palette_controls_title", "Hotkeys & Controller Mapping")}
              subtitle={t(
                "cmd_palette_controls_sub",
                "Customize Keyboard Shortcuts & Gamepad / Steam Deck Input Bindings"
              )}
              onClick={() => {
                window.dispatchEvent(
                  new CustomEvent("sanctuary-open-command-palette", {
                    detail: { openControls: true },
                  })
                );
              }}
              customIcon={
                <SettingsTelemetryBanner
                  icon={t("icon_sports_esports", "sports_esports")}
                  tone="accent"
                  rows={[
                    {
                      label: t("input", "Input"),
                      value: t("settings_keybinds_chip", "Keyboard & Gamepad"),
                      tone: "accent",
                    },
                    {
                      label: t("scope", "Scope"),
                      value: t("os_label", "Core OS"),
                    },
                  ]}
                />
              }
              imageOverlay={
                <SettingsBannerOverlay
                  tone="accent"
                  statusIcon={t("icon_keyboard_command_key", "keyboard_command_key")}
                  statusLabel={t("settings_keybinds_chip", "Keyboard & Gamepad")}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionTooltip={t("cmd_palette_controls_title", "Hotkeys & Controller Mapping")}
                  onActionClick={() => {
                    window.dispatchEvent(
                      new CustomEvent("sanctuary-open-command-palette", {
                        detail: { openControls: true },
                      })
                    );
                  }}
                />
              }
            />
          </SettingsGrid>
        </TabContainer>
      </div>

      {/* EMAIL / PASSWORD / PASSKEYS SIDEPANEL */}
      {(hasSecurityPanelMounted || activePanel !== null) && (
        <CoreSecuritySidePanels
          t={t}
          session={session}
          emailInput={emailInput}
          setEmailInput={setEmailInput}
          blindEmailOnSave={blindEmailOnSave}
          setBlindEmailOnSave={setBlindEmailOnSave}
          currentPasswordInput={currentPasswordInput}
          setCurrentPasswordInput={setCurrentPasswordInput}
          passwordInput={passwordInput}
          setPasswordInput={setPasswordInput}
          confirmPasswordInput={confirmPasswordInput}
          setConfirmPasswordInput={setConfirmPasswordInput}
          pendingUnenrollFactorId={pendingUnenrollFactorId}
          setPendingUnenrollFactorId={setPendingUnenrollFactorId}
          authLoading={authLoading}
          relinkTokenInput={relinkTokenInput}
          setRelinkTokenInput={setRelinkTokenInput}
          claimingRelink={claimingRelink}
          activePanel={activePanel}
          factors={factors}
          passkeys={passkeys}
          totpFactors={totpFactors}
          loading2FA={loading2FA}
          mfaEnrollTab={mfaEnrollTab}
          setMfaEnrollTab={setMfaEnrollTab}
          setShowAddPasskeyForm={setShowAddPasskeyForm}
          qrCode={qrCode}
          totpSecret={totpSecret}
          verifyCode={verifyCode}
          setVerifyCode={setVerifyCode}
          enrollError={enrollError}
          enrolling={enrolling}
          passkeyNameInput={passkeyNameInput}
          setPasskeyNameInput={setPasskeyNameInput}
          enrollPasswordInput={enrollPasswordInput}
          setEnrollPasswordInput={setEnrollPasswordInput}
          registeringPasskey={registeringPasskey}
          verifyingStepUp={verifyingStepUp}
          passkeyError={passkeyError}
          setPasskeyError={setPasskeyError}
          citizenPolicy={citizenPolicy}
          savingPolicy={savingPolicy}
          isElevatedRole={isElevatedRole}
          requiresPasskeyStepUp={requiresPasskeyStepUp}
          isCurrentEmailBlinded={isCurrentEmailBlinded}
          blindEmailPreview={blindEmailPreview}
          generatedKeyPreview={generatedKeyPreview}
          setGeneratedKeyPreview={setGeneratedKeyPreview}
          handleClosePanel={handleClosePanel}
          loadFactors={loadFactors}
          handlePasskeyStepUp={handlePasskeyStepUp}
          handleRegisterPasskey={handleRegisterPasskey}
          startEnrollment={startEnrollment}
          cancelEnrollment={cancelEnrollment}
          verifyEnrollment={verifyEnrollment}
          confirmUnenrollFactor={confirmUnenrollFactor}
          handleToggleCitizenPolicy={handleToggleCitizenPolicy}
          handleGenerateSovereignKey={handleGenerateSovereignKey}
          updateAuth={updateAuth}
          handleCopySystemId={handleCopySystemId}
          handleCopyRelinkToken={handleCopyRelinkToken}
          handleExportRelinkBackup={handleExportRelinkBackup}
          handleClaimLegacySpokeProfile={handleClaimLegacySpokeProfile}
          deleteConfirmInput={deleteConfirmInput}
          setDeleteConfirmInput={setDeleteConfirmInput}
          shreddingAccount={shreddingAccount}
          exportingAccountJson={exportingAccountJson}
          handleShredAccount={handleShredAccount}
          handleExportAccountJson={handleExportAccountJson}
          activeTabFactors={activeTabFactors}
          isPasskeyFormOpen={isPasskeyFormOpen}
        />
      )}

      {/* EXTERNAL MOD MANAGER LINKS DRAWER */}
      {(hasProtocolCaptureMounted || isProtocolCaptureOpen) && (
        <SidePanel
          isOpen={isProtocolCaptureOpen}
          onClose={() => setIsProtocolCaptureOpen(false)}
          title={t("settings_proto_capture_card_title", "External {Mod} Manager Links")}
          subtitle={t(
            "settings_proto_capture_card_desc",
            "Choose which external manager URL schemes are intercepted directly by Sanctuary OS."
          )}
          icon={t("icon_link", "link")}
          iconColorClass="theme-text-accent"
          widthClass="w-[90vw] md:w-[660px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t("settings_proto_capture_btn", "Configure Link Handlers")}
              icon={t("icon_tune", "tune")}
              count={`${enabledProtocolCount}/3`}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {(
                  [
                    {
                      key: "nxm" as const,
                      scheme: "nxm://",
                      title: t("settings_proto_nxm_title", "Capture nxm:// Manager Links"),
                      subtitle: t(
                        "settings_proto_nxm_desc",
                        "Opt in to intercept external nxm:// {Mod} manager links directly in Sanctuary OS instead of leaving them unassigned."
                      ),
                    },
                    {
                      key: "ror2mm" as const,
                      scheme: "ror2mm://",
                      title: t("settings_proto_ror2mm_title", "Capture ror2mm:// Manager Links"),
                      subtitle: t(
                        "settings_proto_ror2mm_desc",
                        "Opt in to intercept ror2mm:// package install links directly into your Sanctuary {Vault}."
                      ),
                    },
                    {
                      key: "curseforge" as const,
                      scheme: "curseforge://",
                      title: t("settings_proto_curseforge_title", "Capture curseforge:// Manager Links"),
                      subtitle: t(
                        "settings_proto_curseforge_desc",
                        "Opt in to route curseforge:// manager links cleanly into Sanctuary Guided Browser."
                      ),
                    },
                  ] as const
                ).map((item) => {
                  const isActive = Boolean(protocolPrefs[item.key]);
                  return (
                    <UniversalCard
                      key={item.key}
                      layout="vertical-compact"
                      isActive={isActive}
                      className={savingProtocolPrefs ? "opacity-60 pointer-events-none" : ""}
                      onClick={() => void handleToggleProtocolPref(item.key)}
                      title={item.title}
                      subtitle={item.subtitle}
                      customIcon={
                        <SettingsTelemetryBanner
                          compact={true}
                          icon={t("icon_link", "link")}
                          tone={isActive ? "success" : "neutral"}
                          tileValue={isActive ? t("on", "ON") : t("off", "OFF")}
                          rows={[
                            {
                              label: t("protocol", "Scheme"),
                              value: item.scheme,
                              mono: true,
                              tone: isActive ? "success" : "neutral",
                            },
                            {
                              label: t("status", "Status"),
                              value: isActive
                                ? t("enabled", "Enabled")
                                : t("disabled", "Disabled"),
                            },
                          ]}
                        />
                      }
                      imageOverlay={
                        <SettingsBannerOverlay
                          tone={isActive ? "success" : "neutral"}
                          statusIcon={t("icon_link", "link")}
                          statusLabel={item.scheme}
                          toggleChecked={isActive}
                        />
                      }
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}

      <SpokeStaffApplicationSidePanel
        isOpen={isStaffAppDrawerOpen}
        onClose={() => setIsStaffAppDrawerOpen(false)}
      />
    </>
  );
}
