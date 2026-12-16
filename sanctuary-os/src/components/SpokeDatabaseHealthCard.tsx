import { useState, useEffect, useCallback } from "react";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import {
  ActionButton,
  VAULT_CHIP_CLASS,
} from "../shared";
import { UniversalGroup, StatBox } from "./universal/UniversalLayout";
import {
  inspectSpokeDatabaseHealth,
  repairSpokeDatabaseHealth,
  buildSpokeRepairAndUpgradeSql,
  resolveSupabaseSqlEditorUrl,
  countSpokeHealthIssues,
  type SpokeHealthSnapshot,
} from "../utils/spokeHealthClient";

interface SpokeDatabaseHealthCardProps {
  gameId?: string;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  spokeGatewayToken?: string;
  autoRunOnMount?: boolean;
  onHealthResult?: (health: SpokeHealthSnapshot) => void;
}

export function SpokeDatabaseHealthCard({
  gameId,
  supabaseUrl,
  supabaseAnonKey,
  spokeGatewayToken,
  autoRunOnMount = true,
  onHealthResult,
}: SpokeDatabaseHealthCardProps) {
  const { t } = useLexicon();
  const pushStatus = useStore((s: any) => s.pushStatus);

  const [health, setHealth] = useState<SpokeHealthSnapshot | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastRepairs, setLastRepairs] = useState<string[]>([]);

  const canProbe = Boolean(gameId || (supabaseUrl && (supabaseAnonKey || spokeGatewayToken)));

  const handleInspect = useCallback(async () => {
    if (!canProbe) return;
    setInspecting(true);
    setErrorMsg(null);
    try {
      const snap = await inspectSpokeDatabaseHealth({
        gameId,
        supabaseUrl,
        supabaseAnonKey,
        spokeGatewayToken,
      });
      setHealth(snap);
      onHealthResult?.(snap);
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          t("spoke_health_probe_failed", "Unable to query Spoke database health.")
      );
    } finally {
      setInspecting(false);
    }
  }, [canProbe, gameId, supabaseUrl, supabaseAnonKey, spokeGatewayToken, onHealthResult, t]);

  useEffect(() => {
    setHealth(null);
    setErrorMsg(null);
    setLastRepairs([]);
    if (autoRunOnMount && gameId && supabaseUrl) {
      void handleInspect();
    }
  }, [gameId]);

  const handleLiveRepair = async () => {
    if (!gameId) return;
    setRepairing(true);
    setErrorMsg(null);
    try {
      const res = await repairSpokeDatabaseHealth({
        gameId,
        spokeGatewayToken,
      });
      if (res.health) {
        setHealth(res.health);
        onHealthResult?.(res.health);
      }
      if (!res.success) {
        setErrorMsg(
          res.error ||
            t(
              "spoke_health_repair_needs_sql",
              "This Spoke needs a one-time SQL upgrade in Supabase SQL Editor before live self-repair can run."
            )
        );
        return;
      }
      setLastRepairs(res.repairs_applied || []);
      pushStatus(
        t(
          "spoke_health_repaired_toast",
          "Spoke database tables, RLS policies, grants, and schema cache repaired."
        ),
        "success"
      );
    } catch (err: any) {
      setErrorMsg(
        err?.message ||
          t("spoke_health_repair_failed", "Failed to execute Spoke database self-repair.")
      );
    } finally {
      setRepairing(false);
    }
  };

  const handleCopyRepairSql = () => {
    const patch = buildSpokeRepairAndUpgradeSql(health);
    navigator.clipboard.writeText(patch.sql);
    pushStatus(
      patch.mode === "full_bootstrap"
        ? t(
            "spoke_bootstrap_sql_copied_toast",
            "Full Spoke schema.sql bootstrap script copied to clipboard."
          )
        : t(
            "spoke_upgrade_sql_copied_toast",
            "Incremental Spoke Upgrade & Self-Repair SQL copied to clipboard."
          ),
      "success"
    );
  };

  const sqlEditorUrl = resolveSupabaseSqlEditorUrl(supabaseUrl);
  const issueCount = countSpokeHealthIssues(health);
  const rlsAndGrantIssues =
    (health?.rls_disabled_tables?.length || 0) +
    (health?.tables_without_policies?.length || 0) +
    (health?.missing_table_grants?.length || 0) +
    (health?.exposed_internal_tables?.length || 0);
  const tableAndColIssues =
    (health?.missing_tables?.length || 0) + (health?.missing_columns?.length || 0);

  return (
    <UniversalGroup
      title={t("spoke_db_health_group_title", "Database Health, Tables & Permissions")}
      icon={t("icon_health_and_safety", "health_and_safety")}
      headerAction={
        health ? (
          <span className={VAULT_CHIP_CLASS}>
            <span
              className={`material-symbols-outlined !text-[12px] ${
                health.is_healthy ? "text-[var(--success)]" : "text-[var(--warning)]"
              }`}
            >
              {health.is_healthy
                ? t("icon_verified", "verified")
                : t("icon_build_circle", "build_circle")}
            </span>
            <span
              className={
                health.is_healthy ? "text-[var(--success)]" : "text-[var(--warning)]"
              }
            >
              {health.is_healthy
                ? t("spoke_health_status_healthy", "Healthy")
                : `${issueCount} ${t("spoke_health_issues_short", "Attention Needed")}`}
            </span>
          </span>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3 w-full">
        {errorMsg && (
          <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--danger)_30%,transparent)] flex items-start gap-2.5">
            <span className="material-symbols-outlined !text-[17px] text-[var(--danger)] shrink-0 mt-0.5">
              {t("icon_error", "error")}
            </span>
            <span className="text-xs font-bold text-[var(--danger)] leading-relaxed">
              {errorMsg}
            </span>
          </div>
        )}

        {health ? (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full">
              <StatBox
                label={t("spoke_health_stat_schema_ver", "Schema Baseline")}
                value={`v${health.schema_version} / v${health.expected_schema_version}`}
                icon={t("icon_layers", "layers")}
                iconColorClass={
                  health.schema_version >= health.expected_schema_version
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }
              />
              <StatBox
                label={t("spoke_health_stat_tables", "Tables & Columns")}
                value={
                  tableAndColIssues === 0
                    ? `${health.present_public_tables} ${t("verified", "Verified")}`
                    : `${tableAndColIssues} ${t("missing_short", "Missing")}`
                }
                icon={t("icon_table_chart", "table_chart")}
                iconColorClass={
                  tableAndColIssues === 0 ? "text-[var(--success)]" : "text-[var(--danger)]"
                }
              />
              <StatBox
                label={t("spoke_health_stat_permissions", "RLS & Data API Grants")}
                value={
                  !health.health_rpc_installed
                    ? t("spoke_health_rpc_upgrade_needed", "Install v12 Inspector")
                    : rlsAndGrantIssues === 0
                      ? t("spoke_health_rls_locked", "100% Enforced")
                      : `${rlsAndGrantIssues} ${t("spoke_health_drift_short", "Drift Found")}`
                }
                icon={t("icon_shield_lock", "shield_lock")}
                iconColorClass={
                  health.health_rpc_installed && rlsAndGrantIssues === 0
                    ? "text-[var(--success)]"
                    : "text-[var(--warning)]"
                }
              />
              <StatBox
                label={t("spoke_health_stat_gateway", "Gateway & Storage")}
                value={
                  !health.has_gateway_credential
                    ? t("spoke_cred_missing", "No Uplink Token Sealed")
                    : health.missing_storage_buckets.length > 0
                      ? `${health.missing_storage_buckets.length} ${t("spoke_health_missing_buckets", "Missing Buckets")}`
                      : `${health.latency_ms} ms • ${t("verified", "Verified")}`
                }
                icon={t("icon_bolt", "bolt")}
                iconColorClass={
                  health.has_gateway_credential && health.missing_storage_buckets.length === 0
                    ? "text-[var(--accent)]"
                    : "text-[var(--warning)]"
                }
              />
            </div>

            {!health.is_healthy && (
              <div className="p-3.5 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--warning)_28%,transparent)] flex flex-col gap-2 text-xs">
                <div className="flex items-center gap-2 text-[var(--warning)] font-black uppercase tracking-wider text-[11px]">
                  <span className="material-symbols-outlined !text-[16px]">
                    {t("icon_troubleshoot", "troubleshoot")}
                  </span>
                  <span>
                    {t("spoke_health_findings_hdr", "Detected Schema & Permission Drift")}
                  </span>
                </div>
                <div className="flex flex-col gap-1 text-[11px] font-medium text-[var(--subtext)] leading-relaxed">
                  {!health.has_gateway_credential && (
                    <div>
                      • {t("spoke_health_issue_no_token", "No Spoke Gateway Token (spk_gw_...) is sealed in Hub Vault yet.")}
                    </div>
                  )}
                  {health.schema_version < health.expected_schema_version && (
                    <div>
                      • {`${t("spoke_health_issue_version", "Schema version is behind target baseline")} (v${health.schema_version} -> v${health.expected_schema_version}).`}
                    </div>
                  )}
                  {health.missing_tables.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_tables", "Missing tables")}: ${health.missing_tables.join(", ")}`}
                    </div>
                  )}
                  {health.missing_columns.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_columns", "Missing columns")}: ${health.missing_columns.join(", ")}`}
                    </div>
                  )}
                  {health.rls_disabled_tables.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_rls", "Tables with RLS disabled")}: ${health.rls_disabled_tables.join(", ")}`}
                    </div>
                  )}
                  {health.tables_without_policies.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_policies", "Tables missing RLS policies")}: ${health.tables_without_policies.join(", ")}`}
                    </div>
                  )}
                  {health.missing_table_grants.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_grants", "Tables missing Data API role grants")}: ${health.missing_table_grants.join(", ")}`}
                    </div>
                  )}
                  {health.exposed_internal_tables.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_exposed", "Internal tables exposed to Data API roles")}: ${health.exposed_internal_tables.join(", ")}`}
                    </div>
                  )}
                  {health.missing_storage_buckets.length > 0 && (
                    <div>
                      • {`${t("spoke_health_issue_buckets", "Missing storage buckets")}: ${health.missing_storage_buckets.join(", ")}`}
                    </div>
                  )}
                  {!health.health_rpc_installed && (
                    <div>
                      • {t("spoke_health_issue_rpc", "v12 In-Database Health & Self-Repair RPCs not installed yet — copy and run the Upgrade & Repair SQL once.")}
                    </div>
                  )}
                </div>
              </div>
            )}

            {lastRepairs.length > 0 && (
              <div className="p-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--success)_28%,transparent)] flex items-center gap-2 text-[11px] font-bold text-[var(--success)]">
                <span className="material-symbols-outlined !text-[16px] shrink-0">
                  {t("icon_check_circle", "check_circle")}
                </span>
                <span className="truncate">
                  {`${t("spoke_health_repairs_applied_prefix", "Self-repair applied")}: ${lastRepairs.join(", ")}`}
                </span>
              </div>
            )}
          </>
        ) : (
          <p className="text-xs font-medium text-[var(--subtext)] leading-relaxed m-0">
            {inspecting
              ? t(
                  "spoke_health_probing_desc",
                  "Auditing Spoke tables, evolutionary columns, Row-Level Security policies, Data API grants, and storage buckets..."
                )
              : t(
                  "spoke_health_idle_desc",
                  "Run a live health check to verify all 63 Spoke tables, RLS policies, Data API role permissions, and storage buckets—or execute 1-click self-repair."
                )}
          </p>
        )}

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full pt-0.5">
          <ActionButton
            variant="glass"
            icon={inspecting ? t("icon_sync", "sync") : t("icon_network_check", "network_check")}
            label={
              inspecting
                ? t("spoke_health_probing_btn", "Auditing Health...")
                : t("spoke_health_btn_verify", "Verify Database Health")
            }
            disabled={!canProbe || inspecting}
            onClick={handleInspect}
            className="flex-1 justify-center !px-3.5 !py-2.5"
          />

          {gameId && (!health || health.health_rpc_installed) ? (
            <ActionButton
              variant={health && !health.is_healthy ? "accent" : "glass"}
              icon={repairing ? t("icon_sync", "sync") : t("icon_build_circle", "build_circle")}
              label={
                repairing
                  ? t("spoke_health_repairing_btn", "Repairing Database...")
                  : t("spoke_health_btn_live_repair", "Run Live Self-Repair")
              }
              disabled={repairing || inspecting}
              onClick={handleLiveRepair}
              className="flex-1 justify-center !px-3.5 !py-2.5"
            />
          ) : (
            <ActionButton
              variant="accent"
              icon={t("icon_content_copy", "content_copy")}
              label={t("spoke_health_btn_copy_sql", "Copy Upgrade & Repair SQL")}
              onClick={handleCopyRepairSql}
              className="flex-1 justify-center !px-3.5 !py-2.5"
            />
          )}

          <div className="flex items-center gap-2 shrink-0 ml-auto sm:ml-0">
            <ActionButton
              variant="glass"
              iconOnly
              icon={t("icon_content_copy", "content_copy")}
              tooltip={t("spoke_health_btn_copy_sql", "Copy Upgrade & Repair SQL")}
              tooltipAlign="right"
              onClick={handleCopyRepairSql}
            />
            {sqlEditorUrl && (
              <ActionButton
                variant="glass"
                iconOnly
                icon={t("icon_open_in_new", "open_in_new")}
                tooltip={t("spoke_health_btn_open_sql_editor", "Open Supabase SQL Editor")}
                tooltipAlign="right"
                onClick={() => window.open(sqlEditorUrl, "_blank", "noopener,noreferrer")}
              />
            )}
          </div>
        </div>
      </div>
    </UniversalGroup>
  );
}
