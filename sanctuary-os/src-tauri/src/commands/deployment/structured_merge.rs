use super::differential_vfs::DeploymentPlan;
use crate::schema::{GameSchema, SchemaStructuredMergeRule};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub const SANCTUARY_MERGE_SIDECAR_FILE: &str = ".sanctuary.merge.json";

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct SanctuaryMergePatchEntry {
    #[serde(default)]
    pub target_root: String,
    #[serde(default)]
    pub target_rel_path: String,
    #[serde(default)]
    pub format: String,
    #[serde(default)]
    pub collection_tag: Option<String>,
    #[serde(default)]
    pub item_key_tag: Option<String>,
    #[serde(default)]
    pub snippets: Vec<String>,
}

#[derive(Clone, Debug)]
struct MergeTargetAccumulator {
    rule: SchemaStructuredMergeRule,
    doc_sources: Vec<PathBuf>,
    snippets: Vec<String>,
}

fn normalize_rel_slash(raw: &str) -> String {
    raw.trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string()
}

fn sanitize_segment(raw: &str) -> String {
    let s: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .take(80)
        .collect();
    if s.trim_matches('_').is_empty() {
        "default".to_string()
    } else {
        s
    }
}

fn resolve_target_root_dir(
    target_root: &str,
    mods_dir: &Path,
    live_root: &Path,
    docs_root: &Path,
) -> Option<(PathBuf, bool)> {
    match target_root.trim().to_ascii_lowercase().as_str() {
        "live_path" | "game" | "engine" => {
            (!live_root.as_os_str().is_empty()).then(|| (live_root.to_path_buf(), false))
        }
        "docs_path" | "documents" | "docs" | "user_data" => {
            (!docs_root.as_os_str().is_empty()).then(|| (docs_root.to_path_buf(), false))
        }
        _ => (!mods_dir.as_os_str().is_empty()).then(|| (mods_dir.to_path_buf(), true)),
    }
}

fn extract_tag_inner_value(fragment: &str, tag_name: &str) -> Option<String> {
    let lower = fragment.to_ascii_lowercase();
    let t_low = tag_name.trim().to_ascii_lowercase();
    if t_low.is_empty() {
        return None;
    }
    let open_pat = format!("<{}", t_low);
    let close_pat = format!("</{}>", t_low);
    let start_pos = lower.find(&open_pat)?;
    let after_open = &lower[start_pos + open_pat.len()..];
    let gt_rel = after_open.find('>')?;
    let val_start = start_pos + open_pat.len() + gt_rel + 1;
    let close_rel = lower[val_start..].find(&close_pat)?;
    Some(fragment[val_start..val_start + close_rel].trim().to_string())
}

fn extract_xml_item_blocks(region: &str) -> Vec<String> {
    let mut items = Vec::new();
    let lower = region.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel_open) = lower[cursor..].find("<item") {
        let abs_open = cursor + rel_open;
        let after_tag = abs_open + 5;
        if after_tag < lower.len() {
            let next_b = lower.as_bytes()[after_tag];
            if next_b != b'>' && next_b != b' ' && next_b != b'\t' && next_b != b'/' && next_b != b'\r' && next_b != b'\n' {
                cursor = after_tag;
                continue;
            }
        }
        // Handle self-closing <Item ... />
        if let Some(gt_rel) = lower[abs_open..].find('>') {
            let gt_abs = abs_open + gt_rel;
            if region[abs_open..=gt_abs].trim_end().ends_with("/>") {
                items.push(region[abs_open..=gt_abs].trim().to_string());
                cursor = gt_abs + 1;
                continue;
            }
        }
        if let Some(close_rel) = lower[abs_open..].find("</item>") {
            let end_abs = abs_open + close_rel + "</item>".len();
            items.push(region[abs_open..end_abs].trim().to_string());
            cursor = end_abs;
        } else {
            break;
        }
    }
    items
}

fn find_xml_collection_span(doc: &str, collection_tag: &str) -> Option<(usize, usize)> {
    let t_low = collection_tag.trim().to_ascii_lowercase();
    if t_low.is_empty() {
        return None;
    }
    let lower = doc.to_ascii_lowercase();
    let open_pat = format!("<{}", t_low);
    let close_pat = format!("</{}>", t_low);
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find(&open_pat) {
        let abs = search_from + rel;
        let after = abs + open_pat.len();
        if after < lower.len() {
            let nb = lower.as_bytes()[after];
            if nb == b'>' || nb.is_ascii_whitespace() {
                let gt_abs = abs + lower[abs..].find('>')?;
                let inner_start = gt_abs + 1;
                let close_abs = inner_start + lower[inner_start..].find(&close_pat)?;
                return Some((inner_start, close_abs));
            }
        }
        search_from = after;
    }
    None
}

pub fn merge_xml_documents_and_snippets(
    docs: &[String],
    snippets: &[String],
    collection_tag: Option<&str>,
    item_key_tag: Option<&str>,
) -> String {
    let col_tag = collection_tag
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Items");
    let key_tag = item_key_tag.map(str::trim).filter(|s| !s.is_empty());

    let mut ordered_items: Vec<String> = Vec::new();
    let mut keyed_indices: HashMap<String, usize> = HashMap::new();
    let mut seen_unkeyed: HashSet<String> = HashSet::new();

    let mut push_item = |raw_item: &str| {
        let trimmed = raw_item.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Some(ktag) = key_tag {
            if let Some(kval) = extract_tag_inner_value(trimmed, ktag) {
                let k_norm = kval.to_ascii_lowercase();
                if !k_norm.is_empty() {
                    if let Some(&existing_idx) = keyed_indices.get(&k_norm) {
                        ordered_items[existing_idx] = trimmed.to_string();
                    } else {
                        keyed_indices.insert(k_norm, ordered_items.len());
                        ordered_items.push(trimmed.to_string());
                    }
                    return;
                }
            }
        }
        let compact: String = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
        if seen_unkeyed.insert(compact) {
            ordered_items.push(trimmed.to_string());
        }
    };

    for doc in docs {
        let region = if let Some((s, e)) = find_xml_collection_span(doc, col_tag) {
            &doc[s..e]
        } else {
            doc.as_str()
        };
        for item in extract_xml_item_blocks(region) {
            push_item(&item);
        }
    }

    for snip in snippets {
        let extracted = extract_xml_item_blocks(snip);
        if extracted.is_empty() {
            push_item(snip);
        } else {
            for item in extracted {
                push_item(&item);
            }
        }
    }

    let formatted_inner = ordered_items
        .iter()
        .map(|it| format!("    {}", it))
        .collect::<Vec<_>>()
        .join("\n");

    if let Some(base_doc) = docs.first() {
        if let Some((s, e)) = find_xml_collection_span(base_doc, col_tag) {
            return format!(
                "{}\n{}\n  {}",
                base_doc[..s].trim_end(),
                formatted_inner,
                base_doc[e..].trim_start()
            );
        }
    }

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<SanctuaryMergedData>\n  <{tag}>\n{body}\n  </{tag}>\n</SanctuaryMergedData>\n",
        tag = col_tag,
        body = formatted_inner
    )
}

fn deep_merge_json_value(base: &mut serde_json::Value, overlay: serde_json::Value) {
    match (base, overlay) {
        (serde_json::Value::Object(b_map), serde_json::Value::Object(o_map)) => {
            for (k, v) in o_map {
                if let Some(existing) = b_map.get_mut(&k) {
                    deep_merge_json_value(existing, v);
                } else {
                    b_map.insert(k, v);
                }
            }
        }
        (serde_json::Value::Array(b_arr), serde_json::Value::Array(o_arr)) => {
            for item in o_arr {
                if !b_arr.contains(&item) {
                    b_arr.push(item);
                }
            }
        }
        (b_slot, o_val) => {
            *b_slot = o_val;
        }
    }
}

pub fn merge_json_documents(docs: &[String], snippets: &[String]) -> Result<String, String> {
    let mut merged = serde_json::Value::Object(serde_json::Map::new());
    for raw in docs.iter().chain(snippets.iter()) {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed: serde_json::Value = serde_json::from_str(trimmed)
            .map_err(|e| format!("Invalid JSON in structured merge input: {}", e))?;
        deep_merge_json_value(&mut merged, parsed);
    }
    serde_json::to_string_pretty(&merged).map_err(|e| e.to_string())
}

pub fn merge_ini_documents(docs: &[String], snippets: &[String]) -> String {
    let mut section_order: Vec<String> = Vec::new();
    let mut sections: HashMap<String, Vec<(String, String)>> = HashMap::new();

    for raw in docs.iter().chain(snippets.iter()) {
        let mut current_sec = String::new();
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('#') {
                continue;
            }
            if trimmed.starts_with('[') && trimmed.ends_with(']') {
                current_sec = trimmed[1..trimmed.len() - 1].trim().to_string();
                if !section_order.iter().any(|s| s.eq_ignore_ascii_case(&current_sec)) {
                    section_order.push(current_sec.clone());
                }
                continue;
            }
            if let Some((lhs, rhs)) = trimmed.split_once('=') {
                let key = lhs.trim().to_string();
                let val = rhs.trim().to_string();
                if key.is_empty() {
                    continue;
                }
                let canonical_sec = section_order
                    .iter()
                    .find(|s| s.eq_ignore_ascii_case(&current_sec))
                    .cloned()
                    .unwrap_or_else(|| {
                        section_order.push(current_sec.clone());
                        current_sec.clone()
                    });
                let entries = sections.entry(canonical_sec).or_default();
                if let Some(existing) = entries
                    .iter_mut()
                    .find(|(k, _)| k.eq_ignore_ascii_case(&key))
                {
                    existing.1 = val;
                } else {
                    entries.push((key, val));
                }
            }
        }
    }

    let mut out = String::new();
    for (idx, sec) in section_order.iter().enumerate() {
        let Some(entries) = sections.get(sec) else {
            continue;
        };
        if entries.is_empty() {
            continue;
        }
        if idx > 0 && !out.is_empty() {
            out.push('\n');
        }
        if !sec.is_empty() {
            out.push_str(&format!("[{}]\n", sec));
        }
        for (k, v) in entries {
            out.push_str(&format!("{}={}\n", k, v));
        }
    }
    out
}

pub fn merge_lines_union(docs: &[String], snippets: &[String]) -> String {
    let mut seen = HashSet::<String>::new();
    let mut lines_out = Vec::<String>::new();
    for raw in docs.iter().chain(snippets.iter()) {
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            if seen.insert(trimmed.to_string()) {
                lines_out.push(trimmed.to_string());
            }
        }
    }
    if lines_out.is_empty() {
        String::new()
    } else {
        format!("{}\n", lines_out.join("\n"))
    }
}

fn find_matching_file_in_mod_source(mod_source: &Path, target_rel: &str) -> Option<PathBuf> {
    let norm_rel = normalize_rel_slash(target_rel);
    if norm_rel.is_empty() {
        return None;
    }
    if mod_source.is_file() {
        let leaf = Path::new(&norm_rel).file_name()?.to_str()?;
        let src_leaf = mod_source.file_name()?.to_str()?;
        return src_leaf
            .eq_ignore_ascii_case(leaf)
            .then(|| mod_source.to_path_buf());
    }
    if mod_source.is_dir() {
        let exact = crate::utils::resolve_case_insensitive_path(mod_source, &norm_rel);
        if exact.is_file() {
            return Some(exact);
        }
        let target_leaf = Path::new(&norm_rel).file_name()?.to_str()?;
        for entry in walkdir::WalkDir::new(mod_source)
            .max_depth(6)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if entry.file_type().is_file() {
                let rel_in_mod = entry
                    .path()
                    .strip_prefix(mod_source)
                    .ok()
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                if rel_in_mod.eq_ignore_ascii_case(&norm_rel)
                    || (rel_in_mod.to_ascii_lowercase().ends_with(&format!("/{}", norm_rel.to_ascii_lowercase())))
                    || (!norm_rel.contains('/')
                        && entry
                            .file_name()
                            .to_string_lossy()
                            .eq_ignore_ascii_case(target_leaf))
                {
                    return Some(entry.path().to_path_buf());
                }
            }
        }
    }
    None
}

fn collect_merge_accumulators(
    schema: &Option<GameSchema>,
    active_mod_sources: &[PathBuf],
) -> BTreeMap<String, MergeTargetAccumulator> {
    let mut map: BTreeMap<String, MergeTargetAccumulator> = BTreeMap::new();

    if let Some(rules) = schema
        .as_ref()
        .and_then(|s| s.deployment.as_ref())
        .and_then(|d| d.structured_merges.as_ref())
    {
        for rule in rules {
            let rel = normalize_rel_slash(&rule.target_rel_path);
            if rel.is_empty() {
                continue;
            }
            let key = format!(
                "{}::{}",
                rule.target_root.trim().to_ascii_lowercase(),
                rel.to_ascii_lowercase()
            );
            let mut acc = MergeTargetAccumulator {
                rule: rule.clone(),
                doc_sources: Vec::new(),
                snippets: Vec::new(),
            };
            for src in active_mod_sources {
                let check_dir = if src.is_dir() {
                    src
                } else if let Some(p) = src.parent() {
                    p
                } else {
                    src
                };
                if let Some(hit) = find_matching_file_in_mod_source(check_dir, &rel) {
                    if !acc.doc_sources.contains(&hit) {
                        acc.doc_sources.push(hit);
                    }
                }
            }
            map.insert(key, acc);
        }
    }

    // Collect `.sanctuary.merge.json` sidecar patches from active mod folders
    let mut visited_dirs = HashSet::<PathBuf>::new();
    for src in active_mod_sources {
        let mod_dir = if src.is_dir() {
            src.to_path_buf()
        } else if let Some(p) = src.parent() {
            p.to_path_buf()
        } else {
            continue;
        };
        if !visited_dirs.insert(mod_dir.clone()) {
            continue;
        }
        let sidecar = mod_dir.join(SANCTUARY_MERGE_SIDECAR_FILE);
        if !sidecar.is_file() {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&sidecar) else {
            continue;
        };
        let entries: Vec<SanctuaryMergePatchEntry> = serde_json::from_str(&raw)
            .or_else(|_| serde_json::from_str::<SanctuaryMergePatchEntry>(&raw).map(|single| vec![single]))
            .unwrap_or_default();
        for patch in entries {
            let rel = normalize_rel_slash(&patch.target_rel_path);
            if rel.is_empty() {
                continue;
            }
            let root_key = if patch.target_root.trim().is_empty() {
                "mods_path".to_string()
            } else {
                patch.target_root.trim().to_ascii_lowercase()
            };
            let key = format!("{}::{}", root_key, rel.to_ascii_lowercase());
            let acc = map.entry(key).or_insert_with(|| MergeTargetAccumulator {
                rule: SchemaStructuredMergeRule {
                    id: format!("sidecar_{}", sanitize_segment(&rel)),
                    label: None,
                    target_root: root_key.clone(),
                    target_rel_path: rel.clone(),
                    format: if patch.format.trim().is_empty() {
                        "xml_append_unique".to_string()
                    } else {
                        patch.format.clone()
                    },
                    collection_tag: patch.collection_tag.clone(),
                    item_key_tag: patch.item_key_tag.clone(),
                    preserve_vanilla_base: Some(true),
                },
                doc_sources: Vec::new(),
                snippets: Vec::new(),
            });
            if let Some(hit) = find_matching_file_in_mod_source(&mod_dir, &rel) {
                if !acc.doc_sources.contains(&hit) {
                    acc.doc_sources.push(hit);
                }
            }
            for snip in patch.snippets {
                if !snip.trim().is_empty() {
                    acc.snippets.push(snip);
                }
            }
        }
    }

    map
}

pub fn preview_planned_structured_merges(
    schema: &Option<GameSchema>,
    active_mod_sources: &[PathBuf],
) -> Vec<String> {
    let map = collect_merge_accumulators(schema, active_mod_sources);
    let mut out = Vec::new();
    for acc in map.values() {
        let should_compile =
            acc.doc_sources.len() >= 2 || !acc.snippets.is_empty();
        if should_compile {
            out.push(normalize_rel_slash(&acc.rule.target_rel_path));
        }
    }
    out
}

pub fn compile_structured_merges_into_plan(
    schema: &Option<GameSchema>,
    vault_path: &str,
    profile_id: Option<&str>,
    active_mod_sources: &[PathBuf],
    mods_dir: &Path,
    live_root: &Path,
    docs_root: &Path,
    plan: &mut DeploymentPlan,
) -> Vec<String> {
    if vault_path.trim().is_empty() {
        return Vec::new();
    }
    let map = collect_merge_accumulators(schema, active_mod_sources);
    if map.is_empty() {
        return Vec::new();
    }
    let vault_root = crate::utils::get_vault_root_dir(vault_path);
    let safe_prof = sanitize_segment(profile_id.unwrap_or("active"));
    let merged_stage_root = vault_root.join(".sanctuary_merged").join(safe_prof);
    let mut compiled_targets = Vec::new();

    for acc in map.values() {
        let should_compile =
            acc.doc_sources.len() >= 2 || !acc.snippets.is_empty();
        if !should_compile {
            continue;
        }
        let rel = normalize_rel_slash(&acc.rule.target_rel_path);
        let Some((base_root, is_mods_target)) =
            resolve_target_root_dir(&acc.rule.target_root, mods_dir, live_root, docs_root)
        else {
            continue;
        };
        let target_dest = crate::utils::resolve_case_insensitive_path(&base_root, &rel);
        if crate::utils::ensure_strict_descendant_of_roots(
            &target_dest,
            std::slice::from_ref(&base_root),
        )
        .is_err()
        {
            continue;
        }

        let mut docs: Vec<String> = Vec::new();
        if acc.rule.preserve_vanilla_base.unwrap_or(true) {
            let bak_cand = PathBuf::from(format!(
                "{}.sanctuary_vanilla_bak",
                target_dest.to_string_lossy()
            ));
            if bak_cand.is_file() {
                if let Ok(raw) = fs::read_to_string(&bak_cand) {
                    docs.push(raw);
                }
            } else if target_dest.is_file()
                && !crate::utils::is_symlink_or_reparse_point(&target_dest)
            {
                if let Ok(raw) = fs::read_to_string(&target_dest) {
                    docs.push(raw);
                }
            }
        }

        for src_file in &acc.doc_sources {
            if let Ok(raw) = fs::read_to_string(src_file) {
                docs.push(raw);
            }
        }

        let fmt = acc.rule.format.trim().to_ascii_lowercase();
        let merged_content = match fmt.as_str() {
            "json_deep_merge" | "json" => match merge_json_documents(&docs, &acc.snippets) {
                Ok(s) => s,
                Err(_) => continue,
            },
            "ini_section_merge" | "ini" | "cfg" => merge_ini_documents(&docs, &acc.snippets),
            "lines_union" | "lines" => merge_lines_union(&docs, &acc.snippets),
            _ => merge_xml_documents_and_snippets(
                &docs,
                &acc.snippets,
                acc.rule.collection_tag.as_deref(),
                acc.rule.item_key_tag.as_deref(),
            ),
        };
        if merged_content.trim().is_empty() {
            continue;
        }

        let stage_file = merged_stage_root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
        if crate::utils::atomic_write_bytes(&stage_file, merged_content.as_bytes()).is_err() {
            continue;
        }

        let recorded = if is_mods_target {
            plan.record_vfs_file(stage_file, target_dest, false, false, true, mods_dir)
        } else {
            plan.record_route(stage_file, target_dest, true, false, false, true)
        };
        if recorded {
            compiled_targets.push(rel);
        }
    }

    compiled_targets
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_xml_collection_and_keyed_table_deterministically() {
        let base_catalog = r#"<?xml version="1.0" encoding="UTF-8"?>
<AddonPackCatalog>
  <Paths>
    <Item>addons:/base_pack/</Item>
  </Paths>
</AddonPackCatalog>"#;
        let snippets = vec![
            "<Item>addons:/addon_alpha/</Item>".to_string(),
            "<Item>addons:/addon_beta/</Item>".to_string(),
            "<Item>addons:/base_pack/</Item>".to_string(),
        ];
        let merged_catalog = merge_xml_documents_and_snippets(
            &[base_catalog.to_string()],
            &snippets,
            Some("Paths"),
            None,
        );
        assert!(merged_catalog.contains("<Item>addons:/base_pack/</Item>"));
        assert!(merged_catalog.contains("<Item>addons:/addon_alpha/</Item>"));
        assert!(merged_catalog.contains("<Item>addons:/addon_beta/</Item>"));
        assert_eq!(merged_catalog.matches("addons:/base_pack/").count(), 1);

        // Keyed <Item> merge by <entityKey> (Mod B updates INTERCEPTOR while Mod A's CRUISER_01 survives!)
        let mod_a_table = r#"<PhysicsTable><Entries>
            <Item type="PhysicsDef"><entityKey>CRUISER_01</entityKey><mass value="1400.0" /></Item>
            <Item type="PhysicsDef"><entityKey>INTERCEPTOR</entityKey><mass value="1700.0" /></Item>
        </Entries></PhysicsTable>"#;
        let mod_b_table = r#"<PhysicsTable><Entries>
            <Item type="PhysicsDef"><entityKey>INTERCEPTOR</entityKey><mass value="2150.0" /></Item>
        </Entries></PhysicsTable>"#;
        let merged_table = merge_xml_documents_and_snippets(
            &[mod_a_table.to_string(), mod_b_table.to_string()],
            &[],
            Some("Entries"),
            Some("entityKey"),
        );
        assert!(merged_table.contains("CRUISER_01"));
        assert!(merged_table.contains("2150.0"));
        assert!(!merged_table.contains("1700.0"));
    }

    #[test]
    fn merges_json_and_ini_multi_mod_configs_without_clobbering_distinct_keys() {
        let j1 = r#"{"weapons":{"sword":10},"tags":["melee"]}"#.to_string();
        let j2 = r#"{"armor":{"plate":50},"weapons":{"bow":8},"tags":["ranged","melee"]}"#.to_string();
        let mj: serde_json::Value =
            serde_json::from_str(&merge_json_documents(&[j1, j2], &[]).unwrap()).unwrap();
        assert_eq!(mj["weapons"]["sword"], 10);
        assert_eq!(mj["weapons"]["bow"], 8);
        assert_eq!(mj["armor"]["plate"], 50);
        assert_eq!(mj["tags"].as_array().unwrap().len(), 2);

        let i1 = "[Rendering]\nFov=90\nShadows=High\n".to_string();
        let i2 = "[Rendering]\nFov=105\n[Gameplay]\nDifficulty=Hard\n".to_string();
        let mi = merge_ini_documents(&[i1, i2], &[]);
        assert!(mi.contains("Fov=105"));
        assert!(mi.contains("Shadows=High"));
        assert!(mi.contains("[Gameplay]\nDifficulty=Hard"));
    }
}
