use crate::utils::{atomic_write_bytes, ensure_strict_descendant_of_roots};
use flate2::read::ZlibDecoder;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use super::table_studio::resolve_creator_allowed_roots;

const MAX_TEXTURE_DIM: u32 = 8192;
const MAX_AUDIO_FILE_BYTES: u64 = 128 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextureInspectionReport {
    pub file_path: String,
    pub file_name: String,
    pub container_kind: String,
    pub pixel_format: String,
    pub width: u32,
    pub height: u32,
    pub mip_count: u32,
    pub is_power_of_two: bool,
    pub has_transparent_pixels: bool,
    pub r_range: [u8; 2],
    pub g_range: [u8; 2],
    pub b_range: [u8; 2],
    pub a_range: [u8; 2],
    pub preview_png_data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextureCompileRequest {
    pub source_file_path: Option<String>,
    pub raw_rgba_base64: Option<String>,
    pub raw_width: Option<u32>,
    pub raw_height: Option<u32>,
    pub output_file_path: String,
    pub output_format: String,
    pub generate_mipmaps: bool,
    pub enforce_power_of_two: bool,
    pub fix_alpha_edge_bleed: bool,
    pub flip_y: bool,
    pub invert_green_channel: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PbrChannelSourceInput {
    pub file_path: Option<String>,
    pub source_channel: String, // "R" | "G" | "B" | "A" | "LUMA"
    pub fallback_value: u8,
    pub invert: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PbrChannelPackRequest {
    pub output_file_path: String,
    pub output_format: String,
    pub target_width: Option<u32>,
    pub target_height: Option<u32>,
    pub generate_mipmaps: bool,
    pub enforce_power_of_two: bool,
    pub r_channel: PbrChannelSourceInput,
    pub g_channel: PbrChannelSourceInput,
    pub b_channel: PbrChannelSourceInput,
    pub a_channel: PbrChannelSourceInput,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextureCompileResult {
    pub output_file_path: String,
    pub output_format: String,
    pub width: u32,
    pub height: u32,
    pub mip_count: u32,
    pub size_bytes: u64,
    pub preview_png_data_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioLoopInspectionReport {
    pub file_path: String,
    pub file_name: String,
    pub format: String,
    pub sample_rate: u32,
    pub channels: u16,
    pub bits_per_sample: u16,
    pub total_samples: u64,
    pub duration_seconds: f64,
    pub has_loop_points: bool,
    pub loop_start_sample: u64,
    pub loop_end_sample: u64,
}

// ---------------------------------------------------------------------------
// Base64 helpers (Standard RFC 4648)
// ---------------------------------------------------------------------------
fn encode_b64(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn decode_b64(input: &str) -> Result<Vec<u8>, String> {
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
            _ => return Err("Invalid base64 character in raw RGBA buffer.".to_string()),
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

// ---------------------------------------------------------------------------
// Pure-Rust Lossless PNG RGBA8 Encoder & Decoder (using flate2 + crc32fast)
// ---------------------------------------------------------------------------
fn write_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    let mut hasher = crc32fast::Hasher::new();
    hasher.update(chunk_type);
    hasher.update(data);
    out.extend_from_slice(&hasher.finalize().to_be_bytes());
}

pub(crate) fn encode_rgba8_to_png(width: u32, height: u32, rgba: &[u8]) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || rgba.len() < (width as usize) * (height as usize) * 4 {
        return Err("Invalid RGBA8 buffer dimensions for PNG encoding.".to_string());
    }
    let mut out = Vec::with_capacity((width as usize) * (height as usize) + 128);
    out.extend_from_slice(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]);

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8); // bit depth 8
    ihdr.push(6); // color type 6 = RGBA
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace = none
    write_png_chunk(&mut out, b"IHDR", &ihdr);

    let row_bytes = (width as usize) * 4;
    let mut raw_scanlines = Vec::with_capacity((row_bytes + 1) * (height as usize));
    for y in 0..(height as usize) {
        raw_scanlines.push(0u8); // Filter type 0 (None)
        let start = y * row_bytes;
        raw_scanlines.extend_from_slice(&rgba[start..start + row_bytes]);
    }

    let mut encoder = ZlibEncoder::new(Vec::new(), Compression::fast());
    encoder
        .write_all(&raw_scanlines)
        .map_err(|e| format!("PNG zlib compress failed: {}", e))?;
    let idat = encoder
        .finish()
        .map_err(|e| format!("PNG zlib finish failed: {}", e))?;
    write_png_chunk(&mut out, b"IDAT", &idat);
    write_png_chunk(&mut out, b"IEND", &[]);
    Ok(out)
}

fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let p = (a as i32) + (b as i32) - (c as i32);
    let pa = (p - (a as i32)).abs();
    let pb = (p - (b as i32)).abs();
    let pc = (p - (c as i32)).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

pub(crate) fn decode_png_to_rgba8(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    if !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err("Not a valid PNG signature.".to_string());
    }
    let mut pos = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut bit_depth = 0u8;
    let mut color_type = 0u8;
    let mut interlace = 0u8;
    let mut palette: Vec<[u8; 3]> = Vec::new();
    let mut trns: Vec<u8> = Vec::new();
    let mut idat_stream = Vec::new();

    while pos + 12 <= bytes.len() {
        let len = u32::from_be_bytes(bytes[pos..pos + 4].try_into().unwrap()) as usize;
        let ctype = &bytes[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.saturating_add(len);
        if data_end + 4 > bytes.len() {
            break;
        }
        let cdata = &bytes[data_start..data_end];
        match ctype {
            b"IHDR" if cdata.len() >= 13 => {
                width = u32::from_be_bytes(cdata[0..4].try_into().unwrap());
                height = u32::from_be_bytes(cdata[4..8].try_into().unwrap());
                bit_depth = cdata[8];
                color_type = cdata[9];
                interlace = cdata[12];
            }
            b"PLTE" => {
                for rgb in cdata.chunks_exact(3) {
                    palette.push([rgb[0], rgb[1], rgb[2]]);
                }
            }
            b"tRNS" => {
                trns = cdata.to_vec();
            }
            b"IDAT" => {
                idat_stream.extend_from_slice(cdata);
            }
            b"IEND" => break,
            _ => {}
        }
        pos = data_end + 4;
    }

    if width == 0 || height == 0 || width > MAX_TEXTURE_DIM || height > MAX_TEXTURE_DIM {
        return Err("Unsupported PNG dimensions.".to_string());
    }
    if bit_depth != 8 || interlace != 0 {
        return Err("Standalone PNG decoder requires 8-bit non-interlaced PNG (or pass via Studio Canvas).".to_string());
    }
    let bpp = match color_type {
        0 => 1usize, // Grayscale
        2 => 3usize, // RGB
        3 => 1usize, // Indexed
        4 => 2usize, // Grayscale + Alpha
        6 => 4usize, // RGBA
        _ => return Err("Unsupported PNG color type.".to_string()),
    };

    let mut decoder = ZlibDecoder::new(&idat_stream[..]);
    let mut decompressed = Vec::new();
    decoder
        .read_to_end(&mut decompressed)
        .map_err(|e| format!("PNG IDAT decompress failed: {}", e))?;

    let stride = (width as usize) * bpp;
    let expected = (stride + 1) * (height as usize);
    if decompressed.len() < expected {
        return Err("Truncated PNG scanline buffer.".to_string());
    }

    let mut recon = vec![0u8; stride * (height as usize)];
    for y in 0..(height as usize) {
        let ftype = decompressed[y * (stride + 1)];
        let src_row = &decompressed[y * (stride + 1) + 1..(y + 1) * (stride + 1)];
        let row_off = y * stride;
        for x in 0..stride {
            let raw = src_row[x];
            let a = if x >= bpp { recon[row_off + x - bpp] } else { 0 };
            let b = if y > 0 { recon[(y - 1) * stride + x] } else { 0 };
            let c = if y > 0 && x >= bpp {
                recon[(y - 1) * stride + x - bpp]
            } else {
                0
            };
            let val = match ftype {
                0 => raw,
                1 => raw.wrapping_add(a),
                2 => raw.wrapping_add(b),
                3 => raw.wrapping_add((((a as u16) + (b as u16)) / 2) as u8),
                4 => raw.wrapping_add(paeth_predictor(a, b, c)),
                _ => raw,
            };
            recon[row_off + x] = val;
        }
    }

    let mut rgba = Vec::with_capacity((width as usize) * (height as usize) * 4);
    match color_type {
        6 => rgba.extend_from_slice(&recon),
        2 => {
            for px in recon.chunks_exact(3) {
                rgba.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
        }
        0 => {
            for &g in &recon {
                rgba.extend_from_slice(&[g, g, g, 255]);
            }
        }
        4 => {
            for px in recon.chunks_exact(2) {
                rgba.extend_from_slice(&[px[0], px[0], px[0], px[1]]);
            }
        }
        3 => {
            for &idx in &recon {
                let rgb = palette.get(idx as usize).copied().unwrap_or([0, 0, 0]);
                let alpha = trns.get(idx as usize).copied().unwrap_or(255);
                rgba.extend_from_slice(&[rgb[0], rgb[1], rgb[2], alpha]);
            }
        }
        _ => {}
    }

    Ok((width, height, rgba))
}

// ---------------------------------------------------------------------------
// Pure-Rust TGA (24-bit / 32-bit Uncompressed & RLE) Encoder & Decoder
// ---------------------------------------------------------------------------
fn decode_tga_to_rgba8(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    if bytes.len() < 18 {
        return Err("Truncated TGA header.".to_string());
    }
    let id_len = bytes[0] as usize;
    let img_type = bytes[2];
    let width = u16::from_le_bytes([bytes[12], bytes[13]]) as u32;
    let height = u16::from_le_bytes([bytes[14], bytes[15]]) as u32;
    let bpp = bytes[16];
    let desc = bytes[17];
    let top_origin = (desc & 0x20) != 0;

    if !matches!(img_type, 2 | 10) || !matches!(bpp, 24 | 32) || width == 0 || height == 0 {
        return Err("TGA decoder supports 24/32-bit truecolor uncompressed or RLE images.".to_string());
    }
    let bytes_per_px = (bpp / 8) as usize;
    let total_px = (width as usize) * (height as usize);
    let mut raw_rgba = Vec::with_capacity(total_px * 4);
    let mut pos = 18 + id_len;

    if img_type == 2 {
        for _ in 0..total_px {
            if pos + bytes_per_px > bytes.len() {
                break;
            }
            let b = bytes[pos];
            let g = bytes[pos + 1];
            let r = bytes[pos + 2];
            let a = if bytes_per_px == 4 { bytes[pos + 3] } else { 255 };
            raw_rgba.extend_from_slice(&[r, g, b, a]);
            pos += bytes_per_px;
        }
    } else {
        while raw_rgba.len() < total_px * 4 && pos < bytes.len() {
            let packet = bytes[pos];
            pos += 1;
            let count = ((packet & 0x7F) as usize) + 1;
            if (packet & 0x80) != 0 {
                if pos + bytes_per_px > bytes.len() {
                    break;
                }
                let px = [
                    bytes[pos + 2],
                    bytes[pos + 1],
                    bytes[pos],
                    if bytes_per_px == 4 { bytes[pos + 3] } else { 255 },
                ];
                pos += bytes_per_px;
                for _ in 0..count {
                    if raw_rgba.len() < total_px * 4 {
                        raw_rgba.extend_from_slice(&px);
                    }
                }
            } else {
                for _ in 0..count {
                    if pos + bytes_per_px > bytes.len() || raw_rgba.len() >= total_px * 4 {
                        break;
                    }
                    raw_rgba.extend_from_slice(&[
                        bytes[pos + 2],
                        bytes[pos + 1],
                        bytes[pos],
                        if bytes_per_px == 4 { bytes[pos + 3] } else { 255 },
                    ]);
                    pos += bytes_per_px;
                }
            }
        }
    }
    raw_rgba.resize(total_px * 4, 0);

    if !top_origin {
        let row_bytes = (width as usize) * 4;
        let mut flipped = vec![0u8; raw_rgba.len()];
        for y in 0..(height as usize) {
            let src_y = (height as usize) - 1 - y;
            flipped[y * row_bytes..(y + 1) * row_bytes]
                .copy_from_slice(&raw_rgba[src_y * row_bytes..(src_y + 1) * row_bytes]);
        }
        raw_rgba = flipped;
    }

    Ok((width, height, raw_rgba))
}

fn encode_rgba8_to_tga(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(18 + rgba.len());
    out.push(0); // id length
    out.push(0); // color map type
    out.push(2); // uncompressed true-color
    out.extend_from_slice(&[0u8; 5]);
    out.extend_from_slice(&0u16.to_le_bytes()); // x origin
    out.extend_from_slice(&0u16.to_le_bytes()); // y origin
    out.extend_from_slice(&(width as u16).to_le_bytes());
    out.extend_from_slice(&(height as u16).to_le_bytes());
    out.push(32); // 32-bit BGRA
    out.push(0x28); // top-left origin (0x20) + 8-bit alpha (0x08)
    for px in rgba.chunks_exact(4) {
        out.extend_from_slice(&[px[2], px[1], px[0], px[3]]);
    }
    out
}

// ---------------------------------------------------------------------------
// Pure-Rust BC1 (DXT1), BC3 (DXT5), BC4, BC5 Block Codecs & DDS / KTX2 I/O
// ---------------------------------------------------------------------------
fn rgb565_to_rgb8(c: u16) -> [u8; 3] {
    let r = (((c >> 11) & 0x1F) * 255 + 15) / 31;
    let g = (((c >> 5) & 0x3F) * 255 + 31) / 63;
    let b = ((c & 0x1F) * 255 + 15) / 31;
    [r as u8, g as u8, b as u8]
}

fn rgb8_to_rgb565(r: u8, g: u8, b: u8) -> u16 {
    let r5 = ((r as u16) * 31 + 127) / 255;
    let g6 = ((g as u16) * 63 + 127) / 255;
    let b5 = ((b as u16) * 31 + 127) / 255;
    (r5 << 11) | (g6 << 5) | b5
}

fn decode_bc1_color_block(block: &[u8; 8], opaque_mode_always: bool) -> [[u8; 4]; 16] {
    let c0 = u16::from_le_bytes([block[0], block[1]]);
    let c1 = u16::from_le_bytes([block[2], block[3]]);
    let idx_bits = u32::from_le_bytes([block[4], block[5], block[6], block[7]]);
    let rgb0 = rgb565_to_rgb8(c0);
    let rgb1 = rgb565_to_rgb8(c1);

    let mut palette = [[0u8; 4]; 4];
    palette[0] = [rgb0[0], rgb0[1], rgb0[2], 255];
    palette[1] = [rgb1[0], rgb1[1], rgb1[2], 255];
    if c0 > c1 || opaque_mode_always {
        for ch in 0..3 {
            palette[2][ch] = ((2 * (rgb0[ch] as u16) + (rgb1[ch] as u16) + 1) / 3) as u8;
            palette[3][ch] = (((rgb0[ch] as u16) + 2 * (rgb1[ch] as u16) + 1) / 3) as u8;
        }
        palette[2][3] = 255;
        palette[3][3] = 255;
    } else {
        for ch in 0..3 {
            palette[2][ch] = (((rgb0[ch] as u16) + (rgb1[ch] as u16)) / 2) as u8;
        }
        palette[2][3] = 255;
        palette[3] = [0, 0, 0, 0];
    }

    let mut out = [[0u8; 4]; 16];
    for i in 0..16 {
        let code = ((idx_bits >> (i * 2)) & 0x03) as usize;
        out[i] = palette[code];
    }
    out
}

fn decode_bc4_alpha_block(block: &[u8; 8]) -> [u8; 16] {
    let a0 = block[0];
    let a1 = block[1];
    let mut pal = [0u8; 8];
    pal[0] = a0;
    pal[1] = a1;
    if a0 > a1 {
        for k in 1..7 {
            pal[k + 1] = (((7 - k as u16) * (a0 as u16) + (k as u16) * (a1 as u16) + 3) / 7) as u8;
        }
    } else {
        for k in 1..5 {
            pal[k + 1] = (((5 - k as u16) * (a0 as u16) + (k as u16) * (a1 as u16) + 2) / 5) as u8;
        }
        pal[6] = 0;
        pal[7] = 255;
    }
    let mut bits = 0u64;
    for i in 0..6 {
        bits |= (block[2 + i] as u64) << (i * 8);
    }
    let mut out = [0u8; 16];
    for i in 0..16 {
        let idx = ((bits >> (i * 3)) & 0x07) as usize;
        out[i] = pal[idx];
    }
    out
}

fn encode_bc1_color_block(pixels: &[[u8; 4]; 16]) -> [u8; 8] {
    let mut min_rgb = [255u8; 3];
    let mut max_rgb = [0u8; 3];
    for px in pixels {
        for ch in 0..3 {
            min_rgb[ch] = min_rgb[ch].min(px[ch]);
            max_rgb[ch] = max_rgb[ch].max(px[ch]);
        }
    }
    // Inset bounding box slightly (1/16th) to reduce block quantization error
    for ch in 0..3 {
        let inset = (max_rgb[ch] - min_rgb[ch]) >> 4;
        min_rgb[ch] = min_rgb[ch].saturating_add(inset);
        max_rgb[ch] = max_rgb[ch].saturating_sub(inset);
    }

    let mut c0 = rgb8_to_rgb565(max_rgb[0], max_rgb[1], max_rgb[2]);
    let mut c1 = rgb8_to_rgb565(min_rgb[0], min_rgb[1], min_rgb[2]);
    if c0 < c1 {
        std::mem::swap(&mut c0, &mut c1);
    }
    if c0 == c1 {
        if c0 > 0 {
            c1 = c0 - 1;
        } else {
            c0 = 1;
        }
    }

    let rgb0 = rgb565_to_rgb8(c0);
    let rgb1 = rgb565_to_rgb8(c1);
    let pal = [
        rgb0,
        rgb1,
        [
            ((2 * (rgb0[0] as u16) + (rgb1[0] as u16) + 1) / 3) as u8,
            ((2 * (rgb0[1] as u16) + (rgb1[1] as u16) + 1) / 3) as u8,
            ((2 * (rgb0[2] as u16) + (rgb1[2] as u16) + 1) / 3) as u8,
        ],
        [
            (((rgb0[0] as u16) + 2 * (rgb1[0] as u16) + 1) / 3) as u8,
            (((rgb0[1] as u16) + 2 * (rgb1[1] as u16) + 1) / 3) as u8,
            (((rgb0[2] as u16) + 2 * (rgb1[2] as u16) + 1) / 3) as u8,
        ],
    ];

    let mut indices = 0u32;
    for (i, px) in pixels.iter().enumerate() {
        let mut best_idx = 0u32;
        let mut best_dist = u32::MAX;
        for (p_idx, p_rgb) in pal.iter().enumerate() {
            let dr = (px[0] as i32) - (p_rgb[0] as i32);
            let dg = (px[1] as i32) - (p_rgb[1] as i32);
            let db = (px[2] as i32) - (p_rgb[2] as i32);
            let dist = (dr * dr + dg * dg + db * db) as u32;
            if dist < best_dist {
                best_dist = dist;
                best_idx = p_idx as u32;
            }
        }
        indices |= best_idx << (i * 2);
    }

    let mut out = [0u8; 8];
    out[0..2].copy_from_slice(&c0.to_le_bytes());
    out[2..4].copy_from_slice(&c1.to_le_bytes());
    out[4..8].copy_from_slice(&indices.to_le_bytes());
    out
}

fn encode_bc4_single_channel_block(vals: &[u8; 16]) -> [u8; 8] {
    let mut min_v = 255u8;
    let mut max_v = 0u8;
    for &v in vals {
        min_v = min_v.min(v);
        max_v = max_v.max(v);
    }
    if max_v == min_v {
        if max_v > 0 {
            min_v = max_v - 1;
        } else {
            max_v = 1;
        }
    }
    let a0 = max_v;
    let a1 = min_v;
    let mut pal = [0u8; 8];
    pal[0] = a0;
    pal[1] = a1;
    for k in 1..7 {
        pal[k + 1] = (((7 - k as u16) * (a0 as u16) + (k as u16) * (a1 as u16) + 3) / 7) as u8;
    }

    let mut bits = 0u64;
    for (i, &v) in vals.iter().enumerate() {
        let mut best_idx = 0u64;
        let mut best_err = u16::MAX;
        for (p_idx, &pv) in pal.iter().enumerate() {
            let err = (v as i16 - pv as i16).unsigned_abs();
            if err < best_err {
                best_err = err;
                best_idx = p_idx as u64;
            }
        }
        bits |= best_idx << (i * 3);
    }

    let mut out = [0u8; 8];
    out[0] = a0;
    out[1] = a1;
    for i in 0..6 {
        out[2 + i] = ((bits >> (i * 8)) & 0xFF) as u8;
    }
    out
}

fn compress_mip_blocks_bc(width: u32, height: u32, rgba: &[u8], bc_mode: &str) -> Vec<u8> {
    let bw = ((width + 3) / 4).max(1) as usize;
    let bh = ((height + 3) / 4).max(1) as usize;
    let block_bytes = match bc_mode {
        "BC1" | "BC4" => 8usize,
        _ => 16usize, // BC3, BC5
    };

    let rows: Vec<Vec<u8>> = (0..bh)
        .into_par_iter()
        .map(|by| {
            let mut row_out = Vec::with_capacity(bw * block_bytes);
            for bx in 0..bw {
                let mut block_px = [[0u8; 4]; 16];
                for py in 0..4 {
                    let sy = (by * 4 + py).min((height as usize) - 1);
                    for px in 0..4 {
                        let sx = (bx * 4 + px).min((width as usize) - 1);
                        let off = (sy * (width as usize) + sx) * 4;
                        block_px[py * 4 + px] = [rgba[off], rgba[off + 1], rgba[off + 2], rgba[off + 3]];
                    }
                }
                match bc_mode {
                    "BC1" => {
                        row_out.extend_from_slice(&encode_bc1_color_block(&block_px));
                    }
                    "BC4" => {
                        let mut r_vals = [0u8; 16];
                        for i in 0..16 {
                            r_vals[i] = block_px[i][0];
                        }
                        row_out.extend_from_slice(&encode_bc4_single_channel_block(&r_vals));
                    }
                    "BC5" => {
                        let mut r_vals = [0u8; 16];
                        let mut g_vals = [0u8; 16];
                        for i in 0..16 {
                            r_vals[i] = block_px[i][0];
                            g_vals[i] = block_px[i][1];
                        }
                        row_out.extend_from_slice(&encode_bc4_single_channel_block(&r_vals));
                        row_out.extend_from_slice(&encode_bc4_single_channel_block(&g_vals));
                    }
                    _ => {
                        // BC3 (DXT5)
                        let mut a_vals = [0u8; 16];
                        for i in 0..16 {
                            a_vals[i] = block_px[i][3];
                        }
                        row_out.extend_from_slice(&encode_bc4_single_channel_block(&a_vals));
                        row_out.extend_from_slice(&encode_bc1_color_block(&block_px));
                    }
                }
            }
            row_out
        })
        .collect();

    let mut out = Vec::with_capacity(bw * bh * block_bytes);
    for r in rows {
        out.extend_from_slice(&r);
    }
    out
}

pub(crate) fn decode_dds_to_rgba8(bytes: &[u8]) -> Result<(u32, u32, u32, String, Vec<u8>), String> {
    if bytes.len() < 128 || &bytes[0..4] != b"DDS " {
        return Err("Not a valid DDS container.".to_string());
    }
    let height = u32::from_le_bytes(bytes[12..16].try_into().unwrap());
    let width = u32::from_le_bytes(bytes[16..20].try_into().unwrap());
    let mip_count = u32::from_le_bytes(bytes[28..32].try_into().unwrap()).max(1);
    let pf_flags = u32::from_le_bytes(bytes[80..84].try_into().unwrap());
    let fourcc = &bytes[84..88];
    let rgb_bit_count = u32::from_le_bytes(bytes[88..92].try_into().unwrap());
    let r_mask = u32::from_le_bytes(bytes[92..96].try_into().unwrap());

    if width == 0 || height == 0 || width > MAX_TEXTURE_DIM || height > MAX_TEXTURE_DIM {
        return Err("Unsupported DDS dimensions.".to_string());
    }

    let mut data_offset = 128usize;
    let mut format_name = String::from_utf8_lossy(fourcc).trim().to_string();

    if fourcc == b"DX10" {
        if bytes.len() < 148 {
            return Err("Truncated DDS DX10 extended header.".to_string());
        }
        let dxgi_format = u32::from_le_bytes(bytes[128..132].try_into().unwrap());
        data_offset = 148;
        format_name = match dxgi_format {
            70..=72 => "DXT1".to_string(),
            73..=75 => "DXT3".to_string(),
            76..=78 => "DXT5".to_string(),
            79..=81 => "ATI1".to_string(),
            82..=84 => "ATI2".to_string(),
            28 | 29 => "RGBA8".to_string(),
            87 | 91 => "BGRA8".to_string(),
            other => return Err(format!("DX10 DXGI format {} requires re-import from PNG/WebP.", other)),
        };
    } else if (pf_flags & 0x04) == 0 {
        // Uncompressed RGB/RGBA
        if rgb_bit_count == 32 {
            format_name = if r_mask == 0x00FF_0000 {
                "BGRA8".to_string()
            } else {
                "RGBA8".to_string()
            };
        } else {
            return Err(format!("Unsupported uncompressed DDS bit depth: {}", rgb_bit_count));
        }
    }

    let payload = &bytes[data_offset..];
    let mut rgba = vec![0u8; (width as usize) * (height as usize) * 4];
    let bw = ((width + 3) / 4).max(1) as usize;
    let bh = ((height + 3) / 4).max(1) as usize;

    match format_name.as_str() {
        "RGBA8" => {
            let needed = rgba.len();
            if payload.len() < needed {
                return Err("Truncated RGBA8 DDS payload.".to_string());
            }
            rgba.copy_from_slice(&payload[..needed]);
        }
        "BGRA8" => {
            let needed = rgba.len();
            if payload.len() < needed {
                return Err("Truncated BGRA8 DDS payload.".to_string());
            }
            for (dst, src) in rgba.chunks_exact_mut(4).zip(payload[..needed].chunks_exact(4)) {
                dst[0] = src[2];
                dst[1] = src[1];
                dst[2] = src[0];
                dst[3] = src[3];
            }
        }
        "DXT1" | "BC1" => {
            if payload.len() < bw * bh * 8 {
                return Err("Truncated BC1/DXT1 DDS payload.".to_string());
            }
            for by in 0..bh {
                for bx in 0..bw {
                    let off = (by * bw + bx) * 8;
                    let blk: &[u8; 8] = payload[off..off + 8].try_into().unwrap();
                    let px16 = decode_bc1_color_block(blk, false);
                    for py in 0..4 {
                        let dy = by * 4 + py;
                        if dy >= height as usize {
                            continue;
                        }
                        for px in 0..4 {
                            let dx = bx * 4 + px;
                            if dx >= width as usize {
                                continue;
                            }
                            let dst_off = (dy * (width as usize) + dx) * 4;
                            rgba[dst_off..dst_off + 4].copy_from_slice(&px16[py * 4 + px]);
                        }
                    }
                }
            }
        }
        "DXT3" | "BC2" => {
            if payload.len() < bw * bh * 16 {
                return Err("Truncated BC2/DXT3 DDS payload.".to_string());
            }
            for by in 0..bh {
                for bx in 0..bw {
                    let off = (by * bw + bx) * 16;
                    let alpha_raw = u64::from_le_bytes(payload[off..off + 8].try_into().unwrap());
                    let cblk: &[u8; 8] = payload[off + 8..off + 16].try_into().unwrap();
                    let mut px16 = decode_bc1_color_block(cblk, true);
                    for i in 0..16 {
                        let a4 = ((alpha_raw >> (i * 4)) & 0x0F) as u8;
                        px16[i][3] = (a4 << 4) | a4;
                    }
                    for py in 0..4 {
                        let dy = by * 4 + py;
                        if dy >= height as usize {
                            continue;
                        }
                        for px in 0..4 {
                            let dx = bx * 4 + px;
                            if dx >= width as usize {
                                continue;
                            }
                            let dst_off = (dy * (width as usize) + dx) * 4;
                            rgba[dst_off..dst_off + 4].copy_from_slice(&px16[py * 4 + px]);
                        }
                    }
                }
            }
        }
        "DXT5" | "BC3" => {
            if payload.len() < bw * bh * 16 {
                return Err("Truncated BC3/DXT5 DDS payload.".to_string());
            }
            for by in 0..bh {
                for bx in 0..bw {
                    let off = (by * bw + bx) * 16;
                    let ablk: &[u8; 8] = payload[off..off + 8].try_into().unwrap();
                    let cblk: &[u8; 8] = payload[off + 8..off + 16].try_into().unwrap();
                    let alphas = decode_bc4_alpha_block(ablk);
                    let mut px16 = decode_bc1_color_block(cblk, true);
                    for i in 0..16 {
                        px16[i][3] = alphas[i];
                    }
                    for py in 0..4 {
                        let dy = by * 4 + py;
                        if dy >= height as usize {
                            continue;
                        }
                        for px in 0..4 {
                            let dx = bx * 4 + px;
                            if dx >= width as usize {
                                continue;
                            }
                            let dst_off = (dy * (width as usize) + dx) * 4;
                            rgba[dst_off..dst_off + 4].copy_from_slice(&px16[py * 4 + px]);
                        }
                    }
                }
            }
        }
        "ATI1" | "BC4" | "BC4U" => {
            if payload.len() < bw * bh * 8 {
                return Err("Truncated BC4 DDS payload.".to_string());
            }
            for by in 0..bh {
                for bx in 0..bw {
                    let off = (by * bw + bx) * 8;
                    let r_vals = decode_bc4_alpha_block(payload[off..off + 8].try_into().unwrap());
                    for py in 0..4 {
                        let dy = by * 4 + py;
                        if dy >= height as usize {
                            continue;
                        }
                        for px in 0..4 {
                            let dx = bx * 4 + px;
                            if dx >= width as usize {
                                continue;
                            }
                            let v = r_vals[py * 4 + px];
                            let dst_off = (dy * (width as usize) + dx) * 4;
                            rgba[dst_off..dst_off + 4].copy_from_slice(&[v, v, v, 255]);
                        }
                    }
                }
            }
        }
        "ATI2" | "BC5" | "BC5U" => {
            if payload.len() < bw * bh * 16 {
                return Err("Truncated BC5 DDS payload.".to_string());
            }
            for by in 0..bh {
                for bx in 0..bw {
                    let off = (by * bw + bx) * 16;
                    let r_vals = decode_bc4_alpha_block(payload[off..off + 8].try_into().unwrap());
                    let g_vals =
                        decode_bc4_alpha_block(payload[off + 8..off + 16].try_into().unwrap());
                    for py in 0..4 {
                        let dy = by * 4 + py;
                        if dy >= height as usize {
                            continue;
                        }
                        for px in 0..4 {
                            let dx = bx * 4 + px;
                            if dx >= width as usize {
                                continue;
                            }
                            let r = r_vals[py * 4 + px];
                            let g = g_vals[py * 4 + px];
                            let dst_off = (dy * (width as usize) + dx) * 4;
                            rgba[dst_off..dst_off + 4].copy_from_slice(&[r, g, 255, 255]);
                        }
                    }
                }
            }
        }
        other => return Err(format!("Unsupported DDS pixel format '{}'.", other)),
    }

    Ok((width, height, mip_count, format_name, rgba))
}

fn encode_dds_container(
    mips: &[(u32, u32, Vec<u8>)],
    dds_mode: &str, // "BC1" | "BC3" | "BC4" | "BC5" | "RGBA8"
) -> Vec<u8> {
    let (w0, h0, _) = &mips[0];
    let mip_count = mips.len() as u32;
    let mut header = [0u8; 128];
    header[0..4].copy_from_slice(b"DDS ");
    header[4..8].copy_from_slice(&124u32.to_le_bytes()); // dwSize

    let is_compressed = dds_mode != "RGBA8";
    let mut flags = 0x1 | 0x2 | 0x4 | 0x1000; // CAPS | HEIGHT | WIDTH | PIXELFORMAT
    if is_compressed {
        flags |= 0x80000; // LINEARSIZE
    } else {
        flags |= 0x8; // PITCH
    }
    if mip_count > 1 {
        flags |= 0x20000; // MIPMAPCOUNT
    }
    header[8..12].copy_from_slice(&(flags as u32).to_le_bytes());
    header[12..16].copy_from_slice(&h0.to_le_bytes());
    header[16..20].copy_from_slice(&w0.to_le_bytes());

    let pitch_or_linear = if is_compressed {
        let block_sz = if matches!(dds_mode, "BC1" | "BC4") { 8 } else { 16 };
        ((w0 + 3) / 4).max(1) * ((h0 + 3) / 4).max(1) * block_sz
    } else {
        w0 * 4
    };
    header[20..24].copy_from_slice(&pitch_or_linear.to_le_bytes());
    header[28..32].copy_from_slice(&mip_count.to_le_bytes());

    // DDS_PIXELFORMAT at offset 76
    header[76..80].copy_from_slice(&32u32.to_le_bytes());
    if is_compressed {
        header[80..84].copy_from_slice(&0x04u32.to_le_bytes()); // DDPF_FOURCC
        let fourcc: &[u8; 4] = match dds_mode {
            "BC1" => b"DXT1",
            "BC4" => b"ATI1",
            "BC5" => b"ATI2",
            _ => b"DXT5",
        };
        header[84..88].copy_from_slice(fourcc);
    } else {
        header[80..84].copy_from_slice(&0x41u32.to_le_bytes()); // DDPF_RGB | DDPF_ALPHAPIXELS
        header[88..92].copy_from_slice(&32u32.to_le_bytes());
        header[92..96].copy_from_slice(&0x0000_00FFu32.to_le_bytes()); // R
        header[96..100].copy_from_slice(&0x0000_FF00u32.to_le_bytes()); // G
        header[100..104].copy_from_slice(&0x00FF_0000u32.to_le_bytes()); // B
        header[104..108].copy_from_slice(&0xFF00_0000u32.to_le_bytes()); // A
    }

    let caps = if mip_count > 1 {
        0x1000u32 | 0x400000u32 | 0x08u32 // TEXTURE | MIPMAP | COMPLEX
    } else {
        0x1000u32 // TEXTURE
    };
    header[108..112].copy_from_slice(&caps.to_le_bytes());

    let mut out = Vec::from(&header[..]);
    for (mw, mh, mrgba) in mips {
        if is_compressed {
            let blocks = compress_mip_blocks_bc(*mw, *mh, mrgba, dds_mode);
            out.extend_from_slice(&blocks);
        } else {
            out.extend_from_slice(mrgba);
        }
    }
    out
}

// KTX2 Magic: «KTX 20»\r\n\x1A\n
const KTX2_MAGIC: [u8; 12] = [0xAB, 0x4B, 0x54, 0x58, 0x20, 0x32, 0x30, 0xBB, 0x0D, 0x0A, 0x1A, 0x0A];

fn encode_ktx2_rgba8_container(mips: &[(u32, u32, Vec<u8>)]) -> Result<Vec<u8>, String> {
    let (w0, h0, _) = &mips[0];
    let level_count = mips.len() as u32;
    let vk_format = 37u32; // VK_FORMAT_R8G8B8A8_UNORM
    let supercompression = 3u32; // KTX_SS_ZLIB

    // Header (80 bytes) + Level Index (level_count * 24 bytes)
    let index_start = 80usize;
    let data_start = index_start + (level_count as usize) * 24;

    // KTX2 stores mip levels from smallest (N-1) to largest (0) in the payload, while level index [0..N] points to each
    let mut compressed_levels: Vec<(Vec<u8>, u64)> = Vec::with_capacity(mips.len());
    for (_, _, rgba) in mips {
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(rgba).map_err(|e| e.to_string())?;
        let comp = enc.finish().map_err(|e| e.to_string())?;
        compressed_levels.push((comp, rgba.len() as u64));
    }

    let mut level_entries = vec![(0u64, 0u64, 0u64); mips.len()];
    let mut payload = Vec::new();
    for lvl in (0..mips.len()).rev() {
        while (data_start + payload.len()) % 4 != 0 {
            payload.push(0);
        }
        let off = (data_start + payload.len()) as u64;
        let (ref cbytes, uncomp_len) = compressed_levels[lvl];
        level_entries[lvl] = (off, cbytes.len() as u64, uncomp_len);
        payload.extend_from_slice(cbytes);
    }

    let mut out = Vec::with_capacity(data_start + payload.len());
    out.extend_from_slice(&KTX2_MAGIC);
    out.extend_from_slice(&vk_format.to_le_bytes());
    out.extend_from_slice(&1u32.to_le_bytes()); // typeSize = 1
    out.extend_from_slice(&w0.to_le_bytes());
    out.extend_from_slice(&h0.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // pixelDepth
    out.extend_from_slice(&0u32.to_le_bytes()); // layerCount
    out.extend_from_slice(&1u32.to_le_bytes()); // faceCount
    out.extend_from_slice(&level_count.to_le_bytes());
    out.extend_from_slice(&supercompression.to_le_bytes());
    // dfdByteOffset..sgdByteLength (7 * u32/u64 = 32 bytes zeroed)
    out.extend_from_slice(&[0u8; 32]);
    debug_assert_eq!(out.len(), 80);

    for (off, clen, ulen) in level_entries {
        out.extend_from_slice(&off.to_le_bytes());
        out.extend_from_slice(&clen.to_le_bytes());
        out.extend_from_slice(&ulen.to_le_bytes());
    }
    out.extend_from_slice(&payload);
    Ok(out)
}

pub(crate) fn decode_ktx2_to_rgba8(bytes: &[u8]) -> Result<(u32, u32, u32, Vec<u8>), String> {
    if bytes.len() < 104 || bytes[0..12] != KTX2_MAGIC {
        return Err("Not a valid KTX2 container.".to_string());
    }
    let vk_format = u32::from_le_bytes(bytes[12..16].try_into().unwrap());
    let width = u32::from_le_bytes(bytes[20..24].try_into().unwrap());
    let height = u32::from_le_bytes(bytes[24..28].try_into().unwrap());
    let level_count = u32::from_le_bytes(bytes[40..44].try_into().unwrap()).max(1);
    let supercomp = u32::from_le_bytes(bytes[44..48].try_into().unwrap());

    if vk_format != 37 {
        return Err(format!("Unsupported KTX2 vkFormat {} (expected RGBA8 37).", vk_format));
    }
    let off0 = u64::from_le_bytes(bytes[80..88].try_into().unwrap()) as usize;
    let len0 = u64::from_le_bytes(bytes[88..96].try_into().unwrap()) as usize;
    let ulen0 = u64::from_le_bytes(bytes[96..104].try_into().unwrap()) as usize;
    if off0 + len0 > bytes.len() {
        return Err("Truncated KTX2 level 0 payload.".to_string());
    }
    let slice = &bytes[off0..off0 + len0];
    let raw = if supercomp == 3 {
        let mut dec = ZlibDecoder::new(slice);
        let mut buf = Vec::with_capacity(ulen0);
        dec.read_to_end(&mut buf).map_err(|e| e.to_string())?;
        buf
    } else if supercomp == 0 {
        slice.to_vec()
    } else {
        return Err(format!("Unsupported KTX2 supercompression scheme {}.", supercomp));
    };
    if raw.len() < (width as usize) * (height as usize) * 4 {
        return Err("KTX2 level 0 buffer smaller than width*height*4.".to_string());
    }
    Ok((width, height, level_count, raw))
}

// ---------------------------------------------------------------------------
// Image Processing: POT Resize, Alpha-Edge Bleed Dilation & Mipmap Chain
// ---------------------------------------------------------------------------
fn nearest_power_of_two(v: u32) -> u32 {
    let clamped = v.clamp(1, MAX_TEXTURE_DIM);
    let next = clamped.next_power_of_two();
    let prev = next >> 1;
    if prev >= 1 && (clamped - prev) < (next - clamped) {
        prev
    } else {
        next.min(MAX_TEXTURE_DIM)
    }
}

pub(crate) fn resize_rgba8_bilinear(src_w: u32, src_h: u32, src: &[u8], dst_w: u32, dst_h: u32) -> Vec<u8> {
    if src_w == dst_w && src_h == dst_h {
        return src.to_vec();
    }
    let mut dst = vec![0u8; (dst_w as usize) * (dst_h as usize) * 4];
    for dy in 0..dst_h {
        let fy = ((dy as f32) + 0.5) * (src_h as f32) / (dst_h as f32) - 0.5;
        let y0 = (fy.floor().max(0.0) as u32).min(src_h - 1);
        let y1 = (y0 + 1).min(src_h - 1);
        let wy = (fy - (y0 as f32)).clamp(0.0, 1.0);
        for dx in 0..dst_w {
            let fx = ((dx as f32) + 0.5) * (src_w as f32) / (dst_w as f32) - 0.5;
            let x0 = (fx.floor().max(0.0) as u32).min(src_w - 1);
            let x1 = (x0 + 1).min(src_w - 1);
            let wx = (fx - (x0 as f32)).clamp(0.0, 1.0);

            let p00 = ((y0 * src_w + x0) as usize) * 4;
            let p10 = ((y0 * src_w + x1) as usize) * 4;
            let p01 = ((y1 * src_w + x0) as usize) * 4;
            let p11 = ((y1 * src_w + x1) as usize) * 4;
            let out_off = ((dy * dst_w + dx) as usize) * 4;

            for c in 0..4 {
                let top = (src[p00 + c] as f32) * (1.0 - wx) + (src[p10 + c] as f32) * wx;
                let bot = (src[p01 + c] as f32) * (1.0 - wx) + (src[p11 + c] as f32) * wx;
                dst[out_off + c] = (top * (1.0 - wy) + bot * wy).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    dst
}

fn fix_transparent_alpha_bleed(width: u32, height: u32, rgba: &mut [u8], passes: usize) {
    let w = width as usize;
    let h = height as usize;
    for _ in 0..passes {
        let prev = rgba.to_vec();
        let mut changed = false;
        for y in 0..h {
            for x in 0..w {
                let off = (y * w + x) * 4;
                if prev[off + 3] > 0 {
                    continue;
                }
                let mut sum_r = 0u32;
                let mut sum_g = 0u32;
                let mut sum_b = 0u32;
                let mut count = 0u32;
                for ny in y.saturating_sub(1)..=(y + 1).min(h - 1) {
                    for nx in x.saturating_sub(1)..=(x + 1).min(w - 1) {
                        let noff = (ny * w + nx) * 4;
                        if prev[noff + 3] > 4 {
                            sum_r += prev[noff] as u32;
                            sum_g += prev[noff + 1] as u32;
                            sum_b += prev[noff + 2] as u32;
                            count += 1;
                        }
                    }
                }
                if count > 0 {
                    rgba[off] = (sum_r / count) as u8;
                    rgba[off + 1] = (sum_g / count) as u8;
                    rgba[off + 2] = (sum_b / count) as u8;
                    changed = true;
                }
            }
        }
        if !changed {
            break;
        }
    }
}

fn build_mipmap_chain(w0: u32, h0: u32, base_rgba: Vec<u8>, generate_mips: bool) -> Vec<(u32, u32, Vec<u8>)> {
    let mut chain = vec![(w0, h0, base_rgba)];
    if !generate_mips {
        return chain;
    }
    let mut cur_w = w0;
    let mut cur_h = h0;
    while cur_w > 1 || cur_h > 1 {
        let next_w = (cur_w / 2).max(1);
        let next_h = (cur_h / 2).max(1);
        let prev_rgba = &chain.last().unwrap().2;
        let mut next_buf = vec![0u8; (next_w as usize) * (next_h as usize) * 4];
        for ny in 0..next_h {
            for nx in 0..next_w {
                let sx0 = (nx * 2).min(cur_w - 1);
                let sx1 = (nx * 2 + 1).min(cur_w - 1);
                let sy0 = (ny * 2).min(cur_h - 1);
                let sy1 = (ny * 2 + 1).min(cur_h - 1);
                let offs = [
                    ((sy0 * cur_w + sx0) as usize) * 4,
                    ((sy0 * cur_w + sx1) as usize) * 4,
                    ((sy1 * cur_w + sx0) as usize) * 4,
                    ((sy1 * cur_w + sx1) as usize) * 4,
                ];
                let dst = ((ny * next_w + nx) as usize) * 4;
                for c in 0..4 {
                    let s: u32 = offs.iter().map(|&o| prev_rgba[o + c] as u32).sum();
                    next_buf[dst + c] = ((s + 2) / 4) as u8;
                }
            }
        }
        chain.push((next_w, next_h, next_buf));
        cur_w = next_w;
        cur_h = next_h;
    }
    chain
}

fn load_any_supported_texture_rgba8(path: &Path) -> Result<(u32, u32, u32, String, String, Vec<u8>), String> {
    let bytes = fs::read(path).map_err(|e| format!("Failed reading texture file: {}", e))?;
    if bytes.starts_with(b"DDS ") {
        let (w, h, mips, pfmt, rgba) = decode_dds_to_rgba8(&bytes)?;
        return Ok((w, h, mips, "DDS".to_string(), pfmt, rgba));
    }
    if bytes.len() >= 12 && bytes[0..12] == KTX2_MAGIC {
        let (w, h, mips, rgba) = decode_ktx2_to_rgba8(&bytes)?;
        return Ok((w, h, mips, "KTX2".to_string(), "RGBA8".to_string(), rgba));
    }
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        let (w, h, rgba) = decode_png_to_rgba8(&bytes)?;
        return Ok((w, h, 1, "PNG".to_string(), "RGBA8".to_string(), rgba));
    }
    let ext_low = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if ext_low == "tga" {
        let (w, h, rgba) = decode_tga_to_rgba8(&bytes)?;
        return Ok((w, h, 1, "TGA".to_string(), "RGBA8".to_string(), rgba));
    }
    Err("Unsupported standalone texture signature (supported: .dds, .ktx2, .png, .tga, or WebP/JPEG/SVG via Studio Canvas).".to_string())
}

pub(crate) fn inspect_creator_texture_sync(
    vault_path: &str,
    file_path: &str,
) -> Result<TextureInspectionReport, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let target = ensure_strict_descendant_of_roots(Path::new(file_path.trim()), &allowed)?;
    let (w, h, mips, ckind, pfmt, rgba) = load_any_supported_texture_rgba8(&target)?;

    let mut r_min = 255u8;
    let mut r_max = 0u8;
    let mut g_min = 255u8;
    let mut g_max = 0u8;
    let mut b_min = 255u8;
    let mut b_max = 0u8;
    let mut a_min = 255u8;
    let mut a_max = 0u8;
    for px in rgba.chunks_exact(4) {
        r_min = r_min.min(px[0]);
        r_max = r_max.max(px[0]);
        g_min = g_min.min(px[1]);
        g_max = g_max.max(px[1]);
        b_min = b_min.min(px[2]);
        b_max = b_max.max(px[2]);
        a_min = a_min.min(px[3]);
        a_max = a_max.max(px[3]);
    }

    // Cap preview PNG at 512x512 so IPC payloads stay tiny and snappy
    let prev_scale = (512.0f32 / (w.max(h) as f32)).min(1.0);
    let pw = ((w as f32) * prev_scale).round().max(1.0) as u32;
    let ph = ((h as f32) * prev_scale).round().max(1.0) as u32;
    let prev_rgba = resize_rgba8_bilinear(w, h, &rgba, pw, ph);
    let png_bytes = encode_rgba8_to_png(pw, ph, &prev_rgba)?;

    Ok(TextureInspectionReport {
        file_path: target.to_string_lossy().to_string(),
        file_name: target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("texture")
            .to_string(),
        container_kind: ckind,
        pixel_format: pfmt,
        width: w,
        height: h,
        mip_count: mips,
        is_power_of_two: w.is_power_of_two() && h.is_power_of_two(),
        has_transparent_pixels: a_min < 255,
        r_range: [r_min, r_max],
        g_range: [g_min, g_max],
        b_range: [b_min, b_max],
        a_range: [a_min, a_max],
        preview_png_data_url: format!("data:image/png;base64,{}", encode_b64(&png_bytes)),
    })
}

fn ensure_safe_new_output_path(output_path: &Path, allowed: &[PathBuf]) -> Result<PathBuf, String> {
    let parent = output_path
        .parent()
        .ok_or_else(|| "Invalid output file path.".to_string())?;
    fs::create_dir_all(parent).map_err(|e| format!("Failed creating output directory: {}", e))?;
    let canon_parent = ensure_strict_descendant_of_roots(parent, allowed)?;
    let fname = output_path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty() && !s.contains(".."))
        .ok_or_else(|| "Invalid output filename.".to_string())?;
    Ok(canon_parent.join(fname))
}

fn compile_rgba_buffer_to_output(
    mut width: u32,
    mut height: u32,
    mut rgba: Vec<u8>,
    dest_path: &Path,
    output_format: &str,
    generate_mipmaps: bool,
    enforce_pot: bool,
    fix_alpha_bleed: bool,
    flip_y: bool,
    invert_green: bool,
) -> Result<TextureCompileResult, String> {
    if enforce_pot && (!width.is_power_of_two() || !height.is_power_of_two()) {
        let nw = nearest_power_of_two(width);
        let nh = nearest_power_of_two(height);
        rgba = resize_rgba8_bilinear(width, height, &rgba, nw, nh);
        width = nw;
        height = nh;
    }

    if flip_y {
        let row_bytes = (width as usize) * 4;
        let mut flipped = vec![0u8; rgba.len()];
        for y in 0..(height as usize) {
            let sy = (height as usize) - 1 - y;
            flipped[y * row_bytes..(y + 1) * row_bytes]
                .copy_from_slice(&rgba[sy * row_bytes..(sy + 1) * row_bytes]);
        }
        rgba = flipped;
    }

    if invert_green {
        for px in rgba.chunks_exact_mut(4) {
            px[1] = 255 - px[1];
        }
    }

    if fix_alpha_bleed {
        fix_transparent_alpha_bleed(width, height, &mut rgba, 3);
    }

    let prev_scale = (512.0f32 / (width.max(height) as f32)).min(1.0);
    let pw = ((width as f32) * prev_scale).round().max(1.0) as u32;
    let ph = ((height as f32) * prev_scale).round().max(1.0) as u32;
    let prev_rgba = resize_rgba8_bilinear(width, height, &rgba, pw, ph);
    let prev_png = encode_rgba8_to_png(pw, ph, &prev_rgba)?;

    let fmt_upper = output_format.trim().to_ascii_uppercase();
    let (encoded_bytes, mip_count) = match fmt_upper.as_str() {
        "PNG" | "PNG_RGBA8" => (encode_rgba8_to_png(width, height, &rgba)?, 1u32),
        "TGA" | "TGA_RGBA8" => (encode_rgba8_to_tga(width, height, &rgba), 1u32),
        "KTX2" | "KTX2_RGBA8" => {
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_ktx2_rgba8_container(&mips)?, mc)
        }
        "DDS_BC1" | "BC1" | "DXT1" => {
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_dds_container(&mips, "BC1"), mc)
        }
        "DDS_BC4" | "BC4" => {
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_dds_container(&mips, "BC4"), mc)
        }
        "DDS_BC5" | "BC5" => {
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_dds_container(&mips, "BC5"), mc)
        }
        "DDS_RGBA8" | "RGBA8" => {
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_dds_container(&mips, "RGBA8"), mc)
        }
        _ => {
            // Default: DDS_BC3 (DXT5)
            let mips = build_mipmap_chain(width, height, rgba, generate_mipmaps);
            let mc = mips.len() as u32;
            (encode_dds_container(&mips, "BC3"), mc)
        }
    };

    atomic_write_bytes(dest_path, &encoded_bytes)?;

    Ok(TextureCompileResult {
        output_file_path: dest_path.to_string_lossy().to_string(),
        output_format: fmt_upper,
        width,
        height,
        mip_count,
        size_bytes: encoded_bytes.len() as u64,
        preview_png_data_url: format!("data:image/png;base64,{}", encode_b64(&prev_png)),
    })
}

pub(crate) fn compile_creator_texture_sync(
    vault_path: &str,
    req: TextureCompileRequest,
) -> Result<TextureCompileResult, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let safe_out = ensure_safe_new_output_path(Path::new(req.output_file_path.trim()), &allowed)?;

    let (w, h, rgba) = if let (Some(raw_b64), Some(rw), Some(rh)) =
        (req.raw_rgba_base64, req.raw_width, req.raw_height)
    {
        if rw == 0 || rh == 0 || rw > MAX_TEXTURE_DIM || rh > MAX_TEXTURE_DIM {
            return Err("Invalid raw RGBA dimensions.".to_string());
        }
        let buf = decode_b64(&raw_b64)?;
        if buf.len() < (rw as usize) * (rh as usize) * 4 {
            return Err("Raw RGBA buffer length is smaller than width * height * 4.".to_string());
        }
        (rw, rh, buf)
    } else if let Some(src_str) = req.source_file_path {
        let safe_src = ensure_strict_descendant_of_roots(Path::new(src_str.trim()), &allowed)?;
        let (sw, sh, _, _, _, srgba) = load_any_supported_texture_rgba8(&safe_src)?;
        (sw, sh, srgba)
    } else {
        return Err("Provide either source_file_path or raw_rgba_base64.".to_string());
    };

    compile_rgba_buffer_to_output(
        w,
        h,
        rgba,
        &safe_out,
        &req.output_format,
        req.generate_mipmaps,
        req.enforce_power_of_two,
        req.fix_alpha_edge_bleed,
        req.flip_y,
        req.invert_green_channel,
    )
}

pub(crate) fn pack_pbr_channel_maps_sync(
    vault_path: &str,
    req: PbrChannelPackRequest,
) -> Result<TextureCompileResult, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let safe_out = ensure_safe_new_output_path(Path::new(req.output_file_path.trim()), &allowed)?;

    let inputs = [&req.r_channel, &req.g_channel, &req.b_channel, &req.a_channel];
    let mut loaded_maps: Vec<Option<(u32, u32, Vec<u8>)>> = Vec::with_capacity(4);
    let mut auto_w = req.target_width.unwrap_or(0);
    let mut auto_h = req.target_height.unwrap_or(0);

    for inp in &inputs {
        if let Some(ref fp) = inp.file_path.as_ref().filter(|s| !s.trim().is_empty()) {
            let safe_p = ensure_strict_descendant_of_roots(Path::new(fp.trim()), &allowed)?;
            let (mw, mh, _, _, _, mrgba) = load_any_supported_texture_rgba8(&safe_p)?;
            if auto_w == 0 || auto_h == 0 {
                auto_w = mw;
                auto_h = mh;
            }
            loaded_maps.push(Some((mw, mh, mrgba)));
        } else {
            loaded_maps.push(None);
        }
    }

    if auto_w == 0 || auto_h == 0 {
        auto_w = 256;
        auto_h = 256;
    }

    let resized_maps: Vec<Option<Vec<u8>>> = loaded_maps
        .into_iter()
        .map(|opt| opt.map(|(mw, mh, mrgba)| resize_rgba8_bilinear(mw, mh, &mrgba, auto_w, auto_h)))
        .collect();

    let total_px = (auto_w as usize) * (auto_h as usize);
    let mut packed = vec![0u8; total_px * 4];
    for ch_idx in 0..4 {
        let inp = inputs[ch_idx];
        let sel = inp.source_channel.trim().to_ascii_uppercase();
        if let Some(ref buf) = resized_maps[ch_idx] {
            for p in 0..total_px {
                let off = p * 4;
                let mut v = match sel.as_str() {
                    "G" => buf[off + 1],
                    "B" => buf[off + 2],
                    "A" => buf[off + 3],
                    "LUMA" => {
                        (((buf[off] as u32) * 299 + (buf[off + 1] as u32) * 587 + (buf[off + 2] as u32) * 114) / 1000) as u8
                    }
                    _ => buf[off],
                };
                if inp.invert {
                    v = 255 - v;
                }
                packed[off + ch_idx] = v;
            }
        } else {
            let v = if inp.invert {
                255 - inp.fallback_value
            } else {
                inp.fallback_value
            };
            for p in 0..total_px {
                packed[p * 4 + ch_idx] = v;
            }
        }
    }

    compile_rgba_buffer_to_output(
        auto_w,
        auto_h,
        packed,
        &safe_out,
        &req.output_format,
        req.generate_mipmaps,
        req.enforce_power_of_two,
        false,
        false,
        false,
    )
}

// ---------------------------------------------------------------------------
// Pure-Rust WAV (`RIFF` `smpl`) & OGG (`VorbisComment` + Ogg CRC32) Loop Studio
// ---------------------------------------------------------------------------
fn ogg_crc32(data: &[u8]) -> u32 {
    let mut crc = 0u32;
    for &b in data {
        crc ^= (b as u32) << 24;
        for _ in 0..8 {
            if (crc & 0x8000_0000) != 0 {
                crc = (crc << 1) ^ 0x04C1_1DB7;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

fn inspect_wav_loop(path: &Path, bytes: &[u8]) -> Result<AudioLoopInspectionReport, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Not a valid RIFF WAVE file.".to_string());
    }
    let mut pos = 12usize;
    let mut sample_rate = 44100u32;
    let mut channels = 2u16;
    let mut bits_per_sample = 16u16;
    let mut block_align = 4u16;
    let mut data_bytes = 0u64;
    let mut has_loop = false;
    let mut loop_start = 0u64;
    let mut loop_end = 0u64;

    while pos + 8 <= bytes.len() {
        let cid = &bytes[pos..pos + 4];
        let clen = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let cstart = pos + 8;
        let cend = cstart.saturating_add(clen).min(bytes.len());
        let cdata = &bytes[cstart..cend];
        match cid {
            b"fmt " if cdata.len() >= 16 => {
                channels = u16::from_le_bytes([cdata[2], cdata[3]]).max(1);
                sample_rate = u32::from_le_bytes(cdata[4..8].try_into().unwrap()).max(1);
                block_align = u16::from_le_bytes([cdata[12], cdata[13]]).max(1);
                bits_per_sample = u16::from_le_bytes([cdata[14], cdata[15]]);
            }
            b"data" => {
                data_bytes = clen as u64;
            }
            b"smpl" if cdata.len() >= 60 => {
                let num_loops = u32::from_le_bytes(cdata[28..32].try_into().unwrap());
                if num_loops >= 1 {
                    has_loop = true;
                    loop_start = u32::from_le_bytes(cdata[44..48].try_into().unwrap()) as u64;
                    loop_end = u32::from_le_bytes(cdata[48..52].try_into().unwrap()) as u64;
                }
            }
            _ => {}
        }
        pos = cstart + clen + (clen & 1);
    }

    let total_samples = data_bytes / (block_align as u64);
    let duration_seconds = (total_samples as f64) / (sample_rate as f64);

    Ok(AudioLoopInspectionReport {
        file_path: path.to_string_lossy().to_string(),
        file_name: path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.wav")
            .to_string(),
        format: "WAV".to_string(),
        sample_rate,
        channels,
        bits_per_sample,
        total_samples,
        duration_seconds,
        has_loop_points: has_loop,
        loop_start_sample: loop_start,
        loop_end_sample: if has_loop { loop_end } else { total_samples },
    })
}

fn write_wav_smpl_loop(
    bytes: &[u8],
    sample_rate: u32,
    loop_start: u64,
    loop_end: u64,
    remove_loop: bool,
) -> Result<Vec<u8>, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("Not a valid RIFF WAVE file.".to_string());
    }
    let mut out = Vec::with_capacity(bytes.len() + 76);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&0u32.to_le_bytes()); // placeholder size
    out.extend_from_slice(b"WAVE");

    let mut pos = 12usize;
    while pos + 8 <= bytes.len() {
        let cid = &bytes[pos..pos + 4];
        let clen = u32::from_le_bytes(bytes[pos + 4..pos + 8].try_into().unwrap()) as usize;
        let cstart = pos + 8;
        let padded_end = (cstart + clen + (clen & 1)).min(bytes.len());
        if cid != b"smpl" {
            out.extend_from_slice(&bytes[pos..padded_end]);
        }
        pos = padded_end;
    }

    if !remove_loop {
        let sample_period_ns = (1_000_000_000u64 / (sample_rate.max(1) as u64)) as u32;
        let mut smpl = Vec::with_capacity(60);
        smpl.extend_from_slice(&0u32.to_le_bytes()); // manufacturer
        smpl.extend_from_slice(&0u32.to_le_bytes()); // product
        smpl.extend_from_slice(&sample_period_ns.to_le_bytes());
        smpl.extend_from_slice(&60u32.to_le_bytes()); // MIDI unity note
        smpl.extend_from_slice(&0u32.to_le_bytes()); // MIDI pitch fraction
        smpl.extend_from_slice(&0u32.to_le_bytes()); // SMPTE format
        smpl.extend_from_slice(&0u32.to_le_bytes()); // SMPTE offset
        smpl.extend_from_slice(&1u32.to_le_bytes()); // num sample loops = 1
        smpl.extend_from_slice(&0u32.to_le_bytes()); // sampler data = 0
        // Loop 0 (24 bytes)
        smpl.extend_from_slice(&0u32.to_le_bytes()); // cue point id
        smpl.extend_from_slice(&0u32.to_le_bytes()); // loop type 0 = forward
        smpl.extend_from_slice(&(loop_start as u32).to_le_bytes());
        smpl.extend_from_slice(&(loop_end as u32).to_le_bytes());
        smpl.extend_from_slice(&0u32.to_le_bytes()); // fraction
        smpl.extend_from_slice(&0u32.to_le_bytes()); // play count 0 = infinite

        out.extend_from_slice(b"smpl");
        out.extend_from_slice(&(smpl.len() as u32).to_le_bytes());
        out.extend_from_slice(&smpl);
    }

    let riff_size = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&riff_size.to_le_bytes());
    Ok(out)
}

#[derive(Debug)]
struct ParsedOggPage {
    header_type: u8,
    granule_pos: u64,
    serial: u32,
    seq_no: u32,
    payload: Vec<u8>,
}

fn parse_ogg_pages(bytes: &[u8]) -> Result<Vec<ParsedOggPage>, String> {
    if bytes.len() < 27 || &bytes[0..4] != b"OggS" {
        return Err("Not a valid Ogg container.".to_string());
    }
    let mut pages = Vec::new();
    let mut pos = 0usize;
    while pos + 27 <= bytes.len() {
        if &bytes[pos..pos + 4] != b"OggS" {
            break;
        }
        let header_type = bytes[pos + 5];
        let granule_pos = u64::from_le_bytes(bytes[pos + 6..pos + 14].try_into().unwrap());
        let serial = u32::from_le_bytes(bytes[pos + 14..pos + 18].try_into().unwrap());
        let seq_no = u32::from_le_bytes(bytes[pos + 18..pos + 22].try_into().unwrap());
        let seg_count = bytes[pos + 26] as usize;
        if pos + 27 + seg_count > bytes.len() {
            break;
        }
        let lacing = &bytes[pos + 27..pos + 27 + seg_count];
        let payload_len: usize = lacing.iter().map(|&b| b as usize).sum();
        let pstart = pos + 27 + seg_count;
        if pstart + payload_len > bytes.len() {
            break;
        }
        pages.push(ParsedOggPage {
            header_type,
            granule_pos,
            serial,
            seq_no,
            payload: bytes[pstart..pstart + payload_len].to_vec(),
        });
        pos = pstart + payload_len;
    }
    Ok(pages)
}

fn serialize_ogg_page(page: &ParsedOggPage) -> Vec<u8> {
    let mut lacing = Vec::new();
    let mut rem = page.payload.len();
    while rem >= 255 {
        lacing.push(255u8);
        rem -= 255;
    }
    lacing.push(rem as u8);

    let mut raw = Vec::with_capacity(27 + lacing.len() + page.payload.len());
    raw.extend_from_slice(b"OggS");
    raw.push(0); // version
    raw.push(page.header_type);
    raw.extend_from_slice(&page.granule_pos.to_le_bytes());
    raw.extend_from_slice(&page.serial.to_le_bytes());
    raw.extend_from_slice(&page.seq_no.to_le_bytes());
    raw.extend_from_slice(&0u32.to_le_bytes()); // CRC placeholder at 22..26
    raw.push(lacing.len() as u8);
    raw.extend_from_slice(&lacing);
    raw.extend_from_slice(&page.payload);

    let crc = ogg_crc32(&raw);
    raw[22..26].copy_from_slice(&crc.to_le_bytes());
    raw
}

fn inspect_ogg_vorbis_loop(path: &Path, bytes: &[u8]) -> Result<AudioLoopInspectionReport, String> {
    let pages = parse_ogg_pages(bytes)?;
    let mut sample_rate = 44100u32;
    let mut channels = 2u16;
    let mut total_samples = 0u64;
    let mut loop_start: Option<u64> = None;
    let mut loop_length: Option<u64> = None;
    let mut loop_end: Option<u64> = None;

    for pg in &pages {
        if pg.granule_pos != u64::MAX && pg.granule_pos > total_samples {
            total_samples = pg.granule_pos;
        }
        if pg.payload.len() >= 16 && &pg.payload[0..7] == b"\x01vorbis" {
            channels = pg.payload[11] as u16;
            sample_rate = u32::from_le_bytes(pg.payload[12..16].try_into().unwrap()).max(1);
        }
        if pg.payload.len() >= 15 && &pg.payload[0..7] == b"\x03vorbis" {
            let mut off = 7usize;
            let vendor_len = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
            off += 4 + vendor_len;
            if off + 4 <= pg.payload.len() {
                let count = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
                off += 4;
                for _ in 0..count.min(256) {
                    if off + 4 > pg.payload.len() {
                        break;
                    }
                    let slen = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
                    off += 4;
                    if off + slen > pg.payload.len() {
                        break;
                    }
                    let comment = String::from_utf8_lossy(&pg.payload[off..off + slen]);
                    off += slen;
                    if let Some((k, v)) = comment.split_once('=') {
                        let ku = k.trim().to_ascii_uppercase();
                        if let Ok(num) = v.trim().parse::<u64>() {
                            match ku.as_str() {
                                "LOOPSTART" => loop_start = Some(num),
                                "LOOPLENGTH" => loop_length = Some(num),
                                "LOOPEND" => loop_end = Some(num),
                                _ => {}
                            }
                        }
                    }
                }
            }
        }
    }

    let has_loop = loop_start.is_some();
    let ls = loop_start.unwrap_or(0);
    let le = loop_end
        .or_else(|| loop_length.map(|ll| ls + ll))
        .unwrap_or(total_samples);

    Ok(AudioLoopInspectionReport {
        file_path: path.to_string_lossy().to_string(),
        file_name: path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("audio.ogg")
            .to_string(),
        format: "OGG".to_string(),
        sample_rate,
        channels,
        bits_per_sample: 16,
        total_samples,
        duration_seconds: (total_samples as f64) / (sample_rate as f64),
        has_loop_points: has_loop,
        loop_start_sample: ls,
        loop_end_sample: le,
    })
}

fn write_ogg_vorbis_loop_comments(
    bytes: &[u8],
    loop_start: u64,
    loop_end: u64,
    remove_loop: bool,
) -> Result<Vec<u8>, String> {
    let mut pages = parse_ogg_pages(bytes)?;
    let mut updated_comment = false;

    for pg in &mut pages {
        if pg.payload.len() >= 16 && &pg.payload[0..7] == b"\x03vorbis" {
            let mut off = 7usize;
            let vendor_len = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
            off += 4;
            if off + vendor_len + 4 > pg.payload.len() {
                break;
            }
            let vendor = pg.payload[off..off + vendor_len].to_vec();
            off += vendor_len;
            let count = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
            off += 4;
            let mut kept_comments: Vec<String> = Vec::new();
            for _ in 0..count.min(256) {
                if off + 4 > pg.payload.len() {
                    break;
                }
                let slen = u32::from_le_bytes(pg.payload[off..off + 4].try_into().unwrap()) as usize;
                off += 4;
                if off + slen > pg.payload.len() {
                    break;
                }
                let comment = String::from_utf8_lossy(&pg.payload[off..off + slen]).to_string();
                off += slen;
                let key_upper = comment
                    .split_once('=')
                    .map(|(k, _)| k.trim().to_ascii_uppercase())
                    .unwrap_or_default();
                if !matches!(key_upper.as_str(), "LOOPSTART" | "LOOPLENGTH" | "LOOPEND") {
                    kept_comments.push(comment);
                }
            }
            let trailing_packets = pg.payload[off..].to_vec();

            if !remove_loop {
                let len = loop_end.saturating_sub(loop_start);
                kept_comments.push(format!("LOOPSTART={}", loop_start));
                kept_comments.push(format!("LOOPLENGTH={}", len));
                kept_comments.push(format!("LOOPEND={}", loop_end));
            }

            let mut rebuilt = Vec::new();
            rebuilt.extend_from_slice(b"\x03vorbis");
            rebuilt.extend_from_slice(&(vendor.len() as u32).to_le_bytes());
            rebuilt.extend_from_slice(&vendor);
            rebuilt.extend_from_slice(&(kept_comments.len() as u32).to_le_bytes());
            for c in &kept_comments {
                let cb = c.as_bytes();
                rebuilt.extend_from_slice(&(cb.len() as u32).to_le_bytes());
                rebuilt.extend_from_slice(cb);
            }
            if trailing_packets.is_empty() {
                rebuilt.push(1u8); // Vorbis framing bit
            } else {
                rebuilt.extend_from_slice(&trailing_packets);
            }
            pg.payload = rebuilt;
            updated_comment = true;
            break;
        }
    }

    if !updated_comment {
        return Err("No Vorbis comment header packet found in Ogg stream.".to_string());
    }

    let mut out = Vec::with_capacity(bytes.len() + 128);
    for (idx, mut pg) in pages.into_iter().enumerate() {
        pg.seq_no = idx as u32;
        out.extend_from_slice(&serialize_ogg_page(&pg));
    }
    Ok(out)
}

pub(crate) fn inspect_creator_audio_loop_sync(
    vault_path: &str,
    file_path: &str,
) -> Result<AudioLoopInspectionReport, String> {
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let target = ensure_strict_descendant_of_roots(Path::new(file_path.trim()), &allowed)?;
    let meta = fs::metadata(&target).map_err(|e| e.to_string())?;
    if meta.len() > MAX_AUDIO_FILE_BYTES {
        return Err("Audio file exceeds 128 MiB loop editor limit.".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;
    if bytes.starts_with(b"RIFF") {
        return inspect_wav_loop(&target, &bytes);
    }
    if bytes.starts_with(b"OggS") {
        return inspect_ogg_vorbis_loop(&target, &bytes);
    }
    Err("Supported audio loop formats: .wav (RIFF smpl) and .ogg (Vorbis LOOPSTART/LOOPLENGTH).".to_string())
}

pub(crate) fn write_creator_audio_loop_sync(
    vault_path: &str,
    file_path: &str,
    loop_start_sample: u64,
    loop_end_sample: u64,
    remove_loop: bool,
) -> Result<AudioLoopInspectionReport, String> {
    if !remove_loop && loop_end_sample <= loop_start_sample {
        return Err("Loop end sample must be greater than loop start sample.".to_string());
    }
    let allowed = resolve_creator_allowed_roots(vault_path)?;
    let target = ensure_strict_descendant_of_roots(Path::new(file_path.trim()), &allowed)?;
    let bytes = fs::read(&target).map_err(|e| e.to_string())?;

    if bytes.starts_with(b"RIFF") {
        let current = inspect_wav_loop(&target, &bytes)?;
        let updated = write_wav_smpl_loop(
            &bytes,
            current.sample_rate,
            loop_start_sample,
            loop_end_sample,
            remove_loop,
        )?;
        atomic_write_bytes(&target, &updated)?;
        return inspect_wav_loop(&target, &updated);
    }
    if bytes.starts_with(b"OggS") {
        let updated = write_ogg_vorbis_loop_comments(
            &bytes,
            loop_start_sample,
            loop_end_sample,
            remove_loop,
        )?;
        atomic_write_bytes(&target, &updated)?;
        return inspect_ogg_vorbis_loop(&target, &updated);
    }

    Err("Supported audio loop formats: .wav and .ogg.".to_string())
}

// ---------------------------------------------------------------------------
// Tauri Commands
// ---------------------------------------------------------------------------
#[tauri::command]
pub async fn inspect_creator_texture_file(
    vault_path: String,
    file_path: String,
) -> Result<TextureInspectionReport, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_creator_texture_sync(&vault_path, &file_path))
        .await
        .map_err(|e| format!("Texture inspect join error: {}", e))?
}

#[tauri::command]
pub async fn compile_creator_texture_output(
    vault_path: String,
    request: TextureCompileRequest,
) -> Result<TextureCompileResult, String> {
    tauri::async_runtime::spawn_blocking(move || compile_creator_texture_sync(&vault_path, request))
        .await
        .map_err(|e| format!("Texture compile join error: {}", e))?
}

#[tauri::command]
pub async fn pack_pbr_channel_maps(
    vault_path: String,
    request: PbrChannelPackRequest,
) -> Result<TextureCompileResult, String> {
    tauri::async_runtime::spawn_blocking(move || pack_pbr_channel_maps_sync(&vault_path, request))
        .await
        .map_err(|e| format!("PBR pack join error: {}", e))?
}

#[tauri::command]
pub async fn inspect_creator_audio_loop(
    vault_path: String,
    file_path: String,
) -> Result<AudioLoopInspectionReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect_creator_audio_loop_sync(&vault_path, &file_path)
    })
    .await
    .map_err(|e| format!("Audio loop inspect join error: {}", e))?
}

#[tauri::command]
pub async fn write_creator_audio_loop_points(
    vault_path: String,
    file_path: String,
    loop_start_sample: u64,
    loop_end_sample: u64,
    remove_loop: bool,
) -> Result<AudioLoopInspectionReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_creator_audio_loop_sync(
            &vault_path,
            &file_path,
            loop_start_sample,
            loop_end_sample,
            remove_loop,
        )
    })
    .await
    .map_err(|e| format!("Audio loop write join error: {}", e))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pure_rust_png_dds_bc3_ktx2_pbr_pack_and_wav_ogg_loop_roundtrip() {
        let root = std::env::temp_dir().join(format!(
            "sanctuary_tex_audio_test_{}",
            uuid::Uuid::new_v4()
        ));
        let proj = root.join("Dev").join("Sandbox").join("MaterialPack");
        fs::create_dir_all(&proj).unwrap();

        // 1. Encode a non-POT 6x6 RGBA8 PNG -> compile to POT 8x8 DDS_BC3 + full mipmaps (4 levels: 8,4,2,1) -> decode back!
        let src_png = proj.join("albedo.png");
        let mut px = vec![0u8; 6 * 6 * 4];
        for i in 0..(6 * 6) {
            px[i * 4] = 220;
            px[i * 4 + 1] = 120;
            px[i * 4 + 2] = 40;
            px[i * 4 + 3] = if i % 5 == 0 { 0 } else { 255 };
        }
        let png_bytes = encode_rgba8_to_png(6, 6, &px).unwrap();
        fs::write(&src_png, &png_bytes).unwrap();

        let out_dds = proj.join("albedo_compiled.dds");
        let dds_res = compile_creator_texture_sync(
            &root.to_string_lossy(),
            TextureCompileRequest {
                source_file_path: Some(src_png.to_string_lossy().to_string()),
                raw_rgba_base64: None,
                raw_width: None,
                raw_height: None,
                output_file_path: out_dds.to_string_lossy().to_string(),
                output_format: "DDS_BC3".to_string(),
                generate_mipmaps: true,
                enforce_power_of_two: true,
                fix_alpha_edge_bleed: true,
                flip_y: false,
                invert_green_channel: false,
            },
        )
        .expect("compile DDS_BC3");
        assert_eq!(dds_res.width, 8);
        assert_eq!(dds_res.height, 8);
        assert_eq!(dds_res.mip_count, 4);

        let inspected_dds =
            inspect_creator_texture_sync(&root.to_string_lossy(), &out_dds.to_string_lossy())
                .expect("inspect compiled DDS");
        assert_eq!(inspected_dds.container_kind, "DDS");
        assert_eq!(inspected_dds.pixel_format, "DXT5");
        assert!(inspected_dds.is_power_of_two);

        // 2. Pack PBR Channels into KTX2 container and roundtrip
        let out_ktx2 = proj.join("orm_packed.ktx2");
        let pbr_res = pack_pbr_channel_maps_sync(
            &root.to_string_lossy(),
            PbrChannelPackRequest {
                output_file_path: out_ktx2.to_string_lossy().to_string(),
                output_format: "KTX2_RGBA8".to_string(),
                target_width: Some(8),
                target_height: Some(8),
                generate_mipmaps: true,
                enforce_power_of_two: true,
                r_channel: PbrChannelSourceInput {
                    file_path: None,
                    source_channel: "R".to_string(),
                    fallback_value: 255, // AO = 1.0
                    invert: false,
                },
                g_channel: PbrChannelSourceInput {
                    file_path: Some(src_png.to_string_lossy().to_string()),
                    source_channel: "G".to_string(),
                    fallback_value: 128,
                    invert: true, // Gloss -> Roughness invert
                },
                b_channel: PbrChannelSourceInput {
                    file_path: None,
                    source_channel: "R".to_string(),
                    fallback_value: 0, // Metallic = 0.0
                    invert: false,
                },
                a_channel: PbrChannelSourceInput {
                    file_path: None,
                    source_channel: "A".to_string(),
                    fallback_value: 255,
                    invert: false,
                },
            },
        )
        .expect("pack PBR KTX2");
        assert_eq!(pbr_res.mip_count, 4);
        let ktx_rep =
            inspect_creator_texture_sync(&root.to_string_lossy(), &out_ktx2.to_string_lossy())
                .expect("inspect KTX2");
        assert_eq!(ktx_rep.container_kind, "KTX2");
        assert_eq!(ktx_rep.r_range, [255, 255]);
        assert_eq!(ktx_rep.b_range, [0, 0]);

        // 3. WAV `smpl` seamless loop point injection & inspection
        let wav_path = proj.join("ambience.wav");
        let mut wav_raw = Vec::new();
        wav_raw.extend_from_slice(b"RIFF");
        wav_raw.extend_from_slice(&44u32.to_le_bytes());
        wav_raw.extend_from_slice(b"WAVEfmt ");
        wav_raw.extend_from_slice(&16u32.to_le_bytes());
        wav_raw.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav_raw.extend_from_slice(&2u16.to_le_bytes()); // Stereo
        wav_raw.extend_from_slice(&48000u32.to_le_bytes());
        wav_raw.extend_from_slice(&(48000u32 * 4).to_le_bytes());
        wav_raw.extend_from_slice(&4u16.to_le_bytes()); // block align
        wav_raw.extend_from_slice(&16u16.to_le_bytes()); // 16-bit
        wav_raw.extend_from_slice(b"data");
        wav_raw.extend_from_slice(&4000u32.to_le_bytes()); // 1000 stereo frames
        wav_raw.extend_from_slice(&vec![0u8; 4000]);
        let rsz = (wav_raw.len() - 8) as u32;
        wav_raw[4..8].copy_from_slice(&rsz.to_le_bytes());
        fs::write(&wav_path, &wav_raw).unwrap();

        let wav_looped = write_creator_audio_loop_sync(
            &root.to_string_lossy(),
            &wav_path.to_string_lossy(),
            120,
            960,
            false,
        )
        .expect("write wav smpl loop");
        assert!(wav_looped.has_loop_points);
        assert_eq!(wav_looped.loop_start_sample, 120);
        assert_eq!(wav_looped.loop_end_sample, 960);

        // 4. OGG Vorbis comment loop tag injection & CRC verification
        let ogg_path = proj.join("theme.ogg");
        let mut id_pkt = Vec::from(&b"\x01vorbis"[..]);
        id_pkt.extend_from_slice(&0u32.to_le_bytes());
        id_pkt.push(2); // 2 channels
        id_pkt.extend_from_slice(&44100u32.to_le_bytes());
        id_pkt.extend_from_slice(&[0u8; 13]);
        let pg0 = serialize_ogg_page(&ParsedOggPage {
            header_type: 0x02,
            granule_pos: 0,
            serial: 77,
            seq_no: 0,
            payload: id_pkt,
        });
        let mut cmt_pkt = Vec::from(&b"\x03vorbis"[..]);
        cmt_pkt.extend_from_slice(&9u32.to_le_bytes());
        cmt_pkt.extend_from_slice(b"Sanctuary");
        cmt_pkt.extend_from_slice(&0u32.to_le_bytes());
        cmt_pkt.push(1);
        let pg1 = serialize_ogg_page(&ParsedOggPage {
            header_type: 0x04,
            granule_pos: 88200,
            serial: 77,
            seq_no: 1,
            payload: cmt_pkt,
        });
        let mut ogg_bytes = Vec::new();
        ogg_bytes.extend_from_slice(&pg0);
        ogg_bytes.extend_from_slice(&pg1);
        fs::write(&ogg_path, &ogg_bytes).unwrap();

        let ogg_looped = write_creator_audio_loop_sync(
            &root.to_string_lossy(),
            &ogg_path.to_string_lossy(),
            4410,
            84000,
            false,
        )
        .expect("write ogg loop tags");
        assert!(ogg_looped.has_loop_points);
        assert_eq!(ogg_looped.loop_start_sample, 4410);
        assert_eq!(ogg_looped.loop_end_sample, 84000);

        let _ = fs::remove_dir_all(&root);
    }
}
