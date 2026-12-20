import {
  SidePanel,
  ActionButton,
  ModSearchDropdown,
  EmptyState,
  PanelHeaderGroup,
  PanelHeaderButton,
  CustomTierDropdown,
  getExtensionRegex,
  cleanSearchName,
  DashboardStatTile,
  SidePanelFilterBar,
  StatBox,
  SidePanelHeroCard,
  UniversalGroup,
  fetchAllPaginated,
  openModDossier,
  handleOpenUrl,
  VAULT_CHIP_CLASS,
} from "../shared";
import { openSanctuaryContextMenu, SanctuaryContextMenuItem } from "../shared-components/ContextMenu";
import {
  ElevatedHubLayout,
  HubOverviewLanding,
  HubOverviewSection,
  formatOverviewTabMeta,
  type HubOverviewQuickAction,
} from "../components/layouts/ElevatedHubLayout";
import { CommandScreenSectionHeading } from "./SharedCommandScreenLayout";
import { LiquidGlassAlertCard } from "../components/patch-readiness/LiquidGlassReadinessWidgets";
import { UniversalCard } from "../components/universal/UniversalCard";
import React, { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import { supabase } from "../supabase";
import { useLexicon } from "../LexiconContext";
import { useStore } from "../store";
import { isDesktop } from "../utils/envUtils";
import {
  LabVerificationGate,
  LabVerificationStatus,
  recordVerifiedCertificate,
} from "../components/LabVerificationGate";
import {
  KnownErrorDiagnosisBanner,
  KnownErrorFilterPopoverContent,
  KnownErrorRulesManager,
  KnownErrorSortField,
  useExceptionRules,
  matchExceptionRules,
  NormalizedRuleSeverity,
  synthesizeIssueCauseFromLabReports,
} from "../components/KnownExceptionRules";
import {
  scrubLogUserData,
  formatHumanReadableLogText,
  extractCleanRealLogContent,
  inferRealLogFileName,
  buildFormattedLabReportText,
  extractReportLoadoutFromLogAndContext,
  getCleanModBaseName,
  getModExtensionLabel,
  getModVersionLabel,
} from "../utils/logScrubber";

export function HomesteadDiagnostics({
  modList,
}: {
  modList: any[];
  setStatus?: any;
}) {
  const activeGameSchema = useStore((state: any) => state.activeGameSchema);
  const selectedVersion = useStore((state: any) => state.selectedVersion);

  const { t } = useLexicon();
  const [labReports, setLabReports] = useState<any[]>([]);
  const [allMods, setAllMods] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");

  const [activeReport, setActiveReport] = useState<any | null>(null);
  const [activeReportDate, setActiveReportDate] = useState<string>("");
  const [dependencies, setDependencies] = useState<any[]>([]);
  const [conflictTarget, setConflictTarget] = useState<any | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [isMissingArtifactPanelOpen, setIsMissingArtifactPanelOpen] = useState(false);
  const [testRun, setTestRun] = useState(false);
  const [testPassed, setTestPassed] = useState(true);
  const [testLog, setTestLog] = useState("");
  const [logWatcher, setLogWatcher] = useState<any>(null);
  const [diagSessionStatus, setDiagSessionStatus] = useState<LabVerificationStatus | null>(null);
  const [isDiagVerified, setIsDiagVerified] = useState<boolean>(false);

  const [severity, setSeverity] = useState(4);
  const [resolution, setResolution] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [filterTab, setFilterTab] = useState<"overview" | "pending" | "completed" | "known_errors">("overview");
  const [clearedDrawerOpen, setClearedDrawerOpen] = useState(false);
  const [clearedDrawerFilter, setClearedDrawerFilter] = useState<"all" | "passed" | "unstable" | "failed">("all");
  const [clearedDrawerSearch, setClearedDrawerSearch] = useState("");
  const [knownErrorFilter, setKnownErrorFilter] = useState<"all" | NormalizedRuleSeverity>("all");
  const [knownErrorLabBehavior, setKnownErrorLabBehavior] = useState<"all" | "fails" | "ignored">("all");
  const [knownErrorFileHint, setKnownErrorFileHint] = useState<string>("all");
  const [knownErrorSort, setKnownErrorSort] = useState<KnownErrorSortField>("severity");
  const [visibleCount, setVisibleCount] = useState(100);
  const [submittedLog, setSubmittedLog] = useState<string>("");
  const [diagIssueReason, setDiagIssueReason] = useState<string>("");
  const [selectedVerdict, setSelectedVerdict] = useState<"verified" | "unstable" | "broken">("verified");
  const [diagLogViewTab, setDiagLogViewTab] = useState<"REPORT" | "REAL_LOG">("REPORT");
  const [copiedLogState, setCopiedLogState] = useState(false);
  const [downloadState, setDownloadState] = useState<"idle" | "done">("idle");
  const [triggerCreateRule, setTriggerCreateRule] = useState<number>(0);
  const [triggerCreateGameBug, setTriggerCreateGameBug] = useState<number>(0);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(
    () => typeof window !== "undefined" && window.innerWidth < 768
  );

  useEffect(() => {
    const onResize = () => {
      setIsMobileViewport(window.innerWidth < 768);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const canRunOrEdit = isDesktop() && !isMobileViewport;

  useEffect(() => {
    const fetchData = async () => {
      let { data: logsData, error: logsError } = await supabase
        .from("homestead_lab_logs")
        .select("*, mods(*), mod_versions(dna_hash, version_label)")
        .order("created_at", { ascending: false });

      if (logsError && !logsData) {
        const fallbackRes = await supabase
          .from("homestead_lab_logs")
          .select("*, mods(*)")
          .order("created_at", { ascending: false });
        logsData = fallbackRes.data as any;
      }

      if (logsData) {
        const uniqueModsMap = new Map();
        logsData.forEach((log: any) => {
          let mod = log.mods;
          if (Array.isArray(mod)) mod = mod[0];
          if (!mod || Number(mod?.compliance_tier || 0) > 0) return;

          const effectiveStatus =
            log.status === "pending" && !["verified", "unstable", "broken"].includes(mod.status)
              ? "under_review"
              : ["under_review", "verified", "unstable", "broken"].includes(mod.status)
                ? mod.status
                : "under_review";

          let hash = mod.id;
          let verLabel = mod.latest_version;
          if (log.mod_versions) {
            const mv = Array.isArray(log.mod_versions) ? log.mod_versions[0] : log.mod_versions;
            hash = mv?.dna_hash || hash;
            verLabel = mv?.version_label || verLabel;
          }
          hash = hash || mod.id;

          if (!uniqueModsMap.has(hash)) {
            uniqueModsMap.set(hash, {
              ...mod,
              status: effectiveStatus,
              dna_hash: hash !== mod.id ? hash : mod.dna_hash,
              latest_version: verLabel || mod.latest_version,
              last_report_at: log.created_at,
            });
          }
        });
        const reports = Array.from(uniqueModsMap.values()).sort((a: any, b: any) =>
          (a.name || "").localeCompare(b.name || "")
        );
        setLabReports(reports);
      }

      const { data: mData } = await fetchAllPaginated(() =>
        supabase
          .from("mods")
          .select("id, name, master_author, latest_version, url, file_extension, compliance_tier")
          .order("name")
      );
      if (mData) {
        setAllMods(mData.filter((m: any) => Number(m?.compliance_tier || 0) === 0));
      }
    };
    fetchData();
    return () => {
      if (logWatcher) clearInterval(logWatcher);
    };
  }, [logWatcher]);

  useEffect(() => {
    setDiagLogViewTab("REPORT");
    setDownloadState("idle");
    let cancelled = false;

    if (activeReport) {
      setActiveReportDate(activeReport.last_report_at || new Date().toISOString());
      setSelectedVerdict(
        activeReport.status === "broken"
          ? "broken"
          : activeReport.status === "unstable"
            ? "unstable"
            : "verified"
      );
      const existingReason = String(activeReport.status_reason || "").trim();
      setDiagIssueReason(
        existingReason && !/^\[ARCHITECT\b/i.test(existingReason) ? existingReason : ""
      );

      // Immediately seed from local/cloud twin & test history while async queries run
      const initialLoadout = extractReportLoadoutFromLogAndContext({
        targetMod: activeReport,
        modList,
        allMods,
        activeGameSchema,
      });
      setDependencies(initialLoadout.dependencies);
      setConflictTarget(initialLoadout.conflictTarget);

      (async () => {
        try {
          const [logRes, depRes, twinChildRes, twinParentRes, addonRes, conflictARes, conflictBRes] =
            await Promise.all([
              supabase
                .from("homestead_lab_logs")
                .select("*")
                .eq("mod_id", activeReport.id)
                .order("created_at", { ascending: false })
                .limit(5),
              supabase
                .from("mod_dependencies")
                .select("parent_id")
                .eq("child_id", activeReport.id),
              supabase
                .from("mod_relationships")
                .select("child_id")
                .eq("parent_id", activeReport.id)
                .eq("relationship_type", "twin"),
              supabase
                .from("mod_relationships")
                .select("parent_id")
                .eq("child_id", activeReport.id)
                .eq("relationship_type", "twin"),
              supabase
                .from("mod_relationships")
                .select("parent_id")
                .eq("child_id", activeReport.id)
                .eq("relationship_type", "addon"),
              supabase
                .from("logical_conflicts")
                .select("mod_b_id, mod_b")
                .eq("mod_a_id", activeReport.id)
                .limit(5),
              supabase
                .from("logical_conflicts")
                .select("mod_a_id, mod_a")
                .eq("mod_b_id", activeReport.id)
                .limit(5),
            ]);

          if (cancelled) return;

          const relatedDepIds = Array.from(
            new Set([
              ...(depRes.data?.map((r: any) => String(r.parent_id)) || []),
              ...(twinChildRes.data?.map((r: any) => String(r.child_id)) || []),
              ...(twinParentRes.data?.map((r: any) => String(r.parent_id)) || []),
              ...(addonRes.data?.map((r: any) => String(r.parent_id)) || []),
            ].filter(Boolean))
          );

          let dbDepMods: any[] = [];
          if (relatedDepIds.length > 0) {
            const matchedFromAll = allMods.filter((m) =>
              relatedDepIds.includes(String(m.id))
            );
            if (matchedFromAll.length === relatedDepIds.length) {
              dbDepMods = matchedFromAll;
            } else {
              const { data: fetchedRelMods } = await supabase
                .from("mods")
                .select("id, name, master_author, latest_version, url, file_extension")
                .in("id", relatedDepIds);
              if (fetchedRelMods) dbDepMods = fetchedRelMods;
            }
          }

          let dbConflictCandidate: any = null;
          const firstConflictId =
            conflictARes.data?.[0]?.mod_b_id || conflictBRes.data?.[0]?.mod_a_id;
          const firstConflictName =
            conflictARes.data?.[0]?.mod_b || conflictBRes.data?.[0]?.mod_a;
          if (firstConflictId) {
            dbConflictCandidate =
              allMods.find((m) => String(m.id) === String(firstConflictId)) || null;
          } else if (firstConflictName) {
            dbConflictCandidate = firstConflictName;
          }

          const logRow = logRes.data?.[0];
          const combinedLogText = logRow
            ? scrubLogUserData(logRow.log_text || logRow.log_snippet || "")
            : "";

          if (logRow?.created_at) {
            setActiveReportDate(logRow.created_at);
          }
          setSubmittedLog(combinedLogText);

          const existingReason = String(activeReport.status_reason || "").trim();
          const hasCustomReason =
            Boolean(existingReason) && !/^\[ARCHITECT\b/i.test(existingReason);
          if (!hasCustomReason && Array.isArray(logRes.data) && logRes.data.length > 0) {
            const synth = synthesizeIssueCauseFromLabReports(
              logRes.data,
              activeGameSchema,
              {
                fixPrefix: t("fix_prefix", "Fix"),
                notePrefix: t("tester_note_label", "Tester Note"),
              }
            );
            if (!cancelled) {
              if (synth.summary) setDiagIssueReason(synth.summary);
              if (
                activeReport.status === "under_review" &&
                (synth.suggestedStatus === "broken" ||
                  synth.suggestedStatus === "unstable")
              ) {
                setSelectedVerdict(synth.suggestedStatus);
              }
            }
          }

          const resolvedLoadout = extractReportLoadoutFromLogAndContext({
            targetMod: activeReport,
            testerNote: logRow?.tester_note,
            logText: logRow?.log_text || logRow?.log_snippet,
            explicitDependencies: dbDepMods,
            explicitConflictTarget: dbConflictCandidate,
            modList,
            allMods,
            activeGameSchema,
          });

          setDependencies(resolvedLoadout.dependencies);
          setConflictTarget(resolvedLoadout.conflictTarget);
        } catch (err) {
          console.warn("Could not hydrate report context:", err);
        }
      })();
    } else {
      setSubmittedLog("");
      setDependencies([]);
      setConflictTarget(null);
    }

    return () => {
      cancelled = true;
    };
  }, [activeReport, allMods, modList, activeGameSchema]);

  useEffect(() => {
    setVisibleCount(100);
  }, [searchTerm, filterTab]);

  const closePanel = () => {
    if (isLoading) return;
    setActiveReport(null);
    setDependencies([]);
    setConflictTarget(null);
    setTestRun(false);
    setTestPassed(true);
    setTestLog("");
    setSubmittedLog("");
  };

  const handleSelectDependency = (mod: any) => {
    if (!dependencies.find((d) => d.id === mod.id)) {
      setDependencies([...dependencies, mod]);
    }
  };

  const handleRemoveDependency = (id: string) => {
    setDependencies(dependencies.filter((d) => d.id !== id));
  };

  const isModMissingLocally = (modName: string) => {
    return !modList.find(
      (m) =>
        m.name === modName ||
        m.displayName === modName ||
        (m.name || "")
          .split(/[\\/]/)
          .pop()
          ?.replace(getExtensionRegex(activeGameSchema), "")
          .toLowerCase() === (modName || "").toLowerCase()
    );
  };

  const runSimulation = async () => {
    if (!activeReport) return;
    if (isModMissingLocally(activeReport.name)) return;
    setIsLoading(true);
    setTestRun(false);
    setTestLog("");

    try {
      let depPaths: string[] = [];
      const ids = [
        activeReport.id,
        ...dependencies.map((d) => d.id),
        conflictTarget?.id,
      ].filter(Boolean);

      if (ids.length > 0) {
        const orQuery = ids.map((id) => `child_id.eq.${id}`).join(",");
        const orParentQuery = ids.map((id) => `parent_id.eq.${id}`).join(",");

        const { data: depLinks } = await supabase
          .from("mod_dependencies")
          .select("parent_id, child_id")
          .or(orQuery);
        const { data: twinLinks } = await supabase
          .from("mod_relationships")
          .select("child_id")
          .or(orParentQuery)
          .eq("relationship_type", "twin");
        const { data: addonLinks } = await supabase
          .from("mod_relationships")
          .select("parent_id")
          .or(orQuery)
          .eq("relationship_type", "addon");

        const allIds = new Set<string>();
        if (depLinks) depLinks.forEach((l: any) => allIds.add(l.parent_id));
        if (twinLinks) twinLinks.forEach((l: any) => allIds.add(l.child_id));
        if (addonLinks) addonLinks.forEach((l: any) => allIds.add(l.parent_id));

        if (allIds.size > 0) {
          const { data: depMods } = await supabase
            .from("mods")
            .select("name")
            .in("id", Array.from(allIds));
          if (depMods) depPaths = depMods.map((m: any) => m.name);
        }
      }

      const config: any = await invoke("get_saved_coordinates");
      await invoke("evacuate_to_shelter");

      const rawDeploySet = new Set([
        activeReport.physical_path || activeReport.name,
        ...dependencies.map((d) => d.physical_path || d.name),
        ...(conflictTarget
          ? [conflictTarget.physical_path || conflictTarget.name]
          : []),
        ...depPaths,
      ]);

      const deployMods = Array.from(rawDeploySet).map((modName: string) => {
        const modObj = (modList || []).find((m: any) => {
          if (m.isVirtual) return false;
          if (m.name === modName || m.displayName === modName) return true;
          const mBase = m.name
            .split(/[\\/]/)
            .pop()
            ?.replace(getExtensionRegex(activeGameSchema), "")
            .toLowerCase();
          const targetBase = modName
            .split(/[\\/]/)
            .pop()
            ?.replace(getExtensionRegex(activeGameSchema), "")
            .toLowerCase();
          return mBase && targetBase && mBase === targetBase;
        });
        return { path: modObj ? modObj.name : modName, allow_write: true };
      });

      await invoke("deploy_playset_bulk", {
        mods: deployMods,
        modsPath: config.mods_path,
        vaultPath: config.vault_path,
      });

      const dPath =
        config.docs_path?.trim() ||
        config.mods_path.replace(/[\\/]+(?:mods|_mods|data|paks|~mods|plugins|scripts)[\\/]*$/i, "") ||
        config.mods_path;
      await invoke("airgap_saves", { docsPath: dPath, enable: true });
      await invoke("clear_old_logs", { docsPath: dPath });

      const targetHash =
        activeReport.dna_hash || activeReport.hash || activeReport.id;
      try {
        const initSt = await invoke<LabVerificationStatus>(
          "start_lab_verification_session",
          {
            dnaHash: String(targetHash),
            modName: activeReport.name || "Diagnostic Target",
            docsPath: dPath,
            vaultPath: config.vault_path || "",
          }
        );
        setDiagSessionStatus(initSt);
      } catch {}

      await invoke("launch_game", {
        livePath: config.live_path,
        modsPath: config.mods_path,
        disabledDlc: useStore.getState().maskedDLC,
        gameSchema: useStore.getState().activeGameSchema,
      });

      const interval = setInterval(async () => {
        try {
          const st = await invoke<LabVerificationStatus | null>(
            "poll_lab_verification_session"
          );
          if (st) {
            setDiagSessionStatus(st);
            if (st.stage === "VERIFIED" && st.certificate) {
              setIsDiagVerified(true);
              await recordVerifiedCertificate(st.certificate);
            } else if (st.stage === "FAILED") {
              setTestPassed(false);
              setTestLog(scrubLogUserData(st.error_log || "Simulation Failed"));
              setTestRun(true);
              setIsLoading(false);
              clearInterval(interval);
              setLogWatcher(null);
              await invoke("teardown_lab_sandbox_session", { docsPath: dPath, closeGame: false });
              return;
            }
          }
        } catch {}

        const res = await invoke<string>("scan_game_logs", { docsPath: dPath });
        if (res !== "Clean") {
          setTestPassed(false);
          setTestLog(scrubLogUserData(res));
          setTestRun(true);
          setIsLoading(false);
          clearInterval(interval);
          setLogWatcher(null);
          await invoke("teardown_lab_sandbox_session", { docsPath: dPath, closeGame: false });
        }
      }, 1000);
      setLogWatcher(interval);
    } catch (err) {
      console.error(err);
      setIsLoading(false);
    }
  };

  const persistDiagnosticOutcome = async (
    modId: string,
    finalStatus: "verified" | "unstable" | "broken",
    reasonText?: string | null
  ) => {
    const cleanReason = (reasonText ?? diagIssueReason ?? "").trim();
    const nextReason = finalStatus === "verified" ? null : cleanReason || null;
    await supabase
      .from("mods")
      .update({ status: finalStatus, status_reason: nextReason })
      .eq("id", modId);
    const { data: pendingUpdated } = await supabase
      .from("homestead_lab_logs")
      .update({ status: finalStatus })
      .eq("mod_id", modId)
      .in("status", ["pending", "under_review"])
      .select("id");
    if (!pendingUpdated || pendingUpdated.length === 0) {
      const { data: latestLogs } = await supabase
        .from("homestead_lab_logs")
        .select("id")
        .eq("mod_id", modId)
        .order("created_at", { ascending: false })
        .limit(1);
      if (latestLogs?.[0]?.id) {
        await supabase
          .from("homestead_lab_logs")
          .update({ status: finalStatus })
          .eq("id", latestLogs[0].id);
      }
    }
    setLabReports((prev) =>
      prev.map((r) =>
        r.id === modId ? { ...r, status: finalStatus, status_reason: nextReason } : r
      )
    );
    setActiveReport((prev: any) =>
      prev && prev.id === modId
        ? { ...prev, status: finalStatus, status_reason: nextReason }
        : prev
    );
  };

  const saveIssueVerdict = async (verdict: "verified" | "unstable" | "broken") => {
    if (!activeReport?.id) return;
    setSelectedVerdict(verdict);
    await persistDiagnosticOutcome(activeReport.id, verdict, diagIssueReason);
    useStore
      .getState()
      .pushStatus(
        t(
          "diag_verdict_saved_toast",
          "Diagnostic verdict and issue details saved."
        ),
        "success"
      );
  };

  const concludeTest = async (
    verdictOrPassed: boolean | "verified" | "unstable" | "broken"
  ) => {
    if (logWatcher) clearInterval(logWatcher);
    setDiagSessionStatus(null);
    try {
      const config: any = await invoke("get_saved_coordinates");
      const dPath =
        config.docs_path?.trim() ||
        config.mods_path.replace(/[\\/]+(?:mods|_mods|data|paks|~mods|plugins|scripts)[\\/]*$/i, "") ||
        config.mods_path;
      await invoke("teardown_lab_sandbox_session", { docsPath: dPath, closeGame: false });
      await invoke("airgap_saves", { docsPath: dPath, enable: false });
    } catch {}

    const finalStatus: "verified" | "unstable" | "broken" =
      typeof verdictOrPassed === "boolean"
        ? verdictOrPassed
          ? "verified"
          : "broken"
        : verdictOrPassed;

    setTestPassed(finalStatus === "verified");
    setTestRun(true);
    setIsLoading(false);
    setSelectedVerdict(finalStatus);

    if (activeReport?.id) {
      await persistDiagnosticOutcome(activeReport.id, finalStatus, diagIssueReason);
    }
    closePanel();

    const lastSet = localStorage.getItem(
      `sanctuary_${useStore.getState().activeWorkspaceId || "default"}_active_set`
    );
    if (lastSet) {
      const config: any = await invoke("get_saved_coordinates");
      const playsets = useStore.getState().playSets;
      if (playsets) {
        const activeSet = playsets.find((s: any) => s.name === lastSet);
        if (activeSet) {
          const deployMods: any[] = [];
          activeSet.mods.forEach((modName: string) => {
            const modObj = modList.find(
              (m: any) => m.name === modName || m.displayName === modName
            );

            let tPath = null;
            let virtualParent = modObj?.isVirtual ? modObj : null;
            let parsedStructure = virtualParent?.folder_structure;
            if (typeof parsedStructure === "string") {
              try {
                parsedStructure = JSON.parse(parsedStructure);
              } catch {}
            }

            if (!virtualParent) {
              const normalize = (s: string) =>
                s.replace(/[^a-z0-9]/gi, "").toLowerCase();
              const cleanModName =
                modName
                  .split(/[\\/]/)
                  .pop()
                  ?.replace(getExtensionRegex(activeGameSchema), "") || "";

              for (const m of modList || []) {
                if (m.isVirtual && m.folder_structure) {
                  let struct = m.folder_structure;
                  if (typeof struct === "string") {
                    try {
                      struct = JSON.parse(struct);
                    } catch {
                      continue;
                    }
                  }
                  if (Array.isArray(struct)) {
                    const getPath = (
                      structure: any[],
                      targetName: string,
                      currentPath = ""
                    ): string | null => {
                      for (const node of structure) {
                        const nodePath = currentPath
                          ? `${currentPath}/${node.name}`
                          : node.name;
                        if (node.type === "file") {
                          if (node.assignedModId === targetName) return nodePath;
                          if (
                            node.assignedModName &&
                            normalize(node.assignedModName) === normalize(targetName)
                          )
                            return nodePath;
                          if (normalize(node.name) === normalize(targetName))
                            return nodePath;
                          if (
                            normalize(
                              node.name
                                .replace(getExtensionRegex(activeGameSchema), "")
                                .replace(/\.(cfg|ini|json|toml|yaml|yml|xml)$/i, "")
                            ) === normalize(targetName)
                          )
                            return nodePath;
                        }
                        if (node.children) {
                          const result = getPath(node.children, targetName, nodePath);
                          if (result) return result;
                        }
                      }
                      return null;
                    };

                    let foundPath =
                      getPath(struct, cleanModName) || getPath(struct, modName);
                    if (!foundPath && modObj?.dbId)
                      foundPath = getPath(struct, String(modObj.dbId));

                    if (foundPath) {
                      virtualParent = m;
                      parsedStructure = struct;
                      const ext = modName.includes(".")
                        ? modName.split(".").pop()
                        : "";
                      if (
                        ext &&
                        !foundPath.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
                      ) {
                        tPath = `${foundPath}.${ext}`;
                      } else {
                        tPath = foundPath;
                      }
                      break;
                    }
                  }
                }
              }

              if (!virtualParent) {
                virtualParent = (modList || []).find((m: any) => {
                  if (!m.isVirtual || !m.flavors) return false;
                  const targetBaseName = normalize(
                    modName
                      .split(/[\\/]/)
                      .pop()
                      ?.replace(getExtensionRegex(activeGameSchema), "")
                      .replace(/\.(cfg|ini|json|toml|yaml|yml|xml)$/i, "") || ""
                  );
                  return m.flavors.some((f: any) => {
                    const cleanF = normalize(
                      f.name
                        .split(/[\\/]/)
                        .pop()
                        ?.replace(getExtensionRegex(activeGameSchema), "")
                        .replace(/\.(cfg|ini|json|toml|yaml|yml|xml)$/i, "") || ""
                    );
                    return cleanF === targetBaseName;
                  });
                });
                if (virtualParent) {
                  parsedStructure = virtualParent.folder_structure;
                  if (typeof parsedStructure === "string") {
                    try {
                      parsedStructure = JSON.parse(parsedStructure);
                    } catch {}
                  }
                }
              }
            }

            if (modObj && modObj.isVirtual) {
              deployMods.push({
                path: modObj.name,
                allow_write: true,
                folder_structure: parsedStructure || null,
                target_path: null,
              });
            } else {
              deployMods.push({
                path: virtualParent
                  ? `${virtualParent.name}/${modName}`
                  : modName,
                allow_write: true,
                target_path: tPath || modName,
              });
            }
          });
          await invoke("deploy_playset_bulk", {
            mods: deployMods,
            modsPath: config.mods_path,
            vaultPath: config.vault_path,
          });
          return;
        }
      }
    }
    await invoke("evacuate_to_shelter");
  };

  const submitToNexus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReport || !conflictTarget) return;
    setIsSubmitting(true);
    await supabase.from("logical_conflicts").insert([
      {
        mod_a_id: activeReport.id,
        mod_b_id: conflictTarget.id,
        severity_rank: severity,
        resolution_note: resolution,
      },
    ]);
    setIsSubmitting(false);
    setTestRun(false);
    setTestLog("");
    setResolution("");
  };

  const seenLabNames = new Set<string>();
  const uniqueLabReports = labReports.filter((mod) => {
    if (!mod.name) return true;
    const lowerName = String(mod.name).toLowerCase();
    if (seenLabNames.has(lowerName)) return false;
    seenLabNames.add(lowerName);
    return true;
  });

  const openClearedDrawer = (initialFilter: "all" | "passed" | "unstable" | "failed") => {
    setClearedDrawerFilter(initialFilter);
    setClearedDrawerSearch(searchTerm);
    setClearedDrawerOpen(true);
  };

  const sortReportsByRecent = (list: any[]) =>
    [...list].sort((a, b) => {
      const timeA = new Date(a?.last_report_at || a?.updated_at || 0).getTime();
      const timeB = new Date(b?.last_report_at || b?.updated_at || 0).getTime();
      if (timeB !== timeA) return timeB - timeA;
      return String(a?.name || "").localeCompare(String(b?.name || ""));
    });

  const allPendingReports = sortReportsByRecent(
    uniqueLabReports.filter((mod: any) => mod.status === "under_review")
  );
  const allCompletedReports = sortReportsByRecent(
    uniqueLabReports.filter((mod: any) => mod.status !== "under_review")
  );
  const allPassedReports = allCompletedReports.filter(
    (mod: any) => mod.status === "verified"
  );
  const allUnstableReports = allCompletedReports.filter(
    (mod: any) => mod.status === "unstable"
  );
  const allFailedReports = allCompletedReports.filter(
    (mod: any) => mod.status === "broken" || mod.status === "corrupted"
  );
  const failedDiagnosticReports = uniqueLabReports.filter(
    (mod: any) =>
      mod.status === "broken" ||
      mod.status === "corrupted" ||
      mod.status === "unstable"
  );
  const attentionReportMap = new Map<string, any>();
  [...allPendingReports, ...failedDiagnosticReports].forEach((mod: any) => {
    const key = String(mod?.id || mod?.dna_hash || mod?.name || "");
    if (key && !attentionReportMap.has(key)) attentionReportMap.set(key, mod);
  });
  const attentionReports = Array.from(attentionReportMap.values());
  const hasDiagnosticDanger = failedDiagnosticReports.some(
    (m: any) => m.status === "broken" || m.status === "corrupted"
  );

  const filteredReports = sortReportsByRecent(
    uniqueLabReports.filter(
      (mod) =>
        (mod.name || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
        (mod.master_author || "").toLowerCase().includes(searchTerm.toLowerCase())
    )
  );

  const pendingReports = filteredReports.filter(
    (mod: any) => mod.status === "under_review"
  );
  const completedReports = filteredReports.filter(
    (mod: any) => mod.status !== "under_review"
  );
  const passedReports = completedReports.filter(
    (mod: any) => mod.status === "verified"
  );
  const unstableReports = completedReports.filter(
    (mod: any) => mod.status === "unstable"
  );
  const failedReports = completedReports.filter(
    (mod: any) => mod.status === "broken" || mod.status === "corrupted"
  );
  const clearedDrawerReports = (() => {
    const base =
      clearedDrawerFilter === "passed"
        ? allPassedReports
        : clearedDrawerFilter === "unstable"
          ? allUnstableReports
          : clearedDrawerFilter === "failed"
            ? allFailedReports
            : allCompletedReports;
    const q = clearedDrawerSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (mod: any) =>
        String(mod?.name || "").toLowerCase().includes(q) ||
        String(mod?.master_author || "").toLowerCase().includes(q) ||
        String(mod?.status_reason || "").toLowerCase().includes(q)
    );
  })();
  const activeExceptionRules = useExceptionRules(activeGameSchema);

  const tabs = [
    {
      id: "overview",
      label: t("overview", "Overview") || "Overview",
      ...formatOverviewTabMeta({
        issueCount: attentionReports.length,
        fallbackNumber: uniqueLabReports.length,
        hasDanger: hasDiagnosticDanger,
        t,
      }),
    },
    {
      id: "pending",
      label: t("pending", "Pending") || "Pending",
      icon: t("icon_schedule", "schedule"),
      number: allPendingReports.length.toString(),
    },
    {
      id: "completed",
      label: t("cleared", "Cleared"),
      icon: t("icon_check_circle", "check_circle"),
      number: allCompletedReports.length.toString(),
    },
    {
      id: "known_errors",
      label: t("exc_rules_user_tab_title", "Known Errors"),
      icon: t("icon_rule_settings", "rule_settings"),
      number: activeExceptionRules.length.toString(),
    },
  ];

  const renderDiagnosticCard = (mod: any, compact = false) => {
    const isVerified = mod.status === "verified";
    const isBroken = mod.status === "broken" || mod.status === "corrupted";
    const isUnstable = mod.status === "unstable";
    const modExt = getModExtensionLabel(mod, activeGameSchema, modList);
    const modVer = getModVersionLabel(mod, modList);
    const reportDate = mod.last_report_at || mod.updated_at;

    const statusIcon = isBroken
      ? t("icon_error", "error")
      : isUnstable
        ? t("icon_warning", "warning")
        : isVerified
          ? t("icon_check_circle", "check_circle")
          : t("icon_schedule", "schedule");
    const statusIconColor = isBroken
      ? "text-[var(--danger)]"
      : isUnstable
        ? "text-[var(--warning)]"
        : isVerified
          ? "text-[var(--success)]"
          : "text-[var(--accent)]";
    const statusLabel = isBroken
      ? t("status_corrupted", "Corrupted")
      : isUnstable
        ? t("status_unstable", "Unstable")
        : isVerified
          ? t("verified", "Verified")
          : t("status_pending_review", "Pending Review");

    return (
      <UniversalCard
        key={mod.id}
        onClick={() => setActiveReport(mod)}
        onContextMenu={(e) => {
          const menuItems: SanctuaryContextMenuItem[] = [
            {
              label: t("btn_view", "View"),
              icon: t("icon_visibility", "visibility"),
              onClick: () => setActiveReport(mod),
            },
            {
              label: t("btn_inspect", "Inspect {Mod}"),
              icon: t("icon_open_in_new", "open_in_new"),
              onClick: () => openModDossier({ ...mod, isNexusView: true }),
            },
            {
              label: t("verified", "Verified"),
              icon: t("icon_verified", "verified"),
              variant: "success",
              dividerBefore: true,
              onClick: async () => {
                await persistDiagnosticOutcome(mod.id, "verified", null);
              },
            },
            {
              label: t("status_unstable", "Unstable"),
              icon: t("icon_warning", "warning"),
              variant: "warning",
              onClick: async () => {
                await persistDiagnosticOutcome(mod.id, "unstable", mod.status_reason);
              },
            },
            {
              label: t("status_corrupted", "Corrupted"),
              icon: t("icon_error", "error"),
              variant: "danger",
              onClick: async () => {
                await persistDiagnosticOutcome(mod.id, "broken", mod.status_reason);
              },
            },
            {
              label: t("copy", "Copy"),
              icon: t("icon_content_copy", "content_copy"),
              dividerBefore: true,
              onClick: () => navigator.clipboard?.writeText(getCleanModBaseName(mod)),
            },
          ];
          openSanctuaryContextMenu(e, {
            title: getCleanModBaseName(mod),
            items: menuItems,
          });
        }}
        layout={compact ? "vertical-compact" : "vertical"}
        icon={
          isBroken
            ? t("icon_bug_report", "bug_report")
            : isUnstable
              ? t("icon_warning", "warning")
              : isVerified
                ? t("icon_verified", "verified")
                : t("icon_science", "science")
        }
        imageOverlay={
          <div className="absolute top-3 left-3 flex flex-wrap gap-1.5 max-w-[75%] z-30 pointer-events-none">
            <div className={VAULT_CHIP_CLASS}>
              <span className={`material-symbols-outlined !text-[12px] ${statusIconColor}`}>
                {statusIcon}
              </span>
              <span>{statusLabel}</span>
            </div>
          </div>
        }
        title={getCleanModBaseName(mod)}
        subtitle={
          mod.master_author
            ? `${t("by_prefix", "By")} ${mod.master_author}`
            : t("target_engine_core", "Target: Engine Core Only")
        }
        badges={
          <>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                {modExt.toLowerCase().includes("script")
                  ? t("icon_terminal", "terminal")
                  : t("icon_deployed_code", "deployed_code")}
              </span>
              <span>{modExt}</span>
            </div>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_memory", "memory")}
              </span>
              <span>{`${t("auto_v", "v")}${modVer}`}</span>
            </div>
            <div className={VAULT_CHIP_CLASS}>
              <span className="material-symbols-outlined !text-[12px] text-[var(--subtext)]">
                {t("icon_sports_esports", "sports_esports")}
              </span>
              <span>{selectedVersion || t("unknown", "Unknown")}</span>
            </div>
          </>
        }
        footer={
          <div className="flex items-center justify-between w-full text-[10px] font-black uppercase tracking-widest text-[var(--subtext)]">
            <span className="flex items-center gap-1.5 truncate pr-2 opacity-75">
              <span className="material-symbols-outlined !text-[13px] text-[var(--subtext)]">
                {t("icon_calendar_today", "calendar_today")}
              </span>
              <span>
                {reportDate
                  ? new Date(reportDate).toLocaleDateString([], {
                      month: "short",
                      day: "numeric",
                    })
                  : t("pending", "Pending")}
              </span>
            </span>
            <span className="text-[10px] font-black text-[var(--text)] group-hover:text-[var(--accent)] uppercase tracking-widest transition-all flex items-center gap-1 opacity-0 group-hover:opacity-100 translate-x-2 group-hover:translate-x-0 shrink-0">
              {t("btn_view", "View")} <span className="text-base leading-none">&rarr;</span>
            </span>
          </div>
        }
      />
    );
  };

  const renderLanding = () => {
    const quickActions: HubOverviewQuickAction[] = [
      {
        id: "jump_pending",
        icon: t("icon_schedule", "schedule"),
        title: t("pending", "Pending"),
        subtitle: `${allPendingReports.length} ${t(
          "diagnostics_qa_pending_sub",
          "Pending {Lab} diagnostic reports"
        )}`,
        isAlert: allPendingReports.length > 0,
        iconColorClass: "text-[var(--warning)]",
        onClick: () => setFilterTab("pending"),
      },
      {
        id: "inspect_next_diag",
        icon: t("icon_science", "science"),
        title: t("diagnostics_qa_next_title", "Inspect Next Report"),
        subtitle: attentionReports[0]
          ? getCleanModBaseName(attentionReports[0])
          : t("no_pending", "No Pending Reports"),
        isAlert: hasDiagnosticDanger,
        iconColorClass: "text-[var(--accent)]",
        onClick: () => {
          if (attentionReports[0]) {
            setActiveReport(attentionReports[0]);
          } else {
            setFilterTab("pending");
          }
        },
      },
      {
        id: "jump_known_errors",
        icon: t("icon_rule_settings", "rule_settings"),
        title: t("exc_rules_user_tab_title", "Known Errors"),
        subtitle: `${activeExceptionRules.length} ${t(
          "diagnostics_qa_rules_sub",
          "Active schema exception signatures"
        )}`,
        iconColorClass: "text-[var(--accent)]",
        onClick: () => setFilterTab("known_errors"),
      },
      {
        id: "jump_completed",
        icon: t("icon_check_circle", "check_circle"),
        title: t("cleared", "Cleared"),
        subtitle: `${allCompletedReports.length} ${t(
          "diagnostics_qa_completed_sub",
          "Cleared certification dossiers"
        )}`,
        iconColorClass: "text-[var(--success)]",
        onClick: () => setFilterTab("completed"),
      },
      ...(canRunOrEdit
        ? [
            {
              id: "add_known_error_rule",
              icon: t("icon_add", "add"),
              title: t("exc_rules_btn_add_rule", "Add Known Error Rule"),
              subtitle: t(
                "diagnostics_qa_add_rule_sub",
                "Author a new exception log signature"
              ),
              iconColorClass: "text-[var(--accent)]",
              onClick: () => {
                setFilterTab("known_errors");
                setTriggerCreateRule((v) => v + 1);
              },
            },
          ]
        : []),
    ];

    return (
      <HubOverviewLanding
        needsAttention={attentionReports.slice(0, 3).map((mod: any) =>
          renderDiagnosticCard(mod)
        )}
        needsAttentionSubtitle={t(
          "diagnostics_overview_attention_sub",
          "Unresolved {Lab} diagnostic reports and failed certification runs requiring triage"
        )}
        needsAttentionSeverity={hasDiagnosticDanger ? "danger" : "warning"}
        quickActions={quickActions}
      >
        <HubOverviewSection
          icon={t("icon_schedule", "schedule")}
          iconColorClass="text-[var(--accent)]"
          title={t("recent_pending", "Recent Pending") || "Recent Pending"}
          subtitle={t(
            "diagnostics_overview_pending_sub",
            "{Lab} crash dossiers and loadout reports awaiting verification"
          )}
          onJump={() => setFilterTab("pending")}
          jumpTooltip={t("pending", "Pending")}
          isEmpty={allPendingReports.length === 0}
          emptyIcon={t("icon_check_circle", "check_circle")}
          emptyTitle={t("no_pending", "No Pending") || "No Pending Reports"}
        >
          {allPendingReports.slice(0, 3).map((mod: any) => renderDiagnosticCard(mod))}
        </HubOverviewSection>

        <HubOverviewSection
          icon={t("icon_check_circle", "check_circle")}
          iconColorClass="text-[var(--success)]"
          title={t("diag_recent_cleared", "Recent Cleared")}
          subtitle={t(
            "diagnostics_overview_completed_sub",
            "Cleared {Lab} certification runs and diagnostic verdicts"
          )}
          onJump={() => setFilterTab("completed")}
          jumpTooltip={t("cleared", "Cleared")}
          isEmpty={allCompletedReports.length === 0}
          emptyIcon={t("icon_history", "history")}
          emptyTitle={t("no_history", "No History") || "No History"}
        >
          {allCompletedReports.slice(0, 3).map((mod: any) => renderDiagnosticCard(mod))}
        </HubOverviewSection>
      </HubOverviewLanding>
    );
  };

  const activeRawLog = scrubLogUserData(testLog || submittedLog || "");
  const activeMatchedRules = matchExceptionRules(activeRawLog, activeGameSchema);
  const formattedDiagReportText = activeReport
    ? buildFormattedLabReportText({
        reportNumber: 1,
        date: activeReportDate
          ? new Date(activeReportDate).toLocaleString()
          : new Date().toLocaleString(),
        gameVersion: selectedVersion || "Local",
        targetMod: activeReport,
        conflictTarget,
        stagedExtras: dependencies,
        matchedRules: activeMatchedRules,
        rawLogText: activeRawLog,
        errorFound: activeReport.status !== "verified" && Boolean(activeRawLog || !testPassed),
        verified: activeReport.status === "verified" || (testRun && testPassed),
        activeGameSchema,
        modList,
      })
    : "";
  const realEngineLogContent = formatHumanReadableLogText(
    extractCleanRealLogContent(activeRawLog)
  );
  const inferredLogFileName = inferRealLogFileName(activeRawLog);
  const activeTextToCopy =
    diagLogViewTab === "REAL_LOG"
      ? realEngineLogContent
      : formattedDiagReportText || formatHumanReadableLogText(activeRawLog);

  const handleDownloadDiagReport = async () => {
    if (!activeReport) return;
    try {
      const defaultFileName = `Lab_Report_1.txt`;
      const path = await save({
        defaultPath: defaultFileName,
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (path) {
        await writeTextFile(path, formattedDiagReportText);
        if (activeRawLog.trim().length > 0) {
          const lastSepIdx = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
          const dirPath = lastSepIdx >= 0 ? path.slice(0, lastSepIdx + 1) : "";
          const baseFileName = (
            lastSepIdx >= 0 ? path.slice(lastSepIdx + 1) : path
          ).replace(/\.txt$/i, "");
          const companionPath = `${dirPath}${baseFileName}_${inferredLogFileName}`;
          await writeTextFile(
            companionPath,
            extractCleanRealLogContent(activeRawLog)
          );
        }
        setDownloadState("done");
      }
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <>
      <ElevatedHubLayout
        headerTitle={t("tab_diagnostics", "Diagnostics") || "Lab"}
        headerSubtitle={
          t("lab_diagnostics_desc", "Automated lab testing and diagnostics") || "Automated lab testing and diagnostics"
        }
        headerIcon={t("icon_science", "science")}
        headerIconColorClass="theme-text-accent"
        search={searchTerm}
        onSearchChange={setSearchTerm}
        searchPlaceholder={
          filterTab === "known_errors"
            ? (t("exc_rules_search_short_ph", "Search errors or paste log...") as string)
            : ((t("search_ph", "Search {mods}...") || "Search diagnostics...") as string)
        }
        hideSearch={filterTab === "overview"}
        activeTab={filterTab}
        onTabChange={(tabId: string) => setFilterTab(tabId as any)}
        tabs={tabs}
        primaryPopover={
          filterTab === "known_errors"
            ? {
                icon: t("icon_tune", "tune"),
                label: t("filters", "Filters") as string,
                isActive:
                  knownErrorFilter !== "all" ||
                  knownErrorLabBehavior !== "all" ||
                  knownErrorFileHint !== "all" ||
                  knownErrorSort !== "severity",
                content: (
                  <KnownErrorFilterPopoverContent
                    rules={activeExceptionRules}
                    severityFilter={knownErrorFilter}
                    onSeverityFilterChange={setKnownErrorFilter}
                    labBehaviorFilter={knownErrorLabBehavior}
                    onLabBehaviorFilterChange={setKnownErrorLabBehavior}
                    fileHintFilter={knownErrorFileHint}
                    onFileHintFilterChange={setKnownErrorFileHint}
                    sortBy={knownErrorSort}
                    onSortByChange={setKnownErrorSort}
                  />
                ),
              }
            : undefined
        }
        actions={
          filterTab === "known_errors" && canRunOrEdit
            ? [
                {
                  id: "add_game_bug",
                  icon: t("icon_bug_report", "bug_report"),
                  label: t("exc_rules_btn_add_game_bug", "Add Normal Game Bug"),
                  onClick: () => setTriggerCreateGameBug((v) => v + 1),
                },
                {
                  id: "add_rule",
                  icon: t("icon_add", "add"),
                  label: t("exc_rules_btn_add_rule", "Add Known Error Rule"),
                  onClick: () => setTriggerCreateRule((v) => v + 1),
                },
              ]
            : undefined
        }
      >
        {filterTab === "overview" && renderLanding()}

        {filterTab === "pending" && (
          <div className="flex flex-col gap-4 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <div className="sa-card-grid">
              {pendingReports.length === 0 ? (
                <EmptyState
                  icon={
                    searchTerm
                      ? t("icon_search_off", "search_off")
                      : t("icon_monitor_heart", "monitor_heart") || "monitor_heart"
                  }
                  title={
                    searchTerm
                      ? t("no_matches", "No matches found") || "No matches"
                      : t("no_diagnostics", "Creator No Diagnostics") || "No diagnostics"
                  }
                  className="col-span-full py-16"
                />
              ) : (
                pendingReports
                  .slice(0, visibleCount)
                  .map((mod: any) => renderDiagnosticCard(mod))
              )}
            </div>
            {pendingReports.length > visibleCount && (
              <button
                onClick={() => setVisibleCount((v) => v + 100)}
                className="w-full py-4 mt-4 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--text)] font-black capitalize tracking-widest transition-all cursor-pointer"
              >
                {t("load_more", "Load More") || "Load More"} ({visibleCount} /{" "}
                {pendingReports.length})
              </button>
            )}
          </div>
        )}

        {filterTab === "completed" && (
          <div className="flex flex-col gap-10 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
            {/* LANE 1: PASSED (GREEN ANCHOR + RECENT) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("diag_cleared_passed_title", "Passed")}
                subtitle={t(
                  "diag_cleared_passed_sub",
                  "Clean {Lab} certification dossiers cleared with zero runtime faults"
                )}
                icon={t("icon_check_circle", "check_circle")}
                iconColorClass="text-[var(--success)]"
                onJump={() => openClearedDrawer("passed")}
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  isAlertCard={true}
                  tintedBorder={true}
                  icon={t("icon_check_circle", "check_circle")}
                  accentVar="var(--success)"
                  iconColorClass="text-[var(--success)]"
                  badgeIcon={t("icon_verified", "verified")}
                  badgeLabel={`${passedReports.length} ${t("diag_cleared_passed_title", "Passed")}`}
                  overline={t("cleared", "Cleared")}
                  title={t("diag_cleared_passed_title", "Passed")}
                  description={t(
                    "diag_cleared_passed_desc",
                    "Verified clean diagnostic dossiers cleared by Architects. Open the full searchable list to inspect all passed reports."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${allPassedReports.length})`}
                  onClick={() => openClearedDrawer("passed")}
                  onAction={() => openClearedDrawer("passed")}
                />
                {passedReports.slice(0, 7).map((mod: any) => renderDiagnosticCard(mod))}
              </div>
            </div>

            {/* LANE 2: UNSTABLE (AMBER ANCHOR + RECENT) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("status_unstable", "Unstable")}
                subtitle={t(
                  "diag_cleared_unstable_sub",
                  "Cleared diagnostic dossiers flagged with partial issues or conditional stability notes"
                )}
                icon={t("icon_warning", "warning")}
                iconColorClass="text-[var(--warning)]"
                onJump={() => openClearedDrawer("unstable")}
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  isAlertCard={true}
                  tintedBorder={true}
                  icon={t("icon_warning", "warning")}
                  accentVar="var(--warning)"
                  iconColorClass="text-[var(--warning)]"
                  badgeIcon={t("icon_warning", "warning")}
                  badgeLabel={`${unstableReports.length} ${t("status_unstable", "Unstable")}`}
                  overline={t("cleared", "Cleared")}
                  title={t("status_unstable", "Unstable")}
                  description={t(
                    "diag_cleared_unstable_desc",
                    "Diagnostic runs cleared with known quirks, warnings, or conditional compatibility notes. Open the full searchable list to inspect all unstable reports."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${allUnstableReports.length})`}
                  onClick={() => openClearedDrawer("unstable")}
                  onAction={() => openClearedDrawer("unstable")}
                />
                {unstableReports.slice(0, 7).map((mod: any) => renderDiagnosticCard(mod))}
              </div>
            </div>

            {/* LANE 3: FAILED (RED ANCHOR + RECENT) */}
            <div className="flex flex-col gap-4 w-full">
              <CommandScreenSectionHeading
                title={t("diag_cleared_failed_title", "Failed")}
                subtitle={t(
                  "diag_cleared_failed_sub",
                  "Cleared diagnostic dossiers confirmed broken or corrupted with crash telemetry"
                )}
                icon={t("icon_error", "error")}
                iconColorClass="text-[var(--danger)]"
                onJump={() => openClearedDrawer("failed")}
              />
              <div className="sa-card-grid">
                <LiquidGlassAlertCard
                  isAlertCard={true}
                  tintedBorder={true}
                  icon={t("icon_error", "error")}
                  accentVar="var(--danger)"
                  iconColorClass="text-[var(--danger)]"
                  badgeIcon={t("icon_bug_report", "bug_report")}
                  badgeLabel={`${failedReports.length} ${t("diag_cleared_failed_title", "Failed")}`}
                  overline={t("cleared", "Cleared")}
                  title={t("diag_cleared_failed_title", "Failed")}
                  description={t(
                    "diag_cleared_failed_desc",
                    "Diagnostic runs confirmed broken or corrupted during Architect review. Open the full searchable list to inspect failure logs and conflict matrices."
                  )}
                  actionIcon={t("icon_open_in_new", "open_in_new")}
                  actionLabel={`${t("view_all", "View All")} (${allFailedReports.length})`}
                  onClick={() => openClearedDrawer("failed")}
                  onAction={() => openClearedDrawer("failed")}
                />
                {failedReports.slice(0, 7).map((mod: any) => renderDiagnosticCard(mod))}
              </div>
            </div>
          </div>
        )}

        {filterTab === "known_errors" && (
          <div className="flex flex-col gap-6 pb-16 animate-in fade-in slide-in-from-bottom-4 duration-500">
            <KnownErrorRulesManager
              searchQuery={searchTerm}
              onClearSearch={() => {
                setSearchTerm("");
                setKnownErrorFilter("all");
                setKnownErrorLabBehavior("all");
                setKnownErrorFileHint("all");
              }}
              canEdit={canRunOrEdit}
              externalTriggerCreate={triggerCreateRule}
              externalTriggerCreateGameBug={triggerCreateGameBug}
              hideTopBarButton={true}
              severityFilter={knownErrorFilter}
              onSeverityFilterChange={setKnownErrorFilter}
              labBehaviorFilter={knownErrorLabBehavior}
              fileHintFilter={knownErrorFileHint}
              sortBy={knownErrorSort}
            />
          </div>
        )}
      </ElevatedHubLayout>

      {activeReport &&
        (() => {
          const isVerified =
            activeReport.status === "verified" || (testRun && testPassed);
          const isUnstable = activeReport.status === "unstable";
          const isBroken =
            activeReport.status === "broken" ||
            activeReport.status === "corrupted" ||
            (testRun && !testPassed);
          const modExt = getModExtensionLabel(
            activeReport,
            activeGameSchema,
            modList,
            dependencies
          );
          const modVer = getModVersionLabel(
            activeReport,
            modList,
            dependencies
          );

          return (
            <SidePanel
              isOpen={!!activeReport}
              onClose={closePanel}
              backdropZ="z-[40000]"
              panelZ="z-[40001]"
              title={t("diagnostic_panel_title", "Diagnostic Report") || "Diagnostic Report"}
              icon={t("icon_monitor_heart", "monitor_heart")}
              iconColorClass="text-[var(--accent)]"
              subtitle={`${
                isBroken
                  ? t("status_corrupted", "Corrupted")
                  : isUnstable
                    ? t("status_unstable", "Unstable")
                    : isVerified
                      ? t("verified", "Verified")
                      : t("status_pending_review", "Pending Review")
              } • UUID: ${String(activeReport.id).slice(0, 8)}`}
              widthClass="w-[90vw] md:w-[820px]"
              headerActions={
                <>
                  {canRunOrEdit && (isLoading || !testRun) && (
                    <PanelHeaderGroup>
                      {isLoading ? (
                        <PanelHeaderButton
                          icon={isDiagVerified ? t("icon_check", "check") : t("icon_lock", "lock")}
                          variant="success"
                          disabled={!isDiagVerified}
                          tooltip={
                            isDiagVerified
                              ? t("auto_conclude_pass", "Conclude & Pass") || "Conclude Pass"
                              : t(
                                  "lab_tooltip_approve_locked",
                                  "Approval Locked (Lab Test Required)"
                                )
                          }
                          onClick={() => concludeTest("verified")}
                        />
                      ) : isModMissingLocally(activeReport.name) ? (
                        <PanelHeaderButton
                          icon={t("icon_download", "download")}
                          variant="warning"
                          tooltip={t("missing_artifacts", "Missing {Mods}") || "Missing Artifacts"}
                          onClick={() => setIsMissingArtifactPanelOpen(true)}
                        />
                      ) : (
                        <PanelHeaderButton
                          icon={t("icon_play_arrow", "play_arrow")}
                          variant="accent"
                          tooltip={t("btn_run_diagnostic", "Run Diagnostic") || "Run Diagnostic"}
                          onClick={runSimulation}
                        />
                      )}
                    </PanelHeaderGroup>
                  )}
                  <PanelHeaderGroup overflow>
                    {canRunOrEdit && isLoading && (
                      <>
                        <PanelHeaderButton
                          icon={t("icon_warning", "warning")}
                          variant="warning"
                          tooltip={t("conclude_unstable", "Conclude & Mark Unstable")}
                          onClick={() => concludeTest("unstable")}
                        />
                        <PanelHeaderButton
                          icon={t("icon_block", "block")}
                          variant="danger"
                          tooltip={t("auto_conclude_fail", "Conclude & Fail") || "Conclude Fail"}
                          onClick={() => concludeTest("broken")}
                        />
                      </>
                    )}
                    <PanelHeaderButton
                      icon={
                        downloadState === "done"
                          ? t("icon_check_circle", "check_circle")
                          : t("icon_download", "download")
                      }
                      variant={downloadState === "done" ? "success" : "accent"}
                      tooltip={
                        downloadState === "done"
                          ? (t(
                              "lab_action_download_done_title",
                              "Report Saved Locally"
                            ) as string)
                          : (t(
                              "lab_action_download_title",
                              "Download Report"
                            ) as string)
                      }
                      onClick={handleDownloadDiagReport}
                    />
                  </PanelHeaderGroup>
                </>
              }
            >
              <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
                {/* Tested Mod Banner on Panel Body */}
                <SidePanelHeroCard
                  icon={
                    isBroken
                      ? t("icon_error", "error")
                      : isUnstable
                        ? t("icon_warning", "warning")
                        : isVerified
                          ? t("icon_check_circle", "check_circle")
                          : t("icon_schedule", "schedule")
                  }
                  overline={t("subject_isolation", "Subject Isolation")}
                  title={getCleanModBaseName(activeReport)}
                  description={`${modExt} • v${modVer}`}
                  badge={
                    isBroken
                      ? t("status_corrupted", "Corrupted")
                      : isUnstable
                        ? t("status_unstable", "Unstable")
                        : isVerified
                          ? t("verified", "Verified")
                          : t("status_pending_review", "Pending Review")
                  }
                  variant={
                    isBroken
                      ? "danger"
                      : isVerified
                        ? "success"
                        : "warning"
                  }
                >
                  {/* 3-Column Telemetry StatBoxes */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <StatBox
                      icon={t("icon_sell", "sell")}
                      iconColorClass="text-[var(--accent)]"
                      label={t("game_version", "Game Version")}
                      value={selectedVersion || t("unknown", "Unknown")}
                    />
                    <StatBox
                      icon={t("icon_memory", "memory")}
                      iconColorClass="text-[var(--accent)]"
                      label={t("mod_version", "{Mod} Version")}
                      value={modVer}
                    />
                    <StatBox
                      icon={t("icon_schedule", "schedule")}
                      iconColorClass="text-[var(--accent)]"
                      label={t("date_created", "Time")}
                      tooltipSubtitle={
                        activeReportDate
                          ? new Date(activeReportDate).toLocaleString()
                          : undefined
                      }
                      value={
                        <span className="text-xs md:text-sm font-black tracking-tight">
                          {new Date(activeReportDate || Date.now()).toLocaleDateString(
                            [],
                            {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            }
                          )}{" "}
                          &bull;{" "}
                          {new Date(activeReportDate || Date.now()).toLocaleTimeString(
                            [],
                            {
                              hour: "numeric",
                              minute: "2-digit",
                            }
                          )}
                        </span>
                      }
                    />
                  </div>
                </SidePanelHeroCard>

                {/* Timed Lab Verification Gate (hideErrorLog avoids duplicate raw log box) */}
                {canRunOrEdit && (
                  <LabVerificationGate
                    dnaHash={
                      activeReport?.dna_hash ||
                      activeReport?.hash ||
                      activeReport?.id
                    }
                    modName={activeReport?.name || "Diagnostic Target"}
                    physicalPath={activeReport?.physical_path || activeReport?.name}
                    roleContext="lab"
                    isGateRequired={true}
                    externalStatus={diagSessionStatus}
                    hideErrorLog={true}
                    onStatusChange={(st) => setIsDiagVerified(st.verified)}
                  />
                )}

                {(canRunOrEdit || diagIssueReason || activeMatchedRules.length > 0) && (
                  <div className="glass-panel rounded-2xl p-4 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] flex items-center gap-1.5">
                        <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                          {t("icon_assignment_late", "assignment_late")}
                        </span>
                        {t(
                          "diag_verdict_issue_title",
                          "Diagnostic Verdict & Issue / Cause"
                        )}
                      </span>
                      {canRunOrEdit && (activeRawLog || activeMatchedRules.length > 0) && (
                        <button
                          type="button"
                          onClick={() => {
                            const synth = synthesizeIssueCauseFromLabReports(
                              [
                                {
                                  log_text: activeRawLog,
                                  tester_note: activeReport?.tester_note,
                                  status: activeReport?.status,
                                },
                              ],
                              activeGameSchema,
                              {
                                fixPrefix: t("fix_prefix", "Fix"),
                                notePrefix: t("tester_note_label", "Tester Note"),
                              }
                            );
                            if (synth.summary) {
                              setDiagIssueReason(synth.summary);
                            }
                            if (
                              synth.suggestedStatus === "broken" ||
                              synth.suggestedStatus === "unstable"
                            ) {
                              setSelectedVerdict(synth.suggestedStatus);
                            }
                            useStore.getState().pushStatus(
                              synth.summary
                                ? t(
                                    "lab_issue_imported_toast",
                                    "Imported issue & cause details from {Lab} diagnostic reports."
                                  )
                                : t(
                                    "lab_issue_none_found_toast",
                                    "No {Lab} diagnostic reports with issue details found for this {mod}."
                                  ),
                              synth.summary ? "success" : "info"
                            );
                          }}
                          className="px-2.5 py-1 rounded-lg glass-surface border border-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_26%,transparent)] text-[var(--text)] text-[9.5px] font-black uppercase tracking-wider transition-colors flex items-center gap-1.5 cursor-pointer"
                        >
                          <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                            {t("icon_science", "science")}
                          </span>
                          {t("pull_from_lab_log", "Pull from {Lab} Log")}
                        </button>
                      )}
                    </div>

                    {canRunOrEdit && (
                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            {
                              id: "verified",
                              label: t("diag_cleared_passed_title", "Passed"),
                              icon: t("icon_check_circle", "check_circle"),
                              iconCls: "text-[var(--success)]",
                            },
                            {
                              id: "unstable",
                              label: t("status_unstable", "Unstable"),
                              icon: t("icon_warning", "warning"),
                              iconCls: "text-[var(--warning)]",
                            },
                            {
                              id: "broken",
                              label: t("diag_cleared_failed_title", "Failed"),
                              icon: t("icon_error", "error"),
                              iconCls: "text-[var(--danger)]",
                            },
                          ] as const
                        ).map((opt) => {
                          const isSelected = selectedVerdict === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setSelectedVerdict(opt.id)}
                              className={`px-3 py-1.5 rounded-xl glass-surface border text-[10px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 cursor-pointer ${
                                isSelected
                                  ? "border-[color-mix(in_srgb,var(--text)_28%,transparent)] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-[var(--text)]"
                                  : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)]"
                              }`}
                            >
                              <span className={`material-symbols-outlined !text-[13px] ${isSelected ? opt.iconCls : "text-[var(--subtext)]"}`}>
                                {opt.icon}
                              </span>
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <textarea
                      value={diagIssueReason}
                      readOnly={!canRunOrEdit}
                      onChange={(e) => setDiagIssueReason(e.target.value)}
                      placeholder={t(
                        "ph_status_issue_details",
                        "Explain what the issue is and what is causing it (shown on {Citizen} Alerts & {Mod} Dossier)..."
                      )}
                      className="w-full glass-surface rounded-xl px-3.5 py-2.5 text-[var(--text)] text-xs font-semibold min-h-[72px] resize-y border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus:outline-none focus:border-[color-mix(in_srgb,var(--text)_28%,transparent)] custom-scrollbar"
                    />

                    {canRunOrEdit && (
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          disabled={
                            isLoading &&
                            selectedVerdict === "verified" &&
                            !isDiagVerified &&
                            activeReport?.status !== "verified"
                          }
                          onClick={() =>
                            isLoading
                              ? concludeTest(selectedVerdict)
                              : saveIssueVerdict(selectedVerdict)
                          }
                          className="px-3.5 py-2 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--text)] text-[10px] font-black uppercase tracking-widest transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                            {t("icon_save", "save")}
                          </span>
                          {t(
                            "btn_save_verdict_issue",
                            "Save Verdict & Issue Cause"
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Side-by-Side Dependencies & Conflict Matrix Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div className="glass-panel rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] flex items-center gap-1.5">
                        <span className="material-symbols-outlined !text-[14px] text-[var(--accent)]">
                          {t("icon_extension", "extension")}
                        </span>
                        {t("section_deps_title", "Dependencies") || "Dependencies"}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-[var(--accent)]">
                        {dependencies.length}
                      </span>
                    </div>
                    {canRunOrEdit && (
                      <ModSearchDropdown
                        selectedItem={null}
                        onSelect={handleSelectDependency}
                        onClear={() => {}}
                        placeholder={t("search_dep_ph", "Search dependencies...") || "Search dependency..."}
                        modList={allMods.filter(
                          (m) =>
                            m.id !== activeReport.id &&
                            !dependencies.some((d) => d.id === m.id)
                        )}
                      />
                    )}
                    {dependencies.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {dependencies.map((d) => (
                          <div
                            key={d.id}
                            className="w-full rounded-xl px-3 py-2 bg-[color-mix(in_srgb,var(--text)_3%,transparent)] border border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="material-symbols-outlined !text-[14px] text-[var(--accent)] shrink-0">
                                {t("icon_extension", "extension")}
                              </span>
                              <span className="text-xs font-bold text-[var(--text)] truncate">
                                {getCleanModBaseName(d)}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-[10px] font-mono font-bold text-[var(--subtext)]">
                                {getModExtensionLabel(
                                  d,
                                  activeGameSchema,
                                  modList,
                                  dependencies
                                )}{" "}
                                &bull; v{getModVersionLabel(d, modList, dependencies)}
                              </span>
                              {canRunOrEdit && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveDependency(d.id)}
                                  className="w-6 h-6 rounded-lg hover:bg-[color-mix(in_srgb,var(--danger)_15%,transparent)] text-[var(--danger)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                                >
                                  <span className="material-symbols-outlined !text-[14px]">
                                    {t("icon_close", "close") || "close"}
                                  </span>
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="w-full rounded-xl px-3 py-2 bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-dashed border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[var(--subtext)] opacity-60">
                          {t("lab_report_none_loaded", "None Loaded")}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="glass-panel rounded-2xl p-3.5 border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-black uppercase tracking-widest text-[var(--subtext)] flex items-center gap-1.5">
                        <span className="material-symbols-outlined !text-[14px] text-[var(--warning)]">
                          {t("icon_warning", "warning")}
                        </span>
                        {t("diagnostic_conflict_target", "Target Conflict Matrix") || "Conflict Target"}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-[var(--warning)]">
                        {conflictTarget ? 1 : 0}
                      </span>
                    </div>
                    {canRunOrEdit && (
                      <ModSearchDropdown
                        selectedItem={null}
                        onSelect={(m: any) => setConflictTarget(m)}
                        onClear={() => {}}
                        placeholder={
                          t("search_conflict_ph", "Select conflict target...") || "Search conflict target..."
                        }
                        modList={allMods.filter(
                          (m) =>
                            m.id !== activeReport.id &&
                            !dependencies.some((d) => d.id === m.id)
                        )}
                      />
                    )}
                    {conflictTarget ? (
                      <div className="w-full rounded-xl px-3 py-2 glass-surface border border-[color-mix(in_srgb,var(--text)_10%,transparent)] flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="material-symbols-outlined !text-[14px] text-[var(--warning)] shrink-0">
                            {t("icon_warning", "warning")}
                          </span>
                          <span className="text-xs font-bold text-[var(--text)] truncate">
                            {getCleanModBaseName(conflictTarget)}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[10px] font-mono font-bold text-[var(--warning)]">
                            {getModExtensionLabel(
                              conflictTarget,
                              activeGameSchema,
                              modList
                            )}{" "}
                            &bull; v{getModVersionLabel(conflictTarget, modList)}
                          </span>
                          {canRunOrEdit && (
                            <button
                              type="button"
                              onClick={() => setConflictTarget(null)}
                              className="w-6 h-6 rounded-lg hover:bg-[color-mix(in_srgb,var(--warning)_15%,transparent)] text-[var(--warning)] flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                            >
                              <span className="material-symbols-outlined !text-[14px]">
                                {t("icon_close", "close") || "close"}
                              </span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="w-full rounded-xl px-3 py-2 bg-[color-mix(in_srgb,var(--text)_2%,transparent)] border border-dashed border-[color-mix(in_srgb,var(--text)_8%,transparent)] flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-[var(--subtext)] opacity-60">
                          {t("lab_report_none_loaded", "None Loaded")}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Community Known Error Diagnosis Banner */}
                {activeRawLog && (
                  <KnownErrorDiagnosisBanner
                    logText={activeRawLog}
                    canEdit={canRunOrEdit}
                    reportFailed={!isVerified}
                  />
                )}

                {/* 2-Column StatTile Log Switcher */}
                {activeRawLog && (
                  <SidePanelFilterBar className="sm:grid-cols-2 gap-3">
                    <DashboardStatTile
                      variant="filter"
                      className="!w-full"
                      icon={t("icon_description", "description")}
                      label={t("lab_report_tab_summary", "Lab Report Log")}
                      number="Lab_Report_1.txt"
                      isActive={diagLogViewTab === "REPORT"}
                      onClick={() => setDiagLogViewTab("REPORT")}
                    />
                    <DashboardStatTile
                      variant="filter"
                      className="!w-full"
                      icon={t("icon_terminal", "terminal")}
                      label={t("lab_report_tab_real_log", "Real Game Log (Scrubbed)")}
                      number={inferredLogFileName}
                      isActive={diagLogViewTab === "REAL_LOG"}
                      onClick={() => setDiagLogViewTab("REAL_LOG")}
                    />
                  </SidePanelFilterBar>
                )}

                {/* Unified Log Terminal with Privacy Scrubber Badge & Copy Telemetry */}
                <div className="flex-1 min-h-[360px] glass-panel border border-[color-mix(in_srgb,var(--text)_10%,transparent)] rounded-2xl overflow-hidden shadow-inner relative flex flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[color-mix(in_srgb,var(--text)_10%,transparent)] shrink-0">
                    <div className="flex items-center gap-2">
                      <span className="material-symbols-outlined text-[var(--accent)] !text-[16px]">
                        {diagLogViewTab === "REAL_LOG"
                          ? t("icon_terminal", "terminal")
                          : t("icon_description", "description")}
                      </span>
                      <span className="text-xs font-black font-mono text-[var(--text)]">
                        {diagLogViewTab === "REAL_LOG"
                          ? inferredLogFileName
                          : "Lab_Report_1.txt"}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--success)]">
                          {t("icon_verified_user", "verified_user")}
                        </span>
                        <span>{t("lab_report_pii_scrubbed_badge", "User Data Scrubbed")}</span>
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          if (!activeTextToCopy) return;
                          navigator.clipboard?.writeText(activeTextToCopy);
                          setCopiedLogState(true);
                          setTimeout(() => setCopiedLogState(false), 1800);
                        }}
                        className={`${VAULT_CHIP_CLASS} hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] transition-colors cursor-pointer`}
                      >
                        <span
                          className={`material-symbols-outlined !text-[12px] ${
                            copiedLogState
                              ? "text-[var(--success)]"
                              : "text-[var(--accent)]"
                          }`}
                        >
                          {copiedLogState
                            ? t("icon_check", "check")
                            : t("icon_content_copy", "content_copy")}
                        </span>
                        <span
                          className={
                            copiedLogState
                              ? "text-[var(--success)]"
                              : "text-[var(--text)]"
                          }
                        >
                          {copiedLogState
                            ? t("copied", "Copied")
                            : t("lab_report_copy_btn", "Copy Log")}
                        </span>
                      </button>
                    </div>
                  </div>

                  <pre className="p-5 font-mono text-[12px] text-[var(--text)] whitespace-pre-wrap break-words leading-relaxed flex-1 max-h-[480px] overflow-y-auto custom-scrollbar opacity-90">
                    {diagLogViewTab === "REAL_LOG"
                      ? realEngineLogContent || t("no_logs", "No logs available for this session. System reports standard exit code.")
                      : formattedDiagReportText ||
                        formatHumanReadableLogText(activeRawLog) ||
                        t("no_logs", "No logs available for this session. System reports standard exit code.")}
                  </pre>
                </div>

                {canRunOrEdit && testRun && !testPassed && conflictTarget && (
                  <UniversalGroup
                    title={t("btn_add_to_nexus", "Add To {Nexus}")}
                    icon={t("icon_warning", "warning")}
                    headerColorClass="text-[var(--danger)]"
                  >
                    <form
                      noValidate
                      onSubmit={(e) => {
                        if (!resolution.trim()) {
                          e.preventDefault();
                          return;
                        }
                        submitToNexus(e);
                      }}
                      className="flex flex-col gap-3"
                    >
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                          {t("resolution_suggestion", "Resolution Suggestion")}
                        </label>
                        <input
                          type="text"
                          value={resolution}
                          onChange={(e) => setResolution(e.target.value)}
                          placeholder={
                            t("auto_e_g_load_31", "e.g. Load after...") as string
                          }
                          className="glass-surface rounded-xl px-4 py-2.5 text-[var(--text)] text-xs font-bold focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <label className="text-[10px] font-black text-[var(--subtext)] uppercase tracking-widest">
                          {t("severity", "Severity")}
                        </label>
                        <CustomTierDropdown
                          value={severity}
                          onChange={(val: any) => setSeverity(val)}
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={isSubmitting}
                        className="w-full py-3 rounded-xl glass-surface border border-[color-mix(in_srgb,var(--text)_16%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_28%,transparent)] text-[var(--text)] font-black text-[10px] uppercase tracking-widest transition-all cursor-pointer disabled:opacity-50"
                      >
                        {isSubmitting
                          ? t("btn_saving", "Saving...")
                          : t("btn_save_conflict_rule", "Save Conflict Rule")}
                      </button>
                    </form>
                  </UniversalGroup>
                )}
              </div>
            </SidePanel>
          );
        })()}

      {/* FULL SEARCHABLE CLEARED DIAGNOSTIC REPORTS LIST-ALL SIDE PANEL (STACKS BELOW REPORT DETAIL DRAWER) */}
      <SidePanel
        isOpen={clearedDrawerOpen}
        onClose={() => {
          setClearedDrawerOpen(false);
          setClearedDrawerSearch("");
        }}
        widthClass="w-[95vw] md:w-[920px] lg:w-[1000px]"
        backdropZ="z-[39000]"
        panelZ="z-[39001]"
        icon={
          clearedDrawerFilter === "failed"
            ? t("icon_error", "error")
            : clearedDrawerFilter === "unstable"
              ? t("icon_warning", "warning")
              : clearedDrawerFilter === "passed"
                ? t("icon_check_circle", "check_circle")
                : t("icon_fact_check", "fact_check")
        }
        iconColorClass={
          clearedDrawerFilter === "failed"
            ? "text-[var(--danger)]"
            : clearedDrawerFilter === "unstable"
              ? "text-[var(--warning)]"
              : clearedDrawerFilter === "passed"
                ? "text-[var(--success)]"
                : "text-[var(--accent)]"
        }
        title={
          clearedDrawerFilter === "failed"
            ? t("diag_cleared_failed_title", "Failed")
            : clearedDrawerFilter === "unstable"
              ? t("status_unstable", "Unstable")
              : clearedDrawerFilter === "passed"
                ? t("diag_cleared_passed_title", "Passed")
                : t("cleared", "Cleared")
        }
        subtitle={`${clearedDrawerReports.length} / ${allCompletedReports.length} ${t("cleared", "Cleared")}`}
      >
        <div className="flex flex-col gap-4 w-full pb-10">
          <SidePanelFilterBar className="sm:grid-cols-4">
            <DashboardStatTile
              variant="filter"
              icon={t("icon_fact_check", "fact_check")}
              label={t("all", "All")}
              number={allCompletedReports.length}
              isActive={clearedDrawerFilter === "all"}
              onClick={() => setClearedDrawerFilter("all")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_check_circle", "check_circle")}
              label={t("diag_cleared_passed_title", "Passed")}
              number={allPassedReports.length}
              isActive={clearedDrawerFilter === "passed"}
              onClick={() => setClearedDrawerFilter("passed")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_warning", "warning")}
              label={t("status_unstable", "Unstable")}
              number={allUnstableReports.length}
              isActive={clearedDrawerFilter === "unstable"}
              onClick={() => setClearedDrawerFilter("unstable")}
            />
            <DashboardStatTile
              variant="filter"
              icon={t("icon_error", "error")}
              label={t("diag_cleared_failed_title", "Failed")}
              number={allFailedReports.length}
              isActive={clearedDrawerFilter === "failed"}
              onClick={() => setClearedDrawerFilter("failed")}
            />
          </SidePanelFilterBar>

          <div className="glass-surface rounded-xl px-3.5 py-2.5 border border-[color-mix(in_srgb,var(--text)_12%,transparent)] focus-within:border-[color-mix(in_srgb,var(--text)_28%,transparent)] flex items-center gap-2.5 transition-colors w-full">
            <span className="material-symbols-outlined !text-[18px] text-[var(--subtext)] shrink-0">
              {t("icon_search", "search")}
            </span>
            <input
              type="text"
              value={clearedDrawerSearch}
              onChange={(e) => setClearedDrawerSearch(e.target.value)}
              placeholder={t("search_ph", "Search {mods}...") as string}
              className="bg-transparent border-none outline-none text-xs font-semibold text-[var(--text)] placeholder:text-[var(--subtext)] placeholder:opacity-65 w-full min-w-0"
            />
            {clearedDrawerSearch.trim().length > 0 && (
              <button
                type="button"
                onClick={() => setClearedDrawerSearch("")}
                className="w-6 h-6 rounded-lg glass-panel border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-[var(--subtext)] hover:text-[var(--text)] flex items-center justify-center shrink-0 cursor-pointer transition-colors"
              >
                <span className="material-symbols-outlined !text-[14px]">
                  {t("icon_close", "close")}
                </span>
              </button>
            )}
          </div>

          {clearedDrawerReports.length === 0 ? (
            <EmptyState
              icon={t("icon_search_off", "search_off")}
              title={t("no_matches", "No matches found")}
              action={
                clearedDrawerSearch || clearedDrawerFilter !== "all" ? (
                  <ActionButton
                    variant="glass"
                    icon={t("icon_filter_alt_off", "filter_alt_off")}
                    label={t("clear", "Clear")}
                    onClick={() => {
                      setClearedDrawerSearch("");
                      setClearedDrawerFilter("all");
                    }}
                  />
                ) : undefined
              }
              className="py-12"
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {clearedDrawerReports.map((mod: any) =>
                renderDiagnosticCard(mod, true)
              )}
            </div>
          )}
        </div>
      </SidePanel>

      <SidePanel
        isOpen={isMissingArtifactPanelOpen}
        onClose={() => setIsMissingArtifactPanelOpen(false)}
        backdropZ="z-[40100]"
        panelZ="z-[40101]"
        title={t("missing_artifacts", "Missing {Mods}")}
        subtitle={t("missing_dependency_desc", "Missing Dependency or {Mod}")}
        icon={t("icon_download", "download")}
        iconColorClass="text-[var(--warning)]"
        widthClass="w-[90vw] md:w-[540px]"
        headerActions={
          <PanelHeaderGroup>
            {activeReport?.download_url ? (
              <PanelHeaderButton
                icon={t("icon_download", "download")}
                tooltip={t("download_source", "Download Source")}
                onClick={() => handleOpenUrl(activeReport.download_url)}
              />
            ) : null}
            <PanelHeaderButton
              icon={t("icon_search", "search")}
              tooltip={t("search_web", "Search Web")}
              onClick={() =>
                handleOpenUrl(
                  `https://www.google.com/search?q=${encodeURIComponent(
                    (useStore.getState().activeGameSchema?.display_name || "Mod") +
                      " " +
                      cleanSearchName(
                        activeReport?.name || "",
                        useStore.getState().activeGameSchema
                      )
                  )}`
                )
              }
            />
          </PanelHeaderGroup>
        }
      >
        <div className="flex flex-col gap-4 mt-2 relative z-10 w-full pb-8">
          <SidePanelHeroCard
            icon={t("icon_download", "download")}
            overline={t("missing_dependency_desc", "Missing Dependency or {Mod}")}
            title={
              activeReport
                ? getCleanModBaseName(activeReport)
                : t("missing_artifacts", "Missing {Mods}")
            }
            description={t("missing_dependency_desc", "Missing Dependency or {Mod}")}
            variant="warning"
          />

          <UniversalGroup
            title={t("missing_artifacts", "Missing {Mods}")}
            icon={t("icon_extension_off", "extension_off")}
            headerColorClass="text-[var(--warning)]"
          >
            <div className="p-4 flex flex-col items-center justify-center gap-3 text-center">
              <span className="material-symbols-outlined !text-[40px] text-[var(--warning)] opacity-80">
                {t("icon_extension_off", "extension_off")}
              </span>
              <span className="text-[11px] font-bold text-[var(--subtext)] opacity-80 tracking-wide">
                {t("missing_dependency_desc", "Missing Dependency or {Mod}")}
              </span>
            </div>
          </UniversalGroup>
        </div>
      </SidePanel>
    </>
  );
}
