import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLexicon } from "../../LexiconContext";
import { useStore } from "../../store";
import { ActionButton, SidePanel, VAULT_CHIP_CLASS } from "../../shared";
import { UniversalCard } from "../../components/universal/UniversalCard";
import { UniversalGroup } from "../../components/universal/UniversalLayout";
import { SettingsBannerOverlay, SettingsTelemetryBanner } from "../shared";

type ByoProvider = "nexus" | "curseforge" | "modrinth";

export function ByoApiKeyBrokerCard() {
  const { t } = useLexicon();
  const [panelState, setPanelState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });
  const [statusMap, setStatusMap] = useState<Record<string, boolean>>({
    nexus: false,
    curseforge: false,
    modrinth: false,
  });
  const [drafts, setDrafts] = useState<Record<ByoProvider, string>>({
    nexus: "",
    curseforge: "",
    modrinth: "",
  });
  const [busyProvider, setBusyProvider] = useState<string | null>(null);

  useEffect(() => {
    invoke<Record<string, boolean>>("get_byo_api_key_status")
      .then((res) => {
        if (res) setStatusMap(res);
      })
      .catch(() => {});
  }, []);

  const handleSave = async (provider: ByoProvider) => {
    const val = drafts[provider]?.trim();
    if (!val || busyProvider) return;
    setBusyProvider(provider);
    try {
      const next = await invoke<Record<string, boolean>>("set_byo_api_key", {
        provider,
        apiKey: val,
      });
      setStatusMap(next);
      setDrafts((prev) => ({ ...prev, [provider]: "" }));
      useStore.getState().pushStatus(t("alert_saved", "Saved"), "success");
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setBusyProvider(null);
    }
  };

  const handleClear = async (provider: ByoProvider) => {
    if (busyProvider) return;
    setBusyProvider(provider);
    try {
      const next = await invoke<Record<string, boolean>>("clear_byo_api_key", {
        provider,
      });
      setStatusMap(next);
      setDrafts((prev) => ({ ...prev, [provider]: "" }));
      useStore.getState().pushStatus(t("alert_deleted", "Deleted"), "info");
    } catch (err: any) {
      useStore.getState().pushStatus(String(err?.message || err), "error");
    } finally {
      setBusyProvider(null);
    }
  };

  const providers: { id: ByoProvider; label: string; hint: string }[] = [
    {
      id: "nexus",
      label: t("byo_provider_nexus", "Nexus Mods Personal API Key"),
      hint: t("byo_hint_nexus", "Enables direct nxm:// CDN resolution inside batch downloads."),
    },
    {
      id: "curseforge",
      label: t("byo_provider_curseforge", "CurseForge API Key"),
      hint: t("byo_hint_curseforge", "Used locally when fetching direct CurseForge modpack URLs."),
    },
    {
      id: "modrinth",
      label: t("byo_provider_modrinth", "Modrinth Personal Token"),
      hint: t("byo_hint_modrinth", "Attached locally for authenticated Modrinth CDN requests."),
    },
  ];

  const configuredCount = providers.filter((p) => Boolean(statusMap[p.id])).length;

  return (
    <>
      <UniversalCard
        title={t("byo_broker_title", "Local Encrypted BYO API Key Broker")}
        subtitle={t(
          "byo_broker_desc",
          "Optional hardware-sealed personal API keys stay strictly on this device and unlock zero-touch nxm:// & CDN batch downloads."
        )}
        isActive={configuredCount > 0}
        onClick={() => setPanelState({ open: true, mounted: true })}
        customIcon={
          <SettingsTelemetryBanner
            icon={t("icon_vpn_key", "vpn_key")}
            tone={configuredCount > 0 ? "success" : "accent"}
            tileValue={`${configuredCount}/3`}
            rows={[
              {
                label: t("storage", "Storage"),
                value: t("byo_local_vault_chip", "Device-Sealed"),
                icon: t("icon_encrypted", "encrypted"),
                tone: configuredCount > 0 ? "success" : "accent",
              },
              {
                label: t("status", "Status"),
                value:
                  configuredCount > 0
                    ? t("status_configured", "Configured")
                    : t("lab_optional_label", "Optional"),
              },
            ]}
          />
        }
        imageOverlay={
          <SettingsBannerOverlay
            tone={configuredCount > 0 ? "success" : "neutral"}
            statusIcon={
              configuredCount > 0
                ? t("icon_verified_user", "verified_user")
                : t("icon_lock", "lock")
            }
            statusLabel={
              configuredCount > 0
                ? `${configuredCount}/3 ${t("status_configured", "Configured")}`
                : t("lab_optional_label", "Optional")
            }
            actionIcon={t("icon_open_in_new", "open_in_new")}
            actionTooltip={t("byo_broker_title", "Local Encrypted BYO API Key Broker")}
            onActionClick={() => setPanelState({ open: true, mounted: true })}
          />
        }
      />

      {panelState.mounted && (
      <SidePanel
        isOpen={panelState.open}
        onClose={() => setPanelState((prev) => ({ ...prev, open: false }))}
        title={t("byo_broker_title", "Local Encrypted BYO API Key Broker")}
        subtitle={t(
          "byo_broker_desc",
          "Optional hardware-sealed personal API keys stay strictly on this device and unlock zero-touch nxm:// & CDN batch downloads."
        )}
        icon={t("icon_vpn_key", "vpn_key")}
        iconColorClass="theme-text-accent"
        widthClass="w-[90vw] md:w-[660px]"
        position="right"
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          {providers.map((p) => {
            const isConfigured = Boolean(statusMap[p.id]);
            const isBusy = busyProvider === p.id;
            return (
              <UniversalGroup
                key={p.id}
                title={p.label}
                icon={t("icon_key", "key")}
                headerAction={
                  <span className={VAULT_CHIP_CLASS}>
                    <span
                      className={`material-symbols-outlined !text-[12px] ${
                        isConfigured ? "text-[var(--success)]" : "text-[var(--subtext)]"
                      }`}
                    >
                      {isConfigured
                        ? t("icon_verified_user", "verified_user")
                        : t("icon_lock", "lock")}
                    </span>
                    <span
                      className={
                        isConfigured ? "text-[var(--success)]" : "text-[var(--subtext)]"
                      }
                    >
                      {isConfigured
                        ? t("status_configured", "Configured")
                        : t("status_not_set", "Not Set")}
                    </span>
                  </span>
                }
              >
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSave(p.id);
                  }}
                  className="flex flex-col gap-3.5"
                >
                  <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
                    {p.hint}
                  </p>

                  <input
                    type="password"
                    value={drafts[p.id]}
                    onChange={(e) =>
                      setDrafts((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    placeholder={
                      isConfigured
                        ? t(
                            "byo_key_replace_placeholder",
                            "Enter new key to replace sealed key..."
                          )
                        : t("byo_key_enter_placeholder", "Paste personal API key...")
                    }
                    className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-xs font-mono no-text-case text-[var(--text)] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] outline-none focus:border-[var(--accent)] transition-all"
                  />

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    {isConfigured && (
                      <ActionButton
                        type="button"
                        variant="glass"
                        disabled={isBusy}
                        icon={t("icon_delete", "delete")}
                        label={t("clear", "Clear")}
                        onClick={() => void handleClear(p.id)}
                      />
                    )}
                    <ActionButton
                      type="submit"
                      variant="primary"
                      disabled={isBusy || !drafts[p.id].trim()}
                      icon={t("icon_check", "check")}
                      label={t("save", "Save Changes")}
                    />
                  </div>
                </form>
              </UniversalGroup>
            );
          })}
        </div>
      </SidePanel>
      )}
    </>
  );
}
