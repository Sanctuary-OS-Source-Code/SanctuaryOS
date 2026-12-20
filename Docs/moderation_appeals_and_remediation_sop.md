# Moderation Appeals, False-Positive Quarantine & Remediation SOP

**Effective Date:** December 20, 2026 | **Document ID:** `SOP-GOV-02 (V1.4)`

---

## 1. Due-Process Commitment

Sanctuary OS restricts local file quarantine strictly to protecting hardware/OS security (**Tier `8` Confirmed Malware ONLY**, `public.get_quarantine_lockdown_hashes()`), enforces cloud-index suppression & 1-year encrypted NCMEC preservation for federal child-safety mandates (**Tier `7` REPORT Act**, `18 U.S.C. § 2258A`), and maintains clean public feeds across **Tiers `1–6`** without ever touching or deleting local Citizen files. Every non-contraband moderation classification, FCL compliance flag (`Tiers 1–4`), DMCA hold (`Tier 5`), Bytecode Hound v4 heuristic quarantine (`Tier 8`), and account action is appealable through a transparent, auditable workflow.

---

## 2. Appealable Actions & Scopes

| Classification / Action | Authority Owner | Target SLA | Remediation Path |
| --- | --- | --- | --- |
| **Architect Registry Rejection (`Tier 0`)** | Spoke **Architect -> Oversight** | **72 hours** | Fix missing dependencies, metadata, or submit passing `_lab_cert_proof`. |
| **FCL Compliance Tiers `1–4` Classification** (`Explicit`, `Illicit`, `Extreme Violence`, `Taboo`) | Spoke **Oversight -> Wayfinder** (`MasonComplianceAppealSidePanel`) | **5 business days** | Unsworn Citizen FCL flags against already-published verified Tier-0 mods queue in `public.content_flags` without delisting the mod until Oversight review; if classified `T1–T4`, Linked Mason files in-app Compliance Appeal from **Mason Workshop** for 1-click **Approve & Clear (`T0`)**, **Adjust Tier**, or **Uphold Current Tier** (with Edge Pulse `T1–T4` self-hosting preserved). |
| **DMCA Copyright Hold (`Tier 5`)** | Spoke **Oversight / Wayfinder** (`MasonDmcaDisputeSidePanel`) | **`10–14` business days** (`§ 512(g)`) | Linked Mason files sworn in-app `17 U.S.C. § 512(g)(3)` Counter-Notice under [DMCA & Ownership Dispute SOP](./dmca_and_ownership_dispute_sop.md). |
| **Federal TAKE IT DOWN Act Hold (`Tier 6`)** | **Keepers Core / Spoke Wayfinder** | **48 hours** (intake) / **5 business days** (hash collision check) | Non-counter-noticeable under `47 U.S.C. § 223a` (victim PII stays sealed); narrow technical review available only if an unrelated clean binary collided or was misidentified by URL. |
| **Bytecode Hound False Positive (`Tier 8 Malware`)** | Spoke **Oversight** (Spoke rule) OR **Keepers Core** (Core rule / SHA-256 blacklist) | **48 hours** | Supply clean SHA-256 + matched rule ID (or file in-app `false_positive_malware` appeal); refine terminal extension / regex signature and lift block. |
| **Verified Mason / Spoke Ban / Role Demotion / `is_comm_banned`** | Spoke **Wayfinder** | **7 days** | Written remediation commitment and review of dual-logged `audit_logs` (including mandatory staff demotion reasons). |
| **Global Keepers SSO Suspension / Threat Manifest Dispute** | **Keepers Core** | **7 days** | File via `appeals@sanctuaryos.net` or Keepers OS Ticket (`keeper_tickets`). |

*(Note: Confirmed **Tier `7` Federal REPORT Act (`18 U.S.C. § 2258A`)** child-safety preservations are subject to mandatory federal anti-tip-off suppression and 1-year encrypted NCMEC preservation and do not trigger uploader notifications or standard creator appeal drawers.)*

---

## 3. Submitting a Complete Appeal

To prevent back-and-forth delays, include:
1. **Target Identifier:** `mod_id`, full lowercase `SHA-256` hash, Ticket ID, or **Detection Source & Rule ID** displayed inside the Sanctuary OS Quarantine / Compliance drawer (automatically attached when filing via **Mason Workshop -> Compliance Flags & Appeals**).
2. **Basis of Appeal:**
   - *FCL Compliance Tier (`T1–T4`):* Explain why the asset satisfies **Tier `0` Clean** public criteria (or provide an edited public build with mature sub-modules split into optional Edge Pulse add-ons).
   - *Malware False Positive (`Tier 8`):* Provide the uncompiled/source build script or clear technical explanation of the legitimate API call (e.g., harmless config parser matching an overly broad pattern) so maintainers can tighten `heuristic_signatures` or `keeper_heuristic_signatures` without weakening security.
   - *Conduct / Account Action:* Acknowledge the underlying rule if applicable and outline corrective steps taken.
3. **Clean Evidence:** Only attach **Ghost Scrubber** PII-sanitized logs or reproducible open-source links—never upload raw credentials or unredacted OS paths.

---

## 4. Escalation Ladder & Conflict-of-Interest Rule

Appeals follow a strict upward ladder so no moderator judges their own contested decision alone:
1. **Tier 3 — Architect Review:** Clarifies metadata, broken dependencies, or Known Exception rule feedback (`Tier 0` only).
2. **Tier 4 — Oversight Review:** Evaluates contested `Pending` flags (`has_pending_flag`), in-app Linked Mason Compliance Appeals across **FCL Tiers `1–4`**, **Tier `5` DMCA** triage, and Spoke `heuristic_signatures` false positives.
3. **Tier 5 — Wayfinder Sovereign Determination:** Final authority for all Spoke-level moderation, role revocations (gated by the mandatory Demotion & Revocation Safeguard), and `is_comm_banned` appeals.
4. **Tier 6 — Keepers Core Escalation:** Intervenes **only** when (a) a global `keeper_heuristic_signatures` or Core SHA-256 blacklist entry caused the false positive, (b) a Keepers Core account action is appealed, or (c) a Partner Spoke breaches statutory/contractual SLAs (such as overdue Tier `5` DMCA or Hour-36 Tier `6` TAKE IT DOWN enforcement) in [Partners Agreement](../Partners%20Agreement.md).

*Recusal Rule:* Whenever possible, contested appeals are reviewed by a different officer at the same or higher clearance tier than the original actioning moderator. All state changes append an immutable record to `audit_logs` (with cross-domain `writeDualAuditLog` calls nullifying `actor_id` on mirror rows so Hub and Spoke `audit_logs` cannot be timestamp-joined).

---

## 5. Remediation Outcomes

- **Full Overturn:** Entry restored to **Tier `0` Clean**, `has_pending_flag` cleared, Linked Mason notified (`compliance_flag_cleared`), heuristic rule tightened/whitelisted across Core or Spoke rules, and repeat-infringer counters adjusted cleanly.
- **Scoped Coexistence (`Edge Pulse`):** If public Nexus display remains ineligible under **FCL Tiers `1–4`**, Oversight provides clear notice while affirming the creator's freedom to distribute directly via decentralized **Edge Pulse** manifests (`.sanctuary.manifest.json`) for Citizens to manage in local Vaults.
- **Offline Sovereignty Guarantee:** Throughout any moderation or appeal cycle, Citizens may continue using local Sanctuary OS Vaults offline without restriction (and may toggle the offline 5-click **Nuclear Override** if testing local builds).
