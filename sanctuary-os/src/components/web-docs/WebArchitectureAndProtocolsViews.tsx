import { useMemo, useState } from "react";
import {
  ActionPill,
  DashboardStatTile,
  EmptyState,
  PillarInfoCard,
  SidePanel,
  SidePanelFilterBar,
  SidePanelHeroCard,
  StatBox,
  UniversalGroup,
  VAULT_CHIP_CLASS,
} from "../../shared";
import { UniversalCard } from "../universal/UniversalCard";
import { renderCleanInlineText } from "../release-notes/ReleaseMarkdownViewer";
import {
  InteractiveForkingGuideView,
  renderDirectiveHeading,
} from "../InteractiveForkingGuideView";

export function WebForkingView({
  forkTab,
  setForkTab,
  forkModeIdx,
  setForkModeIdx,
  sqlSchemaTab,
  setSqlSchemaTab,
  customForkSchema,
}: any) {
  return (
    <InteractiveForkingGuideView
      schema={customForkSchema}
      forkTab={forkTab}
      setForkTab={setForkTab}
      forkModeIdx={forkModeIdx}
      setForkModeIdx={setForkModeIdx}
      sqlSchemaTab={sqlSchemaTab}
      setSqlSchemaTab={setSqlSchemaTab}
    />
  );
}


export function WebArchitectureView({
  t,
  td,
  archTab,
  setArchTab,
  customArchSchema,
}: any) {
    const pillarMeta = {
      p1: {
        icon: t("icon_memory", "memory"),
        badge: t("dir_arch_p1_badge", "ARCHITECTURE PILLAR 1 • CORE ENGINE & OPTICS"),
        heading: t(
          "dir_arch_p1_heading",
          "Tauri v2 Rust Kernel, Liquid Glass V3 & Lexicon Engine"
        ),
        summary: t(
          "dir_arch_p1_summary",
          "Sanctuary OS combines a zero-overhead native Rust backend with a GPU-pinned 3D refractive Liquid Glass interface and a 4-theme localization engine."
        ),
        cards: [
          {
            icon: t("icon_auto_awesome", "auto_awesome"),
            title: t("sd_arch_stack_c1_title", "Frontend & Liquid Glass V3 UI"),
            desc: t(
              "dir_arch_p1_b1",
              "Zero-Tearing Liquid Glass Engine (.glass-panel / .glass-surface) with 6 live Theme Forge optical sliders (Opacity, Blur, Saturation, Rim Light, Glare, Depth)"
            ),
          },
          {
            icon: t("icon_memory", "memory"),
            title: t("sd_arch_stack_c2_title", "Tauri v2 Native Rust Core"),
            desc: t(
              "dir_arch_p1_b2",
              "Native Tauri v2 Rust core: pelite PE executable version ripper, SQLite .sanctuary_cache.db mtime delta scanner, WebAuthn FIDO2 bridge & silent updater"
            ),
          },
          {
            icon: t("icon_view_sidebar", "view_sidebar"),
            title: t(
              "dir_walk_s1_title",
              "Global Shell: Sidebar, Top Control Capsule & Telemetry Toast"
            ),
            desc: t(
              "dir_arch_p1_b3",
              "Unified Top-Right Control Capsule, context-aware Sidebar & transient bottom-right System Telemetry Toast opening System Log History"
            ),
          },
          {
            icon: t("icon_translate", "translate"),
            title: t("sd_roadmap_p6_title", "Chameleon & Lexicon Protocols"),
            desc: t(
              "dir_arch_p1_b4",
              "Quota-protected Zustand state engine + Sparse Delta Lexicon Engine V2 (en-default, en-sanctuary & community override packs)"
            ),
          },
        ],
      },
      p2: {
        icon: t("icon_hub", "hub"),
        badge: t(
          "dir_arch_p2_badge",
          "ARCHITECTURE PILLAR 2 • FEDERATION & STATIC EDGE"
        ),
        heading: t(
          "dir_arch_p2_heading",
          "Decoupled Hub-and-Spoke Cloud, Static Edge & Standalone Mode"
        ),
        summary: t(
          "dir_arch_p2_summary",
          "Separates global SSO and baseline security on the Core Hub from community-owned Spoke databases, serverless creator manifest polling, and 1-file standalone forks."
        ),
        cards: [
          {
            icon: t("icon_hub", "hub"),
            title: t(
              "sd_arch_stack_c3_title",
              "Core OS Hub vs. Community Spoke DBs"
            ),
            desc: t(
              "dir_arch_p2_b1",
              "Core OS Hub (schema_os.sql) governs global SSO auth, FIDO2 passkeys, hardware_bans, sanctuary_schemas, keeper_heuristic_signatures & system_directives"
            ),
          },
          {
            icon: t("icon_storage", "storage"),
            title: t(
              "sd_fork_arch_spoke_title",
              "Community Spoke DB (schema.sql — Wayfinder)"
            ),
            desc: t(
              "dir_arch_p2_b2",
              "Community Game Spokes (schema.sql — 61 tables) are 100% owned by each game's Wayfinder with zero email/credential bleed and unilateral Cut the Cord severance"
            ),
          },
          {
            icon: t("icon_call_split", "call_split"),
            title: t(
              "sd_fork_standalone_hero_title",
              "Launch an Independent Standalone Fork with 1 Database"
            ),
            desc: t(
              "dir_arch_p2_b3",
              "Single-File Standalone Fork mode (src/supabase.ts) runs the entire OS against a single schema.sql database with zero Edge Functions"
            ),
          },
          {
            icon: t("icon_cloud_done", "cloud_done"),
            title: t(
              "sd_arch_vault_c3_title",
              "Decentralized Static Edge Polling (.sanctuary.manifest.json)"
            ),
            desc: t(
              "dir_arch_p2_b4",
              "Decentralized Static Edge Polling (.sanctuary.manifest.json & .sanctuary.override.json) delivers creator updates and atomic_logic via direct HTTP GET without central DB lock-in"
            ),
          },
        ],
      },
      p3: {
        icon: t("icon_inventory_2", "inventory_2"),
        badge: t("dir_arch_p3_badge", "ARCHITECTURE PILLAR 3 • {VAULT}, AIRGAP & DEFENSE"),
        heading: t(
          "dir_arch_p3_heading",
          "Symlink Airgap 2.5, Topological Compiler, FIDO2 & Malware Lockdown"
        ),
        summary: t(
          "dir_arch_p3_summary",
          "Protects your game installation and accounts via zero-copy symlink projection, hardlink Time Capsules, FIDO2 WebAuthn passkeys, and full-OS malware quarantine."
        ),
        cards: [
          {
            icon: t("icon_inventory_2", "inventory_2"),
            title: t(
              "sd_arch_vault_c2_title",
              "Symlink Airgap 2.5 & Dynamic Config Watcher"
            ),
            desc: t("dir_arch_p3_b1", "Symlink Airgap 2.5 projects {mods} from {Vault}/{Mods}/ into the live game folder, grouping multi-file {mod} suites into expandable Parent Cards"),
          },
          {
            icon: t("icon_layers", "layers"),
            title: t(
              "sd_arch_vault_c4_title",
              "Topological Load Order Compiler"
            ),
            desc: t(
              "dir_arch_p3_b2",
              "Schema-Driven Load Order Compiler (folder_priority + dynamic manifest, manifest_list, numeric_prefix, timestamp) with topological cycle breaking"
            ),
          },
          {
            icon: t("icon_construction", "construction"),
            title: t("sd_roadmap_p7_title", "Core Architecture, {Backups} Compression & Windows MSI Pipeline"),
            desc: t("dir_arch_p3_b3", "Reimagined 2-Column {Citizen}'s Workbench (430+ settings at 60 FPS), No-Code Visual Template Builder, 2-Column Timeline Diff & Unified 3-Tile {Mod} Studio"),
          },
          {
            icon: t("icon_science", "science"),
            title: t(
              "sd_arch_logic_c3_title",
              "Homestead Lab 100% Nuke & 1v1 Stability"
            ),
            desc: t("dir_arch_p3_b4", "Homestead 100% Nuke & 1v1 Stability Lab + {Backups} Parallel Copy-on-Write (CoW) NTFS/POSIX hardlink snapshots with differential rollback"),
          },
          {
            icon: t("icon_passkey", "passkey"),
            title: t("dir_walk_s7_c2_name", "FIDO2 Passkey & TOTP {Vault}"),
            desc: t("dir_arch_p4_b2", "FIDO2 Passkey & TOTP Security {Vault} drawer locks Elevated Hubs until verified via Windows Hello, Touch ID, YubiKey, or Authenticator"),
          },
          {
            icon: t("icon_gpp_bad", "gpp_bad"),
            title: t(
              "dir_walk_s7_c3_name",
              "Universal AV Quarantine & Threat Manifest"
            ),
            desc: t("dir_arch_p4_b4", "Full-OS Quarantine Lockdown drawer queues multi-file drops without freezing, shows Triggered By & Detection Source diagnostics, and enforces {Citizen}-signed Secure Shred"),
          },
        ],
      },
      p4: {
        icon: t("icon_admin_panel_settings", "admin_panel_settings"),
        badge: t(
          "dir_arch_p4_badge",
          "ARCHITECTURE PILLAR 4 • GOVERNANCE, PASSKEYS & MALWARE LOCKDOWN"
        ),
        heading: t(
          "dir_arch_p4_heading",
          "6-Tier Clearance Matrix, 2-Column Hub Overviews, FIDO2 Passkeys & Malware Lockdown"
        ),
        summary: t(
          "dir_arch_p4_summary",
          "Enforces strict separation between Spoke and Core Hub clearances, hardware-backed WebAuthn Passkey gates, Tier 7 Federal REPORT Act preservation, and full-OS Tier 8 Malware quarantine."
        ),
        cards: [
          {
            icon: t("icon_admin_panel_settings", "admin_panel_settings"),
            title: t(
              "dir_arch_p4_c1_title",
              "6-Tier Clearance Hierarchy ({Citizen} to Keeper)"
            ),
            desc: t(
              "dir_arch_p4_c1_desc",
              "Decouples Game Spoke roles ({Citizen}, Verified {Mason}, Architect, Oversight, Wayfinder) from Global Core OS Hub roles (Keeper)."
            ),
          },
          {
            icon: t("icon_space_dashboard", "space_dashboard"),
            title: t(
              "dir_arch_p4_c2_title",
              "Standardized 2-Column Recent & Anomalies Hub Overviews"
            ),
            desc: t(
              "dir_arch_p4_c2_desc",
              "Every Elevated Hub opens to a 2-column Recent and Anomalies overview surfacing live schema/lexicon edits and actionable configuration alerts."
            ),
          },
          {
            icon: t("icon_passkey", "passkey"),
            title: t(
              "dir_arch_p4_c3_title",
              "FIDO2 Passkey & TOTP Security {Vault}"
            ),
            desc: t(
              "dir_arch_p4_c3_desc",
              "Hardware-bound WebAuthn Passkeys (Windows Hello, Touch ID, YubiKey) and TOTP gates protect Elevated Hubs inside a right-hand Security {Vault} drawer."
            ),
          },
          {
            icon: t("icon_gpp_bad", "gpp_bad"),
            title: t(
              "dir_arch_p4_c4_title",
              "Dual-Tier Heuristic Scanner & Quarantine Lockdown"
            ),
            desc: t(
              "dir_arch_p4_c4_desc",
              "Merges Bytecode Hound Core + Spoke rules with Zlib/Zstd decompression to lock the OS shell on Tier 8 Malware and enforce a {Citizen}-signed Secure Shred."
            ),
          },
        ],
      },
    };

    const defaultPillar = (pillarMeta as any)[archTab] || pillarMeta.p1;
    const customArchTab = customArchSchema?.tabs?.find(
      (tab: any) => tab.id === archTab
    );
    const customArchCard = customArchTab?.cards?.[0];
    const activePillar = customArchCard
      ? {
          icon: customArchCard.icon || defaultPillar.icon,
          badge: td(customArchCard.overline || defaultPillar.badge),
          heading: td(customArchCard.title || defaultPillar.heading),
          summary: td(customArchCard.desc || defaultPillar.summary),
          cards: (customArchCard.subCards || []).map((sc: any) => ({
            icon: sc.icon || defaultPillar.icon,
            title: td(sc.title || ""),
            desc: td(sc.desc || ""),
          })),
        }
      : defaultPillar;

    const archPillarDefs = [
      {
        id: "p1" as const,
        defaultIcon: t("icon_memory", "memory"),
        defaultLabel: t("dir_ar_t1_lbl", "PILLAR 1"),
        defaultValue: t("dir_ar_t1_val", "Core & Glass"),
      },
      {
        id: "p2" as const,
        defaultIcon: t("icon_hub", "hub"),
        defaultLabel: t("dir_ar_t2_lbl", "PILLAR 2"),
        defaultValue: t("dir_ar_t2_val", "Hub & Spokes"),
      },
      {
        id: "p3" as const,
        defaultIcon: t("icon_shield", "shield"),
        defaultLabel: t("dir_ar_t3_lbl", "PILLAR 3"),
        defaultValue: t("dir_ar_t3_val", "{Vault} & {Lab}"),
      },
      {
        id: "p4" as const,
        defaultIcon: t("icon_admin_panel_settings", "admin_panel_settings"),
        defaultLabel: t("dir_ar_t4_lbl", "PILLAR 4"),
        defaultValue: t("dir_ar_t4_val", "6-Tier & AV"),
      },
    ];

    const [archSearch, setArchSearch] = useState("");
    const [selectedArchCard, setSelectedArchCard] = useState<{
      icon: string;
      title: string;
      desc: string;
      pillarBadge: string;
      pillarHeading: string;
    } | null>(null);

    const normalizedArchSearch = archSearch.trim().toLowerCase();
    const filteredArchCards = useMemo(() => {
      if (!normalizedArchSearch) return activePillar.cards;
      return activePillar.cards.filter((c: any) =>
        `${c.title} ${c.desc}`.toLowerCase().includes(normalizedArchSearch)
      );
    }, [activePillar.cards, normalizedArchSearch]);

    return (
      <div className="flex flex-col gap-5">
        {/* 4 Pillar Tiles (Responsive SidePanel Filter Grid) */}
        <SidePanelFilterBar className="sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {archPillarDefs.map((pDef) => {
            const matchedTab = customArchSchema?.tabs?.find(
              (tb: any) => tb.id === pDef.id
            );
            const resolvedIcon = matchedTab?.icon
              ? t(`icon_${matchedTab.icon}`, matchedTab.icon)
              : pDef.defaultIcon;
            return (
              <DashboardStatTile
                key={pDef.id}
                variant="filter"
                className="!w-full"
                icon={resolvedIcon}
                label={
                  matchedTab?.label ? td(matchedTab.label) : pDef.defaultLabel
                }
                number={
                  matchedTab?.value ? td(matchedTab.value) : pDef.defaultValue
                }
                colorClass="text-[var(--accent)]"
                isActive={archTab === pDef.id}
                onClick={() => setArchTab(pDef.id)}
              />
            );
          })}
        </SidePanelFilterBar>

        {/* Search Bar */}
        <ActionPill
          searchQuery={archSearch}
          setSearchQuery={setArchSearch}
          searchPlaceholder={t("sd_arch_search_placeholder", "Search architecture systems...") as string}
          className="w-full"
        />

        {/* Layer 1: At-a-Glance 2-Column Subsystem Cards */}
        {filteredArchCards.length === 0 ? (
          <EmptyState
            icon={activePillar.icon}
            title={t("no_results", "No matching items found.")}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
            {filteredArchCards.map((c: any, idx: number) => (
              <UniversalCard
                key={`${c.title}-${idx}`}
                layout="vertical-compact"
                icon={c.icon}
                title={c.title}
                subtitle={activePillar.heading}
                onClick={() =>
                  setSelectedArchCard({
                    icon: c.icon,
                    title: c.title,
                    desc: c.desc,
                    pillarBadge: activePillar.badge,
                    pillarHeading: activePillar.heading,
                  })
                }
                className="w-full h-full"
                imageOverlay={
                  <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                    <span className={VAULT_CHIP_CLASS}>
                      <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                        {c.icon}
                      </span>
                      <span>{activePillar.badge.split("•")[0].trim()}</span>
                    </span>
                  </div>
                }
                footer={
                  <div className="flex items-center justify-between gap-2 w-full">
                    <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                      {`${t("system", "System")} ${String(idx + 1).padStart(2, "0")}`}
                    </span>
                    <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                      <span>{t("inspect", "Inspect")}</span>
                      <span className="material-symbols-outlined !text-[13px] leading-none">
                        {t("icon_arrow_forward", "arrow_forward")}
                      </span>
                    </span>
                  </div>
                }
              >
                <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                  {renderCleanInlineText(c.desc)}
                </p>
              </UniversalCard>
            ))}
          </div>
        )}

        {/* Layer 2: Under-the-Hood Architecture Subsystem Detail Drawer */}
        {selectedArchCard && (() => {
          const splitArchitectureBreakdown = (
            rawText: string
          ): Array<{ title: string; body: string }> => {
            const text = (rawText || "").trim();
            if (!text) return [];

            // 1. Detect structured "Feature Title: Details..." segments joined by ". "
            const labelRegex =
              /(?:^|\.\s+)([A-Z0-9][A-Za-z0-9 &/+().,'-]{2,76}):\s+(?=[A-Z0-9a-z.`"'(])/g;
            const hits: Array<{ matchStart: number; bodyStart: number; title: string }> = [];
            let m: RegExpExecArray | null;
            while ((m = labelRegex.exec(text)) !== null) {
              const candidateTitle = m[1].trim();
              // Ignore short protocol/code prefixes like "http:" or "ring::"
              if (candidateTitle.length < 4 || /::/.test(candidateTitle)) continue;
              const matchStart = m.index + (m[0].startsWith(".") ? 1 : 0);
              hits.push({
                matchStart,
                bodyStart: m.index + m[0].length,
                title: candidateTitle,
              });
            }

            if (hits.length >= 2 || (hits.length === 1 && hits[0].matchStart > 35)) {
              const items: Array<{ title: string; body: string }> = [];
              const leading = text.slice(0, hits[0].matchStart).replace(/^\.\s*/, "").trim();
              if (leading.length > 15) {
                items.push({
                  title: t("overview", "Overview"),
                  body: leading.endsWith(".") ? leading : `${leading}.`,
                });
              }
              hits.forEach((hit, idx) => {
                const end = idx + 1 < hits.length ? hits[idx + 1].matchStart : text.length;
                const body = text.slice(hit.bodyStart, end).replace(/^\s+|\s+$/g, "");
                if (body) {
                  items.push({
                    title: hit.title,
                    body: body.endsWith(".") ? body : `${body}.`,
                  });
                }
              });
              if (items.length > 0) return items;
            }

            // 2. Long prose blob without explicit "Title:" headers -> split by sentences or top-level commas
            if (text.length > 260) {
              const sentences = text
                .split(/(?<=\.)\s+(?=[A-Z0-9])/)
                .map((s) => s.trim())
                .filter(Boolean);
              if (sentences.length >= 2) {
                return sentences.map((s, sIdx) => ({
                  title: `${t("detail", "Detail")} ${String(sIdx + 1).padStart(2, "0")}`,
                  body: s,
                }));
              }

              // Single long comma-separated sentence -> split on top-level commas outside parentheses
              const clauses: string[] = [];
              let depth = 0;
              let start = 0;
              for (let i = 0; i < text.length; i++) {
                const ch = text[i];
                if (ch === "(") depth++;
                else if (ch === ")" && depth > 0) depth--;
                else if (ch === "," && depth === 0) {
                  const piece = text.slice(start, i).trim();
                  if (piece) clauses.push(piece);
                  start = i + 1;
                }
              }
              const tail = text.slice(start).replace(/^and\s+/i, "").trim();
              if (tail) clauses.push(tail);

              if (clauses.length >= 3) {
                return clauses.map((c, cIdx) => {
                  const parenIdx = c.indexOf("(");
                  const cleanTitle =
                    parenIdx > 4 && parenIdx < 56
                      ? c.slice(0, parenIdx).trim()
                      : `${t("capability", "Capability")} ${String(cIdx + 1).padStart(2, "0")}`;
                  return {
                    title: cleanTitle,
                    body: c.endsWith(".") ? c : `${c}.`,
                  };
                });
              }
            }

            return [{ title: t("overview", "Overview"), body: text }];
          };

          const breakdownItems = splitArchitectureBreakdown(selectedArchCard.desc);

          return (
            <SidePanel
              isOpen={true}
              onClose={() => setSelectedArchCard(null)}
              title={selectedArchCard.title}
              subtitle={selectedArchCard.pillarHeading}
              icon={selectedArchCard.icon}
              widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
              panelZ="z-[50021]"
              backdropZ="z-[50020]"
            >
              <div className="flex flex-col gap-5 pb-16 w-full">
                <SidePanelHeroCard
                  icon={selectedArchCard.icon}
                  overline={selectedArchCard.pillarBadge}
                  title={selectedArchCard.title}
                  description={renderCleanInlineText(activePillar.summary)}
                  badge={t("active", "Active")}
                  badgeIcon={selectedArchCard.icon}
                  variant="accent"
                >
                  <div className="grid grid-cols-2 gap-3 w-full">
                    <StatBox
                      className="w-full"
                      icon={activePillar.icon}
                      iconColorClass="text-[var(--accent)]"
                      label={t("architecture_pillar", "Architecture Pillar")}
                      value={selectedArchCard.pillarBadge.split("•")[0].trim()}
                    />
                    <StatBox
                      className="w-full"
                      icon={t("icon_checklist", "checklist")}
                      iconColorClass="text-[var(--accent)]"
                      label={t("capabilities", "Capabilities")}
                      value={`${breakdownItems.length} ${breakdownItems.length === 1 ? t("item", "Item") : t("items", "Items")}`}
                    />
                  </div>
                </SidePanelHeroCard>
                <UniversalGroup
                  title={t("sd_guide_under_the_hood", "Under The Hood")}
                  subtitle={selectedArchCard.pillarHeading}
                  icon={t("icon_memory", "memory")}
                >
                  <div
                    className={`grid grid-cols-1 ${
                      breakdownItems.length >= 2 ? "sm:grid-cols-2" : ""
                    } gap-3.5 w-full`}
                  >
                    {breakdownItems.map((item, bIdx) => (
                      <PillarInfoCard
                        key={`arch_bk_${bIdx}`}
                        icon={selectedArchCard.icon}
                        iconColorClass="text-[var(--accent)]"
                        title={renderDirectiveHeading(item.title)}
                        description={renderCleanInlineText(item.body)}
                        footerLeft={`${t("system", "System")} ${String(bIdx + 1).padStart(2, "0")}`}
                      />
                    ))}
                  </div>
                </UniversalGroup>
              </div>
            </SidePanel>
          );
        })()}
      </div>
    );
}


export function WebProtocolsView({
  t,
  td,
  protoTab,
  setProtoTab,
  protoRoleIdx,
  setProtoRoleIdx,
  protoCompIdx,
  setProtoCompIdx,
  protoDomainIdx,
  setProtoDomainIdx,
  protoDrawerRef,
  scrollDrawerIntoCenter,
  elevatedRoles,
  customProtoSchema,
}: any) {
    const complianceTiers = [
      {
        badge: t("sd_proto_tier0_badge", "TIER 0 • PUBLIC SAFE"),
        title: t("sd_proto_tier0_title", "Standard Verified & General Audience"),
        desc: t("sd_proto_tier0_desc", "Eligible for full public indexing across The Nexus, shared Cloud {Blueprints} (SNCXXX), and public {Mason} Profiles. Full {Citizen} Support Desk access."),
        colorClass:
          "border-[color-mix(in_srgb,var(--success)_45%,transparent)] text-[var(--success)]",
        textColor: "text-[var(--success)]",
        icon: t("icon_check_circle", "check_circle"),
      },
      {
        badge: t("sd_proto_tier12_badge", "TIERS 1–2 • FCL EXPLICIT / ILLICIT"),
        title: t(
          "sd_proto_tier12_title",
          "Explicit (T1) & Illicit Content (T2) — Local Allowed, Public Scrubbed"
        ),
        desc: t("sd_proto_tier23_desc", "Permitted in local Vaults, Personal Rig transfers, and decentralized Static Edge manifests. Automatically scrubbed from public Nexus feeds and stripped from confirmed Cloud {Blueprints} (trg_purge_flagged_hash_from_blueprints). Equipping in the active {Blueprint} engages a non-destructive Support Lock on Community {Mod} Support with 1-click active-{Blueprint} unequip while Keeper OS Bug Reports remain open."),
        colorClass:
          "border-[color-mix(in_srgb,var(--info)_45%,transparent)] text-[var(--info)]",
        textColor: "text-[var(--info)]",
        icon: t("icon_visibility_off", "visibility_off"),
      },
      {
        badge: t("sd_proto_tier34_badge", "TIERS 3–4 • FCL SEVERE / PROHIBITED"),
        title: t("sd_proto_tier34_title", "Extreme Violence (T3) & Taboo / Prohibited (T4) — Support Lock"),
        desc: t("sd_proto_tier45_desc", "Permitted strictly within isolated local Vaults. Scrubbed from all public feeds and confirmed Cloud {Blueprints}. Equipping any Tier 1–6 or Unknown {mod} inside the active {Blueprint} engages a non-destructive Support Lock on Community {Mod} Support (1-click active-{Blueprint} unequip without deleting {Vault} files), while Keeper OS Bug Reports remain accessible with zero {mod} telemetry."),
        colorClass:
          "border-[color-mix(in_srgb,var(--danger)_45%,transparent)] text-[var(--danger)]",
        textColor: "text-[var(--danger)]",
        icon: t("icon_lock", "lock"),
      },
      {
        badge: t("sd_proto_tier5_dmca_badge", "TIER 5 • DMCA SAFE HARBOR (17 U.S.C. § 512)"),
        title: t("sd_proto_tier1_title", "DMCA Copyright Takedown Soft-Hide & 10–14d Counter-Notice"),
        desc: t(
          "sd_proto_tier5_dmca_desc",
          "Sworn 17 U.S.C. § 512(c)(3) DMCA notices immediately auto-soft-hide targets (and linked twin/suite modules) at compliance_tier = 5, strip public {Blueprint} hashes, and forward to the Partner Spoke Hub (48h SLA) while Keepers Core logs an encrypted compliance record (public.dmca_compliance_notices). Claimant legal identity is forwarded upon validation for 10–14 business day § 512(g) counter-notices. Never deletes local {Citizen} files."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--warning)_45%,transparent)] text-[var(--warning)]",
        textColor: "text-[var(--warning)]",
        icon: t("icon_gavel", "gavel"),
      },
      {
        badge: t("sd_proto_tier6_tid_badge", "TIER 6 • TAKE IT DOWN ACT (47 U.S.C. § 223a)"),
        title: t("sd_proto_tier2_tid_title", "48h NCII / AI Deepfake Removal, Hash Scrub & Hour-36 Safeguard"),
        desc: t(
          "sd_proto_tier6_tid_desc",
          "Federal TAKE IT DOWN Act (Pub. L. 119-12) filings immediately auto-soft-hide targets and scrub known identical SHA-256 hashes at compliance_tier = 6 within 48 hours (backed by a Keepers Core Hour-36 auto-purge watchdog), keeping victim identity sealed in Keepers Core without § 512(g) counter-notice exposure."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--warning)_45%,transparent)] text-[var(--warning)]",
        textColor: "text-[var(--warning)]",
        icon: t("icon_policy", "policy"),
      },
      {
        badge: t("sd_proto_tier6_report_act_badge", "TIER 7 • FEDERAL REPORT ACT (§ 2258A)"),
        title: t(
          "sd_proto_tier6_report_act_title",
          "Zero Tip-Off Lockdown, 1-Year Forensic Vault & NCMEC Reporting"
        ),
        desc: t(
          "sd_proto_tier6_report_act_desc",
          "Zero-tolerance child-safety lockdown under 18 U.S.C. §§ 2258A–2258C (REPORT Act, Pub. L. 118-59) & FOSTA-SESTA (18 U.S.C. § 2421A). Immediately blacklists targets at compliance_tier = 7 across cloud indexes and shared {Blueprints} without leaking metadata or touching local Citizen files, suppresses all uploader tip-offs and counter-notices, and seals commingled forensic evidence for 1 year via fail-closed ML-KEM-1024 + ECDH P-384 hybrid vaults (enc:asym2:) in Keepers Core (public.report_act_preservations) for NCMEC CyberTipline submission."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--danger)_50%,transparent)] text-[var(--danger)]",
        textColor: "text-[var(--danger)]",
        icon: t("icon_shield_lock", "shield_lock"),
      },
      {
        badge: t("sd_proto_tier7_badge", "TIER 8 • CONFIRMED MALWARE"),
        title: t(
          "sd_proto_tier7_title",
          "Zero-Choice OS Lockdown & Destructive Secure Shred"
        ),
        desc: t(
          "sd_proto_tier7_desc",
          "Malicious payloads, webhook exfiltrators, credential stealers, or unauthorized executables (compliance_tier = 8) detected via SHA-256 DNA or Dual-Tier Rust Heuristics. Immediately halts game launch, isolates the file in Quarantine, locks the OS shell, and requires a {Citizen}-signed Secure Shred."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--danger)_50%,transparent)] text-[var(--danger)]",
        textColor: "text-[var(--danger)]",
        icon: t("icon_gpp_bad", "gpp_bad"),
      },
      {
        badge: t(
          "sd_proto_heuristics_badge",
          "DUAL-TIER RUST AV • BYTECODE & ARCHIVE SCAN"
        ),
        title: t(
          "sd_proto_heuristics_title",
          "Multi-Format Heuristic & Bytecode Scanner"
        ),
        desc: t(
          "sd_proto_heuristics_desc",
          "Combines global Core Heuristics (keeper_heuristic_signatures) and community Spoke Heuristics (heuristic_signatures) to inspect archives, native {mod} modules, script bundles, .dll, .exe, and compiled Python .pyc bytecode before execution."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--accent)]",
        textColor: "text-[var(--accent)]",
        icon: t("icon_security", "security"),
      },
      {
        badge: t(
          "sd_proto_nuclear_badge",
          "NUCLEAR OVERRIDE • PRIVACY-FIRST BAN LEDGER"
        ),
        title: t(
          "sd_proto_nuclear_title",
          "Decoupled Hardware Ban Ledger (hardware_bans)"
        ),
        desc: t(
          "sd_proto_nuclear_desc",
          "Sanctuary OS never tracks Hardware IDs on normal users. Clicking the System Preferences subtitle 5 times reveals the offline Nuclear Override toggle for isolated testing—engaging it severs cloud telemetry and stores an irreversible opt-in ledger only if explicitly submitted, while toggling it back OFF offline cleanly restores normal operation."
        ),
        colorClass:
          "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--accent)]",
        textColor: "text-[var(--accent)]",
        icon: t("icon_policy", "policy"),
      },
    ];

    const protocolDomains = [
      {
        icon: t("icon_hub", "hub"),
        badge: t("sd_proto_d1_badge", "DOMAIN 1 • 10 PROTOCOLS"),
        title: t(
          "sd_proto_d1_title",
          "Foundation, Federation & Sovereignty Protocols"
        ),
        desc: t(
          "sd_proto_d1_desc",
          "Cross-platform binary reconnaissance, Deck Overdrive & Proton resolution, Liquid Glass Optics, Universal Master Schema (27 presets), Code-Switch (7,300+ strings), Cut the Cord, sanctuary.fork.json forks, Zero-Copy Exodus, and Mirror Uplink."
        ),
        rules: [
          {
            icon: t("icon_explore", "explore"),
            title: t("sd_proto_d1_r1_title", "The Cartographer (First-Boot Recon)"),
            desc: t("sd_proto_d1_r1_desc", "Automated first-boot reconnaissance scanner that locates the Game Bin, live {Mods} directory, and external {Vault} archive path."),
          },
          {
            icon: t("icon_hub", "hub"),
            title: t(
              "sd_proto_d1_r2_title",
              "Turnkey Spoke Uplink (SANCTUARY-UPLINK://)"
            ),
            desc: t(
              "sd_proto_d1_r2_desc",
              "1-click onboarding handshake on game-gateway that validates all 61 tables in schema.sql, seeds global_network_status, and auto-provisions the Founding Wayfinder."
            ),
          },
          {
            icon: t("icon_link_off", "link_off"),
            title: t(
              "sd_proto_d1_r3_title",
              "Bilateral Severance ('Cut the Cord')"
            ),
            desc: t(
              "sd_proto_d1_r3_desc",
              "Self-service sovereignty protocol executable by either a Keeper or Wayfinder that logs to audit_logs, sets is_active = false, revokes all active Spoke Gateway Tokens, and permanently purges the sealed Vault credential from the Hub."
            ),
          },
          {
            icon: t("icon_call_split", "call_split"),
            title: t(
              "sd_proto_d1_r4_title",
              "Zero-Conflict Standalone Fork (sanctuary.fork.json)"
            ),
            desc: t(
              "sd_proto_d1_r4_desc",
              "Allows any community to fork Sanctuary OS against a single 61-table schema.sql Supabase project using sanctuary.fork.json + npm run fork:configure without upstream merge conflicts."
            ),
          },
          {
            icon: t("icon_dns", "dns"),
            title: t(
              "sd_proto_d1_r5_title",
              "Full Hub & Spoke Federation Fork"
            ),
            desc: t(
              "sd_proto_d1_r5_desc",
              "Allows self-hosting a complete multi-game Hub (schema_os.sql 28 tables + game-gateway Edge Function) connected to multiple independent child Spoke databases (schema.sql)."
            ),
          },
          {
            icon: t("icon_sync", "sync"),
            title: t(
              "sd_proto_d1_r6_title",
              "Bilateral Directives Sync & Binary Version Ripper"
            ),
            desc: t(
              "sd_proto_d1_r6_desc",
              "Two-way sync between local .md docs and Keepers Core (public.system_directives), plus in-process Rust pelite PE / Info.plist / manifest version extraction across 27 presets."
            ),
          },
          {
            icon: t("icon_sports_esports", "sports_esports"),
            title: t("sd_proto_d1_r7_title", "Deck Overdrive & Gatekeeper Clearance"),
            desc: t(
              "sd_proto_d1_r7_desc",
              "Unifies Steam Deck Gamescope/hidraw 60 FPS Virtual Pointer & Proton compatdata prefix launching alongside macOS Touch ID WebAuthn and com.apple.quarantine clearing."
            ),
          },
          {
            icon: t("icon_auto_awesome", "auto_awesome"),
            title: t("sd_proto_d1_r8_title", "Liquid Glass Optics & Per-Space Themes"),
            desc: t(
              "sd_proto_d1_r8_desc",
              "1:1 physical-pixel WebGL2 refraction with 7 bundled wallpapers, custom Spoke {Chameleon} packs, and responsive mobile liquid glass pills."
            ),
          },
          {
            icon: t("icon_translate", "translate"),
            title: t("sd_proto_d1_r9_title", "Code-Switch Lexicon Engine V2"),
            desc: t(
              "sd_proto_d1_r9_desc",
              "Auto-synced 7,300+-key Standard English baseline with Sparse Delta Override packs, 21 Dynamic {Glossary} Tokens, and Guided Icon Overrides."
            ),
          },
          {
            icon: t("icon_move_to_inbox", "move_to_inbox"),
            title: t("sd_proto_d1_r10_title", "Zero-Copy Exodus"),
            desc: t(
              "sd_proto_d1_r10_desc",
              "Out-of-tree MO2, Vortex, and staging setup importer with ByteHound screening, OS hardlink absorption, and automatic {Blueprint} profile reconstruction."
            ),
          },
        ],
      },
      {
        icon: t("icon_inventory_2", "inventory_2"),
        badge: t("sd_proto_d2_badge", "DOMAIN 2 • 10 PROTOCOLS"),
        title: t("sd_proto_d2_title", "{Vault} Airgap, Static Edge & {Mod} Pipeline"),
        desc: t("sd_proto_d2_desc", "Differential Rayon VFS projection, Static Edge polling, suite grouping, 3-Tile {Mod} Studio, Live-Wire Workbench, Browser Autoloader, Quartermaster, Rosetta Protocol, and Cloud-Sync Sentinel."),
        rules: [
          {
            icon: t("icon_inventory_2", "inventory_2"),
            title: t("sd_proto_d2_r1_title", "Symlink Airgap 2.5 (Differential VFS)"),
            desc: t("sd_proto_d2_r1_desc", "Projects active {mods} from {Vault}/{Mods}/ into live game directories via differential Rayon NTFS hardlink/junction & POSIX symlink reconciliation."),
          },
          {
            icon: t("icon_cloud_done", "cloud_done"),
            title: t(
              "sd_proto_d2_r2_title",
              "Decentralized Static Edge & Direct Push"
            ),
            desc: t("sd_proto_d2_r2_desc", "Binds SHA-256 lineage in .sanctuary_cache.db, polls .sanctuary.manifest.json & .sanctuary.override.json via HTTP GET, and pushes Ed25519-signed manifests to 6 providers including S3/R2."),
          },
          {
            icon: t("icon_folder_open", "folder_open"),
            title: t("sd_proto_d2_r3_title", "{Mod} Suite Parent Grouping"),
            desc: t("sd_proto_d2_r3_desc", "Automatically groups multi-file {mod} suites and companion module + script pairs into one clean Parent Card with an expandable Linked Modules drawer."),
          },
          {
            icon: t("icon_view_quilt", "view_quilt"),
            title: t("sd_proto_d2_r4_title", "Unified 3-Tile {Mod} Studio"),
            desc: t("sd_proto_d2_r4_desc", "Standardized 3-step publishing workflow (Details & Versions, Files & Folders, Rules & Upload) with Stable/Beta/Alpha channels shared across {Mason} Workshop and Architect Console."),
          },
          {
            icon: t("icon_construction", "construction"),
            title: t("sd_proto_d2_r5_title", "2-Column Live-Wire Workbench & Timeline Diff"),
            desc: t(
              "sd_proto_d2_r5_desc",
              "60 FPS Visual Config Editor with lossless TOML/YAML/JSONC round-trips, category pills, range steppers, No-Code Template Builder, and [In-Game Engine Edit] Monaco diffs."
            ),
          },
          {
            icon: t("icon_public", "public"),
            title: t(
              "sd_proto_d2_r6_title",
              "Browser Autoloader, Direct HTTPS & Deep Links"
            ),
            desc: t("sd_proto_d2_r6_desc", "Guided (1 of N) Side Browser queue alongside direct SHA-256 HTTPS transfers, tri-OS sanctuary:// / nxm:// / ror2mm:// / curseforge:// Deep Links, and local DPAPI BYO-API-Key Broker."),
          },
          {
            icon: t("icon_history", "history"),
            title: t("sd_proto_d2_r7_title", "Echo Archive & Rollback Lineage"),
            desc: t(
              "sd_proto_d2_r7_desc",
              "Retains local previous_hashes archives so rollback swaps to verified prior versions execute offline with zero re-downloads."
            ),
          },
          {
            icon: t("icon_rule_folder", "rule_folder"),
            title: t("sd_proto_d2_r8_title", "The Quartermaster (FOMOD & BAIN Wizard)"),
            desc: t(
              "sd_proto_d2_r8_desc",
              "Guided .fomod (ModuleConfig.xml UTF-8/UTF-16LE, <gameDependency>) and BAIN installer wizard with non-destructive reconfiguration inside ModDossier."
            ),
          },
          {
            icon: t("icon_swap_horiz", "swap_horiz"),
            title: t("sd_proto_d2_r9_title", "The Rosetta Protocol & Lockfile Hydration"),
            desc: t(
              "sd_proto_d2_r9_desc",
              "Translates Modrinth .mrpack, CurseForge manifests, Nexus collections, and .wabbajack archives into deterministic .sanctuary-blueprint.lock.json 1-click hydration plans."
            ),
          },
          {
            icon: t("icon_cloud_off", "cloud_off"),
            title: t("sd_proto_d2_r10_title", "Cloud-Sync Folder Sentinel"),
            desc: t(
              "sd_proto_d2_r10_desc",
              "Detects active OneDrive, Dropbox, iCloud Drive, and Google Drive reparse locks on {Vault}, Staging, and game targets before symlink/hardlink projection can conflict."
            ),
          },
        ],
      },
      {
        icon: t("icon_radar", "radar"),
        badge: t("sd_proto_d3_badge", "DOMAIN 3 • 9 PROTOCOLS"),
        title: t("sd_proto_d3_title", "Stability, Load Order & Sandbox Protocols"),
        desc: t("sd_proto_d3_desc", "Topological LOOT/DAG load order compilation, SQLite-cached Conflict Radar 2.0, Highlander/Twin cohesion, Deep Yeet cascades, Homestead Lab, Creator Airlock, Save Doctor, and Time Capsule hardlinks."),
        rules: [
          {
            icon: t("icon_layers", "layers"),
            title: t(
              "sd_proto_d3_r1_title",
              "Schema-Driven Load Order Compiler"
            ),
            desc: t(
              "sd_proto_d3_r1_desc",
              "Compiles priority via folder_priority (dynamic manifest + schema priority folders), manifest_list, numeric_prefix, or timestamp with DFS cycle breaking and external LOOT rules."
            ),
          },
          {
            icon: t("icon_radar", "radar"),
            title: t(
              "sd_proto_d3_r2_title",
              "Conflict Radar 2.0 (SQLite Cached TOCs)"
            ),
            desc: t(
              "sd_proto_d3_r2_desc",
              "Rayon analyzer parsing TES4/BSA/BA2/LSPK/PAK/UTOC/RDAR/RPF7/JSON/XML with SQLite caching, Casual 'Pick a Winner' overrides, and Advanced Must Load After/Before rules."
            ),
          },
          {
            icon: t("icon_swap_horiz", "swap_horiz"),
            title: t(
              "sd_proto_d3_r3_title",
              "The Highlander Rule"
            ),
            desc: t(
              "sd_proto_d3_r3_desc",
              "Enforces mutually exclusive Flavor/slot groups (highlander_group_id) with explicit Swap, Keep Both, or Cancel confirmation prompts."
            ),
          },
          {
            icon: t("icon_link", "link"),
            title: t(
              "sd_proto_d3_r4_title",
              "Nuclear Family Cohesion (Twins & Groups)"
            ),
            desc: t("sd_proto_d3_r4_desc", "Bidirectionally links companion modules, script twins, and shared-stem artifact_groups across deployment and toggles."),
          },
          {
            icon: t("icon_account_tree", "account_tree"),
            title: t(
              "sd_proto_d3_r5_title",
              "Chain-Link Dependencies & Deep Yeet 2.0"
            ),
            desc: t("sd_proto_d3_r5_desc", "Auto-equips required master {mods} on enable, and halts for {Citizen} confirmation to cleanly cascade-unequip orphaned child {mods} on removal."),
          },
          {
            icon: t("icon_science", "science"),
            title: t("sd_proto_d3_r6_title", "Homestead Lab & Groundhog Sandbox"),
            desc: t(
              "sd_proto_d3_r6_desc",
              "Isolates primary saves while booting 100% Nuke or 1v1 sandbox tests, correlating crash logs in <10ms against SQLite Radar chunks, with strict opt-in OFF cloud certificates."
            ),
          },
          {
            icon: t("icon_history", "history"),
            title: t("sd_proto_d3_r7_title", "Time Capsule (Zero-Copy Pointer Swaps)"),
            desc: t(
              "sd_proto_d3_r7_desc",
              "Rayon delta-math & zero-copy OS hardlink pointer indexing for instant Engine Core version pointer swaps without redownloading patches, paired with strictly additive World-lane save restoration."
            ),
          },
          {
            icon: t("icon_vpn_key", "vpn_key"),
            title: t("sd_proto_d3_r8_title", "Creator Airlock (External Tool Runner)"),
            desc: t(
              "sd_proto_d3_r8_desc",
              "Launches external authoring suites inside Homestead's save-airgapped sandbox via host or Proton and restores live saves on exit (distinct from Open {Mason} Workshop)."
            ),
          },
          {
            icon: t("icon_medical_services", "medical_services"),
            title: t("sd_proto_d3_r9_title", "Save Doctor & Crash Autopsy"),
            desc: t(
              "sd_proto_d3_r9_desc",
              "Records per-save mod DNA manifests (.sanctuary-save-manifest.json) and performs pre-launch missing-mod alerts + instant exception diagnosis."
            ),
          },
        ],
      },
      {
        icon: t("icon_shield", "shield"),
        badge: t("sd_proto_d4_badge", "DOMAIN 4 • 8 PROTOCOLS"),
        title: t(
          "sd_proto_d4_title",
          "Zero-Knowledge Security, DMCA & Shield Protocols"
        ),
        desc: t(
          "sd_proto_d4_desc",
          "Hardware WebAuthn FIDO2 gates, Echo Suppressor alert sync, Dual-Tier Rust Heuristics, Tier 8 Malware Lockdown, Tier 7 Federal REPORT Act 1-Year Vault, Tier 6 TAKE IT DOWN 48h hash scrub, Spoke-routed Tier 5 DMCA Safe Harbor, Tiers 1–4 FCL isolation, DEFCON 1 pre-patch shield, and bidirectional Nuclear Override."
        ),
        rules: [
          {
            icon: t("icon_passkey", "passkey"),
            title: t("sd_proto_d4_r1_title", "Zero-Knowledge Seal (FIDO2 & TOTP)"),
            desc: t("sd_proto_d4_r1_desc", "Requires hardware-bound WebAuthn Passkeys, Touch ID, or TOTP verification + OWASP 600k blinding for Elevated Clearances inside the Security {Vault} drawer."),
          },
          {
            icon: t("icon_notifications_off", "notifications_off"),
            title: t("sd_proto_d4_r2_title", "Echo Suppressor (Encrypted Alert Sync)"),
            desc: t("sd_proto_d4_r2_desc", "Synchronizes encrypted alert dismissals across Desktop, Steam Deck, and Web so notices fire once per account; Pocket Radar sync remains strict opt-in OFF."),
          },
          {
            icon: t("icon_cleaning_services", "cleaning_services"),
            title: t("sd_proto_d4_r3_title", "Ghost Scrubber (In-Memory PII Scrubbing)"),
            desc: t("sd_proto_d4_r3_desc", "Scrubs OS usernames, paths, IPs, MACs, SIDs, and HWIDs purely in-memory on read (never mutating live game logs) before telemetry leaves the rig."),
          },
          {
            icon: t("icon_security", "security"),
            title: t("sd_proto_d4_r4_title", "Bytecode Hound Dual-Tier Heuristics"),
            desc: t(
              "sd_proto_d4_r4_desc",
              "Merges global Core and community Spoke signatures with Zlib/Zstd stream & bytecode inspection across executables, archives, and masquerading extensions."
            ),
          },
          {
            icon: t("icon_gpp_bad", "gpp_bad"),
            title: t(
              "sd_proto_d4_r5_title",
              "Zero-Choice Lockdown & Secure Shred (Tier 8)"
            ),
            desc: t("sd_proto_d4_r5_desc", "Confirmed Tier 8 Malware (and confirmed Tier 7 Lockdown hashes) locks the OS shell, displays Triggered By & Detection Source attribution, and requires a {Citizen} signature for multi-pass Secure Shredding."),
          },
          {
            icon: t("icon_visibility_off", "visibility_off"),
            title: t(
              "sd_proto_d4_r6_title",
              "Compliance Tiers 1–6 Surface Isolation & Support Lock"
            ),
            desc: t("sd_proto_d4_r6_desc", "Permits FCL Tiers 1–4 in local Vaults while stripping Tiers 1–8 from public Nexus feeds and Cloud {Blueprints}, and applies non-destructive Community {Mod} Support Lock."),
          },
          {
            icon: t("icon_cell_tower", "cell_tower"),
            title: t(
              "sd_proto_d4_r7_title",
              "DEFCON 1 Pre-Patch Shield & Bidirectional Nuclear Override"
            ),
            desc: t("sd_proto_d4_r7_desc", "Smart version-aware DEFCON shield skips already-indexed builds, lets launchers update normally, and prompts post-update pointer indexing; 5-click System Preferences Nuclear Override toggles offline airgap mode bidirectionally."),
          },
          {
            icon: t("icon_gavel", "gavel"),
            title: t("sd_proto_d4_r8_title", "Statutory Tier 5 DMCA, Tier 6 TAKE IT DOWN & Tier 7 REPORT Act Vault"),
            desc: t("sd_proto_d4_r8_desc", "Sworn 17 U.S.C. § 512 DMCA (Tier 5) and 48h TAKE IT DOWN Act (Tier 6 + Hour-36 hash scrub) filings immediately auto-soft-hide suites under a 48h Spoke SLA, while Tier 7 REPORT Act (§ 2258A) escalations enforce zero tip-off and 1-year encrypted NCMEC preservation in Keepers Core."),
          },
        ],
      },
    ];

    const customProtoRolesTab = customProtoSchema?.tabs?.find(
      (tab: any) => tab.id === "roles"
    );
    const customProtoCompTab = customProtoSchema?.tabs?.find(
      (tab: any) => tab.id === "compliance"
    );
    const customProtoListTab = customProtoSchema?.tabs?.find(
      (tab: any) => tab.id === "list"
    );

    const effectiveProtoRoles =
      customProtoRolesTab && customProtoRolesTab.cards.length > 0
        ? customProtoRolesTab.cards.map((c: any) => ({
            short: td(c.title || ""),
            icon: c.icon,
            title: td(c.title || ""),
            badge: td(c.overline || c.footerMeta || ""),
            desc: td(c.desc || ""),
            requiresPasskey: c.status !== "citizen",
            subCards: (c.subCards || []).map((sc: any) => ({
              ...sc,
              title: td(sc.title || ""),
              desc: td(sc.desc || ""),
            })),
          }))
        : elevatedRoles;

    const effectiveComplianceTiers =
      customProtoCompTab && customProtoCompTab.cards.length > 0
        ? customProtoCompTab.cards.map((c: any, idx: any) => ({
            badge: td(c.overline || c.badge || ""),
            title: td(c.title || ""),
            desc: td(c.desc || ""),
            colorClass:
              complianceTiers[idx]?.colorClass ||
              "border-[color-mix(in_srgb,var(--accent)_45%,transparent)] text-[var(--accent)]",
            textColor: complianceTiers[idx]?.textColor || "text-[var(--accent)]",
            icon: c.icon || complianceTiers[idx]?.icon || t("icon_shield", "shield"),
          }))
        : complianceTiers;

    const effectiveProtocolDomains =
      customProtoListTab && customProtoListTab.cards.length > 0
        ? customProtoListTab.cards.map((c: any) => ({
            icon: c.icon,
            badge: td(c.overline || c.badge || ""),
            title: td(c.title || ""),
            desc: td(c.desc || ""),
            rules: (c.subCards || []).map((sc: any) => ({
              icon: sc.icon,
              title: td(sc.title || ""),
              desc: td(sc.desc || ""),
            })),
          }))
        : protocolDomains;

    const totalProtoRules = effectiveProtocolDomains.reduce(
      (acc: any, d: any) => acc + (d.rules?.length || 0),
      0
    );

    const [protoSearch, setProtoSearch] = useState("");
    const [selectedProtoDetail, setSelectedProtoDetail] = useState<{
      kind: "role" | "compliance" | "domain";
      index: number;
    } | null>(null);

    const normalizedProtoSearch = protoSearch.trim().toLowerCase();

    const filteredRoles = useMemo(() => {
      return effectiveProtoRoles
        .map((role: any, idx: number) => ({ role, idx }))
        .filter(({ role }: any) => {
          if (!normalizedProtoSearch) return true;
          const hay = `${role.badge} ${role.title} ${role.desc} ${(role.subCards || [])
            .map((sc: any) => `${sc.title} ${sc.desc}`)
            .join(" ")}`.toLowerCase();
          return hay.includes(normalizedProtoSearch);
        });
    }, [effectiveProtoRoles, normalizedProtoSearch]);

    const filteredCompliance = useMemo(() => {
      return effectiveComplianceTiers
        .map((tier: any, idx: number) => ({ tier, idx }))
        .filter(({ tier }: any) => {
          if (!normalizedProtoSearch) return true;
          return `${tier.badge} ${tier.title} ${tier.desc}`
            .toLowerCase()
            .includes(normalizedProtoSearch);
        });
    }, [effectiveComplianceTiers, normalizedProtoSearch]);

    const filteredDomains = useMemo(() => {
      return effectiveProtocolDomains
        .map((dom: any, idx: number) => ({ dom, idx }))
        .filter(({ dom }: any) => {
          if (!normalizedProtoSearch) return true;
          const hay = `${dom.badge} ${dom.title} ${dom.desc} ${(dom.rules || [])
            .map((r: any) => `${r.title} ${r.desc}`)
            .join(" ")}`.toLowerCase();
          return hay.includes(normalizedProtoSearch);
        });
    }, [effectiveProtocolDomains, normalizedProtoSearch]);

    const activeProtoDetailData = useMemo(() => {
      if (!selectedProtoDetail) return null;
      if (selectedProtoDetail.kind === "role") {
        const role = effectiveProtoRoles[selectedProtoDetail.index];
        if (!role) return null;
        return {
          title: role.title,
          subtitle: role.badge,
          icon: role.icon,
          overline: role.badge,
          desc: role.desc,
          badge: role.requiresPasskey
            ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
            : t("role_citizen", "{Citizen}"),
          badgeIcon: role.requiresPasskey
            ? t("icon_passkey", "passkey")
            : t("icon_check_circle", "check_circle"),
          variant: (role.requiresPasskey ? "warning" : "accent") as "accent" | "warning" | "success" | "danger",
          groupTitle: t("sd_guide_permissions_title", "Clearance Capabilities"),
          groupSub: role.badge,
          items: (role.subCards || []).map((sc: any, i: number) => ({
            icon: sc.icon || t("icon_check_circle", "check_circle"),
            title: sc.title,
            desc: sc.desc,
            footerLeft: `${t("capability", "Capability")} ${String(i + 1).padStart(2, "0")}`,
          })),
        };
      }
      if (selectedProtoDetail.kind === "compliance") {
        const tier = effectiveComplianceTiers[selectedProtoDetail.index];
        if (!tier) return null;
        const badgeLower = `${tier.badge || ""} ${tier.title || ""}`.toLowerCase();
        const isTier0 = /tier\s*0|public\s*safe|public\s*verified/.test(badgeLower);
        const isTier8 = /tier\s*8|malware|quarantine|heuristic/.test(badgeLower);
        const isTier7 = /tier\s*7|report\s*act|ncmec/.test(badgeLower);
        const isLegal = /tier\s*[56]|dmca|take\s*it\s*down/.test(badgeLower);

        const complianceStats = [
          {
            icon: t("icon_folder_special", "folder_special"),
            color: isTier8 ? "text-[var(--danger)]" : "text-[var(--success)]",
            label: t("sd_proto_stat_local_files", "Local {Vault} Files"),
            value: isTier8
              ? t("sd_proto_val_quarantined", "Quarantined (Tier 8 Only)")
              : t("sd_proto_val_untouched", "100% Untouched"),
          },
          {
            icon: t("icon_public", "public"),
            color: isTier0 ? "text-[var(--success)]" : "text-[var(--warning)]",
            label: t("sd_proto_stat_public_feeds", "Public Nexus & {Blueprints}"),
            value: isTier0
              ? t("sd_proto_val_public_allowed", "Full Public Indexing")
              : t("sd_proto_val_public_scrubbed", "Scrubbed / Suppressed"),
          },
          {
            icon: t("icon_support_agent", "support_agent"),
            color: isTier0 ? "text-[var(--success)]" : "text-[var(--warning)]",
            label: t("sd_proto_stat_support", "Community Support Desk"),
            value: isTier0
              ? t("sd_proto_val_support_open", "Full Access")
              : isTier8
                ? t("sd_proto_val_support_lockdown", "OS Lockdown Until Shred")
                : t("sd_proto_val_support_locked", "Locked While Equipped"),
          },
          {
            icon: t("icon_gavel", "gavel"),
            color: isTier7 || isTier8 ? "text-[var(--danger)]" : "text-[var(--accent)]",
            label: t("sd_proto_stat_review", "Review & Appeals"),
            value: isTier0
              ? t("sd_proto_val_review_none", "No Restrictions")
              : isTier7
                ? t("sd_proto_val_review_statutory", "Statutory Preservation")
                : isLegal
                  ? t("sd_proto_val_review_sla", "48h Spoke SLA / Notice")
                  : t("sd_proto_val_review_appealable", "Appealable via SOP"),
          },
        ];

        const complianceCards = [
          {
            icon: t("icon_shield", "shield"),
            title: t("sd_proto_card_local_title", "Local Sovereignty & File Handling"),
            desc: isTier8
              ? t(
                  "sd_proto_card_local_t8",
                  "Tier 8 Confirmed Malware is the only tier that triggers local quarantine and full-OS lockdown until the {Citizen} signs a Secure Shred."
                )
              : t(
                  "sd_proto_card_local_safe",
                  "Sanctuary OS never scans, reports, quarantines, or deletes local {Vault} files for this tier. Your local files stay 100% under your control."
                ),
            footerLeft: t("sd_proto_scope_local", "Local Device"),
          },
          {
            icon: t("icon_cloud_off", "cloud_off"),
            title: t("sd_proto_card_cloud_title", "Cloud Catalog & Support Scope"),
            desc: isTier0
              ? t(
                  "sd_proto_card_cloud_t0",
                  "Eligible for public indexing on The Nexus, shared Cloud {Blueprints}, and Community {Mod} Support tickets."
                )
              : t(
                  "sd_proto_card_cloud_restricted",
                  "Automatically omitted from public Nexus feeds and stripped from shared Cloud {Blueprints}. Keeper OS Bug Reports remain accessible with zero {mod} telemetry."
                ),
            footerLeft: t("sd_proto_scope_cloud", "Cloud & Support"),
          },
        ];

        return {
          title: td(tier.title),
          subtitle: td(tier.badge),
          icon: tier.icon,
          overline: td(tier.badge),
          desc: td(tier.desc),
          badge: td(tier.badge).split("•")[0].trim(),
          badgeIcon: tier.icon,
          variant: (/danger/.test(tier.textColor || "")
            ? "danger"
            : /warning/.test(tier.textColor || "")
              ? "warning"
              : /success/.test(tier.textColor || "")
                ? "success"
                : "accent") as "accent" | "warning" | "success" | "danger",
          stats: complianceStats,
          groupTitle: t("sd_proto_enforcement_title", "Enforcement & Handling"),
          groupSub: td(tier.badge),
          items: complianceCards,
        };
      }
      const dom = effectiveProtocolDomains[selectedProtoDetail.index];
      if (!dom) return null;
      return {
        title: dom.title,
        subtitle: dom.badge,
        icon: dom.icon,
        overline: dom.badge,
        desc: dom.desc,
        badge: dom.badge.split("•")[0].trim(),
        badgeIcon: dom.icon,
        variant: "accent" as const,
        groupTitle: t("sd_proto_domain_rules_title", "Domain Protocols"),
        groupSub: `${(dom.rules || []).length} ${t("dir_proto_rules_unit", "Rules")}`,
        items: (dom.rules || []).map((r: any, i: number) => ({
          icon: r.icon || dom.icon,
          title: r.title,
          desc: r.desc,
          footerLeft: `${t("protocol", "Protocol")} ${String(i + 1).padStart(2, "0")}`,
        })),
      };
    }, [selectedProtoDetail, effectiveProtoRoles, effectiveComplianceTiers, effectiveProtocolDomains, t]);

    return (
      <div className="flex flex-col gap-5">
        {/* 1x3 Top Tiles */}
        <SidePanelFilterBar className="sm:grid-cols-3 gap-3">
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={
              customProtoRolesTab?.icon
                ? t(
                    `icon_${customProtoRolesTab.icon}`,
                    customProtoRolesTab.icon
                  )
                : t("icon_admin_panel_settings", "admin_panel_settings")
            }
            label={`${effectiveProtoRoles.length} ${t("dir_guide_tiers_unit", "TIERS")}`}
            number={
              customProtoRolesTab?.value
                ? td(customProtoRolesTab.value)
                : t("dir_pr_t1_val", "Role Matrix")
            }
            colorClass="text-[var(--accent)]"
            isActive={protoTab === "roles"}
            onClick={() => setProtoTab("roles")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={
              customProtoCompTab?.icon
                ? t(`icon_${customProtoCompTab.icon}`, customProtoCompTab.icon)
                : t("icon_shield", "shield")
            }
            label={
              customProtoCompTab?.label
                ? td(customProtoCompTab.label)
                : t("dir_pr_t2_lbl", "TIERS 0–8")
            }
            number={
              customProtoCompTab?.value
                ? td(customProtoCompTab.value)
                : t("dir_pr_t2_val", "Safety & AV")
            }
            colorClass="text-[var(--accent)]"
            isActive={protoTab === "compliance"}
            onClick={() => setProtoTab("compliance")}
          />
          <DashboardStatTile
            variant="filter"
            className="!w-full"
            icon={
              customProtoListTab?.icon
                ? t(`icon_${customProtoListTab.icon}`, customProtoListTab.icon)
                : t("icon_policy", "policy")
            }
            label={`${totalProtoRules} ${t("dir_proto_rules_unit", "RULES")}`}
            number={
              customProtoListTab?.value
                ? td(customProtoListTab.value)
                : t("dir_pr_t3_val", "OS Protocols")
            }
            colorClass="text-[var(--accent)]"
            isActive={protoTab === "list"}
            onClick={() => setProtoTab("list")}
          />
        </SidePanelFilterBar>

        {/* Search Bar */}
        <ActionPill
          searchQuery={protoSearch}
          setSearchQuery={setProtoSearch}
          searchPlaceholder={t("sd_proto_search_placeholder", "Search roles, compliance tiers, or protocols...") as string}
          className="w-full"
        />

        {/* Tab 1: 6-Tier Role Matrix (2-Column Cards) */}
        {protoTab === "roles" && (
          filteredRoles.length === 0 ? (
            <EmptyState
              icon={t("icon_admin_panel_settings", "admin_panel_settings")}
              title={t("no_results", "No matching items found.")}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
              {filteredRoles.map(({ role, idx }: any) => (
                <UniversalCard
                  key={`${role.short}-${idx}`}
                  layout="vertical-compact"
                  icon={role.icon}
                  title={role.title}
                  subtitle={role.badge}
                  onClick={() => setSelectedProtoDetail({ kind: "role", index: idx })}
                  className="w-full h-full"
                  imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                      <span className={VAULT_CHIP_CLASS}>
                        <span
                          className={`material-symbols-outlined !text-[12px] ${
                            role.requiresPasskey ? "text-[var(--warning)]" : "text-[var(--success)]"
                          }`}
                        >
                          {role.requiresPasskey
                            ? t("icon_passkey", "passkey")
                            : t("icon_check_circle", "check_circle")}
                        </span>
                        <span>
                          {role.requiresPasskey
                            ? t("auth_passkey_badge_fido", "FIDO2 Passkey")
                            : t("role_citizen", "{Citizen}")}
                        </span>
                      </span>
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                        {`${(role.subCards || []).length} ${t("items", "Items")}`}
                      </span>
                      <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                        <span>{t("inspect", "Inspect")}</span>
                        <span className="material-symbols-outlined !text-[13px] leading-none">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                    {renderCleanInlineText(role.desc)}
                  </p>
                </UniversalCard>
              ))}
            </div>
          )
        )}

        {/* Tab 2: Compliance Tiers 0–8 & Heuristics Defense Matrix (2-Column Cards) */}
        {protoTab === "compliance" && (
          filteredCompliance.length === 0 ? (
            <EmptyState
              icon={t("icon_shield", "shield")}
              title={t("no_results", "No matching items found.")}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
              {filteredCompliance.map(({ tier, idx }: any) => (
                <UniversalCard
                  key={`${tier.badge}-${idx}`}
                  layout="vertical-compact"
                  icon={tier.icon}
                  title={tier.title}
                  subtitle={tier.badge}
                  onClick={() => setSelectedProtoDetail({ kind: "compliance", index: idx })}
                  className="w-full h-full"
                  imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className={`material-symbols-outlined !text-[12px] ${tier.textColor}`}>
                          {tier.icon}
                        </span>
                        <span>{tier.badge.split("•")[0].trim()}</span>
                      </span>
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                        {t("sd_proto_compliance_label", "Compliance Matrix")}
                      </span>
                      <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                        <span>{t("inspect", "Inspect")}</span>
                        <span className="material-symbols-outlined !text-[13px] leading-none">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                    {renderCleanInlineText(tier.desc)}
                  </p>
                </UniversalCard>
              ))}
            </div>
          )
        )}

        {/* Tab 3: OS Protocols Organized into Domain Cards (2-Column Cards) */}
        {protoTab === "list" && (
          filteredDomains.length === 0 ? (
            <EmptyState
              icon={t("icon_policy", "policy")}
              title={t("no_results", "No matching items found.")}
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
              {filteredDomains.map(({ dom, idx }: any) => (
                <UniversalCard
                  key={`${dom.badge}-${idx}`}
                  layout="vertical-compact"
                  icon={dom.icon}
                  title={dom.title}
                  subtitle={dom.badge}
                  onClick={() => setSelectedProtoDetail({ kind: "domain", index: idx })}
                  className="w-full h-full"
                  imageOverlay={
                    <div className="absolute top-3 left-3 flex flex-wrap gap-2 z-30">
                      <span className={VAULT_CHIP_CLASS}>
                        <span className="material-symbols-outlined !text-[12px] text-[var(--accent)]">
                          {dom.icon}
                        </span>
                        <span>{dom.badge.split("•")[0].trim()}</span>
                      </span>
                    </div>
                  }
                  footer={
                    <div className="flex items-center justify-between gap-2 w-full">
                      <span className="text-[10px] font-mono font-bold text-[var(--subtext)] opacity-80">
                        {`${(dom.rules || []).length} ${t("dir_proto_rules_unit", "Rules")}`}
                      </span>
                      <span className="text-[10px] font-black text-[var(--text)] opacity-85 group-hover/card:opacity-100 group-hover/card:text-[var(--accent)] uppercase tracking-widest transition-colors flex items-center gap-1 shrink-0 ml-auto">
                        <span>{t("inspect", "Inspect")}</span>
                        <span className="material-symbols-outlined !text-[13px] leading-none">
                          {t("icon_arrow_forward", "arrow_forward")}
                        </span>
                      </span>
                    </div>
                  }
                >
                  <p className="text-xs text-[var(--subtext)] opacity-85 leading-relaxed line-clamp-2 m-0">
                    {renderCleanInlineText(dom.desc)}
                  </p>
                </UniversalCard>
              ))}
            </div>
          )
        )}

        {/* Layer 2: Under-the-Hood Protocol / Tier / Role Detail Drawer */}
        {activeProtoDetailData && (
          <SidePanel
            isOpen={true}
            onClose={() => setSelectedProtoDetail(null)}
            title={activeProtoDetailData.title}
            subtitle={activeProtoDetailData.subtitle}
            icon={activeProtoDetailData.icon}
            widthClass="w-[94vw] sm:w-[86vw] lg:w-[68vw] max-w-4xl"
            panelZ="z-[50021]"
            backdropZ="z-[50020]"
          >
            <div className="flex flex-col gap-5 pb-16 w-full">
              <SidePanelHeroCard
                icon={activeProtoDetailData.icon}
                overline={activeProtoDetailData.overline}
                title={activeProtoDetailData.title}
                description={renderCleanInlineText(activeProtoDetailData.desc)}
                badge={activeProtoDetailData.badge}
                badgeIcon={activeProtoDetailData.badgeIcon}
                variant={activeProtoDetailData.variant}
              >
                {(activeProtoDetailData as any).stats && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
                    {(activeProtoDetailData as any).stats.map((st: any, sIdx: number) => (
                      <StatBox
                        key={`proto_st_${sIdx}`}
                        className="w-full"
                        icon={st.icon}
                        iconColorClass={st.color}
                        label={st.label}
                        value={st.value}
                      />
                    ))}
                  </div>
                )}
              </SidePanelHeroCard>

              {activeProtoDetailData.items.length > 0 && (
                <UniversalGroup
                  title={activeProtoDetailData.groupTitle}
                  subtitle={activeProtoDetailData.groupSub}
                  icon={t("icon_checklist", "checklist")}
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full">
                    {activeProtoDetailData.items.map((it: any, iIdx: number) => (
                      <PillarInfoCard
                        key={`proto_det_${iIdx}`}
                        icon={it.icon}
                        iconColorClass="text-[var(--accent)]"
                        title={renderDirectiveHeading(it.title)}
                        description={renderCleanInlineText(it.desc)}
                        footerLeft={it.footerLeft}
                      />
                    ))}
                  </div>
                </UniversalGroup>
              )}
            </div>
          </SidePanel>
        )}
      </div>
    );
}
