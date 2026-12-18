use crate::schema::{
    GameSchema, SchemaBinaryFieldDef, SchemaBinaryFieldEnumOption, SchemaTableStructDescriptor,
};
use crate::utils::{
    atomic_write_bytes, ensure_strict_descendant_of_roots, get_vault_mods_lane, get_vault_root_dir,
    is_mods_dir, is_safe_vault_or_workspace_root,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const MAX_TABLE_FILE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_RETURNED_ROWS: usize = 2_500;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredTableColumn {
    pub key: String,
    pub label: String,
    pub data_type: String,
    pub editable: bool,
    pub description: Option<String>,
    pub enum_options: Vec<SchemaBinaryFieldEnumOption>,
    pub min_value: Option<f64>,
    pub max_value: Option<f64>,
    pub foreign_key_hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredTableRow {
    pub row_index: usize,
    pub row_key: String,
    pub cells: HashMap<String, String>,
    pub baseline_cells: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredTableDocument {
    pub file_path: String,
    pub file_name: String,
    pub format_family: String,
    pub schema_id: Option<String>,
    pub schema_label: String,
    pub primary_key_column: String,
    pub total_rows: usize,
    pub truncated: bool,
    pub supports_sparse_delta: bool,
    pub columns: Vec<StructuredTableColumn>,
    pub rows: Vec<StructuredTableRow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredTableCellEdit {
    pub row_index: usize,
    pub row_key: String,
    pub column_key: String,
    pub new_value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SparseTableRowDeltaEntry {
    pub row_key: String,
    pub column_key: String,
    pub previous_value: Option<String>,
    pub new_value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredTableSaveResult {
    pub saved_file_path: String,
    pub applied_edit_count: usize,
    pub sparse_delta_path: Option<String>,
}

pub(crate) fn resolve_creator_allowed_roots(vault_path: &str) -> Result<Vec<PathBuf>, String> {
    let vault_root = get_vault_root_dir(vault_path);
    if !is_safe_vault_or_workspace_root(&vault_root) {
        return Err("Refusing operation on unsafe Vault path.".to_string());
    }
    let vault_dir = PathBuf::from(vault_path);
    let dev_lane = if is_mods_dir(&vault_dir) {
        vault_dir
            .parent()
            .unwrap_or(&vault_dir)
            .join("Dev")
            .join("Sandbox")
    } else {
        vault_dir.join("Dev").join("Sandbox")
    };
    let mods_lane = get_vault_mods_lane(vault_path);
    let _ = fs::create_dir_all(&dev_lane);
    Ok(vec![dev_lane, mods_lane, vault_root])
}

fn read_u16_end(buf: &[u8], off: usize, be: bool) -> u16 {
    if off + 2 > buf.len() {
        return 0;
    }
    let arr = [buf[off], buf[off + 1]];
    if be {
        u16::from_be_bytes(arr)
    } else {
        u16::from_le_bytes(arr)
    }
}

fn read_u32_end(buf: &[u8], off: usize, be: bool) -> u32 {
    if off + 4 > buf.len() {
        return 0;
    }
    let arr = [buf[off], buf[off + 1], buf[off + 2], buf[off + 3]];
    if be {
        u32::from_be_bytes(arr)
    } else {
        u32::from_le_bytes(arr)
    }
}

fn read_u64_end(buf: &[u8], off: usize, be: bool) -> u64 {
    if off + 8 > buf.len() {
        return 0;
    }
    let mut arr = [0u8; 8];
    arr.copy_from_slice(&buf[off..off + 8]);
    if be {
        u64::from_be_bytes(arr)
    } else {
        u64::from_le_bytes(arr)
    }
}

fn field_byte_width(f: &SchemaBinaryFieldDef) -> usize {
    match f.field_type.trim().to_ascii_lowercase().as_str() {
        "u8" | "i8" | "bool" => 1,
        "u16" | "i16" => 2,
        "u32" | "i32" | "f32" | "bitflags32" => 4,
        "u64" | "i64" | "f64" | "bitflags64" => 8,
        _ => f.byte_len.unwrap_or(4).max(1) as usize,
    }
}

fn decode_binary_field_cell(row_slice: &[u8], off: usize, len: usize, field_type: &str, be: bool) -> String {
    if off >= row_slice.len() {
        return String::new();
    }
    let avail = len.min(row_slice.len() - off);
    let s = &row_slice[off..off + avail];
    match field_type.trim().to_ascii_lowercase().as_str() {
        "u8" => s.first().copied().unwrap_or(0).to_string(),
        "i8" => (s.first().copied().unwrap_or(0) as i8).to_string(),
        "bool" => (s.first().copied().unwrap_or(0) != 0).to_string(),
        "u16" if s.len() >= 2 => read_u16_end(s, 0, be).to_string(),
        "i16" if s.len() >= 2 => (read_u16_end(s, 0, be) as i16).to_string(),
        "u32" if s.len() >= 4 => read_u32_end(s, 0, be).to_string(),
        "i32" if s.len() >= 4 => (read_u32_end(s, 0, be) as i32).to_string(),
        "bitflags32" if s.len() >= 4 => format!("0x{:08X}", read_u32_end(s, 0, be)),
        "u64" if s.len() >= 8 => read_u64_end(s, 0, be).to_string(),
        "i64" if s.len() >= 8 => (read_u64_end(s, 0, be) as i64).to_string(),
        "bitflags64" if s.len() >= 8 => format!("0x{:016X}", read_u64_end(s, 0, be)),
        "f32" if s.len() >= 4 => {
            let bits = read_u32_end(s, 0, be);
            format!("{:.6}", f32::from_bits(bits))
                .trim_end_matches('0')
                .trim_end_matches('.')
                .to_string()
        }
        "f64" if s.len() >= 8 => {
            let bits = read_u64_end(s, 0, be);
            format!("{:.6}", f64::from_bits(bits))
                .trim_end_matches('0')
                .trim_end_matches('.')
                .to_string()
        }
        "fixed_utf8" => {
            let trimmed_end = s.iter().position(|&b| b == 0).unwrap_or(s.len());
            String::from_utf8_lossy(&s[..trimmed_end]).to_string()
        }
        "fixed_utf16le" => {
            let mut u16s = Vec::with_capacity(s.len() / 2);
            for pair in s.chunks_exact(2) {
                let code = u16::from_le_bytes([pair[0], pair[1]]);
                if code == 0 {
                    break;
                }
                u16s.push(code);
            }
            String::from_utf16_lossy(&u16s)
        }
        _ => format!("0x{}", hex::encode_upper(s)),
    }
}

fn encode_binary_field_cell(
    dest_slice: &mut [u8],
    field_type: &str,
    val_str: &str,
    be: bool,
) -> Result<(), String> {
    let clean = val_str.trim();
    let parse_u64_any = |raw: &str| -> Result<u64, String> {
        if let Some(h) = raw.strip_prefix("0x").or_else(|| raw.strip_prefix("0X")) {
            u64::from_str_radix(h, 16).map_err(|e| format!("Invalid hex integer '{}': {}", raw, e))
        } else {
            raw.parse::<u64>()
                .map_err(|e| format!("Invalid unsigned integer '{}': {}", raw, e))
        }
    };

    match field_type.trim().to_ascii_lowercase().as_str() {
        "u8" if !dest_slice.is_empty() => {
            dest_slice[0] = (parse_u64_any(clean)? & 0xFF) as u8;
        }
        "i8" if !dest_slice.is_empty() => {
            let v: i8 = clean.parse().map_err(|e| format!("Invalid i8: {}", e))?;
            dest_slice[0] = v as u8;
        }
        "bool" if !dest_slice.is_empty() => {
            dest_slice[0] = if matches!(clean.to_ascii_lowercase().as_str(), "true" | "1" | "yes") {
                1
            } else {
                0
            };
        }
        "u16" if dest_slice.len() >= 2 => {
            let v = (parse_u64_any(clean)? & 0xFFFF) as u16;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..2].copy_from_slice(&bytes);
        }
        "i16" if dest_slice.len() >= 2 => {
            let v: i16 = clean.parse().map_err(|e| format!("Invalid i16: {}", e))?;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..2].copy_from_slice(&bytes);
        }
        "u32" | "bitflags32" if dest_slice.len() >= 4 => {
            let v = (parse_u64_any(clean)? & 0xFFFF_FFFF) as u32;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..4].copy_from_slice(&bytes);
        }
        "i32" if dest_slice.len() >= 4 => {
            let v: i32 = clean.parse().map_err(|e| format!("Invalid i32: {}", e))?;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..4].copy_from_slice(&bytes);
        }
        "u64" | "bitflags64" if dest_slice.len() >= 8 => {
            let v = parse_u64_any(clean)?;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..8].copy_from_slice(&bytes);
        }
        "i64" if dest_slice.len() >= 8 => {
            let v: i64 = clean.parse().map_err(|e| format!("Invalid i64: {}", e))?;
            let bytes = if be { v.to_be_bytes() } else { v.to_le_bytes() };
            dest_slice[..8].copy_from_slice(&bytes);
        }
        "f32" if dest_slice.len() >= 4 => {
            let v: f32 = clean.parse().map_err(|e| format!("Invalid f32: {}", e))?;
            let bytes = if be {
                v.to_bits().to_be_bytes()
            } else {
                v.to_bits().to_le_bytes()
            };
            dest_slice[..4].copy_from_slice(&bytes);
        }
        "f64" if dest_slice.len() >= 8 => {
            let v: f64 = clean.parse().map_err(|e| format!("Invalid f64: {}", e))?;
            let bytes = if be {
                v.to_bits().to_be_bytes()
            } else {
                v.to_bits().to_le_bytes()
            };
            dest_slice[..8].copy_from_slice(&bytes);
        }
        "fixed_utf8" => {
            dest_slice.fill(0);
            let src = val_str.as_bytes();
            let copy_len = src.len().min(dest_slice.len());
            dest_slice[..copy_len].copy_from_slice(&src[..copy_len]);
        }
        "fixed_utf16le" => {
            dest_slice.fill(0);
            let mut pos = 0usize;
            for code in val_str.encode_utf16() {
                if pos + 2 > dest_slice.len() {
                    break;
                }
                dest_slice[pos..pos + 2].copy_from_slice(&code.to_le_bytes());
                pos += 2;
            }
        }
        _ => {
            let hex_clean = clean
                .strip_prefix("0x")
                .or_else(|| clean.strip_prefix("0X"))
                .unwrap_or(clean);
            let raw = hex::decode(hex_clean)
                .map_err(|e| format!("Invalid hex byte sequence '{}': {}", clean, e))?;
            dest_slice.fill(0);
            let copy_len = raw.len().min(dest_slice.len());
            dest_slice[..copy_len].copy_from_slice(&raw[..copy_len]);
        }
    }
    Ok(())
}

fn find_matching_binary_struct_descriptor(
    file_path: &Path,
    bytes: &[u8],
    override_desc: &Option<SchemaTableStructDescriptor>,
    schema: &Option<GameSchema>,
) -> Option<SchemaTableStructDescriptor> {
    if let Some(ov) = override_desc {
        if ov.row_stride > 0 && !ov.fields.is_empty() {
            return Some(ov.clone());
        }
    }

    // Check local sidecar `<file>.sanctuary.struct.json` or `.sanctuary.struct.json`
    let file_sidecar = PathBuf::from(format!("{}.sanctuary.struct.json", file_path.display()));
    if file_sidecar.is_file() {
        if let Ok(raw) = fs::read_to_string(&file_sidecar) {
            if let Ok(parsed) = serde_json::from_str::<SchemaTableStructDescriptor>(&raw) {
                if parsed.row_stride > 0 {
                    return Some(parsed);
                }
            }
        }
    }
    if let Some(parent) = file_path.parent() {
        let dir_sidecar = parent.join(".sanctuary.struct.json");
        if dir_sidecar.is_file() {
            if let Ok(raw) = fs::read_to_string(&dir_sidecar) {
                if let Ok(parsed) = serde_json::from_str::<SchemaTableStructDescriptor>(&raw) {
                    if parsed.row_stride > 0 {
                        return Some(parsed);
                    }
                }
            }
        }
    }

    let ext_low = file_path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_ascii_lowercase()))
        .unwrap_or_default();

    if let Some(gs) = schema {
        if let Some(ref list) = gs.table_struct_schemas {
            for desc in list {
                let magic_ok = desc
                    .magic_bytes
                    .as_deref()
                    .filter(|m| !m.is_empty())
                    .map(|m| bytes.starts_with(m.as_bytes()))
                    .unwrap_or(false);
                let ext_ok = desc.extensions.iter().any(|e| {
                    format!(".{}", e.trim().trim_start_matches('.'))
                        .eq_ignore_ascii_case(&ext_low)
                });
                if magic_ok || ext_ok {
                    return Some(desc.clone());
                }
            }
        }
    }
    None
}

fn synthesize_fallback_binary_16b_descriptor() -> SchemaTableStructDescriptor {
    SchemaTableStructDescriptor {
        id: "raw_binary_16b_words".to_string(),
        label: "Raw 16-Byte Binary Record View".to_string(),
        extensions: vec![],
        magic_bytes: None,
        endian: Some("le".to_string()),
        header_size: Some(0),
        row_count_offset: None,
        row_offset_pos: None,
        row_stride: 16,
        primary_key_field: Some("word_0_hex".to_string()),
        supports_sparse_row_delta: Some(true),
        fields: vec![
            SchemaBinaryFieldDef {
                name: "word_0_hex".to_string(),
                label: Some("Word 0 (Hex)".to_string()),
                field_type: "bitflags32".to_string(),
                offset: Some(0),
                byte_len: Some(4),
                ..Default::default()
            },
            SchemaBinaryFieldDef {
                name: "word_1_u32".to_string(),
                label: Some("Word 1 (u32)".to_string()),
                field_type: "u32".to_string(),
                offset: Some(4),
                byte_len: Some(4),
                ..Default::default()
            },
            SchemaBinaryFieldDef {
                name: "word_2_f32".to_string(),
                label: Some("Word 2 (f32)".to_string()),
                field_type: "f32".to_string(),
                offset: Some(8),
                byte_len: Some(4),
                ..Default::default()
            },
            SchemaBinaryFieldDef {
                name: "word_3_hex".to_string(),
                label: Some("Word 3 (Hex)".to_string()),
                field_type: "bitflags32".to_string(),
                offset: Some(12),
                byte_len: Some(4),
                ..Default::default()
            },
        ],
    }
}

fn infer_value_type(raw: &str) -> String {
    let t = raw.trim();
    if matches!(t.to_ascii_lowercase().as_str(), "true" | "false") {
        return "bool".to_string();
    }
    if t.starts_with("0x") || t.starts_with("0X") {
        return "hex_ref".to_string();
    }
    if t.parse::<i64>().is_ok() {
        return "integer".to_string();
    }
    if t.parse::<f64>().is_ok() {
        return "float".to_string();
    }
    "string".to_string()
}

fn parse_binary_table_document(
    file_path: &Path,
    bytes: &[u8],
    baseline_bytes: Option<&[u8]>,
    desc: &SchemaTableStructDescriptor,
) -> StructuredTableDocument {
    let be = desc
        .endian
        .as_deref()
        .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
        .unwrap_or(false);
    let stride = (desc.row_stride as usize).max(1);
    let mut rows_start = desc.header_size.unwrap_or(0) as usize;
    if let Some(off_pos) = desc.row_offset_pos {
        let pos = off_pos as usize;
        if pos + 4 <= bytes.len() {
            let dynamic_off = read_u32_end(bytes, pos, be) as usize;
            if dynamic_off <= bytes.len() {
                rows_start = dynamic_off;
            }
        }
    }
    let available = bytes.len().saturating_sub(rows_start);
    let max_possible_rows = available / stride;
    let total_rows = if let Some(cnt_off) = desc.row_count_offset {
        let co = cnt_off as usize;
        if co + 4 <= bytes.len() {
            (read_u32_end(bytes, co, be) as usize).min(max_possible_rows)
        } else {
            max_possible_rows
        }
    } else {
        max_possible_rows
    };

    let mut columns = Vec::new();
    let mut field_spans: Vec<(String, String, usize, usize)> = Vec::new();
    let mut running_off = 0usize;
    for f in &desc.fields {
        let f_off = f.offset.map(|v| v as usize).unwrap_or(running_off);
        let f_len = field_byte_width(f);
        running_off = f_off + f_len;
        columns.push(StructuredTableColumn {
            key: f.name.clone(),
            label: f.label.clone().unwrap_or_else(|| f.name.clone()),
            data_type: f.field_type.clone(),
            editable: true,
            description: f.description.clone(),
            enum_options: f.enum_options.clone().unwrap_or_default(),
            min_value: f.min_value,
            max_value: f.max_value,
            foreign_key_hint: f.foreign_key_hint.clone(),
        });
        field_spans.push((f.name.clone(), f.field_type.clone(), f_off, f_len));
    }

    let pk_col = desc
        .primary_key_field
        .clone()
        .or_else(|| columns.first().map(|c| c.key.clone()))
        .unwrap_or_else(|| "row_index".to_string());

    let returned_count = total_rows.min(MAX_RETURNED_ROWS);
    let mut rows = Vec::with_capacity(returned_count);
    for r_idx in 0..returned_count {
        let byte_off = rows_start + r_idx * stride;
        let row_slice = &bytes[byte_off..byte_off + stride];
        let base_slice = baseline_bytes.and_then(|bb| {
            if byte_off + stride <= bb.len() {
                Some(&bb[byte_off..byte_off + stride])
            } else {
                None
            }
        });

        let mut cells = HashMap::new();
        let mut baseline_cells = HashMap::new();
        for (col_key, f_type, f_off, f_len) in &field_spans {
            let val = decode_binary_field_cell(row_slice, *f_off, *f_len, f_type, be);
            if let Some(bs) = base_slice {
                let b_val = decode_binary_field_cell(bs, *f_off, *f_len, f_type, be);
                if b_val != val {
                    baseline_cells.insert(col_key.clone(), b_val);
                }
            }
            cells.insert(col_key.clone(), val);
        }
        let row_key = cells
            .get(&pk_col)
            .cloned()
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("row_{}", r_idx));
        rows.push(StructuredTableRow {
            row_index: r_idx,
            row_key,
            cells,
            baseline_cells,
        });
    }

    StructuredTableDocument {
        file_path: file_path.to_string_lossy().to_string(),
        file_name: file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("table.bin")
            .to_string(),
        format_family: "binary_struct".to_string(),
        schema_id: Some(desc.id.clone()),
        schema_label: desc.label.clone(),
        primary_key_column: pk_col,
        total_rows,
        truncated: total_rows > MAX_RETURNED_ROWS,
        supports_sparse_delta: desc.supports_sparse_row_delta.unwrap_or(true),
        columns,
        rows,
    }
}

#[derive(Debug, Clone)]
struct XmlEditableSlot {
    row_key: String,
    tag_name: String,
    param_name: String,
    current_value: String,
    byte_range: std::ops::Range<usize>,
}

fn collect_xml_editable_slots(xml_text: &str) -> Result<Vec<XmlEditableSlot>, String> {
    let doc = roxmltree::Document::parse(xml_text)
        .map_err(|e| format!("XML syntax error: {}", e))?;
    let mut slots = Vec::new();

    fn walk_node(
        xml_raw: &str,
        node: roxmltree::Node<'_, '_>,
        ancestry: &str,
        slots: &mut Vec<XmlEditableSlot>,
    ) {
        if !node.is_element() {
            return;
        }
        let tag = node.tag_name().name();
        let label_attr = node
            .attribute("n")
            .or_else(|| node.attribute("name"))
            .or_else(|| node.attribute("id"))
            .or_else(|| node.attribute("key"));
        let seg = if let Some(lbl) = label_attr {
            format!("{}[{}]", tag, lbl)
        } else {
            tag.to_string()
        };
        let path = if ancestry.is_empty() {
            seg
        } else {
            format!("{}.{}", ancestry, seg)
        };

        // Attributes other than structural identifier attributes can also be edited if leaf has no element children
        for attr in node.attributes() {
            let aname = attr.name();
            if matches!(aname, "xmlns" | "xsi:schemaLocation") {
                continue;
            }
            let arange = attr.range();
            let Some(aslice) = xml_raw.get(arange.clone()) else {
                continue;
            };
            let Some((q_idx, q_char)) = aslice
                .char_indices()
                .find(|(_, ch)| *ch == '"' || *ch == '\'')
            else {
                continue;
            };
            let val_start = arange.start + q_idx + 1;
            let val_end = aslice[q_idx + 1..]
                .find(q_char)
                .map(|rel_end| val_start + rel_end)
                .unwrap_or(arange.end.saturating_sub(1));

            let attr_key = format!("{}@{}", path, aname);
            slots.push(XmlEditableSlot {
                row_key: attr_key,
                tag_name: format!("<{} @{}>", tag, aname),
                param_name: label_attr
                    .map(|l| format!("{} (@{})", l, aname))
                    .unwrap_or_else(|| format!("{} @{}", tag, aname)),
                current_value: attr.value().to_string(),
                byte_range: val_start..val_end,
            });
        }

        let has_element_children = node.children().any(|c| c.is_element());
        if !has_element_children {
            if let Some(text_node) = node.children().find(|c| c.is_text()) {
                let raw_txt = text_node.text().unwrap_or("");
                if !raw_txt.trim().is_empty() {
                    slots.push(XmlEditableSlot {
                        row_key: format!("{}#text", path),
                        tag_name: format!("<{}>", tag),
                        param_name: label_attr
                            .map(|l| l.to_string())
                            .unwrap_or_else(|| path.clone()),
                        current_value: raw_txt.trim().to_string(),
                        byte_range: text_node.range(),
                    });
                }
            }
        }

        for child in node.children() {
            if child.is_element() {
                walk_node(xml_raw, child, &path, slots);
            }
        }
    }

    walk_node(xml_text, doc.root_element(), "", &mut slots);
    Ok(slots)
}

fn parse_xml_tuning_document(
    file_path: &Path,
    xml_text: &str,
    baseline_text: Option<&str>,
) -> Result<StructuredTableDocument, String> {
    let slots = collect_xml_editable_slots(xml_text)?;
    let baseline_map: HashMap<String, String> = baseline_text
        .and_then(|bt| collect_xml_editable_slots(bt).ok())
        .map(|bslots| {
            bslots
                .into_iter()
                .map(|s| (s.row_key, s.current_value))
                .collect()
        })
        .unwrap_or_default();

    let columns = vec![
        StructuredTableColumn {
            key: "parameter".to_string(),
            label: "Parameter / Field".to_string(),
            data_type: "string".to_string(),
            editable: false,
            description: Some("XML element or attribute identifier".to_string()),
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
        StructuredTableColumn {
            key: "tag".to_string(),
            label: "Node Tag".to_string(),
            data_type: "string".to_string(),
            editable: false,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
        StructuredTableColumn {
            key: "value".to_string(),
            label: "Tuning Value".to_string(),
            data_type: "string".to_string(),
            editable: true,
            description: Some("Editable tuning parameter value".to_string()),
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
        StructuredTableColumn {
            key: "inferred_type".to_string(),
            label: "Type".to_string(),
            data_type: "string".to_string(),
            editable: false,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
    ];

    let total_rows = slots.len();
    let mut rows = Vec::new();
    for (idx, slot) in slots.into_iter().take(MAX_RETURNED_ROWS).enumerate() {
        let mut cells = HashMap::new();
        let vtype = infer_value_type(&slot.current_value);
        cells.insert("parameter".to_string(), slot.param_name);
        cells.insert("tag".to_string(), slot.tag_name);
        cells.insert("value".to_string(), slot.current_value.clone());
        cells.insert("inferred_type".to_string(), vtype);

        let mut baseline_cells = HashMap::new();
        if let Some(bval) = baseline_map.get(&slot.row_key) {
            if bval != &slot.current_value {
                baseline_cells.insert("value".to_string(), bval.clone());
            }
        }

        rows.push(StructuredTableRow {
            row_index: idx,
            row_key: slot.row_key,
            cells,
            baseline_cells,
        });
    }

    Ok(StructuredTableDocument {
        file_path: file_path.to_string_lossy().to_string(),
        file_name: file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("tuning.xml")
            .to_string(),
        format_family: "xml_tuning".to_string(),
        schema_id: None,
        schema_label: "Structured XML Tuning Table".to_string(),
        primary_key_column: "parameter".to_string(),
        total_rows,
        truncated: total_rows > MAX_RETURNED_ROWS,
        supports_sparse_delta: true,
        columns,
        rows,
    })
}

fn flatten_json_object_leaves(
    val: &serde_json::Value,
    prefix: &str,
    out: &mut Vec<(String, String, String)>,
) {
    match val {
        serde_json::Value::Object(map) => {
            for (k, v) in map {
                let next = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{}.{}", prefix, k)
                };
                flatten_json_object_leaves(v, &next, out);
            }
        }
        serde_json::Value::Array(arr) => {
            if arr.iter().all(|item| !item.is_object() && !item.is_array()) {
                let joined = serde_json::to_string(arr).unwrap_or_default();
                out.push((prefix.to_string(), joined, "json_array".to_string()));
            } else {
                for (i, v) in arr.iter().enumerate() {
                    let next = format!("{}[{}]", prefix, i);
                    flatten_json_object_leaves(v, &next, out);
                }
            }
        }
        serde_json::Value::String(s) => out.push((prefix.to_string(), s.clone(), "string".to_string())),
        serde_json::Value::Number(n) => out.push((prefix.to_string(), n.to_string(), "number".to_string())),
        serde_json::Value::Bool(b) => out.push((prefix.to_string(), b.to_string(), "bool".to_string())),
        serde_json::Value::Null => out.push((prefix.to_string(), "null".to_string(), "null".to_string())),
    }
}

fn parse_json_table_document(
    file_path: &Path,
    json_text: &str,
    baseline_text: Option<&str>,
) -> Result<StructuredTableDocument, String> {
    let parsed: serde_json::Value =
        serde_json::from_str(json_text).map_err(|e| format!("JSON syntax error: {}", e))?;

    // Mode A: Top-level Array of Objects -> Multi-column spreadsheet!
    if let serde_json::Value::Array(arr) = &parsed {
        if !arr.is_empty() && arr.iter().all(|v| v.is_object()) {
            let mut col_order: Vec<String> = Vec::new();
            for item in arr.iter().take(200) {
                if let Some(obj) = item.as_object() {
                    for k in obj.keys() {
                        if !col_order.contains(k) {
                            col_order.push(k.clone());
                        }
                    }
                }
            }
            let pk_col = col_order
                .iter()
                .find(|k| matches!(k.to_ascii_lowercase().as_str(), "id" | "key" | "name" | "slug"))
                .cloned()
                .or_else(|| col_order.first().cloned())
                .unwrap_or_else(|| "row_index".to_string());

            let columns: Vec<StructuredTableColumn> = col_order
                .iter()
                .map(|k| StructuredTableColumn {
                    key: k.clone(),
                    label: k.clone(),
                    data_type: "string".to_string(),
                    editable: true,
                    description: None,
                    enum_options: vec![],
                    min_value: None,
                    max_value: None,
                    foreign_key_hint: None,
                })
                .collect();

            let mut rows = Vec::new();
            for (idx, item) in arr.iter().take(MAX_RETURNED_ROWS).enumerate() {
                let mut cells = HashMap::new();
                if let Some(obj) = item.as_object() {
                    for k in &col_order {
                        let cell_str = match obj.get(k) {
                            Some(serde_json::Value::String(s)) => s.clone(),
                            Some(serde_json::Value::Null) | None => String::new(),
                            Some(other) => other.to_string(),
                        };
                        cells.insert(k.clone(), cell_str);
                    }
                }
                let row_key = cells
                    .get(&pk_col)
                    .cloned()
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| format!("row_{}", idx));
                rows.push(StructuredTableRow {
                    row_index: idx,
                    row_key,
                    cells,
                    baseline_cells: HashMap::new(),
                });
            }

            return Ok(StructuredTableDocument {
                file_path: file_path.to_string_lossy().to_string(),
                file_name: file_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("table.json")
                    .to_string(),
                format_family: "json_array_table".to_string(),
                schema_id: None,
                schema_label: "JSON Record Spreadsheet".to_string(),
                primary_key_column: pk_col,
                total_rows: arr.len(),
                truncated: arr.len() > MAX_RETURNED_ROWS,
                supports_sparse_delta: true,
                columns,
                rows,
            });
        }
    }

    // Mode B: Nested JSON Object -> Flattened Dot-Path Key-Value Table
    let mut leaves = Vec::new();
    flatten_json_object_leaves(&parsed, "", &mut leaves);

    let baseline_map: HashMap<String, String> = baseline_text
        .and_then(|bt| serde_json::from_str::<serde_json::Value>(bt).ok())
        .map(|bv| {
            let mut bl = Vec::new();
            flatten_json_object_leaves(&bv, "", &mut bl);
            bl.into_iter().map(|(k, v, _)| (k, v)).collect()
        })
        .unwrap_or_default();

    let columns = vec![
        StructuredTableColumn {
            key: "path".to_string(),
            label: "Property Path".to_string(),
            data_type: "string".to_string(),
            editable: false,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
        StructuredTableColumn {
            key: "value".to_string(),
            label: "Value".to_string(),
            data_type: "string".to_string(),
            editable: true,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
        StructuredTableColumn {
            key: "value_type".to_string(),
            label: "Type".to_string(),
            data_type: "string".to_string(),
            editable: false,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        },
    ];

    let total_rows = leaves.len();
    let mut rows = Vec::new();
    for (idx, (path, val, vtype)) in leaves.into_iter().take(MAX_RETURNED_ROWS).enumerate() {
        let mut cells = HashMap::new();
        cells.insert("path".to_string(), path.clone());
        cells.insert("value".to_string(), val.clone());
        cells.insert("value_type".to_string(), vtype);

        let mut baseline_cells = HashMap::new();
        if let Some(bval) = baseline_map.get(&path) {
            if bval != &val {
                baseline_cells.insert("value".to_string(), bval.clone());
            }
        }

        rows.push(StructuredTableRow {
            row_index: idx,
            row_key: path,
            cells,
            baseline_cells,
        });
    }

    Ok(StructuredTableDocument {
        file_path: file_path.to_string_lossy().to_string(),
        file_name: file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("data.json")
            .to_string(),
        format_family: "json_object_table".to_string(),
        schema_id: None,
        schema_label: "JSON Parameter Table".to_string(),
        primary_key_column: "path".to_string(),
        total_rows,
        truncated: total_rows > MAX_RETURNED_ROWS,
        supports_sparse_delta: true,
        columns,
        rows,
    })
}

fn parse_ini_table_document(file_path: &Path, text: &str) -> StructuredTableDocument {
    let mut section = "General".to_string();
    let mut rows = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() >= 2 {
            section = trimmed[1..trimmed.len() - 1].trim().to_string();
            continue;
        }
        if let Some(eq_pos) = trimmed.find('=') {
            let k = trimmed[..eq_pos].trim().to_string();
            let v = trimmed[eq_pos + 1..].trim().to_string();
            let row_key = format!("{}::{}", section, k);
            let mut cells = HashMap::new();
            cells.insert("section".to_string(), section.clone());
            cells.insert("key".to_string(), k);
            cells.insert("value".to_string(), v.clone());
            cells.insert("inferred_type".to_string(), infer_value_type(&v));
            rows.push(StructuredTableRow {
                row_index: rows.len(),
                row_key,
                cells,
                baseline_cells: HashMap::new(),
            });
            if rows.len() >= MAX_RETURNED_ROWS {
                break;
            }
        }
    }

    StructuredTableDocument {
        file_path: file_path.to_string_lossy().to_string(),
        file_name: file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("config.ini")
            .to_string(),
        format_family: "ini_table".to_string(),
        schema_id: None,
        schema_label: "Key-Value Configuration Table".to_string(),
        primary_key_column: "key".to_string(),
        total_rows: rows.len(),
        truncated: false,
        supports_sparse_delta: true,
        columns: vec![
            StructuredTableColumn {
                key: "section".to_string(),
                label: "Section".to_string(),
                data_type: "string".to_string(),
                editable: false,
                description: None,
                enum_options: vec![],
                min_value: None,
                max_value: None,
                foreign_key_hint: None,
            },
            StructuredTableColumn {
                key: "key".to_string(),
                label: "Key".to_string(),
                data_type: "string".to_string(),
                editable: false,
                description: None,
                enum_options: vec![],
                min_value: None,
                max_value: None,
                foreign_key_hint: None,
            },
            StructuredTableColumn {
                key: "value".to_string(),
                label: "Value".to_string(),
                data_type: "string".to_string(),
                editable: true,
                description: None,
                enum_options: vec![],
                min_value: None,
                max_value: None,
                foreign_key_hint: None,
            },
        ],
        rows,
    }
}

fn mutate_json_dot_path(root: &mut serde_json::Value, path: &str, new_raw: &str) {
    let coerce_scalar = |old: &serde_json::Value, raw: &str| -> serde_json::Value {
        match old {
            serde_json::Value::Bool(_) => {
                serde_json::Value::Bool(matches!(raw.trim().to_ascii_lowercase().as_str(), "true" | "1"))
            }
            serde_json::Value::Number(_) => {
                if let Ok(i) = raw.trim().parse::<i64>() {
                    serde_json::Value::Number(i.into())
                } else if let Ok(f) = raw.trim().parse::<f64>() {
                    serde_json::Number::from_f64(f)
                        .map(serde_json::Value::Number)
                        .unwrap_or_else(|| serde_json::Value::String(raw.to_string()))
                } else {
                    serde_json::Value::String(raw.to_string())
                }
            }
            serde_json::Value::Array(_) => {
                serde_json::from_str(raw).unwrap_or_else(|_| serde_json::Value::String(raw.to_string()))
            }
            _ => serde_json::Value::String(raw.to_string()),
        }
    };

    let mut cur = root;
    let segments: Vec<&str> = path.split('.').collect();
    for (idx, seg) in segments.iter().enumerate() {
        let is_last = idx + 1 == segments.len();
        if let Some(bracket_pos) = seg.find('[') {
            let key_part = &seg[..bracket_pos];
            let idx_part = seg[bracket_pos + 1..].trim_end_matches(']');
            let arr_idx = idx_part.parse::<usize>().unwrap_or(0);
            if !key_part.is_empty() {
                let Some(next_obj) = cur.get_mut(key_part) else {
                    return;
                };
                cur = next_obj;
            }
            let Some(elem) = cur.get_mut(arr_idx) else {
                return;
            };
            if is_last {
                *elem = coerce_scalar(elem, new_raw);
                return;
            }
            cur = elem;
        } else {
            let Some(next_val) = cur.get_mut(*seg) else {
                return;
            };
            if is_last {
                *next_val = coerce_scalar(next_val, new_raw);
                return;
            }
            cur = next_val;
        }
    }
}

fn escape_xml_value(raw: &str, is_attr: bool) -> String {
    let mut out = raw
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    if is_attr {
        out = out.replace('"', "&quot;");
    }
    out
}

fn has_ini_key_value_lines(text: &str) -> bool {
    text.lines().any(|line| {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(';') || trimmed.starts_with('#') || trimmed.starts_with("//") {
            return false;
        }
        if let Some(eq) = trimmed.find('=') {
            let lhs = trimmed[..eq].trim();
            !lhs.is_empty()
                && !lhs.contains('(')
                && !lhs.contains(')')
                && !lhs.starts_with("def ")
                && !lhs.starts_with("let ")
                && !lhs.starts_with("const ")
                && !lhs.starts_with("local ")
                && !trimmed[eq..].starts_with("==")
        } else {
            false
        }
    })
}

fn split_delimited_line(line: &str, delim: char) -> Vec<String> {
    let mut cells = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            if in_quotes && chars.peek() == Some(&'"') {
                cur.push('"');
                let _ = chars.next();
            } else {
                in_quotes = !in_quotes;
            }
        } else if c == delim && !in_quotes {
            cells.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    cells.push(cur.trim().to_string());
    cells
}

fn parse_delimited_table_document(file_path: &Path, text: &str, delim: char) -> Result<StructuredTableDocument, String> {
    let mut non_empty_lines = text
        .lines()
        .map(|l| l.trim_end_matches('\r'))
        .filter(|l| !l.trim().is_empty());
    let header_line = non_empty_lines
        .next()
        .ok_or_else(|| "Delimited spreadsheet file is empty.".to_string())?;
    let headers = split_delimited_line(header_line, delim);
    if headers.is_empty() {
        return Err("Delimited spreadsheet has no header columns.".to_string());
    }
    let columns: Vec<StructuredTableColumn> = headers
        .iter()
        .enumerate()
        .map(|(i, h)| StructuredTableColumn {
            key: if h.is_empty() { format!("col_{}", i) } else { h.clone() },
            label: if h.is_empty() { format!("Column {}", i + 1) } else { h.clone() },
            data_type: "string".to_string(),
            editable: true,
            description: None,
            enum_options: vec![],
            min_value: None,
            max_value: None,
            foreign_key_hint: None,
        })
        .collect();
    let pk_col = columns[0].key.clone();
    let mut rows = Vec::new();
    let mut total_rows = 0usize;
    for line in non_empty_lines {
        let vals = split_delimited_line(line, delim);
        if rows.len() < MAX_RETURNED_ROWS {
            let mut cells = HashMap::new();
            for (col_idx, col) in columns.iter().enumerate() {
                cells.insert(
                    col.key.clone(),
                    vals.get(col_idx).cloned().unwrap_or_default(),
                );
            }
            let rk = cells
                .get(&pk_col)
                .cloned()
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("row_{}", total_rows));
            rows.push(StructuredTableRow {
                row_index: total_rows,
                row_key: rk,
                cells,
                baseline_cells: HashMap::new(),
            });
        }
        total_rows += 1;
    }

    Ok(StructuredTableDocument {
        file_path: file_path.to_string_lossy().to_string(),
        file_name: file_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("table.csv")
            .to_string(),
        format_family: "delimited_table".to_string(),
        schema_id: None,
        schema_label: if delim == '\t' {
            "TSV Spreadsheet Table".to_string()
        } else {
            "CSV Spreadsheet Table".to_string()
        },
        primary_key_column: pk_col,
        total_rows,
        truncated: total_rows > MAX_RETURNED_ROWS,
        supports_sparse_delta: true,
        columns,
        rows,
    })
}

pub(crate) fn inspect_structured_table_sync(
    vault_path: &str,
    file_path: &str,
    struct_override: &Option<SchemaTableStructDescriptor>,
    baseline_file_path: Option<&str>,
    schema: &Option<GameSchema>,
) -> Result<StructuredTableDocument, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let target = ensure_strict_descendant_of_roots(Path::new(file_path.trim()), &allowed)?;
    let meta = fs::metadata(&target).map_err(|e| format!("Failed reading file metadata: {}", e))?;
    if meta.len() > MAX_TABLE_FILE_BYTES {
        return Err("Structured table exceeds 16 MiB studio inspection cap.".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| format!("Failed reading table file: {}", e))?;

    let baseline_bytes: Option<Vec<u8>> = baseline_file_path
        .filter(|s| !s.trim().is_empty())
        .and_then(|bp| ensure_strict_descendant_of_roots(Path::new(bp.trim()), &allowed).ok())
        .and_then(|bp| fs::read(bp).ok());

    if let Some(bin_desc) =
        find_matching_binary_struct_descriptor(&target, &bytes, struct_override, schema)
    {
        return Ok(parse_binary_table_document(
            &target,
            &bytes,
            baseline_bytes.as_deref(),
            &bin_desc,
        ));
    }

    let ext_low = target
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    if let Ok(text) = std::str::from_utf8(&bytes) {
        let base_txt = baseline_bytes
            .as_deref()
            .and_then(|b| std::str::from_utf8(b).ok());
        let trimmed = text.trim_start_matches('\u{feff}').trim_start();
        if ext_low == "xml" || trimmed.starts_with('<') {
            return parse_xml_tuning_document(&target, text, base_txt);
        }
        if ext_low == "json" || trimmed.starts_with('{') || trimmed.starts_with('[') {
            return parse_json_table_document(&target, text, base_txt);
        }
        if ext_low == "csv" {
            return parse_delimited_table_document(&target, text, ',');
        }
        if ext_low == "tsv" {
            return parse_delimited_table_document(&target, text, '\t');
        }
        let is_code_or_prose_ext = matches!(
            ext_low.as_str(),
            "py" | "lua" | "js" | "mjs" | "cjs" | "ts" | "tsx" | "cs" | "rs" | "txt" | "md"
        );
        if matches!(ext_low.as_str(), "ini" | "cfg" | "conf" | "properties" | "toml")
            || (!is_code_or_prose_ext && has_ini_key_value_lines(trimmed))
        {
            return Ok(parse_ini_table_document(&target, text));
        }
        return Err(
            "This file contains plain text or script code rather than a structured table. Click Edit Code to open it in the Studio IDE.".to_string(),
        );
    }

    // Binary fallback 16-byte record inspector (only for genuine non-UTF-8 binary files)
    let fallback_desc = synthesize_fallback_binary_16b_descriptor();
    Ok(parse_binary_table_document(
        &target,
        &bytes,
        baseline_bytes.as_deref(),
        &fallback_desc,
    ))
}

pub(crate) fn save_structured_table_edits_sync(
    vault_path: &str,
    file_path: &str,
    edits: &[StructuredTableCellEdit],
    struct_override: &Option<SchemaTableStructDescriptor>,
    export_sparse_delta: bool,
    schema: &Option<GameSchema>,
) -> Result<StructuredTableSaveResult, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let target = ensure_strict_descendant_of_roots(Path::new(file_path.trim()), &allowed)?;
    let mut bytes = fs::read(&target).map_err(|e| format!("Failed reading target table: {}", e))?;

    let mut delta_entries: Vec<SparseTableRowDeltaEntry> = Vec::new();
    let mut applied = 0usize;

    let bin_desc_opt =
        find_matching_binary_struct_descriptor(&target, &bytes, struct_override, schema).or_else(
            || {
                if std::str::from_utf8(&bytes).is_err() {
                    Some(synthesize_fallback_binary_16b_descriptor())
                } else {
                    None
                }
            },
        );

    if let Some(desc) = bin_desc_opt {
        let be = desc
            .endian
            .as_deref()
            .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
            .unwrap_or(false);
        let stride = (desc.row_stride as usize).max(1);
        let mut rows_start = desc.header_size.unwrap_or(0) as usize;
        if let Some(off_pos) = desc.row_offset_pos {
            let pos = off_pos as usize;
            if pos + 4 <= bytes.len() {
                let dyn_off = read_u32_end(&bytes, pos, be) as usize;
                if dyn_off <= bytes.len() {
                    rows_start = dyn_off;
                }
            }
        }
        let mut field_lookup: HashMap<String, (String, usize, usize)> = HashMap::new();
        let mut running_off = 0usize;
        for f in &desc.fields {
            let f_off = f.offset.map(|v| v as usize).unwrap_or(running_off);
            let f_len = field_byte_width(f);
            running_off = f_off + f_len;
            field_lookup.insert(f.name.clone(), (f.field_type.clone(), f_off, f_len));
        }

        for ed in edits {
            let Some((f_type, f_off, f_len)) = field_lookup.get(&ed.column_key) else {
                continue;
            };
            let abs_off = rows_start + ed.row_index * stride + *f_off;
            if abs_off + *f_len > bytes.len() {
                continue;
            }
            let prev = decode_binary_field_cell(&bytes[rows_start + ed.row_index * stride..rows_start + (ed.row_index + 1) * stride], *f_off, *f_len, f_type, be);
            encode_binary_field_cell(&mut bytes[abs_off..abs_off + *f_len], f_type, &ed.new_value, be)?;
            delta_entries.push(SparseTableRowDeltaEntry {
                row_key: ed.row_key.clone(),
                column_key: ed.column_key.clone(),
                previous_value: Some(prev),
                new_value: ed.new_value.clone(),
            });
            applied += 1;
        }
        atomic_write_bytes(&target, &bytes)?;
    } else {
        let text = String::from_utf8(bytes)
            .map_err(|_| "Table is not valid UTF-8 and no binary struct descriptor matched.".to_string())?;
        let ext_low = target
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        let trimmed = text.trim_start_matches('\u{feff}').trim_start();

        if ext_low == "xml" || trimmed.starts_with('<') {
            let slots = collect_xml_editable_slots(&text)?;
            let mut replacements: Vec<(std::ops::Range<usize>, String, String, String)> = Vec::new();
            for ed in edits {
                if ed.column_key != "value" {
                    continue;
                }
                if let Some(slot) = slots.iter().find(|s| s.row_key == ed.row_key) {
                    let is_attr = !slot.row_key.ends_with("#text");
                    replacements.push((
                        slot.byte_range.clone(),
                        escape_xml_value(&ed.new_value, is_attr),
                        ed.row_key.clone(),
                        slot.current_value.clone(),
                    ));
                }
            }
            replacements.sort_by(|a, b| b.0.start.cmp(&a.0.start));
            let mut updated_xml = text.clone();
            for (range, escaped_new, rk, prev) in replacements {
                if range.end <= updated_xml.len() {
                    updated_xml.replace_range(range, &escaped_new);
                    delta_entries.push(SparseTableRowDeltaEntry {
                        row_key: rk,
                        column_key: "value".to_string(),
                        previous_value: Some(prev),
                        new_value: escaped_new,
                    });
                    applied += 1;
                }
            }
            atomic_write_bytes(&target, updated_xml.as_bytes())?;
        } else if ext_low == "json" || trimmed.starts_with('{') || trimmed.starts_with('[') {
            let mut val: serde_json::Value =
                serde_json::from_str(&text).map_err(|e| format!("Invalid JSON: {}", e))?;
            if let serde_json::Value::Array(ref mut arr) = val {
                if arr.iter().all(|v| v.is_object()) {
                    for ed in edits {
                        if let Some(serde_json::Value::Object(ref mut obj)) = arr.get_mut(ed.row_index) {
                            let prev = obj.get(&ed.column_key).map(|v| v.to_string());
                            let coerced = match obj.get(&ed.column_key) {
                                Some(serde_json::Value::Number(_)) => ed
                                    .new_value
                                    .trim()
                                    .parse::<i64>()
                                    .map(|i| serde_json::Value::Number(i.into()))
                                    .or_else(|_| {
                                        ed.new_value
                                            .trim()
                                            .parse::<f64>()
                                            .ok()
                                            .and_then(serde_json::Number::from_f64)
                                            .map(serde_json::Value::Number)
                                            .ok_or(())
                                    })
                                    .unwrap_or_else(|_| serde_json::Value::String(ed.new_value.clone())),
                                Some(serde_json::Value::Bool(_)) => serde_json::Value::Bool(
                                    matches!(ed.new_value.trim().to_ascii_lowercase().as_str(), "true" | "1"),
                                ),
                                _ => serde_json::Value::String(ed.new_value.clone()),
                            };
                            obj.insert(ed.column_key.clone(), coerced);
                            delta_entries.push(SparseTableRowDeltaEntry {
                                row_key: ed.row_key.clone(),
                                column_key: ed.column_key.clone(),
                                previous_value: prev,
                                new_value: ed.new_value.clone(),
                            });
                            applied += 1;
                        }
                    }
                } else {
                    for ed in edits {
                        mutate_json_dot_path(&mut val, &ed.row_key, &ed.new_value);
                        applied += 1;
                    }
                }
            } else {
                for ed in edits {
                    if ed.column_key == "value" {
                        mutate_json_dot_path(&mut val, &ed.row_key, &ed.new_value);
                        delta_entries.push(SparseTableRowDeltaEntry {
                            row_key: ed.row_key.clone(),
                            column_key: "value".to_string(),
                            previous_value: None,
                            new_value: ed.new_value.clone(),
                        });
                        applied += 1;
                    }
                }
            }
            let out_json = serde_json::to_string_pretty(&val).map_err(|e| e.to_string())?;
            atomic_write_bytes(&target, format!("{}\n", out_json).as_bytes())?;
        } else if ext_low == "csv" || ext_low == "tsv" {
            let delim = if ext_low == "tsv" { '\t' } else { ',' };
            let mut lines_iter = text
                .lines()
                .map(|l| l.trim_end_matches('\r'))
                .filter(|l| !l.trim().is_empty());
            if let Some(header_line) = lines_iter.next() {
                let headers = split_delimited_line(header_line, delim);
                let col_keys: Vec<String> = headers
                    .iter()
                    .enumerate()
                    .map(|(i, h)| if h.is_empty() { format!("col_{}", i) } else { h.clone() })
                    .collect();
                let mut rows_grid: Vec<Vec<String>> = lines_iter
                    .map(|l| split_delimited_line(l, delim))
                    .collect();
                for ed in edits {
                    let Some(col_idx) = col_keys.iter().position(|k| k == &ed.column_key) else {
                        continue;
                    };
                    if let Some(row_cells) = rows_grid.get_mut(ed.row_index) {
                        while row_cells.len() <= col_idx {
                            row_cells.push(String::new());
                        }
                        let prev = row_cells[col_idx].clone();
                        row_cells[col_idx] = ed.new_value.clone();
                        delta_entries.push(SparseTableRowDeltaEntry {
                            row_key: ed.row_key.clone(),
                            column_key: ed.column_key.clone(),
                            previous_value: Some(prev),
                            new_value: ed.new_value.clone(),
                        });
                        applied += 1;
                    }
                }
                let quote_cell = |cell: &str| -> String {
                    if cell.contains(delim) || cell.contains('"') || cell.contains('\n') {
                        format!("\"{}\"", cell.replace('"', "\"\""))
                    } else {
                        cell.to_string()
                    }
                };
                let mut out_lines = Vec::with_capacity(rows_grid.len() + 1);
                out_lines.push(headers.iter().map(|h| quote_cell(h)).collect::<Vec<_>>().join(&delim.to_string()));
                for r in rows_grid {
                    out_lines.push(r.iter().map(|c| quote_cell(c)).collect::<Vec<_>>().join(&delim.to_string()));
                }
                atomic_write_bytes(&target, format!("{}\n", out_lines.join("\n")).as_bytes())?;
            }
        } else {
            let edit_map: HashMap<String, String> = edits
                .iter()
                .filter(|e| e.column_key == "value")
                .map(|e| (e.row_key.clone(), e.new_value.clone()))
                .collect();
            let mut section = "General".to_string();
            let mut out_lines = Vec::new();
            for line in text.lines() {
                let tline = line.trim();
                if tline.starts_with('[') && tline.ends_with(']') && tline.len() >= 2 {
                    section = tline[1..tline.len() - 1].trim().to_string();
                    out_lines.push(line.to_string());
                    continue;
                }
                if !tline.starts_with(';') && !tline.starts_with('#') {
                    if let Some(eq) = line.find('=') {
                        let k = line[..eq].trim();
                        let rk = format!("{}::{}", section, k);
                        if let Some(new_v) = edit_map.get(&rk) {
                            let prev = line[eq + 1..].trim().to_string();
                            out_lines.push(format!("{} = {}", k, new_v));
                            delta_entries.push(SparseTableRowDeltaEntry {
                                row_key: rk,
                                column_key: "value".to_string(),
                                previous_value: Some(prev),
                                new_value: new_v.clone(),
                            });
                            applied += 1;
                            continue;
                        }
                    }
                }
                out_lines.push(line.to_string());
            }
            atomic_write_bytes(&target, format!("{}\n", out_lines.join("\n")).as_bytes())?;
        }
    }

    let mut sparse_delta_path = None;
    if export_sparse_delta && !delta_entries.is_empty() {
        let delta_file = PathBuf::from(format!("{}.sanctuary.table-delta.json", target.display()));
        let payload = serde_json::json!({
            "schema_version": 1,
            "target_file": target.file_name().and_then(|n| n.to_str()).unwrap_or(""),
            "generated_at": Utc::now().to_rfc3339(),
            "row_deltas": delta_entries,
        });
        if let Ok(pretty) = serde_json::to_string_pretty(&payload) {
            let _ = atomic_write_bytes(&delta_file, pretty.as_bytes());
            sparse_delta_path = Some(delta_file.to_string_lossy().to_string());
        }
    }

    Ok(StructuredTableSaveResult {
        saved_file_path: target.to_string_lossy().to_string(),
        applied_edit_count: applied,
        sparse_delta_path,
    })
}

#[tauri::command]
pub async fn inspect_structured_table_file(
    vault_path: String,
    file_path: String,
    struct_schema_override: Option<SchemaTableStructDescriptor>,
    baseline_file_path: Option<String>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<StructuredTableDocument, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        inspect_structured_table_sync(
            &vault_path,
            &file_path,
            &struct_schema_override,
            baseline_file_path.as_deref(),
            &schema,
        )
    })
    .await
    .map_err(|e| format!("Table inspection join error: {}", e))?
}

#[tauri::command]
pub async fn save_structured_table_edits(
    vault_path: String,
    file_path: String,
    edits: Vec<StructuredTableCellEdit>,
    struct_schema_override: Option<SchemaTableStructDescriptor>,
    export_sparse_delta: bool,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<StructuredTableSaveResult, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        save_structured_table_edits_sync(
            &vault_path,
            &file_path,
            &edits,
            &struct_schema_override,
            export_sparse_delta,
            &schema,
        )
    })
    .await
    .map_err(|e| format!("Table save join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn binary_struct_and_xml_tuning_tables_roundtrip_in_place_with_sparse_deltas() {
        let root = std::env::temp_dir().join(format!(
            "sanctuary_table_studio_test_{}",
            uuid::Uuid::new_v4()
        ));
        let sandbox_proj = root.join("Dev").join("Sandbox").join("BalancePatch");
        fs::create_dir_all(&sandbox_proj).unwrap();

        // 1. Fixed-stride binary struct table (header 8 bytes + 2 rows of 24 bytes each)
        let bin_path = sandbox_proj.join("weapons.tbl");
        let mut raw_bin = Vec::new();
        raw_bin.extend_from_slice(b"STBL");
        raw_bin.extend_from_slice(&2u32.to_le_bytes()); // row_count at offset 4
        // Row 0: id=101u32, damage=25.5f32, name="IronBlade\0..." (12 bytes), reserved_pad=0xCAFEBABEu32
        raw_bin.extend_from_slice(&101u32.to_le_bytes());
        raw_bin.extend_from_slice(&25.5f32.to_le_bytes());
        let mut n0 = [0u8; 12];
        n0[..9].copy_from_slice(b"IronBlade");
        raw_bin.extend_from_slice(&n0);
        raw_bin.extend_from_slice(&0xCAFE_BABEu32.to_le_bytes());
        // Row 1: id=202u32, damage=60.0f32, name="StarLance\0...", reserved_pad=0x12345678u32
        raw_bin.extend_from_slice(&202u32.to_le_bytes());
        raw_bin.extend_from_slice(&60.0f32.to_le_bytes());
        let mut n1 = [0u8; 12];
        n1[..9].copy_from_slice(b"StarLance");
        raw_bin.extend_from_slice(&n1);
        raw_bin.extend_from_slice(&0x1234_5678u32.to_le_bytes());
        fs::write(&bin_path, &raw_bin).unwrap();

        let desc = SchemaTableStructDescriptor {
            id: "weapon_table".to_string(),
            label: "Weapon Stats Binary Table".to_string(),
            extensions: vec![".tbl".to_string()],
            magic_bytes: Some("STBL".to_string()),
            endian: Some("le".to_string()),
            header_size: Some(8),
            row_count_offset: Some(4),
            row_offset_pos: None,
            row_stride: 24,
            primary_key_field: Some("id".to_string()),
            supports_sparse_row_delta: Some(true),
            fields: vec![
                SchemaBinaryFieldDef {
                    name: "id".to_string(),
                    field_type: "u32".to_string(),
                    offset: Some(0),
                    byte_len: Some(4),
                    ..Default::default()
                },
                SchemaBinaryFieldDef {
                    name: "damage".to_string(),
                    field_type: "f32".to_string(),
                    offset: Some(4),
                    byte_len: Some(4),
                    ..Default::default()
                },
                SchemaBinaryFieldDef {
                    name: "title".to_string(),
                    field_type: "fixed_utf8".to_string(),
                    offset: Some(8),
                    byte_len: Some(12),
                    ..Default::default()
                },
            ],
        };

        let doc = inspect_structured_table_sync(
            &root.to_string_lossy(),
            &bin_path.to_string_lossy(),
            &Some(desc.clone()),
            None,
            &None,
        )
        .expect("inspect binary table");
        assert_eq!(doc.total_rows, 2);
        assert_eq!(doc.rows[0].cells.get("title").unwrap(), "IronBlade");
        assert_eq!(doc.rows[1].cells.get("damage").unwrap(), "60");

        // Edit Row 1 damage -> 88.25 and verify unknown trailing padding 0x12345678 is 100% preserved!
        let save_res = save_structured_table_edits_sync(
            &root.to_string_lossy(),
            &bin_path.to_string_lossy(),
            &[StructuredTableCellEdit {
                row_index: 1,
                row_key: "202".to_string(),
                column_key: "damage".to_string(),
                new_value: "88.25".to_string(),
            }],
            &Some(desc.clone()),
            true,
            &None,
        )
        .expect("save binary table edit");
        assert_eq!(save_res.applied_edit_count, 1);
        assert!(save_res.sparse_delta_path.is_some());

        let updated_bytes = fs::read(&bin_path).unwrap();
        assert_eq!(
            u32::from_le_bytes(updated_bytes[52..56].try_into().unwrap()),
            0x1234_5678
        );
        let re_doc = inspect_structured_table_sync(
            &root.to_string_lossy(),
            &bin_path.to_string_lossy(),
            &Some(desc),
            None,
            &None,
        )
        .unwrap();
        assert_eq!(re_doc.rows[1].cells.get("damage").unwrap(), "88.25");

        // 2. XML tuning lossless span edit test
        let xml_path = sandbox_proj.join("item_tuning.xml");
        fs::write(
            &xml_path,
            b"<?xml version=\"1.0\"?>\n<!-- Creator comment preserved -->\n<I c=\"Object\" n=\"Custom_Lamp\"><V n=\"price\">150</V></I>\n",
        )
        .unwrap();
        let xml_doc = inspect_structured_table_sync(
            &root.to_string_lossy(),
            &xml_path.to_string_lossy(),
            &None,
            None,
            &None,
        )
        .expect("inspect xml table");
        let price_row = xml_doc
            .rows
            .iter()
            .find(|r| r.row_key.ends_with("V[price]#text"))
            .expect("find price row");
        assert_eq!(price_row.cells.get("value").unwrap(), "150");

        save_structured_table_edits_sync(
            &root.to_string_lossy(),
            &xml_path.to_string_lossy(),
            &[StructuredTableCellEdit {
                row_index: price_row.row_index,
                row_key: price_row.row_key.clone(),
                column_key: "value".to_string(),
                new_value: "425".to_string(),
            }],
            &None,
            false,
            &None,
        )
        .expect("save xml edit");
        let saved_xml = fs::read_to_string(&xml_path).unwrap();
        assert!(saved_xml.contains("<!-- Creator comment preserved -->"));
        assert!(saved_xml.contains("<V n=\"price\">425</V>"));

        let _ = fs::remove_dir_all(&root);
    }
}
