# DMCA Safe Harbor (`Tier 5`), Federal TAKE IT DOWN Act (`Tier 6`), REPORT Act Escalation (`Tier 7`) & Ownership Dispute SOP

**Effective Date:** December 23, 2026 | **Document ID:** `SOP-GOV-01 (V1.6)` | **Applicable Framework:** `17 U.S.C. § 512` (DMCA), `47 U.S.C. § 223a` / `Pub. L. 119-12` (TAKE IT DOWN Act), `18 U.S.C. §§ 2258A–2258C` (REPORT Act) & Florida Law

---

## 1. Zero-Hosting Architecture & Core Principle

Sanctuary OS **never hosts, caches, or mirrors mod binaries (`$0` bandwidth storage)**. All public Nexus entries (`public.mods` / `public.mod_versions`) and Cloud Blueprints store **cryptographic metadata (`SHA-256` hashes, compatibility manifests, version ranges, and creator download URLs)** pointing to external creator hosts.

Accordingly, Sanctuary OS separates statutory takedowns by urgency and legal regime:
- **Compliance Tier `5` (`DMCA Copyright Hold`, `17 U.S.C. § 512`):** Sworn copyright takedown notices and verified creator-ownership disputes (immediate soft-hide, 48h Spoke SLA, claimant legal service details forwarded upon validation, 10–14 US business day — `12 US federal business day` target — `§ 512(g)(3)` counter-notice eligible with `§ 512(g)(2)(B)` claimant email forwarding and `§ 512(g)(2)(C)` court-order freeze support).
- **Compliance Tier `6` (`Federal TAKE IT DOWN Act Hold`, `47 U.S.C. § 223a` / `Pub. L. 119-12`):** 48-hour non-consensual intimate imagery (NCII) and AI deepfake removals (immediate Tier `6` soft-hide + Spoke-wide duplicate SHA-256 hash scrub, `--danger` red countdown inside the final 12 hours, Keepers Core 15-minute autonomous watchdog & Hour-36 auto-hash-purge safeguard, victim identity sealed & crypto-shredded `30 days` post-resolution, tracked separately from `§ 512(i)` copyright strikes, non-counter-noticeable).
- **Compliance Tier `7` (`Federal REPORT Act Lockdown`, `18 U.S.C. § 2258A`):** Emergency CSAM, child sexual exploitation, child trafficking, or minor enticement reports (immediate global cloud-index suppression, `image_url = NULL` contraband preview suppression, strict zero tip-off using generic `'Terms of Service Violation'` external labels, zero local file inspection/quarantine, and 1-year encrypted preservation on Keepers Core for NCMEC CyberTipline submission with automatic purge upon `preserve_until` expiry unless under active `legal_hold`).

**Tiers `1` through `7` never touch, scan, quarantine, modify, or delete files on any Citizen's local drive (`public.get_quarantine_lockdown_hashes()` is strictly reserved for Compliance Tier `8` Confirmed Malware ONLY).**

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
2. **Automatic Forwarding to Partner Spokes (`48h` Statutory & Contractual SLA + Hour-36 Auto-Purge):** Notices received through Keepers Core or the designated Legal intake (`dmca@sanctuaryos.net`) route directly to the Partner Spoke's `Take It Down` (`Tier 6`) and `DMCA` (`Tier 5`) queues under a **48-hour SLA**. For `take_it_down_ncii` notices, if a Spoke Wayfinder has not completed triage by **Hour 36 (`<= 12h` remaining)**, Keepers Core (and the Spoke-local SQL watchdog `execute_spoke_statutory_and_retention_watchdog()` on standalone/severed Spokes) automatically executes a Spoke-wide duplicate-hash Tier `6` purge, pushes an urgent Wayfinder broadcast, and logs a `take_it_down_36h_auto_purge` warning so an inactive volunteer never drags the network past Hour 48. Clicking any reported target opens the full **`<ModDossier />`** view via `inspect_spoke_dmca_target`.
3. **Keepers Core Compliance Audit Log (`public.dmca_compliance_notices`) & Federal REPORT Act Vault (`public.report_act_preservations`):** Keepers Core writes an **immutable compliance audit record** to `public.dmca_compliance_notices` (and `public.report_act_preservations` for Tier `7` `18 U.S.C. § 2258A` escalations), recording:
   - Target `spoke_id`, Direct URL / UUID / suite SHA-256 fingerprints, and notice category (`dmca_takedown` / `take_it_down_ncii` / `report_act_csam` / `dmca_counter`);
   - Notice submission timestamp, Spoke forwarding timestamp, SLA deadline (`+48h`), Hour-36 auto-purge timestamp (when triggered), and resolution status;
   - Offline-key encrypted claimant/victim/counter-claimant statutory contact envelope & sealed electronic signature (fail-closed `enc:asym2:...` FIPS 203 ML-KEM-1024 + ECDH P-384 + HKDF-SHA-384 + AES-256-GCM hybrid public-key sealing with offline legal private key; legacy `enc:asym1:` / `enc:dmca1:` / `enc:rep1:` envelopes retained strictly decrypt-only for historical pre-Dev.22 rows — queue bulk reads never return or decrypt sealed contact PII; Keepers Core unseals a single record only via an explicit audited `UNSEAL_LEGAL_CONTACT` action with a mandatory legal reason; victim PII on `take_it_down_ncii` is strictly withheld from uploaders and crypto-shredded `30 days` post-resolution; `enc:asym2:` also seals 1-year `18 U.S.C. § 2258A(h)` forensic & commingled evidence capsules with strict zero tip-off);
   - Resolution action (`VALIDATED_HOLD`, `VALIDATED_PERMANENT_SUPPRESSION`, `AWAITING_AUTHORITY`, `RESTORED`, `NOTIFY_LINKED_MASON`, `RECORD_COURT_ACTION_FILED`, `UNSEAL_LEGAL_CONTACT`, or `ESCALATED_REPORT_ACT_TIER7`), recorded simultaneously across both Keepers Core and Partner Spoke `audit_logs` via `writeDualAuditLog`—which nullifies `actor_id = NULL` on the cross-domain mirror row so Hub and Spoke `audit_logs` cannot be timestamp-joined (except Tier `7` `report_act_preservations`, which remains strictly Hub-isolated under `CORE_ONLY_AUDIT_TABLES`).
4. **Partner Spoke SLA Non-Compliance & Infractions Ledger (`public.spoke_compliance_infractions`):** If a Partner Spoke exceeds the **48-hour** triage SLA on a forwarded statutory Tier `5` or Tier `6` notice, Keepers Core operators use the read-only Partner Spoke notice view (`DmcaNoticeReviewSidePanel`) to **(a)** push an immediate **Urgent Alert** to that Spoke's Wayfinders (`keeper_push_spoke_dmca_alert` in `keeper_system_broadcasts`) and **(b)** optionally record a formal compliance violation (`Warning`, `Strike`, or `Critical`) in `public.spoke_compliance_infractions` (`keeper_record_spoke_infraction`), surfaced directly on `WayfinderCommandScreen` for 1-click Wayfinder remediation acknowledgment (`wayfinder_acknowledge_spoke_infraction`). Continued failure to remediate overdue notices results in Hub directory suspension (`launch_stage = 'hidden'` / `is_active = false`) and unilateral **Cut the Cord** review under the [Partners Agreement](../Partners%20Agreement.md).

---

## 3. Designated Agent (`17 U.S.C. § 512(c)(2)`) & Requirements for a Valid DMCA Takedown Notice (`17 U.S.C. § 512(c)(3)`)

**Designated Copyright Agent:** Sanctuary Foundry Designated Copyright & Statutory Compliance Agent — reachable via the 1-click **DMCA & Legal / Abuse Notice** intake drawer on the Sanctuary OS Web Landing Page (which also displays full US Copyright Office Designated Agent directory details) or in writing to `dmca@sanctuaryos.net`.

To trigger a statutory **Tier `5`** hold, a claimant (copyright owner or authorized agent) must submit in writing to `dmca@sanctuaryos.net`, the Web Landing Page Statutory Notice Portal, or the Spoke's Oversight DMCA intake:
1. Physical or electronic signature of the copyright owner or authorized agent.
2. Identification of the original copyrighted work (or representative list) claimed to have been infringed.
3. Exact identification of the Sanctuary OS Nexus URL, `mod_id`, and/or `SHA-256` metadata entry requested to be suppressed (`compliance_tier = 5`), sufficient to locate the record.
4. Claimant contact details (name, mailing address, telephone number, and email address — stored sealed behind fail-closed offline-key `enc:asym2:` FIPS 203 ML-KEM-1024 + ECDH P-384 + AES-256-GCM hybrid encryption).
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

### Statutory Waiting Window (`addUsBusinessDays` 12-Business-Day Clock & Court-Action Freeze)
1. Upon receipt of a compliant Counter-Notice, Keepers Core computes a **12 US federal business day** restoration target (`addUsBusinessDays`, excluding weekends and all 11 US federal holidays to fall squarely inside the statutory `10–14 business day` window) and immediately dispatches a copy of the Counter-Notice to the original claimant's email address (`keeper-email-dispatch` `mode: "direct_legal_notice"`) pursuant to `17 U.S.C. § 512(g)(2)(B)`.
2. If the original claimant notifies our Designated Agent before restoration that they have filed a court action seeking to restrain the uploader (`17 U.S.C. § 512(g)(2)(C)`), staff execute **`RECORD_COURT_ACTION_FILED`** (recording the court name and docket number), immediately freezing automatic restoration and maintaining `compliance_tier = 5` pending judicial resolution.
3. Absent timely notice of a filed court action, the autonomous watchdog restores the suppressed metadata entry to **Tier `0` Clean** once `counter_window_ends_at` elapses (`12 US business days`).

---

## 6. Repeat Infringer Policy (`3-Strike` Escalation)

In compliance with `17 U.S.C. § 512(i)`:
- **Strike 1:** Confirmed Tier `5` infringement — entry stays suppressed; warning logged in Spoke `audit_logs`.
- **Strike 2:** Second adjudicated Tier `5` violation — temporary **Verified Mason (`Tier 2`)** publishing suspension (**30 days**).
- **Strike 3:** Third adjudicated Tier `5` copyright violation — **permanent revocation** of cloud publishing privileges (`cloud_publishing_revoked = true`) across Keepers Core and Partner Spoke RLS (`owns_verified_mason`, `is_verified_mason_or_staff`, protected against self-reset or `SRK1` relink reset). **Tier `6` Federal TAKE IT DOWN Act (NCII)** violations are tracked on a separate statutory abuse track rather than commingled with `§ 512(i)` copyright strikes. Successful statutory counter-notices or withdrawn claims decrement/void strikes and do **not** count toward repeat-infringer revocation.

---

## 7. Strict Local File Sovereignty (Zero Citizen File Deletion Across Tiers `1–7`)

Even when a catalog entry enters **Tier `5` (`Legal / DMCA Hold`)**, **Tier `6` (`TAKE IT DOWN Hold`)**, or **Tier `7` (`REPORT Act Lockdown`)**, Sanctuary OS **never inspects, reports, quarantines, or remotely deletes files on a Citizen's local Vault or game directory** (`public.get_quarantine_lockdown_hashes()` and `MalwareAlertModal` operate exclusively on **Compliance Tier `8` Confirmed Malware**, and client compliance hash-tier caches stay strictly in volatile RAM with zero plaintext persistence on disk). Citizens simply lose public Nexus discovery and Cloud Blueprint distribution for the held hash, and equipping Tiers `1–6` inside an active Blueprint triggers a non-destructive Community Mod Support Lock (`Keepers OS Bug Reports` remain unaffected).
