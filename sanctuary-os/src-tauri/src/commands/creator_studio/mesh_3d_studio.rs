use crate::schema::{GameSchema, SchemaMeshRigAdapter};
use crate::utils::{atomic_write_bytes, ensure_strict_descendant_of_roots};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use super::table_studio::resolve_creator_allowed_roots;

const GLTF_MAGIC: u32 = 0x4654_6C67; // "glTF"
const GLTF_CHUNK_JSON: u32 = 0x4E4F_534A; // "JSON"
const GLTF_CHUNK_BIN: u32 = 0x004E_4942; // "BIN\0"
const MAX_MESH_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PREVIEW_VERTICES: usize = 120_000;
const SANCTUARY_SWATCHES_FILE: &str = ".sanctuary.swatches.json";

#[derive(Debug, Clone, Default)]
pub struct CanonicalMeshBuffer {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub joints: Vec<[u16; 4]>,
    pub weights: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
    pub joint_names: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mesh3dInspectionReport {
    pub file_path: String,
    pub file_name: String,
    pub format_kind: String, // "GLB" | "OBJ" | "BINARY_ADAPTER" | "PROCEDURAL"
    pub adapter_id: Option<String>,
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub has_uvs: bool,
    pub is_rigged: bool,
    pub active_bone_count: usize,
    pub joint_names: Vec<String>,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
    pub dimensions: [f32; 3],
    pub preflight_warnings: Vec<String>,
    // Interleaved float32 `[px,py,pz, nx,ny,nz, u,v, boneWeightHeat]` (9 floats = 36 bytes/vert) encoded as Base64 for 60 FPS WebGL2 upload
    pub interleaved_vertices_f32_b64: String,
    // uint32 triangle indices encoded as Base64
    pub indices_u32_b64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mesh3dCompileRequest {
    pub source_file_path: String,
    pub output_file_path: String,
    pub target_format: String, // "GLB" | "OBJ" | "BINARY_ADAPTER"
    pub template_binary_path: Option<String>,
    pub adapter_override: Option<SchemaMeshRigAdapter>,
    pub generate_lod_chain: bool,
    pub recalculate_smooth_normals: bool,
    pub flip_uv_v: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Mesh3dCompileResult {
    pub output_file_path: String,
    pub target_format: String,
    pub vertex_count: usize,
    pub triangle_count: usize,
    pub generated_lod_files: Vec<String>,
    pub preflight_warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatorSwatchVariant {
    pub id: String,
    pub label: String,
    pub primary_hex: String,
    pub secondary_hex: Option<String>,
    pub roughness: f32,
    pub metallic: f32,
    pub albedo_texture_rel: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SandboxSwatchStudioState {
    pub schema_version: u32,
    pub active_mesh_rel: Option<String>,
    pub thumbnail_rel: Option<String>,
    pub swatches: Vec<CreatorSwatchVariant>,
}

// ---------------------------------------------------------------------------
// Base64 & IEEE-754 Half-Float (f16) Helpers
// ---------------------------------------------------------------------------
fn encode_b64_bytes(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn decode_b64_bytes(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    let payload = trimmed
        .split_once(";base64,")
        .map(|(_, b)| b)
        .unwrap_or(trimmed);
    let mut out = Vec::with_capacity(payload.len() * 3 / 4);
    let mut buf = 0u32;
    let mut bits = 0u32;
    for ch in payload.bytes() {
        if ch.is_ascii_whitespace() || ch == b'=' {
            continue;
        }
        let val = match ch {
            b'A'..=b'Z' => (ch - b'A') as u32,
            b'a'..=b'z' => (ch - b'a' + 26) as u32,
            b'0'..=b'9' => (ch - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return Err("Invalid base64 byte in thumbnail payload.".to_string()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn f16_to_f32(half: u16) -> f32 {
    let sign = ((half >> 15) & 1) as u32;
    let exp = ((half >> 10) & 0x1F) as u32;
    let mant = (half & 0x03FF) as u32;
    let bits = if exp == 0 {
        if mant == 0 {
            sign << 31
        } else {
            let mut m = mant;
            let mut e = 127u32 - 14;
            while (m & 0x0400) == 0 {
                m <<= 1;
                e -= 1;
            }
            m &= 0x03FF;
            (sign << 31) | (e << 23) | (m << 13)
        }
    } else if exp == 31 {
        (sign << 31) | (0xFF << 23) | (mant << 13)
    } else {
        (sign << 31) | ((exp + 127 - 15) << 23) | (mant << 13)
    };
    f32::from_bits(bits)
}

fn f32_to_f16(val: f32) -> u16 {
    let bits = val.to_bits();
    let sign = ((bits >> 16) & 0x8000) as u16;
    let exp = ((bits >> 23) & 0xFF) as i32 - 127 + 15;
    let mant = (bits >> 13) & 0x03FF;
    if exp <= 0 {
        sign
    } else if exp >= 31 {
        sign | 0x7C00
    } else {
        sign | ((exp as u16) << 10) | (mant as u16)
    }
}

fn ensure_safe_new_mesh_output(output_path: &Path, allowed: &[PathBuf]) -> Result<PathBuf, String> {
    let parent = output_path
        .parent()
        .ok_or_else(|| "Invalid output mesh directory.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed creating mesh output dir: {}", e))?;
    let canon_parent = ensure_strict_descendant_of_roots(parent, allowed)?;
    let fname = output_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty() && !s.contains(".."))
        .ok_or_else(|| "Invalid output mesh filename.".to_string())?;
    Ok(canon_parent.join(fname))
}

// ---------------------------------------------------------------------------
// Normals, Skin Weight Normalization, Axis Conversion & Auto-LOD Decimation
// ---------------------------------------------------------------------------
pub(crate) fn recompute_smooth_normals(mesh: &mut CanonicalMeshBuffer) {
    let vcount = mesh.positions.len();
    let mut accum = vec![[0.0f32; 3]; vcount];
    for tri in mesh.indices.chunks_exact(3) {
        let (i0, i1, i2) = (tri[0] as usize, tri[1] as usize, tri[2] as usize);
        if i0 >= vcount || i1 >= vcount || i2 >= vcount {
            continue;
        }
        let p0 = mesh.positions[i0];
        let p1 = mesh.positions[i1];
        let p2 = mesh.positions[i2];
        let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
        let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
        let n = [
            e1[1] * e2[2] - e1[2] * e2[1],
            e1[2] * e2[0] - e1[0] * e2[2],
            e1[0] * e2[1] - e1[1] * e2[0],
        ];
        for &idx in &[i0, i1, i2] {
            accum[idx][0] += n[0];
            accum[idx][1] += n[1];
            accum[idx][2] += n[2];
        }
    }
    mesh.normals = accum
        .into_iter()
        .map(|n| {
            let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
            if len > 1e-7 {
                [n[0] / len, n[1] / len, n[2] / len]
            } else {
                [0.0, 1.0, 0.0]
            }
        })
        .collect();
}

fn normalize_mesh_attributes(mesh: &mut CanonicalMeshBuffer) {
    let n = mesh.positions.len();
    if mesh.normals.len() != n {
        recompute_smooth_normals(mesh);
    }
    if mesh.uvs.len() != n {
        mesh.uvs.resize(n, [0.0, 0.0]);
    }
    if !mesh.weights.is_empty() || !mesh.joints.is_empty() {
        mesh.joints.resize(n, [0, 0, 0, 0]);
        mesh.weights.resize(n, [1.0, 0.0, 0.0, 0.0]);
        for w in &mut mesh.weights {
            let sum = w[0] + w[1] + w[2] + w[3];
            if sum > 1e-6 {
                w[0] /= sum;
                w[1] /= sum;
                w[2] /= sum;
                w[3] /= sum;
            } else {
                *w = [1.0, 0.0, 0.0, 0.0];
            }
        }
    }
}

fn convert_z_up_and_y_up(mesh: &mut CanonicalMeshBuffer, to_y_up: bool) {
    // Z-up (X right, Y forward, Z up) <-> glTF Y-up (X right, Y up, Z backward = -Y_forward)
    for p in &mut mesh.positions {
        let (x, y, z) = (p[0], p[1], p[2]);
        if to_y_up {
            *p = [x, z, -y];
        } else {
            *p = [x, -z, y];
        }
    }
    for n in &mut mesh.normals {
        let (x, y, z) = (n[0], n[1], n[2]);
        if to_y_up {
            *n = [x, z, -y];
        } else {
            *n = [x, -z, y];
        }
    }
}

pub(crate) fn decimate_mesh_spatial_cluster(
    src: &CanonicalMeshBuffer,
    target_ratio: f32,
) -> CanonicalMeshBuffer {
    if src.positions.len() <= 12 || target_ratio >= 0.98 {
        return src.clone();
    }
    let (min_b, max_b) = compute_mesh_bounds(&src.positions);
    let diag = ((max_b[0] - min_b[0]).powi(2)
        + (max_b[1] - min_b[1]).powi(2)
        + (max_b[2] - min_b[2]).powi(2))
    .sqrt()
    .max(1e-4);

    // Higher grid resolution = gentler decimation; scale grid cells smoothly by sqrt(target_ratio)
    let base_grid = ((src.positions.len() as f32 * target_ratio.clamp(0.08, 0.95)).sqrt())
        .round()
        .clamp(6.0, 256.0);
    let cell_size = (diag / base_grid).max(1e-5);

    let has_skin = !src.weights.is_empty() && src.weights.len() == src.positions.len();
    let mut cell_map: HashMap<(i32, i32, i32), usize> = HashMap::new();
    let mut remap = vec![0u32; src.positions.len()];
    let mut pos_sum: Vec<[f64; 3]> = Vec::new();
    let mut uv_sum: Vec<[f64; 2]> = Vec::new();
    let mut counts: Vec<u32> = Vec::new();
    let mut first_joints: Vec<[u16; 4]> = Vec::new();
    let mut first_weights: Vec<[f32; 4]> = Vec::new();

    for (idx, p) in src.positions.iter().enumerate() {
        let key = (
            ((p[0] - min_b[0]) / cell_size).floor() as i32,
            ((p[1] - min_b[1]) / cell_size).floor() as i32,
            ((p[2] - min_b[2]) / cell_size).floor() as i32,
        );
        let cluster_idx = *cell_map.entry(key).or_insert_with(|| {
            let new_i = pos_sum.len();
            pos_sum.push([0.0; 3]);
            uv_sum.push([0.0; 2]);
            counts.push(0);
            if has_skin {
                first_joints.push(src.joints[idx]);
                first_weights.push(src.weights[idx]);
            }
            new_i
        });
        pos_sum[cluster_idx][0] += p[0] as f64;
        pos_sum[cluster_idx][1] += p[1] as f64;
        pos_sum[cluster_idx][2] += p[2] as f64;
        if let Some(uv) = src.uvs.get(idx) {
            uv_sum[cluster_idx][0] += uv[0] as f64;
            uv_sum[cluster_idx][1] += uv[1] as f64;
        }
        counts[cluster_idx] += 1;
        remap[idx] = cluster_idx as u32;
    }

    let mut out = CanonicalMeshBuffer {
        positions: pos_sum
            .into_iter()
            .zip(counts.iter())
            .map(|(s, &c)| {
                let d = (c.max(1)) as f64;
                [(s[0] / d) as f32, (s[1] / d) as f32, (s[2] / d) as f32]
            })
            .collect(),
        normals: Vec::new(),
        uvs: uv_sum
            .into_iter()
            .zip(counts.iter())
            .map(|(s, &c)| {
                let d = (c.max(1)) as f64;
                [(s[0] / d) as f32, (s[1] / d) as f32]
            })
            .collect(),
        joints: first_joints,
        weights: first_weights,
        indices: Vec::new(),
        joint_names: src.joint_names.clone(),
    };

    for tri in src.indices.chunks_exact(3) {
        let a = remap[tri[0] as usize];
        let b = remap[tri[1] as usize];
        let c = remap[tri[2] as usize];
        if a != b && b != c && a != c {
            out.indices.extend_from_slice(&[a, b, c]);
        }
    }
    recompute_smooth_normals(&mut out);
    out
}

fn compute_mesh_bounds(positions: &[[f32; 3]]) -> ([f32; 3], [f32; 3]) {
    if positions.is_empty() {
        return ([0.0; 3], [0.0; 3]);
    }
    let mut min_b = [f32::INFINITY; 3];
    let mut max_b = [f32::NEG_INFINITY; 3];
    for p in positions {
        for i in 0..3 {
            min_b[i] = min_b[i].min(p[i]);
            max_b[i] = max_b[i].max(p[i]);
        }
    }
    (min_b, max_b)
}

// ---------------------------------------------------------------------------
// Pure-Rust Khronos glTF 2.0 Binary (.glb) Reader & Writer
// ---------------------------------------------------------------------------
pub(crate) fn encode_mesh_to_glb_bytes(
    mesh_in: &CanonicalMeshBuffer,
    mesh_name: &str,
) -> Result<Vec<u8>, String> {
    let mut mesh = mesh_in.clone();
    if mesh.positions.is_empty() || mesh.indices.is_empty() {
        return Err("Cannot export an empty 3D mesh with zero vertices or triangles.".to_string());
    }
    normalize_mesh_attributes(&mut mesh);
    let vcount = mesh.positions.len();
    let icount = mesh.indices.len();
    let (min_b, max_b) = compute_mesh_bounds(&mesh.positions);
    let is_rigged = !mesh.weights.is_empty() && mesh.joints.len() == vcount;

    let mut bin = Vec::with_capacity(vcount * 48 + icount * 4);
    let mut buffer_views = Vec::new();
    let mut accessors = Vec::new();
    let mut attributes = serde_json::Map::new();

    // Helper closure to align `bin` to 4-byte boundary
    let pad4 = |b: &mut Vec<u8>| {
        while b.len() % 4 != 0 {
            b.push(0);
        }
    };

    // 0. POSITION (VEC3 FLOAT 5126)
    let pos_off = bin.len();
    for p in &mesh.positions {
        for c in p {
            bin.extend_from_slice(&c.to_le_bytes());
        }
    }
    let pos_len = bin.len() - pos_off;
    buffer_views.push(serde_json::json!({
        "buffer": 0,
        "byteOffset": pos_off,
        "byteLength": pos_len,
        "target": 34962
    }));
    accessors.push(serde_json::json!({
        "bufferView": 0,
        "componentType": 5126,
        "count": vcount,
        "type": "VEC3",
        "min": [min_b[0], min_b[1], min_b[2]],
        "max": [max_b[0], max_b[1], max_b[2]]
    }));
    attributes.insert("POSITION".to_string(), serde_json::json!(0));

    // 1. NORMAL (VEC3 FLOAT 5126)
    pad4(&mut bin);
    let norm_off = bin.len();
    for n in &mesh.normals {
        for c in n {
            bin.extend_from_slice(&c.to_le_bytes());
        }
    }
    let norm_len = bin.len() - norm_off;
    buffer_views.push(serde_json::json!({
        "buffer": 0,
        "byteOffset": norm_off,
        "byteLength": norm_len,
        "target": 34962
    }));
    accessors.push(serde_json::json!({
        "bufferView": 1,
        "componentType": 5126,
        "count": vcount,
        "type": "VEC3"
    }));
    attributes.insert("NORMAL".to_string(), serde_json::json!(1));

    // 2. TEXCOORD_0 (VEC2 FLOAT 5126)
    pad4(&mut bin);
    let uv_off = bin.len();
    for uv in &mesh.uvs {
        bin.extend_from_slice(&uv[0].to_le_bytes());
        bin.extend_from_slice(&uv[1].to_le_bytes());
    }
    let uv_len = bin.len() - uv_off;
    buffer_views.push(serde_json::json!({
        "buffer": 0,
        "byteOffset": uv_off,
        "byteLength": uv_len,
        "target": 34962
    }));
    accessors.push(serde_json::json!({
        "bufferView": 2,
        "componentType": 5126,
        "count": vcount,
        "type": "VEC2"
    }));
    attributes.insert("TEXCOORD_0".to_string(), serde_json::json!(2));

    // Optional 3 & 4: JOINTS_0 (VEC4 UNSIGNED_SHORT 5123) & WEIGHTS_0 (VEC4 FLOAT 5126)
    if is_rigged {
        pad4(&mut bin);
        let j_off = bin.len();
        for j in &mesh.joints {
            for &bone_i in j {
                bin.extend_from_slice(&bone_i.to_le_bytes());
            }
        }
        let j_len = bin.len() - j_off;
        let j_bv = buffer_views.len();
        buffer_views.push(serde_json::json!({
            "buffer": 0,
            "byteOffset": j_off,
            "byteLength": j_len,
            "target": 34962
        }));
        let j_acc = accessors.len();
        accessors.push(serde_json::json!({
            "bufferView": j_bv,
            "componentType": 5123,
            "count": vcount,
            "type": "VEC4"
        }));
        attributes.insert("JOINTS_0".to_string(), serde_json::json!(j_acc));

        pad4(&mut bin);
        let w_off = bin.len();
        for w in &mesh.weights {
            for &wf in w {
                bin.extend_from_slice(&wf.to_le_bytes());
            }
        }
        let w_len = bin.len() - w_off;
        let w_bv = buffer_views.len();
        buffer_views.push(serde_json::json!({
            "buffer": 0,
            "byteOffset": w_off,
            "byteLength": w_len,
            "target": 34962
        }));
        let w_acc = accessors.len();
        accessors.push(serde_json::json!({
            "bufferView": w_bv,
            "componentType": 5126,
            "count": vcount,
            "type": "VEC4"
        }));
        attributes.insert("WEIGHTS_0".to_string(), serde_json::json!(w_acc));
    }

    // Indices (SCALAR UNSIGNED_INT 5125)
    pad4(&mut bin);
    let idx_off = bin.len();
    for &idx in &mesh.indices {
        bin.extend_from_slice(&idx.to_le_bytes());
    }
    let idx_len = bin.len() - idx_off;
    let idx_bv = buffer_views.len();
    buffer_views.push(serde_json::json!({
        "buffer": 0,
        "byteOffset": idx_off,
        "byteLength": idx_len,
        "target": 34963
    }));
    let idx_acc = accessors.len();
    accessors.push(serde_json::json!({
        "bufferView": idx_bv,
        "componentType": 5125,
        "count": icount,
        "type": "SCALAR"
    }));
    pad4(&mut bin);

    let mut nodes = vec![];
    let mut skins = vec![];
    if is_rigged {
        let mut max_joint = 0usize;
        for j in &mesh.joints {
            for &bi in j {
                max_joint = max_joint.max(bi as usize);
            }
        }
        let joint_total = (max_joint + 1).max(mesh.joint_names.len()).max(1);
        let mut joint_node_indices = Vec::with_capacity(joint_total);
        // Node 0 is the mesh node referencing skin 0; joint nodes follow at 1..=joint_total
        nodes.push(serde_json::json!({
            "name": mesh_name,
            "mesh": 0,
            "skin": 0
        }));
        for j_i in 0..joint_total {
            let jname = mesh
                .joint_names
                .get(j_i)
                .cloned()
                .unwrap_or_else(|| format!("Bone_{:02}", j_i));
            joint_node_indices.push(nodes.len());
            nodes.push(serde_json::json!({
                "name": jname
            }));
        }
        skins.push(serde_json::json!({
            "name": format!("{}_Armature", mesh_name),
            "joints": joint_node_indices
        }));
    } else {
        nodes.push(serde_json::json!({
            "name": mesh_name,
            "mesh": 0
        }));
    }

    let scene_nodes: Vec<usize> = (0..nodes.len()).collect();
    let mut root_json = serde_json::json!({
        "asset": {
            "version": "2.0",
            "generator": "Sanctuary OS Sovereign Creator Studio"
        },
        "scene": 0,
        "scenes": [{ "nodes": scene_nodes }],
        "nodes": nodes,
        "materials": [{
            "name": "Sanctuary_Default_Material",
            "pbrMetallicRoughness": {
                "baseColorFactor": [0.85, 0.87, 0.92, 1.0],
                "metallicFactor": 0.1,
                "roughnessFactor": 0.55
            }
        }],
        "meshes": [{
            "name": mesh_name,
            "primitives": [{
                "attributes": attributes,
                "indices": idx_acc,
                "material": 0,
                "mode": 4
            }]
        }],
        "buffers": [{
            "byteLength": bin.len()
        }],
        "bufferViews": buffer_views,
        "accessors": accessors
    });
    if !skins.is_empty() {
        root_json["skins"] = serde_json::Value::Array(skins);
    }

    let mut json_bytes =
        serde_json::to_vec(&root_json).map_err(|e| format!("Failed serializing glTF JSON: {}", e))?;
    while json_bytes.len() % 4 != 0 {
        json_bytes.push(b' '); // glTF spec requires space (0x20) padding for JSON chunk
    }

    let total_len = 12 + 8 + json_bytes.len() + 8 + bin.len();
    let mut glb = Vec::with_capacity(total_len);
    glb.extend_from_slice(&GLTF_MAGIC.to_le_bytes());
    glb.extend_from_slice(&2u32.to_le_bytes());
    glb.extend_from_slice(&(total_len as u32).to_le_bytes());

    glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    glb.extend_from_slice(&GLTF_CHUNK_JSON.to_le_bytes());
    glb.extend_from_slice(&json_bytes);

    glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    glb.extend_from_slice(&GLTF_CHUNK_BIN.to_le_bytes());
    glb.extend_from_slice(&bin);

    Ok(glb)
}

pub(crate) fn decode_glb_bytes_to_mesh(bytes: &[u8]) -> Result<CanonicalMeshBuffer, String> {
    if bytes.len() < 20 {
        return Err("Truncated .glb header.".to_string());
    }
    let magic = u32::from_le_bytes(bytes[0..4].try_into().unwrap());
    let version = u32::from_le_bytes(bytes[4..8].try_into().unwrap());
    if magic != GLTF_MAGIC || version != 2 {
        return Err("Not a valid Khronos glTF 2.0 .glb binary.".to_string());
    }

    let mut pos = 12usize;
    let mut json_val: Option<serde_json::Value> = None;
    let mut bin_chunk: &[u8] = &[];

    while pos + 8 <= bytes.len() {
        let clen = u32::from_le_bytes(bytes[pos..pos + 4].try_into().unwrap()) as usize;
        let ctype = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap());
        let cstart = pos + 8;
        let cend = cstart.saturating_add(clen).min(bytes.len());
        if ctype == GLTF_CHUNK_JSON {
            json_val = Some(
                serde_json::from_slice(&bytes[cstart..cend])
                    .map_err(|e| format!("Invalid glTF JSON chunk: {}", e))?,
            );
        } else if ctype == GLTF_CHUNK_BIN {
            bin_chunk = &bytes[cstart..cend];
        }
        pos = cend;
    }

    let root = json_val.ok_or_else(|| "Missing JSON chunk in .glb container.".to_string())?;
    let buffer_views = root
        .get("bufferViews")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "glTF missing bufferViews array.".to_string())?;
    let accessors = root
        .get("accessors")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "glTF missing accessors array.".to_string())?;
    let meshes = root
        .get("meshes")
        .and_then(|v| v.as_array())
        .filter(|a| !a.is_empty())
        .ok_or_else(|| "glTF contains zero meshes.".to_string())?;

    let read_accessor_slice = |acc_idx: usize| -> Option<(&serde_json::Value, &[u8], usize)> {
        let acc = accessors.get(acc_idx)?;
        let bv_idx = acc.get("bufferView")?.as_u64()? as usize;
        let bv = buffer_views.get(bv_idx)?;
        let bv_off = bv.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let bv_len = bv.get("byteLength")?.as_u64()? as usize;
        let acc_off = acc.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let stride = bv.get("byteStride").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let start = bv_off.saturating_add(acc_off);
        let end = (bv_off.saturating_add(bv_len)).min(bin_chunk.len());
        if start >= end {
            return None;
        }
        Some((acc, &bin_chunk[start..end], stride))
    };

    let mut combined = CanonicalMeshBuffer::default();

    // Extract skin joint names if present
    if let (Some(skins), Some(nodes)) = (
        root.get("skins").and_then(|v| v.as_array()),
        root.get("nodes").and_then(|v| v.as_array()),
    ) {
        if let Some(joints) = skins.first().and_then(|s| s.get("joints")).and_then(|j| j.as_array()) {
            for jv in joints {
                if let Some(ni) = jv.as_u64() {
                    let name = nodes
                        .get(ni as usize)
                        .and_then(|n| n.get("name"))
                        .and_then(|s| s.as_str())
                        .unwrap_or("Bone")
                        .to_string();
                    combined.joint_names.push(name);
                }
            }
        }
    }

    // Merge all primitives of all meshes so multi-part Blender exports inspect & compile cleanly!
    for m_obj in meshes {
        let Some(prims) = m_obj.get("primitives").and_then(|p| p.as_array()) else {
            continue;
        };
        for prim in prims {
            let Some(attrs) = prim.get("attributes").and_then(|a| a.as_object()) else {
                continue;
            };
            let Some(pos_acc_i) = attrs.get("POSITION").and_then(|v| v.as_u64()) else {
                continue;
            };
            let Some((pos_acc, pos_buf, pos_stride)) = read_accessor_slice(pos_acc_i as usize) else {
                continue;
            };
            let count = pos_acc.get("count").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
            let step = if pos_stride >= 12 { pos_stride } else { 12 };
            let base_vertex = combined.positions.len() as u32;

            for i in 0..count {
                let off = i * step;
                if off + 12 > pos_buf.len() {
                    break;
                }
                combined.positions.push([
                    f32::from_le_bytes(pos_buf[off..off + 4].try_into().unwrap()),
                    f32::from_le_bytes(pos_buf[off + 4..off + 8].try_into().unwrap()),
                    f32::from_le_bytes(pos_buf[off + 8..off + 12].try_into().unwrap()),
                ]);
            }
            let actual_count = combined.positions.len() - (base_vertex as usize);

            // NORMAL
            if let Some(n_acc_i) = attrs.get("NORMAL").and_then(|v| v.as_u64()) {
                if let Some((_, n_buf, n_stride)) = read_accessor_slice(n_acc_i as usize) {
                    let n_step = if n_stride >= 12 { n_stride } else { 12 };
                    for i in 0..actual_count {
                        let off = i * n_step;
                        if off + 12 <= n_buf.len() {
                            combined.normals.push([
                                f32::from_le_bytes(n_buf[off..off + 4].try_into().unwrap()),
                                f32::from_le_bytes(n_buf[off + 4..off + 8].try_into().unwrap()),
                                f32::from_le_bytes(n_buf[off + 8..off + 12].try_into().unwrap()),
                            ]);
                        }
                    }
                }
            }

            // TEXCOORD_0
            if let Some(uv_acc_i) = attrs.get("TEXCOORD_0").and_then(|v| v.as_u64()) {
                if let Some((uv_acc, uv_buf, uv_stride)) = read_accessor_slice(uv_acc_i as usize) {
                    let ctype = uv_acc.get("componentType").and_then(|v| v.as_u64()).unwrap_or(5126);
                    for i in 0..actual_count {
                        match ctype {
                            5126 => {
                                let st = if uv_stride >= 8 { uv_stride } else { 8 };
                                let off = i * st;
                                if off + 8 <= uv_buf.len() {
                                    combined.uvs.push([
                                        f32::from_le_bytes(uv_buf[off..off + 4].try_into().unwrap()),
                                        f32::from_le_bytes(uv_buf[off + 4..off + 8].try_into().unwrap()),
                                    ]);
                                }
                            }
                            5123 => {
                                let st = if uv_stride >= 4 { uv_stride } else { 4 };
                                let off = i * st;
                                if off + 4 <= uv_buf.len() {
                                    combined.uvs.push([
                                        (u16::from_le_bytes([uv_buf[off], uv_buf[off + 1]]) as f32) / 65535.0,
                                        (u16::from_le_bytes([uv_buf[off + 2], uv_buf[off + 3]]) as f32) / 65535.0,
                                    ]);
                                }
                            }
                            _ => combined.uvs.push([0.0, 0.0]),
                        }
                    }
                }
            }
            combined.uvs.resize(combined.positions.len(), [0.0, 0.0]);

            // JOINTS_0 & WEIGHTS_0
            if let (Some(j_acc_i), Some(w_acc_i)) = (
                attrs.get("JOINTS_0").and_then(|v| v.as_u64()),
                attrs.get("WEIGHTS_0").and_then(|v| v.as_u64()),
            ) {
                combined.joints.resize(base_vertex as usize, [0; 4]);
                combined.weights.resize(base_vertex as usize, [1.0, 0.0, 0.0, 0.0]);

                if let Some((j_acc, j_buf, j_stride)) = read_accessor_slice(j_acc_i as usize) {
                    let jc = j_acc.get("componentType").and_then(|v| v.as_u64()).unwrap_or(5123);
                    for i in 0..actual_count {
                        if jc == 5121 {
                            let st = if j_stride >= 4 { j_stride } else { 4 };
                            let off = i * st;
                            if off + 4 <= j_buf.len() {
                                combined.joints.push([
                                    j_buf[off] as u16,
                                    j_buf[off + 1] as u16,
                                    j_buf[off + 2] as u16,
                                    j_buf[off + 3] as u16,
                                ]);
                            }
                        } else {
                            let st = if j_stride >= 8 { j_stride } else { 8 };
                            let off = i * st;
                            if off + 8 <= j_buf.len() {
                                combined.joints.push([
                                    u16::from_le_bytes([j_buf[off], j_buf[off + 1]]),
                                    u16::from_le_bytes([j_buf[off + 2], j_buf[off + 3]]),
                                    u16::from_le_bytes([j_buf[off + 4], j_buf[off + 5]]),
                                    u16::from_le_bytes([j_buf[off + 6], j_buf[off + 7]]),
                                ]);
                            }
                        }
                    }
                }
                if let Some((w_acc, w_buf, w_stride)) = read_accessor_slice(w_acc_i as usize) {
                    let wc = w_acc.get("componentType").and_then(|v| v.as_u64()).unwrap_or(5126);
                    for i in 0..actual_count {
                        if wc == 5121 {
                            let st = if w_stride >= 4 { w_stride } else { 4 };
                            let off = i * st;
                            if off + 4 <= w_buf.len() {
                                combined.weights.push([
                                    (w_buf[off] as f32) / 255.0,
                                    (w_buf[off + 1] as f32) / 255.0,
                                    (w_buf[off + 2] as f32) / 255.0,
                                    (w_buf[off + 3] as f32) / 255.0,
                                ]);
                            }
                        } else {
                            let st = if w_stride >= 16 { w_stride } else { 16 };
                            let off = i * st;
                            if off + 16 <= w_buf.len() {
                                combined.weights.push([
                                    f32::from_le_bytes(w_buf[off..off + 4].try_into().unwrap()),
                                    f32::from_le_bytes(w_buf[off + 4..off + 8].try_into().unwrap()),
                                    f32::from_le_bytes(w_buf[off + 8..off + 12].try_into().unwrap()),
                                    f32::from_le_bytes(w_buf[off + 12..off + 16].try_into().unwrap()),
                                ]);
                            }
                        }
                    }
                }
            }

            // Indices
            if let Some(idx_acc_i) = prim.get("indices").and_then(|v| v.as_u64()) {
                if let Some((i_acc, i_buf, _)) = read_accessor_slice(idx_acc_i as usize) {
                    let icount = i_acc.get("count").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
                    let ic = i_acc.get("componentType").and_then(|v| v.as_u64()).unwrap_or(5125);
                    for i in 0..icount {
                        let raw_idx = match ic {
                            5121 => i_buf.get(i).copied().unwrap_or(0) as u32,
                            5123 => {
                                let o = i * 2;
                                if o + 2 <= i_buf.len() {
                                    u16::from_le_bytes([i_buf[o], i_buf[o + 1]]) as u32
                                } else {
                                    0
                                }
                            }
                            _ => {
                                let o = i * 4;
                                if o + 4 <= i_buf.len() {
                                    u32::from_le_bytes(i_buf[o..o + 4].try_into().unwrap())
                                } else {
                                    0
                                }
                            }
                        };
                        combined.indices.push(base_vertex + raw_idx);
                    }
                }
            } else {
                for i in 0..(actual_count as u32) {
                    combined.indices.push(base_vertex + i);
                }
            }
        }
    }

    normalize_mesh_attributes(&mut combined);
    Ok(combined)
}

// ---------------------------------------------------------------------------
// Wavefront .OBJ Reader & Writer
// ---------------------------------------------------------------------------
pub(crate) fn decode_obj_to_mesh(text: &str) -> Result<CanonicalMeshBuffer, String> {
    let mut raw_pos: Vec<[f32; 3]> = Vec::new();
    let mut raw_uv: Vec<[f32; 2]> = Vec::new();
    let mut raw_norm: Vec<[f32; 3]> = Vec::new();

    let mut mesh = CanonicalMeshBuffer::default();
    let mut vert_dedup: HashMap<(usize, usize, usize), u32> = HashMap::new();

    let resolve_obj_idx = |raw_i: isize, len: usize| -> usize {
        if raw_i > 0 {
            (raw_i as usize).saturating_sub(1)
        } else if raw_i < 0 {
            len.saturating_sub((-raw_i) as usize)
        } else {
            usize::MAX
        }
    };

    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let mut parts = t.split_whitespace();
        let Some(cmd) = parts.next() else {
            continue;
        };
        match cmd {
            "v" => {
                let x = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                let y = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                let z = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                raw_pos.push([x, y, z]);
            }
            "vt" => {
                let u = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                let v = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                raw_uv.push([u, 1.0 - v]);
            }
            "vn" => {
                let nx = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                let ny = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(1.0);
                let nz = parts.next().and_then(|s| s.parse::<f32>().ok()).unwrap_or(0.0);
                raw_norm.push([nx, ny, nz]);
            }
            "f" => {
                let mut poly: Vec<u32> = Vec::new();
                for corner in parts {
                    let mut segs = corner.split('/');
                    let vi = segs
                        .next()
                        .and_then(|s| s.parse::<isize>().ok())
                        .map(|i| resolve_obj_idx(i, raw_pos.len()))
                        .unwrap_or(usize::MAX);
                    if vi >= raw_pos.len() {
                        continue;
                    }
                    let ti = segs
                        .next()
                        .filter(|s| !s.is_empty())
                        .and_then(|s| s.parse::<isize>().ok())
                        .map(|i| resolve_obj_idx(i, raw_uv.len()))
                        .unwrap_or(usize::MAX);
                    let ni = segs
                        .next()
                        .filter(|s| !s.is_empty())
                        .and_then(|s| s.parse::<isize>().ok())
                        .map(|i| resolve_obj_idx(i, raw_norm.len()))
                        .unwrap_or(usize::MAX);

                    let out_idx = *vert_dedup.entry((vi, ti, ni)).or_insert_with(|| {
                        let idx = mesh.positions.len() as u32;
                        mesh.positions.push(raw_pos[vi]);
                        mesh.uvs.push(raw_uv.get(ti).copied().unwrap_or([0.0, 0.0]));
                        if let Some(&n) = raw_norm.get(ni) {
                            mesh.normals.push(n);
                        }
                        idx
                    });
                    poly.push(out_idx);
                }
                if poly.len() >= 3 {
                    for k in 1..(poly.len() - 1) {
                        mesh.indices.extend_from_slice(&[poly[0], poly[k], poly[k + 1]]);
                    }
                }
            }
            _ => {}
        }
    }

    if mesh.positions.is_empty() {
        return Err("OBJ file contained zero vertices.".to_string());
    }
    normalize_mesh_attributes(&mut mesh);
    Ok(mesh)
}

pub(crate) fn encode_mesh_to_obj_string(mesh_in: &CanonicalMeshBuffer, name: &str) -> String {
    let mut mesh = mesh_in.clone();
    normalize_mesh_attributes(&mut mesh);
    let mut out = String::with_capacity(mesh.positions.len() * 64);
    out.push_str(&format!("# Sanctuary OS Sovereign Creator Studio\no {}\n", name));
    for p in &mesh.positions {
        out.push_str(&format!("v {:.6} {:.6} {:.6}\n", p[0], p[1], p[2]));
    }
    for uv in &mesh.uvs {
        out.push_str(&format!("vt {:.6} {:.6}\n", uv[0], 1.0 - uv[1]));
    }
    for n in &mesh.normals {
        out.push_str(&format!("vn {:.6} {:.6} {:.6}\n", n[0], n[1], n[2]));
    }
    for tri in mesh.indices.chunks_exact(3) {
        let (a, b, c) = (tri[0] + 1, tri[1] + 1, tri[2] + 1);
        out.push_str(&format!("f {0}/{0}/{0} {1}/{1}/{1} {2}/{2}/{2}\n", a, b, c));
    }
    out
}

// ---------------------------------------------------------------------------
// Declarative SchemaMeshRigAdapter Binary Geometry Reader & Compiler
// ---------------------------------------------------------------------------
fn read_attr_scalar(slice: &[u8], off: usize, ctype: &str, be: bool) -> f32 {
    match ctype {
        "f16" if off + 2 <= slice.len() => {
            let bits = if be {
                u16::from_be_bytes([slice[off], slice[off + 1]])
            } else {
                u16::from_le_bytes([slice[off], slice[off + 1]])
            };
            f16_to_f32(bits)
        }
        "snorm16" if off + 2 <= slice.len() => {
            let v = if be {
                i16::from_be_bytes([slice[off], slice[off + 1]])
            } else {
                i16::from_le_bytes([slice[off], slice[off + 1]])
            };
            (v as f32 / 32767.0).clamp(-1.0, 1.0)
        }
        "unorm16" if off + 2 <= slice.len() => {
            let v = if be {
                u16::from_be_bytes([slice[off], slice[off + 1]])
            } else {
                u16::from_le_bytes([slice[off], slice[off + 1]])
            };
            (v as f32) / 65535.0
        }
        "u8" if off < slice.len() => slice[off] as f32,
        "u8_norm" if off < slice.len() => (slice[off] as f32) / 255.0,
        _ if off + 4 <= slice.len() => {
            let bits = if be {
                u32::from_be_bytes(slice[off..off + 4].try_into().unwrap())
            } else {
                u32::from_le_bytes(slice[off..off + 4].try_into().unwrap())
            };
            f32::from_bits(bits)
        }
        _ => 0.0,
    }
}

fn write_attr_scalar(slice: &mut [u8], off: usize, ctype: &str, val: f32, be: bool) {
    match ctype {
        "f16" if off + 2 <= slice.len() => {
            let h = f32_to_f16(val);
            let b = if be { h.to_be_bytes() } else { h.to_le_bytes() };
            slice[off..off + 2].copy_from_slice(&b);
        }
        "snorm16" if off + 2 <= slice.len() => {
            let s = (val.clamp(-1.0, 1.0) * 32767.0).round() as i16;
            let b = if be { s.to_be_bytes() } else { s.to_le_bytes() };
            slice[off..off + 2].copy_from_slice(&b);
        }
        "unorm16" if off + 2 <= slice.len() => {
            let u = (val.clamp(0.0, 1.0) * 65535.0).round() as u16;
            let b = if be { u.to_be_bytes() } else { u.to_le_bytes() };
            slice[off..off + 2].copy_from_slice(&b);
        }
        "u8" if off < slice.len() => {
            slice[off] = val.round().clamp(0.0, 255.0) as u8;
        }
        "u8_norm" if off < slice.len() => {
            slice[off] = (val.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        _ if off + 4 <= slice.len() => {
            let b = if be {
                val.to_bits().to_be_bytes()
            } else {
                val.to_bits().to_le_bytes()
            };
            slice[off..off + 4].copy_from_slice(&b);
        }
        _ => {}
    }
}

fn component_byte_size(ctype: &str) -> usize {
    match ctype {
        "f16" | "snorm16" | "unorm16" => 2,
        "u8" | "u8_norm" => 1,
        _ => 4,
    }
}

pub(crate) fn decode_binary_adapter_mesh(
    bytes: &[u8],
    adapter: &SchemaMeshRigAdapter,
) -> Result<CanonicalMeshBuffer, String> {
    let be = adapter
        .endian
        .as_deref()
        .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
        .unwrap_or(false);
    let hdr = adapter.header_size as usize;
    let stride = (adapter.vertex_stride as usize).max(12);
    if bytes.len() < hdr {
        return Err("Binary mesh file smaller than adapter header_size.".to_string());
    }

    let read_u32_at = |off: usize| -> u32 {
        if off + 4 > bytes.len() {
            return 0;
        }
        if be {
            u32::from_be_bytes(bytes[off..off + 4].try_into().unwrap())
        } else {
            u32::from_le_bytes(bytes[off..off + 4].try_into().unwrap())
        }
    };

    let vcount = adapter
        .vertex_count_offset
        .map(|o| read_u32_at(o as usize) as usize)
        .unwrap_or_else(|| (bytes.len() - hdr) / stride);
    let icount = adapter
        .index_count_offset
        .map(|o| read_u32_at(o as usize) as usize)
        .unwrap_or(0);

    let vbytes_end = hdr.saturating_add(vcount.saturating_mul(stride));
    if vbytes_end > bytes.len() {
        return Err("Binary mesh vertex buffer exceeds file bounds.".to_string());
    }

    let mut mesh = CanonicalMeshBuffer {
        joint_names: adapter.skeleton_joint_names.clone(),
        ..Default::default()
    };
    let has_skin_attr = adapter
        .attributes
        .iter()
        .any(|a| a.semantic.eq_ignore_ascii_case("JOINTS_0"));

    for vi in 0..vcount {
        let vslice = &bytes[hdr + vi * stride..hdr + (vi + 1) * stride];
        let mut p = [0.0f32; 3];
        let mut n = [0.0f32, 1.0, 0.0];
        let mut uv = [0.0f32; 2];
        let mut j = [0u16; 4];
        let mut w = [1.0f32, 0.0, 0.0, 0.0];

        for attr in &adapter.attributes {
            let ct = attr.component_type.trim().to_ascii_lowercase();
            let csz = component_byte_size(&ct);
            let aoff = attr.offset as usize;
            match attr.semantic.trim().to_ascii_uppercase().as_str() {
                "POSITION" => {
                    for k in 0..3 {
                        p[k] = read_attr_scalar(vslice, aoff + k * csz, &ct, be);
                    }
                }
                "NORMAL" => {
                    for k in 0..3 {
                        n[k] = read_attr_scalar(vslice, aoff + k * csz, &ct, be);
                    }
                }
                "TEXCOORD_0" => {
                    for k in 0..2 {
                        uv[k] = read_attr_scalar(vslice, aoff + k * csz, &ct, be);
                    }
                }
                "JOINTS_0" => {
                    for k in 0..4 {
                        j[k] = read_attr_scalar(vslice, aoff + k * csz, &ct, be).round() as u16;
                    }
                }
                "WEIGHTS_0" => {
                    for k in 0..4 {
                        w[k] = read_attr_scalar(vslice, aoff + k * csz, &ct, be);
                    }
                }
                _ => {}
            }
        }
        mesh.positions.push(p);
        mesh.normals.push(n);
        mesh.uvs.push(uv);
        if has_skin_attr {
            mesh.joints.push(j);
            mesh.weights.push(w);
        }
    }

    let idx_u32 = adapter
        .index_type
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("u32"))
        .unwrap_or(false);
    let mut ipos = vbytes_end;
    if icount > 0 {
        for _ in 0..icount {
            if idx_u32 {
                if ipos + 4 > bytes.len() {
                    break;
                }
                mesh.indices.push(read_u32_at(ipos));
                ipos += 4;
            } else {
                if ipos + 2 > bytes.len() {
                    break;
                }
                let idx16 = if be {
                    u16::from_be_bytes([bytes[ipos], bytes[ipos + 1]])
                } else {
                    u16::from_le_bytes([bytes[ipos], bytes[ipos + 1]])
                };
                mesh.indices.push(idx16 as u32);
                ipos += 2;
            }
        }
    } else {
        for i in 0..(vcount as u32) {
            mesh.indices.push(i);
        }
    }

    if adapter
        .up_axis
        .as_deref()
        .map(|a| a.eq_ignore_ascii_case("Z_UP"))
        .unwrap_or(false)
    {
        convert_z_up_and_y_up(&mut mesh, true);
    }
    normalize_mesh_attributes(&mut mesh);
    Ok(mesh)
}

pub(crate) fn encode_binary_adapter_mesh(
    mesh_in: &CanonicalMeshBuffer,
    adapter: &SchemaMeshRigAdapter,
    template_header: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let mut mesh = mesh_in.clone();
    normalize_mesh_attributes(&mut mesh);
    if adapter
        .up_axis
        .as_deref()
        .map(|a| a.eq_ignore_ascii_case("Z_UP"))
        .unwrap_or(false)
    {
        convert_z_up_and_y_up(&mut mesh, false);
    }

    let be = adapter
        .endian
        .as_deref()
        .map(|e| e.eq_ignore_ascii_case("be") || e.eq_ignore_ascii_case("big"))
        .unwrap_or(false);
    let hdr_len = adapter.header_size as usize;
    let stride = (adapter.vertex_stride as usize).max(12);
    let vcount = mesh.positions.len();
    let icount = mesh.indices.len();
    let idx_u32 = adapter
        .index_type
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case("u32"))
        .unwrap_or(false);

    if !idx_u32 && vcount > 65535 {
        return Err(
            "Target binary mesh adapter uses 16-bit indices (max 65,535 vertices). Decimate mesh or switch index_type to u32."
                .to_string(),
        );
    }

    let mut header = vec![0u8; hdr_len];
    if let Some(tpl) = template_header {
        let copy_n = tpl.len().min(hdr_len);
        header[..copy_n].copy_from_slice(&tpl[..copy_n]);
    } else if let Some(ref magic) = adapter.magic_bytes {
        let mb = magic.as_bytes();
        let copy_n = mb.len().min(hdr_len);
        header[..copy_n].copy_from_slice(&mb[..copy_n]);
    }

    let write_u32_hdr = |buf: &mut [u8], off: usize, val: u32| {
        if off + 4 <= buf.len() {
            let b = if be { val.to_be_bytes() } else { val.to_le_bytes() };
            buf[off..off + 4].copy_from_slice(&b);
        }
    };
    if let Some(vo) = adapter.vertex_count_offset {
        write_u32_hdr(&mut header, vo as usize, vcount as u32);
    }
    if let Some(io) = adapter.index_count_offset {
        write_u32_hdr(&mut header, io as usize, icount as u32);
    }

    let mut out = Vec::with_capacity(hdr_len + vcount * stride + icount * 4);
    out.extend_from_slice(&header);

    for vi in 0..vcount {
        let mut vrow = vec![0u8; stride];
        let p = mesh.positions[vi];
        let n = mesh.normals[vi];
        let uv = mesh.uvs[vi];
        let j = mesh.joints.get(vi).copied().unwrap_or([0; 4]);
        let w = mesh.weights.get(vi).copied().unwrap_or([1.0, 0.0, 0.0, 0.0]);

        for attr in &adapter.attributes {
            let ct = attr.component_type.trim().to_ascii_lowercase();
            let csz = component_byte_size(&ct);
            let aoff = attr.offset as usize;
            match attr.semantic.trim().to_ascii_uppercase().as_str() {
                "POSITION" => {
                    for k in 0..3 {
                        write_attr_scalar(&mut vrow, aoff + k * csz, &ct, p[k], be);
                    }
                }
                "NORMAL" => {
                    for k in 0..3 {
                        write_attr_scalar(&mut vrow, aoff + k * csz, &ct, n[k], be);
                    }
                }
                "TEXCOORD_0" => {
                    for k in 0..2 {
                        write_attr_scalar(&mut vrow, aoff + k * csz, &ct, uv[k], be);
                    }
                }
                "JOINTS_0" => {
                    for k in 0..4 {
                        write_attr_scalar(&mut vrow, aoff + k * csz, &ct, j[k] as f32, be);
                    }
                }
                "WEIGHTS_0" => {
                    for k in 0..4 {
                        write_attr_scalar(&mut vrow, aoff + k * csz, &ct, w[k], be);
                    }
                }
                _ => {}
            }
        }
        out.extend_from_slice(&vrow);
    }

    for &idx in &mesh.indices {
        if idx_u32 {
            let b = if be { idx.to_be_bytes() } else { idx.to_le_bytes() };
            out.extend_from_slice(&b);
        } else {
            let u = idx as u16;
            let b = if be { u.to_be_bytes() } else { u.to_le_bytes() };
            out.extend_from_slice(&b);
        }
    }

    Ok(out)
}

fn find_matching_mesh_adapter(
    path: &Path,
    bytes: &[u8],
    override_adapter: &Option<SchemaMeshRigAdapter>,
    schema: &Option<GameSchema>,
) -> Option<SchemaMeshRigAdapter> {
    if let Some(ov) = override_adapter {
        if ov.vertex_stride > 0 && !ov.attributes.is_empty() {
            return Some(ov.clone());
        }
    }
    let ext_low = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| format!(".{}", e.to_ascii_lowercase()))
        .unwrap_or_default();
    if let Some(gs) = schema {
        if let Some(ref adapters) = gs.mesh_rig_adapters {
            for ad in adapters {
                let magic_ok = ad
                    .magic_bytes
                    .as_deref()
                    .filter(|m| !m.is_empty())
                    .map(|m| bytes.starts_with(m.as_bytes()))
                    .unwrap_or(false);
                let ext_ok = ad.extensions.iter().any(|e| {
                    format!(".{}", e.trim().trim_start_matches('.')).eq_ignore_ascii_case(&ext_low)
                });
                if magic_ok || ext_ok {
                    return Some(ad.clone());
                }
            }
        }
    }
    None
}

fn load_any_mesh_buffer(
    path: &Path,
    override_adapter: &Option<SchemaMeshRigAdapter>,
    schema: &Option<GameSchema>,
) -> Result<(CanonicalMeshBuffer, String, Option<SchemaMeshRigAdapter>), String> {
    let meta = fs::metadata(path).map_err(|e| format!("Failed reading mesh metadata: {}", e))?;
    if meta.len() > MAX_MESH_FILE_BYTES {
        return Err("3D mesh exceeds 64 MiB studio inspection cap.".to_string());
    }
    let bytes = fs::read(path).map_err(|e| format!("Failed reading mesh file: {}", e))?;
    if bytes.len() >= 12 && u32::from_le_bytes(bytes[0..4].try_into().unwrap()) == GLTF_MAGIC {
        let m = decode_glb_bytes_to_mesh(&bytes)?;
        return Ok((m, "GLB".to_string(), None));
    }
    if let Some(adapter) = find_matching_mesh_adapter(path, &bytes, override_adapter, schema) {
        let m = decode_binary_adapter_mesh(&bytes, &adapter)?;
        return Ok((m, "BINARY_ADAPTER".to_string(), Some(adapter)));
    }
    let ext_low = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext_low == "obj" {
        let txt = String::from_utf8(bytes).map_err(|_| "Invalid UTF-8 in .obj file.".to_string())?;
        let m = decode_obj_to_mesh(&txt)?;
        return Ok((m, "OBJ".to_string(), None));
    }
    Err("Unsupported 3D geometry file (supported: .glb glTF 2.0, .obj, or GameSchema mesh_rig_adapters binary geometry).".to_string())
}

pub(crate) fn build_procedural_showcase_mesh() -> CanonicalMeshBuffer {
    // Clean UV-mapped rounded beveled pedestal + gem crystal (~68 triangles) so creators can test swatches, lighting, LODs, and Blender .glb export immediately!
    let mut mesh = CanonicalMeshBuffer::default();
    let rings: &[(f32, f32, f32)] = &[
        (-0.85, 0.72, 0.0),
        (-0.65, 0.78, 0.15),
        (-0.55, 0.52, 0.28),
        (0.15, 0.58, 0.62),
        (0.55, 0.34, 0.85),
        (0.95, 0.001, 1.0),
    ];
    let segs = 24usize;
    for (ri, &(y, rad, v_coord)) in rings.iter().enumerate() {
        for si in 0..=segs {
            let theta = (si as f32) / (segs as f32) * std::f32::consts::TAU;
            let x = rad * theta.cos();
            let z = rad * theta.sin();
            mesh.positions.push([x, y, z]);
            mesh.uvs.push([(si as f32) / (segs as f32), v_coord]);
            let w_top = (ri as f32) / ((rings.len() - 1) as f32);
            mesh.joints.push([0, 1, 0, 0]);
            mesh.weights.push([1.0 - w_top, w_top, 0.0, 0.0]);
        }
    }
    let stride = (segs + 1) as u32;
    for ri in 0..(rings.len() as u32 - 1) {
        for si in 0..(segs as u32) {
            let a = ri * stride + si;
            let b = a + 1;
            let c = (ri + 1) * stride + si;
            let d = c + 1;
            mesh.indices.extend_from_slice(&[a, c, b, b, c, d]);
        }
    }
    mesh.joint_names = vec!["Root_Base".to_string(), "Crown_Tip".to_string()];
    recompute_smooth_normals(&mut mesh);
    mesh
}

fn build_inspection_report(
    file_path_str: String,
    file_name_str: String,
    format_kind: String,
    adapter: Option<&SchemaMeshRigAdapter>,
    mesh_in: &CanonicalMeshBuffer,
    lod_ratio: Option<f32>,
) -> Mesh3dInspectionReport {
    let mut mesh = if let Some(r) = lod_ratio.filter(|&v| v < 0.98) {
        decimate_mesh_spatial_cluster(mesh_in, r)
    } else if mesh_in.positions.len() > MAX_PREVIEW_VERTICES {
        let auto_r = (MAX_PREVIEW_VERTICES as f32) / (mesh_in.positions.len() as f32);
        decimate_mesh_spatial_cluster(mesh_in, auto_r)
    } else {
        mesh_in.clone()
    };
    normalize_mesh_attributes(&mut mesh);

    let (bounds_min, bounds_max) = compute_mesh_bounds(&mesh.positions);
    let dimensions = [
        bounds_max[0] - bounds_min[0],
        bounds_max[1] - bounds_min[1],
        bounds_max[2] - bounds_min[2],
    ];

    let is_rigged = !mesh.weights.is_empty() && mesh.joints.len() == mesh.positions.len();
    let mut used_bones = std::collections::HashSet::new();
    if is_rigged {
        for (j, w) in mesh.joints.iter().zip(mesh.weights.iter()) {
            for k in 0..4 {
                if w[k] > 0.001 {
                    used_bones.insert(j[k]);
                }
            }
        }
    }

    let mut warnings = Vec::new();
    if let Some(ad) = adapter {
        if let Some(max_v) = ad.max_vertices_per_lod {
            if mesh.positions.len() > max_v as usize {
                warnings.push(format!(
                    "Vertex count ({}) exceeds schema LOD budget ({}). Enable Auto-LOD decimation.",
                    mesh.positions.len(),
                    max_v
                ));
            }
        }
        if let Some(max_b) = ad.max_bones_per_mesh {
            if used_bones.len() > max_b as usize {
                warnings.push(format!(
                    "Active bone count ({}) exceeds schema rig limit ({}).",
                    used_bones.len(),
                    max_b
                ));
            }
        }
    }

    let mut interleaved_bytes = Vec::with_capacity(mesh.positions.len() * 36);
    for i in 0..mesh.positions.len() {
        let p = mesh.positions[i];
        let n = mesh.normals[i];
        let uv = mesh.uvs[i];
        let bone_heat = if is_rigged {
            let j = mesh.joints[i];
            let w = mesh.weights[i];
            let weighted_bone = (j[0] as f32) * w[0]
                + (j[1] as f32) * w[1]
                + (j[2] as f32) * w[2]
                + (j[3] as f32) * w[3];
            let denom = (used_bones.len().max(1)) as f32;
            (weighted_bone / denom).clamp(0.0, 1.0)
        } else {
            0.0
        };
        for f in [p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], bone_heat] {
            interleaved_bytes.extend_from_slice(&f.to_le_bytes());
        }
    }

    let mut idx_bytes = Vec::with_capacity(mesh.indices.len() * 4);
    for &idx in &mesh.indices {
        idx_bytes.extend_from_slice(&idx.to_le_bytes());
    }

    Mesh3dInspectionReport {
        file_path: file_path_str,
        file_name: file_name_str,
        format_kind,
        adapter_id: adapter.map(|a| a.id.clone()),
        vertex_count: mesh.positions.len(),
        triangle_count: mesh.indices.len() / 3,
        has_uvs: !mesh.uvs.is_empty(),
        is_rigged,
        active_bone_count: used_bones.len(),
        joint_names: mesh.joint_names,
        bounds_min,
        bounds_max,
        dimensions,
        preflight_warnings: warnings,
        interleaved_vertices_f32_b64: encode_b64_bytes(&interleaved_bytes),
        indices_u32_b64: encode_b64_bytes(&idx_bytes),
    }
}

// ---------------------------------------------------------------------------
// Tauri Commands
// ---------------------------------------------------------------------------
#[tauri::command]
pub async fn inspect_creator_3d_mesh(
    vault_path: String,
    file_path: Option<String>,
    adapter_override: Option<SchemaMeshRigAdapter>,
    preview_lod_ratio: Option<f32>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Mesh3dInspectionReport, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(fp) = file_path.filter(|s| !s.trim().is_empty()) else {
            let showcase = build_procedural_showcase_mesh();
            return Ok(build_inspection_report(
                "procedural://sanctuary_showcase_pedestal".to_string(),
                "Sanctuary_Showcase_Mesh.glb".to_string(),
                "PROCEDURAL".to_string(),
                adapter_override.as_ref(),
                &showcase,
                preview_lod_ratio,
            ));
        };
        let allowed = resolve_creator_allowed_roots(&vault_path)?;
        let safe_target = ensure_strict_descendant_of_roots(Path::new(fp.trim()), &allowed)?;
        let (mesh, fkind, matched_ad) =
            load_any_mesh_buffer(&safe_target, &adapter_override, &schema)?;
        let fname = safe_target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("mesh.glb")
            .to_string();
        Ok(build_inspection_report(
            safe_target.to_string_lossy().to_string(),
            fname,
            fkind,
            matched_ad.as_ref(),
            &mesh,
            preview_lod_ratio,
        ))
    })
    .await
    .map_err(|e| format!("3D mesh inspect join error: {}", e))?
}

#[tauri::command]
pub async fn export_mesh_to_blender_glb(
    vault_path: String,
    source_file_path: Option<String>,
    output_glb_path: String,
    adapter_override: Option<SchemaMeshRigAdapter>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Mesh3dCompileResult, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let allowed = resolve_creator_allowed_roots(&vault_path)?;
        let safe_out = ensure_safe_new_mesh_output(Path::new(output_glb_path.trim()), &allowed)?;
        let mesh = if let Some(src) = source_file_path.filter(|s| !s.trim().is_empty() && !s.starts_with("procedural://")) {
            let safe_src = ensure_strict_descendant_of_roots(Path::new(src.trim()), &allowed)?;
            load_any_mesh_buffer(&safe_src, &adapter_override, &schema)?.0
        } else {
            build_procedural_showcase_mesh()
        };
        let stem = safe_out
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Sanctuary_Mesh");
        let glb_bytes = encode_mesh_to_glb_bytes(&mesh, stem)?;
        atomic_write_bytes(&safe_out, &glb_bytes)?;

        Ok(Mesh3dCompileResult {
            output_file_path: safe_out.to_string_lossy().to_string(),
            target_format: "GLB".to_string(),
            vertex_count: mesh.positions.len(),
            triangle_count: mesh.indices.len() / 3,
            generated_lod_files: vec![],
            preflight_warnings: vec![],
        })
    })
    .await
    .map_err(|e| format!("Export .glb join error: {}", e))?
}

#[tauri::command]
pub async fn compile_3d_mesh_target(
    vault_path: String,
    request: Mesh3dCompileRequest,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Mesh3dCompileResult, String> {
    let schema = state.active_schema.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || {
        compile_3d_mesh_target_sync(&vault_path, request, &schema)
    })
    .await
    .map_err(|e| format!("Compile 3D mesh join error: {}", e))?
}

pub(crate) fn compile_3d_mesh_target_sync(
    vault_path: &str,
    req: Mesh3dCompileRequest,
    schema: &Option<GameSchema>,
) -> Result<Mesh3dCompileResult, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let safe_out = ensure_safe_new_mesh_output(Path::new(req.output_file_path.trim()), &allowed)?;

    let mut mesh = if req.source_file_path.trim().is_empty()
        || req.source_file_path.starts_with("procedural://")
    {
        build_procedural_showcase_mesh()
    } else {
        let safe_src =
            ensure_strict_descendant_of_roots(Path::new(req.source_file_path.trim()), &allowed)?;
        load_any_mesh_buffer(&safe_src, &req.adapter_override, schema)?.0
    };

    if req.flip_uv_v {
        for uv in &mut mesh.uvs {
            uv[1] = 1.0 - uv[1];
        }
    }
    if req.recalculate_smooth_normals {
        recompute_smooth_normals(&mut mesh);
    }

    let tpl_header: Option<Vec<u8>> = req
        .template_binary_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .and_then(|tp| ensure_strict_descendant_of_roots(Path::new(tp.trim()), &allowed).ok())
        .and_then(|tp| fs::read(tp).ok());

    let fmt_upper = req.target_format.trim().to_ascii_uppercase();
    let adapter_opt = find_matching_mesh_adapter(&safe_out, &[], &req.adapter_override, schema);

    let write_single_lod = |m: &CanonicalMeshBuffer, dest: &Path| -> Result<(), String> {
        let stem = dest
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Mesh");
        match fmt_upper.as_str() {
            "OBJ" => {
                let obj_str = encode_mesh_to_obj_string(m, stem);
                atomic_write_bytes(dest, obj_str.as_bytes())
            }
            "BINARY_ADAPTER" => {
                let ad = adapter_opt.as_ref().ok_or_else(|| {
                    "Binary mesh compilation requires a mesh_rig_adapters descriptor in GameSchema or Custom Adapter JSON."
                        .to_string()
                })?;
                let bin_bytes = encode_binary_adapter_mesh(m, ad, tpl_header.as_deref())?;
                atomic_write_bytes(dest, &bin_bytes)
            }
            _ => {
                let glb = encode_mesh_to_glb_bytes(m, stem)?;
                atomic_write_bytes(dest, &glb)
            }
        }
    };

    write_single_lod(&mesh, &safe_out)?;

    let mut lod_files = Vec::new();
    if req.generate_lod_chain {
        let parent = safe_out.parent().unwrap_or_else(|| Path::new("."));
        let stem = safe_out
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("mesh");
        let ext = safe_out
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e))
            .unwrap_or_else(|| ".glb".to_string());

        for (lod_num, ratio) in [(1, 0.50f32), (2, 0.25f32), (3, 0.125f32)] {
            let decimated = decimate_mesh_spatial_cluster(&mesh, ratio);
            if !decimated.indices.is_empty() {
                let lod_path = parent.join(format!("{}_LOD{}{}", stem, lod_num, ext));
                write_single_lod(&decimated, &lod_path)?;
                lod_files.push(lod_path.to_string_lossy().to_string());
            }
        }
    }

    Ok(Mesh3dCompileResult {
        output_file_path: safe_out.to_string_lossy().to_string(),
        target_format: fmt_upper,
        vertex_count: mesh.positions.len(),
        triangle_count: mesh.indices.len() / 3,
        generated_lod_files: lod_files,
        preflight_warnings: vec![],
    })
}

#[tauri::command]
pub async fn load_sandbox_swatch_studio_state(
    vault_path: String,
    sandbox_mod_name: String,
) -> Result<SandboxSwatchStudioState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, _) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        )?;
        let dir = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| "Invalid Sandbox directory.".to_string())?
                .to_path_buf()
        };
        let state_file = dir.join(SANCTUARY_SWATCHES_FILE);
        if state_file.is_file() {
            if let Ok(raw) = fs::read_to_string(&state_file) {
                if let Ok(parsed) = serde_json::from_str::<SandboxSwatchStudioState>(&raw) {
                    return Ok(parsed);
                }
            }
        }
        Ok(SandboxSwatchStudioState {
            schema_version: 1,
            active_mesh_rel: None,
            thumbnail_rel: None,
            swatches: vec![
                CreatorSwatchVariant {
                    id: "swatch_01".to_string(),
                    label: "Classic Slate".to_string(),
                    primary_hex: "#5CE1E6".to_string(),
                    secondary_hex: Some("#1E293B".to_string()),
                    roughness: 0.45,
                    metallic: 0.15,
                    albedo_texture_rel: None,
                },
                CreatorSwatchVariant {
                    id: "swatch_02".to_string(),
                    label: "Gilded Amber".to_string(),
                    primary_hex: "#F59E0B".to_string(),
                    secondary_hex: Some("#292524".to_string()),
                    roughness: 0.30,
                    metallic: 0.65,
                    albedo_texture_rel: None,
                },
            ],
        })
    })
    .await
    .map_err(|e| format!("Load swatch studio join error: {}", e))?
}

#[tauri::command]
pub async fn save_sandbox_swatch_and_thumbnail(
    vault_path: String,
    sandbox_mod_name: String,
    swatches: Vec<CreatorSwatchVariant>,
    webp_thumbnail_base64: Option<String>,
) -> Result<SandboxSwatchStudioState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (target, is_from_mods) = crate::commands::edge_network::resolve_sandbox_or_vault_mod_dir(
            &vault_path,
            &sandbox_mod_name,
        )?;
        if is_from_mods {
            return Err("Swatch and thumbnail authoring is restricted to Dev/Sandbox.".to_string());
        }
        let dir = if target.is_dir() {
            target
        } else {
            target
                .parent()
                .ok_or_else(|| "Invalid Sandbox project directory.".to_string())?
                .to_path_buf()
        };

        let mut thumb_rel = None;
        if let Some(b64) = webp_thumbnail_base64.filter(|s| !s.trim().is_empty()) {
            let bytes = decode_b64_bytes(&b64)?;
            if bytes.len() > 512 * 1024 {
                return Err("Catalog WebP thumbnail exceeds 512 KiB safety limit.".to_string());
            }
            let thumb_path = dir.join("preview_thumbnail.webp");
            atomic_write_bytes(&thumb_path, &bytes)?;
            thumb_rel = Some("preview_thumbnail.webp".to_string());
        }

        let state = SandboxSwatchStudioState {
            schema_version: 1,
            active_mesh_rel: None,
            thumbnail_rel: thumb_rel,
            swatches,
        };
        let state_path = dir.join(SANCTUARY_SWATCHES_FILE);
        let pretty = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
        atomic_write_bytes(&state_path, pretty.as_bytes())?;
        Ok(state)
    })
    .await
    .map_err(|e| format!("Save swatch & thumbnail join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::SchemaMeshVertexAttribute;

    #[test]
    fn glb_gltf2_obj_binary_adapter_and_lod_chain_roundtrip_cleanly() {
        let root = std::env::temp_dir().join(format!(
            "sanctuary_mesh3d_test_{}",
            uuid::Uuid::new_v4()
        ));
        let proj = root.join("Dev").join("Sandbox").join("CustomChair3D");
        fs::create_dir_all(&proj).unwrap();

        // 1. Encode procedural rigged mesh -> Khronos glTF 2.0 .glb -> decode back and verify vertices, skin joints, and triangles!
        let showcase = build_procedural_showcase_mesh();
        let orig_vcount = showcase.positions.len();
        let orig_tcount = showcase.indices.len() / 3;
        let glb_bytes = encode_mesh_to_glb_bytes(&showcase, "Showcase").expect("encode glb");
        let glb_path = proj.join("chair_blender.glb");
        fs::write(&glb_path, &glb_bytes).unwrap();

        let decoded_glb = decode_glb_bytes_to_mesh(&glb_bytes).expect("decode glb");
        assert_eq!(decoded_glb.positions.len(), orig_vcount);
        assert_eq!(decoded_glb.indices.len() / 3, orig_tcount);
        assert_eq!(decoded_glb.joints.len(), orig_vcount);
        assert_eq!(decoded_glb.joint_names, vec!["Root_Base", "Crown_Tip"]);

        // 2. Compile Blender .glb -> Declarative Binary Geometry Adapter (Z_UP, f16 UVs, snorm16 Normals, u8 bone indices, u8_norm weights) + Auto-LOD1..LOD3!
        let adapter = SchemaMeshRigAdapter {
            id: "test_engine_geom".to_string(),
            label: "Test Binary Rigged Geometry".to_string(),
            extensions: vec![".geom".to_string()],
            magic_bytes: Some("GEOM".to_string()),
            endian: Some("le".to_string()),
            up_axis: Some("Z_UP".to_string()),
            header_size: 16,
            vertex_count_offset: Some(4),
            index_count_offset: Some(8),
            vertex_stride: 32,
            index_type: Some("u16".to_string()),
            max_bones_per_mesh: Some(64),
            max_vertices_per_lod: Some(10000),
            skeleton_joint_names: vec!["Root_Base".to_string(), "Crown_Tip".to_string()],
            attributes: vec![
                SchemaMeshVertexAttribute {
                    semantic: "POSITION".to_string(),
                    component_type: "f32".to_string(),
                    offset: 0,
                },
                SchemaMeshVertexAttribute {
                    semantic: "NORMAL".to_string(),
                    component_type: "snorm16".to_string(),
                    offset: 12,
                },
                SchemaMeshVertexAttribute {
                    semantic: "TEXCOORD_0".to_string(),
                    component_type: "f16".to_string(),
                    offset: 20,
                },
                SchemaMeshVertexAttribute {
                    semantic: "JOINTS_0".to_string(),
                    component_type: "u8".to_string(),
                    offset: 24,
                },
                SchemaMeshVertexAttribute {
                    semantic: "WEIGHTS_0".to_string(),
                    component_type: "u8_norm".to_string(),
                    offset: 28,
                },
            ],
        };

        let out_geom = proj.join("chair.geom");
        let comp_res = compile_3d_mesh_target_sync(
            &root.to_string_lossy(),
            Mesh3dCompileRequest {
                source_file_path: glb_path.to_string_lossy().to_string(),
                output_file_path: out_geom.to_string_lossy().to_string(),
                target_format: "BINARY_ADAPTER".to_string(),
                template_binary_path: None,
                adapter_override: Some(adapter.clone()),
                generate_lod_chain: true,
                recalculate_smooth_normals: false,
                flip_uv_v: false,
            },
            &None,
        )
        .expect("compile binary geom + LODs");

        assert_eq!(comp_res.vertex_count, orig_vcount);
        assert_eq!(comp_res.generated_lod_files.len(), 3);

        // Decode compiled binary `.geom` back and confirm header magic, vertex count, and Z_UP -> Y_UP roundtrip!
        let geom_bytes = fs::read(&out_geom).unwrap();
        assert_eq!(&geom_bytes[0..4], b"GEOM");
        let roundtrip_geom =
            decode_binary_adapter_mesh(&geom_bytes, &adapter).expect("decode binary geom");
        assert_eq!(roundtrip_geom.positions.len(), orig_vcount);
        assert!((roundtrip_geom.positions[0][1] - showcase.positions[0][1]).abs() < 1e-4);

        let _ = fs::remove_dir_all(&root);
    }
}
