# Open-Web, Zero-ID & Preservation Stance

**Effective Date:** December 25, 2026 | **Document ID:** `SOP-GOV-05 (V1.0)` | **Campaigns:** [stopkillingtheinternet.com](https://www.stopkillingtheinternet.com/) • [stopkillinggames.com](https://www.stopkillinggames.com/en)

---

## Executive Summary

Sanctuary OS shares the core principles of both **Stop Killing the Internet** and **Stop Killing Games**: offline software ownership, zero-ID cryptography, anti-tracking by design, open auditable protocols, pre-patch preservation, and gatekeeper-free community continuity. Equally important is being honest about where we draw the line:

- **Zero-ID Operational Layer, Not a Social Feed:** Today's legal landscape forces a binary between **Government IDs + open public posting** or **Zero IDs + no open public posting**. Sanctuary OS chooses **Zero IDs** and stays the operational & creation layer — your Discord, forums, and independent hubs remain the community's public square.
- **Local Preservation vs. Publisher-Locked Servers:** We keep Sanctuary OS always alive offline, protect working builds via Time Capsule rollbacks, and keep communities alive via External Spokes and Static Edge — but when a game's core logic or authentication is locked behind proprietary publisher servers (`17 U.S.C. § 1201` DRM), only legislative mandates like **Stop Killing Games** (or official offline / server-binary patches) can unlock the game binary itself.

---

## Stop Killing the Internet — 5-Pillar Architectural Response

Campaign reference: [stopkillingtheinternet.com](https://www.stopkillingtheinternet.com/) — where Sanctuary OS builds in open-web protections and where we intentionally stop at the operational layer:

- **01 • Voluntary & Offline Access (Built-In):** No mandatory digital IDs or forced accounts just to use software. Sanctuary OS runs **100% offline in Local / Guest Mode** — Vault, Symlink Airgap, Blueprints, Load Order, Workbench, Homestead Lab, and Time Capsule never require an account or cloud login.
- **02 • Zero-ID Cryptography (Built-In):** Replace government ID uploads and facial scans with cryptographic alternatives. Zero photo IDs, zero server-stored biometrics, and zero plaintext emails — auth uses `600,000`-iteration PBKDF2 blinded `zk-*` aliases, hardware/biometric **FIDO2 Passkeys**, and fail-closed **FIPS 203 ML-KEM-1024 + ECDH P-384** (`enc:asym2:`) statutory vaults.
- **03 • Data Minimization & Anti-Tracking (Built-In):** Stop cross-service tracking, behavioral profiling, and unnecessary personal data retention via pairwise per-Spoke blinded `UUIDv8` identities, pseudonymous `Citizen_<8hex>` handles, Zero-Tattle Scout blind HMAC deduplication, burn-on-redeem `$5` Blind Donation Vouchers (`bdv1_*`), and automated 15-minute `auth.sessions` IP/UA scrubbing.
- **04 • Open Standards, Encryption & Audits (Built-In):** Open-source **GNU GPLv3** codebase, decentralized Static Edge JSON manifests (`.sanctuary.manifest.json` / `.sanctuary.catalog.json`), E2EE `AES-256-GCM` Rig Beam transfers, and strict **Compliance Tier 8 (Confirmed Malware ONLY)** local quarantine — Tiers `1–7` never scan, report, or touch local Citizen files.
- **05 • Open Social / Public Square Boundary (Intentional Boundary):** Modern age-verification laws increasingly force platforms into a binary: collect government IDs to host open user social feeds, or omit open user posting. We choose **Zero IDs** — and we are **not** trying to move community discussions in-house. Sanctuary OS has zero public Citizen profiles, zero stranger DMs, and zero open user feeds; **Comm-Link** is strictly a one-way **Verified Creator (`Mason`)** release bulletin while your Discord, forums, and independent hubs remain the public square.

---

## Stop Killing Games — What We Preserve vs. What We Can't Unlock

Campaign reference: [stopkillinggames.com](https://www.stopkillinggames.com/en) — what local tooling and decentralized communities keep alive forever, and where publisher-locked binaries require legislation:

- **01 • Always-Alive Local Engine (Built-In):** Your modding engine and toolset should never brick if a central company shuts down its servers. Sanctuary OS runs 100% offline with zero Keepers Core dependency — your installed desktop app, local Vault, Blueprints, Load Order compiler, Workbench, and Time Capsule keep running indefinitely.
- **02 • Pre-Patch Snapshots & Rollbacks (Built-In):** Protect working game builds, saves, and mod loadouts against breaking updates via **Time Capsule** zero-copy hardlink snapshots, Engine Core backups, per-Blueprint save isolation, and **Patch Fire Drill** non-destructive patch simulation.
- **03 • Gatekeeper-Free Communities & Static Edge (Built-In):** **External & Standalone Spokes**, bilateral **Cut the Cord** self-sovereignty, zero-conflict **GPLv3 forking** (`sanctuary.fork.json`), and serverless **Static Edge** manifests hosted on creator-controlled storage keep catalogs and updates alive with zero central gatekeeper.
- **04 • Open-Format Local Ownership (Built-In):** Plain-JSON Blueprints with deterministic SHA-256 lockfiles, local **Echo Archive** version rollbacks, engine-agnostic Master Schemas, and zero-custody creator hosting guarantee permanent local ownership on your own disk without proprietary cloud lock-in.
- **05 • Publisher-Locked Online Servers & DRM (Honest Boundary):** When a game's core logic or authentication is locked behind proprietary publisher servers with no offline mode or server binaries — or protected by `17 U.S.C. § 1201` DRM — Sanctuary OS cannot and will not crack binaries or emulate private publisher auth servers. Only legislative mandates like **Stop Killing Games** (or official end-of-life offline patches / dedicated server binaries) can unlock the game binary itself.

<!-- SANCTUARY_DIRECTIVE_BUILDER_JSON:
{
  "slug": "open_web_preservation",
  "title": "Open-Web, Zero-ID & Preservation Stance",
  "summary": "Sanctuary OS shares the core principles of both Stop Killing the Internet and Stop Killing Games: offline software ownership, zero-ID cryptography, anti-tracking by design, open auditable protocols, pre-patch preservation, and gatekeeper-free community continuity. Equally important is being honest about where we draw the line:",
  "_schemaVersion": 88,
  "tabs": [
    {
      "id": "tab_1",
      "icon": "article",
      "label": "Section 01",
      "value": "Executive Summary",
      "cards": [
        {
          "id": "open_web_preservation_t1_main",
          "icon": "article",
          "overline": "Executive Summary",
          "badge": "Overview",
          "title": "Executive Summary",
          "footerMeta": "2 Items",
          "desc": "Sanctuary OS shares the core principles of both Stop Killing the Internet and Stop Killing Games: offline software ownership, zero-ID cryptography, anti-tracking by design, open auditable protocols, pre-patch preservation, and gatekeeper-free community continuity. Equally important is being honest about where we draw the line:",
          "subCards": [
            {
              "id": "open_web_preservation_t1_sc_1",
              "icon": "check_circle",
              "title": "Zero-ID Operational Layer, Not a Social Feed",
              "desc": "Today's legal landscape forces a binary between Government IDs + open public posting or Zero IDs + no open public posting. Sanctuary OS chooses Zero IDs and stays the operational & creation layer — your Discord, forums, and independent hubs remain the community's public square.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t1_sc_2",
              "icon": "check_circle",
              "title": "Local Preservation vs. Publisher-Locked Servers",
              "desc": "We keep Sanctuary OS always alive offline, protect working builds via Time Capsule rollbacks, and keep communities alive via External Spokes and Static Edge — but when a game's core logic or authentication is locked behind proprietary publisher servers (17 U.S.C. § 1201 DRM), only legislative mandates like Stop Killing Games (or official offline / server-binary patches) can unlock the game binary itself.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "tab_2",
      "icon": "article",
      "label": "Section 02",
      "value": "Stop Killing the Internet — 5-Pillar Architectural Response",
      "cards": [
        {
          "id": "open_web_preservation_t2_main",
          "icon": "article",
          "overline": "Stop Killing the Internet — 5-Pillar Architectural Response",
          "badge": "Overview",
          "title": "Stop Killing the Internet — 5-Pillar Architectural Response",
          "footerMeta": "5 Items",
          "desc": "Campaign reference: [stopkillingtheinternet.com](https://www.stopkillingtheinternet.com/) — where Sanctuary OS builds in open-web protections and where we intentionally stop at the operational layer:",
          "subCards": [
            {
              "id": "open_web_preservation_t2_sc_1",
              "icon": "check_circle",
              "title": "01 • Voluntary & Offline Access (Built-In)",
              "desc": "No mandatory digital IDs or forced accounts just to use software. Sanctuary OS runs 100% offline in Local / Guest Mode — Vault, Symlink Airgap, Blueprints, Load Order, Workbench, Homestead Lab, and Time Capsule never require an account or cloud login.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t2_sc_2",
              "icon": "check_circle",
              "title": "02 • Zero-ID Cryptography (Built-In)",
              "desc": "Replace government ID uploads and facial scans with cryptographic alternatives. Zero photo IDs, zero server-stored biometrics, and zero plaintext emails — auth uses 600,000-iteration PBKDF2 blinded zk-* aliases, hardware/biometric FIDO2 Passkeys, and fail-closed FIPS 203 ML-KEM-1024 + ECDH P-384 (enc:asym2:) statutory vaults.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t2_sc_3",
              "icon": "check_circle",
              "title": "03 • Data Minimization & Anti-Tracking (Built-In)",
              "desc": "Stop cross-service tracking, behavioral profiling, and unnecessary personal data retention via pairwise per-Spoke blinded UUIDv8 identities, pseudonymous Citizen_<8hex> handles, Zero-Tattle Scout blind HMAC deduplication, burn-on-redeem $5 Blind Donation Vouchers (bdv1_*), and automated 15-minute auth.sessions IP/UA scrubbing.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t2_sc_4",
              "icon": "check_circle",
              "title": "04 • Open Standards, Encryption & Audits (Built-In)",
              "desc": "Open-source GNU GPLv3 codebase, decentralized Static Edge JSON manifests (.sanctuary.manifest.json / .sanctuary.catalog.json), E2EE AES-256-GCM Rig Beam transfers, and strict Compliance Tier 8 (Confirmed Malware ONLY) local quarantine — Tiers 1–7 never scan, report, or touch local Citizen files.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t2_sc_5",
              "icon": "check_circle",
              "title": "05 • Open Social / Public Square Boundary (Intentional Boundary)",
              "desc": "Modern age-verification laws increasingly force platforms into a binary: collect government IDs to host open user social feeds, or omit open user posting. We choose Zero IDs — and we are not trying to move community discussions in-house. Sanctuary OS has zero public Citizen profiles, zero stranger DMs, and zero open user feeds; Comm-Link is strictly a one-way Verified Creator (Mason) release bulletin while your Discord, forums, and independent hubs remain the public square.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    },
    {
      "id": "tab_3",
      "icon": "article",
      "label": "Section 03",
      "value": "Stop Killing Games — What We Preserve vs. What We Can't Unlock",
      "cards": [
        {
          "id": "open_web_preservation_t3_main",
          "icon": "article",
          "overline": "Stop Killing Games — What We Preserve vs. What We Can't Unlock",
          "badge": "Overview",
          "title": "Stop Killing Games — What We Preserve vs. What We Can't Unlock",
          "footerMeta": "5 Items",
          "desc": "Campaign reference: [stopkillinggames.com](https://www.stopkillinggames.com/en) — what local tooling and decentralized communities keep alive forever, and where publisher-locked binaries require legislation:",
          "subCards": [
            {
              "id": "open_web_preservation_t3_sc_1",
              "icon": "check_circle",
              "title": "01 • Always-Alive Local Engine (Built-In)",
              "desc": "Your modding engine and toolset should never brick if a central company shuts down its servers. Sanctuary OS runs 100% offline with zero Keepers Core dependency — your installed desktop app, local Vault, Blueprints, Load Order compiler, Workbench, and Time Capsule keep running indefinitely.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t3_sc_2",
              "icon": "check_circle",
              "title": "02 • Pre-Patch Snapshots & Rollbacks (Built-In)",
              "desc": "Protect working game builds, saves, and mod loadouts against breaking updates via Time Capsule zero-copy hardlink snapshots, Engine Core backups, per-Blueprint save isolation, and Patch Fire Drill non-destructive patch simulation.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t3_sc_3",
              "icon": "check_circle",
              "title": "03 • Gatekeeper-Free Communities & Static Edge (Built-In)",
              "desc": "External & Standalone Spokes, bilateral Cut the Cord self-sovereignty, zero-conflict GPLv3 forking (sanctuary.fork.json), and serverless Static Edge manifests hosted on creator-controlled storage keep catalogs and updates alive with zero central gatekeeper.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t3_sc_4",
              "icon": "check_circle",
              "title": "04 • Open-Format Local Ownership (Built-In)",
              "desc": "Plain-JSON Blueprints with deterministic SHA-256 lockfiles, local Echo Archive version rollbacks, engine-agnostic Master Schemas, and zero-custody creator hosting guarantee permanent local ownership on your own disk without proprietary cloud lock-in.",
              "pending": false,
              "roadmapStatus": "completed"
            },
            {
              "id": "open_web_preservation_t3_sc_5",
              "icon": "check_circle",
              "title": "05 • Publisher-Locked Online Servers & DRM (Honest Boundary)",
              "desc": "When a game's core logic or authentication is locked behind proprietary publisher servers with no offline mode or server binaries — or protected by 17 U.S.C. § 1201 DRM — Sanctuary OS cannot and will not crack binaries or emulate private publisher auth servers. Only legislative mandates like Stop Killing Games (or official end-of-life offline patches / dedicated server binaries) can unlock the game binary itself.",
              "pending": false,
              "roadmapStatus": "completed"
            }
          ]
        }
      ]
    }
  ],
  "_bodySig": 3812032397,
  "isActive": true
}
-->
