import { LEGAL_DOC_CATEGORIES, DirectiveSlug } from "../../utils/directivesSync";

export const CATEGORY_TO_SLUG: Record<string, DirectiveSlug> = {
  "Citizen Guide": "citizen_guide",
  "Forking Guide": "forking_guide",
  "Phase Roadmap": "phase_roadmap",
  "Master Architecture": "master_architecture",
  "Master Protocol List": "master_protocols",
  "Open-Web & Preservation": "open_web_preservation",
  "Why Switch": "why_switch",
  "Migration Guide": "zero_reinstall_migration",
  "Competitor Matrix": "competitor_comparison",
  "Technical Deep Dive": "technical_deep_dive",
  "Partner Pitch": "partner_spoke_pitch",
  "DMCA & Ownership SOP": "dmca_ownership_sop",
  "Moderation Appeals SOP": "moderation_appeals_sop",
  "Verified Creator & Spoke SOP": "verified_mason_spoke_sop",
  "Spoke Migrations & Trademark": "spoke_migration_trademark",
};

export const SLUG_ICON_MAP: Record<DirectiveSlug, { key: string; fallback: string }> = {
  citizen_guide: { key: "icon_school", fallback: "school" },
  phase_roadmap: { key: "icon_timeline", fallback: "timeline" },
  forking_guide: { key: "icon_call_split", fallback: "call_split" },
  master_architecture: { key: "icon_architecture", fallback: "architecture" },
  master_protocols: { key: "icon_verified_user", fallback: "verified_user" },
  open_web_preservation: { key: "icon_public", fallback: "public" },
  why_switch: { key: "icon_compare_arrows", fallback: "compare_arrows" },
  zero_reinstall_migration: { key: "icon_move_to_inbox", fallback: "move_to_inbox" },
  competitor_comparison: { key: "icon_table_chart", fallback: "table_chart" },
  technical_deep_dive: { key: "icon_memory", fallback: "memory" },
  partner_spoke_pitch: { key: "icon_hub", fallback: "hub" },
  dmca_ownership_sop: { key: "icon_gavel", fallback: "gavel" },
  moderation_appeals_sop: { key: "icon_balance", fallback: "balance" },
  verified_mason_spoke_sop: { key: "icon_verified_user", fallback: "verified_user" },
  spoke_migration_trademark: { key: "icon_schema", fallback: "schema" },
};

export const NEWS_CATEGORIES = [
  "Announcement",
  "Blog",
  "Press",
  "Update",
  "Maintenance",
  "Info",
  "Event",
];

export const LEGAL_CATEGORIES: string[] = [...LEGAL_DOC_CATEGORIES];

export type EditorRecordKind = "directive" | "news" | "legal";
export type EditorViewMode = "visual" | "wysiwyg" | "markdown";

