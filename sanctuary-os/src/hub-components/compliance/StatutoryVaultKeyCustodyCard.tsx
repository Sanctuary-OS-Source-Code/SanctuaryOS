import { useCallback, useEffect, useState } from "react";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { supabaseAuth } from "../../supabase";
import { ActionButton, VAULT_CHIP_CLASS } from "../../shared";
import { UniversalTextArea } from "../../components/universal/UniversalLayout";
import { CommandScreenSectionHeading } from "../SharedCommandScreenLayout";
import {
  generateHybridOfflineKeyMaterial,
  type HybridOfflineKeyMaterial,
} from "../../lib/statutoryHybridVaultKeys";

type OfflineKeyStatus = {
  active_envelope: "asym2" | "asym1" | null;
  hybrid_kid: string | null;
  hybrid_invalid?: boolean;
  legacy_configured: boolean;
};

async function invokeGateway(action: string, payload: Record<string, any> = {}) {
  const token = useStore.getState().session?.access_token || "";
  return await supabaseAuth.functions.invoke("game-gateway", {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    body: { action, payload },
  });
}

function writeClipboard(value: string) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(value);
  }
  return Promise.reject(new Error("clipboard unavailable"));
}

/**
 * Red-Team MED-01 (Column 1): Keepers Core custody card for the offline statutory vault sealing key.
 * Generates hybrid ML-KEM-1024 + P-384 keypairs locally in the browser and uploads ONLY the public bundle.
 */
export function StatutoryVaultKeyCustodyCard() {
  const { t } = useLexicon();
  const [status, setStatus] = useState<OfflineKeyStatus | null>(null);
  const [material, setMaterial] = useState<HybridOfflineKeyMaterial | null>(null);
  const [privateCopied, setPrivateCopied] = useState(false);
  const [isBusy, setIsBusy] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const { data, error } = await invokeGateway("keeper_get_statutory_offline_key_status");
      if (!error && data?.ok) setStatus(data as OfflineKeyStatus);
    } catch {
      setStatus(null);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleGenerate = async () => {
    if (isBusy) return;
    setIsBusy(true);
    try {
      setPrivateCopied(false);
      setMaterial(await generateHybridOfflineKeyMaterial());
    } finally {
      setIsBusy(false);
    }
  };

  const handleCopyPrivate = async () => {
    if (!material) return;
    try {
      await writeClipboard(material.privateBundle);
      setPrivateCopied(true);
      useStore.getState().pushStatus(t("copied_to_clipboard", "Copied to clipboard"), "success");
    } catch {
      setPrivateCopied(true);
      useStore
        .getState()
        .pushStatus(
          t(
            "statutory_vault_keys_copy_manual",
            "Clipboard unavailable. Select and copy the private key bundle manually."
          ),
          "warning"
        );
    }
  };

  const handleActivate = async () => {
    if (!material || isBusy) return;
    setIsBusy(true);
    try {
      const { data, error } = await invokeGateway("keeper_set_statutory_offline_public_key", {
        public_key_bundle: material.publicBundle,
      });
      if (error || data?.error || !data?.ok) {
        throw new Error(
          error?.message ||
            data?.error ||
            t("statutory_vault_keys_activate_failed", "Failed to activate the offline sealing key.")
        );
      }
      setMaterial(null);
      setPrivateCopied(false);
      useStore
        .getState()
        .pushStatus(
          t(
            "statutory_vault_keys_activated_toast",
            "Hybrid post-quantum sealing key activated. New statutory records now seal with it."
          ),
          "success"
        );
      await loadStatus();
    } catch (err: any) {
      useStore
        .getState()
        .pushStatus(
          err?.message ||
            t("statutory_vault_keys_activate_failed", "Failed to activate the offline sealing key."),
          "error"
        );
    } finally {
      setIsBusy(false);
    }
  };

  const statusLabel =
    status?.active_envelope === "asym2"
      ? t("statutory_vault_keys_status_hybrid", "Hybrid post-quantum sealing active")
      : status?.active_envelope === "asym1"
        ? t(
            "statutory_vault_keys_status_legacy",
            "Legacy P-256 sealing active. Rotate to a hybrid key."
          )
        : t(
            "statutory_vault_keys_status_none",
            "No offline sealing key configured. Records fall back to server-held keys."
          );
  const statusColor =
    status?.active_envelope === "asym2"
      ? "text-[var(--success)]"
      : status?.active_envelope === "asym1"
        ? "text-[var(--warning)]"
        : "text-[var(--danger)]";

  return (
    <div className="flex flex-col gap-4 w-full">
      <CommandScreenSectionHeading
        icon={t("icon_key", "key")}
        title={t("statutory_vault_keys_title", "Offline Statutory Vault Sealing Key")}
        subtitle={t(
          "statutory_vault_keys_sub",
          "Hybrid ML-KEM-1024 + P-384 • Generated locally • Only the public key is uploaded"
        )}
      />
      <div className="glass-surface rounded-xl p-4 flex flex-col gap-3 no-text-case">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className={`text-xs font-bold ${statusColor}`}>{statusLabel}</span>
          {status?.hybrid_kid && (
            <span className={`${VAULT_CHIP_CLASS} ml-auto px-2 py-1 text-[10px] font-mono`}>
              {t("statutory_vault_keys_kid_label", "Key ID")}: {status.hybrid_kid}
            </span>
          )}
        </div>

        {!material ? (
          <div className="flex justify-end">
            <ActionButton
              variant="accent"
              icon={t("icon_key", "key")}
              disabled={isBusy}
              label={t("statutory_vault_keys_generate_btn", "Generate Hybrid Keypair")}
              onClick={handleGenerate}
            />
          </div>
        ) : (
          <>
            <p className="text-xs text-[var(--warning)] font-bold leading-relaxed">
              {t(
                "statutory_vault_keys_private_warning",
                "Store this private key bundle offline now. It is shown once and is never uploaded during activation. Keep any legacy P-256 private key as well: older sealed records still require it."
              )}
            </p>
            <UniversalTextArea
              label={`${t(
                "statutory_vault_keys_private_label",
                "Offline Private Key Bundle"
              )} • ${t("statutory_vault_keys_kid_label", "Key ID")}: ${material.kid}`}
              value={material.privateBundle}
              onChange={() => {}}
              readOnly
              rows={4}
              className="font-mono text-xs break-all"
            />
            <div className="flex justify-end gap-2 flex-wrap">
              <ActionButton
                variant="glass"
                label={t("cancel", "Cancel")}
                disabled={isBusy}
                onClick={() => {
                  setMaterial(null);
                  setPrivateCopied(false);
                }}
              />
              <ActionButton
                variant="glass"
                icon={t("icon_content_copy", "content_copy")}
                label={t("copy", "Copy")}
                onClick={handleCopyPrivate}
              />
              <ActionButton
                variant="accent"
                icon={t("icon_verified_user", "verified_user")}
                disabled={!privateCopied || isBusy}
                label={t("statutory_vault_keys_activate_btn", "Activate Public Key")}
                onClick={handleActivate}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default StatutoryVaultKeyCustodyCard;
