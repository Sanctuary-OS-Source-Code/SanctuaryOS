/**
 * One-click signed Spoke schema apply (client). Kept separate from the pure release registry so tests and
 * read-only surfaces can import spokeSchemaReleases.ts without pulling in the Supabase client / store.
 */
import { supabaseAuth, SANCTUARY_CONFIG, getActiveGameClient } from "../supabase";
import { RELEASE_SIGNATURES, normalizeReleaseSql, pendingSpokeSchemaReleases } from "./spokeSchemaReleases";

export type SpokeSchemaApplyFailureCode =
  | "ONE_CLICK_NOT_INSTALLED"
  | "SIGNED_RELEASES_UNAVAILABLE"
  | "INVALID_RELEASE_SIGNATURE"
  | "OUT_OF_ORDER_RELEASE"
  | "RELEASE_FAILED"
  | "UNSIGNED_RELEASE";

export interface SpokeSchemaApplyResult {
  success: boolean;
  appliedVersions: number[];
  failure: { version: number; code: SpokeSchemaApplyFailureCode; message: string } | null;
  newVersion: number | null;
}

/**
 * One-click apply: sends each pending release with its Keepers offline Ed25519 signature. The Spoke database itself
 * verifies the signature (pgsodium) and that the version is the next in sequence before executing anything.
 * Spokes that predate the one-click RPC report `ONE_CLICK_NOT_INSTALLED` so the UI can offer the one-time manual path.
 */
export async function applySpokeSchemaReleases(
  gameId: string,
  currentVersion: number
): Promise<SpokeSchemaApplyResult> {
  const pending = pendingSpokeSchemaReleases(currentVersion);
  const releases = pending.map((r) => ({
    version: r.version,
    sql: normalizeReleaseSql(r.sql),
    signature_b64: RELEASE_SIGNATURES[String(r.version)]?.signature_b64 || "",
  }));
  const unsigned = releases.find((r) => !r.signature_b64);
  if (unsigned) {
    return {
      success: false,
      appliedVersions: [],
      failure: { version: unsigned.version, code: "UNSIGNED_RELEASE", message: "Release is not signed" },
      newVersion: currentVersion,
    };
  }

  if (SANCTUARY_CONFIG.mode === "standalone") {
    const client: any = getActiveGameClient();
    const applied: number[] = [];
    for (const rel of releases) {
      const { error } = await client.rpc("apply_signed_spoke_schema_release", {
        p_version: rel.version,
        p_sql: rel.sql,
        p_signature_b64: rel.signature_b64,
      });
      if (error) {
        const msg = String(error.message || "");
        const code = (String(error.code || "") === "PGRST202" || /could not find the function/i.test(msg)
          ? "ONE_CLICK_NOT_INSTALLED"
          : msg.match(/^(SIGNED_RELEASES_UNAVAILABLE|INVALID_RELEASE_SIGNATURE|OUT_OF_ORDER_RELEASE)/)?.[1] ??
            "RELEASE_FAILED") as SpokeSchemaApplyFailureCode;
        return {
          success: false,
          appliedVersions: applied,
          failure: { version: rel.version, code, message: msg },
          newVersion: applied.length ? applied[applied.length - 1] : currentVersion,
        };
      }
      applied.push(rel.version);
    }
    return { success: true, appliedVersions: applied, failure: null, newVersion: applied[applied.length - 1] ?? currentVersion };
  }

  const res: any = await supabaseAuth.functions.invoke("game-gateway", {
    body: { action: "apply_spoke_schema_release", game_id: gameId, payload: { game_id: gameId, releases } },
  });
  const errMsg = res?.error?.message || res?.data?.error;
  if (errMsg && !res?.data?.failure) throw new Error(errMsg);
  const data = res?.data || {};
  return {
    success: Boolean(data.success),
    appliedVersions: Array.isArray(data.applied_versions) ? data.applied_versions : [],
    failure: data.failure || null,
    newVersion: Number(data?.health?.schema_version || 0) || null,
  };
}

