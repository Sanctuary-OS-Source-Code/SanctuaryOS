# DMCA Safe Harbor (`Tier 5`), Federal TAKE IT DOWN Act (`Tier 6`), REPORT Act Escalation (`Tier 7`) & Ownership Dispute SOP

**Effective Date:** December 13, 2026 | **Document ID:** `SOP-GOV-01 (V1.3)` | **Applicable Framework:** `17 U.S.C. § 512` (DMCA), `47 U.S.C. § 223a` / `Pub. L. 119-12` (TAKE IT DOWN Act), `18 U.S.C. §§ 2258A–2258C` (REPORT Act) & Florida Law

---

## 1. Zero-Hosting Architecture & Core Principle

Sanctuary OS **never hosts, caches, or mirrors mod binaries (`$0` bandwidth storage)**. All public Nexus entries (`public.mods` / `public.mod_versions`) and Cloud Blueprints store **cryptographic metadata (`SHA-256` hashes, compatibility manifests, version ranges, and creator download URLs)** pointing to external creator hosts.

Accordingly, Sanctuary OS separates statutory takedowns by urgency and legal regime:
- **Compliance Tier `5` (`DMCA Copyright Hold`, `17 U.S.C. § 512`):** Sworn copyright takedown notices and verified creator-ownership disputes (immediate soft-hide, 48h Spoke SLA, claimant legal service details forwarded upon validation, 10–14 business day `§ 512(g)(3)` counter-notice eligible).
- **Compliance Tier `6` (`Federal TAKE IT DOWN Act Hold`, `47 U.S.C. § 223a` / `Pub. L. 119-12`):** 48-hour non-consensual intimate imagery (NCII) and AI deepfake removals (immediate Tier `6` soft-hide + Spoke-wide duplicate SHA-256 hash scrub, `--danger` red countdown inside the final 12 hours, Keepers Core Hour-36 auto-hash-purge safeguard, victim identity sealed, non-counter-noticeable).
- **Compliance Tier `7` (`Federal REPORT Act Lockdown`, `18 U.S.C. § 2258A`):** Emergency CSAM, child sexual exploitation, child trafficking, or minor enticement reports (immediate global & local lockdown, strict zero tip-off, and 1-year encrypted preservation on Keepers Core for NCMEC CyberTipline submission).

**Tiers `5` and `6` never touch, modify, or delete files on any Citizen's local drive.**

```
Claimant Notice ──▶ Keepers Core / Spoke Intake ──▶ Tier 5 Hold (`compliance_tier = 5`)
                           │                              │
                           │                              ├─ Public Nexus / Comm-Link / Cloud Blueprints Scrubbed Immediately
                           │                              ├─ Non-Destructive Local Support Lock (Vault untouched)
                           ▼
             Auto-Forwarded to Sovereign Partner Spoke (`Oversight` + `Wayfinder`, 48h SLA)
                           │
                           ├─ Keepers Core logs minimal immutable audit entry (`public.dmca_compliance_notices`)
                           │
                           ├─ Resolved / Upheld ──▶ Remains Tier 5 Suppressed (3-Strike Repeat Infringer Tracking)
                           ├─ Counter-Notice (§ 512(g)(3)) ──▶ 10–14 Business Day Window ──▶ Restored to Tier 0
                           └─ Unresolved Spoke Dispute ──▶ `AWAITING_AUTHORITY` Pause ──▶ Spoke SLA Review if >48h
```

---

## 2. Compliance Tiers `5` & `6` Routing: Spoke Fulfillment, Hour-36 Watchdog + Keepers Core Audit Log

Because community catalogs live inside independent **Partner Spoke databases (`schema.sql`)** rather than on Keepers Core:
1. **Immediate Public Soft-Hide (`Tier 5` DMCA / `Tier 6` TAKE IT DOWN + Duplicate-Hash Scrub):** Upon receipt of a sworn DMCA (`dmca_takedown`) notice, `compliance_tier = 5` is applied immediately across matched targets and linked `mod_relationships` (`twin`, `set_item`, `flavor`, `addon`, `beta`) sibling modules. Upon receipt of a Federal TAKE IT DOWN Act (`take_it_down_ncii`) notice, `compliance_tier = 6` is applied immediately across matched targets, sibling modules, **and every identical SHA-256 binary hash across `mod_versions` -> `mods`**, excluding the entire suite from public Nexus queries (`WHERE compliance_tier NOT IN (1, 2, 3, 4, 5, 6, 7)`) and stripping referenced hashes from shared Cloud Blueprints (`purge_flagged_hash_from_blueprints`).
2. **Automatic Forwarding to Partner Spokes (`48h` Statutory & Contractual SLA + Hour-36 Auto-Purge):** Notices received through Keepers Core or the designated Legal intake (`dmca@sanctuaryos.net`) route directly to the Partner Spoke's `Take It Down` (`Tier 6`) and `DMCA` (`Tier 5`) queues under a **48-hour SLA**. For `take_it_down_ncii` notices, if a Spoke Wayfinder has not completed triage by **Hour 36 (`<= 12h` remaining)**, Keepers Core automatically executes a Spoke-wide duplicate-hash Tier `6` purge, pushes an urgent Wayfinder broadcast, and logs a `take_it_down_36h_auto_purge` warning so an inactive volunteer never drags the network past Hour 48. Clicking any reported target opens the full **`<ModDossier />`** view via `inspect_spoke_dmca_target`.
3. **Keepers Core Compliance Audit Log (`public.dmca_compliance_notices`) & Federal REPORT Act Vault (`public.report_act_preservations`):** Keepers Core writes an **immutable compliance audit record** to `public.dmca_compliance_notices` (and `public.report_act_preservations` for Tier `7` `18 U.S.C. § 2258A` escalations), recording:
   - Target `spoke_id`, Direct URL / UUID / suite SHA-256 fingerprints, and notice category (`dmca_takedown` / `take_it_down_ncii` / `report_act_csam` / `dmca_counter`);
   - Notice submission timestamp, Spoke forwarding timestamp, SLA deadline (`+48h`), Hour-36 auto-purge timestamp (when triggered), and resolution status;
   - Encrypted claimant/victim/counter-claimant statutory contact envelope (`enc:dmca1:...` ciphertext — personal contact PII is withheld from Partner Spoke responses by default and sealed on Keepers Core behind an explicit `Unseal Contact (Legal Service Only)` gate; victim PII on `take_it_down_ncii` is strictly sealed and never disclosed to uploaders; `enc:rep1:...` seals 1-year `18 U.S.C. § 2258A(h)` forensic & commingled evidence capsules with strict zero tip-off);
   - Resolution action (`VALIDATED_HOLD`, `VALIDATED_PERMANENT_SUPPRESSION`, `AWAITING_AUTHORITY`, `RESTORED`, `NOTIFY_LINKED_MASON`, or `ESCALATED_REPORT_ACT_TIER7`), recorded simultaneously across both Keepers Core and Partner Spoke `audit_logs` (except Tier `7` `report_act_preservations`, which remains strictly Hub-isolated under `CORE_ONLY_AUDIT_TABLES`).
4. **Partner Spoke SLA Non-Compliance & Infractions Ledger (`public.spoke_compliance_infractions`):** If a Partner Spoke exceeds the **48-hour** triage SLA on a forwarded statutory Tier `5` or Tier `6` notice, Keepers Core operators use the read-only Partner Spoke notice view (`DmcaNoticeReviewSidePanel`) to **(a)** push an immediate **Urgent Alert** to that Spoke's Wayfinders (`keeper_push_spoke_dmca_alert` in `keeper_system_broadcasts`) and **(b)** optionally record a formal compliance violation (`Warning`, `Strike`, or `Critical`) in `public.spoke_compliance_infractions` (`keeper_record_spoke_infraction`), surfaced directly on `WayfinderCommandScreen` for 1-click Wayfinder remediation acknowledgment (`wayfinder_acknowledge_spoke_infraction`). Continued failure to remediate overdue notices results in Hub directory suspension (`launch_stage = 'hidden'` / `is_active = false`) and unilateral **Cut the Cord** review under the [Partners Agreement](../Partners%20Agreement.md).

---

## 3. Requirements for a Valid DMCA Takedown Notice (`17 U.S.C. § 512(c)(3)`)

To trigger a statutory **Tier `5`** hold, a claimant (copyright owner or authorized agent) must submit in writing to `dmca@sanctuaryos.net` or the Spoke's Oversight DMCA intake:
1. Physical or electronic signature of the copyright owner or authorized agent.
2. Identification of the original copyrighted work (or representative list) claimed to have been infringed.
3. Exact identification of the Sanctuary OS Nexus URL, `mod_id`, and/or `SHA-256` metadata entry requested to be suppressed (`compliance_tier = 5`), sufficient to locate the record.
4. Claimant contact details (name, mailing address, telephone number, and email address — stored sealed behind `enc:dmca1:`).
5. A good-faith statement that use of the material in the manner complained of is not authorized by the copyright owner, its agent, or the law.
6. A statement under **penalty of perjury** (`17 U.S.C. § 512(c)(3)(A)(vi)`) that the information in the notice is accurate and the submitter is authorized to act on behalf of the owner.

*Warning under `17 U.S.C. § 512(f)`: Materially misrepresenting that content is infringing exposes the claimant to statutory damages, costs, and attorney's fees.*

---

## 4. Creator Ownership Disputes & `AWAITING_AUTHORITY` Status Pause

When two creators claim original authorship of the same mod, ported asset, or Verified Mason identity (without a formal federal lawsuit or clear source provenance):
- **Immediate `Tier 5` Precautionary Hold:** Public visibility of the contested record is paused (`compliance_tier = 5`) and status enters **`AWAITING_AUTHORITY`**.
- **Provenance Review:** The Spoke's **Oversight** and **Wayfinder** officers request dated original project files, commit history, upstream host logs, or verifiable Ed25519 manifest keys (`.sanctuary.manifest.sig`).
- **Stalemate Lock:** If provenance remains genuinely contested by competing good-faith legal claims, the record stays in `AWAITING_AUTHORITY` (`Tier 5` non-public) until both parties reach written settlement or a court of competent jurisdiction enters an order.

---

## 5. Counter-Notice & `10–14` Business Day Restoration (`17 U.S.C. § 512(g)(3)`)

A **Mason** whose catalog entry was placed into **Tier `5`** hold by mistake or misidentification receives an automatic notification (`dmca_claim_filed`, or manual staff relay via **`Send to Mason`** / `NOTIFY_LINKED_MASON`) and may submit an in-app statutory Counter-Notice directly from **Mason Workshop -> DMCA & Copyright Claims** (`MasonDmcaDisputeSidePanel`) containing:
1. Electronic or physical signature.
2. Exact identification of the suppressed Nexus entry (`mod_id`, SHA-256) prior to Tier `5` suppression.
3. A statement **under penalty of perjury** that the submitter has a good-faith belief the record was suppressed as a result of mistake or misidentification.
4. Submitter name, address, telephone number, and **consent to the jurisdiction** of the U.S. Federal District Court for the judicial district in which the address is located (or the Middle District of Florida if outside the United States), agreeing to accept service of process from the original claimant.

### Statutory Waiting Window
1. Upon receipt of a compliant Counter-Notice, the Spoke / Keepers Core log notifies the original claimant (`§ 512(g)(2)(B)`).
2. Unless the original claimant provides written notice within **10 business days** that they have filed an action seeking a court order restraining the uploader, the suppressed metadata entry is restored to **Tier `0` Clean** between **10 and 14 business days** after receipt of the counter-notice.

---

## 6. Repeat Infringer Policy (`3-Strike` Escalation)

In compliance with `17 U.S.C. § 512(i)`:
- **Strike 1:** Confirmed Tier `5` infringement — entry stays suppressed; warning logged in Spoke `audit_logs`.
- **Strike 2:** Second adjudicated Tier `5` violation — temporary **Verified Mason (`Tier 2`)** publishing suspension (**30 days**).
- **Strike 3:** Third adjudicated Tier `5` violation — **permanent revocation** of Mason publishing privileges across the Spoke (and Keepers Core global SSO revocation if bad-faith ecosystem abuse persists). Successful statutory counter-notices or withdrawn claims do **not** count as strikes.

---

## 7. Zero Citizen File Deletion

Even when a catalog entry enters **Tier `5` (`Legal / DMCA Hold`)** or **Tier `6` (`TAKE IT DOWN Hold`)**, Sanctuary OS **never remotely deletes files from a Citizen's local Vault or game directory**. Citizens simply lose public Nexus discovery and Cloud Blueprint distribution for the held hash, and equipping it inside an active Blueprint triggers a non-destructive Community Mod Support Lock (`Keepers OS Bug Reports` remain unaffected).
