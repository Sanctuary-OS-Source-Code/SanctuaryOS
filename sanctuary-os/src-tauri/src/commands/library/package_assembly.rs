use crate::commands::deployment::structured_merge::{
    SanctuaryMergePatchEntry, SANCTUARY_MERGE_SIDECAR_FILE,
};
use crate::schema::{GameSchema, SchemaInstallRoute};
use crate::utils::{validate_archive_entry_path, ExtractedZipEntry};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, Default)]
#[allow(dead_code)]
pub struct PackageAssemblyUnrollResult {
    pub unrolled: bool,
    pub package_name: Option<String>,
    pub author_name: Option<String>,
    pub version_label: Option<String>,
    pub files: Vec<ExtractedZipEntry>,
    pub merge_patches_count: usize,
}

fn extract_first_xml_tag_text(xml: &str, tag: &str) -> Option<String> {
    let lower = xml.to_ascii_lowercase();
    let t_low = tag.to_ascii_lowercase();
    let open = format!("<{}", t_low);
    let close = format!("</{}>", t_low);
    let s = lower.find(&open)?;
    let gt = s + lower[s..].find('>')?;
    let inner_start = gt + 1;
    let e = inner_start + lower[inner_start..].find(&close)?;
    let val = xml[inner_start..e].trim();
    (!val.is_empty() && !val.contains('<')).then(|| val.to_string())
}

fn extract_xml_attr(open_tag: &str, attr_name: &str) -> Option<String> {
    let lower = open_tag.to_ascii_lowercase();
    let needle = format!("{}=", attr_name.to_ascii_lowercase());
    let pos = lower.find(&needle)?;
    let rest = open_tag[pos + needle.len()..].trim_start();
    let quote = rest.chars().next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let after_q = &rest[quote.len_utf8()..];
    let end_q = after_q.find(quote)?;
    Some(after_q[..end_q].trim().to_string())
}

fn collect_schema_container_extensions(schema: &Option<GameSchema>) -> HashSet<String> {
    let mut set = HashSet::new();
    let Some(s) = schema.as_ref() else {
        return set;
    };
    if let Some(analyzers) = &s.conflict_analyzers {
        for a in analyzers {
            let kind = a.analyzer_type.trim().to_ascii_lowercase();
            if kind == "container_toc" || kind == "archive_toc" || kind == "archive_member" {
                for ext in &a.extensions {
                    let clean = ext.trim().trim_start_matches('.').to_ascii_lowercase();
                    if !clean.is_empty() {
                        set.insert(clean);
                    }
                }
            }
        }
    }
    set
}

fn record_container_ext_from_archive_path(raw_path: &str, container_exts: &mut HashSet<String>) {
    let norm = raw_path.trim().replace('\\', "/");
    for seg in norm.split('/').map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(ext) = Path::new(seg).extension().and_then(|e| e.to_str()) {
            let clean = ext.trim().to_ascii_lowercase();
            if !clean.is_empty() {
                container_exts.insert(clean);
            }
        }
    }
}

fn route_extensions_match_leaf(route: &SchemaInstallRoute, leaf_ext_low: &str) -> bool {
    if route.extensions.is_empty() {
        return true;
    }
    route.extensions.iter().any(|re| {
        re.trim()
            .trim_start_matches('.')
            .eq_ignore_ascii_case(leaf_ext_low)
    })
}

fn strip_virtual_container_segments(
    raw_path: &str,
    routes: &[SchemaInstallRoute],
    container_exts: &HashSet<String>,
) -> String {
    let norm = raw_path.trim().replace('\\', "/");
    let segs: Vec<&str> = norm
        .split('/')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    if segs.is_empty() {
        return String::new();
    }

    let leaf = segs.last().copied().unwrap_or_default();
    let leaf_ext_low = Path::new(leaf)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    // 1. Preserve any rightmost sub-tree matching a schema `install_route.folder_match` + extension
    for route in routes {
        let Some(fm_raw) = route
            .folder_match
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if !route_extensions_match_leaf(route, &leaf_ext_low) {
            continue;
        }
        let fm_norm = fm_raw.replace('\\', "/");
        let fm_segs: Vec<&str> = fm_norm
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if fm_segs.is_empty() || segs.len() <= fm_segs.len() {
            continue;
        }
        for start in (0..=(segs.len() - fm_segs.len() - 1)).rev() {
            let matches_window = segs[start..start + fm_segs.len()]
                .iter()
                .zip(fm_segs.iter())
                .all(|(a, b)| a.eq_ignore_ascii_case(b));
            if matches_window {
                return segs[start..].join("/");
            }
        }
    }

    // 2. Strip outer virtual container segments (everything up to and including the last non-terminal container segment)
    let mut last_container_idx: Option<usize> = None;
    for (idx, seg) in segs.iter().enumerate() {
        if idx + 1 == segs.len() {
            break;
        }
        if let Some(ext) = Path::new(seg).extension().and_then(|e| e.to_str()) {
            if container_exts.contains(&ext.to_ascii_lowercase()) {
                last_container_idx = Some(idx);
            }
        }
    }
    if let Some(c_idx) = last_container_idx {
        return segs[c_idx + 1..].join("/");
    }

    segs.join("/")
}

fn combine_archive_stack_and_target(archive_stack: &[String], target_inner: &str) -> String {
    let stack_parts: Vec<String> = archive_stack
        .iter()
        .map(|s| s.replace('\\', "/").trim_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let clean_target = target_inner.replace('\\', "/").trim_matches('/').to_string();
    if stack_parts.is_empty() {
        return clean_target;
    }
    let stack_joined = stack_parts.join("/");
    if clean_target.is_empty() {
        return stack_joined;
    }
    let ct_low = clean_target.to_ascii_lowercase();
    let sj_low = stack_joined.to_ascii_lowercase();
    if ct_low == sj_low || ct_low.starts_with(&format!("{}/", sj_low)) {
        clean_target
    } else {
        format!("{}/{}", stack_joined, clean_target)
    }
}

fn map_assembly_add_destination(
    archive_stack: &[String],
    target_inner: &str,
    routes: &[SchemaInstallRoute],
    container_exts: &HashSet<String>,
) -> Option<PathBuf> {
    let full_virtual = combine_archive_stack_and_target(archive_stack, target_inner);
    if full_virtual.is_empty() {
        return None;
    }

    let stripped = strip_virtual_container_segments(&full_virtual, routes, container_exts);
    if stripped.is_empty() {
        return None;
    }

    let leaf = Path::new(&stripped)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&stripped);
    let ext_low = Path::new(leaf)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let had_container_parent =
        !archive_stack.is_empty() && !stripped.eq_ignore_ascii_case(&full_virtual);

    // If extracted out of a nested virtual container and not already anchored to a route folder,
    // bind to any schema `install_route` whose `extensions` explicitly match `ext_low` and defines a `folder_match`
    let already_matches_folder_route = routes.iter().any(|r| {
        r.folder_match
            .as_deref()
            .map(|fm| fm.replace('\\', "/").trim_matches('/').to_ascii_lowercase())
            .filter(|fm| !fm.is_empty())
            .map_or(false, |fm| {
                let s_low = stripped.to_ascii_lowercase();
                s_low.starts_with(&format!("{}/", fm))
            })
    });

    let mapped_rel = if had_container_parent && !already_matches_folder_route && !ext_low.is_empty()
    {
        if let Some(stream_folder) = routes.iter().find_map(|r| {
            let fm = r
                .folder_match
                .as_deref()?
                .replace('\\', "/")
                .trim_matches('/')
                .to_string();
            (!fm.is_empty() && !r.extensions.is_empty() && route_extensions_match_leaf(r, &ext_low))
                .then_some(fm)
        }) {
            format!("{}/{}", stream_folder, leaf)
        } else {
            stripped
        }
    } else {
        stripped
    };

    validate_archive_entry_path(&mapped_rel).ok()
}

/// Inspects an extracted archive staging directory for a declarative `assembly.xml` package descriptor,
/// unrolling `content/<source>` payloads into clean VFS / `install_routes` targets driven 100% by `GameSchema`
/// and converting `<xml><add xpath="...">` mutations into `.sanctuary.merge.json` sidecars.
pub fn try_unroll_package_assembly_in_staging(
    stage_dir: &Path,
    existing_entries: &[ExtractedZipEntry],
    game_schema: &Option<GameSchema>,
) -> Result<Option<PackageAssemblyUnrollResult>, String> {
    let Some(assembly_entry) = existing_entries.iter().find(|e| {
        e.rel_path.components().count() == 1
            && e.rel_path
                .file_name()
                .map_or(false, |n| n.to_string_lossy().eq_ignore_ascii_case("assembly.xml"))
    }) else {
        return Ok(None);
    };

    let raw_xml = fs::read_to_string(&assembly_entry.staged_path)
        .map_err(|e| format!("Failed reading assembly.xml: {}", e))?;
    if !raw_xml.to_ascii_lowercase().contains("<package") {
        return Ok(None);
    }

    let routes = crate::game_logic::get_install_routes(game_schema);
    let mut container_exts = collect_schema_container_extensions(game_schema);

    let package_name = extract_first_xml_tag_text(&raw_xml, "name");
    let author_name = extract_first_xml_tag_text(&raw_xml, "displayName")
        .or_else(|| extract_first_xml_tag_text(&raw_xml, "author"));
    let version_label = match (
        extract_first_xml_tag_text(&raw_xml, "major"),
        extract_first_xml_tag_text(&raw_xml, "minor"),
    ) {
        (Some(maj), Some(min)) => Some(format!("{}.{}", maj, min)),
        _ => None,
    };

    let mut archive_stack: Vec<String> = Vec::new();
    let mut active_xml_target: Option<String> = None;
    let mut planned_moves: Vec<(PathBuf, PathBuf)> = Vec::new();
    let mut merge_patches: Vec<SanctuaryMergePatchEntry> = Vec::new();

    let mut cursor = 0usize;
    let bytes = raw_xml.as_bytes();
    while let Some(lt_rel) = raw_xml[cursor..].find('<') {
        let lt = cursor + lt_rel;
        if raw_xml[lt..].starts_with("<!--") {
            if let Some(end_c) = raw_xml[lt + 4..].find("-->") {
                cursor = lt + 4 + end_c + 3;
                continue;
            } else {
                break;
            }
        }
        let Some(gt_rel) = raw_xml[lt..].find('>') else {
            break;
        };
        let gt = lt + gt_rel;
        let tag_raw = raw_xml[lt + 1..gt].trim();
        let self_closing = tag_raw.ends_with('/');
        let tag_clean = tag_raw.trim_end_matches('/').trim();
        let tag_name_low = tag_clean
            .split_whitespace()
            .next()
            .unwrap_or("")
            .to_ascii_lowercase();

        if tag_name_low == "archive" && !self_closing {
            let p = extract_xml_attr(tag_clean, "path").unwrap_or_default();
            record_container_ext_from_archive_path(&p, &mut container_exts);
            archive_stack.push(p);
            cursor = gt + 1;
            continue;
        }
        if tag_name_low == "/archive" {
            archive_stack.pop();
            cursor = gt + 1;
            continue;
        }
        if (tag_name_low == "xml" || tag_name_low == "text") && !self_closing {
            if let Some(xp) = extract_xml_attr(tag_clean, "path") {
                let combined = combine_archive_stack_and_target(&archive_stack, &xp);
                active_xml_target = Some(strip_virtual_container_segments(
                    &combined,
                    &routes,
                    &container_exts,
                ));
            }
            cursor = gt + 1;
            continue;
        }
        if tag_name_low == "/xml" || tag_name_low == "/text" {
            active_xml_target = None;
            cursor = gt + 1;
            continue;
        }
        if tag_name_low == "add" && !self_closing {
            let inner_start = gt + 1;
            let lower_tail = raw_xml[inner_start..].to_ascii_lowercase();
            let Some(close_rel) = lower_tail.find("</add>") else {
                cursor = inner_start;
                continue;
            };
            let inner_end = inner_start + close_rel;
            let inner_content = raw_xml[inner_start..inner_end].trim();

            if let Some(ref xml_target_rel) = active_xml_target {
                if !xml_target_rel.is_empty() && !inner_content.is_empty() {
                    let xpath_attr = extract_xml_attr(tag_clean, "xpath").unwrap_or_default();
                    let col_tag = xpath_attr
                        .trim_end_matches('/')
                        .rsplit('/')
                        .next()
                        .map(|s| s.trim().to_string())
                        .filter(|s| {
                            !s.is_empty()
                                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                        });
                    if let Some(existing) = merge_patches.iter_mut().find(|p| {
                        p.target_rel_path.eq_ignore_ascii_case(xml_target_rel)
                            && p.collection_tag == col_tag
                    }) {
                        existing.snippets.push(inner_content.to_string());
                    } else {
                        merge_patches.push(SanctuaryMergePatchEntry {
                            target_root: "mods_path".to_string(),
                            target_rel_path: xml_target_rel.clone(),
                            format: "xml_append_unique".to_string(),
                            collection_tag: col_tag,
                            item_key_tag: None,
                            snippets: vec![inner_content.to_string()],
                        });
                    }
                }
            } else if let Some(src_attr) = extract_xml_attr(tag_clean, "source") {
                if let Ok(clean_src_rel) = validate_archive_entry_path(&src_attr) {
                    if let Some(dest_rel) = map_assembly_add_destination(
                        &archive_stack,
                        inner_content,
                        &routes,
                        &container_exts,
                    ) {
                        planned_moves.push((clean_src_rel, dest_rel));
                    }
                }
            }

            cursor = (inner_end + "</add>".len()).min(bytes.len());
            continue;
        }

        cursor = gt + 1;
    }

    if planned_moves.is_empty() && merge_patches.is_empty() {
        return Ok(None);
    }

    let unroll_dir = stage_dir.join(".sanctuary_unrolled_pkg");
    fs::create_dir_all(&unroll_dir).map_err(|e| e.to_string())?;
    let content_dir = crate::utils::resolve_case_insensitive_path(stage_dir, "content");

    let mut new_entries: Vec<ExtractedZipEntry> = Vec::new();
    let mut seen_dests = HashSet::<String>::new();

    for (src_rel, dest_rel) in &planned_moves {
        let src_in_content =
            crate::utils::resolve_case_insensitive_path(&content_dir, &src_rel.to_string_lossy());
        let src_in_root =
            crate::utils::resolve_case_insensitive_path(stage_dir, &src_rel.to_string_lossy());
        let actual_src = if src_in_content.is_file() {
            src_in_content
        } else if src_in_root.is_file() {
            src_in_root
        } else {
            continue;
        };

        let dest_key = dest_rel.to_string_lossy().replace('\\', "/").to_ascii_lowercase();
        if !seen_dests.insert(dest_key) {
            continue;
        }

        let staged_unrolled = unroll_dir.join(dest_rel);
        if let Some(p) = staged_unrolled.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::copy(&actual_src, &staged_unrolled).map_err(|e| e.to_string())?;
    }

    if let Ok(rd) = fs::read_dir(stage_dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if p == unroll_dir {
                continue;
            }
            if p.is_dir() {
                let _ = fs::remove_dir_all(&p);
            } else {
                let _ = fs::remove_file(&p);
            }
        }
    }

    for entry in walkdir::WalkDir::new(&unroll_dir)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if !entry.file_type().is_file() {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(&unroll_dir) else {
            continue;
        };
        let rel_buf = rel.to_path_buf();
        let final_staged = stage_dir.join(&rel_buf);
        if let Some(p) = final_staged.parent() {
            fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        fs::rename(entry.path(), &final_staged)
            .or_else(|_| fs::copy(entry.path(), &final_staged).map(|_| ()))
            .map_err(|e| e.to_string())?;
        let size_bytes = fs::metadata(&final_staged).map(|m| m.len()).unwrap_or(0);
        new_entries.push(ExtractedZipEntry {
            staged_path: final_staged,
            rel_path: rel_buf,
            size_bytes,
        });
    }
    let _ = fs::remove_dir_all(&unroll_dir);

    let merge_patches_count = merge_patches.len();
    if !merge_patches.is_empty() {
        let sidecar_rel = PathBuf::from(SANCTUARY_MERGE_SIDECAR_FILE);
        let sidecar_path = stage_dir.join(&sidecar_rel);
        let json = serde_json::to_string_pretty(&merge_patches).map_err(|e| e.to_string())?;
        crate::utils::atomic_write_bytes(&sidecar_path, json.as_bytes())?;
        new_entries.push(ExtractedZipEntry {
            staged_path: sidecar_path,
            rel_path: sidecar_rel,
            size_bytes: json.len() as u64,
        });
    }

    Ok(Some(PackageAssemblyUnrollResult {
        unrolled: true,
        package_name,
        author_name,
        version_label,
        files: new_entries,
        merge_patches_count,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unrolls_package_assembly_via_schema_routes_and_xml_merge_sidecar() {
        let tmp = std::env::temp_dir().join(format!(
            "sanctuary_pkg_assembly_unroll_{}",
            uuid::Uuid::new_v4()
        ));
        let content_dir = tmp.join("content");
        fs::create_dir_all(&content_dir).unwrap();

        let schema: Option<GameSchema> = Some(
            serde_json::from_value(serde_json::json!({
                "id": "synthetic_container_engine",
                "game_id": "synthetic_container_engine",
                "display_name": "Synthetic Container Engine",
                "install_routes": [
                    {
                        "id": "addon_packs_route",
                        "extensions": [".vpack"],
                        "folder_match": "addon_packs",
                        "target_root": "mods_path",
                        "target_subdir": "update/x64/addon_packs"
                    },
                    {
                        "id": "stream_assets_route",
                        "extensions": [".texdict"],
                        "folder_match": "stream_vfs",
                        "target_root": "live_path",
                        "target_subdir": "vfs/stream_vfs"
                    }
                ],
                "conflict_analyzers": [
                    {
                        "id": "vpack_toc",
                        "type": "container_toc",
                        "extensions": [".vpack"]
                    }
                ]
            }))
            .unwrap(),
        );

        let assembly_xml = r#"<?xml version="1.0" encoding="UTF-8"?>
<package version="2.2" id="{1234}">
  <metadata>
    <name>Interceptor Cruiser Pack</name>
    <version><major>1</major><minor>4</minor></version>
    <author><displayName>MasonV</displayName></author>
  </metadata>
  <content>
    <archive path="update\base_patch.vpack" createIfNotExist="True">
      <xml path="common\data\addon_registry.xml">
        <add xpath="/MandatoryPacksData/Paths"><Item>addons:/interceptor/</Item></add>
      </xml>
    </archive>
    <archive path="update\x64\addon_packs\interceptor\addon.vpack" createIfNotExist="True">
      <add source="addon.vpack">update\x64\addon_packs\interceptor\addon.vpack</add>
    </archive>
    <archive path="core_assets.vpack">
      <archive path="levels\vehicles_inner.vpack">
        <add source="cruiser_hi.texdict">cruiser.texdict</add>
      </archive>
    </archive>
  </content>
</package>"#;

        let asm_path = tmp.join("assembly.xml");
        let pack_src = content_dir.join("addon.vpack");
        let tex_src = content_dir.join("cruiser_hi.texdict");
        fs::write(&asm_path, assembly_xml).unwrap();
        fs::write(&pack_src, b"VPACK_ADDON_PAYLOAD").unwrap();
        fs::write(&tex_src, b"RSC7_TEXDICT_PAYLOAD").unwrap();

        let initial = vec![
            ExtractedZipEntry {
                staged_path: asm_path,
                rel_path: PathBuf::from("assembly.xml"),
                size_bytes: assembly_xml.len() as u64,
            },
            ExtractedZipEntry {
                staged_path: pack_src,
                rel_path: PathBuf::from("content/addon.vpack"),
                size_bytes: 19,
            },
            ExtractedZipEntry {
                staged_path: tex_src,
                rel_path: PathBuf::from("content/cruiser_hi.texdict"),
                size_bytes: 20,
            },
        ];

        let res = try_unroll_package_assembly_in_staging(&tmp, &initial, &schema)
            .unwrap()
            .expect("should unroll assembly.xml");
        assert!(res.unrolled);
        assert_eq!(res.package_name.as_deref(), Some("Interceptor Cruiser Pack"));
        assert_eq!(res.author_name.as_deref(), Some("MasonV"));
        assert_eq!(res.version_label.as_deref(), Some("1.4"));
        assert_eq!(res.merge_patches_count, 1);

        assert!(!tmp.join("assembly.xml").exists());
        assert!(!tmp.join("content").exists());
        assert!(tmp.join("addon_packs/interceptor/addon.vpack").is_file());
        assert!(tmp.join("stream_vfs/cruiser.texdict").is_file());
        let sidecar_raw = fs::read_to_string(tmp.join(SANCTUARY_MERGE_SIDECAR_FILE)).unwrap();
        assert!(sidecar_raw.contains("common/data/addon_registry.xml"));
        assert!(sidecar_raw.contains("addons:/interceptor/"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
