use super::hash_and_recipes::{
    fnv1_32_ascii_lower, fnv1_64_ascii_lower, resolve_dev_sandbox_root,
    sanitize_sandbox_folder_slug, SandboxProjectCoachState, SANCTUARY_RECIPE_STATE_FILE,
};
use crate::schema::{GameSchema, SchemaConflictAnalyzer, SchemaContainerAuthoringCodec};
use crate::utils::{
    atomic_write_bytes, ensure_strict_descendant_of_roots, is_safe_vault_or_workspace_root,
};
use chrono::Utc;
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::{self, File};
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const SANCTUARY_CONTAINER_PROJECT_FILE: &str = ".sanctuary.container-project.json";
const MAX_PREVIEW_DECOMPRESS_BYTES: usize = 8 * 1024 * 1024;
const MAX_NESTED_CONTAINER_BYTES: usize = 64 * 1024 * 1024;
const MAX_VIRTUAL_ENTRIES: usize = 16_384;
const MAX_CLONED_GRAPH_ENTRIES: usize = 64;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VirtualContainerDescriptor {
    pub container_path: String,
    pub display_name: String,
    pub relative_hint: String,
    pub source_lane: String, // "vanilla" | "sandbox"
    pub extension: String,
    pub size_bytes: u64,
    pub codec_family: String,
    pub writable_compile_supported: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VirtualContainerEntry {
    pub entry_id: String,
    pub display_key: String,
    #[serde(rename = "inferred_label", alias = "label")]
    pub label: String,
    pub asset_kind: String, // "xml_or_text" | "json" | "image" | "audio" | "nested_container" | "binary_table" | "internal_index" | "toc_key"
    pub compressed_size: u64,
    pub uncompressed_size: u64,
    pub compression: String,
    pub is_nested_container: bool,
    pub nested_virtual_path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct VirtualEntryPreview {
    pub entry_id: String,
    pub display_key: String,
    #[serde(rename = "inferred_label", alias = "label")]
    pub label: String,
    pub asset_kind: String,
    pub size_bytes: usize,
    pub text_preview: Option<String>,
    pub image_data_url: Option<String>,
    pub hex_preview: String,
    pub referenced_keys: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ContainerWorkspaceEntryMapping {
    pub entry_id: String,
    pub original_entry_id: String,
    pub workspace_rel_file: String,
    pub label: String,
    pub asset_kind: String,
    pub compress_on_build: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SandboxContainerProjectManifest {
    pub schema_version: u32,
    pub project_name: String,
    pub clone_mode: String, // "standalone_clone" | "vanilla_override"
    pub source_container: String,
    pub output_filename: String,
    pub codec: SchemaContainerAuthoringCodec,
    pub entries: Vec<ContainerWorkspaceEntryMapping>,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct CloneAndCompileResult {
    pub project_folder: String,
    pub project_dir: String,
    pub compiled_output_path: String,
    pub cloned_entry_count: usize,
    pub dependency_linked_count: usize,
    pub workspace_files: Vec<String>,
}

#[derive(Debug, Clone)]
struct ParsedBinaryChunkRow {
    key_hex: String,
    data_offset: u64,
    stored_size: u64,
    uncompressed_size: u64,
    compression_code: u16,
}

fn parse_magic_bytes_spec(spec: &str) -> Vec<u8> {
    let first = spec.split('|').next().unwrap_or("").trim();
    if let Some(hex_raw) = first
        .strip_prefix("hex:")
        .or_else(|| first.strip_prefix("0x"))
        .or_else(|| first.strip_prefix("0X"))
    {
        let clean: String = hex_raw.chars().filter(|c| c.is_ascii_hexdigit()).collect();
        return hex::decode(clean).unwrap_or_default();
    }
    if let Some(ascii_raw) = first.strip_prefix("ascii:") {
        return ascii_raw.as_bytes().to_vec();
    }
    first.as_bytes().to_vec()
}

fn read_u16_e(b: &[u8], be: bool) -> u16 {
    if be {
        u16::from_be_bytes([b[0], b[1]])
    } else {
        u16::from_le_bytes([b[0], b[1]])
    }
}

fn read_u32_e(b: &[u8], be: bool) -> u32 {
    if be {
        u32::from_be_bytes([b[0], b[1], b[2], b[3]])
    } else {
        u32::from_le_bytes([b[0], b[1], b[2], b[3]])
    }
}

fn read_u64_e(b: &[u8], be: bool) -> u64 {
    if be {
        u64::from_be_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
    } else {
        u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
    }
}

fn write_u32_e(dst: &mut [u8], val: u32, be: bool) {
    let bytes = if be {
        val.to_be_bytes()
    } else {
        val.to_le_bytes()
    };
    dst[..4].copy_from_slice(&bytes);
}

fn encode_b64_std(bytes: &[u8]) -> String {
    const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64[(n >> 18) & 63] as char);
        out.push(B64[(n >> 12) & 63] as char);
        out.push(if chunk.len() > 1 { B64[(n >> 6) & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { B64[n & 63] as char } else { '=' });
    }
    out
}

fn format_hex_dump_preview(bytes: &[u8], max_bytes: usize) -> String {
    let slice = &bytes[..bytes.len().min(max_bytes)];
    let mut lines = Vec::new();
    for (row_idx, chunk) in slice.chunks(16).enumerate() {
        let offset = row_idx * 16;
        let hex_cols: Vec<String> = (0..16)
            .map(|i| {
                if i < chunk.len() {
                    format!("{:02x}", chunk[i])
                } else {
                    "  ".to_string()
                }
            })
            .collect();
        let ascii: String = chunk
            .iter()
            .map(|&b| {
                if (0x20..=0x7E).contains(&b) {
                    b as char
                } else {
                    '.'
                }
            })
            .collect();
        lines.push(format!("{:04x}  {}  |{}|", offset, hex_cols.join(" "), ascii));
    }
    lines.join("\n")
}

fn format_segmented_hex_key(key_hex: &str) -> String {
    if key_hex.len() >= 16 && key_hex.len() % 8 == 0 {
        let parts: Vec<&str> = key_hex
            .as_bytes()
            .chunks(8)
            .filter_map(|c| std::str::from_utf8(c).ok())
            .collect();
        if parts.len() == 4 {
            // Merge trailing two 32-bit slots as 64-bit instance hex for readability
            return format!("{}:{}:{}{}", parts[0], parts[1], parts[2], parts[3]);
        }
        return parts.join(":");
    }
    key_hex.to_string()
}

/// Derives an effective `SchemaContainerAuthoringCodec` for `ext_lower` (with leading dot) or
/// header bytes from `GameSchema.authoring_codecs`, `GameSchema.conflict_analyzers`, or `PK\x03\x04`.
pub(crate) fn resolve_codec_for_file(
    ext_lower: &str,
    head_bytes: &[u8],
    schema: &Option<GameSchema>,
) -> SchemaContainerAuthoringCodec {
    if head_bytes.starts_with(b"PK\x03\x04") {
        return SchemaContainerAuthoringCodec {
            id: "zip_container".to_string(),
            label: Some("ZIP Container".to_string()),
            extensions: vec![ext_lower.to_string()],
            codec_family: "zip_container".to_string(),
            compression_codec: Some("deflate".to_string()),
            ..Default::default()
        };
    }

    if let Some(ref gs) = schema {
        if let Some(ref codecs) = gs.authoring_codecs {
            for c in codecs {
                let ext_matches = c.extensions.is_empty()
                    || c.extensions.iter().any(|e| {
                        let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                        norm == ext_lower
                    });
                if ext_matches {
                    if let Some(ref m) = c.magic_bytes {
                        let expected = parse_magic_bytes_spec(m);
                        if !expected.is_empty() && !head_bytes.starts_with(&expected) {
                            continue;
                        }
                    }
                    return c.clone();
                }
            }
        }

        if let Some(ref analyzers) = gs.conflict_analyzers {
            for a in analyzers {
                let ext_matches = a.extensions.is_empty()
                    || a.extensions.iter().any(|e| {
                        let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                        norm == ext_lower
                    });
                if !ext_matches {
                    continue;
                }
                let atype = a.analyzer_type.trim().to_ascii_lowercase();
                if matches!(atype.as_str(), "binary_chunk_index" | "binary_index_table") {
                    if let Some(ref m) = a.magic_bytes {
                        let expected = parse_magic_bytes_spec(m);
                        if !expected.is_empty() && !head_bytes.starts_with(&expected) {
                            continue;
                        }
                    }
                    let idx_off_pos = a.index_offset_pos.unwrap_or(64);
                    let default_hdr_size = (idx_off_pos + 32).max(96);
                    return SchemaContainerAuthoringCodec {
                        id: a.id.clone(),
                        label: Some(a.id.clone()),
                        extensions: a.extensions.clone(),
                        codec_family: "binary_chunk_index".to_string(),
                        magic_bytes: a.magic_bytes.clone(),
                        format_major_version: Some(2),
                        format_minor_version: Some(1),
                        header_size: Some(default_hdr_size),
                        header_offset: a.header_offset,
                        index_count_offset: a.index_count_offset,
                        index_offset_pos: a.index_offset_pos,
                        index_size_offset: a.index_count_offset.map(|c| c + 8),
                        entry_size: a.entry_size,
                        key_size: a.key_size,
                        endian: a.endian.clone(),
                        bitmask_constant_header: a.bitmask_constant_header,
                        compression_codec: Some("zlib".to_string()),
                        hash_algorithm: Some("fnv64_high_bit".to_string()),
                    };
                }
                if atype == "archive_member" {
                    return SchemaContainerAuthoringCodec {
                        id: a.id.clone(),
                        label: Some(a.id.clone()),
                        extensions: a.extensions.clone(),
                        codec_family: "zip_container".to_string(),
                        compression_codec: Some("deflate".to_string()),
                        ..Default::default()
                    };
                }
            }
        }
    }

    SchemaContainerAuthoringCodec {
        id: "toc_readonly".to_string(),
        label: Some("Archive TOC".to_string()),
        extensions: vec![ext_lower.to_string()],
        codec_family: "toc_readonly".to_string(),
        ..Default::default()
    }
}

fn decompress_chunk_bytes(
    raw_slice: &[u8],
    uncompressed_hint: usize,
    comp_code: u16,
) -> (Vec<u8>, &'static str) {
    let max_out = MAX_PREVIEW_DECOMPRESS_BYTES;
    if raw_slice.is_empty() {
        return (Vec::new(), "none");
    }

    // Zlib stream (0x5A42 marker or standard 0x78 zlib header)
    if comp_code == 0x5A42
        || (raw_slice.len() >= 2
            && raw_slice[0] == 0x78
            && matches!(raw_slice[1], 0x01 | 0x5E | 0x9C | 0xDA))
    {
        let mut dec = ZlibDecoder::new(raw_slice).take(max_out as u64);
        let mut out = Vec::with_capacity(uncompressed_hint.min(max_out));
        if dec.read_to_end(&mut out).is_ok() && !out.is_empty() {
            return (out, "zlib");
        }
    }

    // Zstandard frame magic (0xFD2FB528 LE -> 28 B5 2F FD)
    if raw_slice.len() >= 4 && raw_slice[0..4] == [0x28, 0xB5, 0x2F, 0xFD] {
        let mut out = Vec::new();
        if let Ok(dec) = zstd::stream::read::Decoder::new(raw_slice) {
            if dec.take(max_out as u64).read_to_end(&mut out).is_ok() && !out.is_empty() {
                return (out, "zstd");
            }
        }
    }

    // LZ4 raw block when uncompressed_hint > raw_slice.len()
    if comp_code != 0 && uncompressed_hint > raw_slice.len() && uncompressed_hint <= max_out {
        if let Ok(out) = lz4_flex::block::decompress(raw_slice, uncompressed_hint) {
            if !out.is_empty() {
                return (out, "lz4");
            }
        }
    }

    (
        raw_slice[..raw_slice.len().min(max_out)].to_vec(),
        "none",
    )
}

fn describe_dds_header_quick(bytes: &[u8]) -> Option<String> {
    if bytes.len() < 92 || !bytes.starts_with(b"DDS ") {
        return None;
    }
    let height = u32::from_le_bytes(bytes[12..16].try_into().ok()?);
    let width = u32::from_le_bytes(bytes[16..20].try_into().ok()?);
    if width == 0 || height == 0 || width > 16384 || height > 16384 {
        return None;
    }
    let pf_flags = u32::from_le_bytes(bytes[80..84].try_into().ok()?);
    let fourcc = &bytes[84..88];
    let fmt = if (pf_flags & 0x04) != 0 {
        let s = String::from_utf8_lossy(fourcc).trim().to_string();
        if s.is_empty() { "DDS".to_string() } else { s }
    } else {
        "RGBA".to_string()
    };
    Some(format!("{}×{} {}", width, height, fmt))
}

fn decode_gpu_texture_preview_data_url(bytes: &[u8], max_dim: u32) -> Option<(String, String)> {
    if bytes.starts_with(b"DDS ") {
        if let Ok((w, h, _mips, fmt, rgba)) = super::texture_audio_studio::decode_dds_to_rgba8(bytes) {
            let scale = if w > max_dim || h > max_dim {
                (max_dim as f32) / (w.max(h) as f32)
            } else {
                1.0
            };
            let dw = ((w as f32 * scale).round() as u32).max(1);
            let dh = ((h as f32 * scale).round() as u32).max(1);
            let scaled = super::texture_audio_studio::resize_rgba8_bilinear(w, h, &rgba, dw, dh);
            if let Ok(png) = super::texture_audio_studio::encode_rgba8_to_png(dw, dh, &scaled) {
                return Some((
                    format!("{}×{} {}", w, h, fmt),
                    format!("data:image/png;base64,{}", encode_b64_std(&png)),
                ));
            }
        }
    } else if bytes.len() >= 12
        && bytes[0..12] == [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]
    {
        if let Ok((w, h, _mips, rgba)) = super::texture_audio_studio::decode_ktx2_to_rgba8(bytes) {
            let scale = if w > max_dim || h > max_dim {
                (max_dim as f32) / (w.max(h) as f32)
            } else {
                1.0
            };
            let dw = ((w as f32 * scale).round() as u32).max(1);
            let dh = ((h as f32 * scale).round() as u32).max(1);
            let scaled = super::texture_audio_studio::resize_rgba8_bilinear(w, h, &rgba, dw, dh);
            if let Ok(png) = super::texture_audio_studio::encode_rgba8_to_png(dw, dh, &scaled) {
                return Some((
                    format!("{}×{} KTX2", w, h),
                    format!("data:image/png;base64,{}", encode_b64_std(&png)),
                ));
            }
        }
    }
    None
}

fn extract_embedded_binary_identifier_hint(bytes: &[u8]) -> Option<String> {
    let window = &bytes[..bytes.len().min(1024)];
    let mut cur = Vec::new();
    let is_ident_byte = |b: u8| -> bool {
        b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':')
    };
    for &b in window {
        if is_ident_byte(b) {
            cur.push(b);
        } else {
            if (6..=72).contains(&cur.len())
                && cur[0].is_ascii_alphabetic()
                && cur.iter().any(|c| *c == b'_' || *c == b':')
            {
                if let Ok(s) = std::str::from_utf8(&cur) {
                    if !matches!(s, "DDS" | "DXT1" | "DXT3" | "DXT5") {
                        return Some(s.to_string());
                    }
                }
            }
            cur.clear();
        }
    }
    None
}

/// Scans zero-instance metadata chunks (`...0000000000000000` or `...00000000`) inside a binary
/// container for `(u64_hash, u32_str_len, utf8)` or `(u32_hash, u32_str_len, utf8)` NameMap tables
/// so sibling entries display their real human-readable asset names without game hardcoding.
fn extract_binary_namemap_dictionary(
    reader: &mut dyn ReadSeek,
    rows: &[ParsedBinaryChunkRow],
) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for row in rows {
        let is_zero_instance = row.key_hex.ends_with("0000000000000000")
            || (row.key_hex.len() == 24 && row.key_hex.ends_with("00000000"));
        if !is_zero_instance || row.stored_size == 0 || row.stored_size > 2 * 1024 * 1024 {
            continue;
        }
        let mut raw = vec![0u8; row.stored_size as usize];
        if reader.seek(SeekFrom::Start(row.data_offset)).is_err()
            || reader.read_exact(&mut raw).is_err()
        {
            continue;
        }
        let (decomp, _) = decompress_chunk_bytes(
            &raw,
            (row.uncompressed_size as usize).clamp(64, 4 * 1024 * 1024),
            row.compression_code,
        );
        if decomp.len() < 16 {
            continue;
        }
        let ver = u32::from_le_bytes(decomp[0..4].try_into().unwrap_or([0; 4]));
        let count = u32::from_le_bytes(decomp[4..8].try_into().unwrap_or([0; 4])) as usize;
        if !(1..=8).contains(&ver) || count == 0 || count > 200_000 {
            continue;
        }

        // Try 64-bit hash NameMap tuples: (hash_8_bytes, str_len_u32_le, utf8_bytes)
        let mut pos64 = 8usize;
        let mut parsed64: Vec<([u8; 8], String)> = Vec::new();
        let mut ok64 = true;
        for _ in 0..count.min(65_535) {
            if pos64 + 12 > decomp.len() {
                ok64 = false;
                break;
            }
            let hbytes: [u8; 8] = decomp[pos64..pos64 + 8].try_into().unwrap();
            let slen = u32::from_le_bytes(decomp[pos64 + 8..pos64 + 12].try_into().unwrap()) as usize;
            pos64 += 12;
            if slen == 0 || slen > 512 || pos64 + slen > decomp.len() {
                ok64 = false;
                break;
            }
            let Ok(name_str) = std::str::from_utf8(&decomp[pos64..pos64 + slen]) else {
                ok64 = false;
                break;
            };
            if name_str.chars().any(|c| c.is_control()) {
                ok64 = false;
                break;
            }
            parsed64.push((hbytes, name_str.trim().to_string()));
            pos64 += slen;
        }
        if ok64 && !parsed64.is_empty() {
            for (hb, name) in parsed64 {
                if name.is_empty() {
                    continue;
                }
                let u64_val = u64::from_le_bytes(hb);
                // Index all 3 endian/word arrangements used by binary chunk index keys:
                map.insert(format!("{:016x}", u64_val), name.clone());
                map.insert(hex::encode(hb), name.clone());
                map.insert(
                    format!("{}{}", hex::encode(&hb[4..8]), hex::encode(&hb[0..4])),
                    name,
                );
            }
            continue;
        }

        // Try 32-bit hash NameMap tuples: (hash_4_bytes, str_len_u32_le, utf8_bytes)
        let mut pos32 = 8usize;
        let mut parsed32: Vec<([u8; 4], String)> = Vec::new();
        let mut ok32 = true;
        for _ in 0..count.min(65_535) {
            if pos32 + 8 > decomp.len() {
                ok32 = false;
                break;
            }
            let hbytes: [u8; 4] = decomp[pos32..pos32 + 4].try_into().unwrap();
            let slen = u32::from_le_bytes(decomp[pos32 + 4..pos32 + 8].try_into().unwrap()) as usize;
            pos32 += 8;
            if slen == 0 || slen > 512 || pos32 + slen > decomp.len() {
                ok32 = false;
                break;
            }
            let Ok(name_str) = std::str::from_utf8(&decomp[pos32..pos32 + slen]) else {
                ok32 = false;
                break;
            };
            if name_str.chars().any(|c| c.is_control()) {
                ok32 = false;
                break;
            }
            parsed32.push((hbytes, name_str.trim().to_string()));
            pos32 += slen;
        }
        if ok32 && !parsed32.is_empty() {
            for (hb, name) in parsed32 {
                if name.is_empty() {
                    continue;
                }
                let u32_val = u32::from_le_bytes(hb);
                map.insert(format!("{:08x}", u32_val), name.clone());
                map.insert(hex::encode(hb), name);
            }
        }
    }
    map
}

fn lookup_namemap_for_key(namemap: &HashMap<String, String>, key_hex: &str) -> Option<String> {
    let low = key_hex.to_ascii_lowercase();
    if low.len() >= 16 {
        let tail16 = &low[low.len() - 16..];
        if let Some(n) = namemap.get(tail16) {
            return Some(n.clone());
        }
    }
    if low.len() >= 8 {
        let tail8 = &low[low.len() - 8..];
        if let Some(n) = namemap.get(tail8) {
            return Some(n.clone());
        }
    }
    None
}

fn sniff_asset_kind_and_label(
    bytes: &[u8],
    fallback_label: &str,
) -> (String, String, Option<String>) {
    sniff_asset_kind_and_label_opts(bytes, fallback_label, false)
}

fn sniff_asset_kind_and_label_opts(
    bytes: &[u8],
    fallback_label: &str,
    decode_gpu_preview: bool,
) -> (String, String, Option<String>) {
    let base_is_raw_hex = fallback_label.contains(':')
        && fallback_label
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == ':');
    let friendly_prefix = |default_noun: &str| -> String {
        if base_is_raw_hex {
            default_noun.to_string()
        } else {
            fallback_label.to_string()
        }
    };

    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        let data_url = (bytes.len() <= 2 * 1024 * 1024)
            .then(|| format!("data:image/png;base64,{}", encode_b64_std(bytes)));
        return (
            "image".to_string(),
            format!("{} (PNG)", friendly_prefix("Image Texture")),
            data_url,
        );
    }
    if bytes.len() >= 3 && bytes[0..3] == [0xFF, 0xD8, 0xFF] {
        let data_url = (bytes.len() <= 2 * 1024 * 1024)
            .then(|| format!("data:image/jpeg;base64,{}", encode_b64_std(bytes)));
        return (
            "image".to_string(),
            format!("{} (JPEG)", friendly_prefix("Image Texture")),
            data_url,
        );
    }
    if bytes.starts_with(b"DDS ") {
        if decode_gpu_preview {
            if let Some((dim_info, data_url)) = decode_gpu_texture_preview_data_url(bytes, 360) {
                return (
                    "image".to_string(),
                    format!("{} ({})", friendly_prefix("Texture"), dim_info),
                    Some(data_url),
                );
            }
        }
        let dim_info = describe_dds_header_quick(bytes).unwrap_or_else(|| "DDS Texture".to_string());
        return (
            "image".to_string(),
            format!("{} ({})", friendly_prefix("Texture"), dim_info),
            None,
        );
    }
    if bytes.len() >= 12
        && bytes[0..12]
            == [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]
    {
        if decode_gpu_preview {
            if let Some((dim_info, data_url)) = decode_gpu_texture_preview_data_url(bytes, 360) {
                return (
                    "image".to_string(),
                    format!("{} ({})", friendly_prefix("Texture"), dim_info),
                    Some(data_url),
                );
            }
        }
        return (
            "image".to_string(),
            format!("{} (KTX2 Texture)", friendly_prefix("Texture")),
            None,
        );
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        return (
            "audio".to_string(),
            format!("{} (WAV Audio)", friendly_prefix("Audio Clip")),
            None,
        );
    }
    if bytes.starts_with(b"OggS") {
        return (
            "audio".to_string(),
            format!("{} (OGG Audio)", friendly_prefix("Audio Clip")),
            None,
        );
    }
    if bytes.starts_with(b"PK\x03\x04") {
        return (
            "nested_container".to_string(),
            format!("{} (Nested Archive)", friendly_prefix("Nested Archive")),
            None,
        );
    }

    let head_window = &bytes[..bytes.len().min(4096)];
    let no_bom = head_window
        .strip_prefix(&[0xEF, 0xBB, 0xBF])
        .unwrap_or(head_window);
    if let Ok(txt) = std::str::from_utf8(no_bom) {
        let trimmed = txt.trim_start();
        if trimmed.starts_with('<') {
            let extracted_name = extract_xml_name_hint(trimmed)
                .unwrap_or_else(|| friendly_prefix("XML Tuning Resource"));
            return ("xml_or_text".to_string(), extracted_name, None);
        }
        if trimmed.starts_with('{') || trimmed.starts_with('[') {
            let extracted_name = extract_json_name_hint(trimmed)
                .unwrap_or_else(|| friendly_prefix("JSON Data Resource"));
            return ("json".to_string(), extracted_name, None);
        }
        let printable_count = trimmed
            .chars()
            .take(256)
            .filter(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
            .count();
        let total_checked = trimmed.chars().take(256).count();
        if total_checked > 0 && printable_count * 100 / total_checked >= 92 {
            return (
                "xml_or_text".to_string(),
                friendly_prefix("Text Resource"),
                None,
            );
        }
    }

    let bin_label = if !base_is_raw_hex {
        fallback_label.to_string()
    } else if let Some(embedded) = extract_embedded_binary_identifier_hint(bytes) {
        embedded
    } else {
        "Binary Engine Data".to_string()
    };
    ("binary_table".to_string(), bin_label, None)
}

fn extract_xml_name_hint(xml_head: &str) -> Option<String> {
    for attr in [
        " n=\"",
        "\tn=\"",
        "\nn=\"",
        " name=\"",
        "\tname=\"",
        " id=\"",
        "\tid=\"",
        " Name=\"",
        " Id=\"",
    ] {
        if let Some(pos) = xml_head.find(attr) {
            let after = &xml_head[pos + attr.len()..];
            if let Some(end) = after.find('"') {
                let val = after[..end].trim();
                if !val.is_empty() && val.len() <= 96 {
                    return Some(val.to_string());
                }
            }
        }
    }
    None
}

fn extract_json_name_hint(json_head: &str) -> Option<String> {
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_head) {
        for k in ["name", "id", "title", "key"] {
            if let Some(s) = val.get(k).and_then(|v| v.as_str()) {
                let trimmed = s.trim();
                if !trimmed.is_empty() && trimmed.len() <= 96 {
                    return Some(trimmed.to_string());
                }
            }
        }
    }
    None
}

fn extension_for_asset_kind(asset_kind: &str, raw_bytes: &[u8]) -> &'static str {
    match asset_kind {
        "xml_or_text" => {
            let s = std::str::from_utf8(&raw_bytes[..raw_bytes.len().min(64)])
                .unwrap_or("")
                .trim_start();
            if s.starts_with('<') {
                ".xml"
            } else {
                ".txt"
            }
        }
        "json" => ".json",
        "image" => {
            if raw_bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
                ".png"
            } else if raw_bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
                ".jpg"
            } else if raw_bytes.starts_with(b"DDS ") {
                ".dds"
            } else if raw_bytes.len() >= 12
                && raw_bytes[0..12]
                    == [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A]
            {
                ".ktx2"
            } else {
                ".img.bin"
            }
        }
        "audio" => {
            if raw_bytes.starts_with(b"OggS") {
                ".ogg"
            } else {
                ".wav"
            }
        }
        _ => ".bin",
    }
}

fn parse_binary_chunk_index_rows<R: Read + Seek + ?Sized>(
    reader: &mut R,
    total_len: u64,
    codec: &SchemaContainerAuthoringCodec,
) -> Vec<ParsedBinaryChunkRow> {
    let entry_size = match codec.entry_size {
        Some(v) if (12..=512).contains(&v) => v,
        _ => return Vec::new(),
    };
    let key_size = match codec.key_size {
        Some(v) if (4..=64).contains(&v) && v < entry_size => v as usize,
        _ => return Vec::new(),
    };
    let count_offset = match codec.index_count_offset {
        Some(v) => v,
        None => return Vec::new(),
    };
    let table_offset_pos = match codec.index_offset_pos {
        Some(v) => v,
        None => return Vec::new(),
    };
    let be = codec
        .endian
        .as_deref()
        .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
        .unwrap_or(false);

    let header_offset = codec.header_offset.unwrap_or(0);
    if let Some(ref m) = codec.magic_bytes {
        let expected = parse_magic_bytes_spec(m);
        if !expected.is_empty() {
            if header_offset.saturating_add(expected.len() as u64) > total_len {
                return Vec::new();
            }
            if reader.seek(SeekFrom::Start(header_offset)).is_err() {
                return Vec::new();
            }
            let mut mbuf = vec![0u8; expected.len()];
            if reader.read_exact(&mut mbuf).is_err() || mbuf != expected {
                return Vec::new();
            }
        }
    }

    if count_offset.saturating_add(4) > total_len || table_offset_pos.saturating_add(4) > total_len
    {
        return Vec::new();
    }
    let mut u32_buf = [0u8; 4];
    if reader.seek(SeekFrom::Start(count_offset)).is_err()
        || reader.read_exact(&mut u32_buf).is_err()
    {
        return Vec::new();
    }
    let count = (read_u32_e(&u32_buf, be) as usize).min(MAX_VIRTUAL_ENTRIES);
    if count == 0 {
        return Vec::new();
    }

    let mut table_offset: u64 = 0;
    if reader.seek(SeekFrom::Start(table_offset_pos)).is_ok()
        && reader.read_exact(&mut u32_buf).is_ok()
    {
        table_offset = read_u32_e(&u32_buf, be) as u64;
    }
    if table_offset == 0 && table_offset_pos.saturating_add(8) <= total_len {
        let mut u64_buf = [0u8; 8];
        if reader.seek(SeekFrom::Start(table_offset_pos)).is_ok()
            && reader.read_exact(&mut u64_buf).is_ok()
        {
            table_offset = read_u64_e(&u64_buf, be);
        }
    }
    if table_offset == 0 || table_offset >= total_len {
        return Vec::new();
    }

    let tail_size = (entry_size as usize).saturating_sub(key_size);
    let mut rows = Vec::with_capacity(count.min(1024));

    if codec.bitmask_constant_header == Some(true) && key_size % 4 == 0 {
        if table_offset.saturating_add(4) > total_len
            || reader.seek(SeekFrom::Start(table_offset)).is_err()
            || reader.read_exact(&mut u32_buf).is_err()
        {
            return Vec::new();
        }
        let flags = read_u32_e(&u32_buf, be);
        let key_slots = key_size / 4;
        let mut const_slots: Vec<Option<[u8; 4]>> = vec![None; key_slots];
        let mut const_count = 0usize;
        for slot in 0..key_slots.min(8) {
            if (flags & (1u32 << slot)) != 0 {
                if reader.read_exact(&mut u32_buf).is_err() {
                    return Vec::new();
                }
                const_slots[slot] = Some(u32_buf);
                const_count += 1;
            }
        }
        let dyn_key_bytes = key_size.saturating_sub(const_count * 4);
        let dyn_entry_bytes = dyn_key_bytes + tail_size;
        let mut entry_buf = vec![0u8; dyn_entry_bytes];
        let mut full_key = vec![0u8; key_size];

        for _ in 0..count {
            if reader.read_exact(&mut entry_buf).is_err() {
                break;
            }
            let mut cursor = 0usize;
            for slot in 0..key_slots {
                let dst = &mut full_key[slot * 4..(slot + 1) * 4];
                if let Some(fixed) = const_slots[slot] {
                    dst.copy_from_slice(&fixed);
                } else {
                    if cursor + 4 > dyn_key_bytes {
                        return rows;
                    }
                    dst.copy_from_slice(&entry_buf[cursor..cursor + 4]);
                    cursor += 4;
                }
            }
            let tail = &entry_buf[dyn_key_bytes..];
            if let Some(parsed) = parse_chunk_tail(hex::encode(&full_key), tail, total_len, be) {
                rows.push(parsed);
            }
        }
        return rows;
    }

    if reader.seek(SeekFrom::Start(table_offset)).is_err() {
        return Vec::new();
    }
    let mut entry_buf = vec![0u8; entry_size as usize];
    for _ in 0..count {
        if reader.read_exact(&mut entry_buf).is_err() {
            break;
        }
        let key_hex = hex::encode(&entry_buf[..key_size]);
        let tail = &entry_buf[key_size..];
        if let Some(parsed) = parse_chunk_tail(key_hex, tail, total_len, be) {
            rows.push(parsed);
        }
    }
    rows
}

fn parse_chunk_tail(
    key_hex: String,
    tail: &[u8],
    total_len: u64,
    be: bool,
) -> Option<ParsedBinaryChunkRow> {
    if tail.len() < 8 {
        return None;
    }
    let data_offset = read_u32_e(&tail[0..4], be) as u64;
    let raw_comp = read_u32_e(&tail[4..8], be);
    let stored_size = (raw_comp & 0x7FFF_FFFF) as u64;
    let uncompressed_size = if tail.len() >= 12 {
        read_u32_e(&tail[8..12], be) as u64
    } else {
        stored_size
    };
    let compression_code = if tail.len() >= 14 {
        read_u16_e(&tail[12..14], be)
    } else if (raw_comp & 0x8000_0000) != 0 {
        0x5A42
    } else {
        0
    };
    if data_offset >= total_len || data_offset.saturating_add(stored_size) > total_len {
        return None;
    }
    Some(ParsedBinaryChunkRow {
        key_hex,
        data_offset,
        stored_size,
        uncompressed_size,
        compression_code,
    })
}

/// Loads raw container bytes when `virtual_container_path` uses nested `outer_file::inner_member`
/// notation, or returns `None` when reading a top-level file directly from disk.
fn load_virtual_container_bytes(virtual_container_path: &str) -> Result<(PathBuf, Option<Vec<u8>>, String), String> {
    let parts: Vec<&str> = virtual_container_path.split("::").collect();
    let root_path = PathBuf::from(parts[0].trim());
    if !root_path.is_file() {
        return Err("Container file does not exist on disk.".to_string());
    }
    if parts.len() == 1 {
        let ext = root_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e.to_ascii_lowercase()))
            .unwrap_or_default();
        return Ok((root_path, None, ext));
    }

    let mut current_bytes = fs::read(&root_path)
        .map_err(|e| format!("Failed reading outer container {:?}: {}", root_path, e))?;
    if current_bytes.len() > MAX_NESTED_CONTAINER_BYTES {
        return Err("Outer container exceeds 64 MiB nested virtual mount cap.".to_string());
    }
    let mut last_ext = String::new();
    for seg in &parts[1..] {
        let member_name = seg.trim();
        last_ext = Path::new(member_name)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e.to_ascii_lowercase()))
            .unwrap_or_default();
        if current_bytes.starts_with(b"PK\x03\x04") {
            let buf = {
                let mut archive = zip::ZipArchive::new(Cursor::new(&current_bytes))
                    .map_err(|e| format!("Failed opening nested ZIP container: {}", e))?;
                let mut entry = archive
                    .by_name(member_name)
                    .map_err(|_| format!("Nested member '{}' not found in container.", member_name))?;
                if entry.size() as usize > MAX_NESTED_CONTAINER_BYTES {
                    return Err("Nested container member exceeds 64 MiB memory cap.".to_string());
                }
                let mut buf = Vec::with_capacity(entry.size() as usize);
                entry
                    .read_to_end(&mut buf)
                    .map_err(|e| format!("Failed reading nested member: {}", e))?;
                buf
            };
            current_bytes = buf;
        } else {
            return Err("Nested member extraction is supported for ZIP/archive outer containers.".to_string());
        }
    }

    Ok((root_path, Some(current_bytes), last_ext))
}

#[tauri::command]
pub async fn list_vanilla_and_sandbox_containers(
    vault_path: String,
    live_path: Option<String>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Vec<VirtualContainerDescriptor>, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut results: Vec<VirtualContainerDescriptor> = Vec::new();
        let mut candidate_exts: HashSet<String> = HashSet::new();
        if let Some(ref gs) = schema {
            for e in &gs.extensions.supported {
                let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                if norm.len() > 1 {
                    candidate_exts.insert(norm);
                }
            }
            if let Some(ref ac) = gs.extensions.archive_containers {
                for e in ac {
                    let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                    if norm.len() > 1 {
                        candidate_exts.insert(norm);
                    }
                }
            }
            if let Some(ref sc) = gs.extensions.script_extensions {
                for e in sc {
                    let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                    if norm.len() > 1 {
                        candidate_exts.insert(norm);
                    }
                }
            }
            if let Some(ref codecs) = gs.authoring_codecs {
                for c in codecs {
                    for e in &c.extensions {
                        let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                        if norm.len() > 1 {
                            candidate_exts.insert(norm);
                        }
                    }
                }
            }
            if let Some(ref analyzers) = gs.conflict_analyzers {
                for a in analyzers {
                    for e in &a.extensions {
                        let norm = format!(".{}", e.trim().trim_start_matches('.').to_ascii_lowercase());
                        if norm.len() > 1 {
                            candidate_exts.insert(norm);
                        }
                    }
                }
            }
        }
        candidate_exts.insert(".zip".to_string());

        let mut scan_root_dir = |root: &Path, lane: &str, max_files: usize| {
            if !root.is_dir() {
                return;
            }
            let mut found = 0usize;
            for entry in walkdir::WalkDir::new(root)
                .max_depth(5)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                if found >= max_files {
                    break;
                }
                if entry.path_is_symlink() || !entry.file_type().is_file() {
                    continue;
                }
                let p = entry.path();
                if p.components().any(|c| {
                    let s = c.as_os_str().to_string_lossy().to_ascii_lowercase();
                    s.starts_with(".sanctuary") && !s.ends_with(".sanctuary_vanilla_bak")
                }) {
                    continue;
                }
                let ext_low = p
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| format!(".{}", e.to_ascii_lowercase()))
                    .unwrap_or_default();
                if !candidate_exts.contains(&ext_low) {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.len() < 16 {
                    continue;
                }
                let mut head = [0u8; 16];
                if let Ok(mut f) = File::open(p) {
                    let _ = f.read(&mut head);
                }
                let codec = resolve_codec_for_file(&ext_low, &head, &schema);
                let writable = matches!(
                    codec.codec_family.as_str(),
                    "binary_chunk_index" | "zip_container"
                );
                let rel_hint = p
                    .strip_prefix(root)
                    .unwrap_or(p)
                    .to_string_lossy()
                    .replace('\\', "/");
                let disp = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("container")
                    .to_string();
                results.push(VirtualContainerDescriptor {
                    container_path: p.to_string_lossy().to_string(),
                    display_name: disp,
                    relative_hint: rel_hint,
                    source_lane: lane.to_string(),
                    extension: ext_low,
                    size_bytes: meta.len(),
                    codec_family: codec.codec_family,
                    writable_compile_supported: writable,
                });
                found += 1;
            }
        };

        if !vault_path.trim().is_empty() {
            if let Ok((dev_lane, _)) = resolve_dev_sandbox_root(&vault_path) {
                scan_root_dir(&dev_lane, "sandbox", 120);
            }
        }
        if let Some(lp) = live_path.filter(|s| !s.trim().is_empty()) {
            let live_dir = PathBuf::from(lp.trim());
            if live_dir.is_dir() && is_safe_vault_or_workspace_root(&live_dir) {
                scan_root_dir(&live_dir, "vanilla", 250);
            }
        }

        results.sort_by(|a, b| {
            a.source_lane
                .cmp(&b.source_lane)
                .then_with(|| a.relative_hint.to_ascii_lowercase().cmp(&b.relative_hint.to_ascii_lowercase()))
        });
        Ok(results)
    })
    .await
    .map_err(|e| format!("Container scan join error: {}", e))?
}

#[tauri::command]
pub async fn inspect_virtual_container_entries(
    container_path: String,
    search_query: Option<String>,
    limit: Option<usize>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Vec<VirtualContainerEntry>, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        inspect_virtual_entries_sync(
            &container_path,
            search_query.as_deref().unwrap_or(""),
            limit.unwrap_or(500).min(2000),
            &schema,
        )
    })
    .await
    .map_err(|e| format!("Inspect container join error: {}", e))?
}

pub(crate) fn inspect_virtual_entries_sync(
    container_path: &str,
    search_query: &str,
    max_results: usize,
    schema: &Option<GameSchema>,
) -> Result<Vec<VirtualContainerEntry>, String> {
    let (disk_path, nested_bytes_opt, ext_low) = load_virtual_container_bytes(container_path)?;
    let needle = search_query.trim().to_ascii_lowercase();

    let mut head = [0u8; 16];
    if let Some(ref b) = nested_bytes_opt {
        let n = b.len().min(16);
        head[..n].copy_from_slice(&b[..n]);
    } else if let Ok(mut f) = File::open(&disk_path) {
        let _ = f.read(&mut head);
    }
    let codec = resolve_codec_for_file(&ext_low, &head, schema);

    let mut out = Vec::new();

    if codec.codec_family == "zip_container" {
        let mut inspect_zip = |archive: &mut zip::ZipArchive<Box<dyn ReadSeek>>| {
            let count = archive.len().min(MAX_VIRTUAL_ENTRIES);
            for i in 0..count {
                if out.len() >= max_results {
                    break;
                }
                let Ok(mut entry) = archive.by_index(i) else {
                    continue;
                };
                if entry.is_dir() {
                    continue;
                }
                let name = entry.name().replace('\\', "/");
                let mut peek = [0u8; 256];
                let n = entry.read(&mut peek).unwrap_or(0);
                let (kind, label, _) = sniff_asset_kind_and_label(&peek[..n], &name);
                if !needle.is_empty()
                    && !name.to_ascii_lowercase().contains(&needle)
                    && !label.to_ascii_lowercase().contains(&needle)
                {
                    continue;
                }
                let is_nested = kind == "nested_container";
                let nested_vp = is_nested.then(|| format!("{}::{}", container_path, name));
                out.push(VirtualContainerEntry {
                    entry_id: name.clone(),
                    display_key: name,
                    label,
                    asset_kind: kind,
                    compressed_size: entry.compressed_size(),
                    uncompressed_size: entry.size(),
                    compression: "deflate".to_string(),
                    is_nested_container: is_nested,
                    nested_virtual_path: nested_vp,
                });
            }
        };

        if let Some(bytes) = nested_bytes_opt {
            let boxed: Box<dyn ReadSeek> = Box::new(Cursor::new(bytes));
            let mut archive = zip::ZipArchive::new(boxed)
                .map_err(|e| format!("Invalid nested ZIP archive: {}", e))?;
            inspect_zip(&mut archive);
        } else {
            let file = File::open(&disk_path).map_err(|e| e.to_string())?;
            let boxed: Box<dyn ReadSeek> = Box::new(BufReader::new(file));
            let mut archive =
                zip::ZipArchive::new(boxed).map_err(|e| format!("Invalid ZIP archive: {}", e))?;
            inspect_zip(&mut archive);
        }
        return Ok(out);
    }

    if codec.codec_family == "binary_chunk_index" {
        let mut inspect_binary = |reader: &mut dyn ReadSeek, total_len: u64| {
            let rows = parse_binary_chunk_index_rows(reader, total_len, &codec);
            let namemap = extract_binary_namemap_dictionary(reader, &rows);
            for row in rows {
                if out.len() >= max_results {
                    break;
                }
                let is_zero_instance = row.key_hex.ends_with("0000000000000000")
                    || (row.key_hex.len() == 24 && row.key_hex.ends_with("00000000"));
                let disp_key = format_segmented_hex_key(&row.key_hex);
                let base_label = lookup_namemap_for_key(&namemap, &row.key_hex)
                    .unwrap_or_else(|| disp_key.clone());

                // Peek up to 2 KiB of the chunk to classify asset_kind and extract XML/JSON names
                let peek_read = (row.stored_size as usize).min(2048);
                let mut raw_peek = vec![0u8; peek_read];
                let (mut kind, mut label, comp_name) = if peek_read > 0
                    && reader.seek(SeekFrom::Start(row.data_offset)).is_ok()
                    && reader.read_exact(&mut raw_peek).is_ok()
                {
                    let (decomp, cname) = decompress_chunk_bytes(
                        &raw_peek,
                        (row.uncompressed_size as usize).min(4096),
                        row.compression_code,
                    );
                    let (k, lbl, _) = sniff_asset_kind_and_label(&decomp, &base_label);
                    (k, lbl, cname)
                } else {
                    ("binary_table".to_string(), base_label, "none")
                };

                if is_zero_instance && kind == "binary_table" {
                    kind = "internal_index".to_string();
                    if label == "Binary Engine Data" {
                        label = "Internal Index / Name Table".to_string();
                    } else {
                        label = format!("Archive Header • {}", label);
                    }
                }

                if !needle.is_empty()
                    && !row.key_hex.to_ascii_lowercase().contains(&needle)
                    && !disp_key.to_ascii_lowercase().contains(&needle)
                    && !label.to_ascii_lowercase().contains(&needle)
                    && !kind.to_ascii_lowercase().contains(&needle)
                {
                    continue;
                }

                out.push(VirtualContainerEntry {
                    entry_id: row.key_hex,
                    display_key: disp_key,
                    label,
                    asset_kind: kind,
                    compressed_size: row.stored_size,
                    uncompressed_size: row.uncompressed_size,
                    compression: comp_name.to_string(),
                    is_nested_container: false,
                    nested_virtual_path: None,
                });
            }
        };

        if let Some(bytes) = nested_bytes_opt {
            let len = bytes.len() as u64;
            let mut cur = Cursor::new(bytes);
            inspect_binary(&mut cur, len);
        } else {
            let f = File::open(&disk_path).map_err(|e| e.to_string())?;
            let len = f.metadata().map(|m| m.len()).unwrap_or(0);
            let mut br = BufReader::new(f);
            inspect_binary(&mut br, len);
        }
        return Ok(out);
    }

    // Fallback: Read-only TOC / Chunked Record Stream inspection via radar_containers
    if nested_bytes_opt.is_none() {
        let default_analyzer = SchemaConflictAnalyzer::default();
        let mut keys =
            crate::commands::radar_containers::extract_container_toc_keys(&disk_path, &default_analyzer);
        if keys.is_empty() {
            keys = crate::commands::radar_containers::extract_chunked_record_keys(
                &disk_path,
                &default_analyzer,
            );
        }
        for k in keys {
            if out.len() >= max_results {
                break;
            }
            if !needle.is_empty() && !k.to_ascii_lowercase().contains(&needle) {
                continue;
            }
            out.push(VirtualContainerEntry {
                entry_id: k.clone(),
                display_key: k.clone(),
                label: k,
                asset_kind: "toc_key".to_string(),
                compressed_size: 0,
                uncompressed_size: 0,
                compression: "container".to_string(),
                is_nested_container: false,
                nested_virtual_path: None,
            });
        }
    }

    Ok(out)
}

trait ReadSeek: Read + Seek {}
impl<T: Read + Seek> ReadSeek for T {}

fn extract_single_entry_decompressed(
    container_path: &str,
    entry_id: &str,
    schema: &Option<GameSchema>,
) -> Result<(Vec<u8>, Vec<String>), String> {
    let (disk_path, nested_bytes_opt, ext_low) = load_virtual_container_bytes(container_path)?;
    let mut head = [0u8; 16];
    if let Some(ref b) = nested_bytes_opt {
        let n = b.len().min(16);
        head[..n].copy_from_slice(&b[..n]);
    } else if let Ok(mut f) = File::open(&disk_path) {
        let _ = f.read(&mut head);
    }
    let codec = resolve_codec_for_file(&ext_low, &head, schema);

    if codec.codec_family == "zip_container" {
        let read_from_zip = |archive: &mut zip::ZipArchive<Box<dyn ReadSeek>>| -> Result<(Vec<u8>, Vec<String>), String> {
            let mut sibling_names = Vec::new();
            for idx in 0..archive.len().min(MAX_VIRTUAL_ENTRIES) {
                if let Ok(e) = archive.by_index(idx) {
                    if !e.is_dir() {
                        sibling_names.push(e.name().replace('\\', "/"));
                    }
                }
            }
            let mut entry = archive
                .by_name(entry_id)
                .map_err(|_| format!("Entry '{}' not found in ZIP container.", entry_id))?;
            if entry.size() as usize > MAX_PREVIEW_DECOMPRESS_BYTES {
                return Err("Entry exceeds 8 MiB preview/clone cap.".to_string());
            }
            let mut buf = Vec::with_capacity(entry.size() as usize);
            entry.read_to_end(&mut buf).map_err(|e| e.to_string())?;
            Ok((buf, sibling_names))
        };

        if let Some(bytes) = nested_bytes_opt {
            let boxed: Box<dyn ReadSeek> = Box::new(Cursor::new(bytes));
            let mut archive = zip::ZipArchive::new(boxed).map_err(|e| e.to_string())?;
            return read_from_zip(&mut archive);
        } else {
            let file = File::open(&disk_path).map_err(|e| e.to_string())?;
            let boxed: Box<dyn ReadSeek> = Box::new(BufReader::new(file));
            let mut archive = zip::ZipArchive::new(boxed).map_err(|e| e.to_string())?;
            return read_from_zip(&mut archive);
        }
    }

    if codec.codec_family == "binary_chunk_index" {
        let read_from_bin = |reader: &mut dyn ReadSeek, total_len: u64| -> Result<(Vec<u8>, Vec<String>), String> {
            let rows = parse_binary_chunk_index_rows(reader, total_len, &codec);
            let sibling_keys: Vec<String> = rows.iter().map(|r| r.key_hex.clone()).collect();
            let target = rows
                .iter()
                .find(|r| r.key_hex.eq_ignore_ascii_case(entry_id))
                .ok_or_else(|| format!("Chunk key '{}' not found in container.", entry_id))?;
            if target.stored_size as usize > MAX_PREVIEW_DECOMPRESS_BYTES {
                return Err("Chunk exceeds 8 MiB extraction cap.".to_string());
            }
            reader
                .seek(SeekFrom::Start(target.data_offset))
                .map_err(|e| e.to_string())?;
            let mut raw = vec![0u8; target.stored_size as usize];
            reader.read_exact(&mut raw).map_err(|e| e.to_string())?;
            let (decomp, _) = decompress_chunk_bytes(
                &raw,
                target.uncompressed_size as usize,
                target.compression_code,
            );
            Ok((decomp, sibling_keys))
        };

        if let Some(bytes) = nested_bytes_opt {
            let len = bytes.len() as u64;
            let mut cur = Cursor::new(bytes);
            return read_from_bin(&mut cur, len);
        } else {
            let f = File::open(&disk_path).map_err(|e| e.to_string())?;
            let len = f.metadata().map(|m| m.len()).unwrap_or(0);
            let mut br = BufReader::new(f);
            return read_from_bin(&mut br, len);
        }
    }

    Err("Direct byte extraction is not available for read-only TOC formats.".to_string())
}

/// Scans `entry_bytes` for references to any `sibling_keys` inside the same container
/// (matching full hex keys, trailing 64-bit / 32-bit instance hex/decimal tokens in XML/JSON,
/// little-endian binary key occurrences, or relative virtual paths).
fn trace_outbound_dependency_keys(
    self_key: &str,
    entry_bytes: &[u8],
    sibling_keys: &[String],
) -> Vec<String> {
    let mut refs = Vec::new();
    if entry_bytes.is_empty() || sibling_keys.len() <= 1 {
        return refs;
    }
    let as_text_low = std::str::from_utf8(entry_bytes)
        .ok()
        .map(|s| s.to_ascii_lowercase());

    for sib in sibling_keys {
        if sib.eq_ignore_ascii_case(self_key) {
            continue;
        }
        let sib_low = sib.to_ascii_lowercase();
        let mut matched = false;

        if let Some(ref txt) = as_text_low {
            if txt.contains(&sib_low) {
                matched = true;
            } else if sib_low.len() >= 16 && sib_low.chars().all(|c| c.is_ascii_hexdigit()) {
                // Check trailing 16-hex (64-bit instance ID) in hex or decimal string form
                let inst_hex = &sib_low[sib_low.len() - 16..];
                if inst_hex != "0000000000000000" {
                    let trimmed_hex = inst_hex.trim_start_matches('0');
                    if trimmed_hex.len() >= 6 && txt.contains(inst_hex) {
                        matched = true;
                    } else if let Ok(inst_u64) = u64::from_str_radix(inst_hex, 16) {
                        if inst_u64 > 0xFFFF {
                            let dec_str = inst_u64.to_string();
                            if txt.contains(&dec_str) {
                                matched = true;
                            }
                        }
                    }
                }
            }
        }

        if !matched && sib_low.len() >= 16 && sib_low.len() % 2 == 0 && sib_low.chars().all(|c| c.is_ascii_hexdigit()) {
            if let Ok(key_bytes) = hex::decode(&sib_low) {
                if key_bytes.len() >= 8 && entry_bytes.windows(key_bytes.len()).any(|w| w == key_bytes.as_slice()) {
                    matched = true;
                }
            }
        }

        if matched {
            refs.push(sib.clone());
            if refs.len() >= 32 {
                break;
            }
        }
    }
    refs
}

#[tauri::command]
pub async fn preview_virtual_container_entry(
    container_path: String,
    entry_id: String,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<VirtualEntryPreview, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, siblings) =
            extract_single_entry_decompressed(&container_path, &entry_id, &schema)?;
        let disp_key = format_segmented_hex_key(&entry_id);
        let (kind, label, img_url) = sniff_asset_kind_and_label_opts(&bytes, &disp_key, true);
        let text_preview = if matches!(kind.as_str(), "xml_or_text" | "json") {
            let slice = &bytes[..bytes.len().min(64 * 1024)];
            std::str::from_utf8(slice).ok().map(|s| s.to_string())
        } else {
            None
        };
        let hex_preview = format_hex_dump_preview(&bytes, 512);
        let referenced_keys = trace_outbound_dependency_keys(&entry_id, &bytes, &siblings);

        Ok(VirtualEntryPreview {
            entry_id,
            display_key: disp_key,
            label,
            asset_kind: kind,
            size_bytes: bytes.len(),
            text_preview,
            image_data_url: img_url,
            hex_preview,
            referenced_keys,
        })
    })
    .await
    .map_err(|e| format!("Preview join error: {}", e))?
}

fn salt_standalone_binary_key(orig_key_hex: &str, seed_prefix: &str, index: usize) -> String {
    let orig_low = orig_key_hex.to_ascii_lowercase();
    if orig_low.len() >= 16 && orig_low.len() % 8 == 0 && orig_low.chars().all(|c| c.is_ascii_hexdigit()) {
        // Preserve Type (and Group flags) in leading slots while salting trailing 64-bit / 32-bit Instance ID!
        let salt_input = format!("{}:{}:{}", seed_prefix, orig_low, index);
        if orig_low.len() >= 24 {
            // Keep leading bytes (Type + Group), replace trailing 16 hex chars (64-bit Instance) with FNV-64 high-bit
            let prefix = &orig_low[..orig_low.len() - 16];
            let new_inst = fnv1_64_ascii_lower(&salt_input) | 0x8000_0000_0000_0000;
            return format!("{}{:016x}", prefix, new_inst);
        } else {
            let prefix = &orig_low[..orig_low.len() - 8];
            let new_inst = fnv1_32_ascii_lower(&salt_input) | 0x8000_0000;
            return format!("{}{:08x}", prefix, new_inst);
        }
    }
    // Virtual path container entry: prefix filename stem with sanitized seed slug
    let slug = sanitize_sandbox_folder_slug(seed_prefix).to_ascii_lowercase();
    if let Some((dir, leaf)) = orig_key_hex.rsplit_once('/') {
        format!("{}/{}_{}", dir, slug, leaf)
    } else {
        format!("{}_{}", slug, orig_key_hex)
    }
}

fn rewrite_salted_references_in_buffer(
    buf: &[u8],
    asset_kind: &str,
    renames: &HashMap<String, String>,
) -> Vec<u8> {
    if renames.is_empty() {
        return buf.to_vec();
    }
    if matches!(asset_kind, "xml_or_text" | "json") {
        if let Ok(mut text) = String::from_utf8(buf.to_vec()) {
            for (old_k, new_k) in renames {
                if old_k == new_k {
                    continue;
                }
                text = text.replace(old_k, new_k);
                text = text.replace(&old_k.to_ascii_uppercase(), &new_k.to_ascii_uppercase());
                if old_k.len() >= 16
                    && new_k.len() == old_k.len()
                    && old_k.chars().all(|c| c.is_ascii_hexdigit())
                {
                    let old_inst = &old_k[old_k.len() - 16..];
                    let new_inst = &new_k[new_k.len() - 16..];
                    if old_inst != new_inst {
                        text = text.replace(old_inst, new_inst);
                        text = text.replace(
                            &old_inst.to_ascii_uppercase(),
                            &new_inst.to_ascii_uppercase(),
                        );
                        if let (Ok(old_u64), Ok(new_u64)) = (
                            u64::from_str_radix(old_inst, 16),
                            u64::from_str_radix(new_inst, 16),
                        ) {
                            if old_u64 > 0xFFFF {
                                text = text.replace(&old_u64.to_string(), &new_u64.to_string());
                            }
                        }
                    }
                }
            }
            return text.into_bytes();
        }
    }

    let mut out = buf.to_vec();
    for (old_k, new_k) in renames {
        if old_k.len() == new_k.len()
            && old_k.len() >= 16
            && old_k.chars().all(|c| c.is_ascii_hexdigit())
        {
            if let (Ok(old_b), Ok(new_b)) = (hex::decode(old_k), hex::decode(new_k)) {
                if old_b.len() == new_b.len() && !old_b.is_empty() {
                    let klen = old_b.len();
                    let mut pos = 0usize;
                    while pos + klen <= out.len() {
                        if &out[pos..pos + klen] == old_b.as_slice() {
                            out[pos..pos + klen].copy_from_slice(&new_b);
                            pos += klen;
                        } else {
                            pos += 1;
                        }
                    }
                }
            }
        }
    }
    out
}

#[tauri::command]
pub async fn clone_virtual_entries_to_sandbox(
    vault_path: String,
    project_name: String,
    container_path: String,
    entry_ids: Vec<String>,
    include_dependencies: bool,
    clone_mode: String,
    custom_identifier_seed: Option<String>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<CloneAndCompileResult, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        clone_virtual_entries_sync(
            &vault_path,
            &project_name,
            &container_path,
            &entry_ids,
            include_dependencies,
            &clone_mode,
            custom_identifier_seed.as_deref().unwrap_or(""),
            &schema,
        )
    })
    .await
    .map_err(|e| format!("Clone task join error: {}", e))?
}

pub(crate) fn clone_virtual_entries_sync(
    vault_path: &str,
    project_name: &str,
    container_path: &str,
    entry_ids: &[String],
    include_dependencies: bool,
    clone_mode: &str,
    custom_identifier_seed: &str,
    schema: &Option<GameSchema>,
) -> Result<CloneAndCompileResult, String> {
    if entry_ids.is_empty() {
        return Err("Select at least one asset entry to clone into your Sandbox.".to_string());
    }
    let (disk_path, nested_bytes_opt, ext_low) = load_virtual_container_bytes(container_path)?;
    let mut head = [0u8; 16];
    if let Some(ref b) = nested_bytes_opt {
        let n = b.len().min(16);
        head[..n].copy_from_slice(&b[..n]);
    } else if let Ok(mut f) = File::open(&disk_path) {
        let _ = f.read(&mut head);
    }
    let codec = resolve_codec_for_file(&ext_low, &head, schema);
    if !matches!(
        codec.codec_family.as_str(),
        "binary_chunk_index" | "zip_container"
    ) {
        return Err(
            "Bidirectional cloning & compilation requires a binary-index or archive-member container."
                .to_string(),
        );
    }

    // BFS dependency-graph expansion (up to 2 hops, max 64 entries)
    let mut ordered_ids: Vec<String> = Vec::new();
    let mut visited: HashSet<String> = HashSet::new();
    let mut queue: VecDeque<(String, u8)> = VecDeque::new();
    let mut extracted_cache: HashMap<String, Vec<u8>> = HashMap::new();

    for id in entry_ids {
        let clean = id.trim().to_string();
        if !clean.is_empty() && visited.insert(clean.to_ascii_lowercase()) {
            queue.push_back((clean, 0));
        }
    }

    let mut dependency_linked_count = 0usize;
    while let Some((curr_id, depth)) = queue.pop_front() {
        if ordered_ids.len() >= MAX_CLONED_GRAPH_ENTRIES {
            break;
        }
        let (bytes, siblings) =
            extract_single_entry_decompressed(container_path, &curr_id, schema)?;
        if include_dependencies && depth < 2 {
            let deps = trace_outbound_dependency_keys(&curr_id, &bytes, &siblings);
            for dep in deps {
                if ordered_ids.len() + queue.len() >= MAX_CLONED_GRAPH_ENTRIES {
                    break;
                }
                if visited.insert(dep.to_ascii_lowercase()) {
                    dependency_linked_count += 1;
                    queue.push_back((dep, depth + 1));
                }
            }
        }
        extracted_cache.insert(curr_id.clone(), bytes);
        ordered_ids.push(curr_id);
    }

    let is_standalone = clone_mode.trim().eq_ignore_ascii_case("standalone_clone");
    let seed = if !custom_identifier_seed.trim().is_empty() {
        custom_identifier_seed.trim().to_string()
    } else {
        format!("sanctuary:{}", project_name.trim())
    };

    let mut key_renames: HashMap<String, String> = HashMap::new();
    for (idx, orig_id) in ordered_ids.iter().enumerate() {
        let final_id = if is_standalone {
            salt_standalone_binary_key(orig_id, &seed, idx)
        } else {
            orig_id.clone()
        };
        key_renames.insert(orig_id.clone(), final_id);
    }

    let (dev_lane, allowed_roots) = resolve_dev_sandbox_root(vault_path)?;
    let folder_slug = sanitize_sandbox_folder_slug(project_name);
    let project_dir = dev_lane.join(&folder_slug);
    fs::create_dir_all(&project_dir).map_err(|e| e.to_string())?;
    let safe_project_dir = ensure_strict_descendant_of_roots(&project_dir, &allowed_roots)?;
    let ws_dir = safe_project_dir.join(".sanctuary_workspace");
    fs::create_dir_all(&ws_dir).map_err(|e| e.to_string())?;

    let mut mappings = Vec::new();
    let mut workspace_files = Vec::new();

    for (idx, orig_id) in ordered_ids.iter().enumerate() {
        let Some(raw_bytes) = extracted_cache.get(orig_id) else {
            continue;
        };
        let final_id = key_renames
            .get(orig_id)
            .cloned()
            .unwrap_or_else(|| orig_id.clone());
        let disp = format_segmented_hex_key(&final_id);
        let (kind, label, _) = sniff_asset_kind_and_label(raw_bytes, &disp);
        let rewritten = if is_standalone {
            rewrite_salted_references_in_buffer(raw_bytes, &kind, &key_renames)
        } else {
            raw_bytes.clone()
        };

        let file_ext = extension_for_asset_kind(&kind, &rewritten);
        let safe_stem: String = label
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '-' | '_') {
                    c
                } else {
                    '_'
                }
            })
            .take(40)
            .collect();
        let rel_file = format!(
            "{:02}_{}{}",
            idx + 1,
            if safe_stem.trim_matches('_').is_empty() {
                "chunk"
            } else {
                safe_stem.trim_matches('_')
            },
            file_ext
        );
        let dest_path = ws_dir.join(&rel_file);
        atomic_write_bytes(&dest_path, &rewritten)?;
        workspace_files.push(format!(".sanctuary_workspace/{}", rel_file));

        mappings.push(ContainerWorkspaceEntryMapping {
            entry_id: final_id,
            original_entry_id: orig_id.clone(),
            workspace_rel_file: rel_file,
            label,
            asset_kind: kind,
            compress_on_build: true,
        });
    }

    let out_ext = if !ext_low.is_empty() {
        ext_low
    } else {
        schema
            .as_ref()
            .and_then(|s| s.extensions.supported.first().cloned())
            .unwrap_or_else(|| ".zip".to_string())
    };
    let output_filename = format!("{}{}", folder_slug, out_ext);

    let proj_manifest = SandboxContainerProjectManifest {
        schema_version: 1,
        project_name: if project_name.trim().is_empty() {
            folder_slug.clone()
        } else {
            project_name.trim().to_string()
        },
        clone_mode: if is_standalone {
            "standalone_clone".to_string()
        } else {
            "vanilla_override".to_string()
        },
        source_container: container_path.to_string(),
        output_filename: output_filename.clone(),
        codec,
        entries: mappings,
        updated_at: Utc::now().to_rfc3339(),
    };

    let proj_manifest_path = safe_project_dir.join(SANCTUARY_CONTAINER_PROJECT_FILE);
    atomic_write_bytes(
        &proj_manifest_path,
        serde_json::to_string_pretty(&proj_manifest)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )?;

    let compiled_output_path =
        compile_sandbox_container_project_sync(vault_path, &folder_slug)?;

    // Record Guided Coach State at Step 2 ("Edit & Compile")
    let now_iso = Utc::now().to_rfc3339();
    let coach_state = SandboxProjectCoachState {
        schema_version: 1,
        project_folder: folder_slug.clone(),
        project_name: proj_manifest.project_name.clone(),
        recipe_id: "clone_vanilla_asset".to_string(),
        recipe_title: "Clone & Customize Vanilla Asset".to_string(),
        workflow_kind: "vanilla_clone".to_string(),
        coach_mode: "guided".to_string(),
        active_step: 2,
        completed_steps: vec![
            "recipe_selected".to_string(),
            "base_cloned".to_string(),
            "container_compiled".to_string(),
        ],
        has_container_project: true,
        compiled_output_file: Some(output_filename),
        created_at: now_iso.clone(),
        updated_at: now_iso,
    };
    let _ = atomic_write_bytes(
        &safe_project_dir.join(SANCTUARY_RECIPE_STATE_FILE),
        serde_json::to_string_pretty(&coach_state)
            .unwrap_or_default()
            .as_bytes(),
    );

    Ok(CloneAndCompileResult {
        project_folder: folder_slug,
        project_dir: safe_project_dir.to_string_lossy().to_string(),
        compiled_output_path,
        cloned_entry_count: ordered_ids.len(),
        dependency_linked_count,
        workspace_files,
    })
}

#[tauri::command]
pub async fn list_sandbox_workspace_source_files(
    vault_path: String,
    sandbox_mod_name: String,
) -> Result<Vec<ContainerWorkspaceEntryMapping>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, _) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        )?;
        let dir = if target.is_dir() {
            target
        } else {
            match target.parent() {
                Some(p) => p.to_path_buf(),
                None => return Ok(Vec::new()),
            }
        };
        let manifest_path = dir.join(SANCTUARY_CONTAINER_PROJECT_FILE);
        if manifest_path.is_file() {
            let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
            let parsed: SandboxContainerProjectManifest =
                serde_json::from_str(&raw).map_err(|e| e.to_string())?;
            return Ok(parsed.entries);
        }
        let ws_dir = dir.join(".sanctuary_workspace");
        let mut loose = Vec::new();
        if ws_dir.is_dir() {
            for entry in walkdir::WalkDir::new(&ws_dir)
                .max_depth(3)
                .follow_links(false)
                .into_iter()
                .flatten()
            {
                if !entry.file_type().is_file() {
                    continue;
                }
                let p = entry.path();
                let rel = p
                    .strip_prefix(&ws_dir)
                    .unwrap_or(p)
                    .to_string_lossy()
                    .replace('\\', "/");
                let buf = fs::read(p).unwrap_or_default();
                let (kind, label, _) = sniff_asset_kind_and_label(&buf, &rel);
                loose.push(ContainerWorkspaceEntryMapping {
                    entry_id: rel.clone(),
                    original_entry_id: rel.clone(),
                    workspace_rel_file: rel,
                    label,
                    asset_kind: kind,
                    compress_on_build: true,
                });
                if loose.len() >= 64 {
                    break;
                }
            }
        }
        // Also surface top-level editable starter files (e.g. settings.json, strings_en.json) when not inside .sanctuary_workspace
        if let Ok(rd) = fs::read_dir(&dir) {
            for entry in rd.flatten() {
                if loose.len() >= 64 {
                    break;
                }
                let p = entry.path();
                if !p.is_file() {
                    continue;
                }
                let fname = p
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("")
                    .to_string();
                let low = fname.to_ascii_lowercase();
                if fname.starts_with('.')
                    || low.contains(".sanctuary.")
                    || low.ends_with(".sig")
                    || low.ends_with(".zip")
                {
                    continue;
                }
                let buf = fs::read(&p).unwrap_or_default();
                let (kind, label, _) = sniff_asset_kind_and_label(&buf, &fname);
                loose.push(ContainerWorkspaceEntryMapping {
                    entry_id: format!("root::{}", fname),
                    original_entry_id: format!("root::{}", fname),
                    workspace_rel_file: fname,
                    label,
                    asset_kind: kind,
                    compress_on_build: false,
                });
            }
        }
        Ok(loose)
    })
    .await
    .map_err(|e| format!("List workspace files error: {}", e))?
}

#[tauri::command]
pub async fn compile_sandbox_container_project(
    vault_path: String,
    project_folder: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        compile_sandbox_container_project_sync(&vault_path, &project_folder)
    })
    .await
    .map_err(|e| format!("Compile container join error: {}", e))?
}

pub(crate) fn compile_sandbox_container_project_sync(
    vault_path: &str,
    project_folder: &str,
) -> Result<String, String> {
    let (target, is_from_mods) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
        vault_path,
        project_folder,
    )?;
    if is_from_mods {
        return Err("Container compilation is restricted to Dev/Sandbox projects.".to_string());
    }
    let project_dir = if target.is_dir() {
        target
    } else {
        target
            .parent()
            .ok_or_else(|| "Invalid project directory.".to_string())?
            .to_path_buf()
    };

    let manifest_path = project_dir.join(SANCTUARY_CONTAINER_PROJECT_FILE);
    if !manifest_path.is_file() {
        return Err("No .sanctuary.container-project.json found in this Sandbox folder.".to_string());
    }
    let raw = fs::read_to_string(&manifest_path).map_err(|e| e.to_string())?;
    let proj: SandboxContainerProjectManifest =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid container project JSON: {}", e))?;
    let ws_dir = project_dir.join(".sanctuary_workspace");
    let out_path = project_dir.join(&proj.output_filename);

    if proj.codec.codec_family == "zip_container" {
        let out_file = File::create(&out_path).map_err(|e| e.to_string())?;
        let mut zw = zip::ZipWriter::new(out_file);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .last_modified_time(zip::DateTime::default());
        for item in &proj.entries {
            let src = ws_dir.join(&item.workspace_rel_file);
            if !src.is_file() {
                continue;
            }
            let data = fs::read(&src).map_err(|e| e.to_string())?;
            let member_name = item.entry_id.trim_start_matches('/').replace('\\', "/");
            zw.start_file(member_name, opts).map_err(|e| e.to_string())?;
            zw.write_all(&data).map_err(|e| e.to_string())?;
        }
        zw.finish().map_err(|e| e.to_string())?;
        return Ok(out_path.to_string_lossy().to_string());
    }

    if proj.codec.codec_family == "binary_chunk_index" {
        let codec = &proj.codec;
        let be = codec
            .endian
            .as_deref()
            .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
            .unwrap_or(false);
        let entry_size = codec.entry_size.unwrap_or(32) as usize;
        let key_size = codec.key_size.unwrap_or(16) as usize;
        if key_size >= entry_size || entry_size - key_size < 8 {
            return Err("Invalid binary_chunk_index entry_size / key_size descriptor.".to_string());
        }
        let tail_size = entry_size - key_size;
        let count_offset = codec.index_count_offset.unwrap_or(36) as usize;
        let index_offset_pos = codec.index_offset_pos.unwrap_or(64) as usize;
        let header_size = (codec.header_size.unwrap_or(96) as usize)
            .max(count_offset + 12)
            .max(index_offset_pos + 8);

        let mut buf = vec![0u8; header_size];
        let header_off = codec.header_offset.unwrap_or(0) as usize;
        if let Some(ref m) = codec.magic_bytes {
            let magic = parse_magic_bytes_spec(m);
            if header_off + magic.len() <= buf.len() {
                buf[header_off..header_off + magic.len()].copy_from_slice(&magic);
            }
            // Write format major/minor version immediately after 4-byte magic when standard header >= 12B
            if magic.len() == 4 && header_off + 12 <= buf.len() {
                write_u32_e(
                    &mut buf[header_off + 4..header_off + 8],
                    codec.format_major_version.unwrap_or(2),
                    be,
                );
                write_u32_e(
                    &mut buf[header_off + 8..header_off + 12],
                    codec.format_minor_version.unwrap_or(1),
                    be,
                );
            }
        }

        struct CompiledChunk {
            key_bytes: Vec<u8>,
            data_offset: u32,
            stored_size: u32,
            uncompressed_size: u32,
            comp_code: u16,
        }

        let mut compiled_chunks: Vec<CompiledChunk> = Vec::new();
        for item in &proj.entries {
            let src = ws_dir.join(&item.workspace_rel_file);
            if !src.is_file() {
                continue;
            }
            let raw_data = fs::read(&src).map_err(|e| e.to_string())?;
            let mut key_bytes = hex::decode(item.entry_id.trim())
                .map_err(|_| format!("Invalid hex key '{}' in container project.", item.entry_id))?;
            if key_bytes.len() < key_size {
                key_bytes.resize(key_size, 0);
            } else if key_bytes.len() > key_size {
                key_bytes.truncate(key_size);
            }

            let uncomp_len = raw_data.len() as u32;
            let (payload_to_write, comp_code) = if item.compress_on_build && raw_data.len() >= 48 {
                let mut zenc = ZlibEncoder::new(Vec::new(), Compression::default());
                let _ = zenc.write_all(&raw_data);
                if let Ok(compressed) = zenc.finish() {
                    if compressed.len() + 8 < raw_data.len() {
                        (compressed, 0x5A42u16)
                    } else {
                        (raw_data, 0x0000u16)
                    }
                } else {
                    (raw_data, 0x0000u16)
                }
            } else {
                (raw_data, 0x0000u16)
            };

            let data_offset = buf.len() as u32;
            let stored_size = payload_to_write.len() as u32;
            buf.extend_from_slice(&payload_to_write);

            compiled_chunks.push(CompiledChunk {
                key_bytes,
                data_offset,
                stored_size,
                uncompressed_size: uncomp_len,
                comp_code,
            });
        }

        let table_offset = buf.len() as u32;
        if codec.bitmask_constant_header == Some(true) && key_size % 4 == 0 {
            // Flag bitmask = 0 (all key slots explicit per entry -> maximum compatibility)
            let mut zero_flags = [0u8; 4];
            write_u32_e(&mut zero_flags, 0, be);
            buf.extend_from_slice(&zero_flags);
        }

        for ch in &compiled_chunks {
            buf.extend_from_slice(&ch.key_bytes);
            let mut tail = vec![0u8; tail_size];
            write_u32_e(&mut tail[0..4], ch.data_offset, be);
            let size_field = if ch.comp_code != 0 {
                ch.stored_size | 0x8000_0000
            } else {
                ch.stored_size
            };
            write_u32_e(&mut tail[4..8], size_field, be);
            if tail_size >= 12 {
                write_u32_e(&mut tail[8..12], ch.uncompressed_size, be);
            }
            if tail_size >= 14 {
                let cbytes = if be {
                    ch.comp_code.to_be_bytes()
                } else {
                    ch.comp_code.to_le_bytes()
                };
                tail[12..14].copy_from_slice(&cbytes);
            }
            if tail_size >= 16 {
                let committed = if be {
                    1u16.to_be_bytes()
                } else {
                    1u16.to_le_bytes()
                };
                tail[14..16].copy_from_slice(&committed);
            }
            buf.extend_from_slice(&tail);
        }

        let index_byte_size = (buf.len() as u32).saturating_sub(table_offset);
        write_u32_e(
            &mut buf[count_offset..count_offset + 4],
            compiled_chunks.len() as u32,
            be,
        );
        if let Some(sz_off) = codec.index_size_offset {
            let so = sz_off as usize;
            if so + 4 <= header_size && (so + 4 <= index_offset_pos || so >= index_offset_pos + 4) {
                write_u32_e(&mut buf[so..so + 4], index_byte_size, be);
            }
        }
        write_u32_e(
            &mut buf[index_offset_pos..index_offset_pos + 4],
            table_offset,
            be,
        );

        atomic_write_bytes(&out_path, &buf)?;
        return Ok(out_path.to_string_lossy().to_string());
    }

    Err(format!(
        "Unsupported container codec family: {}",
        proj.codec.codec_family
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::SchemaExtensions;

    #[test]
    fn binary_chunk_index_roundtrips_virtual_mount_dependency_graph_clone_and_recompile() {
        let temp_root = std::env::temp_dir().join(format!(
            "sanctuary_creator_phase2_test_{}",
            uuid::Uuid::new_v4()
        ));
        let vault_dir = temp_root.join("Vault");
        let vanilla_dir = temp_root.join("VanillaData");
        fs::create_dir_all(&vault_dir).unwrap();
        fs::create_dir_all(&vanilla_dir).unwrap();

        let test_codec = SchemaContainerAuthoringCodec {
            id: "generic_bin_idx".to_string(),
            label: Some("Generic Binary Index".to_string()),
            extensions: vec![".binpkg".to_string()],
            codec_family: "binary_chunk_index".to_string(),
            magic_bytes: Some("ascii:SBNK".to_string()),
            format_major_version: Some(2),
            format_minor_version: Some(1),
            header_size: Some(96),
            header_offset: Some(0),
            index_count_offset: Some(36),
            index_offset_pos: Some(64),
            index_size_offset: Some(44),
            entry_size: Some(32),
            key_size: Some(16),
            endian: Some("le".to_string()),
            bitmask_constant_header: Some(true),
            compression_codec: Some("zlib".to_string()),
            hash_algorithm: Some("fnv64_high_bit".to_string()),
        };

        let mut schema = GameSchema::default();
        schema.game_id = "test_engine".to_string();
        schema.extensions = SchemaExtensions {
            supported: vec![".binpkg".to_string()],
            ..Default::default()
        };
        schema.authoring_codecs = Some(vec![test_codec.clone()]);
        let schema_opt = Some(schema);

        // Seed a synthetic vanilla binary-indexed container with 2 linked chunks:
        // Chunk 1 (XML tuning) references Chunk 2 (PNG texture) by its 64-bit instance hex!
        let tex_key = "01020304000000001122334455667788";
        let xml_key = "0a0b0c0d0000000099aabbccddeeff00";
        let xml_body = format!(
            "<?xml version=\"1.0\"?>\n<Item n=\"Vanilla_Oak_Chair\" icon_ref=\"{}\" cost=\"150\" />\n",
            "1122334455667788"
        );
        let fake_png = vec![
            0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0, b'I', b'E', b'N', b'D',
            0xAE, 0x42, 0x60, 0x82,
        ];

        // Use our own compiler on a seed workspace to build the synthetic vanilla container!
        let seed_proj = vault_dir.join("Dev").join("Sandbox").join("_seed_vanilla");
        let seed_ws = seed_proj.join(".sanctuary_workspace");
        fs::create_dir_all(&seed_ws).unwrap();
        fs::write(seed_ws.join("chair.xml"), xml_body.as_bytes()).unwrap();
        fs::write(seed_ws.join("chair.png"), &fake_png).unwrap();
        let seed_manifest = SandboxContainerProjectManifest {
            schema_version: 1,
            project_name: "SeedVanilla".to_string(),
            clone_mode: "vanilla_override".to_string(),
            source_container: String::new(),
            output_filename: "BaseObjects.binpkg".to_string(),
            codec: test_codec,
            entries: vec![
                ContainerWorkspaceEntryMapping {
                    entry_id: xml_key.to_string(),
                    original_entry_id: xml_key.to_string(),
                    workspace_rel_file: "chair.xml".to_string(),
                    label: "Vanilla_Oak_Chair".to_string(),
                    asset_kind: "xml_or_text".to_string(),
                    compress_on_build: true,
                },
                ContainerWorkspaceEntryMapping {
                    entry_id: tex_key.to_string(),
                    original_entry_id: tex_key.to_string(),
                    workspace_rel_file: "chair.png".to_string(),
                    label: "ChairIcon".to_string(),
                    asset_kind: "image".to_string(),
                    compress_on_build: false,
                },
            ],
            updated_at: Utc::now().to_rfc3339(),
        };
        fs::write(
            seed_proj.join(SANCTUARY_CONTAINER_PROJECT_FILE),
            serde_json::to_string_pretty(&seed_manifest).unwrap(),
        )
        .unwrap();
        let built_vanilla_src = compile_sandbox_container_project_sync(
            &vault_dir.to_string_lossy(),
            "_seed_vanilla",
        )
        .unwrap();
        let vanilla_pkg_path = vanilla_dir.join("BaseObjects.binpkg");
        fs::copy(&built_vanilla_src, &vanilla_pkg_path).unwrap();
        fs::remove_dir_all(&seed_proj).unwrap();

        // 1. Virtual mount & inspect entries
        let entries = inspect_virtual_entries_sync(
            &vanilla_pkg_path.to_string_lossy(),
            "",
            100,
            &schema_opt,
        )
        .unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].label, "Vanilla_Oak_Chair");
        assert_eq!(entries[0].asset_kind, "xml_or_text");
        assert_eq!(entries[1].asset_kind, "image");

        // 2. Preview XML entry & verify automatic outbound dependency graph detection!
        let (xml_decomp, sibs) = extract_single_entry_decompressed(
            &vanilla_pkg_path.to_string_lossy(),
            xml_key,
            &schema_opt,
        )
        .unwrap();
        let refs = trace_outbound_dependency_keys(xml_key, &xml_decomp, &sibs);
        assert_eq!(refs, vec![tex_key.to_string()]);

        // 3. 1-Click Standalone Clone with Dependency Graph enabled (selecting ONLY xml_key pulls tex_key too!)
        let clone_res = clone_virtual_entries_sync(
            &vault_dir.to_string_lossy(),
            "Custom Cyber Chair",
            &vanilla_pkg_path.to_string_lossy(),
            &[xml_key.to_string()],
            true,
            "standalone_clone",
            "mason_alpha:cyber_chair",
            &schema_opt,
        )
        .unwrap();
        assert_eq!(clone_res.cloned_entry_count, 2);
        assert_eq!(clone_res.dependency_linked_count, 1);
        assert!(Path::new(&clone_res.compiled_output_path).is_file());

        // Verify cloned keys were salted (non-colliding with vanilla) and XML cross-reference was updated!
        let cloned_entries = inspect_virtual_entries_sync(
            &clone_res.compiled_output_path,
            "",
            100,
            &schema_opt,
        )
        .unwrap();
        assert_eq!(cloned_entries.len(), 2);
        assert_ne!(cloned_entries[0].entry_id, xml_key);
        assert_ne!(cloned_entries[1].entry_id, tex_key);
        let new_tex_inst = &cloned_entries[1].entry_id[16..];

        let (cloned_xml_bytes, _) = extract_single_entry_decompressed(
            &clone_res.compiled_output_path,
            &cloned_entries[0].entry_id,
            &schema_opt,
        )
        .unwrap();
        let cloned_xml_str = String::from_utf8(cloned_xml_bytes).unwrap();
        assert!(cloned_xml_str.contains(new_tex_inst));

        let _ = fs::remove_dir_all(&temp_root);
    }
}
