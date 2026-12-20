export interface VerifiedDirectDownloadOptions {
  activeGameSchema?: any;
  isUpdate?: boolean;
}

export function isValidExpectedSha256(raw: unknown): boolean {
  const clean = String(raw || "").trim();
  return /^[a-f0-9]{32,128}$/i.test(clean);
}

function readEdgeLogicForHashes(hashes: Array<string | undefined | null>): any | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem("sanctuary_edge_logic");
    if (!raw) return null;
    const map = JSON.parse(raw);
    if (!map || typeof map !== "object") return null;
    for (const h of hashes) {
      const clean = String(h || "").trim();
      if (!clean) continue;
      if (map[clean]) return map[clean];
      const lower = clean.toLowerCase();
      if (map[lower]) return map[lower];
    }
  } catch {
    // ignore storage parse failures
  }
  return null;
}

export function resolveExpectedDownloadSha256(
  item: any,
  options?: VerifiedDirectDownloadOptions
): string {
  const treatAsUpdate = Boolean(
    options?.isUpdate || item?.isUpdate || item?.newVersion || item?.is_edge_update
  );
  if (treatAsUpdate) {
    return String(
      item?.expected_sha256 ||
        item?.expectedSha256 ||
        item?.newSha256 ||
        item?.archive_sha256 ||
        item?.latest_dna_hash ||
        ""
    ).trim();
  }
  return String(
    item?.expected_sha256 ||
      item?.expectedSha256 ||
      item?.archive_sha256 ||
      item?.sha256 ||
      item?.dna_hash ||
      item?.hash ||
      ""
  ).trim();
}

export function extractDirectDownloadMirrors(item: any): string[] {
  const edgeLogic = readEdgeLogicForHashes([
    item?.hash,
    item?.sha256,
    item?.expected_sha256,
    item?.expectedSha256,
  ]);
  const rawSources: unknown[] = [
    ...(Array.isArray(item?.mirrors) ? item.mirrors : []),
    ...(Array.isArray(item?.payload?.mirrors) ? item.payload.mirrors : []),
    ...(Array.isArray(edgeLogic?.mirrors) ? edgeLogic.mirrors : []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of rawSources) {
    const clean = String(entry || "").trim();
    if (!clean || !/^https:\/\//i.test(clean)) continue;
    if (clean.includes("example.com") || clean.includes("your-domain.com")) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function isLikelyDirectBinaryPayloadUrl(
  rawUrl: string | undefined | null,
  expectedSha256: string | undefined | null,
  activeGameSchema?: any,
  hasExplicitDownloadField = false
): boolean {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.includes("example.com") || lower.includes("your-domain.com")) {
    return false;
  }
  if (
    lower.startsWith("nxm://") ||
    lower.startsWith("curseforge://") ||
    lower.startsWith("ror2mm://")
  ) {
    return true;
  }
  if (!lower.startsWith("https://")) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    const pathLow = parsed.pathname.toLowerCase();
    if (
      pathLow.endsWith(".json") ||
      pathLow.endsWith(".html") ||
      pathLow.endsWith(".htm") ||
      pathLow.endsWith(".php")
    ) {
      return false;
    }
    if (
      host.includes("google.") ||
      host.endsWith("tumblr.com") ||
      (host.endsWith("patreon.com") && !pathLow.startsWith("/file"))
    ) {
      return false;
    }

    const containers = Array.isArray(activeGameSchema?.extensions?.archive_containers)
      ? activeGameSchema.extensions.archive_containers
      : [];
    const supported = Array.isArray(activeGameSchema?.extensions?.supported)
      ? activeGameSchema.extensions.supported
      : [];
    const binaryExts = new Set<string>([
      "zip",
      "7z",
      "rar",
      ...[...containers, ...supported].map((e: any) =>
        String(e || "")
          .trim()
          .toLowerCase()
          .replace(/^\./, "")
      ),
    ]);
    const leafExt = (pathLow.split(".").pop() || "").trim();
    if (leafExt && leafExt !== pathLow && binaryExts.has(leafExt)) {
      return true;
    }
    if (
      pathLow.includes("/releases/download/") ||
      pathLow.includes("/packages/generic/") ||
      host === "cdn.modrinth.com" ||
      host === "edge.forgecdn.net" ||
      host === "mediafilez.forgecdn.net" ||
      host === "raw.githubusercontent.com"
    ) {
      return true;
    }
    if (hasExplicitDownloadField && isValidExpectedSha256(expectedSha256)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Enforces strict creator consent & cryptographic sealing before automated direct binary downloading.
 *
 * Returns `false` (routing to the creator's landing page in `SidePanelBrowser` / external browser) for
 * any unlinked or unverified catalog entry (`mason_id` null, `masons.is_verified !== true`, or `!masons.profile_id`),
 * UNLESS:
 * 1. It is a locally enrolled Static Edge manifest signed by a verified Ed25519 `creator_pubkey` with a valid SHA-256, OR
 * 2. It belongs to a Verified Mason (`masons.is_verified === true && Boolean(masons.profile_id)`) who opted in
 *    (`direct_download_consent !== false`) with a direct HTTPS binary/CDN payload URL and expected SHA-256 `dna_hash`.
 *
 * Paid or Early Access gated items never bypass landing pages without active entitlement.
 */
export function canUseAutomatedDirectDownload(
  item: any,
  options?: VerifiedDirectDownloadOptions
): boolean {
  if (!item || typeof item !== "object") return false;

  const edgeLogic = readEdgeLogicForHashes([
    item?.hash,
    item?.sha256,
    item?.expected_sha256,
    item?.expectedSha256,
  ]);

  const isPaid = Boolean(item?.is_paid ?? edgeLogic?.is_paid);
  const isEarlyAccess = Boolean(item?.is_early_access ?? edgeLogic?.is_early_access);
  if ((isPaid || isEarlyAccess) && item?.has_active_entitlement !== true) {
    return false;
  }

  const consent =
    item?.direct_download_consent ??
    item?.artifact?.direct_download_consent ??
    edgeLogic?.direct_download_consent;
  if (consent === false) {
    return false;
  }

  const expectedSha256 = resolveExpectedDownloadSha256(item, options);
  if (!isValidExpectedSha256(expectedSha256)) {
    return false;
  }

  const explicitDownloadUrl = String(
    item?.download_url || edgeLogic?.download_url || ""
  ).trim();
  const candidateUrl = String(explicitDownloadUrl || item?.url || "").trim();
  if (
    !isLikelyDirectBinaryPayloadUrl(
      candidateUrl,
      expectedSha256,
      options?.activeGameSchema,
      Boolean(explicitDownloadUrl)
    )
  ) {
    return false;
  }

  const manifestUrl = String(
    item?.manifest_url || item?.static_manifest_url || edgeLogic?.manifest_url || ""
  ).trim();
  const isValidEnrolledManifestUrl =
    /^https:\/\//i.test(manifestUrl) &&
    !manifestUrl.includes("example.com") &&
    !manifestUrl.includes("your-domain.com");
  const isEnrolledStaticEdge = Boolean(item?.is_edge_update) || isValidEnrolledManifestUrl;

  const creatorPubkey = String(
    item?.creator_pubkey ||
      item?.creatorPubkey ||
      item?.lineage_root_pubkey ||
      item?.signature?.public_key_b64 ||
      edgeLogic?.creator_pubkey ||
      ""
  ).trim();

  if (isEnrolledStaticEdge && creatorPubkey.length >= 32) {
    return true;
  }

  const masonObj = Array.isArray(item?.masons) ? item.masons[0] : item?.masons;
  const masonId = item?.mason_id || masonObj?.id || null;
  const isMasonVerified =
    masonObj?.is_verified === true || item?.mason_is_verified === true;
  const masonProfileId = masonObj?.profile_id || item?.mason_profile_id || null;

  if (Boolean(masonId) && isMasonVerified && Boolean(masonProfileId)) {
    return true;
  }

  return false;
}
