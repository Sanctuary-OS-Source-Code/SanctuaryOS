import { useState } from "react";
import { useLexicon } from "../LexiconContext";
import { switchWorkspaceSchemaChannel, useStore } from "../store";
import { VAULT_CHIP_CLASS } from "../shared";
import { UniversalCard } from "./universal/UniversalCard";
import { CustomSettingsDropdown } from "../settings-tabs/shared";
import { hasActiveGameDatabase } from "../supabase";

export function SchemaChannelPreferenceCard() {
  const { t } = useLexicon();
  const activeWorkspaceId = useStore((s: any) => s.activeWorkspaceId);
  const userRole = useStore((s: any) => s.userRole);
  const osRole = useStore((s: any) => s.osRole);
  const schemaChannelMeta = useStore((s: any) => s.schemaChannelMeta);
  const pushStatus = useStore((s: any) => s.pushStatus);
  const [switching, setSwitching] = useState(false);

  const inWorkspace = Boolean(
    activeWorkspaceId &&
      activeWorkspaceId !== "default_workspace" &&
      hasActiveGameDatabase()
  );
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

  const isBetaActive = schemaChannelMeta?.effectiveChannel === "beta";

  const options = [
    {
      id: "stable",
      label: canUseBeta
        ? t("schema_channel_stable_opt", "Stable — Live Schema")
        : t(
            "schema_channel_stable_no_beta_opt",
            "Stable — Live Schema (No Beta Flagged)"
          ),
    },
    ...(canUseBeta
      ? [
          {
            id: "beta",
            label: `${t("schema_channel_beta_opt", "Beta — Test Schema")}${
              schemaChannelMeta?.testSchemaVersion
                ? ` (v${schemaChannelMeta.testSchemaVersion})`
                : ""
            }`,
          },
        ]
      : []),
  ];

  const handleChannelChange = async (nextVal: any) => {
    const cleanNext =
      String(nextVal || "stable").toLowerCase() === "beta" ? "beta" : "stable";
    if (cleanNext === "beta" && !canUseBeta) {
      pushStatus(
        t(
          "schema_no_beta_published",
          "No Beta test schema is currently flagged or unlocked for your role."
        ),
        "info"
      );
      return;
    }
    if (cleanNext === schemaChannelMeta?.effectiveChannel || switching) return;

    setSwitching(true);
    try {
      const updated = await switchWorkspaceSchemaChannel(cleanNext);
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

  return (
    <UniversalCard
      headerStyle="inline"
      icon={t("icon_science", "science")}
      isActive={isBetaActive}
      statusColor={isBetaActive ? "warning" : undefined}
      title={t("settings_schema_channel_title", "Master Schema Channel")}
      subtitle={t(
        "settings_schema_channel_desc",
        "Switch between this Spoke's production Live (Stable) directives and authorized Test (Beta) directives before changes are promoted live."
      )}
      actions={
        <span className={VAULT_CHIP_CLASS}>
          <span
            className={`material-symbols-outlined !text-[12px] ${
              isBetaActive ? "text-[var(--warning)]" : "text-[var(--success)]"
            }`}
          >
            {isBetaActive
              ? t("icon_science", "science")
              : t("icon_verified", "verified")}
          </span>
          <span
            className={
              isBetaActive ? "text-[var(--warning)]" : "text-[var(--success)]"
            }
          >
            {isBetaActive
              ? t("schema_channel_beta_chip", "Beta")
              : t("schema_channel_stable_chip", "Stable")}
          </span>
        </span>
      }
      footer={
        <CustomSettingsDropdown
          value={isBetaActive ? "beta" : "stable"}
          onChange={handleChannelChange}
          options={options}
        />
      }
    />
  );
}
