import { useState, useEffect, useCallback, useRef } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { ActionButton, VAULT_CHIP_CLASS } from "../../shared";
import {
  ActiveDeviceLoginHandshake,
  startDeviceLoginHandshake,
  pollDeviceLoginHandshake,
} from "../../utils/passkeyUtils";

export function DeviceLoginHandshakeCard({
  targetScope,
  autoStart = false,
  onSignedIn,
  onCancel,
}: {
  targetScope?: string;
  autoStart?: boolean;
  onSignedIn?: (session: any, userId?: string) => void | Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useLexicon();
  const [activeHandshake, setActiveHandshake] =
    useState<ActiveDeviceLoginHandshake | null>(null);
  const [confirmNumber, setConfirmNumber] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [errorMsg, setErrorMsg] = useState("");
  const hasAutoStartedRef = useRef(false);
  const isSignedInRef = useRef(false);

  const handleStart = useCallback(async () => {
    setStarting(true);
    setErrorMsg("");
    setConfirmNumber(null);
    const res = await startDeviceLoginHandshake(
      targetScope || t("auth_tile_signin_val", "Sign In")
    );
    if (res.error || !res.data) {
      setErrorMsg(
        res.error?.message ||
          t(
            "auth_device_login_err_start",
            "Failed to generate Cross-Device Sign-In code."
          )
      );
      setStarting(false);
      return;
    }
    setActiveHandshake(res.data);
    setSecondsLeft(
      Math.max(0, Math.ceil((res.data.expiresAt - Date.now()) / 1000))
    );
    setStarting(false);
  }, [targetScope, t]);

  useEffect(() => {
    if (
      autoStart &&
      !hasAutoStartedRef.current &&
      !isSignedInRef.current &&
      !activeHandshake &&
      !starting &&
      !errorMsg
    ) {
      hasAutoStartedRef.current = true;
      handleStart();
    }
  }, [autoStart, activeHandshake, starting, errorMsg, handleStart]);

  useEffect(() => {
    if (!activeHandshake) return;

    const countdownInterval = window.setInterval(() => {
      const rem = Math.max(
        0,
        Math.ceil((activeHandshake.expiresAt - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
      if (rem <= 0) {
        setConfirmNumber(null);
        setActiveHandshake(null);
      }
    }, 1000);

    const pollInterval = window.setInterval(async () => {
      const statusRes = await pollDeviceLoginHandshake(activeHandshake);
      if (statusRes.status === "awaiting_confirm" && statusRes.confirmNumber) {
        setConfirmNumber(statusRes.confirmNumber);
      } else if (statusRes.status === "approved" && statusRes.session) {
        isSignedInRef.current = true;
        window.clearInterval(pollInterval);
        window.clearInterval(countdownInterval);
        setConfirmNumber(null);
        setActiveHandshake(null);
        useStore
          .getState()
          .pushStatus(
            t(
              "auth_device_login_approved_toast",
              "Signed in and Passkey-verified via Companion Device!"
            ),
            "success"
          );
        await onSignedIn?.(statusRes.session, statusRes.userId);
      } else if (statusRes.status === "expired") {
        window.clearInterval(pollInterval);
        window.clearInterval(countdownInterval);
        setConfirmNumber(null);
        setActiveHandshake(null);
      }
    }, 1500);

    return () => {
      window.clearInterval(countdownInterval);
      window.clearInterval(pollInterval);
    };
  }, [activeHandshake, onSignedIn, t]);

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
  };

  return (
    <div
      className={`glass-panel rounded-2xl overflow-hidden border ${
        activeHandshake || autoStart
          ? "border-[color-mix(in_srgb,var(--accent)_38%,transparent)]"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
      } flex flex-col shrink-0`}
    >
      <div className="px-4 py-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined !text-[15px]">
              {t("icon_phonelink_lock", "phonelink_lock")}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text)] leading-snug break-words">
              {t(
                "auth_device_login_title",
                "Sign In via Phone or PC (No Typing)"
              )}
            </span>
            <span className="text-[11px] font-medium text-[var(--subtext)] opacity-85 leading-snug">
              {t("auth_device_login_badge", "QR + 6-Digit Code")}
            </span>
          </div>
        </div>

        {activeHandshake && (
          <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
            <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
              {t("icon_timer", "timer")}
            </span>
            <span>{formatCountdown(secondsLeft)}</span>
          </span>
        )}
      </div>

      <div className="p-4 flex flex-col gap-3.5">
        {errorMsg && (
          <div className="px-3.5 py-2.5 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
            <span className="material-symbols-outlined !text-[16px] shrink-0 mt-0.5">
              {t("icon_error", "error")}
            </span>
            <span>{errorMsg}</span>
          </div>
        )}

        {!activeHandshake ? (
          <div className="flex flex-col gap-3">
            <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
              {t(
                "auth_device_login_desc",
                "Blinded account or Steam Deck? Scan a QR code with your phone or enter a 6-digit code in the Sanctuary App / Website on another signed-in device on the same Wi-Fi—zero email or password typing needed."
              )}
            </p>
            <ActionButton
              type="button"
              disabled={starting}
              onClick={handleStart}
              variant={autoStart ? "accent" : "glass"}
              icon={t("icon_qr_code_2", "qr_code_2")}
              label={
                starting
                  ? t(
                      "passkey_handshake_btn_starting",
                      "Generating Encrypted Handshake..."
                    )
                  : t("auth_device_login_btn_show", "Show QR & 6-Digit Code")
              }
              className="w-full"
            />
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {confirmNumber ? (
              <div className="w-full py-4 px-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--success)_50%,transparent)] text-center flex flex-col items-center gap-1.5 animate-in fade-in duration-200">
                <span className="text-[10px] font-black uppercase tracking-widest text-[var(--success)] flex items-center gap-1.5">
                  <span className="material-symbols-outlined !text-[14px]">
                    {t("icon_verified_user", "verified_user")}
                  </span>
                  {t(
                    "auth_device_confirm_match_label",
                    "Match This Number on Your Approving Device"
                  )}
                </span>
                <span className="text-4xl font-mono font-black tracking-[0.22em] text-[var(--text)]">
                  {confirmNumber}
                </span>
                <p className="text-[11px] font-medium text-[var(--subtext)] leading-snug m-0 max-w-md">
                  {t(
                    "auth_device_confirm_match_desc",
                    "Tap this 2-digit security number on your signed-in phone or PC, then complete Passkey verification."
                  )}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-[124px_1fr] gap-3.5 items-center">
                {activeHandshake.qrDataUrl && (
                  <div className="bg-[color-mix(in_srgb,#dce6f5_88%,var(--accent)_12%)] p-2 rounded-2xl border border-white/25 shadow-inner flex items-center justify-center mx-auto sm:mx-0 shrink-0">
                    <img
                      src={activeHandshake.qrDataUrl}
                      alt={t("auth_2fa_scan_qr", "Scan QR Code")}
                      className="w-[108px] h-[108px] object-contain rounded-lg mix-blend-multiply"
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2 min-w-0">
                  <div className="w-full py-3 px-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-center flex flex-col items-center gap-1">
                    <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                      {t(
                        "passkey_handshake_code_label",
                        "Live Handshake Verification Code"
                      )}
                    </span>
                    <span className="text-2xl font-mono font-black tracking-[0.28em] text-[var(--text)] select-all">
                      {activeHandshake.handshakeCode}
                    </span>
                  </div>

                  <p className="text-[11px] font-medium text-[var(--subtext)] leading-snug m-0">
                    {t(
                      "auth_device_login_active_instructions",
                      "On the same Wi-Fi, scan the QR code with your phone or open 'Approve Rig Handshake' on your signed-in PC / Website and enter this 6-digit code."
                    )}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <ActionButton
                type="button"
                disabled={starting}
                onClick={handleStart}
                variant="glass"
                icon={t("icon_refresh", "refresh")}
                label={t("passkey_handshake_btn_new_code", "New Code")}
                className="w-full"
              />
              <ActionButton
                type="button"
                onClick={() => {
                  setConfirmNumber(null);
                  setActiveHandshake(null);
                  onCancel?.();
                }}
                variant="glass"
                icon={t("icon_close", "close")}
                label={t("cancel", "Cancel")}
                className="w-full"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
