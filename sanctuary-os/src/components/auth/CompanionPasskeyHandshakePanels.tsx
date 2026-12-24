import { useState, useEffect, useCallback, useRef } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { useModalStore } from "../../store/modalStore";
import {
  ActionButton,
  SidePanel,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { notifyOS } from "../../utils/notificationHelper";
import {
  isNativeLocalPasskeySupported,
  derivePasskeyHandshakeToken,
  startCompanionPasskeyHandshake,
  pollCompanionPasskeyHandshake,
  cancelCompanionPasskeyHandshake,
  fetchPendingCompanionPasskeyHandshakes,
  approveCompanionPasskeyHandshake,
  getPasskeyHandshakeClients,
  ResolvedCompanionPasskeyHandshake,
  LookedUpDeviceLoginHandshake,
  lookupDeviceLoginHandshakeByCode,
  approveDeviceLoginHandshake,
  capturePendingPairCodeFromUrl,
  consumePendingPairCode,
  peekPendingPairCode,
  normalizeSixDigitHandshakeCode,
} from "../../utils/passkeyUtils";

export function CompanionPasskeyHandshakeRequester({
  targetScope,
  onVerified,
  autoStart = false,
  onCancel,
}: {
  targetScope?: string;
  onVerified?: () => void;
  autoStart?: boolean;
  onCancel?: () => void;
}) {
  const { t } = useLexicon();
  const [activeHandshake, setActiveHandshake] =
    useState<ResolvedCompanionPasskeyHandshake | null>(null);
  const [starting, setStarting] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [handshakeError, setHandshakeError] = useState("");
  const hasAutoStartedRef = useRef(false);
  const isVerifiedRef = useRef(false);

  const handleStartHandshake = useCallback(async () => {
    setStarting(true);
    setHandshakeError("");
    const res = await startCompanionPasskeyHandshake(
      targetScope || t("passkey_handshake_default_scope", "Elevated Hub Access")
    );
    if (res.error || !res.data) {
      setHandshakeError(
        res.error?.message ||
          t(
            "passkey_handshake_err_start",
            "Failed to start Companion Passkey Handshake."
          )
      );
      setStarting(false);
      return;
    }
    setActiveHandshake(res.data);
    setSecondsLeft(
      Math.max(0, Math.ceil((res.data.payload.expiresAt - Date.now()) / 1000))
    );
    setStarting(false);
  }, [targetScope, t]);

  useEffect(() => {
    if (
      autoStart &&
      !hasAutoStartedRef.current &&
      !isVerifiedRef.current &&
      !activeHandshake &&
      !starting
    ) {
      hasAutoStartedRef.current = true;
      handleStartHandshake();
    }
  }, [autoStart, activeHandshake, starting, handleStartHandshake]);

  useEffect(() => {
    if (!activeHandshake) return;

    const countdownInterval = window.setInterval(() => {
      const rem = Math.max(
        0,
        Math.ceil((activeHandshake.payload.expiresAt - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
      if (rem <= 0) {
        setActiveHandshake(null);
      }
    }, 1000);

    const pollInterval = window.setInterval(async () => {
      const statusRes = await pollCompanionPasskeyHandshake(
        activeHandshake.payload.handshakeId,
        activeHandshake.payload.challengeNonce
      );
      if (statusRes.status === "approved") {
        isVerifiedRef.current = true;
        window.clearInterval(pollInterval);
        window.clearInterval(countdownInterval);
        setActiveHandshake(null);
        useStore
          .getState()
          .pushStatus(
            t(
              "passkey_handshake_approved_toast",
              "Companion Passkey Handshake verified via live Passkey!"
            ),
            "success"
          );
        onVerified?.();
      } else if (statusRes.status === "expired") {
        window.clearInterval(pollInterval);
        window.clearInterval(countdownInterval);
        setActiveHandshake(null);
      }
    }, 2400);

    return () => {
      window.clearInterval(countdownInterval);
      window.clearInterval(pollInterval);
    };
  }, [activeHandshake, onVerified, t]);

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
  };

  return (
    <div
      className={`glass-panel rounded-2xl border ${
        activeHandshake
          ? "border-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
          : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
      } flex flex-col shrink-0`}
    >
      <div className="px-4 py-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined !text-[15px]">
              {t("icon_phonelink_lock", "phonelink_lock")}
            </span>
          </div>
          <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text)] truncate">
            {t("passkey_handshake_title", "Companion Passkey Handshake")}
          </span>
        </div>
        <span className={`${VAULT_CHIP_CLASS} shrink-0`}>
          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
            {t("icon_devices", "devices")}
          </span>
          <span>
            {t("passkey_handshake_short_badge", "Cross-Rig Companion 2FA")}
          </span>
        </span>
      </div>

      <div className="p-3.5 flex flex-col gap-3">
        {handshakeError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
            <span className="material-symbols-outlined !text-[16px] shrink-0 mt-0.5">
              {t("icon_error", "error")}
            </span>
            <span>{handshakeError}</span>
          </div>
        )}

        {!activeHandshake ? (
          <div className="flex flex-col gap-3">
            <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
              {t(
                "passkey_handshake_row_sub",
                "Generate a live 6-digit encrypted code and tap your FIDO2 Passkey on another signed-in device."
              )}
            </p>

            <ActionButton
              onClick={handleStartHandshake}
              disabled={starting}
              variant="glass"
              icon={t("icon_phonelink_lock", "phonelink_lock")}
              label={
                starting
                  ? t(
                      "passkey_handshake_btn_starting",
                      "Generating Encrypted Handshake..."
                    )
                  : t("passkey_handshake_btn_compact", "Start Handshake")
              }
              className="w-full"
            />
          </div>
        ) : (
          <div className="glass-surface rounded-2xl p-4 border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] flex flex-col items-center gap-3">
            <div className="flex items-center justify-between w-full">
              <span className="text-[10px] font-black uppercase tracking-widest text-[var(--accent)]">
                {t(
                  "passkey_handshake_code_label",
                  "Live Handshake Verification Code"
                )}
              </span>
              <span className={VAULT_CHIP_CLASS}>
                <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                  {t("icon_timer", "timer")}
                </span>
                <span className="font-mono">{formatCountdown(secondsLeft)}</span>
              </span>
            </div>

            <div className="w-full py-3 px-4 rounded-xl glass-panel border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-center">
              <span className="text-2xl sm:text-3xl font-mono font-black tracking-[0.28em] text-[var(--text)] select-all">
                {activeHandshake.payload.handshakeCode}
              </span>
            </div>

            <p className="text-[11px] font-medium text-[var(--subtext)] text-center leading-relaxed m-0">
              {t(
                "passkey_handshake_waiting_instructions",
                "Open the Sanctuary OS Mobile PWA or sanctuaryos.net on your phone, Mac, or PC. Confirm this 6-digit code and tap your FIDO2 Passkey when prompted—this hub will unlock automatically."
              )}
            </p>

            <div className="grid grid-cols-2 gap-2.5 w-full pt-1">
              <ActionButton
                onClick={handleStartHandshake}
                disabled={starting}
                variant="glass"
                icon={t("icon_refresh", "refresh")}
                label={t("passkey_handshake_btn_new_code", "New Code")}
                className="w-full !py-2 !text-[10px]"
              />
              <ActionButton
                onClick={() => {
                  cancelCompanionPasskeyHandshake(activeHandshake.rowId);
                  setActiveHandshake(null);
                  onCancel?.();
                }}
                variant="glass"
                icon={t("icon_close", "close")}
                label={t("cancel", "Cancel")}
                className="w-full !py-2 !text-[10px]"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function CompanionPasskeyHandshakeApprover() {
  const { t } = useLexicon();
  const session = useStore((state) => state.session);
  const pendingList = useModalStore(
    (state) => state.pendingPasskeyHandshakes
  ) as ResolvedCompanionPasskeyHandshake[];
  const setPendingList = useModalStore(
    (state) => state.setPendingPasskeyHandshakes
  );
  const isPanelOpen = useModalStore(
    (state) => state.isPasskeyHandshakePanelOpen
  );
  const setIsPanelOpen = useModalStore(
    (state) => state.setIsPasskeyHandshakePanelOpen
  );

  const [enteredCode, setEnteredCode] = useState("");
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [approveError, setApproveError] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [isChecking, setIsChecking] = useState(false);
  const [manualCodeInput, setManualCodeInput] = useState("");
  const [lookedUpDeviceLogin, setLookedUpDeviceLogin] =
    useState<LookedUpDeviceLoginHandshake | null>(null);
  const [selectedConfirmChoice, setSelectedConfirmChoice] = useState("");
  const [isLookingUpCode, setIsLookingUpCode] = useState(false);
  const [approvingDeviceLogin, setApprovingDeviceLogin] = useState(false);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const approvedIdsRef = useRef<Set<string>>(
    (() => {
      try {
        const raw = sessionStorage.getItem("sanctuary_approved_handshake_ids_v1");
        const parsed = raw ? JSON.parse(raw) : [];
        return new Set<string>(Array.isArray(parsed) ? parsed : []);
      } catch {
        return new Set<string>();
      }
    })()
  );
  const approvingRef = useRef(false);
  const hadActiveReqRef = useRef(false);
  const wasExplicitlyOpenedRef = useRef(false);
  const inFlightCheckRef = useRef(false);

  const rememberApprovedHandshake = useCallback((handshakeId?: string) => {
    if (!handshakeId) return;
    approvedIdsRef.current.add(handshakeId);
    try {
      sessionStorage.setItem(
        "sanctuary_approved_handshake_ids_v1",
        JSON.stringify(Array.from(approvedIdsRef.current).slice(-30))
      );
    } catch {}
  }, []);

  const canApproveLocally = isNativeLocalPasskeySupported();

  const handleLookupManualCode = useCallback(
    async (codeOrPairBundle: string) => {
      const rawStr = String(codeOrPairBundle || "").trim();
      const digitsOnly = (rawStr.includes(".") ? rawStr.split(".")[0] : rawStr).replace(
        /[^0-9]/g,
        ""
      );
      if (digitsOnly.length !== 6) {
        setLookedUpDeviceLogin(null);
        setSelectedConfirmChoice("");
        return;
      }
      setIsLookingUpCode(true);
      setApproveError("");
      setSelectedConfirmChoice("");
      try {
        const res = await lookupDeviceLoginHandshakeByCode(rawStr);
        if (res.error || !res.data) {
          setLookedUpDeviceLogin(null);
          setApproveError(
            res.error?.message ||
              t(
                "passkey_handshake_expired",
                "Handshake code expired. Generate a new code to continue."
              )
          );
        } else {
          setLookedUpDeviceLogin(res.data);
          setApproveError("");
        }
      } finally {
        setIsLookingUpCode(false);
      }
    },
    [t]
  );

  const checkPending = useCallback(
    async (forceSync = false) => {
      if (!canApproveLocally) {
        setPendingList([]);
        return;
      }
      if (inFlightCheckRef.current || approvingRef.current) return;
      inFlightCheckRef.current = true;
      setIsChecking(true);
      try {
        const rawList = await fetchPendingCompanionPasskeyHandshakes(forceSync);
        if (approvingRef.current) return;
        const list = rawList.filter(
          (item) => !approvedIdsRef.current.has(item.payload.handshakeId)
        );
        setPendingList(list);

        if (list.length > 0) {
          hadActiveReqRef.current = true;
          const top = list[0];
          const hsId = top.payload.handshakeId;
          if (hsId && !notifiedIdsRef.current.has(hsId)) {
            notifiedIdsRef.current.add(hsId);
            setIsPanelOpen(true);
            // Only emit a local OS notification if the tab/app is backgrounded; if the user is already
            // looking at the app, the approval panel opens immediately without a delayed duplicate banner.
            if (typeof document === "undefined" || document.visibilityState !== "visible") {
              notifyOS(
                t(
                  "passkey_handshake_approve_banner_title",
                  "Approve Rig Passkey Handshake"
                ),
                `${top.payload.requestingDevice} (${top.payload.targetScope}) • ${top.payload.handshakeCode}`,
                "PASSKEY_HANDSHAKE",
                true,
                "sanctuary_passkey_handshake",
                {
                  actionTypeId: "PASSKEY_HANDSHAKE",
                  handshakeId: hsId,
                  handshakeCode: top.payload.handshakeCode,
                }
              );
            }
          }
        } else if (
          hadActiveReqRef.current &&
          !wasExplicitlyOpenedRef.current &&
          !lookedUpDeviceLogin
        ) {
          hadActiveReqRef.current = false;
          setIsPanelOpen(false);
        }
      } finally {
        inFlightCheckRef.current = false;
        setIsChecking(false);
      }
    },
    [canApproveLocally, setPendingList, setIsPanelOpen, lookedUpDeviceLogin, t]
  );

  useEffect(() => {
    const syncPairHash = () => {
      capturePendingPairCodeFromUrl();
      const pendingCode = peekPendingPairCode();
      if (!pendingCode || !canApproveLocally) return;
      if (!session?.user?.id) {
        window.dispatchEvent(new CustomEvent("sanctuary-open-login"));
        return;
      }
      const consumed = consumePendingPairCode();
      if (consumed) {
        const displayCode = consumed.includes(".")
          ? consumed.split(".")[0]
          : consumed;
        wasExplicitlyOpenedRef.current = true;
        setManualCodeInput(displayCode);
        setIsPanelOpen(true);
        void handleLookupManualCode(consumed);
      }
    };
    syncPairHash();
    window.addEventListener("hashchange", syncPairHash);
    return () => window.removeEventListener("hashchange", syncPairHash);
  }, [
    session?.user?.id,
    canApproveLocally,
    setIsPanelOpen,
    handleLookupManualCode,
  ]);

  useEffect(() => {
    const onOpenEvent = () => {
      wasExplicitlyOpenedRef.current = true;
      setApproveError("");
      setIsPanelOpen(true);
      checkPending(true);
    };
    window.addEventListener("sanctuary-open-passkey-handshake", onOpenEvent);
    return () => {
      window.removeEventListener(
        "sanctuary-open-passkey-handshake",
        onOpenEvent
      );
    };
  }, [checkPending, setIsPanelOpen]);

  useEffect(() => {
    checkPending(true);
    if (!canApproveLocally) return;

    const interval = window.setInterval(() => checkPending(false), 4000);
    const onFocus = () => checkPending(true);
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkPending(true);
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    const activeChannels: { client: any; channel: any }[] = [];
    let cancelled = false;

    if (session?.user?.id) {
      Promise.all([
        derivePasskeyHandshakeToken(session.user.id, session.user.email, true),
        getPasskeyHandshakeClients(),
      ])
        .then(([userToken, clients]) => {
          if (cancelled || !userToken) return;
          clients.forEach((client, idx) => {
            try {
              const ch = client
                .channel(`passkey_handshake_${idx}_${userToken.slice(0, 16)}`)
                .on(
                  "postgres_changes",
                  {
                    event: "*",
                    schema: "public",
                    table: "citizen_staging_queue",
                    filter: `user_token=eq.${userToken}`,
                  },
                  () => {
                    checkPending();
                  }
                )
                .subscribe();
              activeChannels.push({ client, channel: ch });
            } catch {}
          });
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const { client, channel } of activeChannels) {
        try {
          client.removeChannel(channel);
        } catch {}
      }
    };
  }, [checkPending, session?.user?.id, session?.user?.email, canApproveLocally]);

  const activeReq = pendingList[0];

  useEffect(() => {
    if (!activeReq?.payload?.expiresAt) {
      setSecondsLeft(0);
      return;
    }
    const updateTimer = () => {
      const rem = Math.max(
        0,
        Math.ceil((activeReq.payload.expiresAt - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
      if (rem <= 0) {
        checkPending();
      }
    };
    updateTimer();
    const timer = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(timer);
  }, [activeReq?.payload?.expiresAt, checkPending]);

  if (!canApproveLocally || (!activeReq && !isPanelOpen)) {
    return null;
  }

  const formatCountdown = (sec: number) => {
    const mins = Math.floor(sec / 60);
    const rem = sec % 60;
    return `${mins}:${rem < 10 ? "0" : ""}${rem}`;
  };

  const handleClosePanel = () => {
    wasExplicitlyOpenedRef.current = false;
    try {
      sessionStorage.removeItem("sanctuary_pending_push_action");
    } catch {}
    setLookedUpDeviceLogin(null);
    setSelectedConfirmChoice("");
    setManualCodeInput("");
    setApproveError("");
    setIsPanelOpen(false);
  };

  const handleApproveManualDeviceLogin = async () => {
    if (!lookedUpDeviceLogin || !selectedConfirmChoice) return;
    setApprovingDeviceLogin(true);
    setApproveError("");
    const res = await approveDeviceLoginHandshake(
      lookedUpDeviceLogin,
      selectedConfirmChoice
    );
    if (!res.success) {
      const errMsg =
        res.error?.message ||
        t(
          "passkey_handshake_err_approve",
          "Live Passkey verification failed or was cancelled."
        );
      setApproveError(errMsg);
      if (/cancelled to prevent phishing|expired/i.test(errMsg)) {
        setLookedUpDeviceLogin(null);
        setSelectedConfirmChoice("");
      }
      setApprovingDeviceLogin(false);
      return;
    }
    useStore
      .getState()
      .pushStatus(
        t(
          "passkey_handshake_sent_approval_toast",
          "Live Passkey verified! Your companion rig is now unlocked."
        ),
        "success"
      );
    setApprovingDeviceLogin(false);
    handleClosePanel();
  };

  const handleApprove = async () => {
    if (!activeReq || approvingRef.current) return;
    approvingRef.current = true;
    setApprovingId(activeReq.rowId);
    setApproveError("");
    try {
      const res = await approveCompanionPasskeyHandshake(activeReq, enteredCode);
      if (!res.success) {
        setApproveError(
          res.error?.message ||
            t(
              "passkey_handshake_err_approve",
              "Live Passkey verification failed or was cancelled."
            )
        );
        return;
      }
      rememberApprovedHandshake(activeReq.payload.handshakeId);
      useStore
        .getState()
        .pushStatus(
          t(
            "passkey_handshake_sent_approval_toast",
            "Live Passkey verified! Your companion rig is now unlocked."
          ),
          "success"
        );
      hadActiveReqRef.current = false;
      wasExplicitlyOpenedRef.current = false;
      try {
        sessionStorage.removeItem("sanctuary_pending_push_action");
      } catch {}
      setPendingList([]);
      setEnteredCode("");
      setIsPanelOpen(false);
    } finally {
      approvingRef.current = false;
      setApprovingId(null);
    }
  };

  const handleDeny = async () => {
    if (!activeReq) {
      handleClosePanel();
      return;
    }
    rememberApprovedHandshake(activeReq.payload.handshakeId);
    hadActiveReqRef.current = false;
    await cancelCompanionPasskeyHandshake(activeReq.rowId);
    try {
      sessionStorage.removeItem("sanctuary_pending_push_action");
    } catch {}
    setPendingList([]);
    setEnteredCode("");
    setApproveError("");
    wasExplicitlyOpenedRef.current = false;
    setIsPanelOpen(false);
  };

  return (
    <SidePanel
      isOpen={isPanelOpen}
      onClose={handleClosePanel}
      title={t(
        "passkey_handshake_approve_banner_title",
        "Approve Rig Passkey Handshake"
      )}
      subtitle={
        activeReq
          ? `${activeReq.payload.requestingDevice} • ${activeReq.payload.targetScope}`
          : t("passkey_handshake_title", "Companion Passkey Handshake")
      }
      icon={t("icon_phonelink_lock", "phonelink_lock")}
      iconColorClass="text-[var(--accent)]"
      widthClass="w-[92vw] md:w-[640px]"
      backdropZ="z-[100060]"
      panelZ="z-[100061]"
    >
      <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
        {!activeReq ? (
          <>
            <SidePanelHeroCard
              icon={t("icon_phonelink_lock", "phonelink_lock")}
              overline={t(
                "passkey_handshake_title",
                "Companion Passkey Handshake"
              )}
              title={t(
                "auth_pair_rig_drawer_title",
                "Approve or Sign In Companion Rig"
              )}
              description={t(
                "auth_pair_rig_drawer_desc",
                "Enter the 6-digit code displayed on your Steam Deck or other rig to sign it in or unlock elevated clearance with your FIDO2 Passkey."
              )}
              variant="accent"
            >
              <div className="flex flex-wrap items-center justify-end gap-2 ml-auto w-full pt-1">
                <ActionButton
                  onClick={() => checkPending(true)}
                  disabled={isChecking}
                  variant="glass"
                  icon={t("icon_refresh", "refresh")}
                  label={
                    isChecking
                      ? t("loading", "Loading...")
                      : t("refresh", "Refresh")
                  }
                />
                <ActionButton
                  onClick={handleClosePanel}
                  variant="glass"
                  icon={t("icon_close", "close")}
                  label={t("close", "Close")}
                />
              </div>
            </SidePanelHeroCard>

            <UniversalGroup
              icon={t("icon_pin", "pin")}
              title={t(
                "auth_pair_rig_code_input_label",
                "Enter 6-Digit Rig Code"
              )}
              subtitle={t("auth_passkey_badge_fido", "FIDO2 Passkey")}
              className="!border-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
            >
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] items-stretch sm:items-center gap-2.5">
                <input
                  type="text"
                  inputMode="numeric"
                  value={manualCodeInput}
                  onChange={(e) => {
                    const formatted = normalizeSixDigitHandshakeCode(
                      e.target.value
                    );
                    setManualCodeInput(formatted);
                    const digits = formatted.replace(/[^0-9]/g, "");
                    if (digits.length === 6) {
                      void handleLookupManualCode(digits);
                    } else if (lookedUpDeviceLogin) {
                      setLookedUpDeviceLogin(null);
                    }
                  }}
                  placeholder="000-000"
                  maxLength={7}
                  className="w-full min-w-0 h-12 glass-surface rounded-xl px-4 text-lg font-mono font-black tracking-[0.28em] text-center text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[var(--accent)]"
                />
                <ActionButton
                  onClick={() => handleLookupManualCode(manualCodeInput)}
                  disabled={
                    isLookingUpCode ||
                    manualCodeInput.replace(/[^0-9]/g, "").length !== 6
                  }
                  variant="glass"
                  icon={t("icon_search", "search")}
                  label={
                    isLookingUpCode
                      ? t("loading", "Loading...")
                      : t("auth_pair_rig_btn_verify_code", "Find Rig")
                  }
                  className="w-full sm:w-auto shrink-0"
                />
              </div>

                {lookedUpDeviceLogin && (
                  <div className="glass-surface rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--accent)_40%,transparent)] flex flex-col gap-3">
                    <div className="px-3 py-2 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] text-[var(--warning)] text-[11px] font-bold leading-snug flex items-start gap-2">
                      <span className="material-symbols-outlined !text-[15px] shrink-0 mt-0.5">
                        {t("icon_gpp_maybe", "gpp_maybe")}
                      </span>
                      <span>
                        {t(
                          "auth_pair_anti_phishing_notice",
                          "Only approve if you are physically holding this device on your own Wi-Fi. Never approve a code or QR sent by someone else."
                        )}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <StatBox
                        label={t(
                          "passkey_handshake_requesting_rig",
                          "Requesting Device"
                        )}
                        value={lookedUpDeviceLogin.requestingDevice}
                        icon={t("icon_devices", "devices")}
                      />
                      <StatBox
                        label={t("passkey_handshake_target_hub", "Target Hub")}
                        value={lookedUpDeviceLogin.targetScope}
                        icon={t("icon_login", "login")}
                      />
                    </div>

                    {lookedUpDeviceLogin.confirmChoices.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
                          {t(
                            "auth_pair_select_confirm_label",
                            "Tap the 2-Digit Number Shown on Your New Device"
                          )}
                        </span>
                        <div className="grid grid-cols-3 gap-2.5">
                          {lookedUpDeviceLogin.confirmChoices.map((choice) => {
                            const isSelected = selectedConfirmChoice === choice;
                            const hasAnySelection = Boolean(selectedConfirmChoice);
                            return (
                              <button
                                key={choice}
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => setSelectedConfirmChoice(choice)}
                                className={`relative py-3.5 rounded-xl font-mono text-xl font-black tracking-[0.18em] transition-all cursor-pointer border flex items-center justify-center ${
                                  isSelected
                                    ? "glass-surface bg-[color-mix(in_srgb,var(--text)_10%,transparent)] border-[color-mix(in_srgb,var(--text)_32%,transparent)] text-[var(--text)]"
                                    : hasAnySelection
                                      ? "glass-surface border-[color-mix(in_srgb,var(--text)_10%,transparent)] text-[var(--subtext)] opacity-50 hover:opacity-85"
                                      : "glass-surface border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-[var(--text)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)]"
                                }`}
                              >
                                {isSelected && (
                                  <span className="material-symbols-outlined !text-[15px] text-[var(--accent)] absolute top-1.5 right-1.5 leading-none">
                                    {t("icon_check_circle", "check_circle")}
                                  </span>
                                )}
                                <span>{choice}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <ActionButton
                      onClick={handleApproveManualDeviceLogin}
                      disabled={
                        approvingDeviceLogin ||
                        (lookedUpDeviceLogin.confirmChoices.length > 0 &&
                          !selectedConfirmChoice)
                      }
                      variant="accent"
                      icon={t("icon_passkey", "passkey")}
                      label={
                        approvingDeviceLogin
                          ? t("btn_verifying_passkey", "Verifying Passkey...")
                          : t(
                              "passkey_handshake_btn_approve_live",
                              "Verify Passkey to Approve"
                            )
                      }
                      className="w-full !py-2.5"
                    />
                  </div>
                )}

                {approveError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
                    <span className="material-symbols-outlined !text-[16px] shrink-0 mt-0.5">
                      {t("icon_error", "error")}
                    </span>
                    <span>{approveError}</span>
                  </div>
                )}
            </UniversalGroup>
          </>
        ) : (
          <>
            <SidePanelHeroCard
              icon={t("icon_phonelink_lock", "phonelink_lock")}
              overline={t(
                "passkey_handshake_title",
                "Companion Passkey Handshake"
              )}
              title={t(
                "passkey_handshake_approve_banner_title",
                "Approve Rig Passkey Handshake"
              )}
              description={t(
                "passkey_handshake_approve_banner_desc",
                "Confirm the 6-digit code shown on your other rig and authenticate with your FIDO2 Passkey right now to authorize elevated access."
              )}
              badge={activeReq.payload.handshakeCode}
              badgeIcon={t("icon_passkey", "passkey")}
              variant="accent"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <StatBox
                  label={t(
                    "passkey_handshake_requesting_rig",
                    "Requesting Device"
                  )}
                  value={activeReq.payload.requestingDevice}
                  icon={t("icon_devices", "devices")}
                />
                <StatBox
                  label={t("passkey_handshake_target_hub", "Target Hub")}
                  value={activeReq.payload.targetScope}
                  icon={t("icon_shield", "shield")}
                />
              </div>
            </SidePanelHeroCard>

            <div className="glass-panel rounded-2xl overflow-hidden border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] flex flex-col">
              <div className="px-4 py-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-7 h-7 rounded-lg glass-surface border border-[var(--glass-card-icon-border,rgba(255,255,255,0.22))] bg-[var(--glass-card-icon-bg,rgba(255,255,255,0.08))] text-[var(--accent)] flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined !text-[15px]">
                      {t("icon_passkey", "passkey")}
                    </span>
                  </div>
                  <span className="text-[11px] font-black uppercase tracking-wider text-[var(--text)] truncate">
                    {t(
                      "passkey_handshake_code_label",
                      "Live Handshake Verification Code"
                    )}
                  </span>
                </div>
                <span className={VAULT_CHIP_CLASS}>
                  <span className="material-symbols-outlined !text-[12px] text-[var(--warning)]">
                    {t("icon_timer", "timer")}
                  </span>
                  <span className="font-mono">
                    {formatCountdown(secondsLeft)}
                  </span>
                </span>
              </div>

              <div className="p-4 flex flex-col gap-4">
                <div className="w-full py-4 px-4 rounded-2xl glass-surface border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-center flex flex-col items-center gap-1.5">
                  <span className="text-2xl sm:text-3xl font-mono font-black tracking-[0.28em] text-[var(--text)] select-all">
                    {activeReq.payload.handshakeCode}
                  </span>
                </div>

                <div className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-bold text-[var(--subtext)] opacity-85">
                    {t(
                      "passkey_handshake_confirm_code_hint",
                      "Optional: Enter the 6-digit code from your other device to double-check before verifying your Passkey"
                    )}
                  </span>
                  <input
                    type="text"
                    value={enteredCode}
                    onChange={(e) => setEnteredCode(e.target.value)}
                    placeholder={activeReq.payload.handshakeCode}
                    maxLength={7}
                    className="w-full glass-surface rounded-xl px-4 py-2.5 text-sm font-mono font-black tracking-[0.25em] text-center text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] outline-none focus:border-[var(--accent)]"
                  />
                </div>

                {approveError && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-transparent border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)] text-xs font-bold leading-relaxed flex items-start gap-2">
                    <span className="material-symbols-outlined !text-[16px] shrink-0 mt-0.5">
                      {t("icon_error", "error")}
                    </span>
                    <span>{approveError}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <ActionButton
                    onClick={handleApprove}
                    disabled={approvingId === activeReq.rowId}
                    variant="glass"
                    icon={t("icon_passkey", "passkey")}
                    label={
                      approvingId === activeReq.rowId
                        ? t("btn_verifying_passkey", "Verifying Passkey...")
                        : t(
                            "passkey_handshake_btn_approve_live",
                            "Verify Passkey to Approve"
                          )
                    }
                    className="w-full !py-2.5"
                  />
                  <ActionButton
                    onClick={handleDeny}
                    disabled={approvingId === activeReq.rowId}
                    variant="glass"
                    icon={t("icon_close", "close")}
                    label={t("cancel", "Cancel")}
                    className="w-full !py-2.5"
                  />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </SidePanel>
  );
}
