import { useMemo, useRef, useState } from "react";
import { useStore } from "../../store";
import {
  getActiveExternalWorkspace,
  isStandaloneFork,
  isStandaloneOrExternalActive,
  RESOLVED_SANCTUARY_CONFIG,
} from "../../supabase";
import {
  extractSpokeRelinkHost,
  normalizeSpokeRelinkScope,
  readSpokeRelinkLedger,
} from "../../utils/stagingCrypto";
import {
  copySensitiveSecretWithAutoScrub,
  MIN_OFFLINE_VAULT_PASSPHRASE_LEN,
  unsealOfflineRecoveryVault,
  type SpokeRelinkOfflineVaultPayload,
  type SpokeRelinkVaultItem,
} from "../../utils/offlineRecoveryVault";
import {
  SidePanelTitleInput,
  UniversalGroup,
} from "../../components/universal/UniversalLayout";
import {
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  ActionButton,
  DashboardStatTile,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import {
  SettingsBannerOverlay,
  SettingsPickerCard,
  SettingsTelemetryBanner,
} from "../shared";
import {
  isNativeLocalPasskeySupported,
  maskEmailAddress,
  sanitizeFactorFriendlyName,
} from "../../utils/passkeyUtils";
import {
  CompanionPasskeyHandshakeRequester,
} from "../../components/ElevatedPasskeyGate";

export function CoreSecuritySidePanels({
  t,
  session,
  emailInput,
  setEmailInput,
  blindEmailOnSave,
  setBlindEmailOnSave,
  currentPasswordInput,
  setCurrentPasswordInput,
  passwordInput,
  setPasswordInput,
  confirmPasswordInput,
  setConfirmPasswordInput,
  pendingUnenrollFactorId,
  setPendingUnenrollFactorId,
  authLoading,
  relinkTokenInput,
  setRelinkTokenInput,
  claimingRelink,
  activePanel,
  factors,
  passkeys,
  totpFactors,
  loading2FA,
  mfaEnrollTab,
  setMfaEnrollTab,
  setShowAddPasskeyForm,
  qrCode,
  totpSecret,
  verifyCode,
  setVerifyCode,
  enrollError,
  enrolling,
  passkeyNameInput,
  setPasskeyNameInput,
  enrollPasswordInput,
  setEnrollPasswordInput,
  registeringPasskey,
  verifyingStepUp,
  passkeyError,
  setPasskeyError,
  citizenPolicy,
  savingPolicy,
  isElevatedRole,
  requiresPasskeyStepUp,
  isCurrentEmailBlinded,
  blindEmailPreview,
  generatedKeyPreview,
  setGeneratedKeyPreview,
  handleClosePanel,
  loadFactors,
  handlePasskeyStepUp,
  handleRegisterPasskey,
  startEnrollment,
  cancelEnrollment,
  verifyEnrollment,
  confirmUnenrollFactor,
  handleToggleCitizenPolicy,
  handleGenerateSovereignKey,
  updateAuth,
  handleCopySystemId,
  handleCopyRelinkToken,
  handleExportRelinkBackup,
  handleClaimLegacySpokeProfile,
  deleteConfirmInput,
  setDeleteConfirmInput,
  shreddingAccount,
  exportingAccountJson,
  handleShredAccount,
  handleExportAccountJson,
  activeTabFactors,
  isPasskeyFormOpen,
}: any) {
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const [manualSpokeScopeInput, setManualSpokeScopeInput] = useState("");
  const [showVaultExportBox, setShowVaultExportBox] = useState(false);
  const [vaultExportPassphrase, setVaultExportPassphrase] = useState("");
  const [vaultExportConfirm, setVaultExportConfirm] = useState("");
  const [sealingVaultExport, setSealingVaultExport] = useState(false);

  const claimVaultFileRef = useRef<HTMLInputElement | null>(null);
  const [pendingVaultEnvelopeText, setPendingVaultEnvelopeText] = useState("");
  const [pendingVaultFileName, setPendingVaultFileName] = useState("");
  const [claimVaultPassphrase, setClaimVaultPassphrase] = useState("");
  const [unsealingClaimVault, setUnsealingClaimVault] = useState(false);
  const [unlockedVaultSpokes, setUnlockedVaultSpokes] = useState<SpokeRelinkVaultItem[]>([]);

  const relinkSpokeEntries = useMemo(() => {
    if (!session?.user?.id) return [];
    const byScope = new Map<
      string,
      {
        scope: string;
        host: string;
        label: string;
        workspaceId?: string;
        isActive: boolean;
        isArchived: boolean;
      }
    >();

    const liveWorkspaces = Array.isArray(workspaces) ? workspaces : [];
    const activeWsLower = String(activeWorkspaceId || "").trim().toLowerCase();

    for (const ws of liveWorkspaces) {
      const wsId = String(ws?.id || "").trim();
      const rawUrl = String(ws?.supabase_url || "").trim();
      // Skip placeholder/sandbox test entries without a real HTTPS Spoke endpoint
      if (!wsId || wsId === "default_workspace" || !/^https?:\/\//i.test(rawUrl)) continue;
      const scope = normalizeSpokeRelinkScope(rawUrl);
      if (!scope) continue;
      const host = extractSpokeRelinkHost(scope);
      const isActive = wsId.toLowerCase() === activeWsLower;
      byScope.set(scope, {
        scope,
        host,
        label: String(ws?.name || wsId),
        workspaceId: wsId,
        isActive,
        isArchived: false,
      });
    }

    const ledgerEntries = readSpokeRelinkLedger(session.user.id);
    for (const item of ledgerEntries) {
      if (!item.scope || !/^https?:\/\//i.test(item.scope) || byScope.has(item.scope)) continue;
      byScope.set(item.scope, {
        scope: item.scope,
        host: item.host || extractSpokeRelinkHost(item.scope),
        label: item.label || item.host || item.workspaceId || item.scope,
        workspaceId: item.workspaceId,
        isActive: false,
        isArchived: true,
      });
    }

    return Array.from(byScope.values()).sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (a.isArchived !== b.isArchived) return a.isArchived ? 1 : -1;
      return a.label.localeCompare(b.label);
    });
  }, [session?.user?.id, workspaces, activeWorkspaceId, activePanel]);

  return (
    <>
      <SidePanel
        isOpen={activePanel === "email"}
        onClose={handleClosePanel}
        title={t("auth_email", "Update Email")}
        subtitle={t(
          "auth_email_update_desc",
          "Update the email address associated with your Sanctuary account."
        )}
        icon={t("icon_mail", "mail")}
        iconColorClass="theme-text-accent"
        widthClass="w-[90vw] md:w-[680px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <UniversalGroup
            title={t("auth_email_privacy_mode_group", "Email Privacy Mode")}
            icon={t("icon_shield", "shield")}
            headerAction={
              <span className={`${VAULT_CHIP_CLASS} font-mono no-text-case`}>
                <span
                  className={`material-symbols-outlined !text-[12px] ${
                    isCurrentEmailBlinded ? "text-[var(--success)]" : "text-[var(--accent)]"
                  }`}
                >
                  {isCurrentEmailBlinded
                    ? t("icon_visibility_off", "visibility_off")
                    : t("icon_mail", "mail")}
                </span>
                <span className="truncate max-w-[220px]">
                  {maskEmailAddress(session?.user?.email) || t("path_not_set", "Not Set")}
                </span>
              </span>
            }
          >
            <div className="grid grid-cols-1 gap-3.5 w-full">
              <SettingsPickerCard
                title={t("auth_blind_email_badge", "Blinded Email Alias")}
                subtitle={t(
                  "auth_mandatory_zero_pii_desc",
                  "Sanctuary OS never stores personal email addresses. Your login handle is blinded on-device via 600,000-iteration PBKDF2-HMAC-SHA256 before transmission."
                )}
                icon={t("icon_visibility_off", "visibility_off")}
                isSelected={true}
                tone="success"
                chipLabel={t("settings_zero_pii_badge", "Zero-PII")}
                rows={[
                  {
                    label: t("storage", "Server Record"),
                    value: t("auth_blind_short", "Blinded"),
                    tone: "success",
                  },
                  {
                    label: t("preview", "Preview"),
                    value: blindEmailPreview
                      ? maskEmailAddress(blindEmailPreview)
                      : t("auth_pbkdf2_short", "PBKDF2"),
                    mono: true,
                  },
                ]}
                onClick={() => setBlindEmailOnSave(true)}
              />
            </div>

            <div className="glass-surface rounded-xl p-3 border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex items-start gap-2.5">
              <div className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--warning)_35%,transparent)] text-[var(--warning)] flex items-center justify-center shrink-0 mt-0.5">
                <span className="material-symbols-outlined !text-[15px]">
                  {t("icon_warning", "warning")}
                </span>
              </div>
              <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "auth_blind_email_no_recovery_warn",
                  "Important: Because no plaintext email is stored on the server, automated password reset emails cannot be sent. Keep your password or 256-Bit Sovereign Key saved, or bind a FIDO2 Passkey for recovery."
                )}
              </p>
            </div>
          </UniversalGroup>

          <UniversalGroup
            title={t("auth_credentials_group", "Credentials & Verification")}
            icon={t("icon_lock", "lock")}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateAuth("email");
              }}
              className="flex flex-col gap-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("auth_email_new_label", "New Email Address")}
                  </label>
                  <input
                    type="text"
                    inputMode="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    placeholder={
                      !isCurrentEmailBlinded && blindEmailOnSave && session?.user?.email
                        ? maskEmailAddress(session.user.email)
                        : t("auth_email_placeholder", "name@example.com")
                    }
                    className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("auth_current_password_label", "Current Password (Required)")}
                  </label>
                  <input
                    type="password"
                    value={currentPasswordInput}
                    onChange={(e) => setCurrentPasswordInput(e.target.value)}
                    placeholder={t("auth_current_password_ph", "Enter your current password to verify...")}
                    autoComplete="current-password"
                    className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end pt-1">
                <ActionButton
                  type="submit"
                  disabled={
                    authLoading ||
                    !currentPasswordInput ||
                    (!emailInput.trim() && (isCurrentEmailBlinded || !blindEmailOnSave))
                  }
                  variant="primary"
                  icon={
                    !emailInput.trim() && !isCurrentEmailBlinded && blindEmailOnSave
                      ? t("icon_visibility_off", "visibility_off")
                      : t("icon_check", "check")
                  }
                  label={
                    !emailInput.trim() && !isCurrentEmailBlinded && blindEmailOnSave
                      ? t("auth_blind_email_btn_convert", "Blind & Shred Server Email")
                      : t("btn_update", "Update")
                  }
                  className="w-full sm:w-auto"
                />
              </div>
            </form>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* PASSWORD SIDEPANEL */}
      <SidePanel
        isOpen={activePanel === "password"}
        onClose={handleClosePanel}
        title={t("auth_password", "Update Password")}
        subtitle={t(
          "auth_zk_password_active_desc",
          "Passwords are stretched on-device (600,000-iteration PBKDF2-HMAC-SHA256) before transmission and bcrypt-hashed by the server—your plaintext password is never transmitted."
        )}
        icon={t("icon_key", "key")}
        iconColorClass="theme-text-accent"
        widthClass="w-[90vw] md:w-[660px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <UniversalGroup
            title={t("auth_sovereign_key_title", "256-Bit Sovereign Recovery Key")}
            icon={t("icon_vpn_key", "vpn_key")}
            headerAction={
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                  {t("icon_enhanced_encryption", "enhanced_encryption")}
                </span>
                <span>{t("auth_zk_password_badge", "600k PBKDF2 + Bcrypt")}</span>
              </span>
            }
          >
            <div className="flex flex-col gap-3 w-full">
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0 w-full">
                {t(
                  "auth_sovereign_key_helper_desc",
                  "Optionally generate a cryptographic 256-bit recovery key directly into the password fields below and copy it to your clipboard."
                )}
              </p>
              <ActionButton
                type="button"
                onClick={handleGenerateSovereignKey}
                variant="glass"
                icon={t("icon_vpn_key", "vpn_key")}
                label={t("auth_sovereign_key_btn_generate", "Generate 256-Bit Key & Copy")}
                className="w-full"
              />
            </div>

            {generatedKeyPreview && (
              <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex items-center justify-between gap-2.5 animate-in fade-in duration-200">
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                    {t("auth_sovereign_key_title", "256-Bit Sovereign Recovery Key")}
                  </span>
                  <span className="text-xs font-mono font-bold no-text-case text-[var(--text)] truncate select-all">
                    {generatedKeyPreview}
                  </span>
                </div>
                <ActionButton
                  type="button"
                  onClick={() => {
                    void copySensitiveSecretWithAutoScrub(generatedKeyPreview, 45_000);
                    useStore
                      .getState()
                      .pushStatus(
                        t(
                          "sensitive_copied_autoscrub_45",
                          "Copied to clipboard (auto-clears in 45s)!"
                        ),
                        "success"
                      );
                  }}
                  variant="glass"
                  icon={t("icon_content_copy", "content_copy")}
                  label={t("btn_copy_key", "Copy Key")}
                  className="!px-3 !py-1.5 !text-[10px] shrink-0"
                />
              </div>
            )}
          </UniversalGroup>

          <UniversalGroup
            title={t("auth_credentials_group", "Credentials & Verification")}
            icon={t("icon_key", "key")}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                updateAuth("password");
              }}
              className="flex flex-col gap-3.5"
            >
              <div className="flex flex-col gap-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                  {t("auth_current_password_label", "Current Password (Required)")}
                </label>
                <input
                  type="password"
                  value={currentPasswordInput}
                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                  placeholder={t("auth_current_password_ph", "Enter your current password to verify...")}
                  autoComplete="current-password"
                  autoFocus
                  className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("auth_recovery_new_password_label", "New Password (Min. 8 Characters)")}
                  </label>
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => {
                      setPasswordInput(e.target.value);
                      if (generatedKeyPreview && e.target.value !== generatedKeyPreview) {
                        setGeneratedKeyPreview("");
                      }
                    }}
                    placeholder="••••••••••••"
                    autoComplete="new-password"
                    minLength={8}
                    className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                    {t("auth_confirm_new_password_label", "Confirm New Password")}
                  </label>
                  <input
                    type="password"
                    value={confirmPasswordInput}
                    onChange={(e) => setConfirmPasswordInput(e.target.value)}
                    placeholder={t("auth_confirm_new_password_ph", "Re-enter new password...")}
                    autoComplete="new-password"
                    minLength={8}
                    className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                  />
                </div>
              </div>

              <div className="flex items-center pt-1 w-full">
                <ActionButton
                  type="submit"
                  disabled={authLoading || passwordInput.length < 8 || !confirmPasswordInput || !currentPasswordInput}
                  variant="primary"
                  icon={t("icon_check", "check")}
                  label={t("btn_update", "Update")}
                  className="w-full"
                />
              </div>
            </form>
          </UniversalGroup>
        </div>
      </SidePanel>

      {/* SYSTEM ID SIDEPANEL */}
      <SidePanel
        isOpen={activePanel === "system_id"}
        onClose={handleClosePanel}
        title={t("auth_user_id", "System ID")}
        subtitle={t(
          "auth_user_id_desc",
          "Your permanent system identifier on the Sanctuary Network."
        )}
        icon={t("icon_badge", "badge")}
        iconColorClass="theme-text-accent"
        widthClass="w-[90vw] md:w-[740px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_fingerprint", "fingerprint")}
            overline={t("auth_user_id_card_badge", "Verified Account Identifier")}
            title={
              <span className="no-text-case font-mono break-all">
                {session?.user?.id || "—"}
              </span>
            }
            description={t(
              "auth_user_id_info_desc",
              "Your System ID uniquely identifies your Sanctuary account across support tickets, cloud backups, and supporter pass verification without exposing your personal email."
            )}
            badge={t("settings_zero_pii_badge", "Zero-PII")}
            badgeIcon={t("icon_verified_user", "verified_user")}
            variant="accent"
          >
            <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] w-full">
              <ActionButton
                onClick={handleCopySystemId}
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                label={`${t("btn_copy", "Copy")} ${t("auth_user_id", "System ID")}`}
                className="w-full"
              />
            </div>
          </SidePanelHeroCard>

          {session?.user?.id && (
            <UniversalGroup
              title={t("spoke_relink_tokens_heading", "Per-Spoke Relink Tokens (Cut-the-Cord Proof)")}
              icon={t("icon_vpn_key", "vpn_key")}
              count={relinkSpokeEntries.length}
              headerAction={
                relinkSpokeEntries.length > 0 && handleExportRelinkBackup ? (
                  <button
                    type="button"
                    onClick={() => setShowVaultExportBox((v) => !v)}
                    className={`${VAULT_CHIP_CLASS} cursor-pointer hover:text-[var(--accent)] transition-colors`}
                  >
                    <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                      {t("icon_enhanced_encryption", "enhanced_encryption")}
                    </span>
                    <span>
                      {t("spoke_relink_export_encrypted_vault", "Export Encrypted Vault")}
                    </span>
                  </button>
                ) : undefined
              }
            >
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "spoke_relink_per_spoke_desc",
                  "Each Spoke receives its own cryptographically isolated SRK1 token derived from its Spoke URL—never a shared universal key. Spokes you have synced stay listed here even if they leave the Hub, so you can reclaim your {Citizen} profile, {Mason} studio, and {Blueprints} offline."
                )}
              </p>

              {showVaultExportBox && handleExportRelinkBackup && (
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col gap-3 w-full">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="text-xs font-black text-[var(--text)]">
                        {t(
                          "offline_vault_export_card_title",
                          "AES-256-GCM Encrypted Offline Vault (.sanctuary.vault.json)"
                        )}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                        {t(
                          "offline_vault_export_card_desc",
                          "Seals all synced Spoke SRK1 tokens (including any prior-key rotation fallbacks) with 600,000-iteration PBKDF2-SHA-256 so infostealers scanning Downloads never find plaintext tokens."
                        )}
                      </span>
                    </div>
                    <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                        {t("icon_lock", "lock")}
                      </span>
                      <span>{t("offline_vault_badge_aes", "AES-256-GCM")}</span>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="password"
                      value={vaultExportPassphrase}
                      onChange={(e) => setVaultExportPassphrase(e.target.value)}
                      autoComplete="off"
                      data-1p-ignore="true"
                      data-lpignore="true"
                      placeholder={t(
                        "offline_vault_passphrase_ph",
                        "Vault passphrase (min. 8 characters)..."
                      )}
                      className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                    />
                    <input
                      type="password"
                      value={vaultExportConfirm}
                      onChange={(e) => setVaultExportConfirm(e.target.value)}
                      autoComplete="off"
                      data-1p-ignore="true"
                      data-lpignore="true"
                      placeholder={t(
                        "offline_vault_passphrase_confirm_ph",
                        "Confirm vault passphrase..."
                      )}
                      className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <ActionButton
                      type="button"
                      onClick={() => {
                        setShowVaultExportBox(false);
                        setVaultExportPassphrase("");
                        setVaultExportConfirm("");
                      }}
                      variant="glass"
                      icon={t("icon_close", "close")}
                      label={t("cancel", "Cancel")}
                    />
                    <ActionButton
                      type="button"
                      disabled={
                        sealingVaultExport ||
                        vaultExportPassphrase.trim().length < MIN_OFFLINE_VAULT_PASSPHRASE_LEN ||
                        vaultExportPassphrase !== vaultExportConfirm
                      }
                      onClick={async () => {
                        setSealingVaultExport(true);
                        try {
                          const ok = await handleExportRelinkBackup(
                            relinkSpokeEntries,
                            vaultExportPassphrase
                          );
                          if (ok) {
                            setVaultExportPassphrase("");
                            setVaultExportConfirm("");
                            setShowVaultExportBox(false);
                          }
                        } finally {
                          setSealingVaultExport(false);
                        }
                      }}
                      variant="primary"
                      icon={t("icon_enhanced_encryption", "enhanced_encryption")}
                      label={
                        sealingVaultExport
                          ? t("loading", "Loading...")
                          : t("offline_vault_btn_seal_download", "Encrypt & Save .vault.json")
                      }
                    />
                  </div>
                </div>
              )}

              {relinkSpokeEntries.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                  {relinkSpokeEntries.map((entry) => {
                    const tone = entry.isArchived
                      ? "warning"
                      : entry.isActive
                        ? "accent"
                        : "success";
                    const statusLabel = entry.isArchived
                      ? t("spoke_relink_status_archived", "Archived")
                      : entry.isActive
                        ? t("active", "Active")
                        : t("spoke_relink_status_isolated", "Isolated Key");
                    const statusIcon = entry.isArchived
                      ? t("icon_cloud_off", "cloud_off")
                      : t("icon_verified_user", "verified_user");

                    return (
                      <UniversalCard
                        key={entry.scope}
                        layout="vertical-compact"
                        title={entry.label}
                        subtitle={
                          entry.isArchived
                            ? t(
                                "spoke_relink_archived_card_desc",
                                "Disconnected from Hub directory. Click to copy this Spoke's isolated SRK1 recovery token."
                              )
                            : t(
                                "spoke_relink_live_card_desc",
                                "Domain-separated SHA-256 key scoped strictly to this Spoke. Click to copy."
                              )
                        }
                        onClick={() => handleCopyRelinkToken(entry.scope, entry.label)}
                        customIcon={
                          <SettingsTelemetryBanner
                            compact={true}
                            icon={t("icon_vpn_key", "vpn_key")}
                            tone={tone}
                            rows={[
                              {
                                label: t("spoke_relink_host_label", "Spoke"),
                                value: entry.host || entry.scope,
                                mono: true,
                                tone,
                              },
                              {
                                label: t("action", "Click Card"),
                                value: t("btn_copy", "Copy"),
                              },
                            ]}
                          />
                        }
                        imageOverlay={
                          <SettingsBannerOverlay
                            tone={tone}
                            statusIcon={statusIcon}
                            statusLabel={statusLabel}
                          />
                        }
                      />
                    );
                  })}
                </div>
              )}

              <div className="flex flex-col gap-2 pt-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] w-full">
                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-0.5">
                  {t(
                    "spoke_relink_manual_url_label",
                    "Derive Token for Unlisted or Vanished Spoke URL"
                  )}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] items-center gap-2.5 w-full">
                  <input
                    type="text"
                    value={manualSpokeScopeInput}
                    onChange={(e) => setManualSpokeScopeInput(e.target.value)}
                    placeholder={t(
                      "spoke_relink_manual_url_ph",
                      "https://your-spoke.supabase.co"
                    )}
                    className="w-full min-w-0 glass-surface rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold no-text-case text-[var(--text)] placeholder-[var(--subtext)]/60 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-colors"
                  />
                  <ActionButton
                    onClick={() => {
                      const scope = manualSpokeScopeInput.trim();
                      if (!scope) return;
                      handleCopyRelinkToken(scope, extractSpokeRelinkHost(scope) || scope);
                    }}
                    disabled={!manualSpokeScopeInput.trim()}
                    variant="glass"
                    icon={t("icon_content_copy", "content_copy")}
                    label={t("btn_copy", "Copy")}
                    className="w-full sm:w-auto shrink-0"
                  />
                </div>
              </div>
            </UniversalGroup>
          )}

          {(isStandaloneOrExternalActive() || (isStandaloneFork && session?.user?.id)) && (
            <UniversalGroup
              title={t("spoke_relink_claim_title", "Claim Legacy Spoke Profile")}
              icon={t("icon_link", "link")}
              headerAction={
                <>
                  <input
                    ref={claimVaultFileRef}
                    type="file"
                    accept=".json,application/json"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      try {
                        const text = await file.text();
                        setPendingVaultEnvelopeText(text);
                        setPendingVaultFileName(file.name);
                        setUnlockedVaultSpokes([]);
                      } catch {}
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => claimVaultFileRef.current?.click()}
                    className={`${VAULT_CHIP_CLASS} cursor-pointer hover:text-[var(--accent)] transition-colors`}
                  >
                    <span className="material-symbols-outlined !text-[13px] text-[var(--accent)]">
                      {t("icon_folder_open", "folder_open")}
                    </span>
                    <span>
                      {t("offline_vault_btn_import_file", "Unlock .vault.json Backup")}
                    </span>
                  </button>
                </>
              }
            >
              <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "spoke_relink_claim_desc",
                  "Have a Spoke Relink Token or encrypted .sanctuary.vault.json backup from before this Spoke transitioned to a Standalone Fork? Unlock your vault file or paste the token below to verify your SHA-256 commitment and relink your legacy Spoke profile, {Mason} studio, and {Blueprints}."
                )}
              </p>

              {pendingVaultEnvelopeText && (
                <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_14%,transparent)] flex flex-col gap-3 w-full">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-[var(--text)] truncate">
                      {pendingVaultFileName || t("offline_vault_selected_label", "Encrypted Relink Vault")}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingVaultEnvelopeText("");
                        setPendingVaultFileName("");
                        setClaimVaultPassphrase("");
                        setUnlockedVaultSpokes([]);
                      }}
                      className={`${VAULT_CHIP_CLASS} cursor-pointer`}
                    >
                      <span className="material-symbols-outlined !text-[12px]">
                        {t("icon_close", "close")}
                      </span>
                      <span>{t("clear", "Clear")}</span>
                    </button>
                  </div>

                  {unlockedVaultSpokes.length === 0 ? (
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-center">
                      <input
                        type="password"
                        value={claimVaultPassphrase}
                        onChange={(e) => setClaimVaultPassphrase(e.target.value)}
                        autoComplete="off"
                        data-1p-ignore="true"
                        data-lpignore="true"
                        placeholder={t(
                          "offline_vault_unlock_passphrase_ph",
                          "Enter vault passphrase to decrypt in memory..."
                        )}
                        className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                      />
                      <ActionButton
                        type="button"
                        disabled={
                          unsealingClaimVault ||
                          claimVaultPassphrase.trim().length < MIN_OFFLINE_VAULT_PASSPHRASE_LEN
                        }
                        onClick={async () => {
                          setUnsealingClaimVault(true);
                          try {
                            const payload =
                              await unsealOfflineRecoveryVault<SpokeRelinkOfflineVaultPayload>(
                                pendingVaultEnvelopeText,
                                claimVaultPassphrase,
                                "spoke_relink_backup"
                              );
                            const spokes = Array.isArray(payload.spokes) ? payload.spokes : [];
                            setUnlockedVaultSpokes(spokes);
                            setClaimVaultPassphrase("");
                            const activeSpokeOrigin = normalizeSpokeRelinkScope(
                              getActiveExternalWorkspace()?.supabase_url ||
                                RESOLVED_SANCTUARY_CONFIG.supabaseUrl
                            );
                            const exactSpoke = spokes.find(
                              (sp) => normalizeSpokeRelinkScope(sp.scope) === activeSpokeOrigin
                            );
                            if (exactSpoke) {
                              setRelinkTokenInput(exactSpoke.primaryToken);
                              await handleClaimLegacySpokeProfile([
                                exactSpoke.primaryToken,
                                ...(exactSpoke.fallbackTokens || []),
                              ]);
                            } else if (spokes.length === 1) {
                              setRelinkTokenInput(spokes[0].primaryToken);
                            }
                          } catch (err: any) {
                            useStore
                              .getState()
                              .pushStatus(
                                err?.message ||
                                  t(
                                    "offline_vault_unlock_failed",
                                    "Incorrect passphrase or invalid recovery vault file."
                                  ),
                                "error"
                              );
                          } finally {
                            setUnsealingClaimVault(false);
                          }
                        }}
                        variant="primary"
                        icon={t("icon_lock_open", "lock_open")}
                        label={
                          unsealingClaimVault
                            ? t("loading", "Loading...")
                            : t("offline_vault_btn_unlock_claim", "Decrypt & Match Spoke")
                        }
                      />
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {unlockedVaultSpokes.map((sp) => (
                        <UniversalCard
                          key={sp.scope}
                          layout="vertical-compact"
                          title={sp.label}
                          subtitle={sp.host || sp.scope}
                          onClick={() => {
                            setRelinkTokenInput(sp.primaryToken);
                            void handleClaimLegacySpokeProfile([
                              sp.primaryToken,
                              ...(sp.fallbackTokens || []),
                            ]);
                          }}
                          customIcon={
                            <SettingsTelemetryBanner
                              compact={true}
                              icon={t("icon_verified", "verified")}
                              tone="accent"
                              rows={[
                                {
                                  label: t("spoke_relink_host_label", "Spoke"),
                                  value: sp.host || sp.scope,
                                  mono: true,
                                },
                                {
                                  label: t("action", "Click Card"),
                                  value: t("btn_claim_legacy_profile", "Verify & Relink Profile"),
                                },
                              ]}
                            />
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}

              <SidePanelTitleInput
                value={relinkTokenInput}
                onChange={(e: any) => setRelinkTokenInput(e.target.value)}
                placeholder={t("spoke_relink_token_ph", "SRK1.<uuid>.<secret>")}
                label={t("spoke_relink_token_label", "Spoke Relink Token")}
                icon={t("icon_vpn_key", "vpn_key")}
              />
              <div className="flex items-center justify-end pt-1">
                <ActionButton
                  onClick={() => handleClaimLegacySpokeProfile()}
                  disabled={claimingRelink || !relinkTokenInput.trim()}
                  variant="primary"
                  icon={t("icon_verified", "verified")}
                  label={
                    claimingRelink
                      ? t("loading", "Loading...")
                      : t("btn_claim_legacy_profile", "Verify & Relink Profile")
                  }
                  className="w-full sm:w-auto"
                />
              </div>
            </UniversalGroup>
          )}
        </div>
      </SidePanel>

      {/* PASSKEYS & 2FA SIDEPANEL */}
      <SidePanel
        isOpen={activePanel === "2fa"}
        onClose={handleClosePanel}
        title={t("auth_passkey_2fa_title", "Passkeys & Two-Factor Auth (2FA)")}
        subtitle={
          isElevatedRole
            ? t(
                "auth_passkey_policy_elevated_desc",
                "Verified {Masons}, Architects, Oversight, Wayfinders, and Keepers must maintain at least one active FIDO2 Passkey to access elevated hubs."
              )
            : t(
                "auth_passkey_2fa_subtitle",
                "Manage FIDO2 Passkeys and Authenticator Apps"
              )
        }
        icon={t("icon_passkey", "passkey")}
        iconColorClass="theme-text-accent"
        widthClass="w-[90vw] md:w-[700px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          {loading2FA ? (
            <div className="glass-panel rounded-2xl p-6 text-center text-[var(--subtext)] font-black tracking-widest text-xs border border-[color-mix(in_srgb,var(--text)_10%,transparent)]">
              {t("status_loading_security", "Loading Security Status...")}
            </div>
          ) : (
            <>
              <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
                <DashboardStatTile
                  variant="filter"
                  icon={t("icon_passkey", "passkey")}
                  label={t("auth_passkey_badge_fido", "FIDO2 Passkey")}
                  value={t("passkey_stat_enrolled_count", "{0} Enrolled").replace(
                    "{0}",
                    String(passkeys.length)
                  )}
                  subValue={t("passkey_tile_fido_sub", "Biometrics, Password Managers & USB Keys")}
                  isActive={mfaEnrollTab === "passkey"}
                  onClick={() => setMfaEnrollTab("passkey")}
                />
                <DashboardStatTile
                  variant="filter"
                  icon={t("icon_qr_code_scanner", "qr_code_scanner")}
                  label={t("passkey_tile_totp_title", "Authenticator App")}
                  value={t("passkey_stat_enrolled_count", "{0} Enrolled").replace(
                    "{0}",
                    String(totpFactors.length)
                  )}
                  subValue={t("passkey_tile_totp_sub", "6-Digit Code Generator Backup")}
                  isActive={mfaEnrollTab === "totp"}
                  onClick={() => setMfaEnrollTab("totp")}
                />
              </SidePanelFilterBar>

              {requiresPasskeyStepUp && (
                <div className="flex flex-col gap-3.5">
                  {isNativeLocalPasskeySupported() && (
                    <UniversalGroup
                      title={t(
                        "auth_passkey_stepup_required_title",
                        "Existing Passkey Verification Required"
                      )}
                      icon={t("icon_lock", "lock")}
                      headerAction={
                        <span className={`${VAULT_CHIP_CLASS} shrink-0 ml-auto`}>
                          <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                            {t("icon_lock", "lock")}
                          </span>
                          <span className="text-[var(--warning)]">
                            {t("auth_passkey_stepup_locked_badge", "Step-Up Locked")}
                          </span>
                        </span>
                      }
                    >
                      <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                        {t(
                          "auth_passkey_stepup_required_desc",
                          "Your account already has an active FIDO2 Passkey. To prevent unauthorized credential enrollment from stolen sessions or passwords, you must authenticate with an existing Passkey on this device before adding or modifying security factors."
                        )}
                      </p>

                      {passkeyError && (
                        <div className="px-3.5 py-2.5 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
                          <span className="material-symbols-outlined !text-[16px] shrink-0 mt-0.5">
                            {t("icon_error", "error")}
                          </span>
                          <span>{passkeyError}</span>
                        </div>
                      )}

                      <ActionButton
                        onClick={handlePasskeyStepUp}
                        disabled={verifyingStepUp}
                        variant="glass"
                        icon={t("icon_passkey", "passkey")}
                        label={
                          verifyingStepUp
                            ? t("btn_verifying_passkey", "Verifying Passkey...")
                            : t("btn_verify_with_passkey", "Authenticate with Passkey")
                        }
                        className="w-full"
                      />
                    </UniversalGroup>
                  )}

                  <CompanionPasskeyHandshakeRequester
                    targetScope={t("auth_passkey_2fa_title", "Passkeys & Two-Factor Auth (2FA)")}
                    autoStart={!isNativeLocalPasskeySupported()}
                    onVerified={loadFactors}
                  />
                </div>
              )}

              {(!requiresPasskeyStepUp || activeTabFactors.length > 0) && (
                <UniversalGroup
                  title={
                    mfaEnrollTab === "passkey"
                      ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
                      : t("passkey_tile_totp_title", "Authenticator App")
                  }
                  icon={
                    mfaEnrollTab === "passkey"
                      ? t("icon_passkey", "passkey")
                      : t("icon_qr_code_scanner", "qr_code_scanner")
                  }
                  headerAction={
                    <div className="flex items-center gap-2">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {mfaEnrollTab === "passkey"
                            ? t("icon_passkey", "passkey")
                            : t("icon_qr_code_scanner", "qr_code_scanner")}
                        </span>
                        <span>{activeTabFactors.length}</span>
                      </span>
                      {!requiresPasskeyStepUp &&
                        mfaEnrollTab === "passkey" &&
                        passkeys.length > 0 &&
                        isPasskeyFormOpen && (
                          <button
                            type="button"
                            onClick={() => {
                              setShowAddPasskeyForm(false);
                              setPasskeyError("");
                            }}
                            className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)] cursor-pointer transition-all`}
                          >
                            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                              {t("icon_close", "close")}
                            </span>
                            <span>{t("close", "Close")}</span>
                          </button>
                        )}
                    </div>
                  }
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {activeTabFactors.map((f: any) => {
                      const isPasskey = f.factor_type === "webauthn";
                      const isLastRequiredPasskey =
                        isPasskey && isElevatedRole && passkeys.length <= 1;
                      const isPendingRemoval = pendingUnenrollFactorId === f.id;
                      const displayLabel = sanitizeFactorFriendlyName(
                        f.friendly_name,
                        isPasskey
                          ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
                          : t("auth_passkey_badge_totp", "Authenticator App")
                      );

                      return (
                        <div
                          key={f.id}
                          className={`glass-panel rounded-2xl p-3.5 flex flex-col justify-between gap-3 border transition-all ${isPendingRemoval
                            ? "sm:col-span-2 border-[color-mix(in_srgb,var(--accent)_38%,transparent)]"
                            : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_20%,transparent)]"
                            }`}
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                              <span className="material-symbols-outlined !text-[19px]">
                                {isPasskey
                                  ? t("icon_passkey", "passkey")
                                  : t("icon_qr_code_scanner", "qr_code_scanner")}
                              </span>
                            </div>

                            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                              <span className="text-xs md:text-sm font-black text-[var(--text)] break-words leading-snug">
                                {displayLabel}
                              </span>
                              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 break-words">
                                {`${t("auth_2fa_enrolled_prefix", "Enrolled: ")}${new Date(f.created_at).toLocaleDateString()}`}
                              </span>
                            </div>
                          </div>

                          <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 mt-auto">
                            <span className={`${VAULT_CHIP_CLASS} !px-2 !py-0.5`}>
                              <span
                                className={`material-symbols-outlined !text-[12px] ${isLastRequiredPasskey
                                  ? "text-[var(--accent)]"
                                  : "text-[var(--success)]"
                                  }`}
                              >
                                {isLastRequiredPasskey
                                  ? t("icon_verified_user", "verified_user")
                                  : t("icon_check_circle", "check_circle")}
                              </span>
                              <span>
                                {isLastRequiredPasskey
                                  ? t("passkey_min_one_required_badge", "Required for Role")
                                  : t("active", "Active")}
                              </span>
                            </span>

                            {requiresPasskeyStepUp && isPasskey ? (
                              <ActionButton
                                onClick={handlePasskeyStepUp}
                                disabled={verifyingStepUp}
                                variant="glass"
                                icon={t("icon_passkey", "passkey")}
                                label={
                                  verifyingStepUp
                                    ? t("btn_verifying_passkey", "Verifying Passkey...")
                                    : t("btn_verify_2fa", "Verify")
                                }
                                className="!px-3 !py-1.5 !text-[10px]"
                              />
                            ) : (
                              <ActionButton
                                onClick={() => {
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
                                  if (isLastRequiredPasskey) {
                                    useStore.getState().pushStatus(
                                      t(
                                        "auth_passkey_last_required_err",
                                        "Elevated roles must keep at least one active FIDO2 Passkey. Register a backup Passkey before removing this one."
                                      ),
                                      "error"
                                    );
                                    return;
                                  }
                                  setPendingUnenrollFactorId(isPendingRemoval ? null : f.id);
                                  setCurrentPasswordInput("");
                                }}
                                disabled={isLastRequiredPasskey || requiresPasskeyStepUp}
                                variant="glass"
                                icon={
                                  isLastRequiredPasskey || requiresPasskeyStepUp
                                    ? t("icon_lock", "lock")
                                    : t("icon_delete", "delete")
                                }
                                label={
                                  requiresPasskeyStepUp
                                    ? t("auth_passkey_stepup_locked_badge", "Step-Up Locked")
                                    : isLastRequiredPasskey
                                      ? t("passkey_min_one_required_badge", "Required for Role")
                                      : isPasskey
                                        ? t("btn_remove_passkey", "Remove Passkey")
                                        : t("btn_disable_2fa", "Disable 2FA")
                                }
                                className="!px-3 !py-1.5 !text-[10px]"
                              />
                            )}
                          </div>

                          {isPendingRemoval && (
                            <form
                              onSubmit={confirmUnenrollFactor}
                              className="pt-3 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col gap-2.5 animate-in fade-in duration-200"
                            >
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                <input
                                  type="password"
                                  value={currentPasswordInput}
                                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                                  placeholder={t(
                                    "auth_current_password_ph",
                                    "Enter your current password to verify..."
                                  )}
                                  autoComplete="current-password"
                                  autoFocus
                                  className="flex-1 glass-surface rounded-xl px-3 py-2 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                                />
                                <div className="flex items-center gap-2 shrink-0">
                                  <ActionButton
                                    type="button"
                                    onClick={() => {
                                      setPendingUnenrollFactorId(null);
                                      setCurrentPasswordInput("");
                                    }}
                                    variant="glass"
                                    icon={t("icon_close", "close")}
                                    label={t("cancel", "Cancel")}
                                    className="!px-3 !py-2 !text-[10px]"
                                  />
                                  <ActionButton
                                    type="submit"
                                    disabled={authLoading || !currentPasswordInput}
                                    variant="glass"
                                    icon={t("icon_check", "check")}
                                    label={t("confirm", "Confirm")}
                                    className="!px-3.5 !py-2 !text-[10px]"
                                  />
                                </div>
                              </div>
                            </form>
                          )}
                        </div>
                      );
                    })}

                    {/* Compact Add Card / Inline Enrollment Row */}
                    {!requiresPasskeyStepUp &&
                      (mfaEnrollTab === "passkey" ? (
                        !isPasskeyFormOpen ? (
                          <div
                            onClick={() => {
                              setShowAddPasskeyForm(true);
                              setPasskeyError("");
                            }}
                            className="glass-panel rounded-2xl p-3.5 flex flex-col justify-between gap-3 border border-dashed border-[color-mix(in_srgb,var(--accent)_35%,transparent)] hover:border-[var(--accent)] cursor-pointer transition-all group"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                                <span className="material-symbols-outlined !text-[19px]">
                                  {t("icon_add", "add")}
                                </span>
                              </div>
                              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                                <span className="text-xs md:text-sm font-black text-[var(--text)] truncate leading-snug">
                                  {t("auth_btn_add_passkey", "Add Passkey")}
                                </span>
                                <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 line-clamp-1">
                                  {t(
                                    "auth_card_add_passkey_sub",
                                    "Windows Hello, Touch ID, 1Password, Bitwarden, or YubiKey"
                                  )}
                                </span>
                              </div>
                            </div>

                            <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 mt-auto">
                              <span className={`${VAULT_CHIP_CLASS} !px-2 !py-0.5`}>
                                <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                  {t("icon_verified_user", "verified_user")}
                                </span>
                                <span>{t("auth_passkey_badge_fido", "FIDO2 Passkey")}</span>
                              </span>
                              <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] opacity-80 group-hover:translate-x-0.5 transition-transform">
                                {t("icon_arrow_forward", "arrow_forward")}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <form
                            onSubmit={handleRegisterPasskey}
                            className="sm:col-span-2 glass-panel rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex flex-col gap-3 animate-in fade-in duration-200"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="w-8 h-8 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                                  <span className="material-symbols-outlined !text-[17px]">
                                    {t("icon_passkey", "passkey")}
                                  </span>
                                </div>
                                <div className="flex flex-col min-w-0">
                                  <span className="text-xs font-black text-[var(--text)] break-words leading-snug">
                                    {t(
                                      "auth_passkey_register_section_title",
                                      "Register FIDO2 Passkey (Recommended)"
                                    )}
                                  </span>
                                  <span className="text-[11px] font-medium text-[var(--subtext)] break-words leading-snug">
                                    {t(
                                      "auth_card_add_passkey_sub",
                                      "Windows Hello, Touch ID, 1Password, Bitwarden, or YubiKey"
                                    )}
                                  </span>
                                </div>
                              </div>

                              {passkeys.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShowAddPasskeyForm(false);
                                    setPasskeyError("");
                                  }}
                                  className="w-7 h-7 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center shrink-0 cursor-pointer"
                                >
                                  <span className="material-symbols-outlined !text-[15px]">
                                    {t("icon_close", "close")}
                                  </span>
                                </button>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <div className="flex flex-col gap-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                                  {t("auth_passkey_name_label", "Passkey Device Label")}
                                </label>
                                <input
                                  type="text"
                                  value={passkeyNameInput}
                                  onChange={(e) => setPasskeyNameInput(e.target.value)}
                                  placeholder={t(
                                    "auth_passkey_name_placeholder",
                                    "e.g. Windows Hello, MacBook Touch ID, YubiKey 5C..."
                                  )}
                                  className="w-full glass-surface rounded-xl px-3 py-2 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                                />
                              </div>

                              <div className="flex flex-col gap-1">
                                <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                                  {t("auth_current_password_label", "Current Password (Required)")}
                                </label>
                                <input
                                  type="password"
                                  value={enrollPasswordInput}
                                  onChange={(e) => setEnrollPasswordInput(e.target.value)}
                                  placeholder={t(
                                    "auth_current_password_ph",
                                    "Enter your current password to verify..."
                                  )}
                                  autoComplete="current-password"
                                  className="w-full glass-surface rounded-xl px-3 py-2 text-xs font-bold text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                                />
                              </div>
                            </div>

                            {passkeyError && (
                              <div className="px-3 py-2 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
                                <span className="material-symbols-outlined !text-[15px] shrink-0 mt-0.5">
                                  {t("icon_error", "error")}
                                </span>
                                <span>{passkeyError}</span>
                              </div>
                            )}

                            <div className="pt-2 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 leading-snug">
                                {t(
                                  "auth_passkey_enroll_password_desc",
                                  "Confirm your current account password to authorize registering this FIDO2 Passkey."
                                )}
                              </span>
                              <ActionButton
                                type="submit"
                                disabled={registeringPasskey || !enrollPasswordInput.trim()}
                                variant="glass"
                                icon={t("icon_passkey", "passkey")}
                                label={
                                  registeringPasskey
                                    ? t("btn_registering_passkey", "Waiting for Passkey Prompt...")
                                    : t("btn_register_passkey", "Register Passkey")
                                }
                                className="shrink-0 !px-4 !py-2"
                              />
                            </div>
                          </form>
                        )
                      ) : !qrCode ? (
                        <div
                          onClick={() => {
                            if (!enrolling) startEnrollment();
                          }}
                          className="glass-panel rounded-2xl p-3.5 flex flex-col justify-between gap-3 border border-dashed border-[color-mix(in_srgb,var(--accent)_35%,transparent)] hover:border-[var(--accent)] cursor-pointer transition-all group"
                        >
                          <div className="flex items-start gap-3 min-w-0">
                            <div className="w-10 h-10 rounded-xl glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] shadow-[var(--glass-card-icon-shadow)] flex items-center justify-center shrink-0 text-[var(--accent)]">
                              <span className="material-symbols-outlined !text-[19px]">
                                {t("icon_add", "add")}
                              </span>
                            </div>
                            <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                              <span className="text-xs md:text-sm font-black text-[var(--text)] truncate leading-snug">
                                {t("btn_enroll_totp_app", "Set Up Authenticator App")}
                              </span>
                              <span className="text-[11px] font-medium text-[var(--subtext)] opacity-80 line-clamp-1">
                                {t(
                                  "auth_card_add_totp_sub",
                                  "Google Authenticator, Authy, 1Password, or Bitwarden 6-digit code"
                                )}
                              </span>
                            </div>
                          </div>

                          {enrollError && (
                            <div className="text-[11px] font-bold text-[var(--danger)]">
                              {enrollError}
                            </div>
                          )}

                          <div className="pt-2.5 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2 mt-auto">
                            <span className={`${VAULT_CHIP_CLASS} !px-2 !py-0.5`}>
                              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                                {t("icon_qr_code_scanner", "qr_code_scanner")}
                              </span>
                              <span>{t("auth_passkey_badge_totp", "Authenticator App")}</span>
                            </span>
                            <span className="material-symbols-outlined !text-[16px] text-[var(--accent)] opacity-80 group-hover:translate-x-0.5 transition-transform">
                              {t("icon_arrow_forward", "arrow_forward")}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="sm:col-span-2 glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] grid grid-cols-1 sm:grid-cols-[128px_1fr] gap-4 items-center animate-in fade-in duration-200">
                          <div className="bg-white p-2.5 rounded-2xl shadow-lg flex items-center justify-center mx-auto sm:mx-0">
                            <img
                              src={
                                qrCode.startsWith("data:")
                                  ? qrCode
                                  : `data:image/svg+xml;utf8,${encodeURIComponent(qrCode)}`
                              }
                              alt={t("auth_2fa_scan_qr", "Scan QR Code")}
                              className="w-28 h-28 object-contain"
                            />
                          </div>

                          <div className="flex flex-col gap-2.5 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex flex-col">
                                <span className="text-xs font-black text-[var(--text)]">
                                  {t("auth_2fa_scan_qr", "Scan QR Code")}
                                </span>
                                <span className="text-[11px] font-medium text-[var(--subtext)]">
                                  {t(
                                    "auth_2fa_scan_desc",
                                    "Scan this QR code with your authenticator app."
                                  )}
                                </span>
                              </div>
                            </div>

                            {totpSecret && (
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  readOnly
                                  value={totpSecret}
                                  className="flex-1 min-w-0 glass-surface border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-xl px-3 py-1.5 text-[11px] font-mono font-bold text-[var(--text)] outline-none select-all"
                                />
                                <ActionButton
                                  type="button"
                                  onClick={() => {
                                    navigator.clipboard.writeText(totpSecret);
                                    useStore
                                      .getState()
                                      .pushStatus(
                                        t("auto_copied_to_clipboard_45", "Copied to clipboard!"),
                                        "success"
                                      );
                                  }}
                                  variant="glass"
                                  icon={t("icon_content_copy", "content_copy")}
                                  label={t("btn_copy_key", "Copy Key")}
                                  className="!px-3 !py-1.5 !text-[10px] shrink-0"
                                />
                              </div>
                            )}

                            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                              <input
                                type="text"
                                placeholder={t("auth_2fa_placeholder_code", "000000")}
                                value={verifyCode}
                                onChange={(e) => setVerifyCode(e.target.value)}
                                className="flex-1 glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] rounded-xl px-3 py-2 text-xs font-mono font-black text-[var(--text)] text-center tracking-[0.28em] focus:outline-none focus:border-[var(--accent)] transition-colors"
                                maxLength={6}
                              />
                              <div className="flex items-center gap-2 shrink-0">
                                <ActionButton
                                  type="button"
                                  onClick={cancelEnrollment}
                                  variant="glass"
                                  icon={t("icon_close", "close")}
                                  label={t("cancel", "Cancel")}
                                  className="!px-3 !py-2 !text-[10px]"
                                />
                                <ActionButton
                                  type="button"
                                  onClick={verifyEnrollment}
                                  disabled={verifyCode.length < 6 || enrolling}
                                  variant="glass"
                                  icon={t("icon_check", "check")}
                                  label={t("btn_verify_2fa", "Verify")}
                                  className="!px-3.5 !py-2 !text-[10px]"
                                />
                              </div>
                            </div>

                            {enrollError && (
                              <div className="text-[11px] font-bold text-[var(--danger)]">
                                {enrollError}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </UniversalGroup>
              )}

              {/* Citizen Account Security Lockdown Policy */}
              <UniversalGroup
                title={t("auth_policy_section_title", "{Citizen} Security Lockdown")}
                icon={t("icon_shield_lock", "shield_lock")}
                headerAction={
                  <span className={VAULT_CHIP_CLASS}>
                    <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                      {t("icon_security", "security")}
                    </span>
                    <span>{t("active", "Active")}</span>
                  </span>
                }
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <UniversalCard
                    layout="vertical-compact"
                    isActive={Boolean(factors.length > 0 && citizenPolicy.enforceLoginMfa)}
                    isDisabled={factors.length === 0 || savingPolicy}
                    title={t("auth_policy_login_mfa_title", "Require 2FA / Passkey on Sign-In")}
                    subtitle={t(
                      "auth_policy_login_mfa_desc",
                      "Block password-only logins; require FIDO2 Passkey or 2FA verification on every new sign-in."
                    )}
                    onClick={() => {
                      if (factors.length > 0 && !savingPolicy) {
                        handleToggleCitizenPolicy(
                          "enforceLoginMfa",
                          !citizenPolicy.enforceLoginMfa
                        );
                      }
                    }}
                    customIcon={
                      <SettingsTelemetryBanner
                        compact={true}
                        icon={t("icon_login", "login")}
                        tone={
                          factors.length > 0 && citizenPolicy.enforceLoginMfa
                            ? "success"
                            : "neutral"
                        }
                        tileValue={
                          factors.length > 0 && citizenPolicy.enforceLoginMfa
                            ? t("on", "ON")
                            : t("off", "OFF")
                        }
                        rows={[
                          {
                            label: t("trigger", "Trigger"),
                            value: t("btn_sign_in", "Sign In"),
                          },
                          {
                            label: t("status", "Status"),
                            value:
                              factors.length > 0 && citizenPolicy.enforceLoginMfa
                                ? t("enabled", "Enabled")
                                : t("disabled", "Disabled"),
                            tone:
                              factors.length > 0 && citizenPolicy.enforceLoginMfa
                                ? "success"
                                : "neutral",
                          },
                        ]}
                      />
                    }
                    imageOverlay={
                      <SettingsBannerOverlay
                        tone={
                          factors.length > 0 && citizenPolicy.enforceLoginMfa
                            ? "success"
                            : "neutral"
                        }
                        statusIcon={t("icon_login", "login")}
                        statusLabel={
                          factors.length > 0 && citizenPolicy.enforceLoginMfa
                            ? t("enabled", "Enabled")
                            : t("disabled", "Disabled")
                        }
                        toggleChecked={Boolean(
                          factors.length > 0 && citizenPolicy.enforceLoginMfa
                        )}
                        toggleDisabled={factors.length === 0 || savingPolicy}
                      />
                    }
                  />

                  <UniversalCard
                    layout="vertical-compact"
                    isActive={Boolean(passkeys.length > 0 && citizenPolicy.enforceSessionLock)}
                    isDisabled={passkeys.length === 0 || savingPolicy}
                    title={t("auth_policy_session_lock_title", "Per-Session FIDO2 Lockdown")}
                    subtitle={t(
                      "auth_policy_session_lock_desc",
                      "Lock your entire account like an Elevated Hub—requiring a live FIDO2 Passkey or Companion Handshake on every session launch."
                    )}
                    onClick={() => {
                      if (passkeys.length > 0 && !savingPolicy) {
                        handleToggleCitizenPolicy(
                          "enforceSessionLock",
                          !citizenPolicy.enforceSessionLock
                        );
                      }
                    }}
                    customIcon={
                      <SettingsTelemetryBanner
                        compact={true}
                        icon={t("icon_lock", "lock")}
                        tone={
                          passkeys.length > 0 && citizenPolicy.enforceSessionLock
                            ? "success"
                            : "neutral"
                        }
                        tileValue={
                          passkeys.length > 0 && citizenPolicy.enforceSessionLock
                            ? t("on", "ON")
                            : t("off", "OFF")
                        }
                        rows={[
                          {
                            label: t("trigger", "Trigger"),
                            value: t("auth_passkey_fido2_short", "FIDO2"),
                          },
                          {
                            label: t("status", "Status"),
                            value:
                              passkeys.length > 0 && citizenPolicy.enforceSessionLock
                                ? t("enabled", "Enabled")
                                : t("disabled", "Disabled"),
                            tone:
                              passkeys.length > 0 && citizenPolicy.enforceSessionLock
                                ? "success"
                                : "neutral",
                          },
                        ]}
                      />
                    }
                    imageOverlay={
                      <SettingsBannerOverlay
                        tone={
                          passkeys.length > 0 && citizenPolicy.enforceSessionLock
                            ? "success"
                            : "neutral"
                        }
                        statusIcon={t("icon_lock", "lock")}
                        statusLabel={
                          passkeys.length > 0 && citizenPolicy.enforceSessionLock
                            ? t("enabled", "Enabled")
                            : t("disabled", "Disabled")
                        }
                        toggleChecked={Boolean(
                          passkeys.length > 0 && citizenPolicy.enforceSessionLock
                        )}
                        toggleDisabled={passkeys.length === 0 || savingPolicy}
                      />
                    }
                  />
                </div>
              </UniversalGroup>
            </>
          )}
        </div>
      </SidePanel>

      <SidePanel
        isOpen={activePanel === "delete_account"}
        onClose={handleClosePanel}
        title={t("auth_delete_account_card_title", "{Delete} Sanctuary Account")}
        subtitle={t(
          "auth_delete_account_drawer_sub",
          "Self-service GDPR / CCPA Right to Erasure & Portability across Keepers Core and federated Partner Spokes."
        )}
        icon={t("icon_person_remove", "person_remove")}
        iconColorClass="text-[var(--danger)]"
        widthClass="w-[90vw] md:w-[680px]"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <UniversalGroup
            title={t("auth_export_account_group_title", "Zero-PII Data Portability (JSON Export)")}
            icon={t("icon_download", "download")}
          >
            <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
              {t(
                "auth_export_account_group_desc",
                "Download a complete JSON snapshot of the minimal pseudonymous account metadata stored on Keepers Core before deleting your account."
              )}
            </p>
            <ActionButton
              type="button"
              variant="glass"
              disabled={Boolean(exportingAccountJson || shreddingAccount)}
              icon={t("icon_download", "download")}
              label={
                exportingAccountJson
                  ? t("loading", "Loading...")
                  : t("auth_export_account_btn", "Export Account Metadata (JSON)")
              }
              onClick={handleExportAccountJson}
              className="w-full"
            />
          </UniversalGroup>

          <UniversalGroup
            title={t("auth_shred_account_group_title", "Permanent Network Identity Shredder")}
            icon={t("icon_delete_forever", "delete_forever")}
            headerAction={
              <span className={`${VAULT_CHIP_CLASS} ml-auto`}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--danger)]">
                  {t("icon_warning", "warning")}
                </span>
                <span className="text-[var(--danger)]">
                  {t("irreversible", "Irreversible")}
                </span>
              </span>
            }
          >
            <div className="glass-surface rounded-xl p-3.5 border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex flex-col gap-2">
              <span className="text-xs font-black text-[var(--danger)]">
                {t(
                  "auth_shred_account_warn_hdr",
                  "What is permanently erased:"
                )}
              </span>
              <p className="text-[11px] font-medium text-[var(--subtext)] leading-relaxed m-0">
                {t(
                  "auth_shred_account_warn_body",
                  "Deletes your Keepers Core authentication record, FIDO2 Passkeys, wrapped E2EE keyrings, blind-token Rig Staging rows, Web Push subscriptions, and broadcasts an erasure_Tombstone across every connected Partner Spoke. Your local {Vault} files, saves, and offline {Blueprints} on this device are never touched."
                )}
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] px-1">
                {t(
                  "auth_delete_confirm_phrase_label",
                  'Type "DELETE MY ACCOUNT" to arm erasure'
                )}
              </label>
              <input
                type="text"
                value={deleteConfirmInput || ""}
                onChange={(e) => setDeleteConfirmInput?.(e.target.value)}
                autoComplete="off"
                spellCheck="false"
                placeholder="DELETE MY ACCOUNT"
                className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-mono font-bold no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--danger)] transition-all"
              />
            </div>

            <ActionButton
              type="button"
              variant="danger"
              disabled={
                Boolean(shreddingAccount) ||
                String(deleteConfirmInput || "").trim().toUpperCase() !== "DELETE MY ACCOUNT"
              }
              icon={t("icon_delete_forever", "delete_forever")}
              label={
                shreddingAccount
                  ? t("loading", "Loading...")
                  : t("auth_shred_account_confirm_btn", "Shred Account & All Network Traces")
              }
              onClick={handleShredAccount}
              className="w-full"
            />
          </UniversalGroup>
        </div>
      </SidePanel>
    </>
  );
}
