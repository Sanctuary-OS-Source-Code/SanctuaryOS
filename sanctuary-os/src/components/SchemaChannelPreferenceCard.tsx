import { useState } from "react";
import { useLexicon } from "../LexiconContext";
import { switchWorkspaceSchemaChannel, useStore } from "../store";
import {
  SidePanel,
  UniversalGroup,
} from "../shared";
import { UniversalCard } from "./universal/UniversalCard";
import {
  SettingsBannerOverlay,
  SettingsPickerCard,
  SettingsTelemetryBanner,
} from "../settings-tabs/shared";
import { hasActiveGameDatabase } from "../supabase";

export function SchemaChannelPreferenceCard() {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((s: any) => s.activeWorkspaceId);
  const userRole = useStore((s: any) => s.userRole);
  const osRole = useStore((s: any) => s.osRole);
  const schemaChannelMeta = useStore((s: any) => s.schemaChannelMeta);
  const pushStatus = useStore((s: any) => s.pushStatus);
  const [switching, setSwitching] = useState(false);
  const [panelState, setPanelState] = useState<{ open: boolean; mounted: boolean }>({
    open: false,
    mounted: false,
  });

  const inWorkspace = Boolean(
    activeWorkspaceId &&
      activeWorkspaceId !== "default_workspace" &&
      hasActiveGameDatabase()
  );

  const isBetaActive = schemaChannelMeta?.effectiveChannel === "beta";

  if (!inWorkspace) return null;

  const cleanUserRole = String(userRole || "").trim().toLowerCase();
  const cleanOsRole = String(osRole || "").trim().toLowerCase();
  const isStaff =
    cleanOsRole === "keeper" ||
    ["architect", "senior_architect", "oversight", "wayfinder", "admin", "keeper"].includes(
      cleanUserRole
    );

  const canUseBeta = Boolean(
    schemaChannelMeta?.hasTestSchema && schemaChannelMeta?.canRunTestSchema
  );

  if (!canUseBeta && !isStaff) {
    return null;
  }

  const currentChannel: "stable" | "beta" = isBetaActive ? "beta" : "stable";

  const channelOptions: {
    id: "stable" | "beta";
    title: string;
    subtitle: string;
    chip: string;
    shortCode: string;
    icon: string;
    disabled?: boolean;
  }[] = [
    {
      id: "stable",
      title: t("schema_channel_stable_opt", "Stable — Live Schema"),
      subtitle: t(
        "schema_channel_stable_card_desc",
        "Run verified production game schema directives across your {Vault}, intake pipeline, and {Blueprints}."
      ),
      chip: t("schema_channel_stable_chip", "Stable"),
      shortCode: t("schema_channel_stable_chip", "Stable"),
      icon: t("icon_verified", "verified"),
    },
    {
      id: "beta",
      title: `${t("schema_channel_beta_opt", "Beta — Test Schema")}${
        schemaChannelMeta?.testSchemaVersion
          ? ` (v${schemaChannelMeta.testSchemaVersion})`
          : ""
      }`,
      subtitle: canUseBeta
        ? t(
            "schema_channel_beta_card_desc",
            "Preview staged schema updates and diagnostic rules in this workspace before they are promoted live."
          )
        : t(
            "schema_no_beta_published",
            "No Beta test schema is currently flagged or unlocked for your role."
          ),
      chip: canUseBeta
        ? t("schema_channel_beta_chip", "Beta")
        : t("status_locked", "Locked"),
      shortCode: t("schema_channel_beta_chip", "Beta"),
      icon: t("icon_science", "science"),
      disabled: !canUseBeta,
    },
  ];

  const handleSelectChannel = async (targetChannel: "stable" | "beta") => {
    if (switching) return;
    if (targetChannel === "beta" && !canUseBeta) {
      pushStatus(
        t(
          "schema_no_beta_published",
          "No Beta test schema is currently flagged or unlocked for your role."
        ),
        "info"
      );
      return;
    }
    if (targetChannel === currentChannel) return;

    setSwitching(true);
    try {
      const updated = await switchWorkspaceSchemaChannel(targetChannel);
      pushStatus(
        updated.effectiveChannel === "beta"
          ? t(
              "schema_switched_beta_toast",
              "Switched workspace to Test (Beta) Master Schema."
            )
          : t(
              "schema_switched_stable_toast",
              "Switched workspace back to Live (Stable) Master Schema."
            ),
        updated.effectiveChannel === "beta" ? "info" : "success"
      );
    } catch {
      pushStatus(t("alert_error", "Failed to switch schema channel"), "error");
    } finally {
      setSwitching(false);
    }
  };

  const openPanel = () => setPanelState({ open: true, mounted: true });

  return (
    <>
      <UniversalCard
        isActive={isBetaActive}
        statusColor={isBetaActive ? "warning" : undefined}
        title={t("settings_schema_channel_title", "Master Schema Channel")}
        subtitle={t(
          "settings_schema_channel_desc",
          "Switch between this Spoke's production Live (Stable) directives and authorized Test (Beta) directives before changes are promoted live."
        )}
        onClick={openPanel}
        customIcon={
          <SettingsTelemetryBanner
            icon={isBetaActive ? t("icon_science", "science") : t("icon_verified", "verified")}
            tone={isBetaActive ? "warning" : "success"}
            tileValue={
              isBetaActive
                ? t("schema_channel_beta_chip", "Beta")
                : t("schema_channel_stable_chip", "Stable")
            }
            rows={[
              {
                label: t("channel", "Channel"),
                value: isBetaActive
                  ? t("schema_channel_beta_opt", "Beta — Test Schema")
                  : t("schema_channel_stable_opt", "Stable — Live Schema"),
                tone: isBetaActive ? "warning" : "success",
              },
              {
                label: t("version", "Version"),
                value:
                  isBetaActive && schemaChannelMeta?.testSchemaVersion
                    ? `v${schemaChannelMeta.testSchemaVersion}`
                    : t("active", "Active"),
                mono: Boolean(isBetaActive && schemaChannelMeta?.testSchemaVersion),
              },
            ]}
          />
        }
        imageOverlay={
          <SettingsBannerOverlay
            tone={isBetaActive ? "warning" : "success"}
            statusIcon={
              isBetaActive ? t("icon_science", "science") : t("icon_verified", "verified")
            }
            statusLabel={
              isBetaActive
                ? t("schema_channel_beta_chip", "Beta")
                : t("schema_channel_stable_chip", "Stable")
            }
            actionIcon={t("icon_open_in_new", "open_in_new")}
            actionTooltip={t("settings_schema_channel_title", "Master Schema Channel")}
            onActionClick={openPanel}
          />
        }
      />

      {panelState.mounted && (
        <SidePanel
          isOpen={panelState.open}
          onClose={() => setPanelState((prev) => ({ ...prev, open: false }))}
          title={t("settings_schema_channel_title", "Master Schema Channel")}
          subtitle={t(
            "settings_schema_channel_desc",
            "Switch between this Spoke's production Live (Stable) directives and authorized Test (Beta) directives before changes are promoted live."
          )}
          icon={t("icon_science", "science")}
          iconColorClass="text-[var(--accent)]"
          widthClass="w-full md:w-[660px]"
        >
          <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
            <UniversalGroup
              title={t("settings_schema_channel_title", "Master Schema Channel")}
              icon={t("icon_schema", "schema")}
              count={channelOptions.length}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                {channelOptions.map((opt) => {
                  const isSelected = currentChannel === opt.id;
                  return (
                    <SettingsPickerCard
                      key={opt.id}
                      title={opt.title}
                      subtitle={opt.subtitle}
                      icon={opt.icon}
                      isSelected={isSelected}
                      isDisabled={switching}
                      tone={opt.id === "beta" ? "warning" : "success"}
                      chipLabel={opt.chip}
                      tileValue={opt.shortCode}
                      rows={[
                        {
                          label: t("status", "Status"),
                          value: opt.chip,
                          tone: opt.disabled
                            ? "neutral"
                            : opt.id === "beta"
                              ? "warning"
                              : "success",
                        },
                        {
                          label: t("scope_workspace", "Workspace"),
                          value:
                            opt.id === "beta" && schemaChannelMeta?.testSchemaVersion
                              ? `v${schemaChannelMeta.testSchemaVersion}`
                              : t("active", "Active"),
                        },
                      ]}
                      onClick={() => void handleSelectChannel(opt.id)}
                    />
                  );
                })}
              </div>
            </UniversalGroup>
          </div>
        </SidePanel>
      )}
    </>
  );
}
