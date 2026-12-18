use super::types::{
    EdgeManifest, EdgeManifestSignature, EdgeModuleEntry, EdgeProvenanceEnvelope,
};
use crate::commands::webauthn::{b64url_decode, b64url_encode, local_passkey_vault};
use chrono::Utc;
use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair, UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;

const CREATOR_KEY_DOMAIN: &str = "mason_manifest_ed25519";
const CREATOR_KEY_SCOPE: &str = "default_creator_key";
const MANIFEST_SIGNING_DOMAIN_TAG: &[u8] = b"SANCTUARY-EDGE-MANIFEST-V1:";
const PROVENANCE_SIGNING_DOMAIN_TAG: &[u8] = b"SANCTUARY-PROVENANCE-ENVELOPE-V1:";

#[derive(Serialize, Deserialize)]
struct SealedSigningKeyRecord {
    public_key_b64: String,
    nonce_b64: String,
    sealed_pkcs8_b64: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rotated_from_pubkey_b64: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    created_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonLocalSigningKeyInfo {
    pub public_key_b64: String,
    pub key_fingerprint: String,
    pub rotated_from_pubkey_b64: Option<String>,
    pub created_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonKeyAttestationPayload {
    pub public_key_b64: String,
    pub key_fingerprint: String,
    pub attestation_sig_b64: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct MasonKeyRotationBundle {
    pub old_public_key_b64: String,
    pub new_public_key_b64: String,
    pub new_key_fingerprint: String,
    pub new_attestation_sig_b64: String,
    pub rotation_cert_sig_b64: String,
}

fn creator_key_store_path() -> Result<PathBuf, String> {
    Ok(local_passkey_vault::secure_passkey_dir()?.join("creator_ed25519_signing_key_v1.json"))
}

pub(crate) fn compute_ed25519_pubkey_fingerprint(pubkey_bytes: &[u8]) -> String {
    let hex: String = Sha256::digest(pubkey_bytes)
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect();
    hex.chars().take(24).collect()
}

pub(crate) fn sha256_hex_bytes(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{:02x}", b))
        .collect()
}

fn canonicalize_json_value(v: serde_json::Value) -> serde_json::Value {
    match v {
        serde_json::Value::Object(map) => {
            let mut sorted = BTreeMap::new();
            for (k, val) in map {
                sorted.insert(k, canonicalize_json_value(val));
            }
            let mut out = serde_json::Map::new();
            for (k, val) in sorted {
                out.insert(k, val);
            }
            serde_json::Value::Object(out)
        }
        serde_json::Value::Array(arr) => {
            serde_json::Value::Array(arr.into_iter().map(canonicalize_json_value).collect())
        }
        other => other,
    }
}

pub(crate) fn canonical_manifest_signing_bytes(
    manifest: &EdgeManifest,
) -> Result<(Vec<u8>, String), String> {
    let mut unsigned = manifest.clone();
    unsigned.signature = None;
    let val = serde_json::to_value(&unsigned)
        .map_err(|e| format!("Failed serializing manifest for signing: {}", e))?;
    let canon = canonicalize_json_value(val);
    let canon_json = serde_json::to_vec(&canon)
        .map_err(|e| format!("Failed encoding canonical manifest JSON: {}", e))?;

    let mut payload = Vec::with_capacity(MANIFEST_SIGNING_DOMAIN_TAG.len() + canon_json.len());
    payload.extend_from_slice(MANIFEST_SIGNING_DOMAIN_TAG);
    payload.extend_from_slice(&canon_json);

    let digest = sha256_hex_bytes(&payload);
    Ok((payload, digest))
}

fn load_or_create_creator_keypair_with_meta(
) -> Result<(Ed25519KeyPair, Option<String>, Option<String>), String> {
    let store_path = creator_key_store_path()?;
    let master_key = local_passkey_vault::load_or_create_master_key()?;

    if store_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&store_path) {
            if let Ok(rec) = serde_json::from_str::<SealedSigningKeyRecord>(&raw) {
                if let Ok(pkcs8_bytes) = local_passkey_vault::unseal_private_key_with_key(
                    &master_key,
                    CREATOR_KEY_DOMAIN,
                    CREATOR_KEY_SCOPE,
                    &rec.nonce_b64,
                    &rec.sealed_pkcs8_b64,
                ) {
                    if let Ok(pair) = Ed25519KeyPair::from_pkcs8(&pkcs8_bytes) {
                        return Ok((pair, rec.rotated_from_pubkey_b64, rec.created_at));
                    }
                }
            }
        }
    }

    let rng = SystemRandom::new();
    let pkcs8_doc = Ed25519KeyPair::generate_pkcs8(&rng)
        .map_err(|_| "OS CSPRNG failed generating Ed25519 creator keypair.".to_string())?;
    let pair = Ed25519KeyPair::from_pkcs8(pkcs8_doc.as_ref())
        .map_err(|_| "Failed parsing freshly generated Ed25519 PKCS#8 key.".to_string())?;
    let pub_b64 = b64url_encode(pair.public_key().as_ref());
    let now_iso = Utc::now().to_rfc3339();
    let (nonce_b64, sealed_pkcs8_b64) = local_passkey_vault::seal_private_key_with_key(
        &master_key,
        CREATOR_KEY_DOMAIN,
        CREATOR_KEY_SCOPE,
        pkcs8_doc.as_ref(),
    )?;
    let rec = SealedSigningKeyRecord {
        public_key_b64: pub_b64,
        nonce_b64,
        sealed_pkcs8_b64,
        rotated_from_pubkey_b64: None,
        created_at: Some(now_iso.clone()),
    };
    let serialized = serde_json::to_string_pretty(&rec)
        .map_err(|e| format!("Failed serializing creator signing key: {}", e))?;
    local_passkey_vault::write_restricted_file(&store_path, serialized.as_bytes())?;
    Ok((pair, None, Some(now_iso)))
}

fn load_or_create_creator_keypair() -> Result<Ed25519KeyPair, String> {
    Ok(load_or_create_creator_keypair_with_meta()?.0)
}

pub(crate) fn extract_signature_chain_links(
    prior_manifest: Option<&EdgeManifest>,
) -> (Option<String>, Option<String>) {
    let Some(prev) = prior_manifest else {
        return (None, None);
    };
    let prev_manifest_hash = prev
        .signature
        .as_ref()
        .map(|s| s.signed_payload_sha256.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            canonical_manifest_signing_bytes(prev)
                .ok()
                .map(|(_, digest)| digest)
        });
    let prev_sig_hash = prev
        .signature
        .as_ref()
        .map(|s| s.signature_b64.trim())
        .filter(|s| !s.is_empty())
        .map(|sig_b64| sha256_hex_bytes(sig_b64.as_bytes()));
    (prev_manifest_hash, prev_sig_hash)
}

pub(crate) fn build_detached_sig_json(manifest: &EdgeManifest) -> Result<String, String> {
    let sig_struct = manifest
        .signature
        .as_ref()
        .ok_or_else(|| "Manifest is not signed.".to_string())?;
    serde_json::to_string_pretty(&serde_json::json!({
        "schema_version": "1.1",
        "artifact_id": manifest.artifact.id,
        "version": manifest.artifact.version,
        "channel": manifest.artifact.channel,
        "signature": sig_struct,
    }))
    .map_err(|e| format!("Failed serializing detached manifest signature: {}", e))
}

pub(crate) fn sign_edge_manifest_with_keypair_chained(
    manifest: &mut EdgeManifest,
    keypair: &Ed25519KeyPair,
    prev_manifest_sha256: Option<String>,
    prev_signature_sha256: Option<String>,
) -> Result<String, String> {
    let (payload, payload_sha256) = canonical_manifest_signing_bytes(manifest)?;
    let sig = keypair.sign(&payload);
    let pub_bytes = keypair.public_key().as_ref();
    let sig_struct = EdgeManifestSignature {
        algorithm: "ed25519".to_string(),
        public_key_b64: b64url_encode(pub_bytes),
        signature_b64: b64url_encode(sig.as_ref()),
        signed_payload_sha256: payload_sha256,
        key_fingerprint: Some(compute_ed25519_pubkey_fingerprint(pub_bytes)),
        prev_manifest_sha256: prev_manifest_sha256.filter(|s| !s.trim().is_empty()),
        prev_signature_sha256: prev_signature_sha256.filter(|s| !s.trim().is_empty()),
        signed_at: Some(Utc::now().to_rfc3339()),
    };
    manifest.signature = Some(sig_struct);
    build_detached_sig_json(manifest)
}

#[cfg(test)]
pub(crate) fn sign_edge_manifest_with_keypair(
    manifest: &mut EdgeManifest,
    keypair: &Ed25519KeyPair,
) -> Result<String, String> {
    sign_edge_manifest_with_keypair_chained(manifest, keypair, None, None)
}

pub(crate) fn sign_edge_manifest_chained(
    manifest: &mut EdgeManifest,
    prior_manifest: Option<&EdgeManifest>,
) -> Result<String, String> {
    let keypair = load_or_create_creator_keypair()?;
    let (prev_m_hash, prev_sig_hash) = extract_signature_chain_links(prior_manifest);
    sign_edge_manifest_with_keypair_chained(manifest, &keypair, prev_m_hash, prev_sig_hash)
}

fn canonical_provenance_signing_bytes(
    env: &EdgeProvenanceEnvelope,
) -> Result<Vec<u8>, String> {
    let mut unsigned = env.clone();
    unsigned.provenance_signature_b64.clear();
    let val = serde_json::to_value(&unsigned)
        .map_err(|e| format!("Failed serializing provenance envelope: {}", e))?;
    let canon = canonicalize_json_value(val);
    let canon_json = serde_json::to_vec(&canon)
        .map_err(|e| format!("Failed encoding canonical provenance JSON: {}", e))?;
    let mut out = Vec::with_capacity(PROVENANCE_SIGNING_DOMAIN_TAG.len() + canon_json.len());
    out.extend_from_slice(PROVENANCE_SIGNING_DOMAIN_TAG);
    out.extend_from_slice(&canon_json);
    Ok(out)
}

pub(crate) fn build_signed_provenance_envelope_with_keypair(
    artifact_id: &str,
    artifact_name: &str,
    mason_id: &str,
    version: &str,
    channel: &str,
    primary_dna_sha256: &str,
    modules: &[EdgeModuleEntry],
    previous_hashes: &[String],
    prev_signature_sha256: Option<String>,
    keypair: &Ed25519KeyPair,
) -> Result<(EdgeProvenanceEnvelope, String), String> {
    let pub_bytes = keypair.public_key().as_ref();
    let mut env = EdgeProvenanceEnvelope {
        schema_version: "1.0".to_string(),
        artifact_id: artifact_id.to_string(),
        artifact_name: artifact_name.to_string(),
        mason_id: mason_id.to_string(),
        version: version.to_string(),
        channel: channel.to_string(),
        primary_dna_sha256: primary_dna_sha256.to_string(),
        modules: modules.to_vec(),
        previous_hashes: previous_hashes.to_vec(),
        signer_pubkey_b64: b64url_encode(pub_bytes),
        key_fingerprint: compute_ed25519_pubkey_fingerprint(pub_bytes),
        prev_signature_sha256: prev_signature_sha256.filter(|s| !s.trim().is_empty()),
        provenance_signature_b64: String::new(),
        signed_at: Utc::now().to_rfc3339(),
    };
    let sign_bytes = canonical_provenance_signing_bytes(&env)?;
    let sig = keypair.sign(&sign_bytes);
    env.provenance_signature_b64 = b64url_encode(sig.as_ref());
    let json_str = serde_json::to_string_pretty(&env)
        .map_err(|e| format!("Failed encoding provenance envelope JSON: {}", e))?;
    Ok((env, json_str))
}

pub(crate) fn build_signed_provenance_envelope(
    manifest: &EdgeManifest,
    prev_signature_sha256: Option<String>,
) -> Result<(EdgeProvenanceEnvelope, String), String> {
    let keypair = load_or_create_creator_keypair()?;
    build_signed_provenance_envelope_with_keypair(
        &manifest.artifact.id,
        &manifest.artifact.name,
        &manifest.artifact.author,
        &manifest.artifact.version,
        &manifest.artifact.channel,
        &manifest.payload.sha256,
        &manifest.modules,
        &manifest.previous_hashes,
        prev_signature_sha256,
        &keypair,
    )
}

#[cfg(test)]
pub(crate) fn verify_provenance_envelope(
    env: &EdgeProvenanceEnvelope,
    pinned_pubkey_b64: Option<&str>,
) -> Result<String, String> {
    let pub_clean = env.signer_pubkey_b64.trim();
    if let Some(expected) = pinned_pubkey_b64.map(str::trim).filter(|s| !s.is_empty()) {
        if pub_clean != expected {
            return Err(
                "Provenance rejected: Ed25519 creator key does not match pinned mod lineage key."
                    .to_string(),
            );
        }
    }
    let pub_bytes = b64url_decode(pub_clean)?;
    if pub_bytes.len() != 32 {
        return Err("Invalid Ed25519 public key length in provenance envelope.".to_string());
    }
    let sig_bytes = b64url_decode(env.provenance_signature_b64.trim())?;
    if sig_bytes.len() != 64 {
        return Err("Invalid Ed25519 signature length in provenance envelope.".to_string());
    }
    let sign_bytes = canonical_provenance_signing_bytes(env)?;
    let verifier = UnparsedPublicKey::new(&ED25519, &pub_bytes);
    verifier
        .verify(&sign_bytes, &sig_bytes)
        .map_err(|_| "Provenance rejected: Ed25519 authorship signature failed verification.".to_string())?;
    Ok(pub_clean.to_string())
}

/// Verifies an incoming `EdgeManifest`'s Ed25519 creator signature when present and enforces
/// Trust-On-First-Use (TOFU) or Spoke-pinned Genesis Lineage key verification.
pub(crate) fn verify_edge_manifest_signature(
    manifest: &EdgeManifest,
    pinned_pubkey_b64: Option<&str>,
) -> Result<Option<String>, String> {
    let pinned = pinned_pubkey_b64.map(str::trim).filter(|s| !s.is_empty());
    let Some(ref sig) = manifest.signature else {
        if pinned.is_some() {
            return Err(
                "Manifest rejected: remote update removed required creator Ed25519 signature."
                    .to_string(),
            );
        }
        return Ok(None);
    };

    if !sig.algorithm.trim().eq_ignore_ascii_case("ed25519") {
        return Err(format!(
            "Unsupported manifest signature algorithm: {}",
            sig.algorithm
        ));
    }

    let pub_clean = sig.public_key_b64.trim();
    if let Some(expected_pub) = pinned {
        if pub_clean != expected_pub {
            return Err(
                "Manifest signature rejected: Ed25519 creator public key does not match pinned key."
                    .to_string(),
            );
        }
    }

    let pub_bytes = b64url_decode(pub_clean)?;
    if pub_bytes.len() != 32 {
        return Err("Invalid Ed25519 public key length in manifest signature.".to_string());
    }
    let sig_bytes = b64url_decode(&sig.signature_b64)?;
    if sig_bytes.len() != 64 {
        return Err("Invalid Ed25519 signature length in manifest signature.".to_string());
    }

    let (payload, payload_sha256) = canonical_manifest_signing_bytes(manifest)?;
    if !sig.signed_payload_sha256.trim().is_empty()
        && !sig
            .signed_payload_sha256
            .trim()
            .eq_ignore_ascii_case(&payload_sha256)
    {
        return Err(
            "Manifest signature rejected: canonical payload SHA-256 digest mismatch."
                .to_string(),
        );
    }

    let verifier = UnparsedPublicKey::new(&ED25519, &pub_bytes);
    verifier.verify(&payload, &sig_bytes).map_err(|_| {
        "Manifest signature rejected: Ed25519 cryptographic verification failed."
            .to_string()
    })?;

    Ok(Some(pub_clean.to_string()))
}

fn build_key_attestation_message(mason_id: &str, user_id: &str, pub_b64: &str) -> String {
    format!(
        "SANCTUARY-KEY-ATTEST-V1:{}:{}:{}",
        mason_id.trim().to_ascii_lowercase(),
        user_id.trim().to_ascii_lowercase(),
        pub_b64.trim()
    )
}

#[tauri::command(async)]
pub fn get_mason_signing_public_key() -> Result<String, String> {
    let keypair = load_or_create_creator_keypair()?;
    Ok(b64url_encode(keypair.public_key().as_ref()))
}

#[tauri::command(async)]
pub fn get_mason_signing_key_info() -> Result<MasonLocalSigningKeyInfo, String> {
    let (pair, rotated_from, created_at) = load_or_create_creator_keypair_with_meta()?;
    let pub_bytes = pair.public_key().as_ref();
    Ok(MasonLocalSigningKeyInfo {
        public_key_b64: b64url_encode(pub_bytes),
        key_fingerprint: compute_ed25519_pubkey_fingerprint(pub_bytes),
        rotated_from_pubkey_b64: rotated_from,
        created_at,
    })
}

#[tauri::command(async)]
pub fn sign_mason_key_attestation(
    mason_id: String,
    user_id: String,
) -> Result<MasonKeyAttestationPayload, String> {
    if mason_id.trim().is_empty() || user_id.trim().is_empty() {
        return Err("Mason ID and authenticated User ID are required for key attestation.".to_string());
    }
    let pair = load_or_create_creator_keypair()?;
    let pub_bytes = pair.public_key().as_ref();
    let pub_b64 = b64url_encode(pub_bytes);
    let msg = build_key_attestation_message(&mason_id, &user_id, &pub_b64);
    let sig = pair.sign(msg.as_bytes());
    Ok(MasonKeyAttestationPayload {
        public_key_b64: pub_b64,
        key_fingerprint: compute_ed25519_pubkey_fingerprint(pub_bytes),
        attestation_sig_b64: b64url_encode(sig.as_ref()),
    })
}

#[tauri::command(async)]
pub fn rotate_local_mason_signing_key(
    mason_id: String,
    user_id: String,
) -> Result<MasonKeyRotationBundle, String> {
    if mason_id.trim().is_empty() || user_id.trim().is_empty() {
        return Err("Mason ID and User ID are required to rotate creator signing key.".to_string());
    }
    let old_pair = load_or_create_creator_keypair()?;
    let old_pub_b64 = b64url_encode(old_pair.public_key().as_ref());

    let rng = SystemRandom::new();
    let new_pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng)
        .map_err(|_| "OS CSPRNG failed generating replacement Ed25519 keypair.".to_string())?;
    let new_pair = Ed25519KeyPair::from_pkcs8(new_pkcs8.as_ref())
        .map_err(|_| "Failed parsing replacement Ed25519 PKCS#8 key.".to_string())?;
    let new_pub_bytes = new_pair.public_key().as_ref();
    let new_pub_b64 = b64url_encode(new_pub_bytes);
    let new_fp = compute_ed25519_pubkey_fingerprint(new_pub_bytes);

    // Co-sign rotation certificate with the outgoing key proving unbroken cryptographic handoff
    let rotation_msg = format!(
        "SANCTUARY-KEY-ROTATE-V1:{}:{}:{}->{}",
        mason_id.trim().to_ascii_lowercase(),
        user_id.trim().to_ascii_lowercase(),
        old_pub_b64,
        new_pub_b64
    );
    let rotation_co_sig = old_pair.sign(rotation_msg.as_bytes());

    let attest_msg = build_key_attestation_message(&mason_id, &user_id, &new_pub_b64);
    let new_attest_sig = new_pair.sign(attest_msg.as_bytes());

    let store_path = creator_key_store_path()?;
    let master_key = local_passkey_vault::load_or_create_master_key()?;
    let (nonce_b64, sealed_pkcs8_b64) = local_passkey_vault::seal_private_key_with_key(
        &master_key,
        CREATOR_KEY_DOMAIN,
        CREATOR_KEY_SCOPE,
        new_pkcs8.as_ref(),
    )?;
    let rec = SealedSigningKeyRecord {
        public_key_b64: new_pub_b64.clone(),
        nonce_b64,
        sealed_pkcs8_b64,
        rotated_from_pubkey_b64: Some(old_pub_b64.clone()),
        created_at: Some(Utc::now().to_rfc3339()),
    };
    let serialized = serde_json::to_string_pretty(&rec)
        .map_err(|e| format!("Failed serializing rotated signing key: {}", e))?;
    local_passkey_vault::write_restricted_file(&store_path, serialized.as_bytes())?;

    Ok(MasonKeyRotationBundle {
        old_public_key_b64: old_pub_b64,
        new_public_key_b64: new_pub_b64,
        new_key_fingerprint: new_fp,
        new_attestation_sig_b64: b64url_encode(new_attest_sig.as_ref()),
        rotation_cert_sig_b64: b64url_encode(rotation_co_sig.as_ref()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ed25519_manifest_signing_verifies_and_rejects_tampering_or_key_swap() {
        let rng = SystemRandom::new();
        let pkcs8_a = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp_a = Ed25519KeyPair::from_pkcs8(pkcs8_a.as_ref()).unwrap();
        let pkcs8_b = Ed25519KeyPair::generate_pkcs8(&rng).unwrap();
        let kp_b = Ed25519KeyPair::from_pkcs8(pkcs8_b.as_ref()).unwrap();

        let mut manifest_v1 = EdgeManifest::default();
        manifest_v1.schema_version = "1.0".to_string();
        manifest_v1.artifact.id = "cool-mod".to_string();
        manifest_v1.artifact.name = "Cool Mod".to_string();
        manifest_v1.artifact.version = "1.0.0".to_string();
        manifest_v1.artifact.channel = "stable".to_string();
        manifest_v1.payload.download_url = "https://cdn.example.org/cool-mod-v1.zip".to_string();
        manifest_v1.payload.sha256 = "abcd1234".to_string();

        let detached = sign_edge_manifest_with_keypair(&mut manifest_v1, &kp_a).unwrap();
        assert!(detached.contains("\"ed25519\""));
        let pub_a = verify_edge_manifest_signature(&manifest_v1, None)
            .unwrap()
            .expect("Expected verified public key");
        assert!(verify_edge_manifest_signature(&manifest_v1, Some(&pub_a)).is_ok());

        // Hash-chained v1.1.0 release links prev_manifest_sha256 and prev_signature_sha256
        let (prev_m_hash, prev_sig_hash) = extract_signature_chain_links(Some(&manifest_v1));
        assert!(prev_m_hash.is_some());
        assert!(prev_sig_hash.is_some());

        let mut manifest_v2 = manifest_v1.clone();
        manifest_v2.artifact.version = "1.1.0".to_string();
        manifest_v2.payload.sha256 = "ef567890".to_string();
        sign_edge_manifest_with_keypair_chained(
            &mut manifest_v2,
            &kp_a,
            prev_m_hash.clone(),
            prev_sig_hash.clone(),
        )
        .unwrap();
        assert_eq!(
            manifest_v2.signature.as_ref().unwrap().prev_signature_sha256,
            prev_sig_hash
        );
        assert!(verify_edge_manifest_signature(&manifest_v2, Some(&pub_a)).is_ok());

        // Provenance envelope round-trips and rejects tampering
        let (mut prov, _) = build_signed_provenance_envelope_with_keypair(
            "cool-mod",
            "Cool Mod",
            "mason-uuid",
            "1.1.0",
            "stable",
            "ef567890",
            &[],
            &["abcd1234".to_string()],
            prev_sig_hash,
            &kp_a,
        )
        .unwrap();
        assert!(verify_provenance_envelope(&prov, Some(&pub_a)).is_ok());
        prov.mason_id = "impersonator-uuid".to_string();
        assert!(verify_provenance_envelope(&prov, Some(&pub_a)).is_err());

        // Pinning against a different key fails
        let other_pub = b64url_encode(kp_b.public_key().as_ref());
        assert!(verify_edge_manifest_signature(&manifest_v2, Some(&other_pub)).is_err());

        // Tampering with download_url fails verification
        let mut tampered = manifest_v2.clone();
        tampered.payload.download_url = "https://evil.example.org/trojan.zip".to_string();
        assert!(verify_edge_manifest_signature(&tampered, Some(&pub_a)).is_err());

        // Stripping signature when pinned fails verification
        let mut unsigned = manifest_v2.clone();
        unsigned.signature = None;
        assert!(verify_edge_manifest_signature(&unsigned, Some(&pub_a)).is_err());
    }
}
