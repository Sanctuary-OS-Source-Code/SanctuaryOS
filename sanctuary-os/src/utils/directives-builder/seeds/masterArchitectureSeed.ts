import type { DirectiveBuilderSchema, DirectiveBuilderCard } from "../types";
import { CURRENT_DIRECTIVE_SCHEMA_VERSION } from "../types";

export function buildMasterArchitectureSchema(
  t: (key: string, fallback: string) => string,
  g: (txt: string) => string,
  elevatedRolesCards: DirectiveBuilderCard[]
): DirectiveBuilderSchema {
    return {
      slug: "master_architecture",
      _schemaVersion: CURRENT_DIRECTIVE_SCHEMA_VERSION,
      title: g("Master Architecture & Feature Blueprint"),
      summary: g(
        "Deep-dive interactive explorer into the Tauri v2 Rust core, Universal Master Schema, Code-Switch, Mirror Uplink, Symlink Airgap, Edge Pulse, Groundhog Sandbox, and Bytecode Hound."
      ),
      tabs: [
        {
          id: "p1",
          icon: t("icon_memory", "memory"),
          label: g("PILLAR 1"),
          value: g("Core & Glass"),
          cards: [
            {
              id: "arch_p1",
              icon: t("icon_memory", "memory"),
              overline: g("ARCHITECTURE PILLAR 1 • CORE ENGINE, OPTICS & STUDIOS"),
              badge: t("active", "Active"),
              title: g(
                "Tauri v2 Kernel, Liquid Glass Optics, Schema Forge & Code-Switch"
              ),
              footerMeta: "Tauri v2 • React 19 • Liquid Glass Optics • Win, Mac & Linux / SteamOS",
              desc: g(
                "Sanctuary OS combines a zero-overhead native Rust backend across Windows, macOS, and Linux / SteamOS (Deck Overdrive) with GPU-pinned Liquid Glass Optics, Universal Master Schema tooling, and the Code-Switch."
              ),
              subCards: [
                {
                  id: "arch_p1_c1",
                  icon: t("icon_auto_awesome", "auto_awesome"),
                  title: g("Liquid Glass Optics"),
                  desc: g(
                    "Zero-Tearing WebGL2 Liquid Glass Engine (.glass-panel / .glass-surface) with 6 live Theme Forge optical sliders (Opacity, Blur, Saturation, Rim Light, Glare, Depth), Per-Space Aesthetics, and responsive mobile selector pills."
                  ),
                },
                {
                  id: "arch_p1_c2",
                  icon: t("icon_memory", "memory"),
                  title: g("Deck Overdrive & Native Kernel"),
                  desc: g(
                    "Native Tauri v2 Rust core: Multi-Tier Version Ripper (pelite PE, Info.plist, manifests, storefronts), Deck Overdrive Steam Deck controller + Proton compatdata/user_settings resolver, Cloud-Sync Folder Sentinel (OneDrive/Dropbox/iCloud/GDrive guard), SQLite .sanctuary_cache.db delta scanner, WebAuthn FIDO2 bridge, and cross-platform auto-updater."
                  ),
                },
                {
                  id: "arch_p1_c3",
                  icon: t("icon_schema", "schema"),
                  title: g("Universal Master Schema & DLC Manager"),
                  desc: g(
                    "Declarative 5-Tab Schema Forge JSON editor governing binaries, secondary install_routes, launch_args_dlc_mask_template DLC Manager masking, config_extensions watcher, topological DAG load ordering, Creation Rules, 27 built-in engine presets, database-driven public.taxonomy Categories, and exception matchers."
                  ),
                },
                {
                  id: "arch_p1_c4",
                  icon: t("icon_translate", "translate"),
                  title: g("Code-Switch"),
                  desc: g(
                    "21 Dynamic {Glossary} Tokens interpolated across 10,400+ keys with smart article grammar, Sparse Delta Override packs, Guided Icon Overrides, and 1-click auto-translation across 28+ languages."
                  ),
                },
              ],
            },
          ],
        },
        {
          id: "p2",
          icon: t("icon_hub", "hub"),
          label: g("PILLAR 2"),
          value: g("Hub & Spokes"),
          cards: [
            {
              id: "arch_p2",
              icon: t("icon_hub", "hub"),
              overline: g("ARCHITECTURE PILLAR 2 • FEDERATION, SYNC & STATIC EDGE"),
              badge: t("active", "Active"),
              title: g(
                "Hub Federation, Mirror Uplink & Edge Pulse"
              ),
              footerMeta: "schema_os.sql • schema.sql • Edge Pulse • Mirror Uplink",
              desc: g(
                "Uses bundled codebase files as an offline baseline paired with Mirror Uplink cloud synchronization, community-owned Spoke DBs (Cut the Cord & SRK1 Relink), Echo Suppressor sync, and 6-provider Edge Pulse polling."
              ),
              subCards: [
                {
                  id: "arch_p2_c1",
                  icon: t("icon_hub", "hub"),
                  title: g("Core Hub (v9) & Spoke Sovereignty (v16)"),
                  desc: g(
                    "Core OS Hub (schema_os.sql v9 — 32 tables, migrations 0001–0009) governs global SSO, FIDO2 passkeys, sanctuary_schemas, keeper_heuristic_signatures, dmca_compliance_notices, report_act_preservations & system_directives; Spokes (schema.sql v16 — 64 tables, migrations 0001–0016) own 100% of community data with Pairwise Per-Spoke Blinded UUIDv8 + Citizen_<8hex> handles, column-level grant lockdowns, and domain-salted check_hardware_ban RPCs."
                  ),
                },
                {
                  id: "arch_p2_c2",
                  icon: t("icon_sync", "sync"),
                  title: g("Mirror Uplink & Zero-PII Retention Watchdogs"),
                  desc: g(
                    "Offline sessions boot from bundled .md, schema, and lexicon baselines while Mirror Uplink syncs live cloud updates; autonomous watchdogs scrub auth.sessions IP/UA every 15m, scrub closed keeper_tickets contact PII & keeper_email_dispatches at 90d, purge post-live spoke_onboarding_staff rows, and nullify cross-domain mirror actor_id via writeDualAuditLog."
                  ),
                },
                {
                  id: "arch_p2_c3",
                  icon: t("icon_cloud_done", "cloud_done"),
                  title: g("Edge Pulse, Verified Direct CDN & Two-Stage Queue"),
                  desc: g(
                    "Multi-host 1-click OS Auto-Push (.sanctuary.manifest.json & .sanctuary.catalog.json) + Metadata-Only Static Edge sync, Verified-{Mason}-Only Automated Direct HTTPS CDN (canUseAutomatedDirectDownload + SHA-256 + mirrors[] failover; unlinked entries route to landing pages via the Two-Stage Download Intercept Queue), tri-OS Deep Links, and local DPAPI BYO-API-Key Broker."
                  ),
                },
                {
                  id: "arch_p2_c4",
                  icon: t("icon_favorite", "favorite"),
                  title: g("Sovereign Covenants, Blind Vouchers & Cut the Cord"),
                  desc: g(
                    "5-stage Partner Spoke onboarding (v16 validator), 0%-cut community donations, burn-on-redeem quantized $5 Blind Donation Vouchers (bdv1_* with atomic DELETE ... RETURNING & UTC-day bucketing), phrase-locked Cut the Cord severance, and SRK1 relink commitments."
                  ),
                },
              ],
            },
          ],
        },
        {
          id: "p3",
          icon: t("icon_shield", "shield"),
          label: g("PILLAR 3"),
          value: g("{Vault} & Lab"),
          cards: [
            {
              id: "arch_p3",
              icon: t("icon_inventory_2", "inventory_2"),
              overline: g("ARCHITECTURE PILLAR 3 • {VAULT}, COMPILER & WORKBENCH"),
              badge: t("active", "Active"),
              title: g(
                "Symlink Airgap, Priority Compiler & Groundhog Sandbox"
              ),
              footerMeta: "Symlink Airgap • Priority Compiler • Groundhog Sandbox",
              desc: g(
                "Protects your game installation via Symlink Airgap, Priority Compiler & Conflict Radar 2.0, Live-Wire Workbench config editing, Groundhog Sandbox save-verified testing, and Time Capsule snapshots."
              ),
              subCards: [
                {
                  id: "arch_p3_c1",
                  icon: t("icon_inventory_2", "inventory_2"),
                  title: g("5-Tab {Vault}, Symlink Airgap & Universal DLC Manager"),
                  desc: g(
                    "5-Tab {Vault} (Overview | {Vault} | In {Blueprint} | Not Equipped | Archives across active + backed-up Engine versions) with [ {Nexus} | Edge | Local ] + status badges, strict Tier-0 sync privacy, Twin Atomic Logic, Break-Up / Restore Grouping, schema-driven DLC Manager (launch_args_dlc_mask_template), and Differential Rayon VFS."
                  ),
                },
                {
                  id: "arch_p3_c2",
                  icon: t("icon_layers", "layers"),
                  title: g("Priority Compiler & Deterministic Conflict Radar"),
                  desc: g(
                    "Zero-guesswork Deterministic Conflict Radar (Authoritative Slots/manifests, Physical/VFS Overwrites & SHA-256/Version Duplicates with frame-0 hydration and Card-Select + Confirm resolver), The Highlander Rule swap prompts, LOOT YAML/CRC32 rules, and DAG Load Order compilation."
                  ),
                },
                {
                  id: "arch_p3_c3",
                  icon: t("icon_tune", "tune"),
                  title: g("Live-Wire Workbench & {Mason} Workshop Hubs"),
                  desc: g(
                    "60 FPS 2-column Visual Config Editor with Live-Wire Diff, paired with {Mason} Workshop's 3-Tab {Mods} Hub (Overview | {Mods} | Registry Pending-Only Sandbox/{Nexus}/Static Edge lanes) and 3-Tab Reports Hub (Overview | Bug Reports | Issues with 1-click Groundhog repro cloning)."
                  ),
                },
                {
                  id: "arch_p3_c4",
                  icon: t("icon_science", "science"),
                  title: g("Groundhog Sandbox, Ephemeral {Lab} Keys & Time Capsule"),
                  desc: g(
                    "Save-airgapped Creator Airlock, Save Doctor per-{Blueprint} co-save locking, ephemeral per-process in-memory Ed25519 {Lab} attestation keys with redacted save_checkpoint_verified tokens, Crash Autopsy decoding, and ~9s zero-copy CoW OS hardlink pointer swaps."
                  ),
                },
              ],
            },
          ],
        },
        {
          id: "p4",
          icon: t("icon_admin_panel_settings", "admin_panel_settings"),
          label: g("PILLAR 4"),
          value: g("6-Tier & AV"),
          cards: [
            {
              id: "arch_p4",
              icon: t("icon_admin_panel_settings", "admin_panel_settings"),
              overline: g("ARCHITECTURE PILLAR 4 • GOVERNANCE, PASSKEYS & MALWARE LOCKDOWN"),
              badge: t("active", "Active"),
              title: g(
                "Zero-Knowledge Seal, Echo Suppressor & Zero-Choice Lockdown"
              ),
              footerMeta: "6 Role Tiers • Zero-Knowledge Seal • Bytecode Hound",
              desc: g(
                "Enforces strict separation between Spoke and Core Hub clearances, hardware-backed Zero-Knowledge Seal passkey gates, Echo Suppressor alert sync, and Zero-Choice Lockdown quarantine."
              ),
              subCards: [
                {
                  id: "arch_p4_c1",
                  icon: t("icon_admin_panel_settings", "admin_panel_settings"),
                  title: g("6-Tier Clearance Hierarchy"),
                  desc: g(
                    "Decouples Game Spoke roles ({Citizen}, Verified {Mason}, Architect, Oversight, Wayfinder) from Global Core OS Hub roles (Keeper) with Tiers 1–4 FCL gating, Tier 5 DMCA & Tier 6 TAKE IT DOWN 48h holds, and Keepers Core Tier 7 REPORT Act preservation."
                  ),
                },
                {
                  id: "arch_p4_c2",
                  icon: t("icon_space_dashboard", "space_dashboard"),
                  title: g("Sub-Second Command Hubs & Echo Suppressor"),
                  desc: g(
                    "Every Elevated Hub loads sub-second into a 2-column Recent and Anomalies overview, while Echo Suppressor deduplicates dismissed alerts across all devices via Zero-PII AES-256-GCM sync."
                  ),
                },
                {
                  id: "arch_p4_c3",
                  icon: t("icon_passkey", "passkey"),
                  title: g("Zero-Knowledge Seal & Companion Handshake"),
                  desc: g(
                    "Hardware-bound WebAuthn Passkeys (Windows Hello, Touch ID, YubiKey), OWASP 600k auth, and live Web Push Companion Handshakes guard Elevated Hubs inside a right-hand Security {Vault}."
                  ),
                },
                {
                  id: "arch_p4_c4",
                  icon: t("icon_gpp_bad", "gpp_bad"),
                  title: g("Zero-Choice Lockdown & Bytecode Hound"),
                  desc: g(
                    "Merges Core + Spoke heuristics with Zlib/Zstd decompression to halt launches on Tier 8 Malware and lock the OS shell until a {Citizen}-signed Secure Shred."
                  ),
                },
              ],
            },
          ],
        },
      ],
    };
}
